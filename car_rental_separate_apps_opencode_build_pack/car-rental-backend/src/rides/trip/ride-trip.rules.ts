import { UnprocessableEntityException } from '@nestjs/common';

/**
 * Local Rides trip-flow pure rules (Phase 2.5): geofenced arrival evidence,
 * waiting timer (grace + per-minute with verified-arrival evidence), and
 * helpers for realtime event polling.
 */

export const RIDE_ARRIVAL_DEFAULT_GEOFENCE_M = 100;
export const RIDE_ARRIVAL_MIN_GEOFENCE_M = 25;
export const RIDE_ARRIVAL_MAX_GEOFENCE_M = 100;
export const RIDE_ARRIVAL_DEFAULT_MAX_ACCURACY_M = 150;
export const RIDE_ARRIVAL_MIN_MAX_ACCURACY_M = 10;
export const RIDE_ARRIVAL_MAX_MAX_ACCURACY_M = 500;
export const RIDE_ARRIVAL_DEFAULT_STALE_SECONDS = 60;
export const RIDE_ARRIVAL_MIN_STALE_SECONDS = 5;
export const RIDE_ARRIVAL_MAX_STALE_SECONDS = 300;
export const RIDE_DEFAULT_WAITING_FREE_MINUTES = 3;
export const RIDE_DEFAULT_WAITING_PER_MIN_PAISE = 150;
export const RIDE_MAX_WAITING_MINUTES = 1440;

export const RIDE_ARRIVAL_REASON_CODES = {
  locationRequired: 'ARRIVAL_LOCATION_REQUIRED',
  geofenceUnavailable: 'ARRIVAL_GEOFENCE_UNAVAILABLE',
  accuracyTooLow: 'ARRIVAL_ACCURACY_TOO_LOW',
  locationStale: 'ARRIVAL_LOCATION_STALE',
  spoofed: 'LOCATION_SPOOFED',
  outsideGeofence: 'ARRIVAL_OUTSIDE_GEOFENCE',
} as const;

export type RideArrivalStage = 'pickup' | 'drop';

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

export interface RideArrivalPolicy {
  radiusM: number;
  maxAccuracyM: number;
  staleAfterSec: number;
}

export function resolveRideArrivalPolicy(
  env: NodeJS.ProcessEnv = process.env,
  options: { geofenceRadiusM?: number; maxAccuracyM?: number; staleAfterSec?: number } = {},
): RideArrivalPolicy {
  const radiusRaw =
    options.geofenceRadiusM !== undefined
      ? Number(options.geofenceRadiusM)
      : envNumber(env, 'RIDE_ARRIVAL_GEOFENCE_M', RIDE_ARRIVAL_DEFAULT_GEOFENCE_M);
  const accuracyRaw =
    options.maxAccuracyM !== undefined
      ? Number(options.maxAccuracyM)
      : envNumber(env, 'RIDE_ARRIVAL_MAX_ACCURACY_M', RIDE_ARRIVAL_DEFAULT_MAX_ACCURACY_M);
  const staleRaw =
    options.staleAfterSec !== undefined
      ? Number(options.staleAfterSec)
      : envNumber(env, 'RIDE_ARRIVAL_STALE_SECONDS', RIDE_ARRIVAL_DEFAULT_STALE_SECONDS);
  return {
    radiusM: clamp(radiusRaw, RIDE_ARRIVAL_MIN_GEOFENCE_M, RIDE_ARRIVAL_MAX_GEOFENCE_M),
    maxAccuracyM: clamp(
      accuracyRaw,
      RIDE_ARRIVAL_MIN_MAX_ACCURACY_M,
      RIDE_ARRIVAL_MAX_MAX_ACCURACY_M,
    ),
    staleAfterSec: clamp(
      staleRaw,
      RIDE_ARRIVAL_MIN_STALE_SECONDS,
      RIDE_ARRIVAL_MAX_STALE_SECONDS,
    ),
  };
}

export interface RideLatLng {
  lat: number;
  lng: number;
}

/** Great-circle distance in metres (Haversine, earth radius 6371000 m). */
export function haversineMeters(a: RideLatLng, b: RideLatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const lat1 = toRad(Number(a.lat));
  const lat2 = toRad(Number(b.lat));
  const dLat = lat2 - lat1;
  const dLng = toRad(Number(b.lng) - Number(a.lng));
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return Math.round(2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}

export interface RideGeoPointLike {
  lat?: number | string;
  lng?: number | string;
  type?: string;
  coordinates?: [number, number];
}

/** Extract `{lat,lng}` from `{lat,lng}` or GeoJSON Point; returns null if invalid. */
export function extractRideGeoPoint(value: RideGeoPointLike | null | undefined): RideLatLng | null {
  if (!value || typeof value !== 'object') return null;
  if (value.type === 'Point' && Array.isArray(value.coordinates) && value.coordinates.length >= 2) {
    const lng = Number(value.coordinates[0]);
    const lat = Number(value.coordinates[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      return { lat, lng };
    }
    return null;
  }
  const lat = Number(value.lat);
  const lng = Number(value.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
    return { lat, lng };
  }
  return null;
}

export interface RideArrivalInput {
  stage: RideArrivalStage | string;
  target: RideGeoPointLike | null | undefined;
  request: { lat?: number | string; lng?: number | string; accuracyM?: number | string | null; capturedAt?: Date | string | null };
  /** Server-verified last location row from rider availability (optional but validated when present). */
  serverLocation?: {
    lat?: number | string;
    lng?: number | string;
    geo?: RideGeoPointLike;
    accuracyM?: number | string | null;
    lastLocationAt?: Date | string | null;
    lastHeartbeatAt?: Date | string | null;
    stale?: boolean;
    mockLocationFlagged?: boolean;
  } | null;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  options?: { geofenceRadiusM?: number; maxAccuracyM?: number; staleAfterSec?: number };
}

export interface RideArrivalEvidence {
  stage: RideArrivalStage;
  verified: true;
  startedAt: string;
  distanceM: number;
  radiusM: number;
  maxAccuracyM: number;
  request: { lat: number; lng: number; accuracyM: number; capturedAt: string };
  serverDistanceM?: number;
  serverLocationAt?: string;
  device?: string;
  note?: string;
}

function arrivalError(code: string, message: string, detail: Record<string, any> = {}) {
  return new UnprocessableEntityException({ code, message, ...detail });
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Validate geofence arrival (<=100m default) with GPS accuracy/age/spoof
 * checks. Evidence-only: callers attach the returned evidence to the ride and
 * transition the state machine.
 */
export function evaluateRideArrival(input: RideArrivalInput): RideArrivalEvidence {
  const stageRaw = String(input?.stage ?? '').trim().toLowerCase();
  if (stageRaw !== 'pickup' && stageRaw !== 'drop') throw new Error('stage must be pickup or drop');
  const stage = stageRaw as RideArrivalStage;
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const env = input.env ?? process.env;
  const devBypassGeofence =
    String(env.NODE_ENV ?? '').trim().toLowerCase() !== 'production' &&
    String(env.RIDE_DEV_BYPASS_GEOFENCE ?? '').trim().toLowerCase() === 'true';
  const policy = resolveRideArrivalPolicy(env, input.options ?? {});

  const target = extractRideGeoPoint(input.target);
  if (!target) {
    throw arrivalError(
      RIDE_ARRIVAL_REASON_CODES.geofenceUnavailable,
      `The ${stage} point is missing verified coordinates; contact support`,
      { stage },
    );
  }
  const requestPoint = extractRideGeoPoint({
    lat: input.request?.lat,
    lng: input.request?.lng,
  });
  if (!requestPoint) {
    throw arrivalError(
      RIDE_ARRIVAL_REASON_CODES.locationRequired,
      'Arrival request must include valid lat (-90..90) and lng (-180..180)',
      { stage },
    );
  }
  const server = input.serverLocation ?? null;
  if (server?.mockLocationFlagged === true) {
    throw arrivalError(
      RIDE_ARRIVAL_REASON_CODES.spoofed,
      'Arrival is blocked because location was flagged as mocked/spoofed',
      { stage },
    );
  }
  const serverPoint = server ? extractRideGeoPoint(server) : null;
  const accuracyRaw =
    input.request?.accuracyM !== undefined && input.request?.accuracyM !== null && String(input.request.accuracyM).trim() !== ''
      ? Number(input.request.accuracyM)
      : server?.accuracyM !== undefined && server?.accuracyM !== null
        ? Number(server.accuracyM)
        : 0;
  const accuracyM = Number.isFinite(accuracyRaw) && accuracyRaw >= 0 ? accuracyRaw : NaN;
  if (!devBypassGeofence && (!Number.isFinite(accuracyM) || accuracyM > policy.maxAccuracyM)) {
    throw arrivalError(
      RIDE_ARRIVAL_REASON_CODES.accuracyTooLow,
      `GPS accuracy must be within ${policy.maxAccuracyM} m to confirm arrival`,
      { stage, accuracyM: Number.isFinite(accuracyM) ? accuracyM : null, maxAccuracyM: policy.maxAccuracyM },
    );
  }

  const capturedAt = input.request?.capturedAt ? asDate(input.request.capturedAt) : now;
  if (!capturedAt) {
    throw arrivalError(
      RIDE_ARRIVAL_REASON_CODES.locationStale,
      'Arrival location timestamp is invalid',
      { stage },
    );
  }
  const capturedAgeMs = now.getTime() - capturedAt.getTime();
  if (!devBypassGeofence && (capturedAgeMs > policy.staleAfterSec * 1000 || capturedAgeMs < -60_000)) {
    throw arrivalError(
      RIDE_ARRIVAL_REASON_CODES.locationStale,
      `Arrival location is stale (${Math.max(0, Math.round(capturedAgeMs / 1000))}s > ${policy.staleAfterSec}s); refresh GPS and retry`,
      { stage, ageSec: Math.round(capturedAgeMs / 1000), staleAfterSec: policy.staleAfterSec },
    );
  }

  const distanceM = haversineMeters(target, requestPoint);
  if (!devBypassGeofence && distanceM > policy.radiusM) {
    throw arrivalError(
      RIDE_ARRIVAL_REASON_CODES.outsideGeofence,
      `You are ${distanceM} m from the ${stage} point; arrival requires being within ${policy.radiusM} m`,
      { stage, distanceM, radiusM: policy.radiusM },
    );
  }

  let serverDistanceM: number | undefined;
  let serverLocationAt: string | undefined;
  if (server && serverPoint) {
    const serverAt = asDate(server.lastLocationAt) ?? asDate(server.lastHeartbeatAt);
    if (!devBypassGeofence && (server.stale === true || !serverAt)) {
      throw arrivalError(
        RIDE_ARRIVAL_REASON_CODES.locationStale,
        'Server-verified location is missing or stale; refresh GPS and retry',
        { stage },
      );
    }
    if (serverAt) {
      const serverAgeMs = now.getTime() - serverAt.getTime();
      if (!devBypassGeofence && serverAgeMs > policy.staleAfterSec * 1000) {
        throw arrivalError(
          RIDE_ARRIVAL_REASON_CODES.locationStale,
          `Last verified location is too old (${Math.round(serverAgeMs / 1000)}s > ${policy.staleAfterSec}s); refresh GPS and retry`,
          { stage, ageSec: Math.round(serverAgeMs / 1000), staleAfterSec: policy.staleAfterSec },
        );
      }
      serverDistanceM = haversineMeters(target, serverPoint);
      serverLocationAt = serverAt.toISOString();
      if (!devBypassGeofence && serverDistanceM > policy.radiusM) {
        throw arrivalError(
          RIDE_ARRIVAL_REASON_CODES.outsideGeofence,
          `Server-verified location is ${serverDistanceM} m from the ${stage} point (limit ${policy.radiusM} m)`,
          { stage, serverDistanceM, radiusM: policy.radiusM },
        );
      }
    }
  }

  return {
    stage,
    verified: true,
    startedAt: now.toISOString(),
    distanceM,
    radiusM: policy.radiusM,
    maxAccuracyM: policy.maxAccuracyM,
    request: {
      lat: requestPoint.lat,
      lng: requestPoint.lng,
      accuracyM: Number.isFinite(accuracyM) ? accuracyM : 0,
      capturedAt: capturedAt.toISOString(),
    },
    ...(serverDistanceM !== undefined ? { serverDistanceM } : {}),
    ...(serverLocationAt ? { serverLocationAt } : {}),
  };
}

// ---------------------------------------------------------------------------
// Waiting timer (grace + per-minute with verified geofence arrival evidence)
// ---------------------------------------------------------------------------

export interface RideWaitingRateInput {
  waitingFreeMinutes?: number | null;
  waitingPerMinPaise?: number | null;
}

export interface EvaluateRideWaitingInput {
  arrivedAt?: Date | string | null;
  endedAt?: Date | string | null;
  arrivalVerified?: boolean;
  rateCard?: RideWaitingRateInput | null;
  now?: Date;
}

export interface RideWaitingChargeResult {
  arrivalVerified: true;
  arrivedAt: string | null;
  computedAt: string;
  endedAt: string | null;
  running: boolean;
  waitedSeconds: number;
  waitedMinutes: number;
  freeMinutes: number;
  billableMinutes: number;
  perMinutePaise: number;
  billablePaise: number;
  graceEndsAt: string | null;
}

/**
 * Compute waiting charge after geofence-verified pickup arrival.
 * - Free grace `waitingFreeMinutes` (default 3) from arrival.
 * - Billable minutes = max(0, ceil(waitedSeconds / 60) - freeMinutes) (any
 *   commenced minute after grace is billed at `waitingPerMinPaise`, default ₹1.50/min).
 * - Requires `arrivalVerified === true`; otherwise throws 422
 *   `RIDE_WAITING_NOT_VERIFIED`.
 */
export function evaluateRideWaitingCharge(input: EvaluateRideWaitingInput): RideWaitingChargeResult {
  if (input?.arrivalVerified !== true) {
    throw new UnprocessableEntityException({
      code: 'RIDE_WAITING_NOT_VERIFIED',
      message: 'Waiting charge requires verified geofence arrival',
    });
  }
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const arrivedAt = asDate(input.arrivedAt);
  const endedAt = input.endedAt ? asDate(input.endedAt) : null;
  const running = !endedAt;
  const reference = endedAt ?? now;
  const freeRaw = Number(input.rateCard?.waitingFreeMinutes ?? RIDE_DEFAULT_WAITING_FREE_MINUTES);
  const freeMinutes = Number.isFinite(freeRaw) && freeRaw >= 0 ? Math.min(240, Math.trunc(freeRaw)) : RIDE_DEFAULT_WAITING_FREE_MINUTES;
  const perMinRaw = Number(input.rateCard?.waitingPerMinPaise ?? RIDE_DEFAULT_WAITING_PER_MIN_PAISE);
  const perMinutePaise =
    Number.isFinite(perMinRaw) && perMinRaw >= 0
      ? Math.max(0, Math.trunc(perMinRaw))
      : RIDE_DEFAULT_WAITING_PER_MIN_PAISE;
  if (!arrivedAt) {
    return {
      arrivalVerified: true,
      arrivedAt: null,
      computedAt: now.toISOString(),
      endedAt: endedAt ? endedAt.toISOString() : null,
      running,
      waitedSeconds: 0,
      waitedMinutes: 0,
      freeMinutes,
      billableMinutes: 0,
      perMinutePaise,
      billablePaise: 0,
      graceEndsAt: null,
    };
  }
  const rawSeconds = Math.max(0, (reference.getTime() - arrivedAt.getTime()) / 1000);
  const waitedSeconds = Math.min(RIDE_MAX_WAITING_MINUTES * 60, Math.floor(rawSeconds));
  const waitedMinutes = Math.min(RIDE_MAX_WAITING_MINUTES, Math.ceil(waitedSeconds / 60));
  const billableMinutes = Math.max(0, waitedMinutes - freeMinutes);
  const billablePaise = billableMinutes * perMinutePaise;
  return {
    arrivalVerified: true,
    arrivedAt: arrivedAt.toISOString(),
    computedAt: now.toISOString(),
    endedAt: endedAt ? endedAt.toISOString() : null,
    running,
    waitedSeconds,
    waitedMinutes,
    freeMinutes,
    billableMinutes,
    perMinutePaise,
    billablePaise,
    graceEndsAt: new Date(arrivedAt.getTime() + freeMinutes * 60_000).toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Realtime event polling helper
// ---------------------------------------------------------------------------

export interface RideRealtimeEventLike {
  seq: number;
  rideId: string;
  type: string;
  data?: Record<string, any>;
  sentAt?: string;
}

export interface FilterRideEventsInput {
  events?: RideRealtimeEventLike[] | null;
  lastSeq?: number | null;
  limit?: number;
  maxSeq?: number | null;
}

export interface FilterRideEventsResult {
  events: RideRealtimeEventLike[];
  nextSeq: number;
  hasMore: boolean;
}

/** Return ride events after `lastSeq`, sorted ascending with a max page size. */
export function filterRideRealtimeEvents(input: FilterRideEventsInput): FilterRideEventsResult {
  const cursor = Math.max(0, Math.trunc(Number(input.lastSeq ?? 0) || 0));
  const limit = Math.min(500, Math.max(1, Math.trunc(Number(input.limit ?? 500) || 500)));
  const all = (Array.isArray(input.events) ? input.events : [])
    .filter((event) => event && Number.isFinite(Number(event.seq)) && Number(event.seq) > cursor)
    .sort((a, b) => Number(a.seq) - Number(b.seq));
  const page = all.slice(0, limit);
  const hasMore = all.length > page.length;
  const nextSeq = page.length ? Number(page[page.length - 1].seq) : Math.max(cursor, Math.trunc(Number(input.maxSeq ?? 0) || 0));
  return {
    events: page.map((event) => ({ ...event, seq: Number(event.seq) })),
    nextSeq,
    hasMore,
  };
}
