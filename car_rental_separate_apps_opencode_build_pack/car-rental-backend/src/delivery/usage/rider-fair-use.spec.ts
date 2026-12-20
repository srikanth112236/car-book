import 'reflect-metadata';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { RiderMatchingScoreService } from '../dispatch/rider-matching.service';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { RiderEligibilityGateService } from '../riders/rider-eligibility.service';
import {
  evaluateFairUseUsage,
  evaluateInFlightCompletion,
  isFairUseExhausted,
  shouldRecordJobCompletionUsage,
} from '../riders/rider-fair-use.rules';
import { RiderSubscriptionSchema } from '../riders/schemas/rider-subscription.schema';
import { RiderSchema } from '../riders/schemas/rider.schema';
import { DeliveryUsageService } from './delivery-usage.service';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const FUTURE = new Date('2027-06-01T00:00:00.000Z');
const PAST = new Date('2026-12-19T09:30:00.000Z');

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map(clone) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) out[key] = clone(item);
    return out as T;
  }
  return value;
}

function comparable(value: any): any {
  return value instanceof Date ? value.getTime() : value;
}

function matchesFilter(doc: any, filter: Record<string, any> = {}): boolean {
  if (!filter || typeof filter !== 'object') return true;
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$and') {
      if (!(expected as any[]).every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    const actual = key.includes('.') ? key.split('.').reduce((acc, part) => acc?.[part], doc) : doc[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
      if ('$in' in expected) {
        const list = (expected as any).$in as any[];
        if (!list.some((entry) => comparable(entry) === comparable(actual))) return false;
        continue;
      }
      if ('$ne' in expected) {
        const target = (expected as any).$ne;
        if (Array.isArray(actual)) {
          if (actual.map(String).includes(String(target))) return false;
        } else if (comparable(actual) === comparable(target)) {
          return false;
        }
        continue;
      }
      if ('$gt' in expected) {
        if (!(comparable(actual) > comparable((expected as any).$gt))) return false;
        continue;
      }
      if ('$gte' in expected) {
        if (!(comparable(actual) >= comparable((expected as any).$gte))) return false;
        continue;
      }
      if ('$lt' in expected) {
        if (!(comparable(actual) < comparable((expected as any).$lt))) return false;
        continue;
      }
      if ('$lte' in expected) {
        if (!(comparable(actual) <= comparable((expected as any).$lte))) return false;
        continue;
      }
      if ('$exists' in expected) {
        if ((actual !== undefined) !== Boolean((expected as any).$exists)) return false;
        continue;
      }
      if ('$regex' in expected) {
        const re = new RegExp(String((expected as any).$regex), (expected as any).$options || '');
        if (!re.test(String(actual ?? ''))) return false;
        continue;
      }
    }
    if (actual === undefined && expected === undefined) continue;
    if (comparable(actual) !== comparable(expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: any): void {
  for (const [key, value] of Object.entries(update?.$set ?? {})) doc[key] = clone(value);
  for (const [key, value] of Object.entries(update?.$inc ?? {})) {
    doc[key] = Number(doc[key] ?? 0) + Number(value);
  }
  for (const [key, value] of Object.entries(update?.$addToSet ?? {})) {
    const current = Array.isArray(doc[key]) ? doc[key] : [];
    if (!current.map(String).includes(String(value))) current.push(clone(value));
    doc[key] = current;
  }
  for (const [key, value] of Object.entries(update?.$push ?? {})) {
    const current = Array.isArray(doc[key]) ? doc[key] : [];
    current.push(clone(value));
    doc[key] = current;
  }
  for (const key of Object.keys(update?.$unset ?? {})) delete doc[key];
}

class FakeModel {
  rows: any[];
  private seq = 0;
  insertCalls: any[] = [];

  constructor(seed: any[] = []) {
    this.rows = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
  }

  find(filter: Record<string, any> = {}) {
    let items = this.rows.filter((row) => matchesFilter(row, filter));
    const q: any = {
      sort(spec?: Record<string, 1 | -1>) {
        if (spec) {
          const entries = Object.entries(spec);
          items = [...items].sort((a, b) => {
            for (const [key, dir] of entries) {
              const av = comparable(a?.[key]) ?? '';
              const bv = comparable(b?.[key]) ?? '';
              if (av < bv) return dir === 1 ? -1 : 1;
              if (av > bv) return dir === 1 ? 1 : -1;
            }
            return 0;
          });
        }
        return q;
      },
      skip(n: number) {
        items = items.slice(Math.max(0, n));
        return q;
      },
      limit(n: number) {
        items = items.slice(0, Math.max(0, n));
        return q;
      },
      session() {
        return q;
      },
      lean: async () => items.map(clone),
    };
    q.then = (resolve: any, reject: any) => Promise.resolve(items.map(clone)).then(resolve, reject);
    return q;
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    const q: any = {
      session() {
        return q;
      },
      lean: async () => (row ? clone(row) : null),
      then(resolve: any, reject: any) {
        return Promise.resolve(row ? clone(row) : null).then(resolve, reject);
      },
    };
    return q;
  }

  async create(input: any, options?: any) {
    this.insertCalls.push({ input, options });
    const make = (doc: any) => {
      const stored = {
        ...clone(doc),
        _id: doc?._id || `doc_${++this.seq}`,
        createdAt: clone(doc?.createdAt ?? new Date()),
        updatedAt: clone(doc?.updatedAt ?? new Date()),
      };
      this.rows.push(stored);
      return clone(stored);
    };
    if (Array.isArray(input)) return input.map(make);
    return make(input);
  }

  async updateOne(filter: Record<string, any>, update: any, options?: any) {
    let matchedCount = 0;
    let modifiedCount = 0;
    for (const row of this.rows) {
      if (!matchesFilter(row, filter)) continue;
      matchedCount += 1;
      applyUpdate(row, update);
      modifiedCount += 1;
    }
    return { matchedCount, modifiedCount, options };
  }

  async findOneAndUpdate(filter: Record<string, any>, update: any, options?: any) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return null;
    applyUpdate(row, update);
    return options?.lean ? clone(row) : clone(row);
  }

  async deleteOne(filter: Record<string, any>) {
    const index = this.rows.findIndex((entry) => matchesFilter(entry, filter));
    if (index < 0) return { deletedCount: 0 };
    this.rows.splice(index, 1);
    return { deletedCount: 1 };
  }
}

function makeRider(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_1',
    companyId: 'comp_a',
    phone: '9876543210',
    status: 'active',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    kycVerifiedAt: new Date('2026-11-01T00:00:00Z'),
    documentsVerified: true,
    documentsExpireAt: FUTURE,
    vehicleClasses: ['2W', '3W'],
    zoneIds: ['zone_blr'],
    suspended: false,
    supportBlocked: false,
    cooldownUntil: null,
    penaltyHoldUntil: null,
    subscriptionStatus: 'active',
    subscriptionPlanCode: 'DAILY',
    subscriptionExpiresAt: new Date('2026-12-20T10:00:00.000Z'),
    subscriptionGraceEndsAt: null,
    jobQuotaFairUse: 5,
    jobsUsedInPeriod: 0,
    ...overrides,
  };
}

function makeAvailability(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_1',
    companyId: 'comp_a',
    status: 'ONLINE',
    acceptingJobs: true,
    lastHeartbeatAt: new Date(NOW.getTime() - 10_000),
    lastLocationAt: new Date(NOW.getTime() - 10_000),
    lat: 12.9716,
    lng: 77.5946,
    geo: { type: 'Point', coordinates: [77.5946, 12.9716] },
    accuracyM: 12,
    stale: false,
    mockLocationFlagged: false,
    ...overrides,
  };
}

function makeVehicle(overrides: Record<string, any> = {}) {
  return {
    vehicleId: 'veh_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    vehicleClass: '2W',
    registrationNumber: 'KA01AB1234',
    capacityKg: 25,
    capacityCbm: 0.2,
    status: 'active',
    ...overrides,
  };
}

function makeDocuments() {
  return [
    { documentId: 'd1', riderId: 'rider_1', companyId: 'comp_a', type: 'aadhaar', status: 'approved' },
    { documentId: 'd2', riderId: 'rider_1', companyId: 'comp_a', type: 'pan', status: 'approved' },
    {
      documentId: 'd3',
      riderId: 'rider_1',
      companyId: 'comp_a',
      type: 'driving_licence',
      status: 'approved',
      expiresAt: new Date('2028-01-01T00:00:00Z'),
    },
    { documentId: 'd4', riderId: 'rider_1', companyId: 'comp_a', type: 'selfie', status: 'approved' },
    {
      documentId: 'd5',
      riderId: 'rider_1',
      companyId: 'comp_a',
      vehicleId: 'veh_1',
      type: 'rc',
      status: 'approved',
      expiresAt: new Date('2028-01-01T00:00:00Z'),
    },
    {
      documentId: 'd6',
      riderId: 'rider_1',
      companyId: 'comp_a',
      vehicleId: 'veh_1',
      type: 'insurance',
      status: 'approved',
      expiresAt: FUTURE,
    },
    {
      documentId: 'd7',
      riderId: 'rider_1',
      companyId: 'comp_a',
      vehicleId: 'veh_1',
      type: 'puc',
      status: 'verified',
      expiresAt: FUTURE,
    },
  ];
}

function makeSubscription(overrides: Record<string, any> = {}) {
  return {
    subscriptionId: 'rsub_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    planCode: 'DAILY',
    durationType: 'daily',
    durationHours: 24,
    status: 'active',
    startsAt: new Date('2026-12-19T00:00:00.000Z'),
    endsAt: new Date('2026-12-20T00:00:00.000Z'),
    graceEndsAt: null,
    autoRenew: false,
    jobsUsed: 2,
    jobQuotaFairUse: 5,
    vehicleClasses: ['2W', '3W'],
    zoneIds: ['zone_blr'],
    countedJobIds: [],
    ...overrides,
  };
}

const ELIGIBILITY_JOB = {
  jobId: 'job_1',
  companyId: 'comp_a',
  vehicleClass: '2W',
  pickupZoneId: 'zone_blr',
  dropZoneId: 'zone_blr',
  startAt: NOW,
  parcel: { weightKg: 2, volumeCbm: 0.003, category: 'small_parcel' },
  wave: 1,
  routeServiceable: true,
  serviceZoneActive: true,
};

function makeGateHarness(subscriptionOverrides: Record<string, any> = {}, riderOverrides: Record<string, any> = {}) {
  const subscription = makeSubscription(subscriptionOverrides);
  const riders = new FakeModel([
    makeRider({
      subscriptionStatus: subscription.status,
      subscriptionExpiresAt: subscription.endsAt,
      jobQuotaFairUse: subscription.jobQuotaFairUse,
      jobsUsedInPeriod: subscription.jobsUsed,
      ...riderOverrides,
    }),
  ]);
  const availability = new FakeModel([makeAvailability()]);
  const vehicles = new FakeModel([makeVehicle()]);
  const documents = new FakeModel(makeDocuments());
  const subscriptions = new FakeModel([subscription]);
  const assignments = new FakeModel([]);
  const gate = new RiderEligibilityGateService(
    riders as any,
    availability as any,
    assignments as any,
    vehicles as any,
    documents as any,
    subscriptions as any,
  );
  const matching = new RiderMatchingScoreService(
    gate,
    riders as any,
    availability as any,
    vehicles as any,
    subscriptions as any,
  );
  return {
    gate,
    matching,
    subscription,
    riders,
    availability,
    vehicles,
    documents,
    subscriptions,
    assignments,
  };
}

function makeUsageHarness(options: {
  riders?: any[];
  subscriptions?: any[];
  jobs?: any[];
  assignments?: any[];
} = {}) {
  const riders = new FakeModel(options.riders ?? [makeRider()]);
  const subscriptions = new FakeModel(options.subscriptions ?? [makeSubscription()]);
  const jobs = new FakeModel(options.jobs ?? []);
  const assignments = new FakeModel(options.assignments ?? []);
  const audit = { write: jest.fn(async () => undefined) };
  const service = new DeliveryUsageService(
    riders as any,
    subscriptions as any,
    jobs as any,
    assignments as any,
    audit as any,
  );
  return { service, riders, subscriptions, jobs, assignments, audit };
}

function jobCreateInput(overrides: Record<string, any> = {}) {
  return {
    jobId: 'job_1',
    jobNumber: 'DEL-20261219-0001',
    companyId: 'comp_a',
    customerId: 'cust_1',
    quoteId: 'dq_1',
    vehicleClass: '2W',
    pickup: {
      pincode: '560001',
      locality: 'MG Road',
      geo: { lat: 12.9716, lng: 77.5946 },
      contactName: 'Asha',
      contactPhone: '9876543210',
    },
    drop: { pincode: '560034', locality: 'Koramangala', geo: { lat: 12.9352, lng: 77.6245 } },
    parcel: {
      category: 'small_parcel',
      description: 'Books',
      weightKg: 2,
      dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 },
      declaredValue: 2500,
      prohibitedAttestation: true,
      photoIds: ['ph_1'],
    },
    pricingSnapshot: { total: 139.24 },
    actor: { type: 'admin', id: 'admin_1' },
    now: NOW,
    ...overrides,
  };
}

function makeJobMachineHarness(options: { riders?: any[]; subscriptions?: any[]; assignments?: any[] } = {}) {
  const jobs = new FakeModel();
  const stops = new FakeModel();
  const parcels = new FakeModel();
  const events = new FakeModel();
  const outbox = { enqueue: jest.fn(async () => undefined) };
  const jobAudit = { write: jest.fn(async () => undefined) };
  const usage = makeUsageHarness(options);
  const stateService = new DeliveryJobStateMachineService(
    jobs as any,
    stops as any,
    parcels as any,
    events as any,
    outbox as any,
    jobAudit as any,
    usage.service,
  );
  return { stateService, jobs, stops, parcels, events, outbox, jobAudit, usage };
}

describe('fair-use usage + in-flight completion pure rules (Chunk 5.7)', () => {
  it('evaluates finite quota usage, exhaustion/over-limit, zero quota and unlimited snapshots', () => {
    expect(evaluateFairUseUsage({ jobsUsed: 4, jobQuotaFairUse: 5 })).toMatchObject({
      used: 4,
      quota: 5,
      unlimited: false,
      remaining: 1,
      exhausted: false,
      overLimit: false,
      nearLimit: true,
    });
    expect(evaluateFairUseUsage({ jobsUsed: 3, jobQuotaFairUse: 5 })).toMatchObject({
      remaining: 2,
      exhausted: false,
      nearLimit: false,
    });
    expect(evaluateFairUseUsage({ jobsUsed: 5, jobQuotaFairUse: 5 })).toMatchObject({
      used: 5,
      quota: 5,
      remaining: 0,
      exhausted: true,
      overLimit: false,
    });
    expect(evaluateFairUseUsage({ jobsUsed: 6, jobQuotaFairUse: 5 })).toMatchObject({
      used: 6,
      remaining: 0,
      exhausted: true,
      overLimit: true,
    });
    expect(evaluateFairUseUsage({ jobsUsed: 0, jobQuotaFairUse: 0 })).toMatchObject({
      quota: 0,
      remaining: 0,
      exhausted: true,
      overLimit: false,
      nearLimit: false,
    });
    // Snapshot fallback field names + aliases + invalid/negative normalization.
    expect(
      evaluateFairUseUsage({
        jobsUsedInPeriod: 7,
        quota: 10,
        endsAt: '2026-12-20T00:00:00.000Z',
      }),
    ).toMatchObject({
      used: 7,
      quota: 10,
      remaining: 3,
      periodEndsAt: '2026-12-20T00:00:00.000Z',
    });
    expect(evaluateFairUseUsage({ jobQuota: 2, jobsUsed: -5 })).toMatchObject({
      used: 0,
      quota: 2,
      remaining: 2,
      exhausted: false,
    });
    const unlimited = evaluateFairUseUsage({ jobsUsed: 9999 });
    expect(unlimited).toMatchObject({
      used: 9999,
      quota: null,
      unlimited: true,
      remaining: null,
      exhausted: false,
      overLimit: false,
    });
    expect(evaluateFairUseUsage(null).unlimited).toBe(true);
    expect(isFairUseExhausted({ jobsUsed: 2, jobQuotaFairUse: 2 })).toBe(true);
    expect(isFairUseExhausted({ jobsUsed: 1, jobQuotaFairUse: 2 })).toBe(false);
  });

  it('in-flight completion requires only an active assignment on an in-flight job (no plan/quota recheck)', () => {
    const job = { jobId: 'job_1', status: 'arrived_drop' };
    const assignment = {
      assignmentId: 'asg_1',
      jobId: 'job_1',
      riderId: 'rider_1',
      status: 'arrived_drop',
      isActive: true,
    };
    const ok = evaluateInFlightCompletion({ job, assignment, riderId: 'rider_1' });
    expect(ok).toMatchObject({
      allowed: true,
      jobId: 'job_1',
      riderId: 'rider_1',
      reasonCodes: [],
      subscriptionChecked: false,
      quotaChecked: false,
    });
    expect(ok.warnings).toContain('IN_FLIGHT_COMPLETION_BYPASSES_SUBSCRIPTION_AND_QUOTA_GATE');

    expect(evaluateInFlightCompletion({ job: null, assignment, riderId: 'rider_1' }).reasonCodes).toContain(
      'JOB_NOT_FOUND',
    );
    expect(evaluateInFlightCompletion({ job, assignment, riderId: '' }).reasonCodes).toContain(
      'IN_FLIGHT_RIDER_REQUIRED',
    );
    expect(evaluateInFlightCompletion({ job, assignment: null, riderId: 'rider_1' }).reasonCodes).toContain(
      'NO_ACTIVE_ASSIGNMENT',
    );
    expect(
      evaluateInFlightCompletion({
        job,
        assignment: { ...assignment, isActive: false, status: 'delivered' },
        riderId: 'rider_1',
      }).reasonCodes,
    ).toContain('NO_ACTIVE_ASSIGNMENT');
    expect(
      evaluateInFlightCompletion({
        job,
        assignment: { ...assignment, leaseRevokedAt: NOW },
        riderId: 'rider_1',
      }).reasonCodes,
    ).toContain('NO_ACTIVE_ASSIGNMENT');
    expect(
      evaluateInFlightCompletion({ job, assignment, riderId: 'rider_2' }).reasonCodes,
    ).toContain('ASSIGNMENT_RIDER_MISMATCH');
    expect(
      evaluateInFlightCompletion({
        job,
        assignment: { ...assignment, jobId: 'job_other' },
        riderId: 'rider_1',
      }).reasonCodes,
    ).toContain('ASSIGNMENT_JOB_MISMATCH');
    expect(
      evaluateInFlightCompletion({
        job: { jobId: 'job_1', status: 'delivered' },
        assignment,
        riderId: 'rider_1',
      }).reasonCodes,
    ).toContain('JOB_ALREADY_COMPLETED');
    for (const status of ['booked', 'searching_rider', 'cancelled_by_customer']) {
      expect(
        evaluateInFlightCompletion({ job: { jobId: 'job_1', status }, assignment, riderId: 'rider_1' })
          .reasonCodes,
      ).toContain('JOB_NOT_IN_FLIGHT');
    }
    expect(
      evaluateInFlightCompletion({
        job: { jobId: 'job_1', status: 'closed' },
        assignment,
        riderId: 'rider_1',
      }).reasonCodes,
    ).toContain('JOB_ALREADY_COMPLETED');
    for (const status of [
      'rider_assigned',
      'en_route_pickup',
      'arrived_pickup',
      'picked_up',
      'in_transit',
      'arrived_drop',
    ]) {
      expect(
        evaluateInFlightCompletion({ job: { jobId: 'job_1', status }, assignment, riderId: 'rider_1' })
          .allowed,
      ).toBe(true);
    }
  });

  it('records usage only on transition to delivered', () => {
    expect(shouldRecordJobCompletionUsage('arrived_drop', 'delivered')).toBe(true);
    expect(shouldRecordJobCompletionUsage('in_transit', 'delivered')).toBe(true);
    expect(shouldRecordJobCompletionUsage('delivered', 'closed')).toBe(false);
    expect(shouldRecordJobCompletionUsage('arrived_drop', 'rto_in_progress')).toBe(false);
    expect(shouldRecordJobCompletionUsage('delivered', 'delivered')).toBe(false);
  });

  it('keeps rider + subscription schemas in sync with the manifest and adds usage fields', () => {
    expect(RiderSubscriptionSchema.get('collection')).toBe('ridersubscriptions');
    expect(RiderSchema.get('collection')).toBe('riders');
    expect(RiderSubscriptionSchema.path('countedJobIds')).toBeTruthy();
    expect(RiderSubscriptionSchema.path('lastJobCompletedAt')).toBeTruthy();
    expect(RiderSchema.path('usageCountedJobIds')).toBeTruthy();
    expect(RiderSchema.path('lastJobCompletedAt')).toBeTruthy();
  });
});

describe('DeliveryUsageService counters and in-flight guard (Chunk 5.7)', () => {
  it('increments subscription jobsUsed once per job, mirrors rider snapshot, audits and detects over-limit', async () => {
    const h = makeUsageHarness({
      riders: [makeRider({ jobsUsedInPeriod: 4 })],
      subscriptions: [makeSubscription({ jobsUsed: 4, jobQuotaFairUse: 5, countedJobIds: [] })],
    });
    const first = await h.service.recordJobCompletionUsage({
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_1',
      completedAt: NOW,
    });
    expect(first).toMatchObject({
      counted: true,
      alreadyCounted: false,
      source: 'subscription',
      subscriptionId: 'rsub_1',
      jobsUsed: 5,
      jobQuotaFairUse: 5,
      fairUse: {
        used: 5,
        quota: 5,
        remaining: 0,
        exhausted: true,
        overLimit: false,
      },
    });
    expect(h.subscriptions.rows[0]).toMatchObject({
      jobsUsed: 5,
      countedJobIds: ['job_1'],
      lastJobCompletedAt: NOW,
    });
    expect(h.riders.rows[0]).toMatchObject({
      jobsUsedInPeriod: 5,
      usageCountedJobIds: ['job_1'],
      lastJobCompletedAt: NOW,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        actorId: 'rider_1',
        action: 'delivery.rider.usage.recorded',
        entity: 'delivery.riderSubscription',
        entityId: 'rsub_1',
        before: { jobsUsed: 4 },
        after: expect.objectContaining({
          jobId: 'job_1',
          jobsUsed: 5,
          jobQuotaFairUse: 5,
          fairUseExhausted: true,
          fairUseOverLimit: false,
        }),
      }),
    );
    const auditCalls = h.audit.write.mock.calls.length;

    // Duplicate completion for the same job id is a no-op.
    const duplicate = await h.service.recordJobCompletionUsage({
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_1',
      completedAt: new Date(NOW.getTime() + 1000),
    });
    expect(duplicate).toMatchObject({
      counted: false,
      alreadyCounted: true,
      source: 'subscription',
      jobsUsed: 5,
    });
    expect(h.subscriptions.rows[0].jobsUsed).toBe(5);
    expect(h.riders.rows[0].jobsUsedInPeriod).toBe(5);
    expect(h.audit.write).toHaveBeenCalledTimes(auditCalls);

    // A new job beyond the quota still records (in-flight completion is not
    // blocked) and surfaces the over-limit state for the next gate check.
    const over = await h.service.recordJobCompletionUsage({
      companyId: 'comp_a',
      jobId: 'job_2',
      riderId: 'rider_1',
      completedAt: new Date(NOW.getTime() + 2000),
    });
    expect(over).toMatchObject({
      counted: true,
      alreadyCounted: false,
      jobsUsed: 6,
      fairUse: { used: 6, quota: 5, remaining: 0, exhausted: true, overLimit: true },
    });
    expect(h.subscriptions.rows[0].countedJobIds).toEqual(['job_1', 'job_2']);
    expect(h.riders.rows[0].jobsUsedInPeriod).toBe(6);

    // Other tenant/rider is not touched.
    const other = await h.service.recordJobCompletionUsage({
      companyId: 'comp_b',
      jobId: 'job_9',
      riderId: 'rider_1',
    });
    expect(other).toMatchObject({ counted: false, alreadyCounted: false, source: 'none' });
  });

  it('falls back to the rider snapshot when no subscription row exists and remains idempotent', async () => {
    const h = makeUsageHarness({
      riders: [makeRider({ jobsUsedInPeriod: 1, jobQuotaFairUse: 3, usageCountedJobIds: [] })],
      subscriptions: [],
    });
    const first = await h.service.recordJobCompletionUsage({
      companyId: 'comp_a',
      jobId: 'job_snap_1',
      riderId: 'rider_1',
      completedAt: NOW,
    });
    expect(first).toMatchObject({
      counted: true,
      alreadyCounted: false,
      source: 'rider_snapshot',
      jobsUsed: 2,
      jobQuotaFairUse: 3,
      fairUse: { used: 2, quota: 3, remaining: 1, exhausted: false },
    });
    expect(h.riders.rows[0]).toMatchObject({
      jobsUsedInPeriod: 2,
      usageCountedJobIds: ['job_snap_1'],
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.usage.recorded',
        entity: 'delivery.rider',
        entityId: 'rider_1',
        after: expect.objectContaining({ source: 'rider_snapshot', jobsUsedInPeriod: 2 }),
      }),
    );
    const auditCalls = h.audit.write.mock.calls.length;
    const duplicate = await h.service.recordJobCompletionUsage({
      companyId: 'comp_a',
      jobId: 'job_snap_1',
      riderId: 'rider_1',
    });
    expect(duplicate).toMatchObject({
      counted: false,
      alreadyCounted: true,
      source: 'rider_snapshot',
      jobsUsed: 2,
    });
    expect(h.riders.rows[0].jobsUsedInPeriod).toBe(2);
    expect(h.audit.write).toHaveBeenCalledTimes(auditCalls);

    const summary = await h.service.getFairUseForRider('comp_a', 'rider_1');
    expect(summary).toMatchObject({ used: 2, quota: 3, remaining: 1, source: 'rider_snapshot' });
  });

  it('prefers the authoritative subscription row for getFairUseForRider and reports none for unknown riders', async () => {
    const h = makeUsageHarness({
      riders: [makeRider({ jobsUsedInPeriod: 0, jobQuotaFairUse: 50 })],
      subscriptions: [makeSubscription({ jobsUsed: 4, jobQuotaFairUse: 5 })],
    });
    expect(await h.service.getFairUseForRider('comp_a', 'rider_1')).toMatchObject({
      used: 4,
      quota: 5,
      remaining: 1,
      exhausted: false,
      source: 'subscription',
      subscriptionId: 'rsub_1',
    });
    expect(await h.service.getFairUseForRider('comp_a', 'rider_missing')).toMatchObject({
      used: 0,
      unlimited: true,
      source: 'none',
    });
  });

  it('allows in-flight completion for the assigned rider even when the subscription is expired/past_due and quota is exhausted', async () => {
    const job = { jobId: 'job_1', companyId: 'comp_a', status: 'arrived_drop' };
    const assignment = {
      assignmentId: 'asg_1',
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_1',
      status: 'arrived_drop',
      isActive: true,
    };
    const h = makeUsageHarness({
      riders: [makeRider({ subscriptionStatus: 'expired', jobsUsedInPeriod: 9 })],
      subscriptions: [
        makeSubscription({
          status: 'expired',
          endsAt: PAST,
          jobsUsed: 9,
          jobQuotaFairUse: 5,
        }),
      ],
      jobs: [job],
      assignments: [assignment],
    });
    const allowed = await h.service.assertInFlightCompletionAllowed({
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_1',
    });
    expect(allowed).toMatchObject({
      allowed: true,
      subscriptionChecked: false,
      quotaChecked: false,
      reasonCodes: [],
    });

    await expect(
      h.service.assertInFlightCompletionAllowed({
        companyId: 'comp_a',
        jobId: 'job_1',
        riderId: 'rider_2',
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        code: 'IN_FLIGHT_COMPLETION_NOT_ALLOWED',
        reasonCodes: expect.arrayContaining(['ASSIGNMENT_RIDER_MISMATCH']),
        subscriptionChecked: false,
        quotaChecked: false,
      }),
    });

    await expect(
      h.service.assertInFlightCompletionAllowed({
        companyId: 'comp_a',
        jobId: 'job_missing',
        riderId: 'rider_1',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    // Inactive/terminal assignment blocks completion.
    h.assignments.rows[0].isActive = false;
    h.assignments.rows[0].status = 'cancelled';
    await expect(
      h.service.assertInFlightCompletionAllowed({
        companyId: 'comp_a',
        jobId: 'job_1',
        riderId: 'rider_1',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    // Non in-flight job blocks completion even with an active assignment.
    h.assignments.rows[0].isActive = true;
    h.assignments.rows[0].status = 'accepted';
    h.jobs.rows[0].status = 'picked_up';
    await expect(
      h.service.assertInFlightCompletionAllowed({
        companyId: 'comp_a',
        jobId: 'job_1',
        riderId: 'rider_1',
      }),
    ).resolves.toMatchObject({ allowed: true });
    h.jobs.rows[0].status = 'delivered';
    await expect(
      h.service.assertInFlightCompletionAllowed({
        companyId: 'comp_a',
        jobId: 'job_1',
        riderId: 'rider_1',
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({
        reasonCodes: expect.arrayContaining(['JOB_ALREADY_COMPLETED']),
      }),
    });
  });
});

describe('dispatch gate + active-job completion integration through job state machine (Chunk 5.7)', () => {
  const lease = {
    leaseToken: 'lease_test_token',
    leaseIssuedAt: NOW,
    leaseExpiresAt: new Date(NOW.getTime() + 6 * 3_600_000),
  };

  async function walkToArrivedDrop(
    stateService: DeliveryJobStateMachineService,
    jobId = 'job_1',
    riderId = 'rider_1',
  ) {
    const chain: Array<[any, any, Record<string, any> | undefined]> = [
      ['booked', 'searching_rider', undefined],
      ['searching_rider', 'rider_assigned', undefined],
      ['rider_assigned', 'en_route_pickup', undefined],
      ['en_route_pickup', 'arrived_pickup', undefined],
      ['arrived_pickup', 'picked_up', undefined],
      ['picked_up', 'in_transit', undefined],
      ['in_transit', 'arrived_drop', undefined],
    ];
    for (const [from, to] of chain) {
      const patch =
        to === 'rider_assigned'
          ? {
              assignment: {
                assignmentId: 'asg_1',
                riderId,
                status: 'accepted',
                ...lease,
              },
            }
          : undefined;
      await stateService.transitionJob({
        jobId,
        companyId: 'comp_a',
        from,
        to,
        actor: { type: to === 'rider_assigned' ? 'rider' : 'system', id: riderId },
        ...(to === 'rider_assigned' ? {} : { leaseToken: lease.leaseToken }),
        ...(patch ? { patch } : {}),
        now: new Date(NOW.getTime() + 60_000),
      });
    }
  }

  it('expired plan blocks new offers; the active job still finishes and records usage exactly once', async () => {
    const expiredSub = makeSubscription({
      status: 'active',
      startsAt: new Date('2026-12-18T09:59:00.000Z'),
      endsAt: new Date('2026-12-19T09:59:00.000Z'),
      jobsUsed: 2,
      jobQuotaFairUse: 5,
      countedJobIds: [],
    });
    const gateHarness = makeGateHarness(expiredSub);
    const blocked = await gateHarness.gate.checkRiderForOffer('rider_1', ELIGIBILITY_JOB, {
      now: NOW,
    });
    expect(blocked.eligible).toBe(false);
    expect(blocked.reasonCodes).toEqual(['SUBSCRIPTION_EXPIRED']);
    expect(blocked.checks.subscription.passed).toBe(false);
    // Dispatch ranking excludes gate-ineligible riders before any offer.
    const ranking = await gateHarness.matching.rankRidersForJob(['rider_1'], ELIGIBILITY_JOB, {
      now: NOW,
    });
    expect(ranking).toMatchObject({ eligibleCount: 0, ranked: [] });
    expect(ranking.excluded).toEqual([
      expect.objectContaining({
        riderId: 'rider_1',
        reasonCodes: expect.arrayContaining(['SUBSCRIPTION_EXPIRED']),
      }),
    ]);

    const h = makeJobMachineHarness({
      riders: [
        makeRider({
          subscriptionStatus: 'expired',
          subscriptionExpiresAt: expiredSub.endsAt,
          jobsUsedInPeriod: 2,
          jobQuotaFairUse: 5,
        }),
      ],
      subscriptions: [expiredSub],
    });
    await h.stateService.createJob(jobCreateInput());
    await walkToArrivedDrop(h.stateService);

    const delivered = await h.stateService.transitionJob({
      jobId: 'job_1',
      companyId: 'comp_a',
      from: 'arrived_drop',
      to: 'delivered',
      actor: { type: 'rider', id: 'rider_1' },
      leaseToken: lease.leaseToken,
      now: new Date(NOW.getTime() + 120_000),
    });
    expect(delivered).toMatchObject({ status: 'delivered' });
    expect(h.usage.subscriptions.rows[0]).toMatchObject({
      jobsUsed: 3,
      countedJobIds: ['job_1'],
    });
    expect(h.usage.riders.rows[0]).toMatchObject({
      jobsUsedInPeriod: 3,
      usageCountedJobIds: ['job_1'],
    });
    expect(h.usage.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.usage.recorded',
        entity: 'delivery.riderSubscription',
        entityId: 'rsub_1',
        after: expect.objectContaining({ jobId: 'job_1', jobsUsed: 3, source: 'subscription' }),
      }),
    );
    const usageAuditCount = h.usage.audit.write.mock.calls.filter(
      (call: any[]) => call[0]?.action === 'delivery.rider.usage.recorded',
    ).length;

    // Duplicate delivered transition is rejected by the state machine and
    // never double-counts usage.
    await expect(
      h.stateService.transitionJob({
        jobId: 'job_1',
        companyId: 'comp_a',
        from: 'delivered',
        to: 'delivered',
        actor: { type: 'system' },
        now: new Date(NOW.getTime() + 125_000),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.usage.subscriptions.rows[0].jobsUsed).toBe(3);
    expect(
      h.usage.audit.write.mock.calls.filter(
        (call: any[]) => call[0]?.action === 'delivery.rider.usage.recorded',
      ).length,
    ).toBe(usageAuditCount);

    // Plan remains expired: new offers are still blocked after completion.
    const gateAfter = makeGateHarness({
      ...expiredSub,
      jobsUsed: h.usage.subscriptions.rows[0].jobsUsed,
      countedJobIds: h.usage.subscriptions.rows[0].countedJobIds,
    });
    const stillBlocked = await gateAfter.gate.checkRiderForOffer('rider_1', ELIGIBILITY_JOB, {
      now: NOW,
    });
    expect(stillBlocked.eligible).toBe(false);
    expect(stillBlocked.reasonCodes).toEqual(['SUBSCRIPTION_EXPIRED']);
  });

  it('fair-use quota exhaustion blocks new offers while an in-flight job can still finish and becomes over-limit', async () => {
    const exhaustedSub = makeSubscription({
      status: 'active',
      startsAt: new Date('2026-12-19T00:00:00.000Z'),
      endsAt: new Date('2026-12-20T00:00:00.000Z'),
      jobsUsed: 5,
      jobQuotaFairUse: 5,
      countedJobIds: ['job_prev'],
    });
    const gateHarness = makeGateHarness(exhaustedSub);
    const blocked = await gateHarness.gate.checkRiderForOffer('rider_1', ELIGIBILITY_JOB, {
      now: NOW,
    });
    expect(blocked.eligible).toBe(false);
    expect(blocked.reasonCodes).toEqual(['FAIR_USE_QUOTA_EXCEEDED']);
    expect(blocked.blockingReasons[0].detail).toEqual({ used: 5, quota: 5 });
    const quotaRanking = await gateHarness.matching.rankRidersForJob(
      ['rider_1'],
      ELIGIBILITY_JOB,
      { now: NOW },
    );
    expect(quotaRanking).toMatchObject({ eligibleCount: 0, ranked: [] });
    expect(quotaRanking.excluded[0].reasonCodes).toContain('FAIR_USE_QUOTA_EXCEEDED');

    // One job below quota is allowed to receive offers.
    const belowGate = makeGateHarness({ ...exhaustedSub, jobsUsed: 4 });
    expect(
      (await belowGate.gate.checkRiderForOffer('rider_1', ELIGIBILITY_JOB, { now: NOW })).eligible,
    ).toBe(true);

    const h = makeJobMachineHarness({
      riders: [makeRider({ jobsUsedInPeriod: 5, jobQuotaFairUse: 5 })],
      subscriptions: [exhaustedSub],
    });
    await h.stateService.createJob(jobCreateInput({ jobId: 'job_quota' }));
    await walkToArrivedDrop(h.stateService, 'job_quota');
    const delivered = await h.stateService.transitionJob({
      jobId: 'job_quota',
      companyId: 'comp_a',
      from: 'arrived_drop',
      to: 'delivered',
      actor: { type: 'rider', id: 'rider_1' },
      leaseToken: lease.leaseToken,
      now: new Date(NOW.getTime() + 120_000),
    });
    expect(delivered.status).toBe('delivered');
    expect(h.usage.subscriptions.rows[0]).toMatchObject({
      jobsUsed: 6,
      countedJobIds: ['job_prev', 'job_quota'],
    });
    expect(h.usage.riders.rows[0].jobsUsedInPeriod).toBe(6);

    // Over-limit persists on the gate.
    const overGate = makeGateHarness({
      ...exhaustedSub,
      jobsUsed: h.usage.subscriptions.rows[0].jobsUsed,
      countedJobIds: h.usage.subscriptions.rows[0].countedJobIds,
    });
    const overBlocked = await overGate.gate.checkRiderForOffer('rider_1', ELIGIBILITY_JOB, {
      now: NOW,
    });
    expect(overBlocked.eligible).toBe(false);
    expect(overBlocked.reasonCodes).toEqual(['FAIR_USE_QUOTA_EXCEEDED']);
    expect(overBlocked.blockingReasons[0].detail).toEqual({ used: 6, quota: 5 });
  });
});
