import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { DeliveryJobSchema } from '../jobs/schemas/delivery-job.schema';
import {
  EDGE_CASE_POLICY_MATRIX,
  PARCEL_ISSUE_FLAGS,
  SELF_FAIL_REASONS,
  calculateCancellationFee,
  calculateRtoReturnFare,
  normalizeMoneyAmount,
  normalizeProofIds,
  normalizeUnreachableAttempts,
  resolveRtoReturnFarePct,
  resolveUnreachableTimerMinutes,
} from './delivery-edge-case-policy';
import { DeliveryEdgeCasePolicyService } from './delivery-policy.service';
import { RtoCaseSchema } from './schemas/rto-case.schema';
import { buildDeliveryCollectionSpecs } from '../schemas/delivery-index-manifest';

const ENV: NodeJS.ProcessEnv = {
  DELIVERY_UNREACHABLE_TIMER_MINUTES: '10',
  DELIVERY_RTO_RETURN_FARE_PCT: '50',
};
const T0 = new Date('2026-12-19T10:00:00.000Z');
const ACTOR = { type: 'rider', id: 'rider_1' };
const ADMIN = { id: 'admin_1', role: 'TENANT_ADMIN' };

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

function matchValue(actual: any, expected: any): boolean {
  if (expected instanceof Date) {
    if (actual === undefined || actual === null) return false;
    const value = actual instanceof Date ? actual : new Date(actual);
    return value.getTime() === expected.getTime();
  }
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    if ('$lte' in expected) {
      const a = actual instanceof Date ? actual.getTime() : new Date(actual).getTime();
      const b = expected.$lte instanceof Date ? expected.$lte.getTime() : Number(expected.$lte);
      if (!(a <= b)) return false;
    }
    if ('$exists' in expected) {
      const exists = actual !== undefined;
      if (Boolean(expected.$exists) !== exists) return false;
    }
    return true;
  }
  if (expected === null) return actual === null || actual === undefined;
  return actual === expected;
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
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
  const service = new DeliveryEdgeCasePolicyService(jobs, rtoModel as any, audit as any);
  return { jobs, jobsModel, stopsModel, parcelsModel, eventsModel, outbox, audit, rtoModel, service };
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
    drop: { pincode: '560034', locality: 'Koramangala', geo: { lat: 12.9352, lng: 77.6245 } },
    parcel: { category: 'small_parcel', weightKg: 2, dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 } },
    pricingSnapshot: overrides.pricingSnapshot ?? PRICING,
    payment: { mode: 'prepaid', status: 'pending' },
    actor: { type: 'system' },
    now: T0,
    ...(overrides.edgeCase ? { edgeCase: overrides.edgeCase } : {}),
    ...(overrides.riskFlags ? { riskFlags: overrides.riskFlags } : {}),
  });
}

function policyAudits(audit: { write: jest.Mock }, action?: string) {
  const calls = audit.write.mock.calls.map((call: any[]) => call[0]);
  return action ? calls.filter((entry: any) => entry.action === action) : calls;
}

describe('delivery edge-case policy matrix + pure rules (Chunk 2.8)', () => {
  it('defines the complete policy matrix for no-rider, unreachable timers, parcel flags, self-fail and RTO', () => {
    expect(Object.keys(EDGE_CASE_POLICY_MATRIX).sort()).toEqual(
      [
        'customer_unreachable_drop',
        'customer_unreachable_pickup',
        'no_rider_available',
        'oversized_item',
        'prohibited_item',
        'self_fail_after_pickup',
        'self_fail_before_pickup',
        'unsafe_condition',
      ].sort(),
    );
    for (const [key, decision] of Object.entries(EDGE_CASE_POLICY_MATRIX)) {
      expect(decision.event).toBe(key);
      expect(decision.notes.length).toBeGreaterThan(0);
    }
    expect(EDGE_CASE_POLICY_MATRIX.no_rider_available).toMatchObject({
      jobStatusOutcome: 'no_rider_found',
      customerCancellationFeeWaived: true,
      fullRefundEligible: true,
      supportAlert: true,
      returnFarePolicy: 'none',
      autoRedispatch: false,
    });
    expect(EDGE_CASE_POLICY_MATRIX.customer_unreachable_pickup).toMatchObject({
      jobStatusOutcome: 'failed',
      customerCancellationFeeWaived: false,
      cancellationFeeStage: 'after_assign_before_pickup',
      fullRefundEligible: false,
      returnFarePolicy: 'none',
    });
    expect(EDGE_CASE_POLICY_MATRIX.customer_unreachable_drop).toMatchObject({
      jobStatusOutcome: 'rto_in_progress',
      customerCancellationFeeWaived: false,
      returnFarePolicy: 'rto_percent_subtotal',
      supportAlert: true,
    });
    for (const flag of PARCEL_ISSUE_FLAGS) {
      expect(EDGE_CASE_POLICY_MATRIX[flag]).toMatchObject({
        jobStatusOutcome: 'failed',
        customerCancellationFeeWaived: true,
        fullRefundEligible: true,
        riderPenalty: 'waived',
        supportAlert: true,
        requiresPhotos: true,
      });
    }
    expect(EDGE_CASE_POLICY_MATRIX.self_fail_before_pickup).toMatchObject({
      jobStatusOutcome: 'searching_rider',
      customerCancellationFeeWaived: true,
      fullRefundEligible: true,
      autoRedispatch: true,
    });
    expect(EDGE_CASE_POLICY_MATRIX.self_fail_after_pickup).toMatchObject({
      jobStatusOutcome: 'rto_in_progress',
      customerCancellationFeeWaived: true,
      fullRefundEligible: true,
      returnFarePolicy: 'waived',
    });
    expect(SELF_FAIL_REASONS).toEqual(['vehicle_breakdown', 'accident', 'unsafe_condition', 'other']);
  });

  it('computes provisional D9 cancellation/no-show fees and RTO return fares from snapshots', () => {
    const prePickup = calculateCancellationFee(PRICING, 'after_assign_before_pickup');
    expect(prePickup).toMatchObject({
      stage: 'after_assign_before_pickup',
      feeType: 'percent_base',
      feeValue: 20,
      baseFare: 30,
      fee: 6,
      notAllowed: false,
      source: 'job_cancellation_schedule',
      provisional: true,
    });
    expect(prePickup.note).toContain('Provisional D9');
    expect(calculateCancellationFee(PRICING, 'before_assign')).toMatchObject({ fee: 0, feeType: 'none' });
    expect(calculateCancellationFee(PRICING, 'after_pickup')).toMatchObject({
      fee: 0,
      feeType: 'not_allowed',
      notAllowed: true,
    });
    const defaulted = calculateCancellationFee({ ...PRICING, cancellationSchedule: [] }, 'after_assign_before_pickup');
    expect(defaulted).toMatchObject({ fee: 6, source: 'd9_default', feeType: 'percent_base' });
    const flat = calculateCancellationFee(
      {
        ...PRICING,
        cancellationSchedule: [{ stage: 'after_assign_before_pickup', feeType: 'flat', feeValue: 25.5 }],
      },
      'after_assign_before_pickup',
    );
    expect(flat).toMatchObject({ fee: 25.5, feeType: 'flat' });
    const clampedPct = calculateCancellationFee(
      {
        ...PRICING,
        cancellationSchedule: [{ stage: 'after_assign_before_pickup', feeType: 'percent_base', feeValue: 250 }],
      },
      'after_assign_before_pickup',
    );
    expect(clampedPct.fee).toBe(30);
    expect(calculateCancellationFee({}, 'after_assign_before_pickup')).toMatchObject({
      fee: 0,
      baseFare: 0,
      source: 'd9_default',
    });

    expect(calculateRtoReturnFare(PRICING, {})).toMatchObject({
      returnFare: 59,
      pct: 50,
      basis: 'subtotal',
      subtotal: 118,
      provisional: true,
    });
    expect(calculateRtoReturnFare(PRICING, {}).note).toContain('Provisional RTO return fare (50%');
    expect(calculateRtoReturnFare(PRICING, { DELIVERY_RTO_RETURN_FARE_PCT: '25' }).returnFare).toBe(29.5);
    expect(calculateRtoReturnFare(PRICING, { DELIVERY_RTO_RETURN_FARE_PCT: '0' }).returnFare).toBe(0);
    expect(calculateRtoReturnFare(PRICING, { DELIVERY_RTO_RETURN_FARE_PCT: '999' }).returnFare).toBe(118);
    expect(calculateRtoReturnFare(PRICING, { DELIVERY_RTO_RETURN_FARE_PCT: 'abc' }).pct).toBe(50);
    expect(calculateRtoReturnFare({ subtotal: 0 }, ENV).returnFare).toBe(0);

    expect(resolveRtoReturnFarePct({})).toBe(50);
    expect(resolveRtoReturnFarePct({ DELIVERY_RTO_RETURN_FARE_PCT: '-5' })).toBe(0);
    expect(resolveRtoReturnFarePct({ DELIVERY_RTO_RETURN_FARE_PCT: '150' })).toBe(100);
    expect(resolveRtoReturnFarePct({ DELIVERY_RTO_RETURN_FARE_PCT: 'nope' })).toBe(50);
  });

  it('clamps unreachable timer minutes and validates masked attempts/proof/amount inputs', () => {
    expect(resolveUnreachableTimerMinutes({})).toBe(10);
    expect(resolveUnreachableTimerMinutes({ DELIVERY_UNREACHABLE_TIMER_MINUTES: '5' })).toBe(5);
    expect(resolveUnreachableTimerMinutes({ DELIVERY_UNREACHABLE_TIMER_MINUTES: '0' })).toBe(1);
    expect(resolveUnreachableTimerMinutes({ DELIVERY_UNREACHABLE_TIMER_MINUTES: '999' })).toBe(60);
    expect(resolveUnreachableTimerMinutes({ DELIVERY_UNREACHABLE_TIMER_MINUTES: 'abc' })).toBe(10);

    const attempts = normalizeUnreachableAttempts(
      [
        { channel: 'call', outcome: 'no_answer', at: T0, phone: '9876543210' },
        { channel: 'CHAT', outcome: 'delivered_read' },
      ],
      T0,
    );
    expect(attempts).toEqual([
      { channel: 'call', outcome: 'no_answer', at: T0.toISOString() },
      { channel: 'chat', outcome: 'delivered_read', at: T0.toISOString() },
    ]);
    expect(JSON.stringify(attempts)).not.toContain('9876543210');
    for (const bad of [undefined, null, [], 'call', [{ channel: 'sms' }], [{ channel: 'call', outcome: 'weird' }], [{ channel: 'call', at: 'not-a-date' }]]) {
      expect(() => normalizeUnreachableAttempts(bad as any, T0)).toThrow(BadRequestException);
    }
    expect(() => normalizeUnreachableAttempts(Array.from({ length: 11 }, () => ({ channel: 'call' })), T0)).toThrow(
      /At most 10/,
    );

    expect(normalizeProofIds([' ph_1 ', 'ph_2'], { required: true })).toEqual(['ph_1', 'ph_2']);
    expect(normalizeProofIds(undefined, { required: false })).toEqual([]);
    expect(() => normalizeProofIds([], { required: true })).toThrow(BadRequestException);
    expect(() => normalizeProofIds([], { required: true })).toThrow(/at least one proof reference/);
    expect(() => normalizeProofIds(['x', ''], {})).toThrow(/non-empty/);
    expect(() => normalizeProofIds(Array.from({ length: 9 }, (_, i) => `p${i}`), {})).toThrow(/at most 8/);
    expect(normalizeMoneyAmount(12.345, 'amount')).toBe(12.35);
    expect(normalizeMoneyAmount(0)).toBe(0);
    for (const bad of [-1, 1_000_001, Number.NaN, 'abc']) {
      expect(() => normalizeMoneyAmount(bad as any)).toThrow(BadRequestException);
    }
  });
});

describe('no-rider policy flow (Chunk 2.8)', () => {
  it('moves searching_rider -> no_rider_found with customer options, support alert, full-fee waiver and audit', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'searching_rider' });
    const result = await h.service.handleNoRider({
      jobId: 'job_1',
      actor: { type: 'system' },
      reason: 'all_waves_exhausted',
      note: 'Wave 3 timed out',
      now: new Date(T0.getTime() + 60_000),
    });
    expect(result).toMatchObject({
      jobId: 'job_1',
      companyId: 'comp_a',
      status: 'no_rider_found',
      event: 'no_rider_available',
      action: 'no_rider_found',
      supportAlert: true,
      customerCancellationFee: 0,
      fullRefundEligible: true,
      auditAction: 'delivery.policy.no_rider',
      waiver: expect.objectContaining({
        type: 'cancellation_fee',
        reason: 'no_rider_available',
        waivedAmount: 6,
        chargedAmount: 0,
        fullRefundEligible: true,
        provisional: true,
      }),
    });
    expect(result.customerOptions!.map((option: any) => option.action)).toEqual(['wait', 'reschedule', 'cancel', 'refund']);
    expect(result.customerOptions!.find((option: any) => option.action === 'cancel')).toMatchObject({
      refundEligible: true,
      cancellationFee: 0,
      waiverReason: 'no_rider_available',
    });
    expect(result.decision).toMatchObject({ event: 'no_rider_available', fullRefundEligible: true });

    const job = h.jobsModel.docs[0];
    expect(job.status).toBe('no_rider_found');
    expect(job.version).toBe(1);
    expect(job.edgeCase.noRider).toMatchObject({
      active: true,
      reason: 'all_waves_exhausted',
      wavesExhausted: true,
      supportAlert: true,
      at: new Date(T0.getTime() + 60_000).toISOString(),
    });
    expect(job.edgeCase.waivers).toHaveLength(1);
    expect(job.timeline).toHaveLength(2);
    expect(h.eventsModel.docs.map((event: any) => event.type)).toEqual(['job.created', 'job.state_changed']);
    expect(h.eventsModel.docs[1].payload).toMatchObject({
      prevState: 'searching_rider',
      nextState: 'no_rider_found',
      reason: 'NO_RIDER_AVAILABLE:all_waves_exhausted',
    });
    expect(h.outbox.enqueue).toHaveBeenCalledTimes(2);

    const audits = policyAudits(h.audit, 'delivery.policy.no_rider');
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      companyId: 'comp_a',
      action: 'delivery.policy.no_rider',
      entity: 'delivery.job',
      entityId: 'job_1',
      before: { status: 'searching_rider' },
      after: expect.objectContaining({
        status: 'no_rider_found',
        reason: 'all_waves_exhausted',
        supportAlert: true,
        cancellationFee: 0,
        waiver: expect.objectContaining({ waivedAmount: 6 }),
      }),
    });
    expect(policyAudits(h.audit, 'delivery.job.transition')).toHaveLength(1);
  });

  it('rejects no-rider handling for other statuses and enforces valid customer resolutions', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'booked', jobId: 'job_booked' });
    await expect(h.service.handleNoRider({ jobId: 'job_booked', now: T0 })).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'NO_RIDER_NOT_APPLICABLE' }),
    });
    expect(h.jobsModel.docs[0].status).toBe('booked');
    expect(policyAudits(h.audit, 'delivery.policy.no_rider')).toHaveLength(0);

    // retry -> searching_rider
    const h1 = makeHarness();
    await seedJob(h1, { status: 'searching_rider' });
    await h1.service.handleNoRider({ jobId: 'job_1', now: T0 });
    const retry = await h1.service.resolveNoRider({ jobId: 'job_1', action: 'retry', actor: { type: 'customer', id: 'cust_1' }, now: new Date(T0.getTime() + 1000) });
    expect(retry).toMatchObject({ status: 'searching_rider', action: 'retry', customerCancellationFee: 0 });
    expect(h1.jobsModel.docs[0].status).toBe('searching_rider');
    expect(h1.jobsModel.docs[0].edgeCase.noRider).toMatchObject({ active: false, resolution: 'retry' });
    expect(policyAudits(h1.audit, 'delivery.policy.no_rider_resolved')[0]).toMatchObject({
      actorId: 'cust_1',
      after: { action: 'retry', status: 'searching_rider', cancellationFee: 0 },
    });

    // cancel -> cancelled_by_customer with fee waiver
    const h2 = makeHarness();
    await seedJob(h2, { status: 'searching_rider' });
    await h2.service.handleNoRider({ jobId: 'job_1', now: T0 });
    const cancel = await h2.service.resolveNoRider({ jobId: 'job_1', action: 'cancel', now: new Date(T0.getTime() + 1000) });
    expect(cancel).toMatchObject({
      status: 'cancelled_by_customer',
      action: 'cancel',
      customerCancellationFee: 0,
      fullRefundEligible: true,
      waiver: expect.objectContaining({ type: 'cancellation_fee', waivedAmount: 6, chargedAmount: 0 }),
    });
    expect(h2.jobsModel.docs[0].status).toBe('cancelled_by_customer');
    expect(h2.jobsModel.docs[0].edgeCase.waivers).toHaveLength(2); // no-rider + resolution
    expect(policyAudits(h2.audit, 'delivery.policy.no_rider_resolved')[0]).toMatchObject({
      after: expect.objectContaining({ action: 'cancel', status: 'cancelled_by_customer', cancellationFee: 0 }),
    });

    // refund -> refunded with full refund waiver
    const h3 = makeHarness();
    await seedJob(h3, { status: 'searching_rider' });
    await h3.service.handleNoRider({ jobId: 'job_1', now: T0 });
    const refund = await h3.service.resolveNoRider({ jobId: 'job_1', action: 'refund', now: new Date(T0.getTime() + 1000) });
    expect(refund).toMatchObject({
      status: 'refunded',
      action: 'refund',
      fullRefundEligible: true,
      waiver: expect.objectContaining({ type: 'full_refund', chargedAmount: 0, fullRefundEligible: true }),
    });
    expect(h3.jobsModel.docs[0].status).toBe('refunded');

    // invalid action / wrong state
    await expect(h3.service.resolveNoRider({ jobId: 'job_1', action: 'refund' as any })).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'NO_RIDER_NOT_APPLICABLE' }),
    });
    await seedJob(h3, { status: 'no_rider_found', jobId: 'job_2', jobNumber: 'DEL-20261219-JOB2' });
    await expect(h3.service.resolveNoRider({ jobId: 'job_2', action: 'bogus' as any })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('wrong address / customer unreachable timer + RTO skeleton (Chunk 2.8)', () => {
  it('starts and enforces the pickup waiting timer, then expires into a documented no-show', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'arrived_pickup' });
    const attempts = [
      { channel: 'call', outcome: 'no_answer' },
      { channel: 'chat', outcome: 'delivered_read' },
    ];
    const started = await h.service.startUnreachableTimer({
      jobId: 'job_1',
      actor: ACTOR,
      reason: 'customer_unreachable',
      attempts,
      note: 'Called twice, no response',
      now: T0,
      env: ENV,
    });
    expect(started).toMatchObject({
      jobId: 'job_1',
      companyId: 'comp_a',
      status: 'arrived_pickup',
      event: 'unreachable_timer_started',
      action: 'timer_started',
      stage: 'pickup',
      timerMinutes: 10,
      deadlineAt: new Date(T0.getTime() + 10 * 60_000).toISOString(),
      rtoStatus: 'timer_running',
      auditAction: 'delivery.policy.unreachable_timer_started',
    });
    expect(started.rtoId).toMatch(/^rto_job_1_/);
    expect(started.attempts).toHaveLength(2);
    expect(started.fee).toMatchObject({ fee: 6, chargedAmount: 6, waivedAmount: 0, provisional: true });

    // Job status unchanged; edge-case timer state persisted; no new state event yet.
    const job = h.jobsModel.docs[0];
    expect(job.status).toBe('arrived_pickup');
    expect(job.version).toBe(0);
    expect(job.edgeCase.unreachable).toEqual(
      expect.objectContaining({
        active: true,
        stage: 'pickup',
        reason: 'customer_unreachable',
        stopId: 'stop_job_1_pickup',
        rtoId: started.rtoId,
        timerStartedAt: T0.toISOString(),
        deadlineAt: new Date(T0.getTime() + 10 * 60_000).toISOString(),
        timerMinutes: 10,
        note: 'Called twice, no response',
      }),
    );
    expect(job.edgeCase.unreachable.attempts).toHaveLength(2);
    expect(h.eventsModel.docs).toHaveLength(1);
    expect(h.rtoModel.docs).toHaveLength(1);
    expect(h.rtoModel.docs[0]).toEqual(
      expect.objectContaining({
        rtoId: started.rtoId,
        companyId: 'comp_a',
        jobId: 'job_1',
        stopId: 'stop_job_1_pickup',
        reason: 'customer_unreachable',
        stage: 'pickup',
        status: 'timer_running',
        timerStartedAt: T0,
        timerDeadlineAt: new Date(T0.getTime() + 10 * 60_000),
        attempts: expect.arrayContaining([expect.objectContaining({ channel: 'call', outcome: 'no_answer' })]),
        returnFare: 0,
        noShowFee: 6,
        proofRefs: [],
      }),
    );
    expect(h.rtoModel.docs[0].feeBreakdown).toMatchObject({ provisional: true, noShowFee: expect.objectContaining({ fee: 6 }) });
    const startAudits = policyAudits(h.audit, 'delivery.policy.unreachable_timer_started');
    expect(startAudits).toHaveLength(1);
    expect(startAudits[0]).toMatchObject({
      companyId: 'comp_a',
      actorId: 'rider_1',
      entity: 'delivery.job',
      entityId: 'job_1',
      before: { status: 'arrived_pickup' },
      after: expect.objectContaining({
        status: 'arrived_pickup',
        event: 'unreachable_timer_started',
        stage: 'pickup',
        rtoId: started.rtoId,
        timerMinutes: 10,
        attemptsCount: 2,
        provisional: true,
      }),
    });

    // Duplicate active timer rejected.
    await expect(
      h.service.startUnreachableTimer({
        jobId: 'job_1',
        actor: ACTOR,
        reason: 'customer_unreachable',
        attempts,
        now: new Date(T0.getTime() + 1000),
      }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'UNREACHABLE_TIMER_ALREADY_ACTIVE' }) });

    // Expiring before the deadline is rejected with remaining time info.
    const early: any = await h.service
      .expireUnreachableTimer({ jobId: 'job_1', now: new Date(T0.getTime() + 9 * 60_000), env: ENV })
      .catch((err) => err);
    expect(early).toBeInstanceOf(ConflictException);
    expect(early.getResponse()).toMatchObject({
      code: 'UNREACHABLE_TIMER_NOT_EXPIRED',
      deadlineAt: new Date(T0.getTime() + 10 * 60_000).toISOString(),
      remainingMs: 60_000,
    });
    expect(h.jobsModel.docs[0].status).toBe('arrived_pickup');

    // Exact deadline expiry -> failed/no-show with provisional fee + audit.
    const deadline = new Date(T0.getTime() + 10 * 60_000);
    const expired = await h.service.expireUnreachableTimer({
      jobId: 'job_1',
      actor: { type: 'system' },
      now: deadline,
      env: ENV,
    });
    expect(expired).toMatchObject({
      status: 'failed',
      event: 'customer_unreachable_pickup',
      action: 'no_show',
      stage: 'pickup',
      rtoId: started.rtoId,
      rtoStatus: 'no_show',
      noShowFee: 6,
      returnFare: 0,
      waiver: null,
      customerCancellationFee: 6,
      fullRefundEligible: false,
      supportAlert: true,
      auditAction: 'delivery.policy.unreachable_expired',
    });
    expect(expired.fee).toMatchObject({ fee: 6, chargedAmount: 6, waivedAmount: 0, provisional: true });
    const failedJob = h.jobsModel.docs[0];
    expect(failedJob.status).toBe('failed');
    expect(failedJob.version).toBe(1);
    expect(failedJob.edgeCase.unreachable).toMatchObject({
      active: false,
      outcome: 'no_show',
      resolvedAt: deadline.toISOString(),
      noShowFee: 6,
    });
    expect(failedJob.edgeCase.rto).toMatchObject({ rtoId: started.rtoId, stage: 'pickup', status: 'no_show', noShowFee: 6, returnFare: 0, waiver: null });
    expect(failedJob.timeline).toHaveLength(2);
    expect(h.rtoModel.docs[0]).toMatchObject({
      status: 'no_show',
      noShowFee: 6,
      returnFare: 0,
      resolvedAt: deadline,
    });
    expect(h.rtoModel.docs[0].timeline.map((entry: any) => entry.action)).toEqual(['timer_started', 'no_show_confirmed']);
    expect(h.eventsModel.docs[1].payload).toMatchObject({
      prevState: 'arrived_pickup',
      nextState: 'failed',
      reason: 'CUSTOMER_UNREACHABLE_NO_SHOW',
    });
    const expireAudits = policyAudits(h.audit, 'delivery.policy.unreachable_expired');
    expect(expireAudits).toHaveLength(1);
    expect(expireAudits[0]).toMatchObject({
      companyId: 'comp_a',
      action: 'delivery.policy.unreachable_expired',
      entity: 'delivery.job',
      entityId: 'job_1',
      before: { status: 'arrived_pickup' },
      after: expect.objectContaining({
        status: 'failed',
        outcome: 'no_show',
        stage: 'pickup',
        rtoId: started.rtoId,
        noShowFee: 6,
        provisional: true,
        attemptsCount: 2,
        waiver: null,
      }),
    });
    expect(policyAudits(h.audit, 'delivery.job.transition')).toHaveLength(1);

    // No active timer after resolution.
    await expect(h.service.expireUnreachableTimer({ jobId: 'job_1', now: deadline })).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'NO_ACTIVE_UNREACHABLE_TIMER' }),
    });
  });

  it('validates timer preconditions (status/attempts/reason/timer override/job status change)', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'in_transit', jobId: 'job_transit' });
    await expect(
      h.service.startUnreachableTimer({
        jobId: 'job_transit',
        actor: ACTOR,
        reason: 'customer_unreachable',
        attempts: [{ channel: 'call' }],
        now: T0,
      }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'TIMER_NOT_ALLOWED_FOR_STATUS' }) });

    await seedJob(h, { status: 'arrived_pickup', jobId: 'job_pickup', jobNumber: 'DEL-20261219-JOBPICK' });
    await expect(
      h.service.startUnreachableTimer({
        jobId: 'job_pickup',
        actor: ACTOR,
        reason: 'customer_unreachable',
        attempts: [],
        now: T0,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.startUnreachableTimer({
        jobId: 'job_pickup',
        actor: ACTOR,
        reason: 'random' as any,
        attempts: [{ channel: 'call' }],
        now: T0,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Env timer override 5 minutes.
    const started = await h.service.startUnreachableTimer({
      jobId: 'job_pickup',
      actor: ACTOR,
      reason: 'wrong_address',
      attempts: [{ channel: 'call', outcome: 'unreachable' }],
      now: T0,
      env: { DELIVERY_UNREACHABLE_TIMER_MINUTES: '5' },
    });
    expect(started.timerMinutes).toBe(5);
    expect(started.deadlineAt).toBe(new Date(T0.getTime() + 5 * 60_000).toISOString());

    // Job status moved while timer active -> expire rejects without state change.
    const jobDoc = h.jobsModel.docs.find((doc: any) => doc.jobId === 'job_pickup')!;
    jobDoc.status = 'picked_up';
    const moved: any = await h.service
      .expireUnreachableTimer({ jobId: 'job_pickup', now: new Date(T0.getTime() + 6 * 60_000) })
      .catch((err) => err);
    expect(moved).toBeInstanceOf(ConflictException);
    expect(moved.getResponse()).toMatchObject({ code: 'JOB_STATUS_CHANGED' });
    expect(jobDoc.status).toBe('picked_up');
  });

  it('run the drop-stage timer -> RTO in progress -> proof-gated RTO completion with audit', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'arrived_drop' });
    const started = await h.service.startUnreachableTimer({
      jobId: 'job_1',
      actor: ACTOR,
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
      now: T0,
      env: ENV,
    });
    expect(started).toMatchObject({
      status: 'arrived_drop',
      stage: 'drop',
      rtoStatus: 'timer_running',
    });
    expect(h.rtoModel.docs[0]).toMatchObject({
      stage: 'drop',
      status: 'timer_running',
      returnFare: 59,
      noShowFee: 0,
      stopId: 'stop_job_1_drop',
    });
    expect(h.rtoModel.docs[0].feeBreakdown.returnFare).toMatchObject({ returnFare: 59, pct: 50, provisional: true });
    expect(started.fee).toMatchObject({ returnFare: 59, chargedAmount: 59, waivedAmount: 0, provisional: true });

    const deadline = new Date(T0.getTime() + 10 * 60_000);
    const expired = await h.service.expireUnreachableTimer({
      jobId: 'job_1',
      actor: ACTOR,
      now: deadline,
      env: ENV,
    });
    expect(expired).toMatchObject({
      status: 'rto_in_progress',
      event: 'customer_unreachable_drop',
      action: 'rto_in_progress',
      stage: 'drop',
      rtoId: started.rtoId,
      rtoStatus: 'rto_in_progress',
      returnFare: 59,
      noShowFee: 0,
      waiver: null,
      fullRefundEligible: false,
      auditAction: 'delivery.policy.unreachable_expired',
    });
    const job = h.jobsModel.docs[0];
    expect(job.status).toBe('rto_in_progress');
    expect(job.version).toBe(1);
    expect(job.edgeCase.rto).toMatchObject({
      rtoId: started.rtoId,
      stage: 'drop',
      status: 'rto_in_progress',
      returnFare: 59,
      waiver: null,
    });
    expect(job.edgeCase.unreachable).toMatchObject({ active: false, outcome: 'rto_in_progress' });
    expect(h.rtoModel.docs[0]).toMatchObject({
      status: 'rto_in_progress',
      returnFare: 59,
    });
    expect(h.rtoModel.docs[0].timeline.map((entry: any) => entry.action)).toEqual(['timer_started', 'rto_started']);
    const expireAudit = policyAudits(h.audit, 'delivery.policy.unreachable_expired').at(-1)!;
    expect(expireAudit).toMatchObject({
      after: expect.objectContaining({
        status: 'rto_in_progress',
        outcome: 'rto_in_progress',
        stage: 'drop',
        rtoId: started.rtoId,
        returnFare: 59,
        provisional: true,
        waiver: null,
      }),
    });

    // RTO completion requires proof photos.
    await expect(h.service.completeRto({ jobId: 'job_1', actor: ACTOR, photoIds: [], now: new Date(deadline.getTime() + 60_000) })).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ code: 'PROOF_REQUIRED' }),
    });
    expect(h.jobsModel.docs[0].status).toBe('rto_in_progress');

    const completedAt = new Date(deadline.getTime() + 60_000);
    const completed = await h.service.completeRto({
      jobId: 'job_1',
      actor: ACTOR,
      photoIds: ['ph_rto_1', 'ph_rto_2'],
      signatureId: 'sig_rto_1',
      returnOtp: '123456',
      note: 'Returned to origin',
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
      waiver: null,
      auditAction: 'delivery.policy.rto_completed',
    });
    expect(h.jobsModel.docs[0].status).toBe('rto_completed');
    expect(h.jobsModel.docs[0].version).toBe(2);
    expect(h.jobsModel.docs[0].edgeCase.rto).toMatchObject({
      active: false,
      status: 'rto_completed',
      completedAt: completedAt.toISOString(),
      proofRefs: ['ph_rto_1', 'ph_rto_2', 'sig_rto_1'],
      returnFare: 59,
    });
    expect(h.rtoModel.docs[0]).toMatchObject({
      status: 'rto_completed',
      proofRefs: ['ph_rto_1', 'ph_rto_2', 'sig_rto_1'],
      returnFare: 59,
      resolvedAt: completedAt,
      completedAt,
    });
    expect(h.rtoModel.docs[0].timeline.map((entry: any) => entry.action)).toEqual([
      'timer_started',
      'rto_started',
      'rto_completed',
    ]);
    expect(policyAudits(h.audit, 'delivery.policy.rto_completed')).toHaveLength(1);
    expect(policyAudits(h.audit, 'delivery.policy.rto_completed')[0]).toMatchObject({
      companyId: 'comp_a',
      actorId: 'rider_1',
      entity: 'delivery.job',
      entityId: 'job_1',
      before: { status: 'rto_in_progress' },
      after: expect.objectContaining({
        status: 'rto_completed',
        rtoId: started.rtoId,
        rtoStatus: 'rto_completed',
        proofRefs: ['ph_rto_1', 'ph_rto_2', 'sig_rto_1'],
        proofCount: 2,
        returnFare: 59,
        waiver: null,
      }),
    });
    expect(policyAudits(h.audit, 'delivery.job.transition')).toHaveLength(2);

    // Cannot complete RTO twice / from non-RTO status.
    await expect(h.service.completeRto({ jobId: 'job_1', actor: ACTOR, photoIds: ['ph_x'] })).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'RTO_NOT_IN_PROGRESS' }),
    });
  });
});

describe('oversized/prohibited parcel flags + rider self-fail (Chunk 2.8)', () => {
  it('flags prohibited/oversized/unsafe parcels with photo proof: zero-penalty rider, waived customer fee, support review + audit', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'arrived_pickup', jobId: 'job_flag_1', jobNumber: 'DEL-20261219-FLAG1' });
    const flagged = await h.service.flagParcelIssue({
      jobId: 'job_flag_1',
      actor: ACTOR,
      flag: 'prohibited_item',
      photoIds: ['ph_flag_1'],
      note: 'Aerosol can inside sealed parcel',
      now: T0,
    });
    expect(flagged).toMatchObject({
      status: 'failed',
      event: 'prohibited_item',
      action: 'failed',
      flag: 'prohibited_item',
      photoIds: ['ph_flag_1'],
      supportReview: true,
      riderZeroPenalty: true,
      riderPenalty: 'waived',
      customerCancellationFee: 0,
      fullRefundEligible: true,
      auditAction: 'delivery.policy.parcel_flagged',
      waiver: expect.objectContaining({
        type: 'cancellation_fee',
        reason: 'prohibited_item',
        waivedAmount: 6,
        chargedAmount: 0,
        riderZeroPenalty: true,
        fullRefundEligible: true,
      }),
    });
    const job = h.jobsModel.docs[0];
    expect(job.status).toBe('failed');
    expect(job.riskFlags).toContain('prohibited_item');
    expect(job.edgeCase.parcelFlags).toHaveLength(1);
    expect(job.edgeCase.parcelFlags[0]).toMatchObject({
      flag: 'prohibited_item',
      photoIds: ['ph_flag_1'],
      note: 'Aerosol can inside sealed parcel',
      supportReview: 'required',
      riderPenalty: 'waived',
      customerCancellationFee: 0,
      fullRefundEligible: true,
    });
    expect(job.edgeCase.waivers).toHaveLength(1);
    expect(h.eventsModel.docs[1].payload).toMatchObject({
      prevState: 'arrived_pickup',
      nextState: 'failed',
      reason: 'RIDER_FLAGGED_PROHIBITED_ITEM',
    });
    const flagAudit = policyAudits(h.audit, 'delivery.policy.parcel_flagged');
    expect(flagAudit).toHaveLength(1);
    expect(flagAudit[0]).toMatchObject({
      companyId: 'comp_a',
      actorId: 'rider_1',
      entity: 'delivery.job',
      entityId: 'job_flag_1',
      before: { status: 'arrived_pickup' },
      after: expect.objectContaining({
        status: 'failed',
        flag: 'prohibited_item',
        photoIds: ['ph_flag_1'],
        supportReview: true,
        riderPenalty: 'waived',
        riderZeroPenalty: true,
        customerCancellationFee: 0,
        fullRefundEligible: true,
      }),
    });

    // Oversized at en_route_pickup and unsafe at rider_assigned both fail with zero fee.
    for (const [idx, flag, status] of [
      [2, 'oversized_item', 'en_route_pickup'],
      [3, 'unsafe_condition', 'rider_assigned'],
    ] as const) {
      const jobId = `job_flag_${idx}`;
      await seedJob(h, { status, jobId, jobNumber: `DEL-20261219-FLAG${idx}` });
      const out = await h.service.flagParcelIssue({
        jobId,
        actor: ACTOR,
        flag,
        photoIds: [`ph_${flag}`],
        now: T0,
      });
      expect(out).toMatchObject({
        status: 'failed',
        event: flag,
        action: 'failed',
        riderZeroPenalty: true,
        customerCancellationFee: 0,
        fullRefundEligible: true,
        supportReview: true,
        waiver: expect.objectContaining({ waivedAmount: 6, chargedAmount: 0, reason: flag }),
      });
      const doc = h.jobsModel.docs.find((row: any) => row.jobId === jobId)!;
      expect(doc.status).toBe('failed');
      expect(doc.riskFlags).toContain(flag);
    }
    expect(policyAudits(h.audit, 'delivery.policy.parcel_flagged')).toHaveLength(3);

    // Validation: proof required, invalid flag, not allowed after pickup.
    await seedJob(h, { status: 'arrived_pickup', jobId: 'job_flag_bad', jobNumber: 'DEL-20261219-FLAGB' });
    await expect(
      h.service.flagParcelIssue({ jobId: 'job_flag_bad', actor: ACTOR, flag: 'prohibited_item', photoIds: [] }),
    ).rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'FLAG_PROOF_REQUIRED' }) });
    await expect(
      h.service.flagParcelIssue({ jobId: 'job_flag_bad', actor: ACTOR, flag: 'wrong_item' as any, photoIds: ['p'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const afterPickup = h.jobsModel.docs.find((row: any) => row.jobId === 'job_flag_bad')!;
    afterPickup.status = 'picked_up';
    await expect(
      h.service.flagParcelIssue({ jobId: 'job_flag_bad', actor: ACTOR, flag: 'prohibited_item', photoIds: ['p'] }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'FLAG_NOT_ALLOWED_FOR_STATUS' }) });
    expect(policyAudits(h.audit, 'delivery.policy.parcel_flagged')).toHaveLength(3);
  });

  it('rider self-fail before pickup cancels/auto re-dispatches with waived customer fee and support review', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'en_route_pickup' });
    const result = await h.service.reportSelfFail({
      jobId: 'job_1',
      actor: ACTOR,
      reason: 'vehicle_breakdown',
      photoIds: ['ph_breakdown'],
      note: 'Rear tyre punctured',
      now: T0,
    });
    expect(result).toMatchObject({
      status: 'searching_rider',
      event: 'self_fail_before_pickup',
      action: 'redispatch',
      stage: 'before_pickup',
      reason: 'vehicle_breakdown',
      redispatch: true,
      customerCancellationFee: 0,
      fullRefundEligible: true,
      supportAlert: true,
      riderPenalty: 'support_review',
      auditAction: 'delivery.policy.self_fail',
      waiver: expect.objectContaining({
        type: 'cancellation_fee',
        reason: 'rider_self_fail',
        waivedAmount: 6,
        chargedAmount: 0,
        fullRefundEligible: true,
      }),
    });
    const job = h.jobsModel.docs[0];
    expect(job.status).toBe('searching_rider');
    expect(job.version).toBe(2);
    expect(job.timeline).toHaveLength(3);
    expect(job.timeline.map((entry: any) => entry.status)).toEqual(['en_route_pickup', 'cancelled_by_rider', 'searching_rider']);
    expect(job.edgeCase.selfFail).toMatchObject({
      active: false,
      stage: 'before_pickup',
      reason: 'vehicle_breakdown',
      note: 'Rear tyre punctured',
      photoIds: ['ph_breakdown'],
      supportReview: true,
      riderPenalty: 'support_review',
      autoRedispatch: true,
    });
    expect(job.edgeCase.waivers).toHaveLength(1);
    expect(h.eventsModel.docs.map((event: any) => event.type)).toEqual([
      'job.created',
      'job.state_changed',
      'job.state_changed',
    ]);
    expect(h.eventsModel.docs[1].payload).toMatchObject({ prevState: 'en_route_pickup', nextState: 'cancelled_by_rider' });
    expect(h.eventsModel.docs[2].payload).toMatchObject({
      prevState: 'cancelled_by_rider',
      nextState: 'searching_rider',
      reason: 'AUTO_REDISPATCH_AFTER_SELF_FAIL',
    });
    const selfFailAudit = policyAudits(h.audit, 'delivery.policy.self_fail');
    expect(selfFailAudit).toHaveLength(1);
    expect(selfFailAudit[0]).toMatchObject({
      companyId: 'comp_a',
      actorId: 'rider_1',
      entity: 'delivery.job',
      entityId: 'job_1',
      before: { status: 'en_route_pickup' },
      after: expect.objectContaining({
        status: 'searching_rider',
        stage: 'before_pickup',
        reason: 'vehicle_breakdown',
        autoRedispatch: true,
        action: 'redispatch',
        supportReview: true,
        riderPenalty: 'support_review',
        customerCancellationFee: 0,
        fullRefundEligible: true,
        waiver: expect.objectContaining({ waivedAmount: 6 }),
      }),
    });
    expect(policyAudits(h.audit, 'delivery.job.transition')).toHaveLength(2);

    // autoRedispatch=false leaves cancelled_by_rider.
    const h2 = makeHarness();
    await seedJob(h2, { status: 'arrived_pickup' });
    const cancelled = await h2.service.reportSelfFail({
      jobId: 'job_1',
      actor: ACTOR,
      reason: 'accident',
      note: 'Minor collision, rider safe',
      autoRedispatch: false,
      now: T0,
    });
    expect(cancelled).toMatchObject({
      status: 'cancelled_by_rider',
      action: 'cancelled_by_rider',
      redispatch: false,
      customerCancellationFee: 0,
      fullRefundEligible: true,
    });
    expect(h2.jobsModel.docs[0].timeline.map((entry: any) => entry.status)).toEqual(['arrived_pickup', 'cancelled_by_rider']);
    expect(policyAudits(h2.audit, 'delivery.policy.self_fail')[0].after).toMatchObject({
      status: 'cancelled_by_rider',
      autoRedispatch: false,
      action: 'cancelled_by_rider',
    });
  });

  it('rider self-fail after pickup enters RTO with return fare waived; validates evidence/status', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'in_transit' });
    const result = await h.service.reportSelfFail({
      jobId: 'job_1',
      actor: ACTOR,
      reason: 'accident',
      photoIds: ['ph_accident'],
      note: 'Vehicle hit from behind; returning parcel',
      now: T0,
      env: ENV,
    });
    expect(result).toMatchObject({
      status: 'rto_in_progress',
      event: 'self_fail_after_pickup',
      action: 'rto_in_progress',
      stage: 'after_pickup',
      reason: 'accident',
      rtoStatus: 'rto_in_progress',
      returnFare: 0,
      customerCancellationFee: 0,
      fullRefundEligible: true,
      supportAlert: true,
      riderPenalty: 'support_review',
      auditAction: 'delivery.policy.self_fail',
      waiver: expect.objectContaining({
        type: 'return_fare',
        reason: 'rider_self_fail',
        waivedAmount: 59,
        chargedAmount: 0,
        fullRefundEligible: true,
      }),
    });
    const job = h.jobsModel.docs[0];
    expect(job.status).toBe('rto_in_progress');
    expect(job.version).toBe(1);
    expect(job.edgeCase.rto).toMatchObject({
      rtoId: result.rtoId,
      stage: 'drop',
      active: true,
      status: 'rto_in_progress',
      returnFare: 0,
      waiver: expect.objectContaining({ waivedAmount: 59, chargedAmount: 0 }),
    });
    expect(job.edgeCase.selfFail).toMatchObject({ stage: 'after_pickup', reason: 'accident', rtoId: result.rtoId });
    expect(h.rtoModel.docs).toHaveLength(1);
    expect(h.rtoModel.docs[0]).toMatchObject({
      rtoId: result.rtoId,
      jobId: 'job_1',
      reason: 'rider_self_fail_accident',
      stage: 'drop',
      status: 'rto_in_progress',
      returnFare: 0,
      noShowFee: 0,
      proofRefs: ['ph_accident'],
      waiver: expect.objectContaining({ waivedAmount: 59, chargedAmount: 0, type: 'return_fare' }),
    });
    expect(h.rtoModel.docs[0].feeBreakdown.returnFare).toMatchObject({ returnFare: 59, pct: 50, provisional: true });
    const selfFailAudit = policyAudits(h.audit, 'delivery.policy.self_fail');
    expect(selfFailAudit).toHaveLength(1);
    expect(selfFailAudit[0]).toMatchObject({
      companyId: 'comp_a',
      actorId: 'rider_1',
      before: { status: 'in_transit' },
      after: expect.objectContaining({
        status: 'rto_in_progress',
        stage: 'after_pickup',
        reason: 'accident',
        rtoId: result.rtoId,
        rtoStatus: 'rto_in_progress',
        returnFare: 0,
        returnFareComputed: 59,
        waiver: expect.objectContaining({ waivedAmount: 59, chargedAmount: 0 }),
        supportReview: true,
        riderPenalty: 'support_review',
        provisional: true,
      }),
    });

    // Completing RTO keeps the return-fare waiver and zero charge.
    const completed = await h.service.completeRto({
      jobId: 'job_1',
      actor: ACTOR,
      photoIds: ['ph_rto_return'],
      returnOtp: '123456',
      now: new Date(T0.getTime() + 60_000),
      env: ENV,
    });
    expect(completed).toMatchObject({
      status: 'rto_completed',
      returnFare: 0,
      waiver: expect.objectContaining({ waivedAmount: 59, chargedAmount: 0, type: 'return_fare' }),
    });
    expect(h.rtoModel.docs[0]).toMatchObject({
      status: 'rto_completed',
      returnFare: 0,
      waiver: expect.objectContaining({ waivedAmount: 59, chargedAmount: 0 }),
    });

    // Validation: "other" needs note or photo; wrong status rejected; no audits on failures.
    const h2 = makeHarness();
    await seedJob(h2, { status: 'arrived_pickup' });
    await expect(
      h2.service.reportSelfFail({ jobId: 'job_1', actor: ACTOR, reason: 'other' }),
    ).rejects.toMatchObject({ status: 400, response: expect.objectContaining({ code: 'SELF_FAIL_EVIDENCE_REQUIRED' }) });
    await expect(
      h2.service.reportSelfFail({ jobId: 'job_1', actor: ACTOR, reason: 'meteor' as any }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await seedJob(h2, { status: 'delivered', jobId: 'job_delivered', jobNumber: 'DEL-20261219-DELIV' });
    await expect(
      h2.service.reportSelfFail({ jobId: 'job_delivered', actor: ACTOR, reason: 'accident', note: 'x' }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'SELF_FAIL_NOT_APPLICABLE' }) });
    expect(policyAudits(h2.audit, 'delivery.policy.self_fail')).toHaveLength(0);
  });
});

describe('audited admin overrides + waiver rules (Chunk 2.8)', () => {
  async function seedNoShow(h: ReturnType<typeof makeHarness>) {
    await seedJob(h, { status: 'arrived_pickup' });
    const started = await h.service.startUnreachableTimer({
      jobId: 'job_1',
      actor: ACTOR,
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
      now: T0,
      env: ENV,
    });
    await h.service.expireUnreachableTimer({
      jobId: 'job_1',
      now: new Date(T0.getTime() + 10 * 60_000),
      env: ENV,
    });
    return started;
  }

  it('admin waive_fee waives the no-show fee with an audited policy override + RTO case update', async () => {
    const h = makeHarness();
    const started = await seedNoShow(h);
    const result = await h.service.adminOverride({
      jobId: 'job_1',
      admin: ADMIN,
      action: 'waive_fee',
      reason: 'Goodwill waiver after support call',
      note: 'Customer phone network outage verified',
      now: new Date(T0.getTime() + 11 * 60_000),
    });
    expect(result).toMatchObject({
      status: 'failed',
      event: 'admin_override',
      action: 'waive_fee',
      adminId: 'admin_1',
      reason: 'Goodwill waiver after support call',
      rtoId: started.rtoId,
      rtoStatus: 'no_show',
      customerCancellationFee: 0,
      fullRefundEligible: true,
      beforeStatus: 'failed',
      afterStatus: 'failed',
      auditAction: 'delivery.policy.admin_override',
      waiver: expect.objectContaining({
        type: 'admin_waiver',
        waivedAmount: 6,
        chargedAmount: 0,
        adminId: 'admin_1',
        reason: 'Goodwill waiver after support call',
        fullRefundEligible: true,
      }),
    });
    const job = h.jobsModel.docs[0];
    expect(job.status).toBe('failed');
    expect(job.edgeCase.adminOverrides).toHaveLength(1);
    expect(job.edgeCase.adminOverrides[0]).toMatchObject({
      action: 'waive_fee',
      reason: 'Goodwill waiver after support call',
      adminId: 'admin_1',
      note: 'Customer phone network outage verified',
    });
    expect(job.edgeCase.feeWaived).toMatchObject({ amount: 6, adminId: 'admin_1' });
    expect(job.edgeCase.waivers.at(-1)).toMatchObject({ type: 'admin_waiver', waivedAmount: 6, chargedAmount: 0 });
    expect(h.rtoModel.docs[0]).toMatchObject({
      status: 'no_show',
      noShowFee: 0,
      returnFare: 0,
      overriddenBy: 'admin_1',
      overrideReason: 'Goodwill waiver after support call',
      waiver: expect.objectContaining({ type: 'admin_waiver', waivedAmount: 6, adminId: 'admin_1' }),
    });
    expect(h.rtoModel.docs[0].timeline.at(-1)).toMatchObject({ action: 'admin_override' });
    const overrideAudits = policyAudits(h.audit, 'delivery.policy.admin_override');
    expect(overrideAudits).toHaveLength(1);
    expect(overrideAudits[0]).toMatchObject({
      companyId: 'comp_a',
      actorId: 'admin_1',
      action: 'delivery.policy.admin_override',
      entity: 'delivery.job',
      entityId: 'job_1',
      before: { status: 'failed', edgeCase: expect.objectContaining({ rto: expect.objectContaining({ rtoId: started.rtoId }) }) },
      after: expect.objectContaining({
        override: expect.objectContaining({ action: 'waive_fee', waivedAmount: 6, reason: 'Goodwill waiver after support call' }),
        status: 'failed',
        rtoId: started.rtoId,
        rtoStatus: 'no_show',
        waiver: expect.objectContaining({ type: 'admin_waiver', waivedAmount: 6 }),
      }),
    });
    // Waive_fee updates edge case only (no state transition).
    expect(policyAudits(h.audit, 'delivery.job.transition')).toHaveLength(1); // only the no-show expiry transition
  });

  it('admin override_fee sets an explicit audited fee override and validates amount', async () => {
    const h = makeHarness();
    await seedNoShow(h);
    const result = await h.service.adminOverride({
      jobId: 'job_1',
      admin: { id: 'ops_1', role: 'OPS', permissions: ['delivery.jobs.override'] },
      action: 'override_fee',
      reason: 'Manager approved partial fee',
      amount: 2.5,
      now: new Date(T0.getTime() + 11 * 60_000),
    });
    expect(result).toMatchObject({
      status: 'failed',
      action: 'override_fee',
      adminId: 'ops_1',
      auditAction: 'delivery.policy.admin_override',
      feeOverride: { amount: 2.5, reason: 'Manager approved partial fee', adminId: 'ops_1' },
    });
    expect(h.jobsModel.docs[0].edgeCase.adminFeeOverride).toMatchObject({
      amount: 2.5,
      reason: 'Manager approved partial fee',
      adminId: 'ops_1',
    });
    expect(policyAudits(h.audit, 'delivery.policy.admin_override').at(-1)).toMatchObject({
      actorId: 'ops_1',
      after: expect.objectContaining({
        override: expect.objectContaining({ action: 'override_fee', amount: 2.5 }),
        feeOverride: expect.objectContaining({ amount: 2.5 }),
      }),
    });
    await expect(
      h.service.adminOverride({
        jobId: 'job_1',
        admin: ADMIN,
        action: 'override_fee',
        reason: 'Missing amount',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.adminOverride({
        jobId: 'job_1',
        admin: ADMIN,
        action: 'override_fee',
        reason: 'Negative amount',
        amount: -1,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(policyAudits(h.audit, 'delivery.policy.admin_override')).toHaveLength(1);
  });

  it('admin force_no_show / force_rto_completed transition jobs with audited overrides and RTO case evidence', async () => {
    const h = makeHarness();
    await seedJob(h, { status: 'arrived_pickup' });
    const forced = await h.service.adminOverride({
      jobId: 'job_1',
      admin: ADMIN,
      action: 'force_no_show',
      reason: 'Support confirmed customer unreachable',
      feeWaived: true,
      now: T0,
    });
    expect(forced).toMatchObject({
      status: 'failed',
      action: 'force_no_show',
      adminId: 'admin_1',
      rtoStatus: 'no_show',
      noShowFee: 0,
      customerCancellationFee: 0,
      beforeStatus: 'arrived_pickup',
      afterStatus: 'failed',
      auditAction: 'delivery.policy.admin_override',
      waiver: expect.objectContaining({ type: 'admin_waiver', waivedAmount: 6, chargedAmount: 0, adminId: 'admin_1' }),
    });
    const job = h.jobsModel.docs[0];
    expect(job.status).toBe('failed');
    expect(job.version).toBe(1);
    expect(job.edgeCase.rto).toMatchObject({
      stage: 'pickup',
      status: 'no_show',
      noShowFee: 0,
      overriddenBy: 'admin_1',
      overrideReason: 'Support confirmed customer unreachable',
      waiver: expect.objectContaining({ waivedAmount: 6, chargedAmount: 0 }),
    });
    expect(h.rtoModel.docs[0]).toMatchObject({
      rtoId: forced.rtoId,
      status: 'no_show',
      noShowFee: 0,
      overriddenBy: 'admin_1',
      overrideReason: 'Support confirmed customer unreachable',
    });
    expect(h.rtoModel.docs[0].timeline.at(-1)).toMatchObject({ action: 'admin_force_no_show' });
    const transitionAudit = policyAudits(h.audit, 'delivery.job.transition').at(-1)!;
    expect(transitionAudit).toMatchObject({
      actorId: 'admin_1',
      after: expect.objectContaining({ status: 'failed' }),
    });
    const adminAudit = policyAudits(h.audit, 'delivery.policy.admin_override').at(-1)!;
    expect(adminAudit).toMatchObject({
      companyId: 'comp_a',
      actorId: 'admin_1',
      before: { status: 'arrived_pickup' },
      after: expect.objectContaining({
        override: expect.objectContaining({ action: 'force_no_show', feeWaived: true, noShowFee: 0 }),
        status: 'failed',
        rtoId: forced.rtoId,
        rtoStatus: 'no_show',
        waiver: expect.objectContaining({ waivedAmount: 6 }),
      }),
    });

    // force_no_show not applicable to non-arrived_pickup.
    await expect(
      h.service.adminOverride({ jobId: 'job_1', admin: ADMIN, action: 'force_no_show', reason: 'Retry force no show' }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'ADMIN_OVERRIDE_NOT_APPLICABLE' }) });

    // force_rto_completed on an RTO job.
    const h2 = makeHarness();
    await seedJob(h2, { status: 'arrived_drop' });
    // customer_refused is not a valid timer reason.
    await expect(
      h2.service.startUnreachableTimer({
        jobId: 'job_1',
        actor: ACTOR,
        reason: 'customer_refused' as any,
        attempts: [{ channel: 'call', outcome: 'no_answer' }],
        now: T0,
        env: ENV,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await h2.service.startUnreachableTimer({
      jobId: 'job_1',
      actor: ACTOR,
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
      now: T0,
      env: ENV,
    });
    await h2.service.expireUnreachableTimer({
      jobId: 'job_1',
      actor: ACTOR,
      now: new Date(T0.getTime() + 10 * 60_000),
      env: ENV,
    });
    const rtoCompleted = await h2.service.adminOverride({
      jobId: 'job_1',
      admin: ADMIN,
      action: 'force_rto_completed',
      reason: 'Origin handover confirmed by phone proof',
      note: 'Support verified return',
      now: new Date(T0.getTime() + 12 * 60_000),
    });
    expect(rtoCompleted).toMatchObject({
      status: 'rto_completed',
      action: 'force_rto_completed',
      adminId: 'admin_1',
      rtoStatus: 'rto_completed',
      beforeStatus: 'rto_in_progress',
      afterStatus: 'rto_completed',
      auditAction: 'delivery.policy.admin_override',
    });
    expect(h2.jobsModel.docs[0].status).toBe('rto_completed');
    expect(h2.jobsModel.docs[0].edgeCase.rto).toMatchObject({
      status: 'rto_completed',
      overriddenBy: 'admin_1',
      overrideReason: 'Origin handover confirmed by phone proof',
      returnFare: 59,
    });
    expect(h2.rtoModel.docs[0]).toMatchObject({
      status: 'rto_completed',
      overriddenBy: 'admin_1',
      overrideReason: 'Origin handover confirmed by phone proof',
      returnFare: 59,
    });
    expect(h2.rtoModel.docs[0].timeline.at(-1)).toMatchObject({ action: 'admin_force_rto_completed' });
    expect(policyAudits(h2.audit, 'delivery.policy.admin_override').at(-1)).toMatchObject({
      actorId: 'admin_1',
      before: { status: 'rto_in_progress' },
      after: expect.objectContaining({
        override: expect.objectContaining({ action: 'force_rto_completed' }),
        status: 'rto_completed',
        rtoStatus: 'rto_completed',
      }),
    });
    await expect(
      h2.service.adminOverride({ jobId: 'job_1', admin: ADMIN, action: 'force_rto_completed', reason: 'Already done' }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'ADMIN_OVERRIDE_NOT_APPLICABLE' }) });
  });

  it('admin cancel_job / reinstate_search apply waiver rules, update cases and reject invalid auth/tenant/reason', async () => {
    // cancel_job with active timer -> case cancelled, fee waived.
    const h = makeHarness();
    await seedJob(h, { status: 'arrived_pickup' });
    const timer = await h.service.startUnreachableTimer({
      jobId: 'job_1',
      actor: ACTOR,
      reason: 'customer_unreachable',
      attempts: [{ channel: 'call', outcome: 'no_answer' }],
      now: T0,
      env: ENV,
    });
    const cancelled = await h.service.adminOverride({
      jobId: 'job_1',
      admin: ADMIN,
      action: 'cancel_job',
      reason: 'Customer called support to cancel',
      now: new Date(T0.getTime() + 60_000),
    });
    expect(cancelled).toMatchObject({
      status: 'cancelled_by_customer',
      action: 'cancel_job',
      adminId: 'admin_1',
      customerCancellationFee: 0,
      fullRefundEligible: true,
      beforeStatus: 'arrived_pickup',
      afterStatus: 'cancelled_by_customer',
      waiver: expect.objectContaining({
        type: 'cancellation_fee',
        waivedAmount: 6,
        chargedAmount: 0,
        fullRefundEligible: true,
        adminId: 'admin_1',
      }),
    });
    expect(h.jobsModel.docs[0].status).toBe('cancelled_by_customer');
    expect(h.jobsModel.docs[0].edgeCase.unreachable).toMatchObject({ active: false, outcome: 'admin_cancelled' });
    expect(h.rtoModel.docs[0]).toMatchObject({
      rtoId: timer.rtoId,
      status: 'cancelled',
      overriddenBy: 'admin_1',
      overrideReason: 'Customer called support to cancel',
    });
    expect(h.rtoModel.docs[0].timeline.at(-1)).toMatchObject({ action: 'admin_cancelled' });
    expect(policyAudits(h.audit, 'delivery.policy.admin_override').at(-1)).toMatchObject({
      actorId: 'admin_1',
      after: expect.objectContaining({
        override: expect.objectContaining({ action: 'cancel_job', cancellationFee: 0 }),
        status: 'cancelled_by_customer',
        rtoStatus: 'cancelled',
      }),
    });

    // cancel_job rejected after pickup.
    await seedJob(h, { status: 'in_transit', jobId: 'job_transit', jobNumber: 'DEL-20261219-TRANSIT' });
    await expect(
      h.service.adminOverride({ jobId: 'job_transit', admin: ADMIN, action: 'cancel_job', reason: 'Try cancel transit' }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'ADMIN_OVERRIDE_NOT_APPLICABLE' }) });

    // reinstate_search on no_rider_found.
    const h2 = makeHarness();
    await seedJob(h2, { status: 'searching_rider' });
    await h2.service.handleNoRider({ jobId: 'job_1', now: T0 });
    const reinstated = await h2.service.adminOverride({
      jobId: 'job_1',
      admin: ADMIN,
      action: 'reinstate_search',
      reason: 'Riders came online again',
      now: new Date(T0.getTime() + 120_000),
    });
    expect(reinstated).toMatchObject({
      status: 'searching_rider',
      action: 'reinstate_search',
      beforeStatus: 'no_rider_found',
      afterStatus: 'searching_rider',
      adminId: 'admin_1',
    });
    expect(h2.jobsModel.docs[0].status).toBe('searching_rider');
    expect(h2.jobsModel.docs[0].edgeCase.noRider).toMatchObject({ active: false, resolution: 'admin_reinstate_search' });
    expect(h2.jobsModel.docs[0].edgeCase.adminOverrides).toHaveLength(1);
    expect(policyAudits(h2.audit, 'delivery.policy.admin_override').at(-1)).toMatchObject({
      companyId: 'comp_a',
      actorId: 'admin_1',
      before: { status: 'no_rider_found' },
      after: expect.objectContaining({
        override: expect.objectContaining({ action: 'reinstate_search' }),
        status: 'searching_rider',
      }),
    });

    // Forbidden / invalid / cross-tenant all fail with zero audit entries.
    const beforeAuditCount = policyAudits(h2.audit, 'delivery.policy.admin_override').length;
    await expect(
      h2.service.adminOverride({ jobId: 'job_1', admin: { id: 'x', role: 'CUSTOMER' }, action: 'waive_fee', reason: 'Not admin' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h2.service.adminOverride({ jobId: 'job_1', admin: { role: 'TENANT_ADMIN' } as any, action: 'waive_fee', reason: 'No id' }),
    ).rejects.toMatchObject({ status: 403, response: expect.objectContaining({ code: 'ADMIN_OVERRIDE_FORBIDDEN' }) });
    await expect(
      h2.service.adminOverride({ jobId: 'job_1', admin: ADMIN, action: 'hack_job' as any, reason: 'Invalid action' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h2.service.adminOverride({ jobId: 'job_1', admin: ADMIN, action: 'waive_fee', reason: 'x' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h2.service.adminOverride({
        jobId: 'job_1',
        companyId: 'comp_other',
        admin: ADMIN,
        action: 'waive_fee',
        reason: 'Cross tenant attempt',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(policyAudits(h2.audit, 'delivery.policy.admin_override')).toHaveLength(beforeAuditCount);
  });
});

describe('RTO case schema/index parity + job edgeCase field (Chunk 2.8)', () => {
  it('keeps rtocases schema collection/indexes in sync with manifest and adds job.edgeCase', () => {
    const specs = buildDeliveryCollectionSpecs({});
    const expected = specs.find((spec) => spec.name === 'rtocases')!;
    expect(expected).toBeTruthy();
    expect(RtoCaseSchema.get('collection')).toBe('rtocases');
    const actual = new Map<string, any>();
    for (const [key, opts] of RtoCaseSchema.indexes()) {
      if (opts?.name) actual.set(opts.name, { key, unique: Boolean(opts.unique) });
    }
    for (const index of expected.indexes) {
      expect(actual.get(index.name)).toEqual({ key: index.key, unique: Boolean(index.unique) });
    }
    expect(expected.indexes.find((index) => index.name === 'ux_rtocases_rto_id')).toMatchObject({
      unique: true,
      key: { rtoId: 1 },
    });
    expect(expected.indexes.find((index) => index.name === 'ix_rtocases_job_status')).toMatchObject({
      key: { jobId: 1, status: 1 },
    });
    expect(DeliveryJobSchema.path('edgeCase')).toBeTruthy();
  });
});
