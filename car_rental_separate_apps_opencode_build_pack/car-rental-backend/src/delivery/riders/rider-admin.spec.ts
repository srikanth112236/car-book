import 'reflect-metadata';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  RequestMethod,
} from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { RiderAdminController } from './rider-admin.controller';
import { RiderAdminService } from './rider-admin.service';
import {
  buildKycReviewUpdate,
  buildSuspendRiderUpdate,
  mapAdminRiderDetail,
  parseSuspendRiderInput,
  parseVerifyRiderInput,
} from './rider-admin.rules';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const FUTURE = new Date('2026-12-21T10:00:00.000Z');
const ENV = { NODE_ENV: 'test', DELIVERY_DOCUMENT_EXPIRY_WARN_DAYS: '30' } as NodeJS.ProcessEnv;

const admin = {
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

function comparable(value: any): any {
  if (value instanceof Date) return value.getTime();
  return value;
}

function matchesCondition(actual: any, expected: any): boolean {
  if (expected instanceof RegExp) return expected.test(String(actual ?? ''));
  if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
    if ('$regex' in expected) {
      return new RegExp(String(expected.$regex), String(expected.$options || '')).test(String(actual ?? ''));
    }
    for (const [op, value] of Object.entries(expected)) {
      if (op === '$in') {
        if (!(value as any[]).some((entry) => String(entry) === String(actual))) return false;
      } else if (op === '$gte') {
        const a = comparable(actual);
        const b = comparable(value);
        if (a === undefined || a === null || !(a >= b)) return false;
      } else if (op === '$lte') {
        const a = comparable(actual);
        const b = comparable(value);
        if (a === undefined || a === null || !(a <= b)) return false;
      } else if (op === '$exists') {
        if ((actual !== undefined) !== Boolean(value)) return false;
      } else if (op === '$ne') {
        if (String(actual) === String(value)) return false;
      } else {
        return false;
      }
    }
    return true;
  }
  if (Array.isArray(actual)) return actual.map(String).includes(String(expected));
  if (actual instanceof Date || expected instanceof Date) {
    return new Date(actual).getTime() === new Date(expected).getTime();
  }
  return String(actual) === String(expected);
}

function matchesFilter(doc: any, filter: Record<string, any> = {}): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (key === '$and') {
      if (!(expected as any[]).every((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (!matchesCondition(getPath(doc, key), expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: Record<string, any>): void {
  for (const [key, value] of Object.entries(update.$set ?? {})) setPath(doc, key, clone(value));
  for (const key of Object.keys(update.$unset ?? {})) deletePath(doc, key);
}

class FakeModel {
  docs: any[];
  private seq = 0;

  constructor(seed: any[] = []) {
    this.docs = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
  }

  find(filter: Record<string, any> = {}) {
    let rows = this.docs.filter((doc) => matchesFilter(doc, filter)).map(clone);
    const q: any = {
      sort(spec: Record<string, 1 | -1>) {
        if (spec) {
          const entries = Object.entries(spec);
          rows.sort((a, b) => {
            for (const [key, dir] of entries) {
              const av = comparable(getPath(a, key));
              const bv = comparable(getPath(b, key));
              if (av === bv) continue;
              return (av > bv ? 1 : -1) * dir;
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
      lean: async () => rows,
    };
    return q;
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.docs.find((doc) => matchesFilter(doc, filter)) ?? null;
    return { lean: async () => (row ? clone(row) : null) };
  }

  findOneAndUpdate(filter: Record<string, any>, update: Record<string, any>) {
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    const result = doc ? clone(doc) : null;
    if (doc) applyUpdate(doc, update);
    return { lean: async () => (doc ? clone(doc) : result) };
  }

  async updateMany(filter: Record<string, any>, update: Record<string, any>) {
    let count = 0;
    for (const doc of this.docs) {
      if (!matchesFilter(doc, filter)) continue;
      applyUpdate(doc, update);
      count += 1;
    }
    return { matchedCount: count, modifiedCount: count };
  }
}

function makeRider(riderId: string, overrides: Record<string, any> = {}): any {
  return {
    riderId,
    companyId: 'comp_a',
    phone: '9876543210',
    fullName: `Rider ${riderId}`,
    email: `${riderId}@example.com`,
    city: 'Bengaluru',
    emergencyContact: { name: 'Emergency Contact', phone: '9000000000' },
    status: 'active',
    onboardingStatus: 'active',
    kycStatus: 'approved',
    kycVerifiedAt: new Date('2026-12-01T00:00:00.000Z'),
    documentsVerified: true,
    vehicleClasses: ['2W'],
    zoneIds: ['zone_blr'],
    suspended: false,
    supportBlocked: false,
    subscriptionStatus: 'active',
    subscriptionPlanCode: 'DAILY',
    rating: 4.6,
    ratingCount: 25,
    acceptanceRate: 91,
    completionRate: 96,
    completedJobs: 120,
    cancelledJobs: 4,
    recentCancellations: 1,
    activeWarnings: 0,
    priorityDispatchWeight: 7,
    zoneJobCounts: { zone_blr: 120 },
    ledgerBalance: 520.5,
    lifetimeEarnings: 12000,
    lifetimePenalties: 150,
    totalPaidOut: 10000,
    payoutMethod: 'upi',
    payoutDestinationMasked: 'XXXX1234',
    payoutDetails: {
      method: 'upi',
      accountHolderName: 'Rider Secret Holder',
      upiId: 'secret-payout@upi',
      bankAccountNumber: 'secret-bank-1234567890',
    },
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeDocument(overrides: Record<string, any> = {}): any {
  return {
    documentId: 'doc_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    type: 'aadhaar',
    status: 'verified',
    numberMasked: '******1234',
    fileReference: 'private/kyc/doc_1.jpg',
    expiresAt: new Date('2027-12-31T00:00:00.000Z'),
    verifiedAt: new Date('2026-12-01T00:00:00.000Z'),
    uploadedAt: new Date('2026-11-30T00:00:00.000Z'),
    manualReview: false,
    ...overrides,
  };
}

function makeVehicle(overrides: Record<string, any> = {}): any {
  return {
    vehicleId: 'veh_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    vehicleClass: '2W',
    registrationNumber: 'KA01AB1234',
    capacityKg: 20,
    capacityCbm: 0.2,
    make: 'Honda',
    model: 'Activa',
    status: 'active',
    documentIds: ['doc_rc'],
    verifiedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makeSubscription(overrides: Record<string, any> = {}): any {
  return {
    subscriptionId: 'sub_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    planId: 'plan_daily',
    planCode: 'DAILY',
    planName: 'Daily Saver',
    durationType: 'daily',
    status: 'active',
    startsAt: new Date('2026-12-20T00:00:00.000Z'),
    endsAt: new Date('2026-12-21T00:00:00.000Z'),
    autoRenew: true,
    jobsUsed: 3,
    jobQuotaFairUse: 10,
    vehicleClasses: ['2W'],
    zoneIds: ['zone_blr'],
    commissionRate: 12,
    priorityDispatchWeight: 6,
    totalAmount: 399,
    paymentStatus: 'paid',
    provider: 'dev-payment',
    devMode: true,
    live: false,
    renewalCount: 2,
    ...overrides,
  };
}

function makeDevice(overrides: Record<string, any> = {}): any {
  return {
    deviceId: 'dev_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    platform: 'android',
    status: 'active',
    pushStatus: 'active',
    pushSubscription: 'https://push.example/secret-endpoint',
    refreshTokenHash: 'secret-refresh-hash',
    appVersion: '1.2.3',
    lastSeenAt: new Date('2026-12-20T09:55:00.000Z'),
    lastLoginAt: new Date('2026-12-20T08:00:00.000Z'),
    lastRefreshAt: new Date('2026-12-20T09:50:00.000Z'),
    ...overrides,
  };
}

function makePenalty(overrides: Record<string, any> = {}): any {
  return {
    penaltyId: 'pen_1',
    riderId: 'rider_1',
    companyId: 'comp_a',
    type: 'no_show',
    amount: 50,
    reason: 'Customer unreachable no-show',
    evidenceRefs: ['ev_1'],
    cooldownMinutes: 60,
    cooldownUntil: new Date('2026-12-20T11:00:00.000Z'),
    status: 'applied',
    ledgerEntryId: 'led_1',
    createdAt: new Date('2026-12-19T12:00:00.000Z'),
    updatedAt: new Date('2026-12-19T12:00:00.000Z'),
    ...overrides,
  };
}

function makeHarness() {
  const riders = new FakeModel([
    makeRider('rider_1', { createdAt: new Date('2026-12-01T00:00:00.000Z') }),
    makeRider('rider_2', {
      fullName: 'Pending Rider',
      status: 'pending_kyc',
      onboardingStatus: 'pending_kyc',
      kycStatus: 'pending',
      kycVerifiedAt: undefined,
      documentsVerified: false,
      zoneIds: ['zone_far'],
      rating: 0,
      completedJobs: 0,
      createdAt: new Date('2026-12-10T00:00:00.000Z'),
    }),
    makeRider('rider_3', {
      fullName: 'Suspended Rider',
      status: 'suspended',
      onboardingStatus: 'suspended',
      suspended: true,
      suspensionReason: 'Safety review',
      suspendedAt: new Date('2026-12-15T00:00:00.000Z'),
      createdAt: new Date('2026-12-05T00:00:00.000Z'),
    }),
    makeRider('rider_other', { companyId: 'comp_b', fullName: 'Other Tenant Rider', createdAt: new Date('2026-12-02T00:00:00.000Z') }),
  ]);
  const availabilities = new FakeModel([
    {
      riderId: 'rider_1',
      companyId: 'comp_a',
      status: 'ONLINE',
      acceptingJobs: true,
      activeJobId: 'job_1',
      lastHeartbeatAt: new Date('2026-12-20T09:59:00.000Z'),
      stale: false,
    },
    { riderId: 'rider_2', companyId: 'comp_a', status: 'OFFLINE', acceptingJobs: false },
  ]);
  const documents = new FakeModel([
    makeDocument({ documentId: 'doc_1', riderId: 'rider_1' }),
    makeDocument({
      documentId: 'doc_pending',
      riderId: 'rider_2',
      type: 'pan',
      status: 'pending',
      numberMasked: '******9876',
      uploadedAt: new Date('2026-12-10T00:00:00.000Z'),
    }),
  ]);
  const vehicles = new FakeModel([makeVehicle({ riderId: 'rider_1' })]);
  const subscriptions = new FakeModel([makeSubscription({ riderId: 'rider_1' })]);
  const devices = new FakeModel([makeDevice({ riderId: 'rider_1' })]);
  const penalties = new FakeModel([makePenalty({ riderId: 'rider_1' })]);
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new RiderAdminService(
    riders as any,
    availabilities as any,
    documents as any,
    vehicles as any,
    subscriptions as any,
    devices as any,
    penalties as any,
    audit as any,
  );
  return { service, riders, availabilities, documents, vehicles, subscriptions, devices, penalties, audit };
}

describe('rider admin rules (Chunk 7.2)', () => {
  it('validates KYC review and suspension payloads', () => {
    expect(parseVerifyRiderInput({ decision: 'approve', note: 'Documents verified' })).toEqual({
      ok: true,
      value: { decision: 'approve', note: 'Documents verified' },
    });
    expect(parseVerifyRiderInput({ decision: 'bogus', note: 'x' })).toMatchObject({ ok: false });
    expect(parseSuspendRiderInput({ suspended: true, reason: 'Safety hold', until: FUTURE.toISOString() }, NOW)).toEqual({
      ok: true,
      value: { suspended: true, reason: 'Safety hold', until: FUTURE },
    });
    expect(parseSuspendRiderInput({ suspended: true, reason: 'Safety hold', until: '2026-12-19T00:00:00.000Z' }, NOW)).toMatchObject({
      ok: false,
    });
    expect(parseSuspendRiderInput({ suspended: 'yes', reason: 'x', until: 'bad' }, NOW)).toMatchObject({ ok: false });
  });

  it('computes KYC review/suspend transitions deterministically', () => {
    const pending = makeRider('rider_2', { status: 'pending_kyc', onboardingStatus: 'pending_kyc', kycStatus: 'pending' });
    const approved = buildKycReviewUpdate(pending, 'approve', 'All good', NOW, 'admin_1');
    expect(approved).toMatchObject({
      set: {
        kycStatus: 'approved',
        kycVerifiedAt: NOW,
        kycReviewNote: 'All good',
        kycReviewedAt: NOW,
        kycReviewedBy: 'admin_1',
        status: 'active',
        onboardingStatus: 'active',
      },
      unset: { kycRejectionReason: 1 },
      documentStatus: 'approved',
    });
    const rejected = buildKycReviewUpdate(pending, 'reject', 'Blurry PAN', NOW, 'admin_1');
    expect(rejected).toMatchObject({
      set: { kycStatus: 'rejected', kycRejectionReason: 'Blurry PAN' },
      unset: { kycVerifiedAt: 1 },
      documentStatus: 'rejected',
    });
    const more = buildKycReviewUpdate(
      makeRider('rider_1'),
      'request_more_info',
      'Reupload address proof',
      NOW,
      'admin_1',
    );
    expect(more).toMatchObject({
      set: { kycStatus: 'pending', status: 'pending_kyc', onboardingStatus: 'pending_kyc' },
      unset: { kycRejectionReason: 1, kycVerifiedAt: 1 },
    });
    expect(more.documentStatus).toBeUndefined();

    const suspended = buildSuspendRiderUpdate(makeRider('rider_1'), true, 'Safety review', FUTURE, NOW);
    expect(suspended.set).toMatchObject({
      suspended: true,
      status: 'suspended',
      onboardingStatus: 'suspended',
      suspendedAt: NOW,
      suspensionReason: 'Safety review',
      suspendedUntil: FUTURE,
    });
    const reinstated = buildSuspendRiderUpdate(
      makeRider('rider_3', { status: 'suspended', suspended: true }),
      false,
      'Cleared',
      undefined,
      NOW,
    );
    expect(reinstated).toMatchObject({
      set: { suspended: false, status: 'active', onboardingStatus: 'active' },
      unset: { suspendedAt: 1, suspendedUntil: 1, suspensionReason: 1 },
    });
  });

  it('keeps raw PII and secrets out of projected detail', () => {
    const detail = mapAdminRiderDetail({
      rider: makeRider('rider_1'),
      availability: makeHarness().availabilities.docs[0],
      documents: [makeDocument()],
      vehicles: [makeVehicle()],
      subscriptions: [makeSubscription()],
      devices: [makeDevice()],
      penalties: [makePenalty()],
      now: NOW,
      env: ENV,
    });
    const json = JSON.stringify(detail);
    expect(detail.phoneMasked).toBe('98******10');
    expect(detail.documents?.[0]).toMatchObject({
      documentId: 'doc_1',
      numberMasked: '******1234',
      expiryState: 'valid',
      status: 'verified',
    });
    expect(detail.devices?.[0]).toMatchObject({ deviceId: 'dev_1', platform: 'android' });
    expect(json).not.toContain('9876543210');
    expect(json).not.toContain('9000000000');
    expect(json).not.toContain('Emergency Contact');
    expect(json).not.toContain('secret-refresh-hash');
    expect(json).not.toContain('https://push.example/secret-endpoint');
    expect(json).not.toContain('secret-payout@upi');
    expect(json).not.toContain('secret-bank-1234567890');
    expect(json).not.toContain('Rider Secret Holder');
  });
});

describe('rider admin directory service (Chunk 7.2)', () => {
  it('lists tenant-scoped riders with masked PII, filters, availability and pagination', async () => {
    const h = makeHarness();
    const all = await h.service.listRiders(admin, {});
    expect(all.map((row) => row.riderId)).toEqual(['rider_2', 'rider_3', 'rider_1']);
    expect(all.find((row) => row.riderId === 'rider_1')).toMatchObject({
      phoneMasked: '98******10',
      status: 'active',
      kycStatus: 'approved',
      availabilityStatus: 'ONLINE',
      subscriptionStatus: 'active',
      rating: 4.6,
      completedJobs: 120,
      suspended: false,
    });
    expect(JSON.stringify(all)).not.toContain('9876543210');
    expect(JSON.stringify(all)).not.toContain('rider_other');

    const pending = await h.service.listRiders(admin, { status: 'pending_kyc' });
    expect(pending.map((row) => row.riderId)).toEqual(['rider_2']);
    expect(pending[0].availabilityStatus).toBe('OFFLINE');

    const byName = await h.service.listRiders(admin, { q: 'Pending' });
    expect(byName.map((row) => row.riderId)).toEqual(['rider_2']);
    const byPhone = await h.service.listRiders(admin, { q: '98765' });
    expect(byPhone.map((row) => row.riderId)).toEqual(['rider_2', 'rider_3', 'rider_1']);
    const byZone = await h.service.listRiders(admin, { zoneId: 'zone_far' });
    expect(byZone.map((row) => row.riderId)).toEqual(['rider_2']);

    const page = await h.service.listRiders(admin, { page: 2, limit: 1 });
    expect(page.map((row) => row.riderId)).toEqual(['rider_3']);

    const otherTenant = await h.service.listRiders({ ...admin, companyId: 'comp_b' }, {});
    expect(otherTenant.map((row) => row.riderId)).toEqual(['rider_other']);
    await expect(h.service.listRiders({ ...admin, companyId: '' }, {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns rich masked rider detail with docs/vehicles/subscriptions/devices/penalties/performance and rejects cross-tenant', async () => {
    const h = makeHarness();
    const detail = await h.service.getRider(admin, 'rider_1', { now: NOW, env: ENV });
    expect(detail).toMatchObject({
      riderId: 'rider_1',
      phoneMasked: '98******10',
      status: 'active',
      kycStatus: 'approved',
      vehicleClasses: ['2W'],
      zoneIds: ['zone_blr'],
      performance: {
        rating: 4.6,
        completedJobs: 120,
        acceptanceRate: 91,
        completionRate: 96,
        activeWarnings: 0,
        priorityDispatchWeight: 7,
      },
      finance: {
        ledgerBalance: 520.5,
        lifetimeEarnings: 12000,
        lifetimePenalties: 150,
        totalPaidOut: 10000,
        payoutMethod: 'upi',
        payoutDestinationMasked: 'XXXX1234',
      },
      availability: {
        status: 'ONLINE',
        acceptingJobs: true,
        activeJobId: 'job_1',
        stale: false,
      },
    });
    expect(detail.documents).toEqual([expect.objectContaining({ documentId: 'doc_1', numberMasked: '******1234' })]);
    expect(detail.vehicles).toEqual([expect.objectContaining({ vehicleId: 'veh_1', registrationNumber: 'KA01AB1234' })]);
    expect(detail.subscriptions).toEqual([expect.objectContaining({ subscriptionId: 'sub_1', planCode: 'DAILY' })]);
    expect(detail.devices).toEqual([expect.objectContaining({ deviceId: 'dev_1', pushStatus: 'active' })]);
    expect(detail.penalties).toEqual([expect.objectContaining({ penaltyId: 'pen_1', amount: 50, status: 'applied' })]);
    const json = JSON.stringify(detail);
    expect(json).not.toContain('9876543210');
    expect(json).not.toContain('9000000000');
    expect(json).not.toContain('secret-refresh-hash');
    expect(json).not.toContain('https://push.example/secret-endpoint');
    expect(json).not.toContain('secret-payout@upi');
    expect(json).not.toContain('secret-bank-1234567890');
    expect(json).not.toContain('Rider Secret Holder');

    await expect(h.service.getRider(admin, 'missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.service.getRider({ ...admin, companyId: 'comp_b' }, 'rider_1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(h.service.getRider(admin, '')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('approves/rejects/requests KYC info on rider + pending documents and audits without raw PII', async () => {
    const approveHarness = makeHarness();
    const approved = await approveHarness.service.verifyRider(
      admin,
      'rider_2',
      { decision: 'approve', note: 'KYC documents verified' },
      { now: NOW, env: ENV },
    );
    expect(approved).toMatchObject({
      riderId: 'rider_2',
      status: 'active',
      onboardingStatus: 'active',
      kycStatus: 'approved',
      kycVerifiedAt: NOW.toISOString(),
      kycReviewNote: 'KYC documents verified',
      kycReviewedBy: 'admin_1',
    });
    expect(approved.kycRejectionReason).toBeUndefined();
    expect(approved.documents?.[0]).toMatchObject({ documentId: 'doc_pending', status: 'approved', verifiedAt: NOW.toISOString() });
    expect(approveHarness.documents.docs.find((d: any) => d.documentId === 'doc_pending')).toMatchObject({
      status: 'approved',
      manualReview: false,
    });
    const approveAudit = approveHarness.audit.write.mock.calls[0][0];
    expect(approveAudit).toMatchObject({
      companyId: 'comp_a',
      actorId: 'admin_1',
      action: 'delivery.rider.kyc_reviewed',
      entity: 'rider',
      entityId: 'rider_2',
      before: { status: 'pending_kyc', onboardingStatus: 'pending_kyc', kycStatus: 'pending' },
      after: {
        decision: 'approve',
        note: 'KYC documents verified',
        status: 'active',
        kycStatus: 'approved',
        documentsUpdated: 1,
      },
    });
    expect(JSON.stringify(approveAudit)).not.toContain('9876543210');

    const rejectHarness = makeHarness();
    const rejected = await rejectHarness.service.verifyRider(
      admin,
      'rider_2',
      { decision: 'reject', note: 'Address proof mismatch' },
      { now: NOW, env: ENV },
    );
    expect(rejected).toMatchObject({
      kycStatus: 'rejected',
      status: 'pending_kyc',
      kycRejectionReason: 'Address proof mismatch',
    });
    expect(rejected.kycVerifiedAt).toBeUndefined();
    expect(rejectHarness.documents.docs.find((d: any) => d.documentId === 'doc_pending')).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Address proof mismatch',
    });

    const moreHarness = makeHarness();
    const more = await moreHarness.service.verifyRider(
      admin,
      'rider_1',
      { decision: 'request_more_info', note: 'Reupload licence' },
      { now: NOW, env: ENV },
    );
    expect(more).toMatchObject({
      kycStatus: 'pending',
      status: 'pending_kyc',
      onboardingStatus: 'pending_kyc',
      kycReviewNote: 'Reupload licence',
    });
    expect(more.kycRejectionReason).toBeUndefined();
    expect(more.documents?.[0]).toMatchObject({ documentId: 'doc_1', status: 'verified' });
    expect(moreHarness.documents.docs.find((d: any) => d.documentId === 'doc_1').status).toBe('verified');
  });

  it('suspends and reinstates riders with reason/until validation, tenant scoping and audit', async () => {
    const h = makeHarness();
    const suspended = await h.service.suspendRider(
      admin,
      'rider_1',
      { suspended: true, reason: 'Safety review pending', until: FUTURE.toISOString() },
      { now: NOW, env: ENV },
    );
    expect(suspended).toMatchObject({
      riderId: 'rider_1',
      status: 'suspended',
      onboardingStatus: 'suspended',
      suspended: true,
      suspendedAt: NOW.toISOString(),
      suspendedUntil: FUTURE.toISOString(),
      suspensionReason: 'Safety review pending',
    });
    expect(h.audit.write.mock.calls[0][0]).toMatchObject({
      action: 'delivery.rider.suspended',
      entity: 'rider',
      entityId: 'rider_1',
      before: { status: 'active', suspended: false },
      after: {
        status: 'suspended',
        suspended: true,
        suspendedUntil: FUTURE.toISOString(),
        reason: 'Safety review pending',
      },
    });

    const reinstated = await h.service.suspendRider(
      admin,
      'rider_1',
      { suspended: false, reason: 'Review cleared' },
      { now: NOW, env: ENV },
    );
    expect(reinstated).toMatchObject({
      status: 'active',
      onboardingStatus: 'active',
      suspended: false,
    });
    expect(reinstated.suspendedAt).toBeUndefined();
    expect(reinstated.suspendedUntil).toBeUndefined();
    expect(reinstated.suspensionReason).toBeUndefined();
    expect(h.audit.write.mock.calls[1][0]).toMatchObject({
      action: 'delivery.rider.reinstated',
      before: { status: 'suspended', suspended: true },
      after: { status: 'active', suspended: false, reason: 'Review cleared' },
    });

    const pendingReinstate = await makeHarness().service.suspendRider(
      admin,
      'rider_2',
      { suspended: false, reason: 'KYC still pending' },
      { now: NOW, env: ENV },
    );
    expect(pendingReinstate).toMatchObject({ status: 'pending_kyc', suspended: false });

    const bad = makeHarness();
    await expect(
      bad.service.suspendRider(admin, 'rider_1', { suspended: true, reason: 'x' } as any, { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      bad.service.suspendRider(
        admin,
        'rider_1',
        { suspended: true, reason: 'Past date', until: '2026-12-19T00:00:00.000Z' } as any,
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      bad.service.suspendRider(admin, 'missing', { suspended: true, reason: 'Valid reason' } as any, { now: NOW }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      bad.service.suspendRider(
        { ...admin, companyId: 'comp_b' },
        'rider_1',
        { suspended: true, reason: 'Valid reason' } as any,
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    await expect(
      makeHarness().service.verifyRider(admin, 'rider_2', { decision: 'approve', note: 'x' } as any, { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      makeHarness().service.verifyRider(admin, 'missing', { decision: 'approve', note: 'Valid note' } as any, {
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      makeHarness().service.verifyRider(
        { ...admin, companyId: 'comp_b' },
        'rider_2',
        { decision: 'approve', note: 'Valid note' } as any,
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('RiderAdminController contract (Chunk 7.2)', () => {
  it('guards admin rider routes with settings.manage and requires Idempotency-Key on mutations', async () => {
    const service: any = {
      listRiders: jest.fn(async () => []),
      getRider: jest.fn(async () => ({ riderId: 'rider_1' })),
      verifyRider: jest.fn(async () => ({ riderId: 'rider_1', kycStatus: 'approved' })),
      suspendRider: jest.fn(async () => ({ riderId: 'rider_1', status: 'suspended' })),
    };
    const controller = new RiderAdminController(service);
    const verifyDto: any = { decision: 'approve', note: 'Documents verified' };
    const suspendDto: any = { suspended: true, reason: 'Safety review' };

    expect(Reflect.getMetadata(PERMISSIONS_KEY, RiderAdminController)).toEqual(['settings.manage']);
    expect(PATH_METADATA && Reflect.getMetadata(PATH_METADATA, RiderAdminController)).toBe('admin/riders');

    expect(() => controller.verifyRider(admin, 'rider_1', verifyDto, undefined)).toThrow(BadRequestException);
    expect(() => controller.verifyRider(admin, 'rider_1', verifyDto, 'short')).toThrow(BadRequestException);
    expect(() => controller.verifyRider(admin, 'rider_1', verifyDto, 'bad key with spaces')).toThrow(BadRequestException);
    await expect(controller.verifyRider(admin, 'rider_1', verifyDto, 'idem-verify-0001')).resolves.toMatchObject({
      riderId: 'rider_1',
    });
    expect(service.verifyRider).toHaveBeenCalledWith(admin, 'rider_1', verifyDto);

    expect(() => controller.suspendRider(admin, 'rider_1', suspendDto, undefined)).toThrow(BadRequestException);
    expect(() => controller.suspendRider(admin, 'rider_1', suspendDto, 'bad key')).toThrow(BadRequestException);
    await expect(
      controller.suspendRider(admin, 'rider_1', suspendDto, 'idem-suspend-0001'),
    ).resolves.toMatchObject({ riderId: 'rider_1' });
    expect(service.suspendRider).toHaveBeenCalledWith(admin, 'rider_1', suspendDto);

    await controller.listRiders(admin, { status: 'pending_kyc' });
    expect(service.listRiders).toHaveBeenCalledWith(admin, { status: 'pending_kyc' });
    await controller.getRider(admin, 'rider_1');
    expect(service.getRider).toHaveBeenCalledWith(admin, 'rider_1');

    const routes = [
      ['listRiders', 'GET', '/'],
      ['getRider', 'GET', ':id'],
      ['verifyRider', 'POST', ':id/verify'],
      ['suspendRider', 'POST', ':id/suspend'],
    ] as const;
    for (const [methodName, method, path] of routes) {
      const fn = (RiderAdminController.prototype as any)[methodName];
      expect(Reflect.getMetadata(PATH_METADATA, fn)).toBe(path);
      expect(Reflect.getMetadata(METHOD_METADATA, fn)).toBe(method === 'GET' ? RequestMethod.GET : RequestMethod.POST);
    }
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RiderAdminController.prototype.verifyRider)).toBe(200);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, RiderAdminController.prototype.suspendRider)).toBe(200);

    const manifestPaths = DELIVERY_ROUTES.filter((route) =>
      [
        '/api/v1/admin/riders',
        '/api/v1/admin/riders/{id}',
        '/api/v1/admin/riders/{id}/verify',
        '/api/v1/admin/riders/{id}/suspend',
      ].includes(route.path),
    ).map((route) => `${route.method} ${route.path}`);
    expect(manifestPaths).toEqual(
      expect.arrayContaining([
        'GET /api/v1/admin/riders',
        'GET /api/v1/admin/riders/{id}',
        'POST /api/v1/admin/riders/{id}/verify',
        'POST /api/v1/admin/riders/{id}/suspend',
      ]),
    );
  });
});
