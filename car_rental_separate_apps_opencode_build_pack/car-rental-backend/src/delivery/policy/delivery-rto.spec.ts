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
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { DELIVERY_ROUTES } from '../contracts/delivery-route-manifest';
import { DeliveryIdempotencyInterceptor } from '../idempotency/delivery-idempotency.interceptor';
import {
  DeliveryPolicyAdminController,
  RiderPolicyController,
} from './delivery-policy.controller';
import { DeliveryEdgeCasePolicyService } from './delivery-policy.service';
import {
  calculateJobRefundQuote,
  calculateRtoFareBreakdown,
  calculateWaitingFee,
  resolveRtoOtpTtlSec,
  resolveWaitingFeeCapMinutes,
  resolveWaitingFreeMinutes,
} from './delivery-edge-case-policy';
import { RtoCaseSchema } from './schemas/rto-case.schema';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';

const T0 = new Date('2026-12-19T10:00:00.000Z');
const T10 = new Date(T0.getTime() + 10 * 60_000);
const RIDER = { companyId: 'comp_a', riderId: 'rider_1' } as any;
const OTHER_RIDER = { companyId: 'comp_a', riderId: 'rider_2' } as any;
const ADMIN = { id: 'admin_1', role: 'TENANT_ADMIN', permissions: ['*'] };
const STAFF = {
  sub: 'admin_1',
  companyId: 'comp_a',
  role: 'TENANT_ADMIN',
  permissions: ['*'],
  isTenantAdmin: true,
  branchIds: [],
  allBranches: true,
} as any;
const ENV: NodeJS.ProcessEnv = {
  DELIVERY_UNREACHABLE_TIMER_MINUTES: '10',
  DELIVERY_RTO_RETURN_FARE_PCT: '50',
  DELIVERY_JOB_OTP_SECRET: 'test-rto-otp-secret',
  DELIVERY_DEV_JOB_OTP_CODE: '482193',
  DELIVERY_RTO_OTP_TTL_SEC: '600',
  DELIVERY_JOB_OTP_RESEND_COOLDOWN_SEC: '30',
  DELIVERY_JOB_OTP_MAX_ATTEMPTS: '3',
};

const PRICING: Record<string, any> = {
  quoteId: 'dq_1',
  vehicleClass: '2W',
  distanceKm: 6.5,
  durationMin: 18,
  approximate: true,
  distanceSource: 'haversine-dev',
  lineItems: [
    { code: 'base_fare', label: 'Base fare', amount: 30 },
    { code: 'distance', label: 'Road distance', amount: 78 },
    { code: 'weight_slab', label: 'Weight slab', amount: 10 },
    { code: 'gst', label: 'GST (18%)', amount: 21.24 },
  ],
  subtotal: 118,
  taxPct: 18,
  tax: 21.24,
  total: 139.24,
  payoutPreview: 103.84,
  pricingRuleSnapshot: { baseFare: 30, perKm: 12, minKm: 1, taxPct: 18, commissionPct: 12 },
  waitingFeePerMin: 2,
  cancellationSchedule: [
    { stage: 'before_assign', feeType: 'none' },
    { stage: 'after_assign_before_pickup', feeType: 'percent_base', feeValue: 20 },
    { stage: 'after_pickup', feeType: 'not_allowed' },
  ],
  insurance: { active: false, disclosure: 'Insurance not yet active (D8 open).' },
  capacityFitConfirmed: true,
};

function getPath(doc: any, key: string): any {
  if (doc && Object.prototype.hasOwnProperty.call(doc, key)) return doc[key];
  return key.split('.').reduce((acc, part) => (acc === undefined || acc === null ? undefined : acc[part]), doc);
}

function comparable(value: any): any {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime())) return parsed.getTime();
  }
  return value;
}

function matchValue(actual: any, expected: any): boolean {
  if (expected && typeof expected === 'object' && !Array.isArray(expected) && !(expected instanceof Date)) {
    for (const [op, value] of Object.entries(expected)) {
      if (op === '$lte') {
        if (!(comparable(actual) <= comparable(value))) return false;
      } else if (op === '$gte') {
        if (!(comparable(actual) >= comparable(value))) return false;
      } else if (op === '$in') {
        if (!(value as any[]).some((entry) => comparable(actual) === comparable(entry))) return false;
      } else if (op === '$exists') {
        if (Boolean(value) !== (actual !== undefined)) return false;
      } else if (op === '$ne') {
        if (comparable(actual) === comparable(value)) return false;
      } else if (op === '$regex') {
        if (!new RegExp(String(value)).test(String(actual ?? ''))) return false;
      } else {
        return false;
      }
    }
    return true;
  }
  if (expected === null) return actual === null || actual === undefined;
  if (expected === undefined) return actual === undefined;
  return comparable(actual) === comparable(expected);
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (key === '$or') {
      const clauses = Array.isArray(expected) ? expected : [];
      if (!clauses.some((clause) => matchesFilter(doc, clause))) return false;
      continue;
    }
    if (key === '$and') {
      const clauses = Array.isArray(expected) ? expected : [];
      if (!clauses.every((clause) => matchesFilter(doc, clause))) return false;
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
  for (const [key, value] of Object.entries(update.$push ?? {})) {
    const current = Array.isArray(doc[key]) ? doc[key] : [];
    if (Array.isArray(value)) doc[key] = [...current, ...value];
    else doc[key] = [...current, value];
  }
}

class FakeCollection {
  docs: any[] = [];
  createCalls: Array<{ input: any; options: any }> = [];
  updateCalls: Array<{ filter: any; update: any; options: any }> = [];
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
    return { lean: async () => (doc ? { ...doc } : null) };
  }

  find(filter: Record<string, any>) {
    const rows = this.docs.filter((row) => matchesFilter(row, filter));
    const state = { rows: [...rows], skipN: 0, limitN: undefined as number | undefined, sortBy: null as any };
    const chain: any = {
      sort(spec: any) {
        state.sortBy = spec;
        return chain;
      },
      skip(n: number) {
        state.skipN = n;
        return chain;
      },
      limit(n: number) {
        state.limitN = n;
        return chain;
      },
      lean: async () => {
        let out = [...state.rows];
        if (state.sortBy) {
          const [[field, dir]] = Object.entries(state.sortBy);
          out.sort((a, b) => {
            const av = comparable(getPath(a, field));
            const bv = comparable(getPath(b, field));
            return av < bv ? -Number(dir) : av > bv ? Number(dir) : 0;
          });
        }
        out = out.slice(state.skipN, state.limitN !== undefined ? state.skipN + state.limitN : undefined);
        return out.map((row) => ({ ...row }));
      },
    };
    return chain;
  }

  async updateOne(filter: Record<string, any>, update: any, options?: any) {
    this.updateCalls.push({ filter, update, options });
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(doc, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }

  async findOneAndUpdate(filter: Record<string, any>, update: any, options?: any) {
    this.updateCalls.push({ filter, update, options });
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return null;
    applyUpdate(doc, update);
    return { ...doc };
  }
}

function makeHarness() {
  const jobsModel = new FakeCollection(
    (doc, existing) => existing.companyId === doc.companyId && existing.jobNumber === doc.jobNumber,
  );
  const stopsModel = new FakeCollection();
  const parcelsModel = new FakeCollection();
  const eventsModel = new FakeCollection();
  const outbox = { enqueue: jest.fn(async () => undefined) };
  const audit = { write: jest.fn(async () => undefined) };
  const jobs = new DeliveryJobStateMachineService(
    jobsModel as any,
    stopsModel as any,
    parcelsModel as any,
    eventsModel as any,
    outbox as any,
    audit as any,
  );
  const rtoModel = new FakeCollection((doc, existing) => existing.rtoId === doc.rtoId);
  const otpSend = jest.fn(async (input: any) => ({
    delivered: true,
    provider: 'fake-otp',
    channel: input.channel,
    messageId: `msg_${input.purpose}`,
    devMode: true,
  }));
  const providers = { otp: { sendOtp: otpSend } };
  const service = new DeliveryEdgeCasePolicyService(
    jobs,
    rtoModel as any,
    audit as any,
    providers as any,
  );
  return { jobs, jobsModel, stopsModel, parcelsModel, eventsModel, outbox, audit, rtoModel, otpSend, providers, service };
}

async function seedJob(h: ReturnType<typeof makeHarness>, overrides: Record<string, any> = {}) {
  const status = overrides.status ?? 'searching_rider';
  const jobId = overrides.jobId ?? 'job_1';
  return h.jobs.createJob({
    jobId,
    jobNumber: overrides.jobNumber ?? `DEL-20261219-${jobId.toUpperCase()}`,
    companyId: overrides.companyId ?? 'comp_a',
    status,
    vehicleClass: '2W',
    pickup: { pincode: '560001', locality: 'MG Road', geo: { lat: 12.9716, lng: 77.5946 } },
    drop: {
      pincode: '560034',
      locality: 'Koramangala',
      geo: { lat: 12.9352, lng: 77.6245 },
      contactPhone: '9876501234',
    },
    parcel: { category: 'small_parcel', weightKg: 2, dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 } },
    pricingSnapshot: overrides.pricingSnapshot ?? PRICING,
    payment: { mode: 'prepaid', status: 'pending' },
    actor: { type: 'system' },
    now: T0,
    ...(overrides.assignment ? { assignment: overrides.assignment } : {}),
    ...(overrides.pickup ? { pickup: overrides.pickup } : {}),
    ...(overrides.drop ? { drop: overrides.drop } : {}),
  });
}

function policyAudits(audit: { write: jest.Mock }, action?: string) {
  const calls = audit.write.mock.calls.map((call: any[]) => call[0]);
  return action ? calls.filter((entry: any) => entry.action === action) : calls;
}

async function captureError(fn: () => Promise<any>): Promise<any> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('Expected function to reject');
}

describe('waiting fee / RTO fare / refund quote pure rules (Chunk 6.6)', () => {
  it('clamps waiting/RTO OTP env values and computes capped per-started-minute waiting fees', () => {
    expect(resolveRtoOtpTtlSec({})).toBe(3600);
    expect(resolveRtoOtpTtlSec({ DELIVERY_RTO_OTP_TTL_SEC: '300' })).toBe(300);
    expect(resolveRtoOtpTtlSec({ DELIVERY_RTO_OTP_TTL_SEC: '999999' })).toBe(86400);
    expect(resolveRtoOtpTtlSec({ DELIVERY_RTO_OTP_TTL_SEC: 'abc' })).toBe(3600);
    expect(resolveWaitingFreeMinutes({})).toBe(10);
    expect(resolveWaitingFreeMinutes({ DELIVERY_WAITING_FREE_MINUTES: '0' })).toBe(0);
    expect(resolveWaitingFreeMinutes({ DELIVERY_WAITING_FREE_MINUTES: '999' })).toBe(60);
    expect(resolveWaitingFeeCapMinutes({})).toBe(10);
    expect(resolveWaitingFeeCapMinutes({ DELIVERY_WAITING_FEE_CAP_MINUTES: '999' })).toBe(120);

    const free = calculateWaitingFee({ pricingSnapshot: PRICING, waitingMinutes: 10, stage: 'pickup', env: {} });
    expect(free).toMatchObject({
      waitingMinutes: 10,
      freeMinutes: 10,
      billableMinutes: 0,
      waitingFeePerMin: 2,
      waitingFee: 0,
      capReached: false,
      provisional: true,
    });
    const startedMinute = calculateWaitingFee({
      pricingSnapshot: PRICING,
      waitingMinutes: 10.2,
      stage: 'pickup',
      env: {},
    });
    expect(startedMinute).toMatchObject({ billableMinutes: 1, waitingFee: 2, capReached: false });
    const capped = calculateWaitingFee({
      pricingSnapshot: PRICING,
      waitingMinutes: 40,
      stage: 'drop',
      env: {},
    });
    expect(capped).toMatchObject({ billableMinutes: 10, waitingFee: 20, capReached: true });
  });

  it('computes provisional RTO fare breakdown and refund quotes for every stage/waiver/override', () => {
    const breakdown = calculateRtoFareBreakdown({ pricingSnapshot: PRICING, waitingFee: 4, env: {} });
    expect(breakdown).toMatchObject({
      baseFare: 30,
      returnLegKm: 6.5,
      perKm: 12,
      returnLegFare: 78,
      waitingFee: 4,
      calculatedTotal: 112,
      configuredReturnFare: 59,
      configuredReturnFarePct: 50,
      provisional: true,
    });

    expect(
      calculateJobRefundQuote({
        pricingSnapshot: PRICING,
        stage: 'before_assign',
        collectedAmount: 139.24,
      }),
    ).toMatchObject({ totalCharged: 0, refundableAmount: 139.24, excessDue: 0, provisional: true });

    expect(
      calculateJobRefundQuote({
        pricingSnapshot: PRICING,
        stage: 'after_assign_before_pickup',
        cancellationFee: 6,
        waitingFee: 4,
      }),
    ).toMatchObject({ baseCharge: 6, totalCharged: 10, refundableAmount: 129.24, excessDue: 0 });

    expect(
      calculateJobRefundQuote({
        pricingSnapshot: PRICING,
        stage: 'after_assign_before_pickup',
        cancellationFee: 6,
        waitingFee: 4,
        feeWaived: true,
      }),
    ).toMatchObject({ baseCharge: 0, totalCharged: 4, refundableAmount: 135.24, feeWaived: true });

    expect(
      calculateJobRefundQuote({
        pricingSnapshot: PRICING,
        stage: 'after_assign_before_pickup',
        cancellationFee: 6,
        waitingFee: 0,
        feeOverride: 2.5,
      }),
    ).toMatchObject({ baseCharge: 2.5, totalCharged: 2.5, refundableAmount: 136.74, feeOverride: 2.5 });

    expect(
      calculateJobRefundQuote({
        pricingSnapshot: PRICING,
        stage: 'after_pickup',
        rtoReturnFare: 59,
        waitingFee: 4,
      }),
    ).toMatchObject({ baseCharge: 59, totalCharged: 63, refundableAmount: 76.24, excessDue: 0 });

    expect(
      calculateJobRefundQuote({
        pricingSnapshot: PRICING,
        stage: 'after_pickup',
        rtoReturnFare: 59,
        waitingFee: 0,
        collectedAmount: 20,
      }),
    ).toMatchObject({ totalCharged: 59, refundableAmount: 0, excessDue: 39 });
  });
});

describe('waiting timer, masked attempts, RTO return OTP + proof/fare/refund (Chunk 6.6)', () => {
  it('starts a timer with masked attempts, appends attempts in order, and enforces ownership + caps', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'arrived_pickup', assignment: { riderId: 'rider_1' } });

    const started = await h.service.startUnreachableTimer({
      jobId: 'job_1',
      companyId: 'comp_a',
      actor: { type: 'rider', id: 'rider_1' },
      requireAssignment: true,
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer', phone: '9876501234' } as any],
      now: T0,
      env: ENV,
    });
    expect(started).toMatchObject({
      status: 'arrived_pickup',
      stage: 'pickup',
      rtoStatus: 'timer_running',
      timerMinutes: 10,
      deadlineAt: T10.toISOString(),
      startedAt: T0.toISOString(),
    });
    expect(started.attempts).toEqual([{ channel: 'call', at: T0.toISOString(), outcome: 'no_answer' }]);
    expect(JSON.stringify(started)).not.toContain('9876501234');
    expect(h.jobsModel.docs[0].edgeCase.unreachable.attempts).toEqual(started.attempts);

    const appended = await h.service.appendUnreachableAttempts({
      jobId: 'job_1',
      companyId: 'comp_a',
      actor: { type: 'rider', id: 'rider_1' },
      requireAssignment: true,
      attempts: [
        { channel: 'chat', outcome: 'delivered_read' },
        { channel: 'call', outcome: 'busy', phone: '9876501234' } as any,
      ],
      note: 'Called and chatted again',
      now: new Date(T0.getTime() + 60_000),
      env: ENV,
    });
    expect(appended).toMatchObject({
      status: 'arrived_pickup',
      event: 'unreachable_attempts_appended',
      action: 'attempts_appended',
      stage: 'pickup',
      rtoStatus: 'timer_running',
    });
    expect(appended.attempts).toHaveLength(3);
    expect(JSON.stringify(appended)).not.toContain('9876501234');
    expect(h.jobsModel.docs[0].edgeCase.unreachable.attempts).toHaveLength(3);
    expect(h.jobsModel.docs[0].edgeCase.unreachable.attempts[0]).toEqual(
      expect.objectContaining({ channel: 'call', outcome: 'no_answer' }),
    );
    expect(h.rtoModel.docs[0].attempts).toHaveLength(3);
    expect(h.rtoModel.docs[0].timeline.map((e: any) => e.action)).toEqual([
      'timer_started',
      'attempts_appended',
    ]);
    expect(policyAudits(h.audit, 'delivery.policy.unreachable_attempts_appended')).toHaveLength(1);

    // Wrong rider is denied with no audit side effects.
    const auditCount = h.audit.write.mock.calls.length;
    const wrongRider = await captureError(() =>
      h.service.appendUnreachableAttempts({
        jobId: 'job_1',
        companyId: 'comp_a',
        actor: { type: 'rider', id: 'rider_2' },
        requireAssignment: true,
        attempts: [{ channel: 'call' }],
        now: new Date(T0.getTime() + 90_000),
        env: ENV,
      }),
    );
    expect(wrongRider).toBeInstanceOf(ForbiddenException);
    expect(wrongRider.getResponse()).toMatchObject({ code: 'RIDER_NOT_ASSIGNED' });
    expect(h.audit.write.mock.calls.length).toBe(auditCount);

    // Max 10 total attempts across timer lifecycle.
    await h.service.appendUnreachableAttempts({
      jobId: 'job_1',
      companyId: 'comp_a',
      attempts: Array.from({ length: 7 }, () => ({ channel: 'call', outcome: 'no_answer' })),
      now: new Date(T0.getTime() + 95_000),
      env: ENV,
    });
    const overflow = await captureError(() =>
      h.service.appendUnreachableAttempts({
        jobId: 'job_1',
        companyId: 'comp_a',
        attempts: [{ channel: 'chat' }],
        now: new Date(T0.getTime() + 96_000),
        env: ENV,
      }),
    );
    expect(overflow).toBeInstanceOf(BadRequestException);
    expect(policyAudits(h.audit, 'delivery.policy.unreachable_attempts_appended')).toHaveLength(2);

    // No active timer conflict after expiry.
    await h.service.expireUnreachableTimer({
      jobId: 'job_1',
      companyId: 'comp_a',
      actor: { type: 'rider', id: 'rider_1' },
      requireAssignment: true,
      now: T10,
      env: ENV,
    });
    const noTimer = await captureError(() =>
      h.service.appendUnreachableAttempts({
        jobId: 'job_1',
        companyId: 'comp_a',
        attempts: [{ channel: 'call' }],
        now: new Date(T10.getTime() + 1000),
        env: ENV,
      }),
    );
    expect(noTimer).toBeInstanceOf(ConflictException);
    expect(noTimer.getResponse()).toMatchObject({ code: 'NO_ACTIVE_UNREACHABLE_TIMER' });
  });

  it('charges waiting fee on pickup no-show expiry and records refund quote', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'arrived_pickup', assignment: { riderId: 'rider_1' } });
    const env: NodeJS.ProcessEnv = {
      ...ENV,
      DELIVERY_UNREACHABLE_TIMER_MINUTES: '8',
      DELIVERY_WAITING_FREE_MINUTES: '5',
      DELIVERY_WAITING_FEE_CAP_MINUTES: '10',
    };
    const started = await h.service.startUnreachableTimer({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      requireAssignment: true,
      reason: 'wrong_address',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
      now: T0,
      env,
    });
    expect(started.waitingFeePreview).toMatchObject({ waitingMinutes: 8, freeMinutes: 5, billableMinutes: 3, waitingFee: 6 });

    const early = await captureError(() =>
      h.service.expireUnreachableTimer({ jobId: 'job_1', now: new Date(T0.getTime() + 7 * 60_000), env }),
    );
    expect(early).toBeInstanceOf(ConflictException);
    expect(early.getResponse()).toMatchObject({ code: 'UNREACHABLE_TIMER_NOT_EXPIRED' });

    const expired = await h.service.expireUnreachableTimer({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      requireAssignment: true,
      now: new Date(T0.getTime() + 8 * 60_000),
      env,
    });
    expect(expired).toMatchObject({
      status: 'failed',
      action: 'no_show',
      stage: 'pickup',
      noShowFee: 6,
      waitingFee: 6,
      customerCancellationFee: 12,
      returnFare: 0,
      refundQuote: expect.objectContaining({
        paidAmount: 139.24,
        baseCharge: 6,
        totalCharged: 12,
        refundableAmount: 127.24,
        excessDue: 0,
        provisional: true,
      }),
    });
    expect(h.rtoModel.docs[0]).toMatchObject({
      status: 'no_show',
      noShowFee: 6,
      waitingFee: 6,
      refundQuote: expect.objectContaining({ totalCharged: 12, refundableAmount: 127.24 }),
    });
    expect(h.rtoModel.docs[0].feeBreakdown.waitingFee).toMatchObject({
      freeMinutes: 5,
      billableMinutes: 3,
      waitingFee: 6,
      capReached: false,
      provisional: true,
    });
    expect(policyAudits(h.audit, 'delivery.policy.unreachable_expired')[0].after).toMatchObject({
      status: 'failed',
      outcome: 'no_show',
      noShowFee: 6,
      waitingFee: 6,
      totalCharged: 12,
      refundQuote: expect.objectContaining({ refundableAmount: 127.24 }),
    });
  });

  it('runs drop timer -> RTO with return OTP hash/delivery/resend/lockout and proof-gated completion with fare + refund quote', async () => {
    const h = makeHarness();
    await seedJob(h, {
      status: 'arrived_drop',
      assignment: { riderId: 'rider_1' },
      drop: { pincode: '560034', locality: 'Koramangala', contactPhone: '9876501234' },
    });
    const started = await h.service.startUnreachableTimer({
      jobId: 'job_1',
      companyId: 'comp_a',
      actor: { type: 'rider', id: 'rider_1' },
      requireAssignment: true,
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
      now: T0,
      env: ENV,
    });
    await h.service.appendUnreachableAttempts({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      requireAssignment: true,
      attempts: [{ channel: 'chat', outcome: 'no_response' }],
      now: new Date(T0.getTime() + 60_000),
      env: ENV,
    });
    const expired = await h.service.expireUnreachableTimer({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      requireAssignment: true,
      now: T10,
      env: ENV,
    });
    expect(expired).toMatchObject({
      status: 'rto_in_progress',
      action: 'rto_in_progress',
      stage: 'drop',
      rtoId: started.rtoId,
      rtoStatus: 'rto_in_progress',
      returnFare: 59,
      waitingFee: 0,
      returnOtpRequired: true,
      returnOtpExpiresAt: new Date(T10.getTime() + 600_000).toISOString(),
      refundQuote: expect.objectContaining({
        paidAmount: 139.24,
        baseCharge: 59,
        totalCharged: 59,
        refundableAmount: 80.24,
        excessDue: 0,
        provisional: true,
      }),
      feeBreakdown: expect.objectContaining({
        rtoFareBreakdown: expect.objectContaining({
          baseFare: 30,
          returnLegFare: 78,
          calculatedTotal: 108,
          configuredReturnFare: 59,
        }),
      }),
    });
    expect(h.otpSend).toHaveBeenCalledWith(
      expect.objectContaining({ phone: '9876501234', code: '482193', channel: 'sms', purpose: 'rto_return' }),
    );
    const rtoDoc = h.rtoModel.docs[0];
    expect(rtoDoc).toMatchObject({
      status: 'rto_in_progress',
      returnOtpRequired: true,
      returnOtpChannel: 'sms',
      returnOtpAttempts: 0,
      returnFare: 59,
      waitingFee: 0,
    });
    expect(rtoDoc.returnOtpHash).toMatch(/^[a-f0-9]{64}$/);
    expect(rtoDoc.returnOtpExpiresAt).toEqual(new Date(T10.getTime() + 600_000));
    const serializedState = JSON.stringify({
      docs: h.jobsModel.docs,
      rto: h.rtoModel.docs,
      audits: policyAudits(h.audit),
      expired,
    });
    expect(serializedState).not.toContain('482193');
    expect(rtoDoc).not.toHaveProperty('returnOtp');
    expect(policyAudits(h.audit, 'delivery.policy.unreachable_expired').at(-1)!.after).toMatchObject({
      outcome: 'rto_in_progress',
      returnOtpRequired: true,
      returnOtpExpiresAt: new Date(T10.getTime() + 600_000).toISOString(),
      refundQuote: expect.objectContaining({ refundableAmount: 80.24 }),
    });

    // Missing and wrong OTP rejected before any job state mutation; wrong attempts increment/lock.
    const atWork = new Date(T10.getTime() + 60_000);
    const missingOtp = await captureError(() =>
      h.service.completeRto({
        jobId: 'job_1',
        actor: { type: 'rider', id: 'rider_1' },
        requireAssignment: true,
        photoIds: ['ph_rto_1'],
        now: atWork,
        env: ENV,
      }),
    );
    expect(missingOtp).toBeInstanceOf(BadRequestException);
    expect(missingOtp.getResponse()).toMatchObject({ code: 'RTO_OTP_REQUIRED' });
    expect(policyAudits(h.audit, 'delivery.policy.rto_completed')).toHaveLength(0);

    for (let i = 1; i <= 2; i += 1) {
      const wrong = await captureError(() =>
        h.service.completeRto({
          jobId: 'job_1',
          actor: { type: 'rider', id: 'rider_1' },
          requireAssignment: true,
          photoIds: ['ph_rto_1'],
          returnOtp: '000000',
          now: atWork,
          env: ENV,
        }),
      );
      expect(wrong).toBeInstanceOf(UnauthorizedException);
      expect(wrong.getResponse()).toMatchObject({ code: 'RTO_OTP_INVALID' });
      expect(h.rtoModel.docs[0].returnOtpAttempts).toBe(i);
    }
    const locked = await captureError(() =>
      h.service.completeRto({
        jobId: 'job_1',
        actor: { type: 'rider', id: 'rider_1' },
        requireAssignment: true,
        photoIds: ['ph_rto_1'],
        returnOtp: '000000',
        now: atWork,
        env: ENV,
      }),
    );
    expect(locked).toBeInstanceOf(HttpException);
    expect(locked.getStatus()).toBe(429);
    expect(locked.getResponse()).toMatchObject({ code: 'RTO_OTP_ATTEMPTS_EXCEEDED' });
    expect(h.rtoModel.docs[0].returnOtpAttempts).toBe(3);
    expect(policyAudits(h.audit, 'delivery.policy.rto_otp_failed')).toHaveLength(3);

    // Even correct OTP is blocked while locked out.
    const lockedCorrect = await captureError(() =>
      h.service.completeRto({
        jobId: 'job_1',
        actor: { type: 'rider', id: 'rider_1' },
        requireAssignment: true,
        photoIds: ['ph_rto_1'],
        returnOtp: '482193',
        now: atWork,
        env: ENV,
      }),
    );
    expect(lockedCorrect.getStatus()).toBe(429);

    // Resend cooldown is enforced; then a fresh OTP resets attempts/TTL and rotates channel.
    const cooldown = await captureError(() =>
      h.service.resendRtoOtp({
        jobId: 'job_1',
        actor: { type: 'rider', id: 'rider_1' },
        requireAssignment: true,
        channel: 'whatsapp',
        now: new Date(T10.getTime() + 10_000),
        env: ENV,
      }),
    );
    expect(cooldown.getStatus()).toBe(429);
    expect(cooldown.getResponse()).toMatchObject({ code: 'RTO_OTP_RESEND_COOLDOWN', retryAfterSec: 20 });
    const resent = await h.service.resendRtoOtp({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      requireAssignment: true,
      channel: 'whatsapp',
      now: new Date(T10.getTime() + 31_000),
      env: ENV,
    });
    expect(resent).toMatchObject({
      status: 'rto_in_progress',
      event: 'rto_otp_resent',
      rtoId: started.rtoId,
      returnOtpRequired: true,
      returnOtpSent: true,
      returnOtpChannel: 'whatsapp',
      attemptsReset: true,
    });
    expect(resent.returnOtpExpiresAt).toBe(new Date(T10.getTime() + 31_000 + 600_000).toISOString());
    expect(h.otpSend).toHaveBeenLastCalledWith(
      expect.objectContaining({ channel: 'whatsapp', purpose: 'rto_return' }),
    );
    expect(h.rtoModel.docs[0].returnOtpAttempts).toBe(0);
    expect(h.rtoModel.docs[0].returnOtpChannel).toBe('whatsapp');
    expect(policyAudits(h.audit, 'delivery.policy.rto_otp_resent')).toHaveLength(1);
    expect(JSON.stringify(policyAudits(h.audit, 'delivery.policy.rto_otp_resent'))).not.toContain('482193');

    // Complete with proof + correct OTP after resend.
    const completedAt = new Date(T10.getTime() + 2 * 60_000);
    const completed = await h.service.completeRto({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      requireAssignment: true,
      photoIds: ['ph_rto_1', 'ph_rto_2'],
      signatureId: 'sig_rto_1',
      returnOtp: '482193',
      note: 'Handed back at origin with OTP',
      now: completedAt,
      env: ENV,
    });
    expect(completed).toMatchObject({
      status: 'rto_completed',
      event: 'rto_completed',
      action: 'rto_completed',
      rtoId: started.rtoId,
      rtoStatus: 'rto_completed',
      proofRefs: ['ph_rto_1', 'ph_rto_2', 'sig_rto_1'],
      returnFare: 59,
      waitingFee: 0,
      returnOtpRequired: true,
      returnOtpVerified: true,
      refundQuote: expect.objectContaining({
        paidAmount: 139.24,
        baseCharge: 59,
        totalCharged: 59,
        refundableAmount: 80.24,
        provisional: true,
      }),
      fee: expect.objectContaining({ chargedAmount: 59, returnFare: 59, returnOtpVerified: true }),
    });
    expect(h.jobsModel.docs[0]).toMatchObject({
      status: 'rto_completed',
      edgeCase: expect.objectContaining({
        rto: expect.objectContaining({
          status: 'rto_completed',
          returnOtpRequired: true,
          returnOtpVerified: true,
          returnFare: 59,
          refundQuote: expect.objectContaining({ refundableAmount: 80.24 }),
        }),
      }),
    });
    expect(h.rtoModel.docs[0]).toMatchObject({
      status: 'rto_completed',
      proofRefs: ['ph_rto_1', 'ph_rto_2', 'sig_rto_1'],
      returnOtpConsumedAt: completedAt,
      completedAt,
      refundQuote: expect.objectContaining({ totalCharged: 59 }),
    });
    expect(h.rtoModel.docs[0].timeline.at(-1)).toMatchObject({
      action: 'rto_completed',
      returnOtpVerified: true,
      proofCount: 2,
    });
    expect(policyAudits(h.audit, 'delivery.policy.rto_completed')).toHaveLength(1);
    expect(policyAudits(h.audit, 'delivery.policy.rto_completed')[0]).toMatchObject({
      actorId: 'rider_1',
      after: expect.objectContaining({
        status: 'rto_completed',
        rtoId: started.rtoId,
        returnFare: 59,
        waitingFee: 0,
        returnOtpVerified: true,
        refundQuote: expect.objectContaining({ refundableAmount: 80.24 }),
      }),
    });
    expect(JSON.stringify(policyAudits(h.audit, 'delivery.policy.rto_completed'))).not.toContain('482193');

    // Cannot complete twice; resend after consumption rejected.
    const again = await captureError(() =>
      h.service.completeRto({
        jobId: 'job_1',
        actor: { type: 'rider', id: 'rider_1' },
        photoIds: ['ph_rto_3'],
        returnOtp: '482193',
        now: new Date(completedAt.getTime() + 60_000),
        env: ENV,
      }),
    );
    expect(again).toBeInstanceOf(ConflictException);
    expect(again.getResponse()).toMatchObject({ code: 'RTO_NOT_IN_PROGRESS' });
    const resendAfter = await captureError(() =>
      h.service.resendRtoOtp({
        jobId: 'job_1',
        actor: { type: 'rider', id: 'rider_1' },
        now: new Date(completedAt.getTime() + 60_000),
        env: ENV,
      }),
    );
    expect(resendAfter).toBeInstanceOf(ConflictException);
  });

  it('rejects expired return OTP and missing return OTP issuance on legacy RTO cases as configured', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'arrived_drop' });
    await h.service.startUnreachableTimer({
      jobId: 'job_1',
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
      now: T0,
      env: ENV,
    });
    await h.service.expireUnreachableTimer({ jobId: 'job_1', now: T10, env: ENV });
    const expired = await captureError(() =>
      h.service.completeRto({
        jobId: 'job_1',
        actor: { type: 'rider', id: 'rider_1' },
        photoIds: ['ph_rto_1'],
        returnOtp: '482193',
        now: new Date(T10.getTime() + 601_000),
        env: ENV,
      }),
    );
    expect(expired).toBeInstanceOf(BadRequestException);
    expect(expired.getResponse()).toMatchObject({ code: 'RTO_OTP_EXPIRED' });
    expect(h.jobsModel.docs[0].status).toBe('rto_in_progress');
  });
});

describe('rider-flow RTO policy adapters (Chunk 6.6)', () => {
  it('records rider-initiated RTO with return OTP, verifies/finalizes completion, and waives on self-fail', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'rto_in_progress', assignment: { riderId: 'rider_1' } });
    const recorded = await h.service.recordRiderRtoStart({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      reason: 'customer_refused',
      proofRefs: ['ph_pickup_1'],
      note: 'Customer refused at door',
      now: T0,
      env: ENV,
    });
    expect(recorded).toMatchObject({
      status: 'rto_in_progress',
      event: 'rto_started',
      rtoStatus: 'rto_in_progress',
      stage: 'drop',
      reason: 'customer_refused',
      returnFare: 59,
      returnOtpRequired: true,
      returnOtpSent: true,
      refundQuote: expect.objectContaining({ totalCharged: 59, refundableAmount: 80.24 }),
    });
    expect(h.jobsModel.docs[0].edgeCase.rto).toMatchObject({
      status: 'rto_in_progress',
      returnOtpRequired: true,
      returnFare: 59,
    });
    expect(h.rtoModel.docs[0]).toMatchObject({
      status: 'rto_in_progress',
      returnOtpRequired: true,
      returnFare: 59,
      proofRefs: ['ph_pickup_1'],
    });
    expect(h.rtoModel.docs[0].returnOtpHash).toMatch(/^[a-f0-9]{64}$/);
    expect(policyAudits(h.audit, 'delivery.policy.rto_started')).toHaveLength(1);
    expect(JSON.stringify(policyAudits(h.audit, 'delivery.policy.rto_started'))).not.toContain('482193');

    const wrong = await captureError(() =>
      h.service.verifyRtoReturnOtpForJob({
        jobId: 'job_1',
        actor: { type: 'rider', id: 'rider_1' },
        otp: '111111',
        now: new Date(T0.getTime() + 60_000),
        env: ENV,
      }),
    );
    expect(wrong).toBeInstanceOf(UnauthorizedException);
    expect(h.rtoModel.docs[0].returnOtpAttempts).toBe(1);
    const verified = await h.service.verifyRtoReturnOtpForJob({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      otp: '482193',
      now: new Date(T0.getTime() + 90_000),
      env: ENV,
    });
    expect(verified).toEqual({ verified: true, rtoId: recorded.rtoId });
    expect(h.rtoModel.docs[0].returnOtpConsumedAt).toBeUndefined();

    // Rider-flow transitions the job before finalizing the RTO case.
    h.jobsModel.docs[0].status = 'rto_completed';
    const completedAt = new Date(T0.getTime() + 120_000);
    const finalized = await h.service.finalizeRiderRtoCompletion({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      rtoId: recorded.rtoId,
      proofRefs: ['ph_rto_1'],
      note: 'Returned',
      returnOtpVerified: true,
      now: completedAt,
      env: ENV,
    });
    expect(finalized).toMatchObject({
      status: 'rto_completed',
      rtoStatus: 'rto_completed',
      proofRefs: ['ph_rto_1'],
      returnFare: 59,
      returnOtpVerified: true,
      refundQuote: expect.objectContaining({ totalCharged: 59, refundableAmount: 80.24 }),
    });
    expect(h.rtoModel.docs[0]).toMatchObject({
      status: 'rto_completed',
      returnOtpConsumedAt: completedAt,
      proofRefs: ['ph_rto_1'],
      completedAt,
    });
    expect(h.rtoModel.docs[0].timeline.at(-1)).toMatchObject({
      action: 'rto_completed',
      via: 'rider_flow',
      returnOtpVerified: true,
    });
    expect(policyAudits(h.audit, 'delivery.policy.rto_otp_verified')).toHaveLength(1);

    // Self-fail waiver path zeroes return fare and records waiver/refund quote.
    const h2 = makeHarness();
    await seedJob(h2, { status: 'rto_in_progress', assignment: { riderId: 'rider_1' } });
    const waived = await h2.service.recordRiderRtoStart({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      reason: 'rider_self_fail_accident',
      proofRefs: ['ph_accident'],
      waiveReturnFare: true,
      now: T0,
      env: ENV,
    });
    expect(waived).toMatchObject({
      status: 'rto_in_progress',
      returnFare: 0,
      waiver: expect.objectContaining({
        type: 'return_fare',
        waivedAmount: 59,
        chargedAmount: 0,
      }),
      refundQuote: expect.objectContaining({ totalCharged: 0, refundableAmount: 139.24 }),
    });
    expect(h2.jobsModel.docs[0].edgeCase.rto).toMatchObject({ returnFare: 0, returnOtpRequired: true });
    expect(h2.rtoModel.docs[0]).toMatchObject({
      returnFare: 0,
      waiver: expect.objectContaining({ type: 'return_fare', chargedAmount: 0 }),
    });
  });
});

describe('admin RTO case queries + overrides (Chunk 6.6)', () => {
  async function seedDropRto(h: ReturnType<typeof makeHarness>, jobId = 'job_1', companyId = 'comp_a') {
    await seedJob(h, {
      jobId,
      companyId,
      jobNumber: `DEL-${jobId}`,
      status: 'arrived_drop',
      assignment: { riderId: 'rider_1' },
    });
    const started = await h.service.startUnreachableTimer({
      jobId,
      companyId,
      actor: { type: 'rider', id: 'rider_1' },
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
      now: T0,
      env: ENV,
    });
    await h.service.expireUnreachableTimer({ jobId, companyId, now: T10, env: ENV });
    return started;
  }

  it('lists/fetches tenant-scoped RTO cases with safe fields (no OTP hash) and pagination/filtering', async () => {
    const h = makeHarness();
    const first = await seedDropRto(h, 'job_1', 'comp_a');
    // Second case for comp_a in no_show status at pickup.
    await seedJob(h, {
      jobId: 'job_2',
      companyId: 'comp_a',
      jobNumber: 'DEL-JOB_2',
      status: 'arrived_pickup',
      assignment: { riderId: 'rider_1' },
    });
    const pickupStarted = await h.service.startUnreachableTimer({
      jobId: 'job_2',
      companyId: 'comp_a',
      actor: { type: 'rider', id: 'rider_1' },
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'busy' }],
      now: new Date(T0.getTime() + 60_000),
      env: ENV,
    });
    await h.service.expireUnreachableTimer({
      jobId: 'job_2',
      companyId: 'comp_a',
      now: new Date(T0.getTime() + 11 * 60_000),
      env: ENV,
    });
    // Cross-tenant case.
    await seedDropRto(h, 'job_3', 'comp_b');

    const all = await h.service.listRtoCases({ companyId: 'comp_a', query: {} });
    expect(all.map((row) => row.jobId).sort()).toEqual(['job_1', 'job_2']);
    expect(all.every((row) => row.companyId === 'comp_a')).toBe(true);
    expect(JSON.stringify(all)).not.toContain('returnOtpHash');
    expect(all.every((row) => row.returnOtpHash === undefined)).toBe(true);

    const rtoInProgress = await h.service.listRtoCases({
      companyId: 'comp_a',
      query: { status: 'rto_in_progress' },
    });
    expect(rtoInProgress).toHaveLength(1);
    expect(rtoInProgress[0]).toMatchObject({
      rtoId: first.rtoId,
      jobId: 'job_1',
      status: 'rto_in_progress',
      stage: 'drop',
      returnFare: 59,
      returnOtpRequired: true,
      returnOtpExpiresAt: new Date(T10.getTime() + 600_000).toISOString(),
    });
    expect(rtoInProgress[0].attempts).toHaveLength(1);

    const noShow = await h.service.listRtoCases({
      companyId: 'comp_a',
      query: { q: pickupStarted.rtoId },
    });
    expect(noShow).toHaveLength(1);
    expect(noShow[0]).toMatchObject({
      rtoId: pickupStarted.rtoId,
      jobId: 'job_2',
      status: 'no_show',
      stage: 'pickup',
      noShowFee: 6,
    });

    const paged = await h.service.listRtoCases({
      companyId: 'comp_a',
      query: { page: 2, limit: 1 },
    });
    expect(paged).toHaveLength(1);

    const detail = await h.service.getRtoCase({ companyId: 'comp_a', rtoId: first.rtoId });
    expect(detail).toMatchObject({ rtoId: first.rtoId, jobId: 'job_1', status: 'rto_in_progress' });
    expect(detail.returnOtpHash).toBeUndefined();
    expect(detail.timeline.map((entry: any) => entry.action)).toEqual(['timer_started', 'rto_started']);

    const byJob = await h.service.getRtoCase({
      companyId: 'comp_a',
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      requireAssignment: true,
    });
    expect(byJob.rtoId).toBe(first.rtoId);
    const wrongRider = await captureError(() =>
      h.service.getRtoCase({
        companyId: 'comp_a',
        jobId: 'job_1',
        actor: { type: 'rider', id: 'rider_2' },
        requireAssignment: true,
      }),
    );
    expect(wrongRider).toBeInstanceOf(ForbiddenException);

    const crossTenant = await captureError(() =>
      h.service.getRtoCase({ companyId: 'comp_b', rtoId: first.rtoId }),
    );
    expect(crossTenant).toBeInstanceOf(NotFoundException);
    expect(crossTenant.getResponse()).toMatchObject({ code: 'RTO_CASE_NOT_FOUND' });

    expect(await h.service.resolveJobIdForRto('comp_a', first.rtoId)).toBe('job_1');
    expect(await h.service.resolveJobIdForRto('comp_a', 'job_1')).toBe('job_1');
    expect(await h.service.resolveJobIdForRto('comp_a', 'unknown_id')).toBe('unknown_id');
    expect(h.rtoModel.docs.some((doc: any) => doc.companyId === 'comp_b')).toBe(true);
  });

  it('admin force_rto_in_progress issues return OTP + refund quote and force_rto_completed overrides OTP with audit', async () => {
    const h = makeHarness();
    await seedJob(h, {
      status: 'arrived_drop',
      assignment: { riderId: 'rider_1' },
      drop: { pincode: '560034', locality: 'Koramangala', contactPhone: '9876501234' },
    });
    const started = await h.service.startUnreachableTimer({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
      now: T0,
      env: ENV,
    });
    const forcedStart = await h.service.adminOverride({
      jobId: 'job_1',
      admin: ADMIN,
      action: 'force_rto_in_progress',
      reason: 'Customer confirmed unreachable to support',
      now: new Date(T0.getTime() + 2 * 60_000),
      env: ENV,
    });
    expect(forcedStart).toMatchObject({
      status: 'rto_in_progress',
      action: 'force_rto_in_progress',
      rtoId: started.rtoId,
      rtoStatus: 'rto_in_progress',
      stage: 'drop',
      returnFare: 59,
      waitingFee: 0,
      returnOtpRequired: true,
      refundQuote: expect.objectContaining({ totalCharged: 59, refundableAmount: 80.24 }),
      beforeStatus: 'arrived_drop',
      afterStatus: 'rto_in_progress',
    });
    expect(h.rtoModel.docs[0]).toMatchObject({
      status: 'rto_in_progress',
      returnOtpRequired: true,
      returnFare: 59,
      overriddenBy: 'admin_1',
      overrideReason: 'Customer confirmed unreachable to support',
    });
    expect(h.rtoModel.docs[0].returnOtpHash).toMatch(/^[a-f0-9]{64}$/);
    expect(h.otpSend).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'rto_return' }));
    expect(JSON.stringify(h.rtoModel.docs)).not.toContain('482193');
    expect(policyAudits(h.audit, 'delivery.policy.admin_override').at(-1)!.after).toMatchObject({
      override: expect.objectContaining({ action: 'force_rto_in_progress' }),
      rtoStatus: 'rto_in_progress',
      returnFare: 59,
      returnOtpRequired: true,
      refundQuote: expect.objectContaining({ totalCharged: 59 }),
    });

    const forcedComplete = await h.service.adminOverride({
      jobId: 'job_1',
      admin: { id: 'ops_1', role: 'OPS', permissions: ['delivery.jobs.override'] },
      action: 'force_rto_completed',
      reason: 'Support confirmed parcel returned at origin',
      now: new Date(T0.getTime() + 6 * 60_000),
    });
    expect(forcedComplete).toMatchObject({
      status: 'rto_completed',
      action: 'force_rto_completed',
      rtoId: started.rtoId,
      rtoStatus: 'rto_completed',
      returnFare: 59,
      returnOtpRequired: true,
      returnOtpOverride: true,
      refundQuote: expect.objectContaining({ totalCharged: 59, refundableAmount: 80.24 }),
      beforeStatus: 'rto_in_progress',
      afterStatus: 'rto_completed',
    });
    expect(h.rtoModel.docs[0]).toMatchObject({
      status: 'rto_completed',
      returnOtpConsumedAt: new Date(T0.getTime() + 6 * 60_000),
      overriddenBy: 'ops_1',
      overrideReason: 'Support confirmed parcel returned at origin',
    });
    expect(h.jobsModel.docs[0].edgeCase.rto).toMatchObject({
      status: 'rto_completed',
      returnOtpOverride: true,
      overriddenBy: 'ops_1',
    });
    expect(policyAudits(h.audit, 'delivery.policy.admin_override').at(-1)!.after).toMatchObject({
      override: expect.objectContaining({ action: 'force_rto_completed' }),
      rtoStatus: 'rto_completed',
      returnOtpOverride: true,
      refundQuote: expect.objectContaining({ totalCharged: 59 }),
    });

    // Force_rto_in_progress requires arrived_drop + active drop timer.
    const h2 = makeHarness();
    await seedJob(h2, { status: 'arrived_pickup' });
    const badStatus = await captureError(() =>
      h2.service.adminOverride({
        jobId: 'job_1',
        admin: ADMIN,
        action: 'force_rto_in_progress',
        reason: 'Wrong status',
      }),
    );
    expect(badStatus).toBeInstanceOf(ConflictException);
    expect(badStatus.getResponse()).toMatchObject({ code: 'ADMIN_OVERRIDE_NOT_APPLICABLE' });
  });

  it('admin waive_fee/override_fee/force_no_show include refundQuote math and zero-charge waiver', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'arrived_pickup' });
    const started = await h.service.startUnreachableTimer({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
      now: T0,
      env: ENV,
    });
    const waived = await h.service.adminOverride({
      jobId: 'job_1',
      admin: ADMIN,
      action: 'waive_fee',
      reason: 'Support verified network outage',
      now: new Date(T0.getTime() + 60_000),
    });
    expect(waived).toMatchObject({
      rtoId: started.rtoId,
      waitingFee: 0,
      refundQuote: expect.objectContaining({
        paidAmount: 139.24,
        baseCharge: 0,
        totalCharged: 0,
        refundableAmount: 139.24,
        feeWaived: true,
      }),
      customerCancellationFee: 0,
      fullRefundEligible: true,
    });
    expect(h.rtoModel.docs[0].refundQuote).toMatchObject({ totalCharged: 0, refundableAmount: 139.24 });

    // Force no_show with explicit amount + fee waiver on active timer.
    const h2 = makeHarness();
    await seedJob(h2, { status: 'arrived_pickup' });
    await h2.service.startUnreachableTimer({
      jobId: 'job_1',
      actor: { type: 'rider', id: 'rider_1' },
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
      now: T0,
      env: ENV,
    });
    const forced = await h2.service.adminOverride({
      jobId: 'job_1',
      admin: ADMIN,
      action: 'force_no_show',
      reason: 'Support confirmed no-show',
      amount: 8,
      now: new Date(T0.getTime() + 60_000),
      env: ENV,
    });
    expect(forced).toMatchObject({
      status: 'failed',
      rtoStatus: 'no_show',
      noShowFee: 8,
      waitingFee: 0,
      customerCancellationFee: 8,
      refundQuote: expect.objectContaining({ baseCharge: 8, totalCharged: 8, refundableAmount: 131.24 }),
    });
  });
});

describe('Chunk 6.6 contract + controller wiring', () => {
  it('publishes the waiting-timer/RTO/return-OTP/admin routes in the manifest with correct contracts', () => {
    const byOp = new Map(DELIVERY_ROUTES.map((route) => [route.operationId, route]));
    expect(byOp.get('riderJobRtoGet')).toMatchObject({
      method: 'GET',
      path: '/api/v1/rider/jobs/{id}/rto',
      auth: 'riderBearer',
      responseDto: 'RtoCaseDto',
      idempotency: 'none',
    });
    expect(byOp.get('riderWaitingTimerStart')).toMatchObject({
      method: 'POST',
      path: '/api/v1/rider/jobs/{id}/waiting-timer/start',
      auth: 'riderBearer',
      requestDto: 'RiderWaitingTimerStartDto',
      responseDto: 'RtoActionAckDto',
      idempotency: 'required',
    });
    expect(byOp.get('riderWaitingTimerAttempts')).toMatchObject({
      method: 'POST',
      path: '/api/v1/rider/jobs/{id}/waiting-timer/attempts',
      requestDto: 'RiderWaitingTimerAttemptsDto',
      responseDto: 'RtoActionAckDto',
      idempotency: 'required',
    });
    expect(byOp.get('riderWaitingTimerExpire')).toMatchObject({
      method: 'POST',
      path: '/api/v1/rider/jobs/{id}/waiting-timer/expire',
      requestDto: 'RiderWaitingTimerExpireDto',
      responseDto: 'RtoActionAckDto',
      idempotency: 'required',
    });
    expect(byOp.get('riderRtoOtpResend')).toMatchObject({
      method: 'POST',
      path: '/api/v1/rider/jobs/{id}/rto/otp/resend',
      requestDto: 'RiderRtoOtpResendDto',
      responseDto: 'RtoActionAckDto',
      idempotency: 'required',
    });
    expect(byOp.get('adminDeliveryRtoList')).toMatchObject({
      method: 'GET',
      path: '/api/v1/admin/delivery/rto',
      auth: 'bearerAuth',
      queryDto: 'AdminListQueryDto',
      responseDto: 'RtoCaseDto[]',
    });
    expect(byOp.get('adminDeliveryRtoGet')).toMatchObject({
      method: 'GET',
      path: '/api/v1/admin/delivery/rto/{id}',
      responseDto: 'RtoCaseDto',
    });
    expect(byOp.get('adminDeliveryRtoOverride')).toMatchObject({
      method: 'POST',
      path: '/api/v1/admin/delivery/rto/{id}/override',
      requestDto: 'AdminRtoOverrideDto',
      responseDto: 'RtoActionAckDto',
      idempotency: 'required',
    });

    // Return OTP field on existing rider RTO DTO contract.
    const rtoRoute = byOp.get('riderJobRto')!;
    expect(rtoRoute.requestDto).toBe('RiderRtoDto');

    const specs = buildDeliveryCollectionSpecs({});
    const rtocases = specs.find((spec) => spec.name === 'rtocases')!;
    expect(rtocases.indexes.find((idx) => idx.name === 'ix_rtocases_company_status_created')).toMatchObject({
      key: { companyId: 1, status: 1, createdAt: -1 },
    });
    expect(RtoCaseSchema.path('returnOtpHash')).toBeTruthy();
    expect(RtoCaseSchema.path('returnOtpExpiresAt')).toBeTruthy();
    expect(RtoCaseSchema.path('returnOtpConsumedAt')).toBeTruthy();
    expect(RtoCaseSchema.path('refundQuote')).toBeTruthy();
  });

  it('wires rider/admin controllers with guard, throttle/idempotency, permission and scope enforcement', async () => {
    const riderProto = RiderPolicyController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, RiderPolicyController)).toBe('rider/jobs');
    expect(Reflect.getMetadata(PATH_METADATA, riderProto.getRto)).toBe(':id/rto');
    expect(Reflect.getMetadata(METHOD_METADATA, riderProto.getRto)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, riderProto.startTimer)).toBe(':id/waiting-timer/start');
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, riderProto.startTimer)).toBe(200);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, riderProto.startTimer)).toContain(
      DeliveryIdempotencyInterceptor,
    );
    expect(Reflect.getMetadata(PATH_METADATA, riderProto.appendAttempts)).toBe(':id/waiting-timer/attempts');
    expect(Reflect.getMetadata(PATH_METADATA, riderProto.expireTimer)).toBe(':id/waiting-timer/expire');
    expect(Reflect.getMetadata(PATH_METADATA, riderProto.resendRtoOtp)).toBe(':id/rto/otp/resend');
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, riderProto.resendRtoOtp)).toContain(
      DeliveryIdempotencyInterceptor,
    );

    const adminProto = DeliveryPolicyAdminController.prototype as any;
    expect(Reflect.getMetadata(PATH_METADATA, DeliveryPolicyAdminController)).toBe('admin/delivery');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, DeliveryPolicyAdminController)).toEqual(['settings.manage']);
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.listRto)).toBe('rto');
    expect(Reflect.getMetadata(METHOD_METADATA, adminProto.listRto)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.getRto)).toBe('rto/:id');
    expect(Reflect.getMetadata(PATH_METADATA, adminProto.overrideRto)).toBe('rto/:id/override');
    expect(Reflect.getMetadata(METHOD_METADATA, adminProto.overrideRto)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, adminProto.overrideRto)).toBe(200);
    expect(Reflect.getMetadata(INTERCEPTORS_METADATA, adminProto.overrideRto)).toContain(
      DeliveryIdempotencyInterceptor,
    );

    const policy = {
      startUnreachableTimer: jest.fn(async (input: any) => ({ ok: true, input })),
      appendUnreachableAttempts: jest.fn(async (input: any) => ({ ok: true, input })),
      expireUnreachableTimer: jest.fn(async (input: any) => ({ ok: true, input })),
      resendRtoOtp: jest.fn(async (input: any) => ({ ok: true, input })),
      getRtoCase: jest.fn(async (input: any) => ({ ok: true, input })),
      listRtoCases: jest.fn(async (input: any) => []),
      resolveJobIdForRto: jest.fn(async () => 'job_1'),
      adminOverride: jest.fn(async (input: any) => ({ ok: true, input })),
    };
    const riderController = new RiderPolicyController(policy as any);
    await riderController.startTimer(RIDER, 'job_1', {
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
    } as any);
    expect(policy.startUnreachableTimer).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: 'job_1',
        companyId: 'comp_a',
        actor: { type: 'rider', id: 'rider_1', companyId: 'comp_a' },
        reason: 'customer_unreachable',
        requireAssignment: true,
      }),
    );
    await riderController.appendAttempts(RIDER, 'job_1', {
      attempts: [{ channel: 'chat', outcome: 'delivered_read' }],
      note: 'pinged',
    } as any);
    expect(policy.appendUnreachableAttempts).toHaveBeenCalledWith(
      expect.objectContaining({ requireAssignment: true, note: 'pinged' }),
    );
    await riderController.expireTimer(RIDER, 'job_1', { note: 'timer done' } as any);
    expect(policy.expireUnreachableTimer).toHaveBeenCalledWith(
      expect.objectContaining({ requireAssignment: true, note: 'timer done' }),
    );
    await riderController.resendRtoOtp(RIDER, 'job_1', { channel: 'whatsapp' } as any);
    expect(policy.resendRtoOtp).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'whatsapp', requireAssignment: true }),
    );
    await riderController.getRto(RIDER, 'job_1');
    expect(policy.getRtoCase).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 'job_1', companyId: 'comp_a', requireAssignment: true }),
    );
    await expect(riderController.getRto(OTHER_RIDER, 'job_1')).resolves.toBeDefined();

    const adminController = new DeliveryPolicyAdminController(policy as any);
    await adminController.listRto(STAFF, { status: 'rto_in_progress' } as any);
    expect(policy.listRtoCases).toHaveBeenCalledWith({
      companyId: 'comp_a',
      query: { status: 'rto_in_progress' },
    });
    await adminController.getRto(STAFF, 'rto_1');
    expect(policy.getRtoCase).toHaveBeenCalledWith({ companyId: 'comp_a', rtoId: 'rto_1' });

    await expect(
      adminController.overrideRto(STAFF, 'rto_1', { action: 'waive_fee', reason: 'Goodwill' } as any, undefined),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      adminController.overrideRto(
        STAFF,
        'rto_1',
        { action: 'waive_fee', reason: 'Goodwill' } as any,
        'short',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await adminController.overrideRto(
      STAFF,
      'rto_1',
      { action: 'waive_fee', reason: 'Goodwill waiver', note: 'ok', amount: 6 } as any,
      'idem-key-0001',
    );
    expect(policy.resolveJobIdForRto).toHaveBeenCalledWith('comp_a', 'rto_1');
    expect(policy.adminOverride).toHaveBeenCalledWith({
      jobId: 'job_1',
      companyId: 'comp_a',
      admin: { id: 'admin_1', role: 'TENANT_ADMIN', permissions: ['*'], isTenantAdmin: true },
      action: 'waive_fee',
      reason: 'Goodwill waiver',
      note: 'ok',
      amount: 6,
      feeWaived: undefined,
    });
    await expect(
      adminController.listRto({ ...STAFF, companyId: '' }, {} as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
