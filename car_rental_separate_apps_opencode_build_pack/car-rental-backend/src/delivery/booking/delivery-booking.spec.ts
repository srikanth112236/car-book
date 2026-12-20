import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { createHash } from 'crypto';
import { defer, from, lastValueFrom } from 'rxjs';
import { DeliveryAddressService } from '../address/delivery-address.service';
import { DeliveryDistanceService } from '../address/delivery-distance.service';
import { DeliveryServiceabilityService } from '../serviceability/delivery-serviceability.service';
import { DeliveryQuoteService } from '../quotes/delivery-quote.service';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { DeliveryBookingLockService } from './delivery-booking-lock.service';
import { DeliveryBookingService } from './delivery-booking.service';
import { DeliveryBookingController } from './delivery-booking.controller';
import { DeliveryPaymentService } from '../payments/delivery-payment.service';
import { DeliveryPaymentIntentSchema } from '../payments/schemas/delivery-payment-intent.schema';
import { DeliveryLedgerEntrySchema } from '../payments/schemas/delivery-ledger-entry.schema';
import { DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { DeliveryContractHeadersInterceptor } from '../admin/delivery-contract-headers.interceptor';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import { DeliveryIdempotencyService } from '../idempotency/delivery-idempotency.service';
import {
  DeliveryTrackingTokenService,
  buildDeliveryTrackingUrl,
  hashDeliveryTrackingToken,
  resolveTrackingSecret,
  resolveTrackingTtlSeconds,
  signDeliveryTrackingToken,
  verifyDeliveryTrackingToken,
} from '../tracking/delivery-tracking-token.service';
import { DevPaymentProvider } from '../providers/dev-payment.provider';
import { UnavailablePaymentProvider } from '../providers/unavailable.providers';
import { PaymentProvider } from '../providers/provider.interfaces';

const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  DELIVERY_QUOTE_SECRET: 'test-delivery-quote-secret',
  DELIVERY_TRACKING_SECRET: 'test-delivery-tracking-secret',
  DELIVERY_TRACKING_BASE_URL: 'https://track.example.test/',
};
const NOW = new Date('2026-12-19T10:00:00.000Z');
const BLR_PICKUP = { pincode: '560001', locality: 'MG Road' };
const BLR_DROP = { pincode: '560034', locality: 'Koramangala' };

const RULE: any = {
  ruleId: 'rule_blr_2w',
  companyId: 'comp_a',
  zoneId: 'zone_blr',
  vehicleClass: '2W',
  baseFare: 30,
  perKm: 12,
  minKm: 1,
  weightSlabs: [
    { upToKg: 2, fee: 10 },
    { upToKg: 5, fee: 20 },
    { upToKg: 10, fee: 45 },
  ],
  volumeSlabs: [
    { upToKg: 0.05, fee: 0 },
    { upToKg: 0.15, fee: 25 },
  ],
  loadingFee: 15,
  helperFee: 25,
  waitingFeePerMin: 2,
  fragileFee: 20,
  coldChainFee: 30,
  nightFee: 25,
  taxPct: 18,
  cancellationPolicy: [
    { stage: 'before_assign', feeType: 'none' },
    { stage: 'after_assign_before_pickup', feeType: 'percent_base', feeValue: 20 },
    { stage: 'after_pickup', feeType: 'not_allowed' },
  ],
  commissionPct: 12,
  active: true,
};

const ZONE = {
  zoneId: 'zone_blr',
  companyId: 'comp_a',
  name: 'Bengaluru Pilot',
  city: 'Bengaluru',
  pincodes: ['560001', '560034'],
  maxRoadKm: 40,
  vehicleClasses: ['2W', '3W'],
  cutoffTime: '21:00',
  timezone: 'Asia/Kolkata',
  active: true,
  allowApproximateDistance: false,
};

function parcel(overrides: Record<string, any> = {}) {
  return {
    category: 'small_parcel',
    description: 'Books',
    weightKg: 2,
    dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 },
    prohibitedAttestation: true,
    ...overrides,
  };
}

function quoteInput(overrides: Record<string, any> = {}) {
  return {
    pickup: BLR_PICKUP,
    drop: BLR_DROP,
    parcel: parcel(),
    vehicleClass: '2W',
    ...overrides,
  };
}

function bookDto(quoteToken: string, overrides: Record<string, any> = {}) {
  return {
    quoteToken,
    contact: { name: 'Asha Rao', phone: '9876543210', email: 'asha@example.com' },
    termsAccepted: true,
    paymentMode: 'prepaid',
    notes: 'Ring the bell',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// In-memory mongo-ish fakes
// ---------------------------------------------------------------------------

function getPath(doc: any, key: string): any {
  if (doc && Object.prototype.hasOwnProperty.call(doc, key)) return doc[key];
  return key.split('.').reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), doc);
}

function matchValue(actual: any, expected: any): boolean {
  if (expected instanceof Date) {
    if (actual === undefined || actual === null) return false;
    const value = actual instanceof Date ? actual : new Date(actual);
    return value.getTime() === expected.getTime();
  }
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    if ('$gt' in expected) {
      const a = actual instanceof Date ? actual.getTime() : new Date(actual).getTime();
      const b = expected.$gt instanceof Date ? expected.$gt.getTime() : Number(expected.$gt);
      if (!(a > b)) return false;
    }
    if ('$gte' in expected) {
      const a = actual instanceof Date ? actual.getTime() : new Date(actual).getTime();
      const b = expected.$gte instanceof Date ? expected.$gte.getTime() : Number(expected.$gte);
      if (!(a >= b)) return false;
    }
    if ('$lte' in expected) {
      const a = actual instanceof Date ? actual.getTime() : new Date(actual).getTime();
      const b = expected.$lte instanceof Date ? expected.$lte.getTime() : Number(expected.$lte);
      if (!(a <= b)) return false;
    }
    if ('$exists' in expected) {
      const exists = actual !== undefined;
      if (Boolean(expected.$exists) !== exists) return false;
    }
    if ('$in' in expected) {
      if (!expected.$in.map(String).includes(String(actual))) return false;
    }
    return true;
  }
  if (expected === null) return actual === null || actual === undefined;
  return actual === expected;
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      if (!(expected as any[]).some((sub) => matchesFilter(doc, sub))) return false;
      continue;
    }
    if (!matchValue(getPath(doc, key), expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: any) {
  for (const [key, value] of Object.entries(update.$set ?? {})) doc[key] = value;
  for (const [key, value] of Object.entries(update.$inc ?? {})) doc[key] = Number(doc[key] ?? 0) + Number(value);
  for (const key of Object.keys(update.$unset ?? {})) delete doc[key];
  if (Array.isArray(update.$push)) {
    for (const item of update.$push) doc.timeline = [...(doc.timeline ?? []), item];
  }
}

class FakeCollection {
  docs: any[] = [];
  createCalls: Array<{ input: any; options: any }> = [];
  updateCalls: Array<{ filter: any; update: any; options: any }> = [];
  findOneAndUpdateCalls: Array<{ filter: any; update: any; options: any }> = [];
  private seq = 0;

  constructor(private readonly unique?: (doc: any, existing: any) => boolean) {}

  async create(input: any, options?: any) {
    this.createCalls.push({ input, options });
    const make = (raw: any) => {
      if (this.unique && this.docs.some((existing) => this.unique!(raw, existing))) {
        const err: any = new Error('E11000 duplicate key error');
        err.code = 11000;
        throw err;
      }
      const doc = {
        _id: `doc_${++this.seq}`,
        createdAt: raw.createdAt ?? new Date(),
        updatedAt: raw.updatedAt ?? new Date(),
        ...raw,
      };
      this.docs.push(doc);
      return { ...doc };
    };
    if (Array.isArray(input)) return input.map(make);
    return make(input);
  }

  findOne(filter: Record<string, any>) {
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    return {
      lean: async () => (doc ? { ...doc } : null),
    };
  }

  async updateOne(filter: Record<string, any>, update: any, options?: any) {
    this.updateCalls.push({ filter, update, options });
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(doc, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async findOneAndUpdate(filter: Record<string, any>, update: any, options?: any) {
    this.findOneAndUpdateCalls.push({ filter, update, options });
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return null;
    applyUpdate(doc, update);
    return { ...doc };
  }

  async deleteOne(filter: Record<string, any>) {
    const index = this.docs.findIndex((row) => matchesFilter(row, filter));
    if (index < 0) return { deletedCount: 0 };
    this.docs.splice(index, 1);
    return { deletedCount: 1 };
  }

  async deleteMany(filter: Record<string, any>) {
    const before = this.docs.length;
    this.docs = this.docs.filter((row) => !matchesFilter(row, filter));
    return { deletedCount: before - this.docs.length };
  }
}

class FakeLockModel {
  docs = new Map<string, any>();
  acquireOrder: string[] = [];
  releaseOrder: string[] = [];
  private seq = 0;

  private leaseAvailable(filter: Record<string, any>, existing: any, now: Date): boolean {
    const conditions = Array.isArray(filter.$or) ? filter.$or : [];
    for (const cond of conditions) {
      const clause = cond.leaseExpiresAt;
      if (clause === null) {
        if (existing.leaseExpiresAt === null || existing.leaseExpiresAt === undefined) return true;
        continue;
      }
      if (clause && typeof clause === 'object') {
        if ('$lte' in clause) {
          const lease =
            existing.leaseExpiresAt instanceof Date
              ? existing.leaseExpiresAt.getTime()
              : new Date(existing.leaseExpiresAt ?? 0).getTime();
          const cutoff = clause.$lte instanceof Date ? clause.$lte.getTime() : Number(clause.$lte);
          if (lease <= cutoff) return true;
        }
        if ('$exists' in clause) {
          const exists = existing.leaseExpiresAt !== undefined;
          if (Boolean(clause.$exists) === exists) return true;
        }
      } else if (clause === undefined) {
        return true;
      }
    }
    return false;
  }

  findOneAndUpdate = jest.fn(async (filter: Record<string, any>, update: any, opts?: any) => {
    const key = String(filter.lockKey);
    const existing = this.docs.get(key);
    const now = new Date();
    if (existing) {
      if (!this.leaseAvailable(filter, existing, now)) {
        if (opts?.upsert) {
          const err: any = new Error('E11000 duplicate key');
          err.code = 11000;
          throw err;
        }
        return null;
      }
      for (const [prop, value] of Object.entries(update.$set ?? {})) existing[prop] = value;
      this.acquireOrder.push(key);
      return { ...existing };
    }
    const doc: any = { _id: `lock_${++this.seq}`, ...(update.$set ?? {}) };
    this.docs.set(key, doc);
    this.acquireOrder.push(key);
    return { ...doc };
  });

  updateOne = jest.fn(async (filter: Record<string, any>, update: any) => {
    const key = String(filter.lockKey);
    const doc = this.docs.get(key);
    if (!doc || doc.token !== filter.token) return { matchedCount: 0 };
    for (const [prop, value] of Object.entries(update.$set ?? {})) doc[prop] = value;
    for (const prop of Object.keys(update.$unset ?? {})) delete doc[prop];
    this.releaseOrder.push(key);
    return { matchedCount: 1 };
  });
}

class FakeIdemModel extends FakeCollection {
  findOne(filter: Record<string, any>) {
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    return { lean: async () => (doc ? { ...doc } : null) };
  }
}

function makeBookingHarness(providerOverride?: PaymentProvider, fraudOverride?: any) {
  const quotesModel = new FakeCollection((doc, existing) => existing.quoteId === doc.quoteId);
  const pricingRulesModel: any = {
    find: (filter: Record<string, any> = {}) => ({
      lean: async () =>
        [RULE].filter(
          (rule) =>
            (!filter.companyId || rule.companyId === filter.companyId) &&
            (!filter.zoneId || rule.zoneId === filter.zoneId) &&
            (!filter.vehicleClass || rule.vehicleClass === filter.vehicleClass) &&
            (filter.active === undefined || Boolean(rule.active) === Boolean(filter.active)),
        ),
    }),
  };
  const zonesModel: any = { find: () => ({ lean: async () => [ZONE] }) };
  const routeProvider: any = {
    name: 'fake-routing',
    live: true,
    devMode: false,
    route: jest.fn(async () => ({
      distanceKm: 6.5,
      durationMin: 18,
      approximate: false,
      source: 'fake-routing',
      provider: 'fake-routing',
    })),
  };
  const addresses = new DeliveryAddressService();
  const distance = new DeliveryDistanceService({ routing: routeProvider } as any);
  const serviceability = new DeliveryServiceabilityService(zonesModel as any, addresses, distance);
  const quoteService = new DeliveryQuoteService(
    quotesModel as any,
    pricingRulesModel as any,
    serviceability as any,
    addresses as any,
  );

  const jobsModel = new FakeCollection(
    (doc, existing) => existing.companyId === doc.companyId && existing.jobNumber === doc.jobNumber,
  );
  const stopsModel = new FakeCollection();
  const parcelsModel = new FakeCollection();
  const eventsModel = new FakeCollection();
  const outbox = { enqueue: jest.fn(async () => undefined) };
  const jobsService = new DeliveryJobStateMachineService(
    jobsModel as any,
    stopsModel as any,
    parcelsModel as any,
    eventsModel as any,
    outbox as any,
    undefined as any,
  );

  const lockModel = new FakeLockModel();
  const locks = new DeliveryBookingLockService(lockModel as any);

  const intentsModel = new FakeCollection(
    (doc, existing) =>
      existing.intentId === doc.intentId || (existing.companyId === doc.companyId && existing.quoteId === doc.quoteId),
  );
  const ledgerModel = new FakeCollection(
    (doc, existing) =>
      existing.entryId === doc.entryId || (existing.jobId === doc.jobId && existing.type === doc.type),
  );
  const provider = providerOverride ?? new DevPaymentProvider(ENV);
  const payments = new DeliveryPaymentService(intentsModel as any, ledgerModel as any, provider);

  const tracking = new DeliveryTrackingTokenService();
  const bookings = new DeliveryBookingService(
    quoteService,
    jobsService,
    locks,
    payments,
    tracking,
    undefined,
    fraudOverride,
  );
  return {
    quotesModel,
    pricingRulesModel,
    zonesModel,
    quoteService,
    jobsModel,
    stopsModel,
    parcelsModel,
    eventsModel,
    outbox,
    jobsService,
    lockModel,
    locks,
    intentsModel,
    ledgerModel,
    provider,
    payments,
    tracking,
    bookings,
  };
}

async function createValidQuote(h: ReturnType<typeof makeBookingHarness>) {
  return h.quoteService.createQuote(quoteInput(), { now: NOW, env: ENV });
}

// ---------------------------------------------------------------------------
// Tracking tokens (Chunk 2.7)
// ---------------------------------------------------------------------------

describe('delivery tracking tokens (Chunk 2.7)', () => {
  const tracking = new DeliveryTrackingTokenService();

  it('issues job-scoped signed tokens, verifies tamper/expiry/wrong-secret and derives tracking URLs', () => {
    const issued = tracking.issue({ jobId: 'job_1', companyId: 'comp_a', now: NOW, env: ENV, ttlSeconds: 600 });
    expect(issued.token).toContain('.');
    expect(issued.tokenHash).toBe(hashDeliveryTrackingToken(issued.token));
    expect(issued.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(issued.issuedAt).toEqual(NOW);
    expect(issued.expiresAt).toEqual(new Date(NOW.getTime() + 600_000));
    expect(issued.trackingUrl).toBe(`https://track.example.test/delivery/track/${encodeURIComponent(issued.token)}`);
    expect(JSON.stringify({ tokenHash: issued.tokenHash })).not.toContain(issued.token);

    expect(verifyDeliveryTrackingToken(issued.token, { now: new Date(NOW.getTime() + 599_999), env: ENV })).toEqual({
      v: 1,
      jobId: 'job_1',
      companyId: 'comp_a',
      iat: NOW.getTime(),
      exp: NOW.getTime() + 600_000,
    });
    expect(() => verifyDeliveryTrackingToken(issued.token, { now: new Date(NOW.getTime() + 600_000), env: ENV })).toThrow(
      /expired/i,
    );
    const [body, sig] = issued.token.split('.');
    const tamperedBody = `${body.slice(0, -1)}${body.endsWith('A') ? 'B' : 'A'}.${sig}`;
    expect(() => verifyDeliveryTrackingToken(tamperedBody, { now: NOW, env: ENV })).toThrow(/Invalid tracking token/);
    expect(() => verifyDeliveryTrackingToken(`${body}.${sig.slice(0, -1)}x`, { now: NOW, env: ENV })).toThrow(
      /Invalid tracking token/,
    );
    expect(() => verifyDeliveryTrackingToken('not-a-token', { now: NOW, env: ENV })).toThrow(/Invalid tracking token/);
    expect(() =>
      verifyDeliveryTrackingToken(issued.token, { now: NOW, env: { ...ENV, DELIVERY_TRACKING_SECRET: 'other-secret' } }),
    ).toThrow(/Invalid tracking token/);
    expect(() =>
      signDeliveryTrackingToken(
        { jobId: 'job_1', companyId: 'comp_a', issuedAt: NOW, expiresAt: NOW },
        ENV,
      ),
    ).toThrow(BadRequestException);

    // Deterministic re-derivation from stored timestamps yields the identical token.
    const reissued = tracking.reissueFromStored({
      jobId: 'job_1',
      companyId: 'comp_a',
      issuedAt: issued.issuedAt,
      expiresAt: issued.expiresAt,
      env: ENV,
    });
    expect(reissued.token).toBe(issued.token);
    expect(reissued.tokenHash).toBe(issued.tokenHash);
    expect(reissued.trackingUrl).toBe(issued.trackingUrl);
  });

  it('resolves TTL/secret/base URL env defaults and clamps, failing closed in production', () => {
    expect(resolveTrackingTtlSeconds({})).toBe(7 * 24 * 3600);
    expect(resolveTrackingTtlSeconds({ DELIVERY_TRACKING_TTL_SECONDS: '120' })).toBe(300);
    expect(resolveTrackingTtlSeconds({ DELIVERY_TRACKING_TTL_SECONDS: '99999999' })).toBe(30 * 24 * 3600);
    expect(resolveTrackingTtlSeconds({ DELIVERY_TRACKING_TTL_SECONDS: 'abc' })).toBe(7 * 24 * 3600);
    expect(resolveTrackingTtlSeconds({}, 600)).toBe(600);

    expect(resolveTrackingSecret(ENV)).toBe('test-delivery-tracking-secret');
    expect(resolveTrackingSecret({ DELIVERY_QUOTE_SECRET: 'quote-secret' })).toBe('quote-secret');
    expect(resolveTrackingSecret({ PUBLIC_BOOKING_SECRET: 'public-secret' })).toBe('public-secret');
    expect(resolveTrackingSecret({ NODE_ENV: 'test' })).toBe('dev-delivery-tracking-secret');
    expect(() => resolveTrackingSecret({ NODE_ENV: 'production' })).toThrow(ServiceUnavailableException);

    expect(buildDeliveryTrackingUrl('tok', { DELIVERY_TRACKING_BASE_URL: 'https://a.test///' })).toBe(
      'https://a.test/delivery/track/tok',
    );
    expect(buildDeliveryTrackingUrl('tok', { WEB_URL: 'https://web.test' })).toBe(
      'https://web.test/delivery/track/tok',
    );
    expect(buildDeliveryTrackingUrl('tok', {})).toBe('http://localhost:5174/delivery/track/tok');
  });
});

// ---------------------------------------------------------------------------
// Payment abstraction (Chunk 2.7)
// ---------------------------------------------------------------------------

describe('delivery payment abstraction + ledger stub (Chunk 2.7)', () => {
  it('creates a deterministic dev-no-op payment intent with explicit disclosure and no fake paid status', async () => {
    const intents = new FakeCollection(
      (doc, existing) =>
        existing.intentId === doc.intentId || (existing.companyId === doc.companyId && existing.quoteId === doc.quoteId),
    );
    const ledger = new FakeCollection(
      (doc, existing) =>
        existing.entryId === doc.entryId || (existing.jobId === doc.jobId && existing.type === doc.type),
    );
    const provider = new DevPaymentProvider(ENV);
    const spy = jest.spyOn(provider, 'createOrder');
    const service = new DeliveryPaymentService(intents as any, ledger as any, provider);

    const input = {
      companyId: 'comp_a',
      quoteId: 'dq_1',
      jobId: 'job_1',
      jobNumber: 'DEL-20261219-ABCDEF',
      amount: 139.24,
      idempotencyKey: 'delivery-booking:comp_a:dq_1',
    };
    const intent = await service.createBookingPaymentIntent(input);
    expect(intent.intentId).toBe(DeliveryPaymentService.intentIdFor('comp_a', 'dq_1'));
    expect(intent.intentId).toMatch(/^pi_[a-f0-9]{24}$/);
    expect(intent.ledgerEntryId).toBe(DeliveryPaymentService.ledgerEntryIdFor('job_1'));
    expect(intent).toEqual(
      expect.objectContaining({
        companyId: 'comp_a',
        quoteId: 'dq_1',
        jobId: 'job_1',
        jobNumber: 'DEL-20261219-ABCDEF',
        provider: 'dev-payment',
        providerOrderId: expect.stringMatching(/^dev_order_[a-f0-9]{16}$/),
        amountPaise: 13924,
        amount: 139.24,
        currency: 'INR',
        mode: 'prepaid',
        status: 'pending',
        devMode: true,
        live: false,
      }),
    );
    expect(intent.disclosure).toContain('Dev payment adapter (no-op)');
    expect(intent.disclosure).toContain('no real money was charged');
    expect(intent.status).not.toBe('paid');
    expect(spy).toHaveBeenCalledWith({
      amountPaise: 13924,
      currency: 'INR',
      receipt: 'DEL-20261219-ABCDEF',
      notes: { companyId: 'comp_a', quoteId: 'dq_1', jobId: 'job_1' },
      idempotencyKey: 'delivery-booking:comp_a:dq_1',
    });
    expect(intents.docs).toHaveLength(1);

    // Idempotent by quote: second call reuses the stored intent, no provider call.
    const again = await service.createBookingPaymentIntent(input);
    expect(again.intentId).toBe(intent.intentId);
    expect(again.providerOrderId).toBe(intent.providerOrderId);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(intents.docs).toHaveLength(1);

    // Ledger stub is append-only pending, carries disclosure, and joins the session.
    const session = { id: 'session-1' };
    const entry = await service.createLedgerStub(intent as any, { session: session as any, now: NOW });
    expect(entry).toEqual(
      expect.objectContaining({
        entryId: intent.ledgerEntryId,
        companyId: 'comp_a',
        jobId: 'job_1',
        jobNumber: 'DEL-20261219-ABCDEF',
        quoteId: 'dq_1',
        intentId: intent.intentId,
        type: 'booking_payment',
        direction: 'debit',
        amount: 139.24,
        currency: 'INR',
        status: 'stub_pending',
        devMode: true,
        live: false,
        disclosure: intent.disclosure,
        occurredAt: NOW,
      }),
    );
    expect(entry.memo).toContain('no funds captured');
    expect(ledger.createCalls[0].options).toEqual({ session });
    expect(ledger.docs).toHaveLength(1);

    // Duplicate stub for same job/type returns existing immutable entry.
    const duplicate = await service.createLedgerStub(intent as any, { now: NOW });
    expect(duplicate.entryId).toBe(entry.entryId);
    expect(ledger.docs).toHaveLength(1);
  });

  it('rejects invalid amounts and fails closed when production payment provider is unavailable', async () => {
    const intents = new FakeCollection();
    const ledger = new FakeCollection();
    const unavailable = new UnavailablePaymentProvider('LIVE_ADAPTER_NOT_IMPLEMENTED');
    const service = new DeliveryPaymentService(intents as any, ledger as any, unavailable);
    const base = {
      companyId: 'comp_a',
      quoteId: 'dq_1',
      jobId: 'job_1',
      jobNumber: 'DEL-20261219-000001',
      amount: 139.24,
    };
    await expect(service.createBookingPaymentIntent({ ...base, amount: 0 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createBookingPaymentIntent({ ...base, amount: -1 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createBookingPaymentIntent({ ...base, amount: Number.NaN })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.createBookingPaymentIntent({ ...base, currency: 'USD' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.createBookingPaymentIntent({ ...base, jobId: '' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.createBookingPaymentIntent(base)).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({ code: 'PROVIDER_NOT_CONFIGURED', provider: 'payment' }),
    });
    expect(intents.docs).toHaveLength(0);

    // Webhook verification delegates to the provider (unavailable provider rejects).
    await expect(service.verifyWebhook({ rawBody: '{}', signature: 'x', timestamp: '1' })).resolves.toMatchObject({
      valid: false,
    });
  });

  it('labels live-provider intents honestly without marking them paid before a verified webhook', async () => {
    const intents = new FakeCollection();
    const ledger = new FakeCollection();
    const liveProvider: PaymentProvider = {
      name: 'fake-live',
      live: true,
      devMode: false,
      async createOrder(input) {
        return {
          orderId: `live_order_${input.amountPaise}`,
          amountPaise: input.amountPaise,
          currency: input.currency,
          provider: 'fake-live',
          devMode: false,
        };
      },
      async verifyWebhook() {
        return { valid: true, eventId: 'evt_1', type: 'payment.captured' };
      },
      async createRefund(input) {
        return {
          refundId: `live_rfnd_${input.amountPaise}`,
          paymentReference: input.paymentReference,
          amountPaise: input.amountPaise,
          currency: 'INR',
          provider: 'fake-live',
          status: 'processed',
          live: true,
          devMode: false,
          disclosure: 'Live refund requested.',
        };
      },
    };
    const service = new DeliveryPaymentService(intents as any, ledger as any, liveProvider);
    const intent = await service.createBookingPaymentIntent({
      companyId: 'comp_a',
      quoteId: 'dq_live',
      jobId: 'job_live',
      jobNumber: 'DEL-20261219-LIVE01',
      amount: 245.44,
    });
    expect(intent).toMatchObject({
      provider: 'fake-live',
      providerOrderId: 'live_order_24544',
      amountPaise: 24544,
      status: 'pending',
      devMode: false,
      live: true,
    });
    expect(intent.disclosure).toContain('verified payment webhook');
    const entry = await service.createLedgerStub(intent as any, { now: NOW });
    expect(entry.status).toBe('stub_pending');
    expect(entry.memo).toContain('awaiting verified payment webhook');
    await expect(service.verifyWebhook({ rawBody: '{}', signature: 's', timestamp: '1' })).resolves.toEqual({
      valid: true,
      eventId: 'evt_1',
      type: 'payment.captured',
    });
  });
});

// ---------------------------------------------------------------------------
// Booking service (Chunk 2.7)
// ---------------------------------------------------------------------------

describe('DeliveryBookingService book + lookup (Chunk 2.7)', () => {
  it('books from a valid quote: consumes quote, creates job/stops/parcel/events/outbox, payment intent + ledger stub, tracking token', async () => {
    const h = makeBookingHarness();
    const createOrderSpy = jest.spyOn(h.provider, 'createOrder');
    const quote = await createValidQuote(h);
    expect(quote.total).toBe(139.24);

    const response = await h.bookings.book(bookDto(quote.quoteToken), {
      idempotencyKey: 'idem-book-0001',
      now: NOW,
      env: ENV,
    });

    expect(response).toEqual(
      expect.objectContaining({
        status: 'booked',
        quoteId: quote.quoteId,
        total: 139.24,
        paymentStatus: 'pending',
        pickupOtpRequired: true,
        dropOtpRequired: true,
        createdAt: NOW.toISOString(),
      }),
    );
    expect(response.jobId).toMatch(/^job_/);
    expect(response.jobNumber).toMatch(/^DEL-20261219-[A-F0-9]{6}$/);
    expect(response.trackingToken).toContain('.');
    expect(response.trackingUrl).toBe(
      `https://track.example.test/delivery/track/${encodeURIComponent(response.trackingToken)}`,
    );
    const rawResponse = response as any;
    expect(rawResponse.paymentDisclosure).toContain('Dev payment adapter (no-op)');
    expect(rawResponse.paymentDisclosure).toContain('no real money was charged');
    expect(rawResponse.payment).toEqual(
      expect.objectContaining({
        intentId: DeliveryPaymentService.intentIdFor('comp_a', quote.quoteId),
        provider: 'dev-payment',
        amount: 139.24,
        amountPaise: 13924,
        currency: 'INR',
        mode: 'prepaid',
        status: 'pending',
        devMode: true,
        live: false,
      }),
    );

    // Quote consumed one-use and bound to the job.
    expect(h.quotesModel.docs).toHaveLength(1);
    expect(h.quotesModel.docs[0].usedAt).toEqual(NOW);
    expect(h.quotesModel.docs[0].bookingId).toBe(response.jobId);

    // Job/stop/parcel snapshots.
    expect(h.jobsModel.docs).toHaveLength(1);
    const job = h.jobsModel.docs[0];
    expect(job).toEqual(
      expect.objectContaining({
        jobId: response.jobId,
        jobNumber: response.jobNumber,
        companyId: 'comp_a',
        quoteId: quote.quoteId,
        status: 'booked',
        vehicleClass: '2W',
        customerContact: { name: 'Asha Rao', phone: '9876543210', email: 'asha@example.com' },
      }),
    );
    expect(job.pricingSnapshot).toEqual(
      expect.objectContaining({
        quoteId: quote.quoteId,
        subtotal: 118,
        taxPct: 18,
        tax: 21.24,
        total: 139.24,
        payoutPreview: 103.84,
        insurance: expect.objectContaining({ active: false }),
      }),
    );
    expect(job.payment).toEqual(
      expect.objectContaining({
        mode: 'prepaid',
        status: 'pending',
        intentId: rawResponse.payment.intentId,
        provider: 'dev-payment',
        providerOrderId: rawResponse.payment.providerOrderId,
        amount: 139.24,
        amountPaise: 13924,
        devMode: true,
        live: false,
        disclosure: rawResponse.paymentDisclosure,
      }),
    );
    expect(job.tracking).toEqual({
      issuedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 7 * 24 * 3600 * 1000),
      tokenHash: hashDeliveryTrackingToken(response.trackingToken),
      revokedAt: null,
    });
    expect(JSON.stringify(job)).not.toContain(response.trackingToken);
    expect(JSON.stringify(h.intentsModel.docs[0])).not.toContain(quote.quoteToken);

    expect(h.stopsModel.docs).toHaveLength(2);
    expect(h.stopsModel.docs.map((stop) => [stop.sequence, stop.type])).toEqual([
      [1, 'pickup'],
      [2, 'drop'],
    ]);
    expect(h.stopsModel.docs[0].contact).toEqual({
      name: 'Asha Rao',
      phone: '9876543210',
      email: 'asha@example.com',
    });
    expect(h.stopsModel.docs[0].geo).toEqual(expect.objectContaining({ lat: expect.any(Number), lng: expect.any(Number) }));
    expect(h.parcelsModel.docs).toHaveLength(1);
    expect(h.parcelsModel.docs[0]).toEqual(
      expect.objectContaining({
        jobId: response.jobId,
        companyId: 'comp_a',
        weightKg: 2,
        prohibitedAttestation: true,
      }),
    );
    expect(h.eventsModel.docs).toHaveLength(1);
    expect(h.eventsModel.docs[0]).toEqual(
      expect.objectContaining({
        type: 'job.created',
        jobId: response.jobId,
        sequence: 1,
        actor: expect.objectContaining({ type: 'customer' }),
      }),
    );
    expect(h.outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(h.outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'job.created',
        companyId: 'comp_a',
        payload: expect.objectContaining({ jobId: response.jobId, status: 'booked' }),
      }),
      { session: undefined, strict: true },
    );

    // Payment provider called once with paise amount + deterministic idempotency key.
    expect(createOrderSpy).toHaveBeenCalledTimes(1);
    expect(createOrderSpy).toHaveBeenCalledWith({
      amountPaise: 13924,
      currency: 'INR',
      receipt: response.jobNumber,
      notes: { companyId: 'comp_a', quoteId: quote.quoteId, jobId: response.jobId },
      idempotencyKey: `delivery-booking:comp_a:${quote.quoteId}`,
    });
    expect(h.intentsModel.docs).toHaveLength(1);
    expect(h.intentsModel.docs[0]).toEqual(
      expect.objectContaining({
        intentId: rawResponse.payment.intentId,
        companyId: 'comp_a',
        quoteId: quote.quoteId,
        jobId: response.jobId,
        jobNumber: response.jobNumber,
        status: 'pending',
        devMode: true,
        live: false,
        disclosure: rawResponse.paymentDisclosure,
      }),
    );

    // Ledger stub written once, pending, dev-labelled.
    expect(h.ledgerModel.docs).toHaveLength(1);
    expect(h.ledgerModel.docs[0]).toEqual(
      expect.objectContaining({
        entryId: rawResponse.payment.intentId ? DeliveryPaymentService.ledgerEntryIdFor(response.jobId) : '',
        companyId: 'comp_a',
        jobId: response.jobId,
        quoteId: quote.quoteId,
        intentId: rawResponse.payment.intentId,
        type: 'booking_payment',
        direction: 'debit',
        amount: 139.24,
        currency: 'INR',
        status: 'stub_pending',
        devMode: true,
        live: false,
        disclosure: rawResponse.paymentDisclosure,
      }),
    );
    expect(h.ledgerModel.docs[0].memo).toContain('no funds captured');

    // Tracking token verifies for the job and lock was released.
    expect(verifyDeliveryTrackingToken(response.trackingToken, { now: NOW, env: ENV })).toEqual(
      expect.objectContaining({ jobId: response.jobId, companyId: 'comp_a' }),
    );
    const lockKey = `booking:quote:comp_a:${quote.quoteId}`;
    expect(h.lockModel.docs.get(lockKey)?.token).toBeUndefined();
    expect(h.lockModel.docs.get(lockKey)?.leaseExpiresAt.getTime()).toBe(0);

    // The same quote cannot be booked again (different idempotency key -> 409).
    await expect(
      h.bookings.book(bookDto(quote.quoteToken), { idempotencyKey: 'idem-book-0002', now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.jobsModel.docs).toHaveLength(1);
    expect(h.intentsModel.docs).toHaveLength(1);
    expect(h.ledgerModel.docs).toHaveLength(1);
    expect(h.quotesModel.docs[0].bookingId).toBe(response.jobId);
  });

  it('rejects invalid booking requests before touching the quote or creating jobs', async () => {
    const h = makeBookingHarness();
    const quote = await createValidQuote(h);
    const options = { idempotencyKey: 'idem-book-0011', now: NOW, env: ENV };
    const invalid: Array<[any, RegExp]> = [
      [bookDto(quote.quoteToken, { termsAccepted: false }), /termsAccepted/],
      [bookDto(quote.quoteToken, { paymentMode: 'cod' }), /prepaid/],
      [bookDto(quote.quoteToken, { contact: { name: 'A', phone: '9876543210' } }), /contact\.name/],
      [bookDto(quote.quoteToken, { contact: { name: 'Asha Rao', phone: '12345' } }), /contact\.phone/],
      [bookDto(quote.quoteToken, { notes: 'x'.repeat(121) }), /notes/],
      [bookDto(quote.quoteToken, { quoteToken: 'short' }), /quoteToken/],
      [bookDto(quote.quoteToken, { contact: undefined }), /contact/],
    ];
    for (const [dto, pattern] of invalid) {
      await expect(h.bookings.book(dto, options)).rejects.toThrow(pattern);
    }
    await expect(h.bookings.book(bookDto(quote.quoteToken), { ...options, idempotencyKey: undefined })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(h.bookings.book(bookDto(quote.quoteToken), { ...options, idempotencyKey: 'short' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      h.bookings.book(bookDto(quote.quoteToken), { ...options, companyId: 'comp_other' }),
    ).rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'QUOTE_COMPANY_MISMATCH' }) });

    expect(h.jobsModel.docs).toHaveLength(0);
    expect(h.stopsModel.docs).toHaveLength(0);
    expect(h.intentsModel.docs).toHaveLength(0);
    expect(h.ledgerModel.docs).toHaveLength(0);
    expect(h.quotesModel.docs[0].usedAt).toBeUndefined();
  });

  it('rejects tampered, wrong-secret, expired and pre-used quote tokens with zero side effects', async () => {
    const h = makeBookingHarness();
    const quote = await createValidQuote(h);
    const options = { idempotencyKey: 'idem-book-0021', now: NOW, env: ENV };

    const [body, sig] = quote.quoteToken.split('.');
    const tampered = `${body.slice(0, -1)}${body.endsWith('A') ? 'B' : 'A'}.${sig}`;
    await expect(h.bookings.book(bookDto(tampered), options)).rejects.toThrow(/Invalid quote token/);
    await expect(h.bookings.book(bookDto(`${body}.${sig.slice(0, -1)}x`), options)).rejects.toThrow(
      /Invalid quote token/,
    );
    await expect(
      h.bookings.book(bookDto(quote.quoteToken), { ...options, env: { ...ENV, DELIVERY_QUOTE_SECRET: 'other-secret' } }),
    ).rejects.toThrow(/Invalid quote token/);
    await expect(
      h.bookings.book(bookDto(quote.quoteToken), {
        ...options,
        now: new Date(NOW.getTime() + 300_001),
      }),
    ).rejects.toThrow(/expired/i);
    expect(h.jobsModel.docs).toHaveLength(0);
    expect(h.quotesModel.docs[0].usedAt).toBeUndefined();

    // Token already consumed by another flow -> 409 on booking.
    await h.quoteService.consumeQuoteToken(quote.quoteToken, { now: NOW, env: ENV });
    await expect(h.bookings.book(bookDto(quote.quoteToken), options)).rejects.toBeInstanceOf(ConflictException);
    expect(h.jobsModel.docs).toHaveLength(0);
    expect(h.intentsModel.docs).toHaveLength(0);
  });

  it('fails closed when the payment provider is unavailable (503, quote stays unused, no job/ledger/intent)', async () => {
    const unavailable = new UnavailablePaymentProvider('MISSING_PROVIDER_CREDENTIALS', ['RAZORPAY_KEY_ID']);
    const h = makeBookingHarness(unavailable);
    const quote = await createValidQuote(h);
    await expect(
      h.bookings.book(bookDto(quote.quoteToken), { idempotencyKey: 'idem-book-0031', now: NOW, env: ENV }),
    ).rejects.toMatchObject({
      status: 503,
      response: expect.objectContaining({ code: 'PROVIDER_NOT_CONFIGURED', provider: 'payment' }),
    });
    expect(h.jobsModel.docs).toHaveLength(0);
    expect(h.stopsModel.docs).toHaveLength(0);
    expect(h.parcelsModel.docs).toHaveLength(0);
    expect(h.eventsModel.docs).toHaveLength(0);
    expect(h.intentsModel.docs).toHaveLength(0);
    expect(h.ledgerModel.docs).toHaveLength(0);
    expect(h.quotesModel.docs[0].usedAt).toBeUndefined();
    expect(h.outbox.enqueue).not.toHaveBeenCalled();
    const lockKey = `booking:quote:comp_a:${quote.quoteId}`;
    expect(h.lockModel.docs.get(lockKey)?.token).toBeUndefined();

    // Quote is still usable once a payment provider exists (e.g. after config fix).
    await expect(h.quoteService.verifyQuoteToken(quote.quoteToken, { now: NOW, env: ENV })).resolves.toBeTruthy();
  });

  it('looks up a guest booking by reference + phone and reissues expired/revoked tracking tokens', async () => {
    const h = makeBookingHarness();
    const quote = await createValidQuote(h);
    const booked = await h.bookings.book(bookDto(quote.quoteToken), {
      idempotencyKey: 'idem-book-0041',
      now: NOW,
      env: ENV,
    });

    const byNumber = await h.bookings.lookup({ reference: booked.jobNumber, phone: '9876543210' }, { now: NOW, env: ENV });
    expect(byNumber).toEqual(booked);
    const byId = await h.bookings.lookup({ reference: booked.jobId, phone: '9876543210' }, { now: NOW, env: ENV });
    expect(byId.trackingToken).toBe(booked.trackingToken);
    expect(byId.jobId).toBe(booked.jobId);

    await expect(
      h.bookings.lookup({ reference: booked.jobNumber, phone: '9000000000' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.bookings.lookup({ reference: 'DEL-20261219-NOPE00', phone: '9876543210' }, { now: NOW, env: ENV }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(h.bookings.lookup({ reference: 'ab', phone: '9876543210' }, { now: NOW, env: ENV })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(h.bookings.lookup({ reference: booked.jobNumber, phone: '123' }, { now: NOW, env: ENV })).rejects.toBeInstanceOf(
      BadRequestException,
    );

    // After tracking expiry, lookup issues a fresh token and persists only its hash.
    const later = new Date(NOW.getTime() + 8 * 24 * 3600 * 1000);
    const afterExpiry = await h.bookings.lookup(
      { reference: booked.jobNumber, phone: '9876543210' },
      { now: later, env: ENV },
    );
    expect(afterExpiry.trackingToken).not.toBe(booked.trackingToken);
    expect(verifyDeliveryTrackingToken(afterExpiry.trackingToken, { now: later, env: ENV })).toEqual(
      expect.objectContaining({ jobId: booked.jobId, exp: later.getTime() + 7 * 24 * 3600 * 1000 }),
    );
    expect(h.jobsModel.docs[0].tracking.tokenHash).toBe(hashDeliveryTrackingToken(afterExpiry.trackingToken));
    expect(JSON.stringify(h.jobsModel.docs[0])).not.toContain(afterExpiry.trackingToken);

    // Revoked tracking token is rotated on lookup too.
    h.jobsModel.docs[0].tracking.revokedAt = NOW;
    const afterRevoke = await h.bookings.lookup(
      { reference: booked.jobNumber, phone: '9876543210' },
      { now: later, env: ENV },
    );
    expect(afterRevoke.trackingToken).not.toBe(afterExpiry.trackingToken);
    expect(h.jobsModel.docs[0].tracking.revokedAt).toBeNull();
    expect(h.jobsModel.docs[0].tracking.tokenHash).toBe(hashDeliveryTrackingToken(afterRevoke.trackingToken));
  });
});

// ---------------------------------------------------------------------------
// Idempotency + controller wiring (Chunk 2.7)
// ---------------------------------------------------------------------------

function makeRes(statusCode = 201) {
  return {
    statusCode,
    headers: {} as Record<string, string>,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    setHeader(key: string, value: string) {
      this.headers[key.toLowerCase()] = String(value);
      return this;
    },
  };
}

describe('delivery booking idempotency + public controller contract (Chunk 2.7)', () => {
  it('replays duplicate POST /book requests without creating a second job/payment/ledger', async () => {
    const h = makeBookingHarness();
    const quote = await createValidQuote(h);
    const dto = bookDto(quote.quoteToken);
    const idemModel = new FakeIdemModel((doc, existing) => existing.keyHash === doc.keyHash);
    const idemService = new DeliveryIdempotencyService(idemModel as any);
    const interceptor = new DeliveryIdempotencyInterceptor(idemService);

    let handlerCalls = 0;
    const handler = async () => {
      handlerCalls += 1;
      return h.bookings.book(dto, { idempotencyKey: 'idem-book-9001', now: NOW, env: ENV });
    };
    const req = {
      method: 'POST',
      originalUrl: '/api/v1/public/marketplace/delivery/book',
      headers: { 'idempotency-key': 'idem-book-9001' },
      body: dto,
      query: {},
    };
    const call = (res: any) =>
      lastValueFrom(
        interceptor.intercept(
          {
            switchToHttp: () => ({
              getRequest: () => req,
              getResponse: () => res,
            }),
          } as any,
          { handle: () => defer(() => from(handler())) } as any,
        ),
      );

    const res1 = makeRes(201);
    const first: any = await call(res1);
    expect(handlerCalls).toBe(1);
    expect(res1.statusCode).toBe(201);
    expect(res1.headers['idempotency-replayed']).toBe('false');
    expect(first.jobId).toMatch(/^job_/);

    const res2 = makeRes(201);
    const second: any = await call(res2);
    expect(handlerCalls).toBe(1);
    expect(second).toEqual(first);
    expect(res2.statusCode).toBe(201);
    expect(res2.headers['idempotency-replayed']).toBe('true');
    expect(h.jobsModel.docs).toHaveLength(1);
    expect(h.intentsModel.docs).toHaveLength(1);
    expect(h.ledgerModel.docs).toHaveLength(1);
    expect(h.quotesModel.docs).toHaveLength(1);
    expect(h.quotesModel.docs[0].usedAt).toEqual(NOW);
    expect(idemModel.docs).toHaveLength(1);
    expect(JSON.stringify(idemModel.docs[0])).not.toContain('idem-book-9001');
  });

  it('implements the manifest booking + lookup routes with required guards and delegates to the service', async () => {
    const service: any = {
      book: jest.fn(async () => ({ jobId: 'job_1' })),
      lookup: jest.fn(async () => ({ jobId: 'job_1' })),
    };
    const controller = new DeliveryBookingController(service);
    const dto: any = bookDto('x'.repeat(40));
    await expect(controller.book(dto, 'idem-key-0001', 'comp_a')).resolves.toEqual({ jobId: 'job_1' });
    expect(service.book).toHaveBeenCalledWith(dto, { idempotencyKey: 'idem-key-0001', companyId: 'comp_a' });
    await controller.book(dto, undefined, undefined);
    expect(service.book).toHaveBeenLastCalledWith(dto, {});
    const lookupDto: any = { reference: 'DEL-20261219-ABC123', phone: '9876543210' };
    await expect(controller.lookup(lookupDto)).resolves.toEqual({ jobId: 'job_1' });
    expect(service.lookup).toHaveBeenCalledWith(lookupDto);

    const bookFn = DeliveryBookingController.prototype.book as any;
    const lookupFn = DeliveryBookingController.prototype.lookup as any;
    expect(Reflect.getMetadata(PATH_METADATA, bookFn)).toBe('book');
    expect(Reflect.getMetadata(METHOD_METADATA, bookFn)).toBe(1); // POST
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, bookFn)).toBe(201);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, bookFn) ?? []).toEqual(
      expect.arrayContaining([DeliveryContractHeadersInterceptor, DeliveryIdempotencyInterceptor]),
    );
    expect(Reflect.getMetadata(PATH_METADATA, lookupFn)).toBe('bookings/lookup');
    expect(Reflect.getMetadata(METHOD_METADATA, lookupFn)).toBe(1); // POST
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, lookupFn)).toBe(200);
    const lookupInterceptors = Reflect.getMetadata(INTERCEPTORS_METADATA, lookupFn) ?? [];
    expect(lookupInterceptors).toContain(DeliveryContractHeadersInterceptor);
    expect(lookupInterceptors).not.toContain(DeliveryIdempotencyInterceptor);

    const manifestRoutes = DELIVERY_ROUTES.filter(
      (route) =>
        route.path === '/api/v1/public/marketplace/delivery/book' ||
        route.path === '/api/v1/public/marketplace/delivery/bookings/lookup',
    );
    expect(manifestRoutes).toHaveLength(2);
    const bookRoute = manifestRoutes.find((route) => route.operationId === 'deliveryPublicBook')!;
    expect(bookRoute).toMatchObject({ method: 'POST', successStatus: 201, idempotency: 'required', auth: 'public' });
    const lookupRoute = manifestRoutes.find((route) => route.operationId === 'deliveryPublicLookup')!;
    expect(lookupRoute).toMatchObject({ method: 'POST', successStatus: 200, idempotency: 'none', auth: 'public' });
  });

  it('keeps payment intent/ledger schemas + indexes in sync with manifest and adds tracking/contact job fields', () => {
    const specs = buildDeliveryCollectionSpecs({});
    const checks: Array<[any, string]> = [
      [DeliveryPaymentIntentSchema, 'deliverypaymentintents'],
      [DeliveryLedgerEntrySchema, 'deliveryledgerentries'],
    ];
    for (const [schema, collection] of checks) {
      const expected = specs.find((spec) => spec.name === collection)!;
      expect(expected).toBeTruthy();
      expect(schema.get('collection')).toBe(collection);
      const actual = new Map<string, any>();
      for (const [key, opts] of schema.indexes()) {
        if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique) });
      }
      for (const index of expected.indexes) {
        expect(actual.get(index.name)).toEqual({ key: index.key, unique: Boolean(index.unique) });
      }
    }
    expect(DeliveryJobSchema.path('customerContact')).toBeTruthy();
    expect(DeliveryJobSchema.path('tracking')).toBeTruthy();
    expect(buildDeliveryCollectionSpecs({}).find((spec) => spec.name === 'deliverypaymentintents')?.indexes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'ux_deliverypaymentintents_company_quote', unique: true }),
        expect.objectContaining({ name: 'ux_deliverypaymentintents_intent_id', unique: true }),
      ]),
    );
    const ledger = buildDeliveryCollectionSpecs({}).find((spec) => spec.name === 'deliveryledgerentries')!;
    expect(ledger.indexes.find((index) => index.name === 'ux_deliveryledgerentries_job_type')).toMatchObject({
      unique: true,
      key: { jobId: 1, type: 1 },
    });
  });
});

describe('delivery booking fraud gate integration (Chunk 7.4)', () => {
  it('gates blacklist/velocity before quote consumption/payment/job creation and leaves normal flow unblocked', async () => {
    const blockedFraud = {
      assertBookingAllowed: jest.fn(async () => {
        throw new ForbiddenException({ code: 'FRAUD_BLACKLISTED', message: 'blocked' });
      }),
    };
    const blocked = makeBookingHarness(undefined, blockedFraud);
    const blockedQuote = await createValidQuote(blocked);
    await expect(
      blocked.bookings.book(bookDto(blockedQuote.quoteToken), {
        idempotencyKey: 'idem-fraud-block-0001',
        now: NOW,
        env: ENV,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(blockedFraud.assertBookingAllowed).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        phone: '9876543210',
        email: 'asha@example.com',
        now: NOW,
        env: ENV,
      }),
    );
    expect(blocked.jobsModel.docs).toHaveLength(0);
    expect(blocked.stopsModel.docs).toHaveLength(0);
    expect(blocked.intentsModel.docs).toHaveLength(0);
    expect(blocked.ledgerModel.docs).toHaveLength(0);
    expect(blocked.quotesModel.docs[0].usedAt).toBeUndefined();

    const okFraud = { assertBookingAllowed: jest.fn(async () => ({ allowed: true, blocked: false })) };
    const ok = makeBookingHarness(undefined, okFraud);
    const quote = await createValidQuote(ok);
    const booked = await ok.bookings.book(bookDto(quote.quoteToken), {
      idempotencyKey: 'idem-fraud-ok-0001',
      now: NOW,
      env: ENV,
    });
    expect(booked.status).toBe('booked');
    expect(okFraud.assertBookingAllowed).toHaveBeenCalledTimes(1);
    expect(ok.jobsModel.docs).toHaveLength(1);
  });
});
