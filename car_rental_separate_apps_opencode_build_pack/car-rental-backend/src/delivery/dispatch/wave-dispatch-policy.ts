import { BadRequestException } from '@nestjs/common';
import { resolveRiderEligibilityPolicy } from '../riders/rider-eligibility';
import { extractLatLng, type LatLngPoint } from './rider-matching-score';

/**
 * Wave dispatch + offer lifecycle policy (Chunk 3.4, Plan Section 7.3).
 *
 * Pure, deterministic helpers for:
 *  - wave windows (default wave 1 0-15s @ 2 km / 8 min, wave 2 15-35s @ 5 km
 *    / 20 min, wave 3 35-60s @ 10 km / 40 min), sequential vs micro-batch
 *    offer caps and offer TTL;
 *  - sanitized upfront offer snapshot (pickup/drop area only - never full
 *    customer address or phone, fare/earnings when present, parcel facts);
 *  - backhaul/chained dispatch rules (explicit batching opt-in, near-drop
 *    active job, valid lease, 500 m / 2 min, capacity and customer
 *    confirmation rules).
 */

export type DispatchMode = 'sequential' | 'micro_batch';

export interface WaveDefinition {
  wave: number;
  startSec: number;
  endSec: number;
  radiusKm: number;
  maxEtaMin: number;
  /** Maximum offers sent to riders from this wave for one dispatch cycle. */
  maxOffers: number;
}

export interface WaveDispatchPolicy {
  mode: DispatchMode;
  offerTtlSeconds: number;
  microBatchSize: number;
  maxCandidates: number;
  waves: WaveDefinition[];
  allowBackhaul: boolean;
  backhaulMaxDistanceKm: number;
  backhaulMaxEtaMin: number;
  backhaulRequireCustomerConfirmation: boolean;
}

export interface WaveDispatchPolicyOverrides {
  mode?: DispatchMode;
  offerTtlSeconds?: number;
  microBatchSize?: number;
  maxCandidates?: number;
  waves?: Array<Partial<Pick<WaveDefinition, 'radiusKm' | 'maxEtaMin' | 'maxOffers'>> & { wave: number }>;
  allowBackhaul?: boolean;
  backhaulMaxDistanceKm?: number;
  backhaulMaxEtaMin?: number;
  backhaulRequireCustomerConfirmation?: boolean;
}

export const DEFAULT_DISPATCH_MODE: DispatchMode = 'sequential';
export const DEFAULT_OFFER_TTL_SECONDS = 15;
export const MIN_OFFER_TTL_SECONDS = 3;
export const MAX_OFFER_TTL_SECONDS = 120;
export const DEFAULT_MICRO_BATCH_SIZE = 2;
export const MIN_MICRO_BATCH_SIZE = 2;
export const MAX_MICRO_BATCH_SIZE = 3;
export const DEFAULT_DISPATCH_MAX_CANDIDATES = 100;
export const MIN_DISPATCH_MAX_CANDIDATES = 1;
export const MAX_DISPATCH_MAX_CANDIDATES = 500;
export const DEFAULT_MAX_OFFERS_PER_WAVE = 3;
export const MIN_MAX_OFFERS_PER_WAVE = 1;
export const MAX_MAX_OFFERS_PER_WAVE = 10;

export const DEFAULT_WAVE_END_SECONDS = { 1: 15, 2: 35, 3: 60 } as const;
export const MIN_WAVE1_END_SECONDS = 5;
export const MAX_WAVE1_END_SECONDS = 300;
export const MIN_WAVE_WINDOW_SECONDS = 1;
export const MAX_WAVE_END_SECONDS = 900;

export const DEFAULT_BACKHAUL_MAX_DISTANCE_KM = 0.5;
export const MIN_BACKHAUL_MAX_DISTANCE_KM = 0.05;
export const MAX_BACKHAUL_MAX_DISTANCE_KM = 5;
export const DEFAULT_BACKHAUL_MAX_ETA_MIN = 2;
export const MIN_BACKHAUL_MAX_ETA_MIN = 0.5;
export const MAX_BACKHAUL_MAX_ETA_MIN = 30;
export const DEFAULT_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION = true;

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function parseEnvNumber(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseEnvBool(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const value = String(raw).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  return fallback;
}

function normalizeMode(raw: unknown): DispatchMode {
  const value = String(raw ?? '').trim().toLowerCase();
  return value === 'micro_batch' || value === 'micro-batch' ? 'micro_batch' : 'sequential';
}

function overrideOrEnvNumber(
  override: number | undefined,
  env: NodeJS.ProcessEnv,
  envKey: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw =
    override !== undefined && override !== null
      ? Number(override)
      : parseEnvNumber(env?.[envKey], fallback);
  if (!Number.isFinite(raw)) return clampNumber(fallback, min, max);
  return clampNumber(raw, min, max);
}

/** Resolve wave dispatch policy from env + explicit overrides (all clamped). */
export function resolveWaveDispatchPolicy(
  env: NodeJS.ProcessEnv = process.env,
  overrides: WaveDispatchPolicyOverrides = {},
): WaveDispatchPolicy {
  const eligibilityPolicy = resolveRiderEligibilityPolicy({ env });
  const wave1End = overrideOrEnvNumber(
    undefined,
    env,
    'DELIVERY_DISPATCH_WAVE1_END_SECONDS',
    DEFAULT_WAVE_END_SECONDS[1],
    MIN_WAVE1_END_SECONDS,
    MAX_WAVE1_END_SECONDS,
  );
  const wave2Raw = parseEnvNumber(
    env?.DELIVERY_DISPATCH_WAVE2_END_SECONDS,
    Math.max(DEFAULT_WAVE_END_SECONDS[2], wave1End + MIN_WAVE_WINDOW_SECONDS),
  );
  const wave2End = clampNumber(
    Math.max(wave2Raw, wave1End + MIN_WAVE_WINDOW_SECONDS),
    wave1End + MIN_WAVE_WINDOW_SECONDS,
    MAX_WAVE_END_SECONDS,
  );
  const wave3Raw = parseEnvNumber(
    env?.DELIVERY_DISPATCH_WAVE3_END_SECONDS,
    Math.max(DEFAULT_WAVE_END_SECONDS[3], wave2End + MIN_WAVE_WINDOW_SECONDS),
  );
  const wave3End = clampNumber(
    Math.max(wave3Raw, wave2End + MIN_WAVE_WINDOW_SECONDS),
    wave2End + MIN_WAVE_WINDOW_SECONDS,
    MAX_WAVE_END_SECONDS,
  );

  const defaultWaves: WaveDefinition[] = [
    {
      wave: 1,
      startSec: 0,
      endSec: wave1End,
      radiusKm: 2,
      maxEtaMin: 8,
      maxOffers: DEFAULT_MAX_OFFERS_PER_WAVE,
    },
    {
      wave: 2,
      startSec: wave1End,
      endSec: wave2End,
      radiusKm: 5,
      maxEtaMin: 20,
      maxOffers: DEFAULT_MAX_OFFERS_PER_WAVE,
    },
    {
      wave: 3,
      startSec: wave2End,
      endSec: wave3End,
      radiusKm: 10,
      maxEtaMin: 40,
      maxOffers: DEFAULT_MAX_OFFERS_PER_WAVE,
    },
  ];

  if (Array.isArray(overrides.waves)) {
    for (const patch of overrides.waves) {
      if (!patch || !Number.isFinite(Number(patch.wave))) continue;
      const target = defaultWaves.find((wave) => wave.wave === Number(patch.wave));
      if (!target) continue;
      if (patch.radiusKm !== undefined) {
        target.radiusKm = clampNumber(Number(patch.radiusKm), 0.05, 50);
      }
      if (patch.maxEtaMin !== undefined) {
        target.maxEtaMin = clampNumber(Number(patch.maxEtaMin), 0.5, 240);
      }
      if (patch.maxOffers !== undefined) {
        target.maxOffers = clampNumber(
          Math.trunc(Number(patch.maxOffers)),
          MIN_MAX_OFFERS_PER_WAVE,
          MAX_MAX_OFFERS_PER_WAVE,
        );
      }
    }
  }

  const mode =
    overrides.mode !== undefined
      ? normalizeMode(overrides.mode)
      : normalizeMode(env?.DELIVERY_DISPATCH_MODE);
  const offerTtlSeconds = overrideOrEnvNumber(
    overrides.offerTtlSeconds,
    env,
    'DELIVERY_DISPATCH_OFFER_TTL_SECONDS',
    DEFAULT_OFFER_TTL_SECONDS,
    MIN_OFFER_TTL_SECONDS,
    MAX_OFFER_TTL_SECONDS,
  );
  const microBatchSize = Math.trunc(
    overrideOrEnvNumber(
      overrides.microBatchSize,
      env,
      'DELIVERY_DISPATCH_MICRO_BATCH_SIZE',
      DEFAULT_MICRO_BATCH_SIZE,
      MIN_MICRO_BATCH_SIZE,
      MAX_MICRO_BATCH_SIZE,
    ),
  );
  const maxCandidates = Math.trunc(
    overrideOrEnvNumber(
      overrides.maxCandidates,
      env,
      'DELIVERY_DISPATCH_MAX_CANDIDATES',
      DEFAULT_DISPATCH_MAX_CANDIDATES,
      MIN_DISPATCH_MAX_CANDIDATES,
      MAX_DISPATCH_MAX_CANDIDATES,
    ),
  );
  const allowBackhaul =
    overrides.allowBackhaul !== undefined
      ? overrides.allowBackhaul === true
      : eligibilityPolicy.allowBatching;
  const backhaulMaxDistanceKm = clampNumber(
    overrides.backhaulMaxDistanceKm !== undefined
      ? Number(overrides.backhaulMaxDistanceKm)
      : eligibilityPolicy.chainMaxDistanceKm,
    MIN_BACKHAUL_MAX_DISTANCE_KM,
    MAX_BACKHAUL_MAX_DISTANCE_KM,
  );
  const backhaulMaxEtaMin = clampNumber(
    overrides.backhaulMaxEtaMin !== undefined
      ? Number(overrides.backhaulMaxEtaMin)
      : eligibilityPolicy.chainMaxEtaMin,
    MIN_BACKHAUL_MAX_ETA_MIN,
    MAX_BACKHAUL_MAX_ETA_MIN,
  );
  const backhaulRequireCustomerConfirmation =
    overrides.backhaulRequireCustomerConfirmation !== undefined
      ? overrides.backhaulRequireCustomerConfirmation === true
      : parseEnvBool(
          env?.DELIVERY_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION,
          DEFAULT_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION,
        );

  return {
    mode,
    offerTtlSeconds,
    microBatchSize,
    maxCandidates,
    waves: defaultWaves,
    allowBackhaul,
    backhaulMaxDistanceKm,
    backhaulMaxEtaMin,
    backhaulRequireCustomerConfirmation,
  };
}

export function effectiveDispatchBatchSize(policy: WaveDispatchPolicy): number {
  if (policy.mode !== 'micro_batch') return 1;
  return clampNumber(
    Math.trunc(Number(policy.microBatchSize) || DEFAULT_MICRO_BATCH_SIZE),
    MIN_MICRO_BATCH_SIZE,
    MAX_MICRO_BATCH_SIZE,
  );
}

export function getWaveDefinition(policy: WaveDispatchPolicy, wave: number): WaveDefinition | null {
  return policy.waves.find((entry) => entry.wave === Number(wave)) ?? null;
}

/** Resolve the active wave from elapsed dispatch seconds; null = exhausted. */
export function resolveWaveAtElapsed(
  elapsedSeconds: number,
  policy: WaveDispatchPolicy,
): { wave: WaveDefinition | null; elapsedSec: number } {
  const elapsed = Number.isFinite(Number(elapsedSeconds)) ? Math.max(0, Number(elapsedSeconds)) : 0;
  const wave =
    policy.waves.find((entry) => elapsed >= entry.startSec && elapsed < entry.endSec) ?? null;
  return { wave, elapsedSec: Math.round(elapsed * 1000) / 1000 };
}

// ---------------------------------------------------------------------------
// Upfront offer snapshot (no full address/phone before accept)
// ---------------------------------------------------------------------------

export interface OfferSnapshotOptions {
  expiresAt?: Date | null;
  wave?: number | null;
  offerTtlSeconds?: number | null;
  eta?: {
    toPickupMin?: number | null;
    distanceKm?: number | null;
    approximate?: boolean;
    source?: string | null;
  } | null;
  backhaul?: boolean;
}

export interface OfferAreaSnapshot {
  locality?: string;
  city?: string;
  pincode?: string;
  zoneId?: string | null;
  approxGeo: LatLngPoint | null;
}

function cleanString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function finiteNonNegative(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function isoOrNull(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function addressLatLng(address: any): LatLngPoint | null {
  if (!address || typeof address !== 'object') return null;
  return extractLatLng(address.geo) ?? extractLatLng(address.geoJson) ?? extractLatLng(address);
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function buildAreaSnapshot(address: any, zoneId: string | null): OfferAreaSnapshot {
  const src = address && typeof address === 'object' ? address : {};
  const loc = addressLatLng(src);
  const approxGeo = loc ? { lat: roundCoord(loc.lat), lng: roundCoord(loc.lng) } : null;
  const area: OfferAreaSnapshot = { approxGeo };
  const locality = cleanString(src.locality) ?? cleanString(src.area);
  const city = cleanString(src.city) ?? cleanString(src.canonicalCity);
  const pincode = cleanString(src.pincode);
  if (locality) area.locality = locality;
  if (city) area.city = city;
  if (pincode) area.pincode = pincode;
  if (zoneId || src.zoneId) area.zoneId = zoneId || String(src.zoneId);
  return area;
}

/**
 * Build the full upfront rider offer card snapshot. Deliberately copies ONLY
 * area-level address fields (locality/city/pincode + rounded approximate geo)
 * and never includes line1, notes, contact name/phone, customerContact,
 * tracking tokens or raw customer addresses.
 */
export function buildOfferSnapshot(job: any, options: OfferSnapshotOptions = {}): Record<string, any> {
  if (!job || typeof job !== 'object' || Array.isArray(job)) {
    throw new BadRequestException('job is required to build an offer snapshot');
  }
  const pricing = job.pricingSnapshot && typeof job.pricingSnapshot === 'object' ? job.pricingSnapshot : {};
  const parcel = job.parcel && typeof job.parcel === 'object' ? job.parcel : {};
  const payment = job.payment && typeof job.payment === 'object' ? job.payment : {};
  const schedule = job.schedule && typeof job.schedule === 'object' ? job.schedule : {};

  const pickupZoneId =
    cleanString(job.pickupZoneId) ??
    cleanString(job.pickup?.zoneId) ??
    cleanString(pricing.pickupZoneId) ??
    cleanString(pricing.pricingRuleSnapshot?.zoneId) ??
    null;
  const dropZoneId =
    cleanString(job.dropZoneId) ??
    cleanString(job.drop?.zoneId) ??
    cleanString(pricing.dropZoneId) ??
    null;

  const roadKm =
    finiteNonNegative(pricing.distanceKm) ??
    finiteNonNegative(pricing.roadDistanceKm) ??
    finiteNonNegative(job.roadDistanceKm) ??
    null;
  const fare =
    finiteNonNegative(pricing.total) ??
    finiteNonNegative(pricing.fare) ??
    finiteNonNegative(payment.amount) ??
    null;
  const earnings =
    finiteNonNegative(pricing.payoutPreview) ??
    finiteNonNegative(pricing.riderPayoutPreview) ??
    finiteNonNegative(pricing.riderEarnings) ??
    finiteNonNegative(job.riderEarnings) ??
    null;
  const expiresAtIso = options.expiresAt ? isoOrNull(options.expiresAt) : null;
  const eta = options.eta ?? null;

  return {
    pickupArea: buildAreaSnapshot(job.pickup, pickupZoneId),
    dropArea: buildAreaSnapshot(job.drop, dropZoneId),
    pickupZoneId,
    dropZoneId,
    vehicleClass: cleanString(job.vehicleClass) ?? null,
    roadKm,
    roadDistanceApproximate: pricing.approximate === true,
    durationMin: finiteNonNegative(pricing.durationMin),
    weightKg: finiteNonNegative(parcel.weightKg),
    volumeCbm: finiteNonNegative(parcel.volumeCbm),
    itemCategory: cleanString(parcel.category) ?? null,
    parcelFlags: {
      fragile: parcel.fragile === true,
      coldChain: parcel.coldChain === true,
      loadingHelp: parcel.loadingHelp === true,
    },
    fare,
    earnings,
    paymentMode: cleanString(payment.mode) ?? null,
    pickupSlotAt: isoOrNull(schedule.pickupSlotAt ?? job.pickupSlotAt),
    wave: options.wave ?? null,
    offerTtlSeconds: options.offerTtlSeconds ?? null,
    expiresAt: expiresAtIso,
    etaToPickupMin: eta ? finiteNonNegative(eta.toPickupMin) : null,
    roadDistanceFromRiderKm: eta ? finiteNonNegative(eta.distanceKm) : null,
    etaApproximate: eta ? Boolean(eta.approximate) : false,
    etaSource: eta ? cleanString(eta.source) ?? null : null,
    backhaul: options.backhaul === true,
  };
}

// ---------------------------------------------------------------------------
// Backhaul / chained dispatch rules (Section 7.3)
// ---------------------------------------------------------------------------

export const BACKHAUL_NEAR_COMPLETION_STATUSES = ['in_transit', 'arrived_drop'] as const;

export type BackhaulReasonCode =
  | 'BACKHAUL_DISABLED'
  | 'BACKHAUL_NO_ACTIVE_ASSIGNMENT'
  | 'BACKHAUL_ACTIVE_JOB_NOT_NEAR_COMPLETION'
  | 'BACKHAUL_LEASE_INVALID'
  | 'BACKHAUL_DISTANCE_EXCEEDED'
  | 'BACKHAUL_ETA_EXCEEDED'
  | 'BACKHAUL_CAPACITY_WEIGHT_EXCEEDED'
  | 'BACKHAUL_CAPACITY_VOLUME_EXCEEDED'
  | 'BACKHAUL_CUSTOMER_NOT_CONFIRMED';

export interface BackhaulEligibilityInput {
  activeAssignment?: Record<string, any> | null;
  distanceToDropKm?: number | null;
  etaToDropMin?: number | null;
  parcelWeightKg?: number | null;
  parcelVolumeCbm?: number | null;
  capacityKg?: number | null;
  capacityCbm?: number | null;
  customerConfirmed?: boolean;
  now?: Date;
}

export interface BackhaulEligibilityOptions {
  enabled?: boolean;
  maxDistanceKm?: number;
  maxEtaMin?: number;
  requireCustomerConfirmation?: boolean;
  /** Default true; the DB service relies on the hard eligibility gate for vehicle capacity. */
  checkCapacity?: boolean;
  now?: Date;
}

export interface BackhaulEligibilityResult {
  eligible: boolean;
  reasonCodes: BackhaulReasonCode[];
  checks: {
    enabled: boolean;
    activeAssignmentNearCompletion: boolean;
    leaseValid: boolean;
    distance: boolean;
    eta: boolean;
    capacityWeight: boolean;
    capacityVolume: boolean;
    customerConfirmed: boolean;
  };
  policy: {
    enabled: boolean;
    maxDistanceKm: number;
    maxEtaMin: number;
    requireCustomerConfirmation: boolean;
    checkCapacity: boolean;
  };
}

function parseDateValue(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Evaluate whether a rider who is already finishing another job can receive a
 * queued next job (backhaul / chained dispatch). All rules must pass:
 * explicit batching/backhaul opt-in, active assignment near completion
 * (`in_transit` / `arrived_drop`), valid unrevoked/unexpired lease, within
 * 500 m / 2 min of the active drop, capacity fit and customer confirmation
 * when required.
 */
export function evaluateBackhaulEligibility(
  input: BackhaulEligibilityInput,
  options: BackhaulEligibilityOptions = {},
): BackhaulEligibilityResult {
  const enabled = options.enabled === true;
  const maxDistanceKm = clampNumber(
    options.maxDistanceKm ?? DEFAULT_BACKHAUL_MAX_DISTANCE_KM,
    MIN_BACKHAUL_MAX_DISTANCE_KM,
    MAX_BACKHAUL_MAX_DISTANCE_KM,
  );
  const maxEtaMin = clampNumber(
    options.maxEtaMin ?? DEFAULT_BACKHAUL_MAX_ETA_MIN,
    MIN_BACKHAUL_MAX_ETA_MIN,
    MAX_BACKHAUL_MAX_ETA_MIN,
  );
  const requireCustomerConfirmation = options.requireCustomerConfirmation !== false;
  const checkCapacity = options.checkCapacity !== false;
  const now = options.now instanceof Date ? options.now : input.now instanceof Date ? input.now : new Date();

  const reasons: BackhaulReasonCode[] = [];
  const add = (code: BackhaulReasonCode) => {
    if (!reasons.includes(code)) reasons.push(code);
  };
  if (!enabled) add('BACKHAUL_DISABLED');

  const assignment = input?.activeAssignment && typeof input.activeAssignment === 'object' ? input.activeAssignment : null;
  const activeStatus = String(assignment?.status ?? '');
  const assignmentActive = Boolean(assignment) && assignment?.isActive !== false;
  const nearCompletion =
    assignmentActive && (BACKHAUL_NEAR_COMPLETION_STATUSES as readonly string[]).includes(activeStatus);
  if (!assignmentActive) {
    add('BACKHAUL_NO_ACTIVE_ASSIGNMENT');
  } else if (!nearCompletion) {
    add('BACKHAUL_ACTIVE_JOB_NOT_NEAR_COMPLETION');
  }

  let leaseValid = false;
  if (assignmentActive) {
    const token = cleanString(assignment?.leaseToken);
    const revokedAt = parseDateValue(assignment?.leaseRevokedAt);
    const expiresAt = parseDateValue(assignment?.leaseExpiresAt);
    leaseValid = Boolean(token) && !revokedAt && (!expiresAt || expiresAt.getTime() > now.getTime());
  }
  if (!leaseValid) add('BACKHAUL_LEASE_INVALID');

  const distance = finiteNonNegative(input?.distanceToDropKm);
  const distanceOk = distance !== null && distance <= maxDistanceKm;
  if (!distanceOk) add('BACKHAUL_DISTANCE_EXCEEDED');

  const eta = finiteNonNegative(input?.etaToDropMin);
  const etaOk = eta !== null && eta <= maxEtaMin;
  if (!etaOk) add('BACKHAUL_ETA_EXCEEDED');

  let weightOk = true;
  let volumeOk = true;
  if (checkCapacity) {
    const weight = finiteNonNegative(input?.parcelWeightKg);
    if (weight !== null && weight > 0) {
      const capacity = finiteNonNegative(input?.capacityKg);
      weightOk = capacity !== null && capacity >= weight;
      if (!weightOk) add('BACKHAUL_CAPACITY_WEIGHT_EXCEEDED');
    }
    const volume = finiteNonNegative(input?.parcelVolumeCbm);
    if (volume !== null && volume > 0) {
      const capacity = finiteNonNegative(input?.capacityCbm);
      volumeOk = capacity !== null && capacity >= volume;
      if (!volumeOk) add('BACKHAUL_CAPACITY_VOLUME_EXCEEDED');
    }
  }

  const customerConfirmed = input?.customerConfirmed === true;
  const confirmationOk = !requireCustomerConfirmation || customerConfirmed;
  if (!confirmationOk) add('BACKHAUL_CUSTOMER_NOT_CONFIRMED');

  return {
    eligible: reasons.length === 0,
    reasonCodes: reasons,
    checks: {
      enabled,
      activeAssignmentNearCompletion: nearCompletion,
      leaseValid,
      distance: distanceOk,
      eta: etaOk,
      capacityWeight: weightOk,
      capacityVolume: volumeOk,
      customerConfirmed: confirmationOk,
    },
    policy: {
      enabled,
      maxDistanceKm,
      maxEtaMin,
      requireCustomerConfirmation,
      checkCapacity,
    },
  };
}

/** Read the next job's explicit customer confirmation for chained/backhaul dispatch. */
export function resolveBackhaulCustomerConfirmation(job: any): boolean {
  if (!job || typeof job !== 'object') return false;
  return (
    job.backhaulCustomerConfirmed === true ||
    job.backhaul?.customerConfirmed === true ||
    job.edgeCase?.backhaulCustomerConfirmed === true
  );
}
