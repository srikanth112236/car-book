import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  RequestMethod,
  UnauthorizedException,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { DELIVERY_OTP_PATTERN } from '../contracts/common.dto';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import {
  DELIVERY_JOB_OTP_DEFAULT_MAX_ATTEMPTS,
  DELIVERY_JOB_OTP_DEFAULT_TTL_SECONDS,
  DELIVERY_JOB_OTP_MAX_MAX_ATTEMPTS,
  DELIVERY_JOB_OTP_MAX_TTL_SECONDS,
  DELIVERY_JOB_OTP_MIN_MAX_ATTEMPTS,
  DELIVERY_JOB_OTP_MIN_TTL_SECONDS,
  generateDeliveryJobOtp,
  hashDeliveryJobOtp,
  resolveDeliveryJobOtpMaxAttempts,
  resolveDeliveryJobOtpSecret,
  resolveDeliveryJobOtpTtlSeconds,
  validateDeliveryJobOtpCode,
  verifyDeliveryJobOtpHash,
} from '../jobs/delivery-job-otp';
import { DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { DeliveryStopSchema } from '../jobs/schemas/delivery-stop.schema';
import { ProofOfDeliverySchema } from '../proof/schemas/proof-of-delivery.schema';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import { DispatchAcceptService } from '../dispatch/dispatch-accept.service';
import { RiderLockService } from '../dispatch/rider-lock.service';
import { DeliveryAssignmentSchema } from '../dispatch/schemas/delivery-assignment.schema';
import { DeliveryOfferSchema } from '../dispatch/schemas/delivery-offer.schema';
import { RiderArrivalService } from '../riders/rider-arrival.service';
import { RiderAvailabilitySchema } from '../riders/schemas/rider-availability.schema';
import { RiderSchema } from '../riders/schemas/rider.schema';
import { RiderSubscriptionSchema } from '../riders/schemas/rider-subscription.schema';
import { RiderBearerGuard } from '../riders/rider-bearer.guard';
import { DeliveryUsageService } from '../usage/delivery-usage.service';
import { RiderJobFlowController } from './rider-job-flow.controller';
import { RiderJobFlowService } from './rider-job-flow.service';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const ENV = {
  NODE_ENV: 'test',
  DELIVERY_JOB_OTP_SECRET: 'test-job-otp-secret',
  DELIVERY_DEV_JOB_OTP_CODE: '123456',
} as NodeJS.ProcessEnv;
const RUN = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const OTHER_RUN = { companyId: 'comp_a', riderId: 'rider_2' } as any;
const PICKUP = { lat: 12.9716, lng: 77.5946 };
const DROP = { lat: 12.9352, lng: 77.6245 };

function offsetSec(base: Date, seconds: number): Date {
  return new Date(base.getTime() + seconds * 1000);
}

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
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const date = new Date(value);
    if (/^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(date.getTime())) return date.getTime();
    return value;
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

function valuesEqual(actual: any, expected: any): boolean {
  if (expected === null || expected === undefined) return actual === null || actual === undefined;
  if (expected instanceof Date || actual instanceof Date) {
    const a = actual instanceof Date ? actual : new Date(actual);
    const b = expected instanceof Date ? expected : new Date(expected);
    return Number.isFinite(a.getTime()) && Number.isFinite(b.getTime()) && a.getTime() === b.getTime();
  }
  if (typeof expected === 'boolean' || typeof actual === 'boolean') {
    return Boolean(actual) === Boolean(expected);
  }
  if (typeof expected === 'number' || typeof actual === 'number') return Number(actual) === Number(expected);
  return actual === expected || String(actual) === String(expected);
}

function matchesCondition(actual: any, expected: any): boolean {
  if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
    for (const [op, value] of Object.entries(expected)) {
      if (op === '$in') {
        if (!(value as any[]).some((entry) => valuesEqual(actual, entry))) return false;
      } else if (op === '$lte') {
        if (!(comparable(actual) <= comparable(value))) return false;
      } else if (op === '$gte') {
        if (!(comparable(actual) >= comparable(value))) return false;
      } else if (op === '$gt') {
        if (!(comparable(actual) > comparable(value))) return false;
      } else if (op === '$lt') {
        if (!(comparable(actual) < comparable(value))) return false;
      } else if (op === '$ne') {
        if (Array.isArray(actual)) {
          if (actual.map(String).includes(String(value))) return false;
        } else if (valuesEqual(actual, value)) {
          return false;
        }
      } else if (op === '$exists') {
        if (Boolean(value) !== (actual !== undefined)) return false;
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
    const actual = getPath(doc, key);
    if (!matchesCondition(actual, expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: Record<string, any>): void {
  for (const [key, value] of Object.entries(update.$set ?? {})) setPath(doc, key, clone(value));
  for (const key of Object.keys(update.$unset ?? {})) deletePath(doc, key);
  for (const [key, value] of Object.entries(update.$inc ?? {})) {
    setPath(doc, key, Number(getPath(doc, key) ?? 0) + Number(value));
  }
  for (const [key, value] of Object.entries(update.$addToSet ?? {})) {
    const current = getPath(doc, key);
    const arr = Array.isArray(current) ? current : [];
    if (!arr.map(String).includes(String(value))) arr.push(clone(value));
    setPath(doc, key, arr);
  }
  for (const [key, value] of Object.entries(update.$push ?? {})) {
    const current = getPath(doc, key);
    const arr = Array.isArray(current) ? current : [];
    arr.push(clone(value));
    setPath(doc, key, arr);
  }
}

interface UniqueIndex {
  name: string;
  fields: string[];
  partial?: (doc: any) => boolean;
}

class FakeModel {
  rows: any[] = [];
  db: any = undefined;
  uniqueIndexes: UniqueIndex[];
  private seq = 0;

  constructor(seed: any[] = [], options: { uniqueIndexes?: UniqueIndex[] } = {}) {
    this.rows = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
    this.uniqueIndexes = options.uniqueIndexes ?? [];
  }

  private query(items: any[]) {
    let list = [...items];
    const q: any = {
      sort(spec?: Record<string, 1 | -1>) {
        if (spec) {
          const entries = Object.entries(spec);
          list.sort((a, b) => {
            for (const [key, dir] of entries) {
              const av = comparable(getPath(a, key)) ?? '';
              const bv = comparable(getPath(b, key)) ?? '';
              if (av < bv) return dir === 1 ? -1 : 1;
              if (av > bv) return dir === 1 ? 1 : -1;
            }
            return 0;
          });
        }
        return q;
      },
      limit(n: number) {
        list = list.slice(0, Math.max(0, n));
        return q;
      },
      session() {
        return q;
      },
      lean: async () => list.map(clone),
    };
    q.then = (resolve: any, reject: any) => Promise.resolve(list.map(clone)).then(resolve, reject);
    return q;
  }

  find(filter: Record<string, any> = {}) {
    return this.query(this.rows.filter((row) => matchesFilter(row, filter)));
  }

  findOne(filter: Record<string, any> = {}) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter)) ?? null;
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

  async create(input: any, _options?: any) {
    const make = (doc: any) => {
      const stored = clone(doc);
      for (const index of this.uniqueIndexes) {
        if (index.partial && !index.partial(stored)) continue;
        const conflict = this.rows.find((existing) => {
          if (index.partial && !index.partial(existing)) return false;
          return index.fields.every((field) => valuesEqual(getPath(existing, field), getPath(stored, field)));
        });
        if (conflict) {
          const err: any = new Error(`E11000 duplicate key error index: ${index.name}`);
          err.code = 11000;
          err.keyPattern = Object.fromEntries(index.fields.map((field) => [field, 1]));
          throw err;
        }
      }
      this.seq += 1;
      const row = { _id: stored._id || `doc_${this.seq}`, ...stored };
      this.rows.push(row);
      return clone(row);
    };
    if (Array.isArray(input)) return input.map(make);
    return make(input);
  }

  async findOneAndUpdate(filter: Record<string, any>, update: any, _options?: any) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return null;
    applyUpdate(row, update);
    return clone(row);
  }

  async updateOne(filter: Record<string, any>, update: any, _options?: any) {
    const row = this.rows.find((entry) => matchesFilter(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(row, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async updateMany(filter: Record<string, any>, update: any, _options?: any) {
    let count = 0;
    for (const row of this.rows) {
      if (!matchesFilter(row, filter)) continue;
      applyUpdate(row, update);
      count += 1;
    }
    return { matchedCount: count, modifiedCount: count };
  }

  async deleteOne(filter: Record<string, any>) {
    const index = this.rows.findIndex((entry) => matchesFilter(entry, filter));
    if (index < 0) return { deletedCount: 0 };
    this.rows.splice(index, 1);
    return { deletedCount: 1 };
  }
}

const ASSIGNMENT_UNIQUE_INDEXES: UniqueIndex[] = [
  {
    name: 'ux_deliveryassignments_active_job',
    fields: ['jobId'],
    partial: (doc) => doc.isActive === true,
  },
  {
    name: 'ux_deliveryassignments_active_rider',
    fields: ['riderId'],
    partial: (doc) => doc.isActive === true,
  },
];

function baseAvailability(overrides: Record<string, any> = {}) {
  return {
    companyId: 'comp_a',
    riderId: 'rider_1',
    status: 'ONLINE',
    acceptingJobs: true,
    lat: PICKUP.lat,
    lng: PICKUP.lng,
    accuracyM: 10,
    lastLocationAt: offsetSec(NOW, -5),
    lastHeartbeatAt: offsetSec(NOW, -5),
    stale: false,
    mockLocationFlagged: false,
    version: 0,
    ...overrides,
  };
}

function baseRider() {
  return {
    riderId: 'rider_1',
    companyId: 'comp_a',
    fullName: 'Ravi Kumar',
    phone: '9876543210',
    rating: 4.8,
    activeVehicleId: 'veh_1',
    status: 'active',
    jobsUsedInPeriod: 0,
    jobQuotaFairUse: 50,
    usageCountedJobIds: [],
  };
}

function baseSubscription() {
  return {
    subscriptionId: 'rsub_1',
    companyId: 'comp_a',
    riderId: 'rider_1',
    planCode: 'DAILY',
    durationType: 'daily',
    durationHours: 24,
    status: 'active',
    startsAt: offsetSec(NOW, -3600),
    endsAt: offsetSec(NOW, 12 * 3600),
    jobsUsed: 0,
    jobQuotaFairUse: 50,
    countedJobIds: [],
  };
}

function baseOffer(overrides: Record<string, any> = {}) {
  const expiresAt = overrides.expiresAt ?? offsetSec(NOW, 15);
  return {
    offerId: 'off_1',
    companyId: 'comp_a',
    jobId: 'job_1',
    riderId: 'rider_1',
    score: 90,
    scoreBreakdown: {},
    wave: 1,
    expiresAt,
    sentAt: NOW,
    status: 'sent',
    offerSnapshot: {
      pickupArea: { locality: 'Indiranagar', city: 'Bengaluru', pincode: '560038' },
      dropArea: { locality: 'Koramangala', city: 'Bengaluru', pincode: '560034' },
      pickupZoneId: 'zone_blr',
      dropZoneId: 'zone_blr',
      vehicleClass: '2W',
      roadKm: 6.5,
      durationMin: 18,
      roadDistanceApproximate: true,
      weightKg: 2,
      itemCategory: 'small_parcel',
      fare: 139.24,
      earnings: 96.4,
      paymentMode: 'prepaid',
      expiresAt: expiresAt instanceof Date ? expiresAt.toISOString() : String(expiresAt),
    },
    version: 0,
    ...overrides,
  };
}

function baseJobInput(overrides: Record<string, any> = {}): any {
  return {
    jobId: 'job_1',
    jobNumber: 'DEL-20261219-FLOW1',
    companyId: 'comp_a',
    status: 'searching_rider',
    pickup: {
      line1: '12 100ft road',
      locality: 'Indiranagar',
      city: 'Bengaluru',
      pincode: '560038',
      contactName: 'Asha',
      contactPhone: '9876543210',
      geo: PICKUP,
      zoneId: 'zone_blr',
    },
    drop: {
      line1: '99 80ft road',
      locality: 'Koramangala',
      city: 'Bengaluru',
      pincode: '560034',
      contactName: 'Ravi',
      contactPhone: '9123456780',
      geo: DROP,
      zoneId: 'zone_blr',
    },
    parcel: {
      category: 'small_parcel',
      description: 'Books',
      weightKg: 2,
      dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 },
      declaredValue: 2500,
      prohibitedAttestation: true,
      fragile: false,
      coldChain: false,
      loadingHelp: false,
    },
    vehicleClass: '2W',
    schedule: { pickupSlotAt: offsetSec(NOW, 1800) },
    pricingSnapshot: {
      quoteId: 'dq_1',
      distanceKm: 6.5,
      durationMin: 18,
      approximate: true,
      distanceSource: 'haversine-dev',
      subtotal: 118,
      taxPct: 18,
      tax: 21.24,
      total: 139.24,
      payoutPreview: 96.4,
      insurance: { active: false, disclosure: 'Insurance not yet active' },
    },
    payment: {
      mode: 'prepaid',
      status: 'pending',
      amount: 139.24,
      currency: 'INR',
      disclosure: 'Dev payment adapter (no-op): no real money was charged.',
    },
    customerContact: { name: 'Asha', phone: '9876543210' },
    pickupOtp: '123456',
    dropOtp: '123456',
    actor: { type: 'customer', id: 'cust_1' },
    now: NOW,
    env: ENV,
    ...overrides,
  };
}

function makeHarness(
  options: {
    jobs?: any[];
    offers?: any[];
    assignments?: any[];
    availabilities?: any[];
    proofs?: any[];
    riders?: any[];
    subscriptions?: any[];
    fraud?: any;
  } = {},
) {
  const jobs = new FakeModel(options.jobs ?? []);
  const stops = new FakeModel([]);
  const parcels = new FakeModel([]);
  const events = new FakeModel([]);
  const offers = new FakeModel(options.offers ?? []);
  const assignments = new FakeModel(options.assignments ?? [], {
    uniqueIndexes: ASSIGNMENT_UNIQUE_INDEXES,
  });
  const availabilities = new FakeModel(
    options.availabilities ?? [baseAvailability()],
  );
  const proofs = new FakeModel(options.proofs ?? []);
  const riders = new FakeModel(options.riders ?? [baseRider()]);
  const subscriptions = new FakeModel(options.subscriptions ?? [baseSubscription()]);
  const outbox = { enqueue: jest.fn(async () => undefined) };
  const audit = { write: jest.fn(async () => undefined) };
  const realtime = {
    publishToJob: jest.fn(async () => ({})),
    publishToRider: jest.fn(async () => ({})),
    publishToZone: jest.fn(async () => ({})),
  };
  const locks = new RiderLockService(undefined);
  const usage = new DeliveryUsageService(
    riders as any,
    subscriptions as any,
    jobs as any,
    assignments as any,
    audit as any,
  );
  const stateService = new DeliveryJobStateMachineService(
    jobs as any,
    stops as any,
    parcels as any,
    events as any,
    outbox as any,
    audit as any,
    usage,
  );
  const accept = new DispatchAcceptService(
    offers as any,
    assignments as any,
    jobs as any,
    availabilities as any,
    stateService,
    locks,
    audit as any,
    outbox as any,
    undefined,
    undefined,
    riders as any,
    new FakeModel([
      {
        vehicleId: 'veh_1',
        companyId: 'comp_a',
        riderId: 'rider_1',
        vehicleClass: '2W',
        registrationNumber: 'KA01AB1234',
        status: 'active',
      },
    ]) as any,
  );
  const wave = {
    declineOffer: jest.fn(async (input: any) => ({
      offer: {
        offerId: input.offerId,
        jobId: 'job_1',
        status: 'declined',
        declineReason: input.reason,
      },
      redispatch: null,
    })),
  };
  const arrival = new RiderArrivalService(
    jobs as any,
    assignments as any,
    availabilities as any,
    stops as any,
    stateService,
    realtime as any,
    audit as any,
  );
  const flow = new RiderJobFlowService(
    offers as any,
    jobs as any,
    assignments as any,
    stops as any,
    proofs as any,
    availabilities as any,
    accept,
    wave as any,
    stateService,
    usage,
    realtime as any,
    audit as any,
    undefined,
    undefined,
    undefined,
    undefined,
    options.fraud,
  );
  return {
    jobs,
    stops,
    parcels,
    events,
    offers,
    assignments,
    availabilities,
    proofs,
    riders,
    subscriptions,
    outbox,
    audit,
    realtime,
    usage,
    stateService,
    accept,
    wave,
    arrival,
    flow,
  };
}

async function captureError(fn: () => Promise<any>): Promise<any> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected function to reject');
}

describe('delivery job handover OTP rules (Chunk 5.8)', () => {
  it('resolves secret/TTL/attempt bounds, generates dev/prod codes and verifies keyed hashes', () => {
    expect(DELIVERY_JOB_OTP_DEFAULT_TTL_SECONDS).toBe(86_400);
    expect(DELIVERY_JOB_OTP_MIN_TTL_SECONDS).toBe(300);
    expect(DELIVERY_JOB_OTP_MAX_TTL_SECONDS).toBe(259_200);
    expect(DELIVERY_JOB_OTP_DEFAULT_MAX_ATTEMPTS).toBe(5);
    expect(DELIVERY_JOB_OTP_MIN_MAX_ATTEMPTS).toBe(3);
    expect(DELIVERY_JOB_OTP_MAX_MAX_ATTEMPTS).toBe(10);

    expect(resolveDeliveryJobOtpSecret(ENV)).toBe('test-job-otp-secret');
    expect(
      resolveDeliveryJobOtpSecret({ NODE_ENV: 'test', DELIVERY_JOB_OTP_SECRET: 'x' }),
    ).toBe('x');
    expect(
      resolveDeliveryJobOtpSecret({ NODE_ENV: 'test', DELIVERY_RIDER_OTP_SECRET: 'rider-secret' }),
    ).toBe('rider-secret');
    expect(() => resolveDeliveryJobOtpSecret({ NODE_ENV: 'production' })).toThrow(
      /DELIVERY_JOB_OTP_SECRET/,
    );
    expect(resolveDeliveryJobOtpSecret({ NODE_ENV: 'production', DELIVERY_JOB_OTP_SECRET: 'live' })).toBe('live');

    expect(resolveDeliveryJobOtpTtlSeconds({})).toBe(86_400);
    expect(resolveDeliveryJobOtpTtlSeconds({ DELIVERY_JOB_OTP_TTL_SEC: '1' })).toBe(300);
    expect(resolveDeliveryJobOtpTtlSeconds({ DELIVERY_JOB_OTP_TTL_SEC: '999999' })).toBe(259_200);
    expect(resolveDeliveryJobOtpTtlSeconds({ DELIVERY_JOB_OTP_TTL_SEC: 'abc' })).toBe(86_400);
    expect(resolveDeliveryJobOtpMaxAttempts({})).toBe(5);
    expect(resolveDeliveryJobOtpMaxAttempts({ DELIVERY_JOB_OTP_MAX_ATTEMPTS: '1' })).toBe(3);
    expect(resolveDeliveryJobOtpMaxAttempts({ DELIVERY_JOB_OTP_MAX_ATTEMPTS: '99' })).toBe(10);

    expect(generateDeliveryJobOtp(ENV)).toBe('123456');
    expect(generateDeliveryJobOtp({ ...ENV, DELIVERY_DEV_JOB_OTP_CODE: '4321' })).toBe('4321');
    const prodCode = generateDeliveryJobOtp({ NODE_ENV: 'production', DELIVERY_JOB_OTP_SECRET: 's' });
    expect(prodCode).toMatch(/^[0-9]{4}$/);
    expect(DELIVERY_OTP_PATTERN.test(validateDeliveryJobOtpCode(' 4821 '))).toBe(true);
    expect(validateDeliveryJobOtpCode(' 4821 ')).toBe('4821');
    expect(() => validateDeliveryJobOtpCode('12')).toThrow(BadRequestException);
    expect(() => validateDeliveryJobOtpCode('abcd')).toThrow(BadRequestException);

    const hash = hashDeliveryJobOtp(
      { companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '4821' },
      ENV,
    );
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).not.toContain('4821');
    expect(
      verifyDeliveryJobOtpHash(
        { companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '4821' },
        hash,
        ENV,
      ),
    ).toBe(true);
    expect(
      verifyDeliveryJobOtpHash(
        { companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '0000' },
        hash,
        ENV,
      ),
    ).toBe(false);
    expect(
      verifyDeliveryJobOtpHash(
        { companyId: 'comp_a', jobId: 'job_1', stage: 'drop', otp: '4821' },
        hash,
        ENV,
      ),
    ).toBe(false);
    expect(
      verifyDeliveryJobOtpHash(
        { companyId: 'comp_b', jobId: 'job_1', stage: 'pickup', otp: '4821' },
        hash,
        ENV,
      ),
    ).toBe(false);
    // Plain hash strings that are not 64 hex chars fail closed.
    expect(
      verifyDeliveryJobOtpHash(
        { companyId: 'comp_a', jobId: 'job_1', stage: 'pickup', otp: '4821' },
        '4821',
        ENV,
      ),
    ).toBe(false);
  });

  it('keeps proof/job schemas aligned with the manifest and adds handover fields without indexes', () => {
    const specs = buildDeliveryCollectionSpecs({});
    const expected = specs.find((spec) => spec.name === 'proofofdelivery')!;
    expect(expected).toBeTruthy();
    expect(ProofOfDeliverySchema.get('collection')).toBe('proofofdelivery');
    const actual = new Map<string, any>();
    for (const [key, opts] of ProofOfDeliverySchema.indexes()) {
      if (opts?.name) actual.set(opts.name, { key, ...opts });
    }
    for (const index of expected.indexes) {
      expect(actual.get(index.name)).toMatchObject({ key: index.key });
    }
    expect(actual.size).toBe(expected.indexes.length);
    expect(DeliveryJobSchema.path('pickupOtpHash')).toBeTruthy();
    expect(DeliveryJobSchema.path('dropOtpHash')).toBeTruthy();
    expect(DeliveryJobSchema.path('pickupOtpExpiresAt')).toBeTruthy();
    expect(DeliveryJobSchema.path('pickupOtpAttempts')).toBeTruthy();
    expect(DeliveryJobSchema.path('dropOtpAttempts')).toBeTruthy();
    expect(DeliveryStopSchema.path('otpHash')).toBeTruthy();
    expect(RiderAvailabilitySchema.path('activeJobId')).toBeTruthy();
    expect(DeliveryOfferSchema.path('offerSnapshot')).toBeTruthy();
    expect(DeliveryAssignmentSchema.path('isActive')).toBeTruthy();
    expect(RiderSchema.path('jobsUsedInPeriod')).toBeTruthy();
    expect(RiderSubscriptionSchema.path('jobsUsed')).toBeTruthy();
  });

  it('wires rider flow routes with rider guard, contract headers, idempotency and OpenAPI DTO metadata', () => {
    const proto = RiderJobFlowController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, RiderJobFlowController)).toBe('rider');
    expect(Reflect.getMetadata(GUARDS_METADATA, RiderJobFlowController) ?? []).toContain(
      RiderBearerGuard,
    );
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, RiderJobFlowController) ?? []).toContain(
      DeliveryContractHeadersInterceptor,
    );
    for (const method of ['listOffers', 'declineOffer', 'activeJob', 'getJob', 'pickupVerify', 'deliverVerify', 'failJob', 'submitRto']) {
      expect(Reflect.getMetadata(PATH_METADATA, proto[method])).toBeTruthy();
    }
    expect(Reflect.getMetadata(PATH_METADATA, proto.listOffers)).toBe('offers');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.listOffers)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, proto.activeJob)).toBe('jobs/active');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.activeJob)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, proto.getJob)).toBe('jobs/:id');
    for (const method of ['acceptOffer', 'declineOffer', 'pickupVerify', 'deliverVerify', 'failJob', 'submitRto']) {
      expect(Reflect.getMetadata(INTERCEPTORS_METADATA, proto[method]) ?? []).toContain(
        DeliveryIdempotencyInterceptor,
      );
    }
    for (const method of ['acceptOffer', 'declineOffer', 'pickupVerify', 'deliverVerify', 'failJob', 'submitRto']) {
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto[method])).toBe(200);
    }
    expect(Reflect.getMetadata(PATH_METADATA, proto.declineOffer)).toBe('offers/:id/decline');
    expect(Reflect.getMetadata(PATH_METADATA, proto.pickupVerify)).toBe('jobs/:id/pickup-verify');
    expect(Reflect.getMetadata(PATH_METADATA, proto.deliverVerify)).toBe('jobs/:id/deliver-verify');
    expect(Reflect.getMetadata(PATH_METADATA, proto.failJob)).toBe('jobs/:id/fail');
    expect(Reflect.getMetadata(PATH_METADATA, proto.submitRto)).toBe('jobs/:id/rto');
    const manifestOps = DELIVERY_ROUTES.map((route) => route.operationId);
    for (const operationId of [
      'riderOffersList',
      'riderOfferAccept',
      'riderOfferDecline',
      'riderActiveJobGet',
      'riderJobGet',
      'riderJobPickupVerify',
      'riderJobDeliverVerify',
      'riderJobFail',
      'riderJobRto',
    ]) {
      expect(manifestOps).toContain(operationId);
    }
  });
});

describe('RiderJobFlowService offers, decline and wrong/expired offer rejection (Chunk 5.8)', () => {
  it('lists only active sanitized offers within the 15s card window and expires lapsed offers', async () => {
    const h = makeHarness({
      offers: [
        baseOffer({ offerId: 'off_live', expiresAt: offsetSec(NOW, 10) }),
        baseOffer({ offerId: 'off_expired', jobId: 'job_expired', expiresAt: offsetSec(NOW, -1) }),
        baseOffer({ offerId: 'off_other', riderId: 'rider_2' }),
      ],
    });
    const offers = await h.flow.listOffers(RUN, { now: NOW });
    expect(offers).toHaveLength(1);
    expect(offers[0]).toMatchObject({
      offerId: 'off_live',
      jobId: 'job_1',
      pickupArea: 'Indiranagar, Bengaluru',
      dropArea: 'Koramangala, Bengaluru',
      distanceKm: 6.5,
      fare: 139.24,
      earnings: 96.4,
      weightKg: 2,
      itemType: 'small_parcel',
      paymentMode: 'prepaid',
      vehicleClass: '2W',
      durationMin: 18,
      roadDistanceApproximate: true,
      pickupZoneId: 'zone_blr',
      dropZoneId: 'zone_blr',
    });
    expect(JSON.stringify(offers)).not.toContain('100ft road');
    expect(JSON.stringify(offers)).not.toContain('9876543210');
    expect(JSON.stringify(offers)).not.toContain('9123456780');
    expect(h.offers.rows.find((row) => row.offerId === 'off_expired')).toMatchObject({
      status: 'expired',
      expiredAt: NOW,
      version: 1,
    });
    expect(h.offers.rows.find((row) => row.offerId === 'off_live')).toMatchObject({ status: 'sent' });
    expect(h.realtime.publishToRider).toHaveBeenCalledWith(
      'rider_1',
      'job:offer_closed',
      expect.objectContaining({ offerId: 'off_expired', reason: 'expired' }),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.offer.expired',
        entityId: 'off_expired',
      }),
    );
  });

  it('rejects wrong-rider and expired accepts and delegates decline with actor/reason/note', async () => {
    const h = makeHarness({
      offers: [
        baseOffer({ offerId: 'off_wrong', riderId: 'rider_2', expiresAt: offsetSec(NOW, 30) }),
        baseOffer({ offerId: 'off_expired', riderId: 'rider_1', expiresAt: offsetSec(NOW, -1) }),
        baseOffer({ offerId: 'off_decline', riderId: 'rider_1', expiresAt: offsetSec(NOW, 30) }),
      ],
    });
    const wrongAccept = await captureError(() => h.flow.acceptOffer(RUN, 'off_wrong', { now: NOW, env: ENV }));
    expect(wrongAccept).toBeInstanceOf(ForbiddenException);
    expect(wrongAccept.getResponse()).toMatchObject({ code: 'OFFER_RIDER_MISMATCH' });

    const expiredAccept = await captureError(() =>
      h.flow.acceptOffer(RUN, 'off_expired', { now: offsetSec(NOW, 5), env: ENV }),
    );
    expect(expiredAccept).toBeInstanceOf(ConflictException);
    expect(expiredAccept.getResponse()).toMatchObject({ code: 'OFFER_EXPIRED', offerId: 'off_expired' });
    expect(h.offers.rows.find((row) => row.offerId === 'off_expired').status).toBe('expired');

    const declineAck = await h.flow.declineOffer(
      RUN,
      'off_decline',
      { reason: 'too_far', note: 'Beyond my zone' } as any,
      { now: NOW, env: ENV },
    );
    expect(declineAck).toMatchObject({ ok: true, id: 'off_decline', status: 'declined' });
    expect(h.wave.declineOffer).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        offerId: 'off_decline',
        riderId: 'rider_1',
        reason: 'too_far',
        note: 'Beyond my zone',
        autoRedispatch: true,
        actor: { type: 'rider', id: 'rider_1' },
      }),
    );
    expect(h.realtime.publishToRider).toHaveBeenCalledWith(
      'rider_1',
      'job:offer_closed',
      expect.objectContaining({ offerId: 'off_decline', reason: 'declined' }),
    );
    await expect(
      h.flow.declineOffer(RUN, 'off_decline', { reason: 'not_a_reason' } as any, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('RiderJobFlowService complete job flow via arrival, OTP and proof capture (Chunk 5.8)', () => {
  it('accepts offer, navigates, arrives, verifies pickup/drop OTP with photos, completes and releases rider', async () => {
    const h = makeHarness({
      offers: [baseOffer({ offerId: 'off_1', expiresAt: offsetSec(NOW, 15) })],
    });
    await h.stateService.createJob(baseJobInput());
    // Before accept: no active job.
    await expect(h.flow.getActiveJob(RUN)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'NO_ACTIVE_JOB' }),
    });

    const accepted = await h.flow.acceptOffer(RUN, 'off_1', { now: NOW, env: ENV });
    expect(accepted).toMatchObject({
      jobId: 'job_1',
      status: 'en_route_pickup',
      pickupOtpHint: 'Ask the customer for the 4-digit pickup OTP at handover',
      leaseExpiresAt: expect.any(String),
    });
    expect(accepted.leaseToken).toMatch(/^lease_/);
    expect(h.offers.rows[0]).toMatchObject({ status: 'accepted', version: 1 });
    expect(h.assignments.rows).toHaveLength(1);
    expect(h.assignments.rows[0]).toMatchObject({
      assignmentId: accepted.assignmentId,
      jobId: 'job_1',
      riderId: 'rider_1',
      status: 'accepted',
      isActive: true,
    });
    expect(h.availabilities.rows[0]).toMatchObject({
      status: 'BUSY',
      activeJobId: 'job_1',
      activeAssignmentId: accepted.assignmentId,
      version: 1,
    });
    const jobAfterAccept = h.jobs.rows.find((row) => row.jobId === 'job_1');
    expect(jobAfterAccept).toMatchObject({
      status: 'en_route_pickup',
      pickupOtpHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      dropOtpHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(jobAfterAccept).not.toHaveProperty('pickupOtp');
    expect(jobAfterAccept).not.toHaveProperty('dropOtp');
    expect(jobAfterAccept.pickupOtpHash).not.toBe('123456');
    expect(jobAfterAccept.dropOtpHash).not.toBe('123456');
    expect(h.realtime.publishToRider).toHaveBeenCalledWith(
      'rider_1',
      'job:offer_closed',
      expect.objectContaining({ offerId: 'off_1', reason: 'accepted' }),
    );
    expect(h.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'job:state_changed',
      expect.objectContaining({
        jobId: 'job_1',
        prevState: 'rider_assigned',
        nextState: 'en_route_pickup',
      }),
    );
    // Assignment step is published first (with safe tracking patch) so customer
    // timelines/rider cards update live in order without a reload.
    const stateCalls = (h.realtime.publishToJob.mock.calls as any[]).filter(
      (call: any[]) => call[1] === 'job:state_changed',
    );
    expect(stateCalls.map((call: any[]) => call[2].nextState)).toEqual([
      'rider_assigned',
      'en_route_pickup',
    ]);
    const assignedPayload = stateCalls[0][2];
    expect(assignedPayload.tracking).toMatchObject({
      status: 'rider_assigned',
      rider: expect.objectContaining({ vehicleClass: '2W' }),
    });
    expect(assignedPayload.rider).toMatchObject({ vehicleClass: '2W' });
    expect(JSON.stringify(assignedPayload)).not.toContain('9876543210');

    const active = await h.flow.getActiveJob(RUN);
    expect(active).toMatchObject({
      jobId: 'job_1',
      jobNumber: 'DEL-20261219-FLOW1',
      status: 'en_route_pickup',
      assignmentId: accepted.assignmentId,
      leaseToken: accepted.leaseToken,
      vehicleClass: '2W',
      distanceKm: 6.5,
      pickupAddress: '12 100ft road, Indiranagar, Bengaluru, 560038',
      dropAddress: '99 80ft road, Koramangala, Bengaluru, 560034',
      pickupContactName: 'Asha',
      pickupContactPhone: '9876543210',
      dropContactName: 'Ravi',
      dropContactPhone: '9123456780',
      pickupLat: PICKUP.lat,
      pickupLng: PICKUP.lng,
      dropLat: DROP.lat,
      dropLng: DROP.lng,
      itemCategory: 'small_parcel',
      itemDescription: 'Books',
      weightKg: 2,
      declaredValue: 2500,
      insuranceActive: false,
      insuranceDisclosure: 'Insurance not yet active',
      total: 139.24,
      paymentMode: 'prepaid',
      earnings: 96.4,
      pickupOtpRequired: true,
      dropOtpRequired: true,
      pickupOtpHint: expect.stringContaining('pickup OTP'),
    });
    expect(active.scheduledAt).toBe(offsetSec(NOW, 1800).toISOString());
    const byId = await h.flow.getJob(RUN, 'job_1');
    expect(byId).toEqual(active);
    await expect(h.flow.getJob(OTHER_RUN, 'job_1')).rejects.toBeInstanceOf(NotFoundException);

    // Arrival at pickup (<=100 m, fresh location).
    const pickupArrival = await h.arrival.arrive(
      'job_1',
      'pickup',
      { geo: PICKUP, accuracyM: 8 },
      RUN,
      { now: offsetSec(NOW, 30), env: ENV },
    );
    expect(pickupArrival).toMatchObject({ ok: true, status: 'arrived_pickup', otpRequired: true });

    // Wrong pickup OTP rejected; attempts increment on job.
    const wrongPickupOtp = await captureError(() =>
      h.flow.pickupVerify(
        RUN,
        'job_1',
        { otp: '0000', photoIds: ['pickup_photo_1'] } as any,
        { now: offsetSec(NOW, 35), env: ENV },
      ),
    );
    expect(wrongPickupOtp).toBeInstanceOf(UnauthorizedException);
    expect(wrongPickupOtp.getResponse()).toMatchObject({
      code: 'PICKUP_OTP_INVALID',
      remainingAttempts: 4,
    });
    expect(h.jobs.rows[0]).toMatchObject({
      status: 'arrived_pickup',
      pickupOtpAttempts: 1,
    });

    const pickupAck = await h.flow.pickupVerify(
      RUN,
      'job_1',
      {
        otp: '123456',
        photoIds: ['pickup_photo_1', 'pickup_photo_2'],
        sealIntact: true,
        note: 'Seal intact',
        geo: PICKUP,
      } as any,
      { now: offsetSec(NOW, 40), env: ENV },
    );
    expect(pickupAck).toMatchObject({
      ok: true,
      jobId: 'job_1',
      status: 'in_transit',
      otpRequired: true,
    });
    const inTransitJob = h.jobs.rows[0];
    expect(inTransitJob).toMatchObject({
      status: 'in_transit',
      proofOfPickup: {
        stage: 'pickup',
        status: 'verified',
        otpVerified: true,
        verified: true,
        photos: ['pickup_photo_1', 'pickup_photo_2'],
        photoIds: ['pickup_photo_1', 'pickup_photo_2'],
        sealIntact: true,
        capturedBy: 'rider_1',
      },
    });
    expect(inTransitJob.proofOfPickup).not.toHaveProperty('otp');
    expect(JSON.stringify(inTransitJob.proofOfPickup)).not.toContain('123456');
    expect(h.assignments.rows[0]).toMatchObject({ status: 'in_transit' });
    expect(h.assignments.rows[0].pickedUpAt).toBeInstanceOf(Date);
    expect(h.stops.rows.find((row) => row.type === 'pickup')).toMatchObject({
      status: 'completed',
      proofRefs: ['pickup_photo_1', 'pickup_photo_2'],
    });
    const pickupProof = h.proofs.rows.find((row) => row.stage === 'pickup');
    expect(pickupProof).toMatchObject({
      jobId: 'job_1',
      companyId: 'comp_a',
      stage: 'pickup',
      otpVerified: true,
      photoIds: ['pickup_photo_1', 'pickup_photo_2'],
      capturedBy: 'rider_1',
    });
    expect(pickupProof.hash).toMatch(/^[a-f0-9]{64}$/);
    // Pickup verify idempotent replay.
    const pickupReplay = await h.flow.pickupVerify(
      RUN,
      'job_1',
      { otp: '123456', photoIds: ['pickup_photo_1'] } as any,
      { now: offsetSec(NOW, 41), env: ENV },
    );
    expect(pickupReplay).toMatchObject({ ok: true, status: 'in_transit' });

    // Move rider availability to drop for geofenced drop arrival.
    Object.assign(h.availabilities.rows[0], {
      lat: DROP.lat,
      lng: DROP.lng,
      accuracyM: 10,
      lastLocationAt: offsetSec(NOW, 45),
      lastHeartbeatAt: offsetSec(NOW, 45),
    });
    const dropArrival = await h.arrival.arrive(
      'job_1',
      'drop',
      { geo: DROP, accuracyM: 9 },
      RUN,
      { now: offsetSec(NOW, 45), env: ENV },
    );
    expect(dropArrival).toMatchObject({ ok: true, status: 'arrived_drop', otpRequired: true });

    const wrongDropOtp = await captureError(() =>
      h.flow.deliverVerify(
        RUN,
        'job_1',
        { otp: '9999', photoIds: ['drop_photo_1'] } as any,
        { now: offsetSec(NOW, 48), env: ENV },
      ),
    );
    expect(wrongDropOtp).toBeInstanceOf(UnauthorizedException);
    expect(wrongDropOtp.getResponse()).toMatchObject({ code: 'DROP_OTP_INVALID' });
    expect(h.jobs.rows[0]).toMatchObject({ status: 'arrived_drop', dropOtpAttempts: 1 });

    const delivered = await h.flow.deliverVerify(
      RUN,
      'job_1',
      {
        otp: '123456',
        photoIds: ['drop_photo_1'],
        signatureId: 'signature_ref_1',
        receiverName: 'Asha',
        note: 'Handed over at door',
      } as any,
      { now: offsetSec(NOW, 50), env: ENV },
    );
    expect(delivered).toMatchObject({
      ok: true,
      jobId: 'job_1',
      status: 'delivered',
      otpRequired: false,
    });
    const deliveredJob = h.jobs.rows[0];
    expect(deliveredJob).toMatchObject({
      status: 'delivered',
      proofOfDrop: {
        stage: 'drop',
        status: 'verified',
        otpVerified: true,
        verified: true,
        photos: ['drop_photo_1'],
        photoIds: ['drop_photo_1'],
        signatureId: 'signature_ref_1',
        receiverName: 'Asha',
        capturedBy: 'rider_1',
      },
    });
    expect(deliveredJob.assignment).toMatchObject({
      riderId: 'rider_1',
      status: 'delivered',
    });
    expect(deliveredJob.assignment.leaseToken).toBeUndefined();
    expect(JSON.stringify(deliveredJob.proofOfDrop)).not.toContain('123456');
    expect(h.proofs.rows.map((row) => row.stage)).toEqual(['pickup', 'drop']);
    const dropProof = h.proofs.rows.find((row) => row.stage === 'drop');
    expect(dropProof).toMatchObject({
      otpVerified: true,
      photos: ['drop_photo_1'],
      signatureId: 'signature_ref_1',
      receiverName: 'Asha',
      capturedBy: 'rider_1',
    });
    expect(dropProof.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(h.stops.rows.find((row) => row.type === 'drop')).toMatchObject({
      status: 'completed',
      proofRefs: ['drop_photo_1'],
    });
    expect(h.assignments.rows[0]).toMatchObject({
      status: 'delivered',
      isActive: false,
    });
    expect(h.assignments.rows[0].deliveredAt).toBeInstanceOf(Date);
    expect(h.availabilities.rows[0]).toMatchObject({ status: 'IDLE' });
    expect(h.availabilities.rows[0].activeJobId).toBeUndefined();
    expect(h.availabilities.rows[0].activeAssignmentId).toBeUndefined();
    expect(h.subscriptions.rows[0]).toMatchObject({
      jobsUsed: 1,
      countedJobIds: ['job_1'],
    });
    expect(h.riders.rows[0]).toMatchObject({
      jobsUsedInPeriod: 1,
      usageCountedJobIds: ['job_1'],
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.job.delivered',
        entityId: 'job_1',
        after: expect.objectContaining({
          status: 'delivered',
          otpVerified: true,
          photoCount: 1,
          hasSignature: true,
          receiverName: 'Asha',
        }),
      }),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.usage.recorded',
        entityId: 'rsub_1',
      }),
    );
    expect(h.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'job:state_changed',
      expect.objectContaining({
        prevState: 'arrived_drop',
        nextState: 'delivered',
        stage: 'drop',
      }),
    );

    // Active job is gone; delivered job remains readable by assigned rider and replay is idempotent.
    await expect(h.flow.getActiveJob(RUN)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'NO_ACTIVE_JOB' }),
    });
    const completedDetail = await h.flow.getJob(RUN, 'job_1');
    expect(completedDetail).toMatchObject({
      status: 'delivered',
      dropPhotos: ['drop_photo_1'],
      pickupPhotos: ['pickup_photo_1', 'pickup_photo_2'],
    });
    expect(completedDetail.dropVerifiedAt).toBe(offsetSec(NOW, 50).toISOString());
    expect(completedDetail.leaseToken).toBeUndefined();
    const replay = await h.flow.deliverVerify(
      RUN,
      'job_1',
      { otp: '123456', photoIds: ['drop_photo_1'] } as any,
      { now: offsetSec(NOW, 55), env: ENV },
    );
    expect(replay).toMatchObject({ ok: true, status: 'delivered' });
    expect(h.subscriptions.rows[0].jobsUsed).toBe(1);
  });

  it('rejects expired/revoked OTPs and exhausted attempts without mutating the job', async () => {
    const h = makeHarness();
    await h.stateService.createJob(baseJobInput());
    // Accept to create assignment/lease and route to pickup.
    const h2 = makeHarness({
      offers: [baseOffer({ offerId: 'off_1', expiresAt: offsetSec(NOW, 15) })],
    });
    await h2.stateService.createJob(baseJobInput());
    const accepted = await h2.flow.acceptOffer(RUN, 'off_1', { now: NOW, env: ENV });
    await h2.arrival.arrive(
      'job_1',
      'pickup',
      { geo: PICKUP, accuracyM: 8 },
      RUN,
      { now: offsetSec(NOW, 30), env: ENV },
    );

    // Expired OTP.
    h2.jobs.rows[0].pickupOtpExpiresAt = offsetSec(NOW, 20);
    const expired = await captureError(() =>
      h2.flow.pickupVerify(
        RUN,
        'job_1',
        { otp: '123456', photoIds: ['p1'] } as any,
        { now: offsetSec(NOW, 35), env: ENV },
      ),
    );
    expect(expired).toBeInstanceOf(BadRequestException);
    expect(expired.getResponse()).toMatchObject({ code: 'PICKUP_OTP_EXPIRED' });

    // Restore expiry and exhaust attempts.
    h2.jobs.rows[0].pickupOtpExpiresAt = offsetSec(NOW, 3600);
    h2.jobs.rows[0].pickupOtpAttempts = 4;
    const exceeded = await captureError(() =>
      h2.flow.pickupVerify(
        RUN,
        'job_1',
        { otp: '0000', photoIds: ['p1'] } as any,
        { now: offsetSec(NOW, 35), env: ENV },
      ),
    );
    expect(exceeded).toBeInstanceOf(HttpException);
    expect(exceeded.getStatus()).toBe(429);
    expect(exceeded.getResponse()).toMatchObject({ code: 'PICKUP_OTP_ATTEMPTS_EXCEEDED' });
    expect(h2.jobs.rows[0]).toMatchObject({
      status: 'arrived_pickup',
      pickupOtpAttempts: 5,
    });
    expect(h2.proofs.rows).toHaveLength(0);

    // Revoked lease blocks pickup verify even with the right OTP.
    h2.assignments.rows[0].leaseRevokedAt = offsetSec(NOW, 36);
    const revoked = await captureError(() =>
      h2.flow.pickupVerify(
        RUN,
        'job_1',
        { otp: '123456', photoIds: ['p1'] } as any,
        { now: offsetSec(NOW, 40), env: ENV },
      ),
    );
    expect(revoked).toBeInstanceOf(ConflictException);
    expect(revoked.getResponse()).toMatchObject({ code: 'ASSIGNMENT_LEASE_REVOKED' });
    expect(accepted.leaseToken).toBeTruthy();
    expect(h.jobs.rows[0].status).toBe('searching_rider');
  });
});

describe('RiderJobFlowService fail and RTO hooks (Chunk 5.8)', () => {
  async function setupActiveJob(status: string) {
    const h = makeHarness({
      offers: [baseOffer({ offerId: 'off_1', expiresAt: offsetSec(NOW, 15) })],
    });
    await h.stateService.createJob(baseJobInput());
    const accepted = await h.flow.acceptOffer(RUN, 'off_1', { now: NOW, env: ENV });
    const job = h.jobs.rows.find((row) => row.jobId === 'job_1');
    // Move directly to the desired active status for focused fail/RTO tests.
    job.status = status;
    return { h, accepted, job };
  }

  it('requires photo proof for pre-pickup parcel flags and fails the job with support review', async () => {
    const { h } = await setupActiveJob('arrived_pickup');
    const missing = await captureError(() =>
      h.flow.failJob(
        RUN,
        'job_1',
        { reason: 'prohibited_item', note: 'Liquid container' } as any,
        { now: offsetSec(NOW, 20), env: ENV },
      ),
    );
    expect(missing).toBeInstanceOf(BadRequestException);
    expect(missing.getResponse()).toMatchObject({ code: 'FAIL_PROOF_REQUIRED' });
    expect(h.jobs.rows[0].status).toBe('arrived_pickup');

    const ack = await h.flow.failJob(
      RUN,
      'job_1',
      {
        reason: 'prohibited_item',
        note: 'Liquid container',
        photoIds: ['issue_photo_1'],
      } as any,
      { now: offsetSec(NOW, 20), env: ENV },
    );
    expect(ack).toMatchObject({ ok: true, status: 'failed', otpRequired: false });
    const job = h.jobs.rows[0];
    expect(job.status).toBe('failed');
    expect(job.riskFlags).toContain('prohibited_item');
    expect(job.edgeCase.parcelFlags).toEqual([
      expect.objectContaining({
        flag: 'prohibited_item',
        photoIds: ['issue_photo_1'],
        supportReview: 'required',
        riderPenalty: 'waived',
        customerCancellationFee: 0,
        fullRefundEligible: true,
      }),
    ]);
    expect(job.assignment.leaseToken).toBeUndefined();
    expect(h.assignments.rows[0]).toMatchObject({ status: 'failed', isActive: false });
    expect(h.availabilities.rows[0]).toMatchObject({ status: 'IDLE' });
    expect(h.availabilities.rows[0].activeJobId).toBeUndefined();
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.policy.parcel_flagged',
        entityId: 'job_1',
        after: expect.objectContaining({
          status: 'failed',
          flag: 'prohibited_item',
          riderZeroPenalty: true,
        }),
      }),
    );
  });

  it('moves after-pickup failures into RTO and completes RTO with proof', async () => {
    const { h } = await setupActiveJob('in_transit');
    const ack = await h.flow.failJob(
      RUN,
      'job_1',
      { reason: 'vehicle_breakdown', note: 'Flat tyre' } as any,
      { now: offsetSec(NOW, 30), env: ENV },
    );
    expect(ack).toMatchObject({ ok: true, status: 'rto_in_progress' });
    expect(h.jobs.rows[0]).toMatchObject({
      status: 'rto_in_progress',
      riskFlags: expect.arrayContaining(['vehicle_breakdown', 'rider_fail']),
      edgeCase: expect.objectContaining({
        rto: expect.objectContaining({
          status: 'rto_in_progress',
          reason: 'vehicle_breakdown',
        }),
      }),
    });
    expect(h.assignments.rows[0]).toMatchObject({ isActive: true });
    expect(h.availabilities.rows[0]).toMatchObject({ status: 'BUSY' });

    const missingProof = await captureError(() =>
      h.flow.submitRto(
        RUN,
        'job_1',
        { reason: 'other', note: 'Returned' } as any,
        { now: offsetSec(NOW, 40), env: ENV },
      ),
    );
    expect(missingProof).toBeInstanceOf(BadRequestException);
    expect(missingProof.getResponse()).toMatchObject({ code: 'RTO_PROOF_REQUIRED' });

    const completed = await h.flow.submitRto(
      RUN,
      'job_1',
      { reason: 'other', note: 'Returned parcel', photoIds: ['rto_photo_1'] } as any,
      { now: offsetSec(NOW, 45), env: ENV },
    );
    expect(completed).toMatchObject({ ok: true, status: 'rto_completed', otpRequired: false });
    expect(h.jobs.rows[0]).toMatchObject({
      status: 'rto_completed',
      edgeCase: expect.objectContaining({
        rto: expect.objectContaining({
          status: 'rto_completed',
          proofRefs: ['rto_photo_1'],
        }),
      }),
    });
    expect(h.proofs.rows).toEqual([
      expect.objectContaining({
        stage: 'rto',
        otpVerified: false,
        photos: ['rto_photo_1'],
        capturedBy: 'rider_1',
      }),
    ]);
    expect(h.assignments.rows[0]).toMatchObject({ status: 'completed', isActive: false });
    expect(h.availabilities.rows[0]).toMatchObject({ status: 'IDLE' });
    expect(h.availabilities.rows[0].activeJobId).toBeUndefined();
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.policy.rto_completed',
        entityId: 'job_1',
      }),
    );
  });

  it('auto re-dispatches pre-pickup non-parcel failures and allows RTO start from transit', async () => {
    const { h, job } = await setupActiveJob('en_route_pickup');
    const ack = await h.flow.failJob(
      RUN,
      'job_1',
      { reason: 'vehicle_breakdown', note: 'Chain slipped' } as any,
      { now: offsetSec(NOW, 20), env: ENV },
    );
    expect(ack).toMatchObject({ ok: true, status: 'searching_rider', otpRequired: false });
    expect(job.status).toBe('searching_rider');
    expect(job.assignment).toEqual({});
    expect(h.assignments.rows[0]).toMatchObject({ status: 'cancelled', isActive: false });
    expect(h.availabilities.rows[0]).toMatchObject({ status: 'IDLE' });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.job.fail_reported',
        after: expect.objectContaining({ status: 'searching_rider', autoRedispatch: true }),
      }),
    );

    const second = await setupActiveJob('in_transit');
    const rtoStart = await second.h.flow.submitRto(
      RUN,
      'job_1',
      { reason: 'customer_refused', note: 'Customer refused parcel' } as any,
      { now: offsetSec(NOW, 30), env: ENV },
    );
    expect(rtoStart).toMatchObject({ ok: true, status: 'rto_in_progress' });
    expect(second.h.jobs.rows[0]).toMatchObject({
      status: 'rto_in_progress',
      edgeCase: expect.objectContaining({
        rto: expect.objectContaining({
          status: 'rto_in_progress',
          reason: 'customer_refused',
        }),
      }),
    });
    expect(second.h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.job.rto_started', entityId: 'job_1' }),
    );
  });
});

describe('rider job flow fraud/device hooks (Chunk 7.4)', () => {
  it('binds the accepting device, blocks mid-job device changes with evidence, and forwards cancellation patterns', async () => {
    const recordDeviceChange = jest.fn(async () => ({ eventId: 'fevt_dev_1' }));
    const recordRiderCancellation = jest.fn(async () => ({ action: 'none' }));
    const h = makeHarness({
      offers: [baseOffer({ offerId: 'off_1', expiresAt: offsetSec(NOW, 15) })],
      fraud: { recordDeviceChange, recordRiderCancellation },
    });
    await h.stateService.createJob(baseJobInput());
    const deviceA = { companyId: 'comp_a', riderId: 'rider_1', deviceId: 'device_a_secret' } as any;
    await h.flow.acceptOffer(deviceA, 'off_1', { now: NOW, env: ENV });
    const job = h.jobs.rows.find((row) => row.jobId === 'job_1')!;
    expect(job.assignment).toMatchObject({ riderId: 'rider_1', deviceId: 'device_a_secret' });
    expect(h.assignments.rows[0]).toMatchObject({ riderId: 'rider_1', deviceId: 'device_a_secret' });
    job.status = 'arrived_pickup';

    const deviceB = { companyId: 'comp_a', riderId: 'rider_1', deviceId: 'device_b_secret' } as any;
    const mismatch = await captureError(() =>
      h.flow.failJob(deviceB, 'job_1', { reason: 'vehicle_breakdown' } as any, {
        now: offsetSec(NOW, 20),
        env: ENV,
      }),
    );
    expect(mismatch).toBeInstanceOf(ForbiddenException);
    expect(mismatch.getResponse()).toMatchObject({ code: 'DEVICE_CHANGED_MID_JOB' });
    expect(recordDeviceChange).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'rider_1',
        jobId: 'job_1',
        action: 'fail_job',
        deviceId: 'device_b_secret',
        expectedDeviceId: 'device_a_secret',
        now: offsetSec(NOW, 20),
        env: ENV,
      }),
    );
    expect(job.status).toBe('arrived_pickup');

    // Same device proceeds normally and forwards the pre-pickup cancellation pattern.
    const ack = await h.flow.failJob(deviceA, 'job_1', { reason: 'vehicle_breakdown' } as any, {
      now: offsetSec(NOW, 25),
      env: ENV,
    });
    expect(ack).toMatchObject({ ok: true, status: 'searching_rider', otpRequired: false });
    expect(recordRiderCancellation).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'rider_1',
        jobId: 'job_1',
        reason: 'vehicle_breakdown',
        now: offsetSec(NOW, 25),
        env: ENV,
      }),
    );
  });
});

describe('rider job history listing', () => {
  it('lists only the authenticated rider jobs with payout, package size and completion time', async () => {
    const h = makeHarness({
      jobs: [
        {
          jobId: 'job_done',
          companyId: 'comp_a',
          status: 'delivered',
          parcel: { category: 'small_parcel' },
          pricingSnapshot: { payoutPreview: 9640 },
          assignment: { riderId: 'rider_1' },
          timeline: [
            { status: 'picked_up', at: offsetSec(NOW, -600) },
            { status: 'delivered', at: NOW },
          ],
          updatedAt: NOW,
        },
        {
          jobId: 'job_other',
          companyId: 'comp_a',
          status: 'delivered',
          assignment: { riderId: 'rider_2' },
          updatedAt: NOW,
        },
        {
          jobId: 'job_failed_no_snapshot',
          companyId: 'comp_a',
          status: 'cancelled_by_rider',
          assignment: {},
          timeline: [{ status: 'cancelled_by_rider', at: offsetSec(NOW, -60) }],
          updatedAt: offsetSec(NOW, -60),
        },
      ],
      assignments: [
        {
          assignmentId: 'asg_failed',
          companyId: 'comp_a',
          jobId: 'job_failed_no_snapshot',
          riderId: 'rider_1',
          status: 'cancelled',
          updatedAt: offsetSec(NOW, -60),
        },
      ],
    });
    const list = await h.flow.listJobHistory(RUN, { page: 1, limit: 20 });
    expect(list).toHaveLength(2);
    expect(list).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          jobId: 'job_done',
          status: 'delivered',
          packageSize: 'small_parcel',
          payoutPaise: 9640,
          completedAt: NOW.toISOString(),
        }),
        expect.objectContaining({
          jobId: 'job_failed_no_snapshot',
          status: 'cancelled_by_rider',
          completedAt: offsetSec(NOW, -60).toISOString(),
        }),
      ]),
    );
    expect(list.some((row) => row.jobId === 'job_other')).toBe(false);
  });
});
