import 'reflect-metadata';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { WaveDispatchService } from './wave-dispatch.service';
import {
  DEFAULT_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION,
  buildOfferSnapshot,
  effectiveDispatchBatchSize,
  evaluateBackhaulEligibility,
  getWaveDefinition,
  resolveBackhaulCustomerConfirmation,
  resolveWaveAtElapsed,
  resolveWaveDispatchPolicy,
} from './wave-dispatch-policy';
import { buildCandidateBucketFilter } from './rider-matching-score';
import { isValidDeliveryTransition } from '../jobs/delivery-job-state';

const T0 = new Date('2026-12-19T10:00:00.000Z');
const T1_MIN = new Date(T0.getTime() + 60_000);
const PICKUP = { lat: 12.9716, lng: 77.5946 };

function offsetMs(base: Date, ms: number): Date {
  return new Date(base.getTime() + ms);
}

function offsetSec(base: Date, seconds: number): Date {
  return new Date(base.getTime() + seconds * 1000);
}

// ---------------------------------------------------------------------------
// Pure policy, snapshot, backhaul and bucket filter tests
// ---------------------------------------------------------------------------

describe('wave dispatch policy, offer snapshot and backhaul rules (Chunk 3.4)', () => {
  it('resolves default waves, env overrides, clamps, effective batch size and wave boundaries', () => {
    const defaults = resolveWaveDispatchPolicy({});
    expect(defaults.mode).toBe('sequential');
    expect(defaults.offerTtlSeconds).toBe(15);
    expect(defaults.microBatchSize).toBe(2);
    expect(defaults.maxCandidates).toBe(100);
    expect(defaults.allowBackhaul).toBe(false);
    expect(defaults.backhaulMaxDistanceKm).toBe(0.5);
    expect(defaults.backhaulMaxEtaMin).toBe(2);
    expect(defaults.backhaulRequireCustomerConfirmation).toBe(
      DEFAULT_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION,
    );
    expect(defaults.waves).toEqual([
      { wave: 1, startSec: 0, endSec: 15, radiusKm: 2, maxEtaMin: 8, maxOffers: 3 },
      { wave: 2, startSec: 15, endSec: 35, radiusKm: 5, maxEtaMin: 20, maxOffers: 3 },
      { wave: 3, startSec: 35, endSec: 60, radiusKm: 10, maxEtaMin: 40, maxOffers: 3 },
    ]);
    expect(effectiveDispatchBatchSize(defaults)).toBe(1);
    expect(effectiveDispatchBatchSize({ ...defaults, mode: 'micro_batch', microBatchSize: 2 })).toBe(2);
    expect(effectiveDispatchBatchSize({ ...defaults, mode: 'micro_batch', microBatchSize: 3 })).toBe(3);
    expect(effectiveDispatchBatchSize({ ...defaults, mode: 'sequential', microBatchSize: 3 })).toBe(1);

    const overridden = resolveWaveDispatchPolicy({
      DELIVERY_DISPATCH_MODE: 'micro_batch',
      DELIVERY_DISPATCH_OFFER_TTL_SECONDS: '25',
      DELIVERY_DISPATCH_MICRO_BATCH_SIZE: '3',
      DELIVERY_DISPATCH_MAX_CANDIDATES: '50',
      DELIVERY_DISPATCH_WAVE1_END_SECONDS: '10',
      DELIVERY_DISPATCH_WAVE2_END_SECONDS: '25',
      DELIVERY_DISPATCH_WAVE3_END_SECONDS: '40',
      DELIVERY_BATCHING_ENABLED: 'true',
      DELIVERY_CHAIN_MAX_DISTANCE_KM: '0.8',
      DELIVERY_CHAIN_MAX_ETA_MIN: '3',
      DELIVERY_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION: 'false',
    });
    expect(overridden).toMatchObject({
      mode: 'micro_batch',
      offerTtlSeconds: 25,
      microBatchSize: 3,
      maxCandidates: 50,
      allowBackhaul: true,
      backhaulMaxDistanceKm: 0.8,
      backhaulMaxEtaMin: 3,
      backhaulRequireCustomerConfirmation: false,
    });
    expect(overridden.waves.map((w) => [w.wave, w.startSec, w.endSec])).toEqual([
      [1, 0, 10],
      [2, 10, 25],
      [3, 25, 40],
    ]);

    const clamped = resolveWaveDispatchPolicy({
      DELIVERY_DISPATCH_MODE: 'nonsense',
      DELIVERY_DISPATCH_OFFER_TTL_SECONDS: '1',
      DELIVERY_DISPATCH_MICRO_BATCH_SIZE: '9',
      DELIVERY_DISPATCH_MAX_CANDIDATES: '0',
      DELIVERY_DISPATCH_WAVE1_END_SECONDS: '1',
      DELIVERY_DISPATCH_WAVE2_END_SECONDS: '2',
      DELIVERY_DISPATCH_WAVE3_END_SECONDS: '3',
    });
    expect(clamped.mode).toBe('sequential');
    expect(clamped.offerTtlSeconds).toBe(3);
    expect(clamped.microBatchSize).toBe(3);
    expect(clamped.maxCandidates).toBe(1);
    expect(clamped.waves.map((w) => w.endSec)).toEqual([5, 6, 7]);

    const high = resolveWaveDispatchPolicy({
      DELIVERY_DISPATCH_OFFER_TTL_SECONDS: '999',
      DELIVERY_DISPATCH_MAX_CANDIDATES: '9999',
      DELIVERY_DISPATCH_MICRO_BATCH_SIZE: '1',
    });
    expect(high.offerTtlSeconds).toBe(120);
    expect(high.maxCandidates).toBe(500);
    expect(high.microBatchSize).toBe(2);

    const custom = resolveWaveDispatchPolicy(
      {},
      {
        mode: 'micro_batch',
        microBatchSize: 9,
        offerTtlSeconds: 999,
        allowBackhaul: true,
        backhaulMaxDistanceKm: 99,
        backhaulMaxEtaMin: -5,
        waves: [
          { wave: 1, radiusKm: 3, maxEtaMin: 10, maxOffers: 1 },
          { wave: 2, radiusKm: 0.01, maxEtaMin: 999, maxOffers: 99 },
          { wave: 3, radiusKm: 20, maxEtaMin: 60, maxOffers: 4 },
        ],
      },
    );
    expect(custom.mode).toBe('micro_batch');
    expect(custom.microBatchSize).toBe(3);
    expect(custom.offerTtlSeconds).toBe(120);
    expect(custom.backhaulMaxDistanceKm).toBe(5);
    expect(custom.backhaulMaxEtaMin).toBe(0.5);
    expect(custom.waves[0]).toMatchObject({ radiusKm: 3, maxEtaMin: 10, maxOffers: 1 });
    expect(custom.waves[1]).toMatchObject({ radiusKm: 0.05, maxEtaMin: 240, maxOffers: 10 });
    expect(custom.waves[2]).toMatchObject({ radiusKm: 20, maxEtaMin: 60, maxOffers: 4 });

    expect(getWaveDefinition(defaults, 2)).toMatchObject({ wave: 2, radiusKm: 5 });
    expect(getWaveDefinition(defaults, 9)).toBeNull();
    expect(resolveWaveAtElapsed(0, defaults)).toMatchObject({ wave: { wave: 1 }, elapsedSec: 0 });
    expect(resolveWaveAtElapsed(-5, defaults)).toMatchObject({ wave: { wave: 1 }, elapsedSec: 0 });
    expect(resolveWaveAtElapsed(14.999, defaults).wave?.wave).toBe(1);
    expect(resolveWaveAtElapsed(15, defaults).wave?.wave).toBe(2);
    expect(resolveWaveAtElapsed(34.999, defaults).wave?.wave).toBe(2);
    expect(resolveWaveAtElapsed(35, defaults).wave?.wave).toBe(3);
    expect(resolveWaveAtElapsed(59.999, defaults).wave?.wave).toBe(3);
    expect(resolveWaveAtElapsed(60, defaults).wave).toBeNull();
    expect(resolveWaveAtElapsed(120, defaults)).toMatchObject({ wave: null, elapsedSec: 120 });
    expect(resolveWaveAtElapsed(Number.NaN, defaults)).toMatchObject({ wave: { wave: 1 }, elapsedSec: 0 });

    const bucket = buildCandidateBucketFilter({
      companyId: 'comp_a',
      pickupLocation: PICKUP,
      radiusKm: 2,
      now: T0,
      env: {},
      allowBatching: true,
    });
    expect(bucket.filter.status).toEqual({ $in: ['ONLINE', 'IDLE', 'BUSY'] });
  });

  it('builds a sanitized upfront offer snapshot without full addresses, contacts or tracking secrets', () => {
    const job = makeJob();
    const snapshot = buildOfferSnapshot(job, {
      expiresAt: offsetSec(T0, 15),
      wave: 2,
      offerTtlSeconds: 15,
      eta: { toPickupMin: 4.5, distanceKm: 1.8, approximate: true, source: 'haversine-fallback' },
      backhaul: true,
    });
    expect(snapshot).toEqual({
      pickupArea: {
        locality: 'Indiranagar',
        city: 'Bengaluru',
        pincode: '560038',
        zoneId: 'zone_blr',
        approxGeo: { lat: 12.97, lng: 77.59 },
      },
      dropArea: {
        locality: 'Koramangala',
        city: 'Bengaluru',
        pincode: '560034',
        approxGeo: { lat: 12.94, lng: 77.62 },
      },
      pickupZoneId: 'zone_blr',
      dropZoneId: null,
      vehicleClass: '2W',
      roadKm: 6.5,
      roadDistanceApproximate: false,
      durationMin: 22,
      weightKg: 2,
      volumeCbm: 0.003,
      itemCategory: 'small_parcel',
      parcelFlags: { fragile: true, coldChain: false, loadingHelp: false },
      fare: 245.44,
      earnings: 183.04,
      paymentMode: 'prepaid',
      pickupSlotAt: '2026-12-19T10:30:00.000Z',
      wave: 2,
      offerTtlSeconds: 15,
      expiresAt: offsetSec(T0, 15).toISOString(),
      etaToPickupMin: 4.5,
      roadDistanceFromRiderKm: 1.8,
      etaApproximate: true,
      etaSource: 'haversine-fallback',
      backhaul: true,
    });
    const serialized = JSON.stringify(snapshot);
    for (const secret of [
      '12 100ft road',
      '99 80ft road',
      'Asha',
      'Ravi',
      '9876543210',
      '9123456780',
      'secret note',
      'drop secret',
      'secret-token',
      'tokenHash',
      'customerContact',
      'contactPhone',
      'line1',
      'notes',
    ]) {
      expect(serialized).not.toContain(secret);
    }

    // Honest nulls (never fabricated 0 fares/earnings/distances) when data is missing.
    const minimal = buildOfferSnapshot({
      pickup: { locality: 'Whitefield', zoneId: 'zone_wf' },
      drop: { pincode: '560066', zoneId: 'zone_wf' },
      parcel: { weightKg: 1.5 },
      vehicleClass: '2W',
    });
    expect(minimal).toMatchObject({
      pickupZoneId: 'zone_wf',
      dropZoneId: 'zone_wf',
      pickupArea: { locality: 'Whitefield', zoneId: 'zone_wf', approxGeo: null },
      dropArea: { pincode: '560066', zoneId: 'zone_wf', approxGeo: null },
      roadKm: null,
      fare: null,
      earnings: null,
      itemCategory: null,
      volumeCbm: null,
      durationMin: null,
      paymentMode: null,
      pickupSlotAt: null,
      expiresAt: null,
      etaToPickupMin: null,
      etaApproximate: false,
      etaSource: null,
      backhaul: false,
    });
    expect(minimal.weightKg).toBe(1.5);
    expect(() => buildOfferSnapshot(null as any)).toThrow(BadRequestException);
  });

  it('evaluates every backhaul/chained dispatch rule deterministically', () => {
    const assignment = {
      assignmentId: 'asg_active',
      jobId: 'job_active',
      riderId: 'rider_busy',
      status: 'in_transit',
      isActive: true,
      leaseToken: 'lease_ok',
      leaseExpiresAt: offsetMs(T0, 60_000),
    };
    const baseInput = {
      activeAssignment: assignment,
      distanceToDropKm: 0.4,
      etaToDropMin: 1.5,
      parcelWeightKg: 2,
      parcelVolumeCbm: 0.003,
      capacityKg: 25,
      capacityCbm: 0.2,
      customerConfirmed: true,
      now: T0,
    };
    const options = {
      enabled: true,
      maxDistanceKm: 0.5,
      maxEtaMin: 2,
      requireCustomerConfirmation: true,
      now: T0,
    };
    const ok = evaluateBackhaulEligibility(baseInput, options);
    expect(ok.eligible).toBe(true);
    expect(ok.reasonCodes).toEqual([]);
    expect(ok.checks).toEqual({
      enabled: true,
      activeAssignmentNearCompletion: true,
      leaseValid: true,
      distance: true,
      eta: true,
      capacityWeight: true,
      capacityVolume: true,
      customerConfirmed: true,
    });
    expect(ok.policy).toMatchObject({
      enabled: true,
      maxDistanceKm: 0.5,
      maxEtaMin: 2,
      requireCustomerConfirmation: true,
      checkCapacity: true,
    });

    // Boundaries: exact 0.5 km / 2 min / exact capacity pass.
    const exact = evaluateBackhaulEligibility(
      {
        ...baseInput,
        activeAssignment: { ...assignment, status: 'arrived_drop', leaseExpiresAt: offsetMs(T0, 1) },
        distanceToDropKm: 0.5,
        etaToDropMin: 2,
        capacityKg: 2,
        capacityCbm: 0.003,
      },
      options,
    );
    expect(exact.eligible).toBe(true);

    // Disabled / no assignment / not near completion.
    expect(evaluateBackhaulEligibility(baseInput, { ...options, enabled: false }).reasonCodes).toContain(
      'BACKHAUL_DISABLED',
    );
    const none = evaluateBackhaulEligibility({ ...baseInput, activeAssignment: null }, options);
    expect(none.eligible).toBe(false);
    expect(none.reasonCodes).toEqual(
      expect.arrayContaining(['BACKHAUL_NO_ACTIVE_ASSIGNMENT', 'BACKHAUL_LEASE_INVALID']),
    );
    const early = evaluateBackhaulEligibility(
      { ...baseInput, activeAssignment: { ...assignment, status: 'assigned' } },
      options,
    );
    expect(early.reasonCodes).toContain('BACKHAUL_ACTIVE_JOB_NOT_NEAR_COMPLETION');

    // Lease rules: missing token, revoked, expired exactly now / missing expiry passes.
    for (const leasePatch of [
      { leaseToken: undefined },
      { leaseToken: '' },
      { leaseRevokedAt: T0 },
      { leaseExpiresAt: T0 },
      { leaseExpiresAt: offsetMs(T0, -1) },
    ]) {
      const result = evaluateBackhaulEligibility(
        { ...baseInput, activeAssignment: { ...assignment, ...leasePatch } },
        options,
      );
      expect(result.reasonCodes).toContain('BACKHAUL_LEASE_INVALID');
      expect(result.checks.leaseValid).toBe(false);
    }
    expect(
      evaluateBackhaulEligibility(
        { ...baseInput, activeAssignment: { ...assignment, leaseExpiresAt: undefined } },
        options,
      ).eligible,
    ).toBe(true);

    // Distance / ETA missing or over.
    expect(
      evaluateBackhaulEligibility({ ...baseInput, distanceToDropKm: 0.51 }, options).reasonCodes,
    ).toContain('BACKHAUL_DISTANCE_EXCEEDED');
    expect(
      evaluateBackhaulEligibility({ ...baseInput, distanceToDropKm: null }, options).reasonCodes,
    ).toContain('BACKHAUL_DISTANCE_EXCEEDED');
    expect(
      evaluateBackhaulEligibility({ ...baseInput, etaToDropMin: 2.01 }, options).reasonCodes,
    ).toContain('BACKHAUL_ETA_EXCEEDED');
    expect(
      evaluateBackhaulEligibility({ ...baseInput, etaToDropMin: -1 }, options).reasonCodes,
    ).toContain('BACKHAUL_ETA_EXCEEDED');

    // Capacity checks (weight and volume; missing capacity fails closed unless skipped).
    const overWeight = evaluateBackhaulEligibility({ ...baseInput, capacityKg: 1.99 }, options);
    expect(overWeight.reasonCodes).toContain('BACKHAUL_CAPACITY_WEIGHT_EXCEEDED');
    const overVolume = evaluateBackhaulEligibility({ ...baseInput, capacityCbm: 0.002 }, options);
    expect(overVolume.reasonCodes).toContain('BACKHAUL_CAPACITY_VOLUME_EXCEEDED');
    const missingCap = evaluateBackhaulEligibility(
      { ...baseInput, capacityKg: undefined, capacityCbm: undefined },
      options,
    );
    expect(missingCap.reasonCodes).toEqual(
      expect.arrayContaining(['BACKHAUL_CAPACITY_WEIGHT_EXCEEDED', 'BACKHAUL_CAPACITY_VOLUME_EXCEEDED']),
    );
    expect(evaluateBackhaulEligibility({ ...baseInput, capacityKg: undefined }, { ...options, checkCapacity: false }).eligible).toBe(
      true,
    );
    expect(
      evaluateBackhaulEligibility(
        { ...baseInput, parcelWeightKg: 0, parcelVolumeCbm: 0, capacityKg: undefined, capacityCbm: undefined },
        options,
      ).eligible,
    ).toBe(true);

    // Customer confirmation rules.
    const unconfirmed = evaluateBackhaulEligibility({ ...baseInput, customerConfirmed: false }, options);
    expect(unconfirmed.reasonCodes).toEqual(['BACKHAUL_CUSTOMER_NOT_CONFIRMED']);
    expect(
      evaluateBackhaulEligibility(
        { ...baseInput, customerConfirmed: false },
        { ...options, requireCustomerConfirmation: false },
      ).eligible,
    ).toBe(true);
    expect(resolveBackhaulCustomerConfirmation({ backhaulCustomerConfirmed: true })).toBe(true);
    expect(resolveBackhaulCustomerConfirmation({ backhaul: { customerConfirmed: true } })).toBe(true);
    expect(resolveBackhaulCustomerConfirmation({ edgeCase: { backhaulCustomerConfirmed: true } })).toBe(true);
    expect(resolveBackhaulCustomerConfirmation({ edgeCase: {} })).toBe(false);
    expect(resolveBackhaulCustomerConfirmation(null)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Service harness (fake clock via explicit `now`, in-memory models/state)
// ---------------------------------------------------------------------------

function cloneDoc(doc: any): any {
  if (!doc || typeof doc !== 'object') return doc;
  const copy: Record<string, any> = { ...doc };
  return copy;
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

function matchesValue(actual: any, expected: any): boolean {
  if (expected instanceof Date) {
    const a = actual instanceof Date ? actual : new Date(actual);
    return Number.isFinite(a.getTime()) && a.getTime() === expected.getTime();
  }
  if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
    if (Array.isArray(expected.$in)) {
      if (Array.isArray(actual)) return actual.some((item) => expected.$in.some((v: any) => String(v) === String(item)));
      return expected.$in.some((value: any) => matchesValue(actual, value));
    }
    if (expected.$lte !== undefined) {
      const a = toComparable(actual);
      const b = toComparable(expected.$lte);
      return a !== null && b !== null && a <= b;
    }
    if (expected.$gte !== undefined) {
      const a = toComparable(actual);
      const b = toComparable(expected.$gte);
      return a !== null && b !== null && a >= b;
    }
    if (expected.$gt !== undefined) {
      const a = toComparable(actual);
      const b = toComparable(expected.$gt);
      return a !== null && b !== null && a > b;
    }
    return false;
  }
  if (typeof actual === 'number' || typeof expected === 'number') return Number(actual) === Number(expected);
  if (typeof actual === 'boolean' || typeof expected === 'boolean') return Boolean(actual) === Boolean(expected);
  return String(actual) === String(expected);
}

function matchesFilter(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter ?? {})) {
    if (!matchesValue(doc?.[key], expected)) return false;
  }
  return true;
}

class FakeModel {
  docs: any[];
  findFilters: any[] = [];
  findOneFilters: any[] = [];

  constructor(docs: any[] = []) {
    this.docs = docs.map((doc) => cloneDoc(doc));
  }

  find(filter: Record<string, any>) {
    this.findFilters.push(filter);
    const rows = this.docs.filter((doc) => matchesFilter(doc, filter)).map((doc) => cloneDoc(doc));
    return { lean: async () => rows };
  }

  findOne(filter: Record<string, any>) {
    this.findOneFilters.push(filter);
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    return { lean: async () => (doc ? cloneDoc(doc) : null) };
  }

  async create(input: any) {
    const doc = cloneDoc(input);
    this.docs.push(doc);
    return cloneDoc(doc);
  }

  async findOneAndUpdate(filter: Record<string, any>, update: Record<string, any>) {
    const doc = this.docs.find((row) => matchesFilter(row, filter));
    if (!doc) return null;
    for (const [key, value] of Object.entries(update.$set ?? {})) doc[key] = value;
    for (const key of Object.keys(update.$unset ?? {})) delete doc[key];
    for (const [key, value] of Object.entries(update.$inc ?? {})) {
      doc[key] = Number(doc[key] ?? 0) + Number(value);
    }
    return cloneDoc(doc);
  }
}

class FakeJobStateService {
  jobs = new Map<string, any>();
  transitionCalls: any[] = [];
  updateDispatchCalls: any[] = [];

  constructor(jobs: any[]) {
    for (const job of jobs) this.jobs.set(String(job.jobId), cloneDoc(job));
  }

  async getJob(jobId: string, companyId?: string) {
    const job = this.jobs.get(String(jobId));
    if (!job || (companyId && String(job.companyId) !== String(companyId))) {
      throw new NotFoundException('Delivery job not found');
    }
    return cloneDoc(job);
  }

  async transitionJob(input: any) {
    const job = this.jobs.get(String(input.jobId));
    if (!job) throw new NotFoundException('Delivery job not found');
    if (input.companyId && String(job.companyId) !== String(input.companyId)) {
      throw new NotFoundException('Delivery job not found');
    }
    if (input.from !== undefined && String(job.status) !== String(input.from)) {
      throw new ConflictException(`Invalid transition from ${job.status}`);
    }
    if (!isValidDeliveryTransition(String(job.status) as any, String(input.to) as any)) {
      throw new ConflictException(`Invalid transition from ${job.status} to ${input.to}`);
    }
    job.status = input.to;
    job.version = Number(job.version ?? 0) + 1;
    job.updatedAt = input.now ?? new Date();
    this.transitionCalls.push({ ...input });
    this.jobs.set(String(input.jobId), job);
    return cloneDoc(job);
  }

  async updateDispatch(input: any) {
    const job = this.jobs.get(String(input.jobId));
    if (!job) throw new NotFoundException('Delivery job not found');
    if (input.companyId && String(job.companyId) !== String(input.companyId)) {
      throw new NotFoundException('Delivery job not found');
    }
    job.dispatch = cloneDoc(input.dispatch);
    job.updatedAt = input.now ?? new Date();
    this.updateDispatchCalls.push({ ...input, dispatch: cloneDoc(input.dispatch) });
    return cloneDoc(job);
  }
}

function makeJob(overrides: Record<string, any> = {}): any {
  return {
    jobId: 'job_1',
    jobNumber: 'DEL-20261219-ABC12',
    companyId: 'comp_a',
    status: 'booked',
    pickup: {
      locality: 'Indiranagar',
      city: 'Bengaluru',
      pincode: '560038',
      line1: '12 100ft road',
      contactName: 'Asha',
      contactPhone: '9876543210',
      notes: 'secret note',
      geo: { lat: 12.9716, lng: 77.5946 },
    },
    drop: {
      locality: 'Koramangala',
      city: 'Bengaluru',
      pincode: '560034',
      line1: '99 80ft road',
      contactName: 'Ravi',
      contactPhone: '9123456780',
      notes: 'drop secret',
      geo: { lat: 12.9352, lng: 77.6245 },
    },
    parcel: { weightKg: 2, volumeCbm: 0.003, category: 'small_parcel', fragile: true },
    vehicleClass: '2W',
    schedule: { pickupSlotAt: '2026-12-19T10:30:00.000Z' },
    pricingSnapshot: {
      distanceKm: 6.5,
      durationMin: 22,
      total: 245.44,
      payoutPreview: 183.04,
      approximate: false,
      pricingRuleSnapshot: { zoneId: 'zone_blr' },
    },
    payment: { mode: 'prepaid', amount: 245.44 },
    customerContact: { name: 'Asha', phone: '9876543210' },
    tracking: { tokenHash: 'hash', token: 'secret-token' },
    assignment: {},
    edgeCase: {},
    dispatch: {},
    version: 0,
    ...overrides,
  };
}

function rankedRow(riderId: string, overrides: Record<string, any> = {}): any {
  const distanceKm = overrides.distanceKm ?? 1;
  const etaToPickupMin = overrides.etaToPickupMin ?? 4;
  const score = overrides.score ?? 80;
  const approximate = overrides.approximate === true;
  const source = overrides.source ?? 'test-routing';
  return {
    riderId,
    score,
    rawScore: score,
    penaltyTotal: 0,
    penalties: {
      staleLocation: 0,
      recentCancellation: 0,
      activeWarnings: 0,
      recentCancellations: 0,
      activeWarningsCount: 0,
      staleLocationFlag: false,
    },
    components: {
      roadEtaToPickup: 0.8,
      headingAlignment: 1,
      capacityFit: 0.9,
      rating: 0.9,
      acceptanceRate: 0.9,
      completionRate: 0.95,
      subscriptionPriority: 1,
      idleFairness: 0.5,
      zoneFamiliarity: 0.8,
    },
    weightedContributions: { roadEtaToPickup: 24 },
    baseWeights: { roadEtaToPickup: 30 },
    weights: { roadEtaToPickup: 30 },
    weightTotal: 95,
    planPriorityWeight: 5,
    eta: { toPickupMin: etaToPickupMin, distanceKm, approximate, source },
    warnings: [],
    tieBreaker: {
      score,
      etaToPickupMin,
      rating: 0.9,
      idleFairness: 0.5,
      zoneFamiliarity: 0.8,
      riderId,
    },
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
      const codes = this.excludedByRider.get(riderId);
      if (codes) {
        excluded.push({ riderId, reasonCodes: codes });
        continue;
      }
      ranked.push({ ...(this.rankedByRider.get(riderId) ?? rankedRow(riderId)), riderId });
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

function makeHarness(
  jobOverrides: Record<string, any> = {},
  options: {
    bucketIds?: string[];
    ranked?: Record<string, any>;
    excluded?: Record<string, string[]>;
    offers?: any[];
    assignments?: any[];
    availabilities?: any[];
    jobs?: any[];
    audit?: any;
    fraud?: any;
    deliveryMetrics?: any;
  } = {},
) {
  const job = makeJob(jobOverrides);
  const state = new FakeJobStateService([job, ...(options.jobs ?? [])]);
  const matching = new FakeMatchingService();
  matching.bucketIds = options.bucketIds ?? Object.keys(options.ranked ?? {});
  for (const [riderId, row] of Object.entries(options.ranked ?? {})) {
    matching.rankedByRider.set(riderId, row);
  }
  for (const [riderId, codes] of Object.entries(options.excluded ?? {})) {
    matching.excludedByRider.set(riderId, codes);
  }
  const offers = new FakeModel(options.offers ?? []);
  const assignments = new FakeModel(options.assignments ?? []);
  const availabilities = new FakeModel(options.availabilities ?? []);
  const audit = options.audit ?? { write: jest.fn(async () => undefined) };
  const service = new WaveDispatchService(
    matching as any,
    state as any,
    offers as any,
    assignments as any,
    availabilities as any,
    audit as any,
    options.fraud,
    options.deliveryMetrics,
  );
  return { service, matching, state, offers, assignments, availabilities, audit, job };
}

function makeAvailability(riderId: string, overrides: Record<string, any> = {}): any {
  return {
    riderId,
    companyId: 'comp_a',
    status: 'ONLINE',
    acceptingJobs: true,
    lastHeartbeatAt: offsetSec(T0, -2),
    lastLocationAt: offsetSec(T0, -2),
    lat: 12.9716,
    lng: 77.5946,
    geo: { type: 'Point', coordinates: [77.5946, 12.9716] },
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Sequential dispatch, decline cooldown, TTL/waves and micro-batch
// ---------------------------------------------------------------------------

describe('WaveDispatchService sequential offers, decline cooldown and duplicates (Chunk 3.4)', () => {
  it('starts from booked with one top-ranked wave-1 offer, upfront snapshot and no duplicate offers on ticks', async () => {
    const h = makeHarness(
      {},
      {
        bucketIds: ['rider_b', 'rider_a', 'rider_c'],
        ranked: {
          rider_a: rankedRow('rider_a', { score: 90, distanceKm: 0.8, etaToPickupMin: 4 }),
          rider_b: rankedRow('rider_b', { score: 92, distanceKm: 0.6, etaToPickupMin: 3 }),
          rider_c: rankedRow('rider_c', { score: 80, distanceKm: 1.2, etaToPickupMin: 5 }),
        },
      },
    );
    const result = await h.service.startDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: T0,
      env: {},
    });
    expect(h.state.transitionCalls).toHaveLength(1);
    expect(h.state.transitionCalls[0]).toMatchObject({
      jobId: 'job_1',
      companyId: 'comp_a',
      from: 'booked',
      to: 'searching_rider',
      reason: 'dispatch_started',
    });
    expect(result).toMatchObject({
      jobId: 'job_1',
      companyId: 'comp_a',
      status: 'searching_rider',
      wave: 1,
      elapsedSec: 0,
      exhausted: false,
      skipped: false,
      expiredOffers: [],
      dispatchedOffers: [expect.objectContaining({ riderId: 'rider_b', wave: 1 })],
      activeOffers: [expect.objectContaining({ riderId: 'rider_b', wave: 1 })],
    });
    expect(result.dispatchedOffers).toHaveLength(1);
    const offer = result.dispatchedOffers[0];
    expect(offer).toMatchObject({
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'rider_b',
      wave: 1,
      status: 'sent',
      score: 92,
      version: 0,
    });
    expect(offer.offerId).toMatch(/^off_/);
    expect(offer.sentAt.getTime()).toBe(T0.getTime());
    expect(offer.expiresAt.getTime()).toBe(offsetSec(T0, 15).getTime());
    expect(offer.scoreBreakdown).toMatchObject({
      score: 92,
      components: expect.objectContaining({ roadEtaToPickup: 0.8 }),
      eta: expect.objectContaining({ toPickupMin: 3, distanceKm: 0.6 }),
    });
    expect(offer.offerSnapshot).toMatchObject({
      pickupArea: {
        locality: 'Indiranagar',
        city: 'Bengaluru',
        pincode: '560038',
        zoneId: 'zone_blr',
        approxGeo: { lat: 12.97, lng: 77.59 },
      },
      dropArea: {
        locality: 'Koramangala',
        city: 'Bengaluru',
        pincode: '560034',
        approxGeo: { lat: 12.94, lng: 77.62 },
      },
      roadKm: 6.5,
      weightKg: 2,
      itemCategory: 'small_parcel',
      fare: 245.44,
      earnings: 183.04,
      wave: 1,
      offerTtlSeconds: 15,
      expiresAt: offsetSec(T0, 15).toISOString(),
      etaToPickupMin: 3,
      roadDistanceFromRiderKm: 0.6,
      etaApproximate: false,
      etaSource: 'test-routing',
      backhaul: false,
    });
    expect(JSON.stringify(offer.offerSnapshot)).not.toContain('9876543210');
    expect(JSON.stringify(offer.offerSnapshot)).not.toContain('12 100ft road');

    // Bucket/ranking call contract.
    expect(h.matching.bucketCalls).toHaveLength(1);
    expect(h.matching.bucketCalls[0].job).toMatchObject({
      jobId: 'job_1',
      companyId: 'comp_a',
      wave: 1,
      pickupLocation: PICKUP,
      pickupZoneId: 'zone_blr',
    });
    expect(h.matching.bucketCalls[0].options).toMatchObject({
      radiusKm: 2,
      limit: 100,
      now: T0,
      allowBatching: false,
    });
    expect(h.matching.rankCalls).toHaveLength(1);
    expect(h.matching.rankCalls[0]).toMatchObject({
      riderIds: ['rider_b', 'rider_a', 'rider_c'],
      options: {
        now: T0,
        allowBatching: false,
        chainMaxDistanceKm: 0.5,
        chainMaxEtaMin: 2,
      },
      metricsById: {},
    });
    expect(h.matching.rankCalls[0].job.wave).toBe(1);

    // Dispatch metadata persisted and audits written.
    const savedJob = h.state.jobs.get('job_1');
    expect(savedJob.dispatch).toMatchObject({
      startedAt: T0,
      lastTickAt: T0,
      wave: 1,
      offersIssued: 1,
      redispatchCount: 0,
      backhaulOffersIssued: 0,
    });
    expect(h.audit.write.mock.calls.map((call: any[]) => call[0].action)).toEqual(
      expect.arrayContaining(['delivery.dispatch.started', 'delivery.offer.sent']),
    );
    expect(h.offers.docs).toHaveLength(1);

    // Repeated advance/start while offer is open produces no duplicate or extra offer.
    const early = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 5),
      env: {},
    });
    expect(early.dispatchedOffers).toEqual([]);
    expect(early.activeOffers.map((o: any) => o.riderId)).toEqual(['rider_b']);
    expect(early.wave).toBe(1);
    const resumed = await h.service.startDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 6),
      env: {},
    });
    expect(resumed.dispatchedOffers).toEqual([]);
    expect(h.offers.docs).toHaveLength(1);
    expect(h.matching.rankCalls).toHaveLength(1);
    expect(h.state.transitionCalls).toHaveLength(1);
  });

  it('auto re-dispatches after decline to next ranked rider in same wave, enforces cooldown and wave offer cap, then expands at 15s', async () => {
    const h = makeHarness(
      {},
      {
        bucketIds: ['r1', 'r2', 'r3', 'r4'],
        ranked: {
          r1: rankedRow('r1', { score: 95, distanceKm: 0.5, etaToPickupMin: 3 }),
          r2: rankedRow('r2', { score: 90, distanceKm: 0.7, etaToPickupMin: 4 }),
          r3: rankedRow('r3', { score: 85, distanceKm: 0.9, etaToPickupMin: 5 }),
          // Within wave-2 window only (3.5 km / 12 min).
          r4: rankedRow('r4', { score: 80, distanceKm: 3.5, etaToPickupMin: 12 }),
        },
      },
    );
    const first = await h.service.startDispatch({ companyId: 'comp_a', jobId: 'job_1', now: T0, env: {} });
    expect(first.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['r1']);

    const d1 = await h.service.declineOffer({
      offerId: first.dispatchedOffers[0].offerId,
      riderId: 'r1',
      reason: 'too_far',
      note: 'outside my route',
      now: offsetSec(T0, 2),
      env: {},
    });
    expect(d1.offer).toMatchObject({
      riderId: 'r1',
      status: 'declined',
      declineReason: 'too_far',
      declineNote: 'outside my route',
      version: 1,
    });
    expect(d1.offer.respondedAt.getTime()).toBe(offsetSec(T0, 2).getTime());
    expect(d1.redispatch?.wave).toBe(1);
    expect(d1.redispatch?.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['r2']);
    expect(d1.redispatch?.dispatchedOffers[0].expiresAt.getTime()).toBe(offsetSec(T0, 2 + 15).getTime());
    expect(d1.redispatch?.alreadyOffered).toEqual([
      expect.objectContaining({
        riderId: 'r1',
        status: 'declined',
        reasonCode: 'DECLINED_SAME_JOB_COOLDOWN',
      }),
    ]);

    // Decline r2 -> r3, decline r3 -> wave-1 cap of 3 reached, r4 is not offered early.
    const d2 = await h.service.declineOffer({
      offerId: d1.redispatch!.dispatchedOffers[0].offerId,
      riderId: 'r2',
      reason: 'vehicle_issue',
      now: offsetSec(T0, 4),
      env: {},
    });
    expect(d2.redispatch?.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['r3']);
    const d3 = await h.service.declineOffer({
      offerId: d2.redispatch!.dispatchedOffers[0].offerId,
      riderId: 'r3',
      reason: 'personal',
      now: offsetSec(T0, 6),
      env: {},
    });
    expect(d3.redispatch).toMatchObject({ wave: 1, dispatchedOffers: [], activeOffers: [] });
    expect(d3.redispatch?.alreadyOffered).toEqual([]);
    expect(h.offers.docs.map((o: any) => [o.riderId, o.wave, o.status])).toEqual([
      ['r1', 1, 'declined'],
      ['r2', 1, 'declined'],
      ['r3', 1, 'declined'],
    ]);
    const earlyTick = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 14.999),
      env: {},
    });
    expect(earlyTick.wave).toBe(1);
    expect(earlyTick.dispatchedOffers).toEqual([]);

    // At exactly 15s wave 2 opens; riders r1-r3 stay in same-job cooldown and r4 gets the only offer.
    const wave2 = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 15),
      env: {},
    });
    expect(wave2.wave).toBe(2);
    expect(wave2.elapsedSec).toBe(15);
    expect(h.matching.rankCalls[h.matching.rankCalls.length - 1].riderIds).toEqual(['r4']);
    expect(wave2.dispatchedOffers).toHaveLength(1);
    expect(wave2.dispatchedOffers[0]).toMatchObject({
      riderId: 'r4',
      wave: 2,
      expiresAt: offsetSec(T0, 30),
      offerSnapshot: expect.objectContaining({ wave: 2 }),
    });
    expect(wave2.alreadyOffered).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ riderId: 'r1', reasonCode: 'DECLINED_SAME_JOB_COOLDOWN' }),
        expect.objectContaining({ riderId: 'r2', reasonCode: 'DECLINED_SAME_JOB_COOLDOWN' }),
        expect.objectContaining({ riderId: 'r3', reasonCode: 'DECLINED_SAME_JOB_COOLDOWN' }),
      ]),
    );
    expect(h.offers.docs).toHaveLength(4);
    expect(h.audit.write.mock.calls.map((c: any[]) => c[0].action)).toEqual(
      expect.arrayContaining(['delivery.offer.declined', 'delivery.dispatch.wave_escalated', 'delivery.offer.sent']),
    );
  });

  it('expires offers at exact TTL, escalates waves 1->2->3 and transitions exhausted jobs to no_rider_found at 60s', async () => {
    const h = makeHarness(
      {},
      {
        bucketIds: ['r_near', 'r_mid', 'r_far'],
        ranked: {
          r_near: rankedRow('r_near', { score: 90, distanceKm: 1, etaToPickupMin: 4 }),
          r_mid: rankedRow('r_mid', { score: 88, distanceKm: 3.5, etaToPickupMin: 10 }),
          r_far: rankedRow('r_far', { score: 86, distanceKm: 8, etaToPickupMin: 25 }),
        },
      },
    );
    const start = await h.service.startDispatch({ companyId: 'comp_a', jobId: 'job_1', now: T0, env: {} });
    expect(start.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['r_near']);
    const offer1 = start.dispatchedOffers[0];
    expect(offer1.expiresAt).toEqual(offsetSec(T0, 15));

    // Just before TTL the offer is still active, no new offer.
    const before = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 14.999),
      env: {},
    });
    expect(before.dispatchedOffers).toEqual([]);
    expect(before.expiredOffers).toEqual([]);
    expect(before.activeOffers.map((o: any) => o.riderId)).toEqual(['r_near']);

    // At exactly expiresAt: offer expires (server clock <=), wave 2 starts and r_mid gets the offer.
    const at15 = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 15),
      env: {},
    });
    expect(at15.expiredOffers).toHaveLength(1);
    expect(at15.expiredOffers[0]).toMatchObject({
      offerId: offer1.offerId,
      status: 'expired',
      expiredAt: offsetSec(T0, 15),
    });
    expect(at15.wave).toBe(2);
    expect(at15.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['r_mid']);
    expect(at15.waveFiltered).toEqual([
      { riderId: 'r_far', reasonCodes: ['WAVE_DISTANCE_EXCEEDED', 'WAVE_ETA_EXCEEDED'] },
    ]);
    const offer2 = at15.dispatchedOffers[0];
    expect(offer2.expiresAt).toEqual(offsetSec(T0, 30));

    // Expired r_near stays excluded and r_far still outside wave 2 at 30s; no new offer.
    const at30 = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 30),
      env: {},
    });
    expect(at30.expiredOffers.map((o: any) => o.offerId)).toEqual([offer2.offerId]);
    expect(at30.dispatchedOffers).toEqual([]);
    expect(at30.alreadyOffered).toContainEqual(
      expect.objectContaining({ riderId: 'r_near', reasonCode: 'EXPIRED_SAME_JOB_COOLDOWN' }),
    );

    // At 35s wave 3 opens; r_far (8 km / 25 min) is now within 10 km / 40 min.
    const at35 = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 35),
      env: {},
    });
    expect(at35.wave).toBe(3);
    expect(at35.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['r_far']);
    const offer3 = at35.dispatchedOffers[0];
    expect(offer3.expiresAt).toEqual(offsetSec(T0, 50));

    // At 50s wave-3 offer expires; still inside wave-3 window, no candidates remain.
    const at50 = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 50),
      env: {},
    });
    expect(at50.expiredOffers.map((o: any) => o.offerId)).toEqual([offer3.offerId]);
    expect(at50.dispatchedOffers).toEqual([]);
    expect(at50.exhausted).toBe(false);

    // At exactly 60s wave windows end and job transitions to no_rider_found.
    const at60 = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 60),
      env: {},
    });
    expect(at60).toMatchObject({
      status: 'no_rider_found',
      wave: null,
      exhausted: true,
      skipped: false,
      dispatchedOffers: [],
      activeOffers: [],
    });
    const saved = h.state.jobs.get('job_1');
    expect(saved.status).toBe('no_rider_found');
    expect(saved.dispatch).toMatchObject({
      lastReason: 'WAVE_EXHAUSTED',
      offersIssued: 3,
    });
    expect(saved.dispatch.exhaustedAt).toEqual(offsetSec(T0, 60));
    expect(h.audit.write.mock.calls.map((c: any[]) => c[0].action)).toEqual(
      expect.arrayContaining([
        'delivery.offer.expired',
        'delivery.dispatch.wave_escalated',
        'delivery.dispatch.exhausted',
      ]),
    );
  });

  it('waits for an open wave-3 offer TTL beyond 60s before marking no_rider_found', async () => {
    const activeOffer = {
      offerId: 'off_late',
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'r_late',
      status: 'sent',
      wave: 3,
      score: 80,
      expiresAt: offsetSec(T0, 63),
      sentAt: offsetSec(T0, 48),
      offerSnapshot: {},
      version: 0,
    };
    const h = makeHarness(
      {
        status: 'searching_rider',
        dispatch: {
          startedAt: T0,
          lastTickAt: offsetSec(T0, 48),
          wave: 3,
          waveStartedAt: offsetSec(T0, 35),
          offersIssued: 1,
          redispatchCount: 0,
          backhaulOffersIssued: 0,
        },
      },
      { bucketIds: [], offers: [activeOffer] },
    );
    const at60 = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 60),
      env: {},
    });
    expect(at60.exhausted).toBe(false);
    expect(at60.status).toBe('searching_rider');
    expect(at60.activeOffers.map((o: any) => o.riderId)).toEqual(['r_late']);
    expect(h.state.jobs.get('job_1').status).toBe('searching_rider');

    const at63 = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 63),
      env: {},
    });
    expect(at63.expiredOffers).toHaveLength(1);
    expect(at63.exhausted).toBe(true);
    expect(at63.status).toBe('no_rider_found');
  });

  it('supports micro-batch 2-3 with first-commit semantics and caps offers per wave', async () => {
    const h = makeHarness(
      {},
      {
        bucketIds: ['r1', 'r2', 'r3', 'r4'],
        ranked: {
          r1: rankedRow('r1', { score: 95 }),
          r2: rankedRow('r2', { score: 90 }),
          r3: rankedRow('r3', { score: 85 }),
          r4: rankedRow('r4', { score: 80 }),
        },
      },
    );
    const policy = { mode: 'micro_batch' as const, microBatchSize: 2 };
    const start = await h.service.startDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: T0,
      env: {},
      policy,
    });
    expect(start.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['r1', 'r2']);
    expect(start.dispatchedOffers.every((o: any) => o.wave === 1)).toBe(true);
    expect(start.activeOffers).toHaveLength(2);

    // No top-up while both slots are active.
    const tick = await h.service.advanceDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: offsetSec(T0, 2),
      env: {},
      policy,
    });
    expect(tick.dispatchedOffers).toEqual([]);

    // Decline one -> top up with third candidate (wave-1 cap 3 total).
    const declined = await h.service.declineOffer({
      offerId: start.dispatchedOffers[0].offerId,
      riderId: 'r1',
      reason: 'too_far',
      now: offsetSec(T0, 3),
      env: {},
      policy,
    });
    expect(declined.redispatch?.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['r3']);
    expect(declined.offer.status).toBe('declined');
    expect(declined.redispatch?.activeOffers.map((o: any) => o.riderId).sort()).toEqual(['r2', 'r3']);

    // Wave-1 cap already reached (r1, r2, r3 offered): declining r2 does not add r4.
    const declined2 = await h.service.declineOffer({
      offerId: start.dispatchedOffers[1].offerId,
      riderId: 'r2',
      reason: 'vehicle_issue',
      now: offsetSec(T0, 4),
      env: {},
      policy,
    });
    expect(declined2.redispatch?.dispatchedOffers).toEqual([]);
    expect(declined2.redispatch?.activeOffers.map((o: any) => o.riderId)).toEqual(['r3']);
    expect(h.offers.docs.map((o: any) => o.riderId)).toEqual(['r1', 'r2', 'r3']);

    // Micro-batch size 3 sends three simultaneously (still capped at 3 per wave).
    const h3 = makeHarness(
      {},
      {
        bucketIds: ['a', 'b', 'c', 'd'],
        ranked: {
          a: rankedRow('a', { score: 99 }),
          b: rankedRow('b', { score: 98 }),
          c: rankedRow('c', { score: 97 }),
          d: rankedRow('d', { score: 96 }),
        },
      },
    );
    const start3 = await h3.service.startDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: T0,
      env: {},
      policy: { mode: 'micro_batch', microBatchSize: 3 },
    });
    expect(start3.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['a', 'b', 'c']);
    expect(start3.dispatchedOffers).toHaveLength(3);

    // Sequential mode ignores microBatchSize and sends top-1 only.
    const hSeq = makeHarness(
      {},
      {
        bucketIds: ['a', 'b', 'c'],
        ranked: {
          a: rankedRow('a', { score: 99 }),
          b: rankedRow('b', { score: 98 }),
          c: rankedRow('c', { score: 97 }),
        },
      },
    );
    const startSeq = await hSeq.service.startDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: T0,
      env: {},
      policy: { mode: 'sequential', microBatchSize: 3 },
    });
    expect(startSeq.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['a']);
  });

  it('restarts from no_rider_found with redispatchCount increment and excludes previously offered riders', async () => {
    const oldOffer = {
      offerId: 'off_old',
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'r1',
      status: 'declined',
      wave: 3,
      expiresAt: offsetSec(T0, -10),
      sentAt: offsetSec(T0, -30),
      offerSnapshot: {},
      version: 1,
    };
    const h = makeHarness(
      {
        status: 'no_rider_found',
        dispatch: {
          startedAt: offsetSec(T0, -120),
          lastTickAt: offsetSec(T0, -60),
          wave: 3,
          waveStartedAt: offsetSec(T0, -85),
          offersIssued: 1,
          redispatchCount: 1,
          backhaulOffersIssued: 0,
          exhaustedAt: offsetSec(T0, -60),
          lastReason: 'WAVE_EXHAUSTED',
        },
      },
      {
        bucketIds: ['r1', 'r2'],
        ranked: {
          r1: rankedRow('r1', { score: 95 }),
          r2: rankedRow('r2', { score: 80 }),
        },
        offers: [oldOffer],
      },
    );
    const restarted = await h.service.startDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: T0,
      env: {},
    });
    expect(h.state.transitionCalls[0]).toMatchObject({
      from: 'no_rider_found',
      to: 'searching_rider',
      reason: 'redispatch_started',
    });
    expect(restarted).toMatchObject({
      status: 'searching_rider',
      wave: 1,
      elapsedSec: 0,
      exhausted: false,
    });
    expect(restarted.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['r2']);
    expect(restarted.alreadyOffered).toEqual([
      expect.objectContaining({ riderId: 'r1', reasonCode: 'DECLINED_SAME_JOB_COOLDOWN' }),
    ]);
    expect(h.state.jobs.get('job_1').dispatch).toMatchObject({
      startedAt: T0,
      wave: 1,
      redispatchCount: 2,
      offersIssued: 1,
    });
    expect(h.state.jobs.get('job_1').dispatch.exhaustedAt).toBeUndefined();
    expect(h.offers.docs).toHaveLength(2);
    expect(h.audit.write.mock.calls.map((c: any[]) => c[0].action)).toContain(
      'delivery.dispatch.redispatch_started',
    );
  });
});

// ---------------------------------------------------------------------------
// Offer lifecycle edges, cancel/cancelOpen, sweep and backhaul integration
// ---------------------------------------------------------------------------

describe('WaveDispatchService offer lifecycle, guards and backhaul integration (Chunk 3.4)', () => {
  it('validates decline input/ownership/server-clock expiry and rejects non-open offers', async () => {
    const baseOffer = (overrides: Record<string, any>) => ({
      offerId: 'off_base',
      companyId: 'comp_a',
      jobId: 'job_1',
      riderId: 'r1',
      status: 'sent',
      wave: 1,
      score: 80,
      expiresAt: offsetSec(T0, 60),
      sentAt: T0,
      offerSnapshot: {},
      version: 0,
      ...overrides,
    });
    const h = makeHarness(
      { status: 'searching_rider' },
      {
        offers: [
          baseOffer({ offerId: 'off_open' }),
          baseOffer({ offerId: 'off_exp', expiresAt: offsetSec(T0, 10) }),
          baseOffer({ offerId: 'off_declined', status: 'declined' }),
        ],
      },
    );
    await expect(
      h.service.declineOffer({
        offerId: 'off_open',
        riderId: 'r1',
        reason: 'not_a_reason' as any,
        now: T0,
        env: {},
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.declineOffer({
        offerId: 'off_open',
        riderId: 'r2',
        reason: 'too_far',
        now: T0,
        env: {},
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.declineOffer({ offerId: 'missing', riderId: 'r1', reason: 'too_far', now: T0, env: {} }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      h.service.declineOffer({
        offerId: 'off_declined',
        riderId: 'r1',
        reason: 'too_far',
        now: T0,
        env: {},
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'OFFER_NOT_OPEN', status: 'declined' }),
    });

    // At exactly expiresAt server time decides: expiry wins and is persisted.
    await expect(
      h.service.declineOffer({
        offerId: 'off_exp',
        riderId: 'r1',
        reason: 'too_far',
        now: offsetSec(T0, 10),
        env: {},
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'OFFER_EXPIRED' }),
    });
    const expired = h.offers.docs.find((o: any) => o.offerId === 'off_exp');
    expect(expired).toMatchObject({ status: 'expired', expiredAt: offsetSec(T0, 10) });
    expect(expired.respondedAt).toBeUndefined();
    expect(h.audit.write.mock.calls.map((c: any[]) => c[0].action)).toContain('delivery.offer.expired');
  });

  it('cancels open offers with auto re-dispatch and cancels sibling offers without dispatching', async () => {
    const h = makeHarness(
      {},
      {
        bucketIds: ['r1', 'r2'],
        ranked: {
          r1: rankedRow('r1', { score: 95 }),
          r2: rankedRow('r2', { score: 80 }),
        },
      },
    );
    const start = await h.service.startDispatch({ companyId: 'comp_a', jobId: 'job_1', now: T0, env: {} });
    const offer1 = start.dispatchedOffers[0];
    const cancelled = await h.service.cancelOffer({
      offerId: offer1.offerId,
      companyId: 'comp_a',
      reason: 'rider_cancelled',
      now: offsetSec(T0, 2),
      env: {},
    });
    expect(cancelled.offer).toMatchObject({
      offerId: offer1.offerId,
      status: 'cancelled',
      cancelledAt: offsetSec(T0, 2),
      cancelReason: 'rider_cancelled',
      version: 1,
    });
    expect(cancelled.redispatch?.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['r2']);

    // Cancelling an already cancelled/non-open offer rejects.
    await expect(
      h.service.cancelOffer({ offerId: offer1.offerId, now: offsetSec(T0, 3), env: {} }),
    ).rejects.toMatchObject({ status: 409, response: expect.objectContaining({ code: 'OFFER_NOT_OPEN' }) });

    // Sibling cancellation seam for Chunk 3.5: cancels remaining open offer, does not re-dispatch.
    const sibling = await h.service.cancelOpenOffersForJob({
      companyId: 'comp_a',
      jobId: 'job_1',
      reason: 'accepted_other_offer',
      now: offsetSec(T0, 4),
    });
    expect(sibling.cancelled).toHaveLength(1);
    expect(sibling.cancelled[0]).toMatchObject({
      riderId: 'r2',
      status: 'cancelled',
      cancelReason: 'accepted_other_offer',
    });
    expect(h.offers.docs.filter((o: any) => o.status === 'sent')).toHaveLength(0);
    expect(h.offers.docs).toHaveLength(2);
    expect(h.audit.write.mock.calls.map((c: any[]) => c[0].action)).toEqual(
      expect.arrayContaining(['delivery.offer.cancelled', 'delivery.offer.sent']),
    );
  });

  it('sweeps lapsed offers via expireOffers with tenant filtering and no touch of non-sent/future offers', async () => {
    const h = makeHarness(
      { status: 'searching_rider' },
      {
        offers: [
          {
            offerId: 'off_due',
            companyId: 'comp_a',
            jobId: 'job_1',
            riderId: 'r1',
            status: 'sent',
            wave: 1,
            expiresAt: offsetSec(T0, 10),
            sentAt: T0,
          },
          {
            offerId: 'off_future',
            companyId: 'comp_a',
            jobId: 'job_1',
            riderId: 'r2',
            status: 'sent',
            wave: 1,
            expiresAt: offsetSec(T0, 20),
            sentAt: T0,
          },
          {
            offerId: 'off_other_tenant',
            companyId: 'comp_b',
            jobId: 'job_2',
            riderId: 'r3',
            status: 'sent',
            wave: 1,
            expiresAt: offsetSec(T0, 5),
            sentAt: T0,
          },
          {
            offerId: 'off_declined',
            companyId: 'comp_a',
            jobId: 'job_1',
            riderId: 'r4',
            status: 'declined',
            wave: 1,
            expiresAt: offsetSec(T0, 5),
            sentAt: T0,
          },
        ],
      },
    );
    const sweep = await h.service.expireOffers({ now: offsetSec(T0, 10), companyId: 'comp_a' });
    expect(sweep.count).toBe(1);
    expect(sweep.jobIds).toEqual(['job_1']);
    expect(sweep.expired[0]).toMatchObject({
      offerId: 'off_due',
      status: 'expired',
      expiredAt: offsetSec(T0, 10),
    });
    expect(h.offers.docs.find((o: any) => o.offerId === 'off_future').status).toBe('sent');
    expect(h.offers.docs.find((o: any) => o.offerId === 'off_other_tenant').status).toBe('sent');
    expect(h.offers.docs.find((o: any) => o.offerId === 'off_declined').status).toBe('declined');
    expect(sweep.now).toBe(offsetSec(T0, 10).toISOString());

    const allTenants = await h.service.expireOffers({ now: offsetSec(T0, 20) });
    expect(allTenants.count).toBe(2);
    expect(allTenants.expired.map((o: any) => o.offerId).sort()).toEqual(['off_future', 'off_other_tenant']);
  });

  it('skips non-searching jobs on advance and prevents startDispatch on already-assigned jobs', async () => {
    const h = makeHarness({ status: 'rider_assigned' });
    const tick = await h.service.advanceDispatch({ companyId: 'comp_a', jobId: 'job_1', now: T0, env: {} });
    expect(tick).toMatchObject({
      status: 'rider_assigned',
      skipped: true,
      skipReason: 'JOB_NOT_SEARCHING',
      exhausted: false,
      dispatchedOffers: [],
    });
    await expect(
      h.service.startDispatch({ companyId: 'comp_a', jobId: 'job_1', now: T0, env: {} }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'JOB_NOT_DISPATCHABLE', status: 'rider_assigned' }),
    });
    await expect(
      h.service.advanceDispatch({ companyId: '', jobId: 'job_1', now: T0, env: {} }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.advanceDispatch({ companyId: 'comp_a', jobId: 'missing', now: T0, env: {} }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('includes busy backhaul candidates only with explicit batching, valid lease, near drop and customer confirmation, passing chain metrics to the gate', async () => {
    const activeJob = makeJob({
      jobId: 'job_active',
      status: 'in_transit',
      drop: { locality: 'Indiranagar', city: 'Bengaluru', pincode: '560038', geo: { lat: 12.9717, lng: 77.5947 } },
    });
    const busyOkAssignment = {
      assignmentId: 'asg_ok',
      companyId: 'comp_a',
      jobId: 'job_active',
      riderId: 'rider_busy_ok',
      status: 'in_transit',
      isActive: true,
      leaseToken: 'lease_ok',
      leaseIssuedAt: T0,
      leaseExpiresAt: offsetMs(T0, 120_000),
    };
    const busyNoLeaseAssignment = {
      assignmentId: 'asg_nolease',
      companyId: 'comp_a',
      jobId: 'job_active',
      riderId: 'rider_busy_nolease',
      status: 'arrived_drop',
      isActive: true,
      leaseExpiresAt: offsetMs(T0, 120_000),
    };
    const farActiveJob = makeJob({
      jobId: 'job_far',
      status: 'in_transit',
      drop: { locality: 'Electronic City', city: 'Bengaluru', pincode: '560100', geo: { lat: 12.8452, lng: 77.6602 } },
    });
    const busyFarAssignment = {
      assignmentId: 'asg_far',
      companyId: 'comp_a',
      jobId: 'job_far',
      riderId: 'rider_busy_far',
      status: 'in_transit',
      isActive: true,
      leaseToken: 'lease_far',
      leaseExpiresAt: offsetMs(T0, 120_000),
    };
    const availabilities = [
      makeAvailability('rider_free', { status: 'ONLINE' }),
      makeAvailability('rider_busy_ok', {
        status: 'BUSY',
        geo: { type: 'Point', coordinates: [77.5949, 12.972] },
        lat: 12.972,
        lng: 77.5949,
      }),
      makeAvailability('rider_busy_nolease', { status: 'BUSY' }),
      makeAvailability('rider_busy_far', { status: 'BUSY' }),
    ];
    const options = {
      bucketIds: ['rider_busy_ok', 'rider_busy_nolease', 'rider_busy_far', 'rider_free'],
      ranked: {
        rider_busy_ok: rankedRow('rider_busy_ok', { score: 99, distanceKm: 0.1, etaToPickupMin: 1 }),
        rider_busy_nolease: rankedRow('rider_busy_nolease', { score: 98 }),
        rider_busy_far: rankedRow('rider_busy_far', { score: 97 }),
        rider_free: rankedRow('rider_free', { score: 80, distanceKm: 1, etaToPickupMin: 4 }),
      },
      assignments: [busyOkAssignment, busyNoLeaseAssignment, busyFarAssignment],
      availabilities,
      jobs: [activeJob, farActiveJob],
    };
    const h = makeHarness(
      { edgeCase: { backhaulCustomerConfirmed: true } },
      options,
    );
    const policy = {
      mode: 'micro_batch' as const,
      microBatchSize: 2,
      allowBackhaul: true,
      backhaulRequireCustomerConfirmation: true,
    };
    const result = await h.service.startDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: T0,
      env: {},
      policy,
    });
    expect(h.matching.bucketCalls[0].options.allowBatching).toBe(true);
    expect(result.backhaulExcluded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          riderId: 'rider_busy_nolease',
          reasonCodes: expect.arrayContaining(['BACKHAUL_LEASE_INVALID']),
        }),
        expect.objectContaining({
          riderId: 'rider_busy_far',
          reasonCodes: expect.arrayContaining(['BACKHAUL_DISTANCE_EXCEEDED', 'BACKHAUL_ETA_EXCEEDED']),
        }),
      ]),
    );
    expect(result.dispatchedOffers.map((o: any) => o.riderId).sort()).toEqual([
      'rider_busy_ok',
      'rider_free',
    ]);
    const busyOffer = result.dispatchedOffers.find((o: any) => o.riderId === 'rider_busy_ok');
    const freeOffer = result.dispatchedOffers.find((o: any) => o.riderId === 'rider_free');
    expect(busyOffer.offerSnapshot.backhaul).toBe(true);
    expect(freeOffer.offerSnapshot.backhaul).toBe(false);

    // Chain metrics are passed only for the eligible busy candidate, with batching + chain policy.
    const rankCall = h.matching.rankCalls[0];
    expect(rankCall.options).toMatchObject({
      allowBatching: true,
      chainMaxDistanceKm: 0.5,
      chainMaxEtaMin: 2,
    });
    expect(Object.keys(rankCall.metricsById)).toEqual(['rider_busy_ok']);
    expect(rankCall.metricsById.rider_busy_ok.chainDistanceToDropKm).toBeGreaterThan(0);
    expect(rankCall.metricsById.rider_busy_ok.chainDistanceToDropKm).toBeLessThanOrEqual(0.5);
    expect(rankCall.metricsById.rider_busy_ok.chainEtaToDropMin).toBeGreaterThan(0);
    expect(rankCall.metricsById.rider_busy_ok.chainEtaToDropMin).toBeLessThanOrEqual(2);
    expect(rankCall.riderIds.sort()).toEqual(['rider_busy_ok', 'rider_free']);
    expect(h.state.jobs.get('job_1').dispatch.backhaulOffersIssued).toBe(1);

    // Without customer confirmation, busy candidates are excluded while the free rider still gets an offer.
    const hUnconfirmed = makeHarness({ edgeCase: {} }, options);
    const unconfirmed = await hUnconfirmed.service.startDispatch({
      companyId: 'comp_a',
      jobId: 'job_1',
      now: T0,
      env: {},
      policy,
    });
    expect(unconfirmed.backhaulExcluded).toContainEqual({
      riderId: 'rider_busy_ok',
      reasonCodes: ['BACKHAUL_CUSTOMER_NOT_CONFIRMED'],
    });
    expect(unconfirmed.dispatchedOffers.map((o: any) => o.riderId)).toEqual(['rider_free']);
    expect(unconfirmed.dispatchedOffers[0].offerSnapshot.backhaul).toBe(false);
    expect(unconfirmed.alreadyOffered).toEqual([]);
  });
});

describe('wave dispatch decline fraud evidence hook (Chunk 7.4)', () => {
  it('forwards declined offers to FraudAbuseService and never blocks the decline on evidence failures', async () => {
    const recordOfferDecline = jest.fn(async () => ({ action: 'none' }));
    const h = makeHarness(
      {},
      {
        bucketIds: ['r1'],
        ranked: { r1: rankedRow('r1', { score: 95, distanceKm: 0.5, etaToPickupMin: 3 }) },
        fraud: { recordOfferDecline },
      },
    );
    const start = await h.service.startDispatch({ companyId: 'comp_a', jobId: 'job_1', now: T0, env: {} });
    const offer = start.dispatchedOffers[0];
    const declined = await h.service.declineOffer({
      offerId: offer.offerId,
      riderId: 'r1',
      reason: 'too_far',
      now: offsetSec(T0, 2),
      env: {},
    });
    expect(declined.offer.status).toBe('declined');
    expect(recordOfferDecline).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        riderId: 'r1',
        offerId: offer.offerId,
        jobId: 'job_1',
        reason: 'too_far',
        now: offsetSec(T0, 2),
      }),
    );

    const failing = makeHarness(
      {},
      {
        bucketIds: ['r1'],
        ranked: { r1: rankedRow('r1', { score: 95, distanceKm: 0.5, etaToPickupMin: 3 }) },
        fraud: { recordOfferDecline: jest.fn(async () => { throw new Error('fraud store offline'); }) },
      },
    );
    const start2 = await failing.service.startDispatch({ companyId: 'comp_a', jobId: 'job_1', now: T0, env: {} });
    const declined2 = await failing.service.declineOffer({
      offerId: start2.dispatchedOffers[0].offerId,
      riderId: 'r1',
      reason: 'too_far',
      now: offsetSec(T0, 2),
      env: {},
    });
    expect(declined2.offer.status).toBe('declined');
  });

  it('emits offer sent/declined and first-offer latency metrics', async () => {
    const deliveryMetrics = { inc: jest.fn(), observe: jest.fn(), setGauge: jest.fn() };
    const h = makeHarness(
      { createdAt: new Date(T0.getTime() - 4000) },
      {
        bucketIds: ['r1'],
        ranked: { r1: rankedRow('r1', { score: 95, distanceKm: 0.5, etaToPickupMin: 3 }) },
        deliveryMetrics,
      },
    );
    const start = await h.service.startDispatch({ companyId: 'comp_a', jobId: 'job_1', now: T0, env: {} });
    expect(start.dispatchedOffers).toHaveLength(1);
    expect(deliveryMetrics.inc).toHaveBeenCalledWith(
      'delivery_dispatch_offers_total',
      { event: 'sent' },
      1,
    );
    expect(deliveryMetrics.observe).toHaveBeenCalledWith(
      'delivery_dispatch_time_to_first_offer_ms',
      4000,
    );
    await h.service.declineOffer({
      offerId: start.dispatchedOffers[0].offerId,
      riderId: 'r1',
      reason: 'too_far',
      now: offsetSec(T0, 2),
      env: {},
    });
    expect(deliveryMetrics.inc).toHaveBeenCalledWith('delivery_dispatch_offers_total', {
      event: 'declined',
    });
  });
});
