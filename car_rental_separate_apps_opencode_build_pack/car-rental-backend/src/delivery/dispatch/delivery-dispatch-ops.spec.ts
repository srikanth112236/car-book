import 'reflect-metadata';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PATH_METADATA, METHOD_METADATA } from '@nestjs/common/constants';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { isNotificationEventKey } from '../../notifications/notification-events';
import { DeliveryDispatchOpsController } from './delivery-dispatch-ops.controller';
import { DeliveryProofAdminController } from '../proof/delivery-proof.controller';
import { DeliveryDispatchOpsService } from './delivery-dispatch-ops.service';
import { DispatchAcceptService } from './dispatch-accept.service';
import { RiderLockService } from './rider-lock.service';
import { WaveDispatchService } from './wave-dispatch.service';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';

const T0 = new Date('2026-12-19T10:00:00.000Z');
const T1 = new Date('2026-12-19T11:00:00.000Z');

function offsetSec(base: Date, seconds: number): Date {
  return new Date(base.getTime() + seconds * 1000);
}

const adminUser = {
  sub: 'admin_1',
  id: 'admin_1',
  companyId: 'comp_a',
  role: 'TENANT_ADMIN',
  isTenantAdmin: true,
  branchIds: [],
  allBranches: true,
  roleIds: [],
  permissions: ['*'],
} as any;

// ---------------------------------------------------------------------------
// In-memory Mongoose-like model + query/update operators (atomic synchronous operations)
// ---------------------------------------------------------------------------

interface UniqueIndex {
  name: string;
  fields: string[];
  partial?: (doc: any) => boolean;
}

const ASSIGNMENT_UNIQUE_INDEXES: UniqueIndex[] = [
  { name: 'ux_deliveryassignments_active_job', fields: ['jobId'], partial: (d) => d.isActive === true },
  { name: 'ux_deliveryassignments_active_rider', fields: ['riderId'], partial: (d) => d.isActive === true },
];

function cloneDoc(doc: any): any {
  return doc && typeof doc === 'object' ? { ...doc } : doc;
}

function getPath(doc: any, path: string): any {
  return String(path)
    .split('.')
    .reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), doc);
}

function setPath(doc: any, path: string, value: any): void {
  const parts = String(path).split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target[parts[i]] || typeof target[parts[i]] !== 'object') target[parts[i]] = {};
    target = target[parts[i]];
  }
  target[parts[parts.length - 1]] = value;
}

function deletePath(doc: any, path: string): void {
  const parts = String(path).split('.');
  let target = doc;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!target || typeof target !== 'object') return;
    target = target[parts[i]];
  }
  if (target && typeof target === 'object') delete target[parts[parts.length - 1]];
}

function toComparable(value: any): number | null {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const time = new Date(value).getTime();
    if (Number.isFinite(time)) return time;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

function valuesEqual(actual: any, expected: any): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (expected instanceof Date || actual instanceof Date) {
    const a = actual instanceof Date ? actual : new Date(actual);
    const b = expected instanceof Date ? expected : new Date(expected);
    return Number.isFinite(a.getTime()) && Number.isFinite(b.getTime()) && a.getTime() === b.getTime();
  }
  if (typeof expected === 'boolean' || typeof actual === 'boolean') return Boolean(actual) === Boolean(expected);
  if (typeof expected === 'number' || typeof actual === 'number') return Number(actual) === Number(expected);
  return actual === expected || String(actual) === String(expected);
}

function matchesCondition(actual: any, expected: any): boolean {
  if (expected instanceof RegExp) return expected.test(String(actual ?? ''));
  if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
    if ('$regex' in expected) {
      const re = new RegExp(String(expected.$regex), String(expected.$options || ''));
      return re.test(String(actual ?? ''));
    }
    for (const [op, value] of Object.entries(expected)) {
      if (op === '$in') {
        if (!(value as any[]).some((entry) => valuesEqual(actual, entry))) return false;
      } else if (op === '$lte') {
        const a = toComparable(actual);
        const b = toComparable(value);
        if (a === null || b === null || !(a <= b)) return false;
      } else if (op === '$gte') {
        const a = toComparable(actual);
        const b = toComparable(value);
        if (a === null || b === null || !(a >= b)) return false;
      } else if (op === '$gt') {
        const a = toComparable(actual);
        const b = toComparable(value);
        if (a === null || b === null || !(a > b)) return false;
      } else if (op === '$lt') {
        const a = toComparable(actual);
        const b = toComparable(value);
        if (a === null || b === null || !(a < b)) return false;
      } else if (op === '$ne') {
        if (valuesEqual(actual, value)) return false;
      } else if (op === '$exists') {
        if (Boolean(value) !== (actual !== undefined)) return false;
      } else if (op === '$options') {
        continue;
      } else {
        return false;
      }
    }
    return true;
  }
  return valuesEqual(actual, expected);
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$and') {
      if (!(expected as any[]).every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (!matchesCondition(getPath(doc, key), expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: Record<string, any>): void {
  for (const [key, value] of Object.entries(update.$set ?? {})) setPath(doc, key, value);
  for (const key of Object.keys(update.$unset ?? {})) deletePath(doc, key);
  for (const [key, value] of Object.entries(update.$inc ?? {})) {
    setPath(doc, key, Number(getPath(doc, key) ?? 0) + Number(value));
  }
  for (const [key, value] of Object.entries(update.$push ?? {})) {
    const cur = getPath(doc, key);
    const arr = Array.isArray(cur) ? cur : [];
    arr.push(value);
    setPath(doc, key, arr);
  }
}

function compareSort(a: any, b: any, key: string): number {
  const av = getPath(a, key);
  const bv = getPath(b, key);
  if (av instanceof Date || bv instanceof Date) {
    return new Date(av).getTime() - new Date(bv).getTime();
  }
  if (av === bv) return 0;
  return av > bv ? 1 : -1;
}

class FakeModel {
  docs: any[];
  uniqueIndexes: UniqueIndex[];
  db: any = undefined;
  private seq = 0;

  constructor(docs: any[] = [], options: { uniqueIndexes?: UniqueIndex[] } = {}) {
    this.docs = docs.map((doc) => cloneDoc(doc));
    this.uniqueIndexes = options.uniqueIndexes ?? [];
  }

  find(filter: Record<string, any>) {
    let rows = this.docs.filter((doc) => matchesFilter(doc, filter)).map(cloneDoc);
    const q: any = {
      sort(spec: Record<string, 1 | -1>) {
        if (spec) {
          const entries = Object.entries(spec);
          rows.sort((a, b) => {
            for (const [key, dir] of entries) {
              const diff = compareSort(a, b, key);
              if (diff !== 0) return diff * dir;
            }
            return 0;
          });
        }
        return q;
      },
      skip(n: number) {
        rows = rows.slice(n);
        return q;
      },
      limit(n: number) {
        rows = rows.slice(0, n);
        return q;
      },
      select() {
        return q;
      },
      session() {
        return q;
      },
      lean: async () => rows,
    };
    q.then = (resolve: any, reject: any) => Promise.resolve(rows).then(resolve, reject);
    return q;
  }

  findOne(filter: Record<string, any>) {
    const doc = this.docs.find((row) => matchesFilter(row, filter)) ?? null;
    const q: any = {
      select() {
        return q;
      },
      session() {
        return q;
      },
      lean: async () => (doc ? cloneDoc(doc) : null),
    };
    q.then = (resolve: any, reject: any) => Promise.resolve(doc ? cloneDoc(doc) : null).then(resolve, reject);
    return q;
  }

  async create(input: any, _options?: any): Promise<any> {
    if (Array.isArray(input)) return input.map((entry) => this.createOne(entry));
    return this.createOne(input);
  }

  private createOne(input: any): any {
    const doc = cloneDoc(input);
    for (const index of this.uniqueIndexes) {
      if (index.partial && !index.partial(doc)) continue;
      const conflict = this.docs.find((existing) => {
        if (index.partial && !index.partial(existing)) return false;
        return index.fields.every((field) => valuesEqual(existing[field], doc[field]));
      });
      if (conflict) {
        const err: any = new Error(
          `E11000 duplicate key error collection: test index: ${index.name} dup key: { ${index.fields
            .map((f) => `${f}: "${doc[f]}"`)
            .join(', ')} }`,
        );
        err.code = 11000;
        err.keyPattern = Object.fromEntries(index.fields.map((field) => [field, 1]));
        throw err;
      }
    }
    this.seq += 1;
    const stored = { _id: `fake_${this.seq}`, ...doc };
    this.docs.push(stored);
    return cloneDoc(stored);
  }

  async findOneAndUpdate(filter: Record<string, any>, update: Record<string, any>, _options?: any) {
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return null;
    applyUpdate(doc, update);
    return cloneDoc(doc);
  }

  async updateOne(filter: Record<string, any>, update: Record<string, any>, _options?: any) {
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(doc, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async updateMany(filter: Record<string, any>, update: Record<string, any>, _options?: any) {
    let count = 0;
    for (const doc of this.docs) {
      if (!matchesFilter(doc, filter)) continue;
      applyUpdate(doc, update);
      count += 1;
    }
    return { matchedCount: count, modifiedCount: count };
  }

  async deleteOne(filter: Record<string, any>, _options?: any) {
    const index = this.docs.findIndex((row) => matchesFilter(row, filter));
    if (index < 0) return { deletedCount: 0 };
    this.docs.splice(index, 1);
    return { deletedCount: 1 };
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function makeJob(overrides: Record<string, any> = {}): any {
  return {
    jobId: 'job_1',
    jobNumber: 'DEL-20261219-JOB01',
    companyId: 'comp_a',
    status: 'rider_assigned',
    vehicleClass: '2W',
    pickup: {
      locality: 'Indiranagar',
      city: 'Bengaluru',
      pincode: '560038',
      line1: '12 100ft road',
      geo: { lat: 12.9716, lng: 77.5946 },
    },
    drop: {
      locality: 'Koramangala',
      city: 'Bengaluru',
      pincode: '560034',
      line1: '99 80ft road',
      geo: { lat: 12.9352, lng: 77.6245 },
    },
    parcel: { weightKg: 2, volumeCbm: 0.003, category: 'small_parcel' },
    pricingSnapshot: {
      distanceKm: 6.5,
      total: 245.44,
      payoutPreview: 183.04,
      pricingRuleSnapshot: { zoneId: 'zone_blr' },
    },
    payment: { mode: 'prepaid', amount: 245.44 },
    customerId: 'cust_1',
    customerUserId: 'user_cust_1',
    customerContact: { phone: '9876543210' },
    assignment: {
      assignmentId: 'asg_old',
      riderId: 'rider_old',
      offerId: 'off_old',
      status: 'accepted',
      leaseToken: 'lease_old_token',
      leaseIssuedAt: offsetSec(T0, -300),
      leaseExpiresAt: offsetSec(T0, 3300),
    },
    timeline: [
      { status: 'rider_assigned', at: offsetSec(T0, -300), actor: { type: 'rider', id: 'rider_old' } },
    ],
    proofOfPickup: { photoRefs: ['p1'] },
    proofOfDrop: {},
    dispatch: { startedAt: offsetSec(T0, -300), wave: 1, offersIssued: 1 },
    version: 1,
    eventSequence: 2,
    createdAt: offsetSec(T0, -600),
    ...overrides,
  };
}

function makeRider(riderId: string, overrides: Record<string, any> = {}): any {
  return {
    riderId,
    companyId: 'comp_a',
    phone: '9876543210',
    status: 'active',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    suspended: false,
    supportBlocked: false,
    vehicleClasses: ['2W'],
    zoneIds: ['zone_blr'],
    ...overrides,
  };
}

function makeAvailability(riderId: string, overrides: Record<string, any> = {}): any {
  return {
    riderId,
    companyId: 'comp_a',
    status: 'ONLINE',
    acceptingJobs: true,
    version: 0,
    ...overrides,
  };
}

function makeAssignment(overrides: Record<string, any> = {}): any {
  return {
    assignmentId: 'asg_old',
    companyId: 'comp_a',
    jobId: 'job_1',
    riderId: 'rider_old',
    offerId: 'off_old',
    status: 'accepted',
    isActive: true,
    leaseToken: 'lease_old_token',
    leaseIssuedAt: offsetSec(T0, -300),
    leaseExpiresAt: offsetSec(T0, 3300),
    assignedAt: offsetSec(T0, -300),
    acceptedAt: offsetSec(T0, -290),
    assignedBy: 'rider_accept',
    version: 0,
    ...overrides,
  };
}

function makeOffer(overrides: Record<string, any> = {}): any {
  return {
    offerId: 'off_old',
    companyId: 'comp_a',
    jobId: 'job_1',
    riderId: 'rider_old',
    score: 88,
    scoreBreakdown: {},
    wave: 1,
    expiresAt: offsetSec(T0, 3300),
    sentAt: offsetSec(T0, -300),
    status: 'accepted',
    offerSnapshot: { pickupArea: { locality: 'Indiranagar' } },
    version: 1,
    ...overrides,
  };
}

function makeNotificationMock() {
  const notifications: any = {
    notify: jest.fn(async (companyId: string, input: any) => ({
      _id: `ntf_${notifications.notify.mock.calls.length}`,
      companyId,
      ...input,
    })),
  };
  return notifications;
}

function defaultHarnessData() {
  return {
    jobs: [makeJob()],
    assignments: [makeAssignment()],
    offers: [
      makeOffer(),
      makeOffer({
        offerId: 'off_open',
        riderId: 'rider_other',
        status: 'sent',
        version: 0,
        expiresAt: offsetSec(T0, 15),
        sentAt: offsetSec(T0, -5),
      }),
    ],
    riders: [makeRider('rider_old'), makeRider('rider_new'), makeRider('rider_other')],
    availabilities: [
      makeAvailability('rider_old', {
        status: 'BUSY',
        activeJobId: 'job_1',
        activeAssignmentId: 'asg_old',
        version: 0,
      }),
      makeAvailability('rider_new'),
      makeAvailability('rider_other'),
    ],
  };
}

class FakeMatchingService {
  bucketIds: string[] = [];
  rankedByRider = new Map<string, any>();
  excludedByRider = new Map<string, string[]>();
  bucketCalls: any[] = [];
  rankCalls: any[] = [];

  async findCandidateRiderIdsForBucket(job: any, options: any) {
    this.bucketCalls.push({ job, options });
    return { riderIds: [...this.bucketIds], h3Cells: ['h3_test'], filter: { companyId: job.companyId } };
  }

  async rankRidersForJob(riderIds: string[], job: any, options: any, metricsById: any) {
    this.rankCalls.push({ riderIds: [...riderIds], job, options, metricsById });
    const ranked: any[] = [];
    const excluded: any[] = [];
    for (const riderId of riderIds) {
      if (this.excludedByRider.has(riderId)) {
        excluded.push({ riderId, reasonCodes: this.excludedByRider.get(riderId) });
        continue;
      }
      const row = this.rankedByRider.get(riderId) ?? rankedRow(riderId);
      ranked.push({ ...row, riderId });
    }
    ranked.sort((a, b) => b.score - a.score || String(a.riderId).localeCompare(String(b.riderId)));
    return {
      jobId: job.jobId,
      companyId: job.companyId,
      eligibleCount: ranked.length,
      rejectedCount: excluded.length,
      ranked,
      excluded,
      routing: {
        provider: 'fake-matching',
        exactRouteTopN: 24,
        exactRouteAttempted: [],
        exactRouteSucceeded: [],
        approximateRiderIds: [],
        fallbackUsed: false,
        warnings: [],
      },
    };
  }
}

function rankedRow(riderId: string, overrides: Record<string, any> = {}): any {
  const distanceKm = overrides.distanceKm ?? 1;
  const etaToPickupMin = overrides.etaToPickupMin ?? 4;
  const score = overrides.score ?? 80;
  return {
    riderId,
    score,
    rawScore: score,
    penaltyTotal: 0,
    penalties: {},
    components: { roadEtaToPickup: 0.8, rating: 0.9 },
    weightedContributions: {},
    baseWeights: {},
    weights: {},
    weightTotal: 95,
    planPriorityWeight: 5,
    eta: {
      toPickupMin: etaToPickupMin,
      distanceKm,
      approximate: overrides.approximate === true,
      source: overrides.source ?? 'test-routing',
    },
    warnings: [],
    tieBreaker: { score, etaToPickupMin, riderId },
  };
}

function makeOpsHarness(
  data: {
    jobs?: any[];
    assignments?: any[];
    offers?: any[];
    riders?: any[];
    availabilities?: any[];
    zones?: any[];
    matching?: FakeMatchingService;
  } = {},
) {
  const seed = defaultHarnessData();
  const jobsModel = new FakeModel(data.jobs ?? seed.jobs);
  const assignmentsModel = new FakeModel(data.assignments ?? seed.assignments, {
    uniqueIndexes: ASSIGNMENT_UNIQUE_INDEXES,
  });
  const offersModel = new FakeModel(data.offers ?? seed.offers);
  const ridersModel = new FakeModel(data.riders ?? seed.riders);
  const availModel = new FakeModel(data.availabilities ?? seed.availabilities);
  const zonesModel = new FakeModel(data.zones ?? []);
  const realtime = {
    publishToJob: jest.fn(async () => ({})),
    publishToRider: jest.fn(async () => ({})),
    publishToZone: jest.fn(async () => ({})),
  };
  const eventsModel = new FakeModel([]);
  const stopsModel = new FakeModel([]);
  const parcelsModel = new FakeModel([]);
  const outbox = { enqueue: jest.fn(async () => undefined) };
  const audit = { write: jest.fn(async () => undefined) };
  const notifications = makeNotificationMock();
  const stateService = new DeliveryJobStateMachineService(
    jobsModel as any,
    stopsModel as any,
    parcelsModel as any,
    eventsModel as any,
    outbox as any,
    audit as any,
  );
  const matching = data.matching ?? new FakeMatchingService();
  const lockService = new RiderLockService(undefined);
  const waveService = new WaveDispatchService(
    matching as any,
    stateService as any,
    offersModel as any,
    assignmentsModel as any,
    availModel as any,
    audit as any,
  );
  const ops = new DeliveryDispatchOpsService(
    jobsModel as any,
    assignmentsModel as any,
    offersModel as any,
    ridersModel as any,
    availModel as any,
    stateService as any,
    waveService as any,
    lockService as any,
    audit as any,
    notifications as any,
    zonesModel as any,
    realtime as any,
  );
  const accept = new DispatchAcceptService(
    offersModel as any,
    assignmentsModel as any,
    jobsModel as any,
    availModel as any,
    stateService as any,
    lockService as any,
    audit as any,
    outbox as any,
  );
  return {
    ops,
    accept,
    wave: waveService,
    stateService,
    lockService,
    matching,
    realtime,
    jobsModel,
    assignmentsModel,
    offersModel,
    ridersModel,
    availModel,
    zonesModel,
    eventsModel,
    outbox,
    audit,
    notifications,
  };
}

function auditActions(audit: any): string[] {
  return audit.write.mock.calls.map((call: any[]) => call[0].action);
}

// ---------------------------------------------------------------------------
// Manual reassign + lease revoke + notifications
// ---------------------------------------------------------------------------

describe('delivery dispatch ops manual reassign (Chunk 3.7)', () => {
  it('reassigns job atomically: old assignment reassigned/lease revoked, new assignment/lease, old rider released, offers cancelled, job snapshot/event/audit, notifications to both riders + customer', async () => {
    const h = makeOpsHarness();
    const result = await h.ops.reassignJob(
      adminUser,
      'job_1',
      { riderId: 'rider_new', reason: 'Rider unreachable, customer waiting', revokeOldLease: true },
      { now: T0, env: {}, leaseTtlSeconds: 600 },
    );

    expect(result).toMatchObject({
      jobId: 'job_1',
      jobNumber: 'DEL-20261219-JOB01',
      status: 'rider_assigned',
      version: 2,
      vehicleClass: '2W',
      riderId: 'rider_new',
      assignmentId: expect.stringMatching(/^asg_/),
    });
    expect(result.jobId).toBe('job_1');
    expect(result.reassign).toMatchObject({
      jobId: 'job_1',
      fromRiderId: 'rider_old',
      toRiderId: 'rider_new',
      previousAssignmentId: 'asg_old',
      assignmentId: result.assignmentId,
      leaseTtlSeconds: 600,
      leaseExpiresAt: offsetSec(T0, 600).toISOString(),
      oldLeaseRevoked: true,
      reason: 'Rider unreachable, customer waiting',
      offersCancelled: 1,
    });
    expect(result.reassign.notifications.map((n: any) => [n.party, n.ok])).toEqual([
      ['old_rider', true],
      ['new_rider', true],
      ['customer', true],
    ]);

    // Old assignment is terminal + inactive + lease revoked (unique partial indexes freed).
    const oldDoc = h.assignmentsModel.docs.find((a: any) => a.assignmentId === 'asg_old');
    expect(oldDoc).toMatchObject({
      status: 'reassigned',
      isActive: false,
      endedAt: T0,
      leaseRevokedAt: T0,
      reassignmentReason: 'Rider unreachable, customer waiting',
      version: 1,
    });
    // New assignment active + lease issued.
    const newDoc = h.assignmentsModel.docs.find((a: any) => a.assignmentId === result.assignmentId);
    expect(newDoc).toMatchObject({
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_new',
      status: 'assigned',
      isActive: true,
      leaseIssuedAt: T0,
      leaseExpiresAt: offsetSec(T0, 600),
      assignedAt: T0,
      assignedBy: 'admin:admin_1',
      reassignmentReason: 'Rider unreachable, customer waiting',
      version: 0,
    });
    expect(newDoc.leaseToken).toMatch(/^lease_/);
    expect(newDoc.leaseToken).not.toBe('lease_old_token');
    // Tracking snapshot on the job carries the new rider live (masked phone only).
    expect(h.jobsModel.docs[0].assignment.rider).toMatchObject({
      name: 'rider_new',
      vehicleClass: '2W',
      phoneMasked: '98******10',
    });
    expect(JSON.stringify(h.jobsModel.docs[0].assignment.rider)).not.toContain('9876543210');
    expect(h.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'tracking:updated',
      expect.objectContaining({
        jobId: 'job_1',
        status: 'rider_assigned',
        rider: expect.objectContaining({ name: 'rider_new', vehicleClass: '2W' }),
        tracking: expect.objectContaining({
          status: 'rider_assigned',
          rider: expect.objectContaining({ phoneMasked: '98******10' }),
        }),
      }),
    );

    // Old rider availability released to IDLE; target becomes BUSY.
    const oldAvail = h.availModel.docs.find((a: any) => a.riderId === 'rider_old');
    expect(oldAvail).toMatchObject({ status: 'IDLE', version: 1 });
    expect(oldAvail.activeJobId).toBeUndefined();
    expect(oldAvail.activeAssignmentId).toBeUndefined();
    const newAvail = h.availModel.docs.find((a: any) => a.riderId === 'rider_new');
    expect(newAvail).toMatchObject({
      status: 'BUSY',
      activeJobId: 'job_1',
      activeAssignmentId: result.assignmentId,
      version: 1,
    });

    // Open offer cancelled; old accepted offer kept as history.
    const openOffer = h.offersModel.docs.find((o: any) => o.offerId === 'off_open');
    expect(openOffer).toMatchObject({
      status: 'cancelled',
      cancelledAt: T0,
      cancelReason: 'ADMIN_REASSIGNED',
      version: 1,
    });
    expect(h.offersModel.docs.find((o: any) => o.offerId === 'off_old').status).toBe('accepted');

    // Job snapshot + timeline + event + outbox.
    const jobDoc = h.jobsModel.docs.find((j: any) => j.jobId === 'job_1');
    expect(jobDoc).toMatchObject({
      status: 'rider_assigned',
      version: 2,
      eventSequence: 3,
    });
    expect(jobDoc.assignment).toMatchObject({
      assignmentId: result.assignmentId,
      riderId: 'rider_new',
      status: 'assigned',
      leaseToken: newDoc.leaseToken,
      leaseIssuedAt: T0,
      leaseExpiresAt: offsetSec(T0, 600),
      reason: 'Rider unreachable, customer waiting',
      reassignedFrom: {
        riderId: 'rider_old',
        assignmentId: 'asg_old',
        reason: 'Rider unreachable, customer waiting',
      },
    });
    expect(jobDoc.timeline).toHaveLength(2);
    expect(jobDoc.timeline[1]).toMatchObject({
      status: 'rider_assigned',
      reason: 'admin_reassign',
      actor: expect.objectContaining({ type: 'admin', id: 'admin_1' }),
    });
    expect(h.eventsModel.docs).toHaveLength(1);
    expect(h.eventsModel.docs[0]).toMatchObject({ jobId: 'job_1', sequence: 3, type: 'job.state_changed' });
    const outboxEvents = h.outbox.enqueue.mock.calls.map((c: any[]) => c[0]);
    expect(outboxEvents).toHaveLength(1);
    expect(outboxEvents[0]).toMatchObject({
      type: 'job.state_changed',
      payload: expect.objectContaining({
        reassigned: true,
        reason: 'Rider unreachable, customer waiting',
        previousRiderId: 'rider_old',
        newRiderId: 'rider_new',
      }),
    });

    // Lease rejection: old assignment lease revoked; old token cannot mutate job; new lease valid.
    await expect(
      h.accept.assertAssignmentLease({
        companyId: 'comp_a',
        jobId: 'job_1',
        leaseToken: 'lease_old_token',
        now: offsetSec(T0, 1),
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'ASSIGNMENT_LEASE_REVOKED' }),
    });
    await expect(
      h.stateService.transitionJob({
        jobId: 'job_1',
        companyId: 'comp_a',
        from: 'rider_assigned',
        to: 'en_route_pickup',
        actor: { type: 'rider', id: 'rider_old' },
        leaseToken: 'lease_old_token',
        now: offsetSec(T0, 1),
      }),
    ).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/lease/i) });
    const checkedNewLease = await h.accept.assertAssignmentLease({
      companyId: 'comp_a',
      jobId: 'job_1',
      assignmentId: result.assignmentId,
      riderId: 'rider_new',
      leaseToken: newDoc.leaseToken,
      now: offsetSec(T0, 1),
    });
    expect(checkedNewLease).toMatchObject({
      assignmentId: result.assignmentId,
      riderId: 'rider_new',
      status: 'assigned',
      isActive: true,
    });

    // Notifications: old rider, new rider, customer; no lease token leaked.
    const notifyCalls = h.notifications.notify.mock.calls.map((c: any[]) => ({ companyId: c[0], input: c[1] }));
    expect(notifyCalls).toHaveLength(3);
    const oldNotify = notifyCalls.find((c: any) => c.input.data?.riderRole === 'former_rider');
    const newNotify = notifyCalls.find((c: any) => c.input.data?.riderRole === 'assigned_rider');
    const customerNotify = notifyCalls.find((c: any) => c.input.data?.recipientType === 'customer');
    expect(oldNotify).toMatchObject({
      companyId: 'comp_a',
      input: {
        event: 'delivery.job.reassigned',
        channel: 'in-app',
        data: expect.objectContaining({
          recipientRiderId: 'rider_old',
          newRiderId: 'rider_new',
          reason: 'Rider unreachable, customer waiting',
        }),
      },
    });
    expect(oldNotify.input.body).toContain('DEL-20261219-JOB01');
    expect(oldNotify.input.body).toContain('Rider unreachable, customer waiting');
    expect(newNotify).toMatchObject({
      input: {
        event: 'delivery.job.reassigned',
        data: expect.objectContaining({
          recipientRiderId: 'rider_new',
          assignmentId: result.assignmentId,
          pickupArea: expect.objectContaining({ locality: 'Indiranagar' }),
        }),
      },
    });
    expect(customerNotify).toMatchObject({
      input: {
        event: 'delivery.job.reassigned',
        customerId: 'cust_1',
        userId: 'user_cust_1',
        to: '9876543210',
        data: expect.objectContaining({ jobId: 'job_1', role: 'customer' }),
      },
    });
    expect(new Set(notifyCalls.map((c: any) => c.input.idempotencyKey)).size).toBe(3);
    expect(JSON.stringify(notifyCalls)).not.toContain(newDoc.leaseToken);
    expect(isNotificationEventKey('delivery.job.reassigned')).toBe(true);
    expect(isNotificationEventKey('delivery.job.redispatched')).toBe(true);

    // Audit reason/lease/parties before/after.
    const auditEntry = h.audit.write.mock.calls
      .map((c: any[]) => c[0])
      .find((entry: any) => entry.action === 'delivery.job.reassign');
    expect(auditEntry).toMatchObject({
      companyId: 'comp_a',
      actorId: 'admin_1',
      entity: 'delivery.job',
      entityId: 'job_1',
      before: {
        status: 'rider_assigned',
        riderId: 'rider_old',
        assignmentId: 'asg_old',
      },
      after: {
        status: 'rider_assigned',
        riderId: 'rider_new',
        assignmentId: result.assignmentId,
        leaseExpiresAt: offsetSec(T0, 600).toISOString(),
        reason: 'Rider unreachable, customer waiting',
        revokeOldLease: true,
        oldLeaseRevoked: true,
        offersCancelled: 1,
        previousRiderId: 'rider_old',
      },
    });
    expect(auditEntry.after.notifications).toHaveLength(3);
    expect(auditActions(h.audit)).toEqual(
      expect.arrayContaining(['delivery.job.reassign', 'delivery.job.transition']),
    );
  });

  it('supports reassign from searching_rider (no old rider), and from en_route_pickup resetting to rider_assigned', async () => {
    const h = makeOpsHarness({
      jobs: [makeJob({ status: 'searching_rider', assignment: {}, version: 3, timeline: [] })],
      assignments: [],
      offers: [makeOffer({ offerId: 'off_sent', riderId: 'rider_new', status: 'sent', version: 0 })],
      availabilities: [makeAvailability('rider_old'), makeAvailability('rider_new'), makeAvailability('rider_other')],
    });
    const result = await h.ops.reassignJob(
      adminUser,
      'job_1',
      { riderId: 'rider_new', reason: 'Manual admin assignment for urgent order', revokeOldLease: true },
      { now: T0, env: {}, leaseTtlSeconds: 600 },
    );
    expect(result.reassign).toMatchObject({
      fromRiderId: null,
      toRiderId: 'rider_new',
      previousAssignmentId: null,
      oldLeaseRevoked: true,
      offersCancelled: 1,
    });
    expect(result.riderId).toBe('rider_new');
    expect(result.status).toBe('rider_assigned');
    expect(result.reassign.notifications.map((n: any) => n.party)).toEqual(['new_rider', 'customer']);
    expect(
      h.assignmentsModel.docs.filter((a: any) => a.isActive === true).map((a: any) => a.riderId),
    ).toEqual(['rider_new']);
    expect(h.assignmentsModel.docs).toHaveLength(1);
    expect(h.jobsModel.docs[0].assignment.assignmentId).toBe(result.assignmentId);
    expect(h.offersModel.docs[0]).toMatchObject({ status: 'cancelled', cancelReason: 'ADMIN_REASSIGNED' });

    const h2 = makeOpsHarness({
      jobs: [makeJob({ status: 'en_route_pickup', version: 4 })],
    });
    const result2 = await h2.ops.reassignJob(
      adminUser,
      'job_1',
      { riderId: 'rider_new', reason: 'Rider stale GPS / unreachable before pickup' },
      { now: T0, env: {}, leaseTtlSeconds: 600 },
    );
    expect(result2.status).toBe('rider_assigned');
    expect(result2.version).toBe(5);
    expect(h2.jobsModel.docs[0].status).toBe('rider_assigned');
    expect(h2.jobsModel.docs[0].assignment.riderId).toBe('rider_new');
    expect(h2.jobsModel.docs[0].timeline.at(-1)).toMatchObject({
      status: 'rider_assigned',
      reason: 'admin_reassign',
    });
  });

  it('revokeOldLease=false deactivates old assignment as reassigned but leaves leaseRevokedAt unset (old lease still rejected as inactive)', async () => {
    const h = makeOpsHarness();
    const result = await h.ops.reassignJob(
      adminUser,
      'job_1',
      { riderId: 'rider_new', reason: 'Rider requested handover before pickup', revokeOldLease: false },
      { now: T0, env: {}, leaseTtlSeconds: 600 },
    );
    const oldDoc = h.assignmentsModel.docs.find((a: any) => a.assignmentId === 'asg_old');
    expect(oldDoc).toMatchObject({ status: 'reassigned', isActive: false, endedAt: T0 });
    expect(oldDoc.leaseRevokedAt).toBeUndefined();
    await expect(
      h.accept.assertAssignmentLease({
        companyId: 'comp_a',
        jobId: 'job_1',
        assignmentId: 'asg_old',
        leaseToken: 'lease_old_token',
        now: offsetSec(T0, 1),
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'ASSIGNMENT_NOT_ACTIVE' }),
    });
    expect(result.reassign.oldLeaseRevoked).toBe(false);
    const auditEntry = h.audit.write.mock.calls
      .map((c: any[]) => c[0])
      .find((entry: any) => entry.action === 'delivery.job.reassign');
    expect(auditEntry.after).toMatchObject({ revokeOldLease: false, oldLeaseRevoked: false });
  });

  it('does not fail reassign when one party notification fails; reports failed party in audit/result', async () => {
    const h = makeOpsHarness();
    h.notifications.notify.mockRejectedValueOnce(new Error('notification provider down'));
    const result = await h.ops.reassignJob(
      adminUser,
      'job_1',
      { riderId: 'rider_new', reason: 'Rider unreachable, pairing replacement' },
      { now: T0, env: {}, leaseTtlSeconds: 600 },
    );
    expect(result.reassign.notifications).toEqual([
      expect.objectContaining({ party: 'old_rider', ok: false, error: 'notification provider down' }),
      expect.objectContaining({ party: 'new_rider', ok: true }),
      expect.objectContaining({ party: 'customer', ok: true }),
    ]);
    expect(h.assignmentsModel.docs.filter((a: any) => a.isActive === true)).toHaveLength(1);
  });

  it('compensates on standalone when job transition fails: restores old assignment/availability/offers and deletes new assignment', async () => {
    const h = makeOpsHarness();
    jest
      .spyOn(h.stateService, 'transitionJob')
      .mockRejectedValueOnce(new ConflictException('simulated reassign job transition failure'));
    await expect(
      h.ops.reassignJob(
        adminUser,
        'job_1',
        { riderId: 'rider_new', reason: 'Rider unreachable, simulated failure' },
        { now: T0, env: {}, leaseTtlSeconds: 600 },
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(h.assignmentsModel.docs).toHaveLength(1);
    expect(h.assignmentsModel.docs[0]).toMatchObject({
      assignmentId: 'asg_old',
      status: 'accepted',
      isActive: true,
      version: 0,
    });
    expect(h.assignmentsModel.docs[0].leaseRevokedAt).toBeUndefined();
    expect(h.assignmentsModel.docs[0].endedAt).toBeUndefined();
    expect(h.assignmentsModel.docs[0].reassignmentReason).toBeUndefined();
    expect(h.availModel.docs.find((a: any) => a.riderId === 'rider_old')).toMatchObject({
      status: 'BUSY',
      activeJobId: 'job_1',
      activeAssignmentId: 'asg_old',
      version: 0,
    });
    expect(h.availModel.docs.find((a: any) => a.riderId === 'rider_new')).toMatchObject({
      status: 'ONLINE',
      version: 0,
    });
    expect(h.availModel.docs.find((a: any) => a.riderId === 'rider_new').activeJobId).toBeUndefined();
    expect(h.offersModel.docs.find((o: any) => o.offerId === 'off_open')).toMatchObject({
      status: 'sent',
      version: 0,
    });
    expect(h.offersModel.docs.find((o: any) => o.offerId === 'off_open').cancelReason).toBeUndefined();
    expect(h.jobsModel.docs[0]).toMatchObject({ status: 'rider_assigned', version: 1 });
    expect(h.jobsModel.docs[0].assignment.riderId).toBe('rider_old');
    expect(auditActions(h.audit)).not.toContain('delivery.job.reassign');
    expect(h.notifications.notify).not.toHaveBeenCalled();
  });

  it('enforces tenant scoping, reassignable status and target rider/availability eligibility', async () => {
    const base = makeOpsHarness();
    await expect(
      base.ops.reassignJob(adminUser, 'job_1', { riderId: 'rider_new', reason: 'tiny' } as any, {
        now: T0,
        env: {},
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      base.ops.reassignJob(adminUser, 'job_1', { riderId: '', reason: 'valid reason text' } as any, {
        now: T0,
        env: {},
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      base.ops.reassignJob(adminUser, 'missing', { riderId: 'rider_new', reason: 'valid reason text' }, {
        now: T0,
        env: {},
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      base.ops.reassignJob({ ...adminUser, companyId: 'comp_other' }, 'job_1', {
        riderId: 'rider_new',
        reason: 'valid reason text',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const delivered = makeOpsHarness({ jobs: [makeJob({ status: 'delivered' })] });
    await expect(
      delivered.ops.reassignJob(adminUser, 'job_1', { riderId: 'rider_new', reason: 'valid reason text' }, {
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'JOB_NOT_REASSIGNABLE' }),
    });

    const sameRider = makeOpsHarness();
    await expect(
      sameRider.ops.reassignJob(adminUser, 'job_1', { riderId: 'rider_old', reason: 'valid reason text' }, {
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'SAME_RIDER_ALREADY_ASSIGNED' }),
    });

    const missingRider = makeOpsHarness({ riders: [makeRider('rider_old')] });
    await expect(
      missingRider.ops.reassignJob(adminUser, 'job_1', { riderId: 'rider_new', reason: 'valid reason text' }, {
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({ status: 404, response: expect.objectContaining({ code: 'RIDER_NOT_FOUND' }) });

    for (const rider of [
      makeRider('rider_new', { status: 'suspended' }),
      makeRider('rider_new', { suspended: true }),
      makeRider('rider_new', { supportBlocked: true }),
      makeRider('rider_new', { kycStatus: 'pending' }),
      makeRider('rider_new', { cooldownUntil: T1 }),
      makeRider('rider_new', { penaltyHoldUntil: T1 }),
    ]) {
      const blocked = makeOpsHarness({ riders: [makeRider('rider_old'), rider] });
      await expect(
        blocked.ops.reassignJob(adminUser, 'job_1', { riderId: 'rider_new', reason: 'valid reason text' }, {
          now: T0,
          env: {},
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({ code: 'RIDER_NOT_ELIGIBLE' }),
      });
    }

    const targetBusyAssignment = makeOpsHarness({
      assignments: [
        makeAssignment(),
        makeAssignment({
          assignmentId: 'asg_other',
          jobId: 'job_other',
          riderId: 'rider_new',
          offerId: 'off_other',
          leaseToken: 'lease_other',
        }),
      ],
    });
    await expect(
      targetBusyAssignment.ops.reassignJob(adminUser, 'job_1', { riderId: 'rider_new', reason: 'valid reason text' }, {
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'RIDER_ALREADY_ON_ACTIVE_JOB' }),
    });

    for (const availability of [
      undefined,
      makeAvailability('rider_new', { status: 'OFFLINE' }),
      makeAvailability('rider_new', { acceptingJobs: false }),
    ]) {
      const availabilities = [
        makeAvailability('rider_old', { status: 'BUSY', activeJobId: 'job_1', activeAssignmentId: 'asg_old' }),
        ...(availability ? [availability] : []),
      ];
      const bad = makeOpsHarness({ availabilities });
      await expect(
        bad.ops.reassignJob(adminUser, 'job_1', { riderId: 'rider_new', reason: 'valid reason text' }, {
          now: T0,
          env: {},
        }),
      ).rejects.toMatchObject({
        status: 409,
        response: expect.objectContaining({ code: 'RIDER_NOT_AVAILABLE' }),
      });
    }

    const busyAvail = makeOpsHarness({
      availabilities: [
        makeAvailability('rider_old', { status: 'BUSY', activeJobId: 'job_1', activeAssignmentId: 'asg_old' }),
        makeAvailability('rider_new', { status: 'BUSY', activeJobId: 'job_other', activeAssignmentId: 'asg_other' }),
      ],
    });
    await expect(
      busyAvail.ops.reassignJob(adminUser, 'job_1', { riderId: 'rider_new', reason: 'valid reason text' }, {
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'RIDER_ALREADY_ON_ACTIVE_JOB' }),
    });
  });
});

// ---------------------------------------------------------------------------
// Job list/detail + candidate preview + redispatch controls
// ---------------------------------------------------------------------------

describe('delivery dispatch ops job listing, candidate preview and redispatch controls (Chunk 3.7)', () => {
  it('lists tenant-scoped jobs and returns rich job detail with timeline/offers/assignments/proof/lease', async () => {
    const h = makeOpsHarness({
      jobs: [
        makeJob(),
        makeJob({
          jobId: 'job_2',
          jobNumber: 'DEL-20261219-JOB02',
          status: 'searching_rider',
          assignment: {},
          customerId: 'cust_2',
          createdAt: offsetSec(T0, -300),
          version: 0,
        }),
        makeJob({
          jobId: 'job_other_tenant',
          jobNumber: 'DEL-20261219-OTHER',
          companyId: 'comp_b',
        }),
      ],
      offers: [
        makeOffer(),
        makeOffer({
          offerId: 'off_open',
          riderId: 'rider_other',
          status: 'sent',
          sentAt: offsetSec(T0, -5),
          expiresAt: offsetSec(T0, 15),
          version: 0,
        }),
        makeOffer({
          offerId: 'off_pending_2',
          jobId: 'job_2',
          riderId: 'rider_new',
          status: 'sent',
          wave: 2,
          sentAt: T0,
          expiresAt: offsetSec(T0, 15),
          version: 0,
        }),
      ],
      assignments: [makeAssignment()],
    });

    const all = await h.ops.listJobs(adminUser, {});
    expect(all.map((row: any) => row.jobId)).toEqual(['job_2', 'job_1']);
    for (const row of all) {
      expect(row).toMatchObject({
        jobId: expect.any(String),
        jobNumber: expect.any(String),
        status: expect.any(String),
        vehicleClass: '2W',
        total: 245.44,
      });
    }
    const filtered = await h.ops.listJobs(adminUser, { status: 'rider_assigned', q: 'JOB01' });
    expect(filtered.map((row: any) => row.jobId)).toEqual(['job_1']);
    expect(filtered[0].riderId).toBe('rider_old');
    const otherTenant = await h.ops.listJobs({ ...adminUser, companyId: 'comp_b' }, {});
    expect(otherTenant.map((row: any) => row.jobId)).toEqual(['job_other_tenant']);

    const detail = await h.ops.getJobDetail(adminUser, 'job_1');
    expect(detail).toMatchObject({
      jobId: 'job_1',
      jobNumber: 'DEL-20261219-JOB01',
      status: 'rider_assigned',
      version: 1,
      vehicleClass: '2W',
      riderId: 'rider_old',
      assignmentId: 'asg_old',
      timeline: [expect.objectContaining({ status: 'rider_assigned' })],
      lease: {
        leaseIssuedAt: offsetSec(T0, -300).toISOString(),
        leaseExpiresAt: offsetSec(T0, 3300).toISOString(),
        leaseRevokedAt: null,
      },
    });
    expect(detail.offers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ offerId: 'off_old', riderId: 'rider_old', status: 'accepted' }),
        expect.objectContaining({ offerId: 'off_open', riderId: 'rider_other', status: 'sent' }),
      ]),
    );
    expect(detail.assignments).toEqual([
      expect.objectContaining({
        assignmentId: 'asg_old',
        riderId: 'rider_old',
        status: 'accepted',
        isActive: true,
      }),
    ]);
    expect(detail.proof).toEqual([expect.objectContaining({ stage: 'pickup', photoRefs: ['p1'] })]);
    expect(JSON.stringify(detail)).not.toContain('lease_old_token');

    await expect(h.ops.getJobDetail(adminUser, 'missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.ops.getJobDetail({ ...adminUser, companyId: 'comp_b' }, 'job_1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('previews ranked candidates with wave filter, prior offers and manual exclusions without mutating offers', async () => {
    const matching = new FakeMatchingService();
    matching.bucketIds = ['r_a', 'r_b', 'r_c', 'r_far', 'r_x'];
    matching.rankedByRider.set('r_a', rankedRow('r_a', { score: 92, distanceKm: 1, etaToPickupMin: 4 }));
    matching.rankedByRider.set('r_b', rankedRow('r_b', { score: 84, distanceKm: 4, etaToPickupMin: 10 }));
    matching.rankedByRider.set('r_far', rankedRow('r_far', { score: 95, distanceKm: 7, etaToPickupMin: 25 }));
    matching.excludedByRider.set('r_c', ['RIDER_OFFLINE']);
    const priorOffer = makeOffer({
      offerId: 'off_prior',
      jobId: 'job_1',
      riderId: 'r_a',
      status: 'declined',
      declineReason: 'too_far',
      version: 1,
    });
    const h = makeOpsHarness({
      jobs: [
        makeJob({
          status: 'searching_rider',
          assignment: {},
          dispatch: { startedAt: offsetSec(T0, -30), wave: 1, excludedRiderIds: ['r_x'] },
        }),
      ],
      offers: [priorOffer],
      assignments: [],
      matching,
    });
    const preview = await h.ops.previewCandidates(
      adminUser,
      'job_1',
      { wave: 2, limit: 10 },
      { now: T0, env: {} },
    );
    expect(preview).toMatchObject({
      jobId: 'job_1',
      companyId: 'comp_a',
      wave: 2,
      radiusKm: 5,
      maxEtaMin: 20,
      generatedAt: T0.getTime(),
      manuallyExcluded: ['r_x'],
    });
    expect(preview.eligible).toEqual([
      expect.objectContaining({
        riderId: 'r_a',
        score: 92,
        etaToPickupMin: 4,
        distanceKm: 1,
        previousOffer: { offerId: 'off_prior', status: 'declined', wave: 1 },
      }),
      expect.objectContaining({
        riderId: 'r_b',
        score: 84,
        etaToPickupMin: 10,
        distanceKm: 4,
        previousOffer: null,
      }),
    ]);
    expect(preview.waveFiltered).toEqual([
      expect.objectContaining({
        riderId: 'r_far',
        reasonCodes: ['WAVE_DISTANCE_EXCEEDED', 'WAVE_ETA_EXCEEDED'],
      }),
    ]);
    expect(preview.excluded).toEqual([expect.objectContaining({ riderId: 'r_c', reasonCodes: ['RIDER_OFFLINE'] })]);
    expect(preview.priorOffers).toEqual([
      expect.objectContaining({ offerId: 'off_prior', riderId: 'r_a', status: 'declined' }),
    ]);
    expect(matching.bucketCalls[0]).toMatchObject({
      options: { radiusKm: 5, limit: 10, now: T0, allowBatching: false },
    });
    expect(matching.rankCalls[0].riderIds).toEqual(['r_a', 'r_b', 'r_c', 'r_far']);
    expect(matching.rankCalls[0].job.wave).toBe(2);
    expect(h.offersModel.docs).toHaveLength(1);
    expect(h.offersModel.docs[0].status).toBe('declined');

    await expect(h.ops.previewCandidates(adminUser, 'missing', {}, { now: T0, env: {} })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const noPickup = makeOpsHarness({
      jobs: [makeJob({ status: 'searching_rider', assignment: {}, pickup: { locality: 'X' } })],
      offers: [],
      assignments: [],
    });
    await expect(noPickup.ops.previewCandidates(adminUser, 'job_1', {}, { now: T0, env: {} })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('redispatch control persists exclusions, cancels open offers, resets waves, calls normal dispatch, audits and notifies customer', async () => {
    const matching = new FakeMatchingService();
    matching.bucketIds = ['r1', 'r2', 'r3', 'r_new'];
    matching.rankedByRider.set('r1', rankedRow('r1', { score: 95, distanceKm: 0.5, etaToPickupMin: 3 }));
    matching.rankedByRider.set('r2', rankedRow('r2', { score: 90, distanceKm: 0.6, etaToPickupMin: 4 }));
    matching.rankedByRider.set('r3', rankedRow('r3', { score: 88, distanceKm: 0.7, etaToPickupMin: 4 }));
    matching.rankedByRider.set('r_new', rankedRow('r_new', { score: 80, distanceKm: 1, etaToPickupMin: 5 }));
    const h = makeOpsHarness({
      jobs: [
        makeJob({
          status: 'searching_rider',
          assignment: {},
          dispatch: {
            startedAt: offsetSec(T0, -100),
            lastTickAt: offsetSec(T0, -50),
            wave: 3,
            waveStartedAt: offsetSec(T0, -60),
            offersIssued: 2,
            redispatchCount: 1,
            backhaulOffersIssued: 0,
            excludedRiderIds: ['r2'],
            exhaustedAt: offsetSec(T0, -40),
            lastReason: 'WAVE_EXHAUSTED',
          },
        }),
      ],
      assignments: [],
      offers: [
        makeOffer({
          offerId: 'off_r1_open',
          riderId: 'r1',
          status: 'sent',
          wave: 1,
          sentAt: offsetSec(T0, -10),
          expiresAt: offsetSec(T0, 500),
          version: 0,
        }),
        makeOffer({
          offerId: 'off_r2_declined',
          riderId: 'r2',
          status: 'declined',
          declineReason: 'too_far',
        }),
      ],
      matching,
    });
    const result = await h.ops.redispatchJob(
      adminUser,
      'job_1',
      {
        reason: 'Stale GPS on offered rider; redispatch with admin exclusions',
        excludeRiderIds: ['r3'],
        cancelOpenOffers: true,
        resetWave: true,
      },
      { now: T0, env: {} },
    );
    expect(result).toMatchObject({
      jobId: 'job_1',
      status: 'searching_rider',
      reason: 'Stale GPS on offered rider; redispatch with admin exclusions',
      resetWave: true,
      cancelOpenOffers: true,
      wave: 1,
      exhausted: false,
    });
    expect(result.cancelledOffers).toHaveLength(1);
    expect(result.cancelledOffers[0]).toMatchObject({
      offerId: 'off_r1_open',
      status: 'cancelled',
      cancelReason: 'admin_redispatch',
      cancelledAt: T0,
    });
    expect(result.dispatchedOffers).toHaveLength(1);
    expect(result.dispatchedOffers[0]).toMatchObject({
      riderId: 'r_new',
      wave: 1,
      status: 'sent',
      sentAt: T0,
      expiresAt: offsetSec(T0, 15),
    });
    expect(result.adminExcluded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ riderId: 'r2', reasonCode: 'ADMIN_EXCLUDED' }),
        expect.objectContaining({ riderId: 'r3', reasonCode: 'ADMIN_EXCLUDED' }),
      ]),
    );
    expect(result.alreadyOffered).toEqual(
      expect.arrayContaining([expect.objectContaining({ riderId: 'r1', reasonCode: 'ALREADY_OFFERED_SAME_JOB' })]),
    );
    const jobDoc = h.jobsModel.docs[0];
    expect(jobDoc.status).toBe('searching_rider');
    expect(jobDoc.dispatch).toMatchObject({
      startedAt: T0,
      lastTickAt: T0,
      wave: 1,
      redispatchCount: 2,
      offersIssued: 3,
      excludedRiderIds: ['r2', 'r3'],
    });
    expect(jobDoc.dispatch.exhaustedAt).toBeUndefined();
    expect(result.notifications).toEqual([expect.objectContaining({ party: 'customer', ok: true })]);
    expect(h.notifications.notify).toHaveBeenCalledWith(
      'comp_a',
      expect.objectContaining({
        event: 'delivery.job.redispatched',
        customerId: 'cust_1',
        body: expect.stringContaining('DEL-20261219-JOB01'),
        data: expect.objectContaining({ jobId: 'job_1', role: 'customer' }),
      }),
    );
    const auditEntry = h.audit.write.mock.calls
      .map((c: any[]) => c[0])
      .find((entry: any) => entry.action === 'delivery.job.redispatch');
    expect(auditEntry).toMatchObject({
      companyId: 'comp_a',
      actorId: 'admin_1',
      entity: 'delivery.job',
      entityId: 'job_1',
      before: {
        status: 'searching_rider',
        dispatchWave: 3,
        excludedRiderIds: ['r2'],
      },
      after: expect.objectContaining({
        status: 'searching_rider',
        reason: 'Stale GPS on offered rider; redispatch with admin exclusions',
        resetWave: true,
        cancelOpenOffers: true,
        excludeRiderIds: ['r3'],
        wave: 1,
        adminExcluded: expect.arrayContaining([
          expect.objectContaining({ riderId: 'r2' }),
          expect.objectContaining({ riderId: 'r3' }),
        ]),
        notifications: [expect.objectContaining({ party: 'customer', ok: true })],
      }),
    });
    expect(auditActions(h.audit)).toEqual(
      expect.arrayContaining([
        'delivery.dispatch.redispatch_requested',
        'delivery.offer.sent',
        'delivery.offer.cancelled',
        'delivery.job.redispatch',
      ]),
    );
  });

  it('redispatch from no_rider_found restarts searching_rider; assigned/terminal jobs reject; input validation works', async () => {
    const matching = new FakeMatchingService();
    matching.bucketIds = ['r_new'];
    matching.rankedByRider.set('r_new', rankedRow('r_new', { score: 88, distanceKm: 1, etaToPickupMin: 4 }));
    const h = makeOpsHarness({
      jobs: [
        makeJob({
          status: 'no_rider_found',
          assignment: {},
          version: 7,
          dispatch: {
            startedAt: offsetSec(T0, -120),
            wave: 3,
            offersIssued: 2,
            redispatchCount: 0,
            excludedRiderIds: ['r_old_excluded'],
          },
        }),
      ],
      assignments: [],
      offers: [],
      matching,
    });
    const result = await h.ops.redispatchJob(
      adminUser,
      'job_1',
      { reason: 'Retry after no rider found', excludeRiderIds: ['r_new_excluded'] },
      { now: T0, env: {} },
    );
    expect(result).toMatchObject({
      status: 'searching_rider',
      wave: 1,
      resetWave: true,
      cancelOpenOffers: true,
      exhausted: false,
    });
    expect(result.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['r_new']);
    expect(h.jobsModel.docs[0]).toMatchObject({ status: 'searching_rider', version: 8 });
    expect(h.jobsModel.docs[0].dispatch.excludedRiderIds).toEqual(['r_old_excluded', 'r_new_excluded']);

    const assigned = makeOpsHarness({
      jobs: [makeJob({ status: 'rider_assigned' })],
      assignments: [makeAssignment()],
      offers: [],
    });
    await expect(
      assigned.ops.redispatchJob(adminUser, 'job_1', { reason: 'Should reject assigned job' }, { now: T0, env: {} }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'JOB_ALREADY_ASSIGNED' }),
    });

    const delivered = makeOpsHarness({
      jobs: [makeJob({ status: 'delivered' })],
      assignments: [],
      offers: [],
    });
    await expect(
      delivered.ops.redispatchJob(adminUser, 'job_1', { reason: 'Should reject terminal job' }, { now: T0, env: {} }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'JOB_NOT_DISPATCHABLE' }),
    });

    const base = makeOpsHarness();
    await expect(
      base.ops.redispatchJob(adminUser, 'job_1', { reason: 'tiny' }, { now: T0, env: {} }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      base.ops.redispatchJob(
        adminUser,
        'job_1',
        { reason: 'valid reason', excludeRiderIds: Array.from({ length: 21 }, (_, i) => `r${i}`) },
        { now: T0, env: {} },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      base.ops.redispatchJob(adminUser, 'missing', { reason: 'valid reason text' }, { now: T0, env: {} }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

// ---------------------------------------------------------------------------
// Live ops board (Chunk 7.1)
// ---------------------------------------------------------------------------

function makeAvailabilityPresence(riderId: string, overrides: Record<string, any> = {}): any {
  return makeAvailability(riderId, {
    lat: 12.97,
    lng: 77.6,
    accuracyM: 20,
    lastHeartbeatAt: offsetSec(T0, -10),
    lastLocationAt: offsetSec(T0, -5),
    ...overrides,
  });
}

describe('delivery dispatch ops live board (Chunk 7.1)', () => {
  function makeLiveHarness() {
    return makeOpsHarness({
      jobs: [
        makeJob({
          jobId: 'job_1',
          jobNumber: 'DEL-20261219-JOB01',
          status: 'rider_assigned',
          createdAt: offsetSec(T0, -1000),
        }),
        makeJob({
          jobId: 'job_2',
          jobNumber: 'DEL-20261219-JOB02',
          status: 'searching_rider',
          assignment: {},
          customerId: 'cust_2',
          customerContact: { phone: '9998887776' },
          createdAt: offsetSec(T0, -1000),
          dispatch: { startedAt: offsetSec(T0, -600), wave: 2, redispatchCount: 1 },
          pickup: {
            locality: 'Whitefield',
            city: 'Bengaluru',
            pincode: '560066',
            line1: 'secret street 42',
            geo: { lat: 12.98, lng: 77.75 },
          },
        }),
        makeJob({
          jobId: 'job_3',
          jobNumber: 'DEL-20261219-JOB03',
          status: 'in_transit',
          createdAt: offsetSec(T0, -500),
          timeline: [
            { status: 'picked_up', at: offsetSec(T0, -200), actor: { type: 'rider', id: 'rider_old' } },
            { status: 'in_transit', at: offsetSec(T0, -100), actor: { type: 'rider', id: 'rider_old' } },
          ],
        }),
        makeJob({
          jobId: 'job_4',
          jobNumber: 'DEL-20261219-JOB04',
          status: 'delivered',
        }),
        makeJob({
          jobId: 'job_other_tenant',
          jobNumber: 'DEL-20261219-OTHER',
          companyId: 'comp_b',
          status: 'searching_rider',
        }),
      ],
      zones: [
        {
          zoneId: 'zone_blr',
          companyId: 'comp_a',
          name: 'Bengaluru Central',
          city: 'Bengaluru',
          pincodes: ['560038', '560034'],
          active: true,
          bbox: { minLng: 77.5, minLat: 12.9, maxLng: 77.7, maxLat: 13.0 },
        },
        {
          zoneId: 'zone_extra',
          companyId: 'comp_a',
          name: 'Mysuru',
          city: 'Mysuru',
          pincodes: [],
          active: false,
        },
      ],
      riders: [
        makeRider('rider_old'),
        makeRider('rider_idle'),
        makeRider('rider_online'),
        makeRider('rider_paused'),
        makeRider('rider_stale', { zoneIds: ['zone_blr', 'zone_extra'] }),
        makeRider('rider_noloc'),
        makeRider('rider_offline'),
        makeRider('rider_off_tenant', { companyId: 'comp_b' }),
      ],
      availabilities: [
        makeAvailabilityPresence('rider_old', {
          status: 'BUSY',
          activeJobId: 'job_1',
          activeAssignmentId: 'asg_old',
        }),
        makeAvailabilityPresence('rider_idle', { status: 'IDLE' }),
        makeAvailabilityPresence('rider_online', { status: 'ONLINE' }),
        makeAvailabilityPresence('rider_paused', {
          status: 'PAUSED',
          acceptingJobs: false,
          stale: true,
          mockLocationFlagged: true,
          accuracyM: 400,
        }),
        makeAvailabilityPresence('rider_stale', {
          status: 'ONLINE',
          lastHeartbeatAt: offsetSec(T0, -120),
          lastLocationAt: offsetSec(T0, -120),
        }),
        makeAvailability('rider_noloc', {
          status: 'IDLE',
          lastHeartbeatAt: offsetSec(T0, -5),
        }),
        makeAvailabilityPresence('rider_offline', { status: 'OFFLINE', acceptingJobs: false }),
        makeAvailabilityPresence('rider_off_tenant', { companyId: 'comp_b' }),
      ],
    });
  }

  it('projects tenant-scoped riders, pending job SLAs, stale-GPS alerts, zone heatmap and summary without leaking PII', async () => {
    const h = makeLiveHarness();
    const result = await h.ops.opsLive(adminUser, { now: T0, env: {} });

    expect(result.generatedAt).toBe(T0.getTime());
    expect(result.thresholds).toEqual({
      staleAfterSec: 45,
      maxLocationAccuracyM: 150,
      dispatchSlaMinutes: 5,
      pickupSlaMinutes: 30,
      deliverySlaMinutes: 60,
    });

    // Riders: OFFLINE and other-tenant availability rows are excluded.
    expect(result.onlineRiders.map((r: any) => r.riderId).sort()).toEqual([
      'rider_idle',
      'rider_noloc',
      'rider_old',
      'rider_online',
      'rider_paused',
      'rider_stale',
    ]);
    const byId = new Map<string, any>(result.onlineRiders.map((r: any): [string, any] => [r.riderId, r]));
    expect(byId.get('rider_online')).toMatchObject({
      state: 'online',
      stale: false,
      staleReasons: [],
      acceptingJobs: true,
      zoneIds: ['zone_blr'],
      phoneMasked: '98******10',
      lastHeartbeatAt: offsetSec(T0, -10).toISOString(),
      heartbeatAgeSec: 10,
      locationAgeSec: 5,
    });
    expect(byId.get('rider_idle')).toMatchObject({ state: 'idle', stale: false });
    expect(byId.get('rider_old')).toMatchObject({ state: 'busy', activeJobId: 'job_1', stale: false });
    expect(byId.get('rider_paused')).toMatchObject({
      state: 'paused',
      stale: true,
      staleReasons: ['LOCATION_STALE', 'LOCATION_SPOOFED', 'LOCATION_INACCURATE'],
      mockLocationFlagged: true,
    });
    expect(byId.get('rider_stale')).toMatchObject({
      state: 'online',
      stale: true,
      staleReasons: ['HEARTBEAT_STALE', 'LOCATION_STALE'],
      heartbeatAgeSec: 120,
      locationAgeSec: 120,
    });
    expect(byId.get('rider_stale').zoneIds).toEqual(['zone_blr', 'zone_extra']);
    expect(byId.get('rider_noloc')).toMatchObject({
      state: 'idle',
      stale: true,
      staleReasons: ['LOCATION_MISSING'],
    });

    // Stale GPS alerts include reason codes and threshold context.
    expect(result.staleGpsAlerts.map((a: any) => a.riderId).sort()).toEqual([
      'rider_noloc',
      'rider_paused',
      'rider_stale',
    ]);
    const staleAlert = result.staleGpsAlerts.find((a: any) => a.riderId === 'rider_stale');
    expect(staleAlert).toMatchObject({
      primaryReason: 'HEARTBEAT_STALE',
      reasonCodes: ['HEARTBEAT_STALE', 'LOCATION_STALE'],
      staleAfterSec: 45,
      maxAccuracyM: 150,
      heartbeatAgeSec: 120,
      phoneMasked: '98******10',
    });

    // Pending jobs: breached dispatch SLA sorts first; terminal/other-tenant rows excluded.
    expect(result.pendingJobs.map((j: any) => j.jobId)).toEqual(['job_2', 'job_1', 'job_3']);
    const jobsById = new Map(result.pendingJobs.map((j: any) => [j.jobId, j]));
    expect(jobsById.get('job_2')).toMatchObject({
      status: 'searching_rider',
      slaStage: 'dispatch',
      slaBreached: true,
      slaRemainingSec: 0,
      slaOverdueSec: 300,
      slaDeadline: offsetSec(T0, -300).toISOString(),
      pickupZoneId: 'zone_blr',
      pickupLocality: 'Whitefield',
      pickupPincode: '560066',
      dispatchWave: 2,
      redispatchCount: 1,
      waitingTimerActive: false,
    });
    expect(jobsById.get('job_1')).toMatchObject({
      status: 'rider_assigned',
      riderId: 'rider_old',
      slaStage: 'pickup',
      slaBreached: false,
      slaRemainingSec: 1500,
      slaOverdueSec: 0,
      slaDeadline: offsetSec(T0, 1500).toISOString(),
      statusSince: offsetSec(T0, -300).toISOString(),
    });
    expect(jobsById.get('job_3')).toMatchObject({
      status: 'in_transit',
      slaStage: 'delivery',
      slaBreached: false,
      slaRemainingSec: 3400,
      slaDeadline: offsetSec(T0, 3400).toISOString(),
    });

    // Zone heatmap: job demand, rider availability and bbox centroid per zone.
    expect(result.zoneHeatmap).toEqual([
      expect.objectContaining({
        zoneId: 'zone_blr',
        name: 'Bengaluru Central',
        city: 'Bengaluru',
        active: true,
        onlineRiders: 2,
        idleRiders: 2,
        busyRiders: 1,
        pausedRiders: 1,
        staleRiders: 3,
        pendingJobs: 3,
        slaBreachedJobs: 1,
        demandScore: 10,
        demandLevel: 'high',
        center: { lat: 12.95, lng: 77.6 },
        pincodeCount: 2,
      }),
      expect.objectContaining({
        zoneId: 'zone_extra',
        active: false,
        pendingJobs: 0,
        demandScore: 0,
        demandLevel: 'low',
      }),
    ]);
    expect(result.summary).toEqual({
      totalActiveRiders: 6,
      online: 2,
      idle: 2,
      busy: 1,
      paused: 1,
      staleGpsAlerts: 3,
      pendingJobs: 3,
      slaBreachedJobs: 1,
      zones: 2,
      highDemandZones: 1,
      demandScoreTotal: 10,
    });

    // PII / secrets never leak; read-only (no audit or notifications).
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('9876543210');
    expect(serialized).not.toContain('9998887776');
    expect(serialized).not.toContain('lease_old_token');
    expect(serialized).not.toContain('secret street 42');
    expect(serialized).not.toContain('12 100ft road');
    expect(serialized).not.toContain('customerContact');
    expect(serialized).not.toContain('comp_b');
    expect(h.audit.write).not.toHaveBeenCalled();
    expect(h.notifications.notify).not.toHaveBeenCalled();

    // Tenant isolation for the live board.
    const otherTenant = await h.ops.opsLive(
      { ...adminUser, companyId: 'comp_b' },
      { now: T0, env: {} },
    );
    expect(otherTenant.pendingJobs.map((j: any) => j.jobId)).toEqual(['job_other_tenant']);
    expect(otherTenant.onlineRiders.map((r: any) => r.riderId)).toEqual(['rider_off_tenant']);
    await expect(
      h.ops.opsLive({ ...adminUser, companyId: '' }, { now: T0, env: {} }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('honours threshold env overrides and reflects admin reassign in the live board with audit', async () => {
    const h = makeOpsHarness({ zones: [] });
    const before = await h.ops.opsLive(adminUser, {
      now: T0,
      env: {
        DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '30',
        DELIVERY_OPS_DISPATCH_SLA_MINUTES: '10',
        DELIVERY_OPS_PICKUP_SLA_MINUTES: '20',
        DELIVERY_OPS_DELIVERY_SLA_MINUTES: '45',
      },
    });
    expect(before.thresholds).toEqual({
      staleAfterSec: 30,
      maxLocationAccuracyM: 150,
      dispatchSlaMinutes: 10,
      pickupSlaMinutes: 20,
      deliverySlaMinutes: 45,
    });
    expect(before.pendingJobs[0]).toMatchObject({ jobId: 'job_1', riderId: 'rider_old', slaStage: 'pickup' });
    expect(before.pendingJobs[0].slaDeadline).toBe(offsetSec(T0, -300 + 20 * 60).toISOString());

    const reassigned = await h.ops.reassignJob(
      adminUser,
      'job_1',
      { riderId: 'rider_new', reason: 'Rider unreachable, customer waiting' },
      { now: T0, env: {} },
    );
    expect(reassigned.reassign).toMatchObject({ fromRiderId: 'rider_old', toRiderId: 'rider_new' });

    const auditEntry = h.audit.write.mock.calls
      .map((c: any[]) => c[0])
      .find((entry: any) => entry.action === 'delivery.job.reassign');
    expect(auditEntry).toMatchObject({
      companyId: 'comp_a',
      actorId: 'admin_1',
      entity: 'delivery.job',
      entityId: 'job_1',
      before: { status: 'rider_assigned', riderId: 'rider_old', assignmentId: 'asg_old' },
      after: expect.objectContaining({
        riderId: 'rider_new',
        assignmentId: reassigned.assignmentId,
        reason: 'Rider unreachable, customer waiting',
      }),
    });

    const after = await h.ops.opsLive(adminUser, { now: offsetSec(T0, 1), env: {} });
    const liveJob = after.pendingJobs.find((j: any) => j.jobId === 'job_1');
    expect(liveJob).toMatchObject({ jobId: 'job_1', riderId: 'rider_new' });
    const availStates = new Map(after.onlineRiders.map((r: any) => [r.riderId, r.state]));
    expect(availStates.get('rider_old')).toBe('idle');
    expect(availStates.get('rider_new')).toBe('busy');
  });
});

// ---------------------------------------------------------------------------
// Controller contract + manifest routes
// ---------------------------------------------------------------------------

describe('DeliveryDispatchOpsController contract (Chunk 3.7)', () => {
  it('requires Idempotency-Key on reassign/redispatch, delegates list/detail/candidates, and implements manifest jobs routes', async () => {
    const ops: any = {
      opsLive: jest.fn(async () => ({ onlineRiders: [], pendingJobs: [], staleGpsAlerts: [], generatedAt: 1 })),
      listJobs: jest.fn(async () => []),
      getJobDetail: jest.fn(async () => ({ jobId: 'job_1' })),
      reassignJob: jest.fn(async () => ({ jobId: 'job_1', status: 'rider_assigned' })),
      previewCandidates: jest.fn(async () => ({ jobId: 'job_1', eligible: [] })),
      redispatchJob: jest.fn(async () => ({ jobId: 'job_1', status: 'searching_rider' })),
    };
    const controller = new DeliveryDispatchOpsController(ops);
    const reassignDto: any = { riderId: 'rider_new', reason: 'Rider unreachable, customer waiting' };
    const redispatchDto: any = { reason: 'Stale GPS; exclude stale rider' };

    expect(() => controller.reassign(adminUser, 'job_1', reassignDto, undefined)).toThrow(BadRequestException);
    expect(() => controller.reassign(adminUser, 'job_1', reassignDto, 'short')).toThrow(BadRequestException);
    expect(() => controller.reassign(adminUser, 'job_1', reassignDto, 'bad key with spaces')).toThrow(
      BadRequestException,
    );
    await expect(controller.reassign(adminUser, 'job_1', reassignDto, 'idem-reassign-0001')).resolves.toMatchObject({
      jobId: 'job_1',
    });
    expect(ops.reassignJob).toHaveBeenCalledWith(adminUser, 'job_1', reassignDto);

    expect(() => controller.redispatch(adminUser, 'job_1', redispatchDto, undefined)).toThrow(BadRequestException);
    expect(() => controller.redispatch(adminUser, 'job_1', redispatchDto, 'bad key')).toThrow(BadRequestException);
    await expect(
      controller.redispatch(adminUser, 'job_1', redispatchDto, 'idem-redispatch-0001'),
    ).resolves.toMatchObject({ jobId: 'job_1' });
    expect(ops.redispatchJob).toHaveBeenCalledWith(adminUser, 'job_1', redispatchDto);

    await controller.listJobs(adminUser, { status: 'searching_rider' });
    expect(ops.listJobs).toHaveBeenCalledWith(adminUser, { status: 'searching_rider' });
    await expect(controller.opsLive(adminUser)).resolves.toMatchObject({ onlineRiders: [] });
    expect(ops.opsLive).toHaveBeenCalledWith(adminUser);
    const livePath = Reflect.getMetadata(PATH_METADATA, DeliveryDispatchOpsController.prototype.opsLive);
    const liveMethod = Reflect.getMetadata(METHOD_METADATA, DeliveryDispatchOpsController.prototype.opsLive);
    expect({ path: livePath, method: liveMethod }).toEqual({ path: 'ops/live', method: 0 });
    expect(
      DELIVERY_ROUTES.some(
        (route) => route.method === 'GET' && route.path === '/api/v1/admin/delivery/ops/live',
      ),
    ).toBe(true);
    await controller.getJob(adminUser, 'job_1');
    expect(ops.getJobDetail).toHaveBeenCalledWith(adminUser, 'job_1');
    await controller.candidates(adminUser, 'job_1', { wave: 2, limit: 10 });
    expect(ops.previewCandidates).toHaveBeenCalledWith(adminUser, 'job_1', { wave: 2, limit: 10 });

    const manifestRoutes = DELIVERY_ROUTES.filter(
      (route) => route.path.includes('/admin/delivery/jobs') && route.tag === 'delivery-admin',
    );
    const implemented = new Set<string>();
    const methodMap: Record<number, string> = { 0: 'GET', 1: 'POST', 2: 'PUT', 3: 'DELETE', 4: 'PATCH' };
    // Admin job routes are owned by the dispatch controller and, from Chunk
    // 6.2, the proof-media admin controller (proof media list/get).
    for (const ControllerClass of [DeliveryDispatchOpsController, DeliveryProofAdminController]) {
      const methodNames = Object.getOwnPropertyNames(ControllerClass.prototype).filter(
        (name) => name !== 'constructor',
      );
      const base = String(Reflect.getMetadata(PATH_METADATA, ControllerClass) || '');
      for (const name of methodNames) {
        const fn = (ControllerClass.prototype as any)[name];
        const path = Reflect.getMetadata(PATH_METADATA, fn);
        const method = Reflect.getMetadata(METHOD_METADATA, fn);
        if (path === undefined || method === undefined) continue;
        implemented.add(`${methodMap[method] || method} ${base}/${path}`);
      }
    }
    expect(manifestRoutes.length).toBeGreaterThanOrEqual(5);
    for (const route of manifestRoutes) {
      const relative = route.path.replace('/api/v1/', '').replace(/\{([^}]+)\}/g, ':$1');
      expect(implemented.has(`${route.method} ${relative}`)).toBe(true);
    }
    expect(implemented.has('POST admin/delivery/jobs/:id/reassign')).toBe(true);
    expect(implemented.has('GET admin/delivery/jobs/:id/candidates')).toBe(true);
    expect(implemented.has('POST admin/delivery/jobs/:id/redispatch')).toBe(true);
    expect(implemented.has('GET admin/delivery/jobs/:id/proof/media')).toBe(true);
    expect(implemented.has('GET admin/delivery/jobs/:id/proof/media/:mediaId')).toBe(true);
  });
});
