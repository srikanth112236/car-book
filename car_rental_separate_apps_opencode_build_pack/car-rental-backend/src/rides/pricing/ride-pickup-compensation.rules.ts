import { roundHalfUpPaise } from './ride-fare.rules';
import {
  extractRideGeoPoint,
  haversineMeters,
  type RideLatLng,
} from '../trip/ride-trip.rules';

/**
 * Local Rides dead-mile pickup compensation evidence (Phase 6.4).
 *
 * Compensation is payable only when the assignment-time driver location is
 * server-verified, fresh and not flagged as mocked/spoofed, and routing
 * produced a road distance that is either exact or explicitly allowed to be
 * approximate by the ride zone snapshot. Missing/stale/spoofed/unavailable or
 * disallowed-approximate evidence always yields zero compensation with an
 * explicit reason code; the value is never fabricated from straight-line
 * distance alone.
 */

export const RIDE_PICKUP_COMPENSATION_EVIDENCE_DEFAULT_MAX_AGE_SECONDS = 300;
export const RIDE_PICKUP_COMPENSATION_EVIDENCE_MIN_MAX_AGE_SECONDS = 30;
export const RIDE_PICKUP_COMPENSATION_EVIDENCE_MAX_MAX_AGE_SECONDS = 3600;
export const RIDE_PICKUP_COMPENSATION_DEFAULT_MAX_DISTANCE_KM = 100;
export const RIDE_PICKUP_COMPENSATION_MIN_MAX_DISTANCE_KM = 1;
export const RIDE_PICKUP_COMPENSATION_MAX_MAX_DISTANCE_KM = 500;
export const RIDE_PICKUP_COMPENSATION_DEFAULT_FREE_KM = 2;

export interface RidePickupCompensationPolicy {
  maxEvidenceAgeSec: number;
  maxPickupRoadKm: number;
}

export interface RidePickupCompensationRateCard {
  freePickupKm?: number | null;
  pickupPerKmPaise?: number | null;
}

export interface RidePickupCompensationRouteResult {
  distanceKm?: number | null;
  approximate?: boolean | null;
  source?: string | null;
  basis?: string | null;
  provider?: string | null;
  straightLineKm?: number | null;
}

export interface RidePickupCompensationAvailabilityLike {
  lat?: number | string;
  lng?: number | string;
  accuracyM?: number | string | null;
  lastLocationAt?: Date | string | null;
  lastHeartbeatAt?: Date | string | null;
  stale?: boolean;
  mockLocationFlagged?: boolean;
}

export interface RidePickupCompensationEvidence {
  version: 1;
  verified: boolean;
  capturedAt: string;
  pickupRoadKm: number;
  freePickupKm: number;
  chargeableKm: number;
  perKmPaise: number;
  compensationPaise: number;
  currency: 'INR';
  source: string;
  approximate: boolean;
  zoneFallbackAllowed: boolean;
  reason?: string;
  basis?: string;
  provider?: string;
  straightLineKm?: number;
  baseline?: {
    lat: number;
    lng: number;
    capturedAt?: string;
    accuracyM?: number;
  };
  pickup?: { lat: number; lng: number };
}

export interface RidePickupCompensationBaselineInspection {
  ok: boolean;
  reason?: string;
  baseline?: { lat: number; lng: number };
  pickup?: { lat: number; lng: number };
  capturedAt?: Date;
  accuracyM?: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function envNumber(env: NodeJS.ProcessEnv | undefined, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const num = Number(raw);
  return Number.isFinite(num) ? num : fallback;
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function nonNegativeInt(value: unknown, fallback = 0): number {
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : fallback;
}

function nonNegativeKm(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(Math.min(1000, num) * 100) / 100;
}

export function resolveRidePickupCompensationPolicy(
  env: NodeJS.ProcessEnv = process.env,
): RidePickupCompensationPolicy {
  const ageRaw = envNumber(
    env,
    'RIDE_PICKUP_EVIDENCE_MAX_AGE_SECONDS',
    RIDE_PICKUP_COMPENSATION_EVIDENCE_DEFAULT_MAX_AGE_SECONDS,
  );
  const maxKmRaw = envNumber(
    env,
    'RIDE_PICKUP_COMPENSATION_MAX_KM',
    RIDE_PICKUP_COMPENSATION_DEFAULT_MAX_DISTANCE_KM,
  );
  return {
    maxEvidenceAgeSec: clamp(
      ageRaw,
      RIDE_PICKUP_COMPENSATION_EVIDENCE_MIN_MAX_AGE_SECONDS,
      RIDE_PICKUP_COMPENSATION_EVIDENCE_MAX_MAX_AGE_SECONDS,
    ),
    maxPickupRoadKm: clamp(
      maxKmRaw,
      RIDE_PICKUP_COMPENSATION_MIN_MAX_DISTANCE_KM,
      RIDE_PICKUP_COMPENSATION_MAX_MAX_DISTANCE_KM,
    ),
  };
}

function pickupRate(card: RidePickupCompensationRateCard | null | undefined): {
  freePickupKm: number;
  perKmPaise: number;
} {
  return {
    freePickupKm: nonNegativeKm(card?.freePickupKm, RIDE_PICKUP_COMPENSATION_DEFAULT_FREE_KM),
    perKmPaise: nonNegativeInt(card?.pickupPerKmPaise, 0),
  };
}

/**
 * Validate the assignment-time baseline location before any routing call.
 * Returns an explicit failure reason so callers can persist an honest
 * unverified evidence snapshot without failing the accept flow.
 */
export function inspectRidePickupCompensationBaseline(input: {
  pickup: unknown;
  startLocation?: Record<string, any> | null;
  availability?: RidePickupCompensationAvailabilityLike | null;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}): RidePickupCompensationBaselineInspection {
  const pickup = extractRideGeoPoint(input?.pickup as any);
  const startLocation = input?.startLocation ?? null;
  const availability = input?.availability ?? null;
  const now =
    input?.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const policy = resolveRidePickupCompensationPolicy(input?.env ?? process.env);
  const baseline = extractRideGeoPoint({
    lat: startLocation?.lat ?? availability?.lat,
    lng: startLocation?.lng ?? availability?.lng,
  });
  if (!pickup) {
    return { ok: false, reason: 'PICKUP_COORDINATES_MISSING', ...(baseline ? { baseline } : {}) };
  }
  if (!baseline) {
    return { ok: false, reason: 'BASELINE_LOCATION_MISSING', pickup };
  }
  if (availability?.mockLocationFlagged === true) {
    return { ok: false, reason: 'LOCATION_SPOOFED', baseline, pickup };
  }
  if (availability?.stale === true) {
    return { ok: false, reason: 'LOCATION_STALE', baseline, pickup };
  }
  const capturedAt = asDate(
    startLocation?.capturedAt ?? availability?.lastLocationAt ?? availability?.lastHeartbeatAt,
  );
  if (!capturedAt) {
    return { ok: false, reason: 'LOCATION_CAPTURED_AT_MISSING', baseline, pickup };
  }
  const ageSec = (now.getTime() - capturedAt.getTime()) / 1000;
  if (ageSec > policy.maxEvidenceAgeSec || ageSec < -60) {
    return {
      ok: false,
      reason: 'LOCATION_STALE',
      baseline,
      pickup,
      capturedAt,
    };
  }
  const accuracyRaw = Number(startLocation?.accuracyM ?? availability?.accuracyM);
  const accuracyM =
    Number.isFinite(accuracyRaw) && accuracyRaw >= 0 && accuracyRaw <= 500
      ? Math.round(accuracyRaw * 10) / 10
      : undefined;
  if (
    (startLocation?.accuracyM !== undefined && startLocation?.accuracyM !== null && accuracyM === undefined) ||
    (startLocation?.accuracyM === undefined &&
      availability?.accuracyM !== undefined &&
      availability?.accuracyM !== null &&
      accuracyM === undefined)
  ) {
    return { ok: false, reason: 'LOCATION_ACCURACY_TOO_LOW', baseline, pickup, capturedAt };
  }
  return {
    ok: true,
    baseline,
    pickup,
    capturedAt,
    ...(accuracyM !== undefined ? { accuracyM } : {}),
  };
}

/** Build a fail-closed unverified evidence snapshot (compensation always 0). */
export function buildUnverifiedRidePickupCompensationEvidence(input: {
  reason: string;
  capturedAt?: Date | string | null;
  baseline?: RideLatLng | null;
  pickup?: RideLatLng | null;
  rateCard?: RidePickupCompensationRateCard | null;
  zoneFallbackAllowed?: boolean;
  source?: string;
  approximate?: boolean;
}): RidePickupCompensationEvidence {
  const rate = pickupRate(input?.rateCard);
  const capturedAt = asDate(input?.capturedAt) ?? new Date();
  const baseline = input?.baseline ?? null;
  const pickup = input?.pickup ?? null;
  return {
    version: 1,
    verified: false,
    capturedAt: capturedAt.toISOString(),
    pickupRoadKm: 0,
    freePickupKm: rate.freePickupKm,
    chargeableKm: 0,
    perKmPaise: rate.perKmPaise,
    compensationPaise: 0,
    currency: 'INR',
    source: input?.source ?? 'unverified',
    approximate: input?.approximate === true,
    zoneFallbackAllowed: input?.zoneFallbackAllowed === true,
    reason: String(input?.reason || 'PICKUP_EVIDENCE_UNVERIFIED'),
    ...(baseline
      ? { baseline: { lat: baseline.lat, lng: baseline.lng } }
      : {}),
    ...(pickup ? { pickup: { lat: pickup.lat, lng: pickup.lng } } : {}),
  };
}

/**
 * Evaluate verified pickup road evidence. Straight-line distance is recorded
 * only as supporting metadata; compensation uses the routed road km and is
 * zero whenever evidence is stale/spoofed, route is unavailable/invalid, an
 * approximate route is disallowed by the zone, or distance exceeds the cap.
 */
export function evaluateRidePickupCompensationEvidence(input: {
  pickup: unknown;
  startLocation?: Record<string, any> | null;
  availability?: RidePickupCompensationAvailabilityLike | null;
  route?: RidePickupCompensationRouteResult | null;
  routeErrorReason?: string | null;
  zoneFallbackAllowed?: boolean;
  rateCard?: RidePickupCompensationRateCard | null;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}): RidePickupCompensationEvidence {
  const now = input?.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const env = input?.env ?? process.env;
  const policy = resolveRidePickupCompensationPolicy(env);
  const rate = pickupRate(input?.rateCard);
  const baselineCheck = inspectRidePickupCompensationBaseline({
    pickup: input?.pickup,
    startLocation: input?.startLocation,
    availability: input?.availability,
    now,
    env,
  });
  if (!baselineCheck.ok) {
    return buildUnverifiedRidePickupCompensationEvidence({
      reason: baselineCheck.reason ?? 'PICKUP_EVIDENCE_UNVERIFIED',
      capturedAt: baselineCheck.capturedAt ?? now,
      baseline: baselineCheck.baseline,
      pickup: baselineCheck.pickup,
      rateCard: input?.rateCard,
      zoneFallbackAllowed: input?.zoneFallbackAllowed,
    });
  }
  const route = input?.route ?? null;
  if (!route) {
    return buildUnverifiedRidePickupCompensationEvidence({
      reason: input?.routeErrorReason || 'PICKUP_ROUTE_UNAVAILABLE',
      capturedAt: now,
      baseline: baselineCheck.baseline,
      pickup: baselineCheck.pickup,
      rateCard: input?.rateCard,
      zoneFallbackAllowed: input?.zoneFallbackAllowed,
    });
  }
  const rawKm = Number(route.distanceKm);
  if (!Number.isFinite(rawKm) || rawKm < 0) {
    return buildUnverifiedRidePickupCompensationEvidence({
      reason: 'PICKUP_ROUTE_INVALID',
      capturedAt: now,
      baseline: baselineCheck.baseline,
      pickup: baselineCheck.pickup,
      rateCard: input?.rateCard,
      zoneFallbackAllowed: input?.zoneFallbackAllowed,
    });
  }
  const approximate = route.approximate === true;
  const zoneFallbackAllowed = input?.zoneFallbackAllowed === true;
  if (approximate && !zoneFallbackAllowed) {
    return buildUnverifiedRidePickupCompensationEvidence({
      reason: 'PICKUP_ROUTE_APPROXIMATE_NOT_ALLOWED',
      capturedAt: now,
      baseline: baselineCheck.baseline,
      pickup: baselineCheck.pickup,
      rateCard: input?.rateCard,
      zoneFallbackAllowed,
      source: String(route.source ?? route.provider ?? 'routing_service'),
      approximate: true,
    });
  }
  const pickupRoadKm = Math.round(rawKm * 100) / 100;
  if (pickupRoadKm > policy.maxPickupRoadKm) {
    return buildUnverifiedRidePickupCompensationEvidence({
      reason: 'PICKUP_DISTANCE_EXCEEDS_LIMIT',
      capturedAt: now,
      baseline: baselineCheck.baseline,
      pickup: baselineCheck.pickup,
      rateCard: input?.rateCard,
      zoneFallbackAllowed,
      source: String(route.source ?? route.provider ?? 'routing_service'),
      approximate,
    });
  }
  const chargeableKm = Math.round(Math.max(0, pickupRoadKm - rate.freePickupKm) * 100) / 100;
  const compensationPaise =
    rate.perKmPaise > 0 && chargeableKm > 0
      ? roundHalfUpPaise(chargeableKm * rate.perKmPaise)
      : 0;
  const straightLineKmRaw = Number(route.straightLineKm);
  const straightLineKm = Number.isFinite(straightLineKmRaw) && straightLineKmRaw >= 0
    ? Math.round(straightLineKmRaw * 100) / 100
    : Math.round(haversineMeters(baselineCheck.pickup!, baselineCheck.baseline!) / 10) / 100;
  const capturedValue = baselineCheck.capturedAt!;
  const baseline = baselineCheck.baseline!;
  const pickup = baselineCheck.pickup!;
  return {
    version: 1,
    verified: true,
    capturedAt: now.toISOString(),
    pickupRoadKm,
    freePickupKm: rate.freePickupKm,
    chargeableKm,
    perKmPaise: rate.perKmPaise,
    compensationPaise,
    currency: 'INR',
    source: String(route.source ?? route.provider ?? 'routing_service'),
    approximate,
    zoneFallbackAllowed,
    ...(route.basis ? { basis: String(route.basis) } : {}),
    ...(route.provider ? { provider: String(route.provider) } : {}),
    straightLineKm,
    baseline: {
      lat: baseline.lat,
      lng: baseline.lng,
      capturedAt: capturedValue.toISOString(),
      ...(baselineCheck.accuracyM !== undefined ? { accuracyM: baselineCheck.accuracyM } : {}),
    },
    pickup: { lat: pickup.lat, lng: pickup.lng },
  };
}

export interface ResolvedRidePickupCompensation {
  verified: boolean;
  pickupRoadKm: number;
  freePickupKm: number;
  chargeableKm: number;
  perKmPaise: number;
  compensationPaise: number;
  approximate: boolean;
  zoneFallbackAllowed: boolean;
  source?: string;
  basis?: string;
  reason?: string;
  evidence: RidePickupCompensationEvidence;
}

/**
 * Re-derive payable pickup compensation from persisted evidence + the locked
 * rate-card snapshot. Stored money fields are never trusted directly, and any
 * unverified/stale/spoofed/disallowed-approximate evidence returns zero.
 */
export function resolveVerifiedRidePickupCompensation(input: {
  ride: Record<string, any> | null | undefined;
  rateCard?: RidePickupCompensationRateCard | null;
}): ResolvedRidePickupCompensation {
  const ride = input?.ride && typeof input.ride === 'object' ? input.ride : {};
  const raw =
    ride.pickupCompensation && typeof ride.pickupCompensation === 'object'
      ? ride.pickupCompensation
      : ride.assignment?.pickupCompensation && typeof ride.assignment.pickupCompensation === 'object'
        ? ride.assignment.pickupCompensation
        : null;
  const rateCard =
    input?.rateCard ??
    (ride.rateCardSnapshot && typeof ride.rateCardSnapshot === 'object'
      ? ride.rateCardSnapshot
      : ride.rateCard && typeof ride.rateCard === 'object'
        ? ride.rateCard
        : null);
  const rate = pickupRate(rateCard);
  const baseEvidence =
    raw && typeof raw === 'object'
      ? { ...raw }
      : buildUnverifiedRidePickupCompensationEvidence({
          reason: 'PICKUP_EVIDENCE_MISSING',
          rateCard,
        });
  const unverified = (reason: string): ResolvedRidePickupCompensation => ({
    verified: false,
    pickupRoadKm: 0,
    freePickupKm: rate.freePickupKm,
    chargeableKm: 0,
    perKmPaise: rate.perKmPaise,
    compensationPaise: 0,
    approximate: raw?.approximate === true,
    zoneFallbackAllowed: raw?.zoneFallbackAllowed === true,
    ...(raw?.source ? { source: String(raw.source) } : {}),
    ...(raw?.basis ? { basis: String(raw.basis) } : {}),
    reason,
    evidence: {
      ...baseEvidence,
      version: 1,
      verified: false,
      pickupRoadKm: 0,
      freePickupKm: rate.freePickupKm,
      chargeableKm: 0,
      perKmPaise: rate.perKmPaise,
      compensationPaise: 0,
      currency: 'INR',
      reason,
    },
  });
  if (!raw || typeof raw !== 'object') return unverified('PICKUP_EVIDENCE_MISSING');
  if (raw.verified !== true) return unverified(String(raw.reason || 'PICKUP_EVIDENCE_UNVERIFIED'));
  if (raw.reason) return unverified(String(raw.reason));
  const rawKm = Number(raw.pickupRoadKm);
  if (!Number.isFinite(rawKm) || rawKm < 0 || rawKm > 1000) return unverified('PICKUP_DISTANCE_INVALID');
  const approximate = raw.approximate === true;
  const zoneFallbackAllowed = raw.zoneFallbackAllowed === true;
  if (approximate && !zoneFallbackAllowed) return unverified('PICKUP_ROUTE_APPROXIMATE_NOT_ALLOWED');
  if (raw.mockLocationFlagged === true || raw.stale === true) return unverified('LOCATION_EVIDENCE_INVALID');
  const baseline = extractRideGeoPoint(raw.baseline);
  const pickup = extractRideGeoPoint(raw.pickup);
  if (!baseline || !pickup) return unverified('PICKUP_EVIDENCE_INVALID');
  const pickupRoadKm = Math.round(rawKm * 100) / 100;
  const chargeableKm = Math.round(Math.max(0, pickupRoadKm - rate.freePickupKm) * 100) / 100;
  const compensationPaise =
    rate.perKmPaise > 0 && chargeableKm > 0
      ? roundHalfUpPaise(chargeableKm * rate.perKmPaise)
      : 0;
  return {
    verified: true,
    pickupRoadKm,
    freePickupKm: rate.freePickupKm,
    chargeableKm,
    perKmPaise: rate.perKmPaise,
    compensationPaise,
    approximate,
    zoneFallbackAllowed,
    ...(raw.source ? { source: String(raw.source) } : {}),
    ...(raw.basis ? { basis: String(raw.basis) } : {}),
    evidence: {
      ...baseEvidence,
      version: 1,
      verified: true,
      pickupRoadKm,
      freePickupKm: rate.freePickupKm,
      chargeableKm,
      perKmPaise: rate.perKmPaise,
      compensationPaise,
      currency: 'INR',
      approximate,
      zoneFallbackAllowed,
    },
  };
}
