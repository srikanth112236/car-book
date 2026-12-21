import {
  evaluateRideWaitingCharge,
  extractRideGeoPoint,
  haversineMeters,
  type RideLatLng,
  type RideWaitingChargeResult,
} from '../trip/ride-trip.rules';
import type { RideDriverMovementEvidence } from './ride-cancel.rules';

/**
 * Local Rides cancellation/pickup/waiting evidence rules (Phase 3.5).
 *
 * Pure helpers that build persisted evidence snapshots without fabricating
 * GPS: driver movement compares the assignment-time baseline location/distance
 * (captured at accept) with the latest non-stale, non-mocked server availability
 * location; missing/spoofed/stale evidence is recorded as insufficient and
 * never waives fees.
 */

export const RIDE_MOVEMENT_TOLERANCE_DEFAULT_M = 25;
export const RIDE_MOVEMENT_TOLERANCE_MIN_M = 5;
export const RIDE_MOVEMENT_TOLERANCE_MAX_M = 200;
export const RIDE_MOVEMENT_EVIDENCE_MAX_AGE_DEFAULT_SEC = 300;
export const RIDE_MOVEMENT_EVIDENCE_MAX_AGE_MIN_SEC = 30;
export const RIDE_MOVEMENT_EVIDENCE_MAX_AGE_MAX_SEC = 1800;

export const RIDE_WRONG_WAY_HEADING_THRESHOLD_DEFAULT_DEG = 120;
export const RIDE_WRONG_WAY_HEADING_THRESHOLD_MIN_DEG = 60;
export const RIDE_WRONG_WAY_HEADING_THRESHOLD_MAX_DEG = 180;
export const RIDE_WRONG_WAY_MIN_SPEED_DEFAULT_KMH = 5;
export const RIDE_WRONG_WAY_MIN_SPEED_MAX_KMH = 200;

export interface RideWrongWayEvidencePolicy {
  enabled: boolean;
  headingThresholdDegrees: number;
  minSpeedKmh: number;
}

export interface RideMovementEvidenceInput {
  ride: Record<string, any>;
  availability?: Record<string, any> | null;
  explicitMovement?: RideDriverMovementEvidence | null;
  /** Zone cancellation policy wrong-way settings (defaults 120deg / 5km/h). */
  wrongWayPolicy?: Partial<RideWrongWayEvidencePolicy> | null;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RideDriverMovementEvidenceSnapshot {
  capturedAt: string;
  tracked: boolean;
  source: string;
  movedTowardPickup: boolean;
  movingAway: boolean;
  wrongWay: boolean;
  headingDegrees?: number;
  bearingToPickupDegrees?: number;
  headingDeltaDegrees?: number;
  speedKmh?: number;
  wrongWayWaiverEnabled: boolean;
  wrongWayHeadingThresholdDegrees: number;
  stationaryMinutes: number;
  toleranceM: number;
  elapsedSinceAssignedMinutes: number;
  sufficientEvidence: boolean;
  reason: string;
  baseline?: {
    lat: number;
    lng: number;
    capturedAt?: string;
    distanceToPickupM: number;
  };
  current?: {
    lat: number;
    lng: number;
    capturedAt?: string;
    accuracyM?: number;
    distanceToPickupM: number;
  };
  distanceDeltaM?: number;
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

export function resolveRideMovementEvidencePolicy(env: NodeJS.ProcessEnv = process.env): {
  toleranceM: number;
  maxAgeSeconds: number;
} {
  return {
    toleranceM: clamp(
      envNumber(env, 'RIDE_MOVEMENT_TOLERANCE_M', RIDE_MOVEMENT_TOLERANCE_DEFAULT_M),
      RIDE_MOVEMENT_TOLERANCE_MIN_M,
      RIDE_MOVEMENT_TOLERANCE_MAX_M,
    ),
    maxAgeSeconds: clamp(
      envNumber(env, 'RIDE_MOVEMENT_EVIDENCE_MAX_AGE_SECONDS', RIDE_MOVEMENT_EVIDENCE_MAX_AGE_DEFAULT_SEC),
      RIDE_MOVEMENT_EVIDENCE_MAX_AGE_MIN_SEC,
      RIDE_MOVEMENT_EVIDENCE_MAX_AGE_MAX_SEC,
    ),
  };
}

function availabilityCoordinates(row: Record<string, any> | null | undefined): RideLatLng | null {
  if (!row || typeof row !== 'object') return null;
  if (row.geo && typeof row.geo === 'object') {
    const fromGeo = extractRideGeoPoint(row.geo);
    if (fromGeo) return fromGeo;
  }
  return extractRideGeoPoint({ lat: row.lat, lng: row.lng });
}

/** Normalize a compass heading/bearing into [0, 360). Returns null when invalid. */
export function normalizeRideHeadingDegrees(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  return ((num % 360) + 360) % 360;
}

/** Initial great-circle bearing from `from` to `to` in degrees [0, 360). */
export function bearingDegreesBetween(from: RideLatLng, to: RideLatLng): number | null {
  if (!from || !to) return null;
  const lat1 = (Number(from.lat) * Math.PI) / 180;
  const lat2 = (Number(to.lat) * Math.PI) / 180;
  const dLng = ((Number(to.lng) - Number(from.lng)) * Math.PI) / 180;
  if (![lat1, lat2, dLng].every(Number.isFinite)) return null;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) return null;
  return normalizeRideHeadingDegrees((Math.atan2(y, x) * 180) / Math.PI);
}

/** Smallest absolute angle between two headings in degrees [0, 180]. */
export function headingDeltaDegrees(a: number, b: number): number {
  const norm = Math.abs(((a - b) % 360 + 540) % 360 - 180);
  return Math.min(180, Math.max(0, norm));
}

export function resolveRideWrongWayEvidencePolicy(
  input?: Partial<RideWrongWayEvidencePolicy> | null,
  env: NodeJS.ProcessEnv = process.env,
): RideWrongWayEvidencePolicy {
  const src = input && typeof input === 'object' ? input : {};
  const thresholdRaw = src.headingThresholdDegrees ?? envNumber(env, 'RIDE_WRONG_WAY_HEADING_THRESHOLD_DEG', RIDE_WRONG_WAY_HEADING_THRESHOLD_DEFAULT_DEG);
  const minSpeedRaw = src.minSpeedKmh ?? envNumber(env, 'RIDE_WRONG_WAY_MIN_SPEED_KMH', RIDE_WRONG_WAY_MIN_SPEED_DEFAULT_KMH);
  return {
    enabled: src.enabled !== false,
    headingThresholdDegrees: Math.round(
      clamp(
        Number.isFinite(Number(thresholdRaw)) ? Number(thresholdRaw) : RIDE_WRONG_WAY_HEADING_THRESHOLD_DEFAULT_DEG,
        RIDE_WRONG_WAY_HEADING_THRESHOLD_MIN_DEG,
        RIDE_WRONG_WAY_HEADING_THRESHOLD_MAX_DEG,
      ),
    ),
    minSpeedKmh: clamp(
      Number.isFinite(Number(minSpeedRaw)) ? Number(minSpeedRaw) : RIDE_WRONG_WAY_MIN_SPEED_DEFAULT_KMH,
      0,
      RIDE_WRONG_WAY_MIN_SPEED_MAX_KMH,
    ),
  };
}

function availabilityHeadingDegrees(row: Record<string, any> | null | undefined): number | null {
  if (!row || typeof row !== 'object') return null;
  return normalizeRideHeadingDegrees(
    row.headingDegrees ?? row.heading ?? row.bearingDegrees ?? row.bearing,
  );
}

function availabilitySpeedKmh(row: Record<string, any> | null | undefined): number | null {
  if (!row || typeof row !== 'object') return null;
  if (row.speedKmh !== undefined && row.speedKmh !== null && Number.isFinite(Number(row.speedKmh))) {
    return Math.max(0, Number(row.speedKmh));
  }
  if (row.speedMps !== undefined && row.speedMps !== null && Number.isFinite(Number(row.speedMps))) {
    return Math.max(0, Number(row.speedMps) * 3.6);
  }
  if (row.speed !== undefined && row.speed !== null && Number.isFinite(Number(row.speed))) {
    return Math.max(0, Number(row.speed));
  }
  return null;
}

function finiteNonNegative(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

/**
 * Build a normalized driver-movement evidence snapshot. Explicit caller
 * evidence (tests/tools/ops overrides) wins; otherwise movement is derived only
 * when both an assignment baseline and fresh, non-mocked current location exist.
 */
export function buildRideDriverMovementEvidence(input: RideMovementEvidenceInput): RideDriverMovementEvidenceSnapshot {
  const ride = input?.ride && typeof input.ride === 'object' ? input.ride : {};
  const now = input?.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const policy = resolveRideMovementEvidencePolicy(input?.env ?? process.env);
  const wrongWayPolicy = resolveRideWrongWayEvidencePolicy(input?.wrongWayPolicy, input?.env ?? process.env);
  const assignedAt = asDate(ride.assignedAt);
  const elapsedSinceAssignedMinutes = assignedAt
    ? Math.max(0, (now.getTime() - assignedAt.getTime()) / 60000)
    : 0;
  const explicit = input?.explicitMovement ?? null;

  if (explicit && typeof explicit === 'object') {
    const tracked = explicit.tracked === true;
    const movedTowardPickup = explicit.movedTowardPickup === true;
    const movingAway = explicit.movingAway === true;
    const stationaryMinutes = finiteNonNegative(explicit.stationaryMinutes);
    const headingDegrees = normalizeRideHeadingDegrees(
      explicit.headingDegrees ?? explicit.current?.headingDegrees ?? explicit.current?.heading,
    );
    const bearingToPickupDegrees = normalizeRideHeadingDegrees(explicit.bearingToPickupDegrees);
    const computedDelta =
      headingDegrees !== null && bearingToPickupDegrees !== null
        ? headingDeltaDegrees(headingDegrees, bearingToPickupDegrees)
        : null;
    const declaredDelta =
      explicit.headingDeltaDegrees !== undefined &&
      explicit.headingDeltaDegrees !== null &&
      Number.isFinite(Number(explicit.headingDeltaDegrees))
        ? Math.min(180, Math.max(0, Math.abs(Number(explicit.headingDeltaDegrees))))
        : null;
    const headingDeltaDeg = declaredDelta ?? computedDelta;
    const speedRaw = explicit.speedKmh ?? explicit.current?.speedKmh;
    const speedKmh =
      speedRaw !== undefined && speedRaw !== null && Number.isFinite(Number(speedRaw))
        ? Math.max(0, Number(speedRaw))
        : undefined;
    const wrongWay =
      explicit.wrongWay !== undefined
        ? explicit.wrongWay === true
        : wrongWayPolicy.enabled &&
          headingDeltaDeg !== null &&
          headingDeltaDeg >= wrongWayPolicy.headingThresholdDegrees &&
          (speedKmh === undefined || speedKmh >= wrongWayPolicy.minSpeedKmh);
    return {
      capturedAt: now.toISOString(),
      tracked,
      source: explicit.source ?? 'explicit',
      movedTowardPickup,
      movingAway,
      wrongWay,
      ...(headingDegrees !== null ? { headingDegrees } : {}),
      ...(bearingToPickupDegrees !== null ? { bearingToPickupDegrees } : {}),
      ...(headingDeltaDeg !== null ? { headingDeltaDegrees: Math.round(headingDeltaDeg * 10) / 10 } : {}),
      ...(speedKmh !== undefined ? { speedKmh } : {}),
      wrongWayWaiverEnabled: wrongWayPolicy.enabled,
      wrongWayHeadingThresholdDegrees: wrongWayPolicy.headingThresholdDegrees,
      stationaryMinutes,
      toleranceM: policy.toleranceM,
      elapsedSinceAssignedMinutes,
      sufficientEvidence: tracked || movedTowardPickup || movingAway || stationaryMinutes > 0 || wrongWay,
      reason:
        explicit.reason ??
        (wrongWay
          ? 'WRONG_WAY'
          : movingAway
            ? 'MOVING_AWAY'
            : tracked && movedTowardPickup
              ? 'MOVED_TOWARD_PICKUP'
              : tracked
                ? 'STATIONARY_OR_UNCHANGED'
                : 'EXPLICIT_EVIDENCE'),
      ...(explicit.baselineDistanceM !== undefined && explicit.baselineDistanceM !== null
        ? { distanceDeltaM: Number(explicit.baselineDistanceM) - Number(explicit.currentDistanceM ?? explicit.baselineDistanceM) }
        : {}),
      ...(explicit.baseline && typeof explicit.baseline === 'object' ? { baseline: explicit.baseline as any } : {}),
      ...(explicit.current && typeof explicit.current === 'object' ? { current: explicit.current as any } : {}),
    };
  }

  const pickup = extractRideGeoPoint(ride.pickup);
  const startLocation = ride.assignment?.startLocation;
  const baselinePoint = extractRideGeoPoint(startLocation);
  const baselineCapturedAt = asDate(startLocation?.capturedAt ?? ride.assignedAt);
  const baselineDistanceStored = Number(ride.assignment?.pickupDistanceM);
  const baselineDistanceM = Number.isFinite(baselineDistanceStored) && baselineDistanceStored >= 0
    ? baselineDistanceStored
    : pickup && baselinePoint
      ? haversineMeters(pickup, baselinePoint)
      : null;

  const availability = input.availability ?? null;
  const currentPoint = availabilityCoordinates(availability);
  const currentCapturedAt = asDate(availability?.lastLocationAt ?? availability?.lastHeartbeatAt);
  const currentAccuracyM = Number(availability?.accuracyM);

  const insufficient = (reason: string, extra: Partial<RideDriverMovementEvidenceSnapshot> = {}): RideDriverMovementEvidenceSnapshot => ({
    capturedAt: now.toISOString(),
    tracked: false,
    source: 'server_evidence',
    movedTowardPickup: false,
    movingAway: false,
    wrongWay: false,
    wrongWayWaiverEnabled: wrongWayPolicy.enabled,
    wrongWayHeadingThresholdDegrees: wrongWayPolicy.headingThresholdDegrees,
    stationaryMinutes: 0,
    toleranceM: policy.toleranceM,
    elapsedSinceAssignedMinutes,
    sufficientEvidence: false,
    reason,
    ...extra,
  });

  if (!pickup) return insufficient('PICKUP_COORDINATES_MISSING');
  if (!baselinePoint && baselineDistanceM === null) return insufficient('BASELINE_LOCATION_MISSING');
  if (!availability) return insufficient('DRIVER_LOCATION_MISSING');
  if (availability.mockLocationFlagged === true) return insufficient('LOCATION_SPOOFED');
  if (availability.stale === true) return insufficient('LOCATION_STALE');
  if (!currentPoint) return insufficient('DRIVER_LOCATION_MISSING');
  if (!currentCapturedAt) return insufficient('LOCATION_CAPTURED_AT_MISSING');
  const ageSec = (now.getTime() - currentCapturedAt.getTime()) / 1000;
  if (ageSec > policy.maxAgeSeconds || ageSec < -60) {
    return insufficient('LOCATION_STALE', {
      current: {
        lat: currentPoint.lat,
        lng: currentPoint.lng,
        capturedAt: currentCapturedAt.toISOString(),
        ...(Number.isFinite(currentAccuracyM) && currentAccuracyM >= 0 ? { accuracyM: currentAccuracyM } : {}),
        distanceToPickupM: Math.round(haversineMeters(pickup, currentPoint) * 10) / 10,
      },
    });
  }

  const baselineDistance = baselinePoint && pickup
    ? haversineMeters(pickup, baselinePoint)
    : baselineDistanceM!;
  const currentDistance = haversineMeters(pickup, currentPoint);
  const distanceDeltaM = Math.round((baselineDistance - currentDistance) * 10) / 10;
  const movingAway = distanceDeltaM <= -policy.toleranceM;
  const movedTowardPickup = distanceDeltaM >= policy.toleranceM;
  const stationary = !movingAway && !movedTowardPickup;
  const stationaryMinutes = stationary ? elapsedSinceAssignedMinutes : 0;
  // Wrong-way evidence: driver heading opposite the bearing to pickup while
  // moving (server speed when present; otherwise requires distance movingAway).
  const headingDegrees = availabilityHeadingDegrees(availability);
  const bearingToPickupDegrees = bearingDegreesBetween(currentPoint, pickup);
  const headingDeltaDeg =
    headingDegrees !== null && bearingToPickupDegrees !== null
      ? headingDeltaDegrees(headingDegrees, bearingToPickupDegrees)
      : null;
  const speedKmh = availabilitySpeedKmh(availability);
  const wrongWay =
    wrongWayPolicy.enabled &&
    headingDeltaDeg !== null &&
    headingDeltaDeg >= wrongWayPolicy.headingThresholdDegrees &&
    (speedKmh !== null ? speedKmh >= wrongWayPolicy.minSpeedKmh : movingAway);
  return {
    capturedAt: now.toISOString(),
    tracked: true,
    source: baselinePoint ? 'assignment_baseline_availability_current' : 'assignment_pickup_distance_availability_current',
    movedTowardPickup,
    movingAway,
    wrongWay,
    ...(headingDegrees !== null ? { headingDegrees } : {}),
    ...(bearingToPickupDegrees !== null ? { bearingToPickupDegrees } : {}),
    ...(headingDeltaDeg !== null ? { headingDeltaDegrees: Math.round(headingDeltaDeg * 10) / 10 } : {}),
    ...(speedKmh !== null ? { speedKmh } : {}),
    wrongWayWaiverEnabled: wrongWayPolicy.enabled,
    wrongWayHeadingThresholdDegrees: wrongWayPolicy.headingThresholdDegrees,
    stationaryMinutes,
    toleranceM: policy.toleranceM,
    elapsedSinceAssignedMinutes,
    sufficientEvidence: true,
    reason: wrongWay
      ? 'WRONG_WAY'
      : movingAway
        ? 'MOVING_AWAY'
        : movedTowardPickup
          ? 'MOVED_TOWARD_PICKUP'
          : 'STATIONARY_OR_UNCHANGED',
    baseline: {
      lat: baselinePoint?.lat ?? 0,
      lng: baselinePoint?.lng ?? 0,
      ...(baselineCapturedAt ? { capturedAt: baselineCapturedAt.toISOString() } : {}),
      distanceToPickupM: Math.round(baselineDistance * 10) / 10,
    },
    current: {
      lat: currentPoint.lat,
      lng: currentPoint.lng,
      capturedAt: currentCapturedAt.toISOString(),
      ...(Number.isFinite(currentAccuracyM) && currentAccuracyM >= 0 ? { accuracyM: currentAccuracyM } : {}),
      distanceToPickupM: Math.round(currentDistance * 10) / 10,
    },
    distanceDeltaM,
  };
}

/** Sanitized pickup-arrival evidence snapshot (no raw device secrets). */
export function buildPickupArrivalEvidenceSnapshot(ride: Record<string, any>): Record<string, any> {
  const pickupArrival = ride?.arrival?.pickup;
  if (!pickupArrival || typeof pickupArrival !== 'object') {
    return { verified: false, present: false };
  }
  const arrivedAt = asDate(ride?.arrivedPickupAt ?? pickupArrival.startedAt);
  return {
    verified: pickupArrival.verified === true,
    present: true,
    ...(arrivedAt ? { arrivedAt: arrivedAt.toISOString() } : {}),
    ...(Number.isFinite(Number(pickupArrival.distanceM)) ? { distanceM: Number(pickupArrival.distanceM) } : {}),
    ...(Number.isFinite(Number(pickupArrival.radiusM)) ? { radiusM: Number(pickupArrival.radiusM) } : {}),
    ...(Number.isFinite(Number(pickupArrival.maxAccuracyM))
      ? { maxAccuracyM: Number(pickupArrival.maxAccuracyM) }
      : {}),
    ...(pickupArrival.request && typeof pickupArrival.request === 'object'
      ? {
          request: {
            ...(Number.isFinite(Number(pickupArrival.request.lat)) ? { lat: Number(pickupArrival.request.lat) } : {}),
            ...(Number.isFinite(Number(pickupArrival.request.lng)) ? { lng: Number(pickupArrival.request.lng) } : {}),
            ...(Number.isFinite(Number(pickupArrival.request.accuracyM))
              ? { accuracyM: Number(pickupArrival.request.accuracyM) }
              : {}),
            ...(asDate(pickupArrival.request.capturedAt)
              ? { capturedAt: asDate(pickupArrival.request.capturedAt)!.toISOString() }
              : {}),
          },
        }
      : {}),
    ...(Number.isFinite(Number(pickupArrival.serverDistanceM))
      ? { serverDistanceM: Number(pickupArrival.serverDistanceM) }
      : {}),
    ...(pickupArrival.otpVerifiedAt ? { otpVerifiedAt: String(pickupArrival.otpVerifiedAt) } : {}),
  };
}

/**
 * Compute the waiting-charge evidence snapshot for a cancellation. Only
 * geofence-verified pickup arrival evidence produces billable waiting; an
 * unverified/missing arrival returns a zero snapshot with evidence reason
 * (never a fabricated charge).
 */
export function evaluateRideCancellationWaitingEvidence(
  ride: Record<string, any>,
  now: Date,
): { snapshot: Record<string, any>; waiting: RideWaitingChargeResult | null } {
  const pickupArrival = ride?.arrival?.pickup;
  const arrivalVerified = pickupArrival?.verified === true;
  const arrivedAt = asDate(ride?.arrivedPickupAt ?? pickupArrival?.startedAt);
  if (!arrivalVerified || !arrivedAt) {
    const frozen = ride?.waiting && typeof ride.waiting === 'object' ? ride.waiting : null;
    return {
      waiting: null,
      snapshot: {
        arrivalVerified: false,
        billablePaise: 0,
        billableMinutes: 0,
        waitedSeconds: 0,
        waitedMinutes: 0,
        freeMinutes: Number(frozen?.freeMinutes ?? frozen?.waitingFreeMinutes ?? 0) || 0,
        perMinutePaise: Number(frozen?.perMinutePaise ?? frozen?.waitingPerMinPaise ?? 0) || 0,
        reason: 'ARRIVAL_NOT_VERIFIED',
      },
    };
  }
  try {
    const waiting = evaluateRideWaitingCharge({
      arrivedAt,
      endedAt: now,
      arrivalVerified: true,
      rateCard: ride?.rateCardSnapshot ?? ride?.rateCard ?? null,
      now,
    });
    return {
      waiting,
      snapshot: {
        arrivalVerified: true,
        arrivedAt: waiting.arrivedAt,
        endedAt: waiting.endedAt,
        computedAt: waiting.computedAt,
        waitedSeconds: waiting.waitedSeconds,
        waitedMinutes: waiting.waitedMinutes,
        freeMinutes: waiting.freeMinutes,
        billableMinutes: waiting.billableMinutes,
        perMinutePaise: waiting.perMinutePaise,
        billablePaise: waiting.billablePaise,
        graceEndsAt: waiting.graceEndsAt,
        running: false,
      },
    };
  } catch {
    return {
      waiting: null,
      snapshot: {
        arrivalVerified: false,
        billablePaise: 0,
        billableMinutes: 0,
        waitedSeconds: 0,
        waitedMinutes: 0,
        freeMinutes: 0,
        perMinutePaise: 0,
        reason: 'WAITING_EVIDENCE_INVALID',
      },
    };
  }
}
