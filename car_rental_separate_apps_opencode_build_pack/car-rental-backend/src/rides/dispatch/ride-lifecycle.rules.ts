/**
 * Local Rides offer/assignment lifecycle policy rules (Phase 2.4). Pure, no I/O.
 *
 * Centralizes configurable thresholds for:
 *  - expiry/decline re-wave behavior,
 *  - driver-cancel re-match policy,
 *  - silent re-match when an accepted driver stalls before pickup (keeps the
 *    locked fare; only the search restarts),
 *  - lifecycle ticker interval.
 */

export const RIDE_STALL_REMATCH_DEFAULT_ENABLED = true;
export const RIDE_STALL_REMATCH_DEFAULT_SECONDS = 180;
export const RIDE_STALL_REMATCH_MIN_SECONDS = 30;
export const RIDE_STALL_REMATCH_MAX_SECONDS = 3600;
export const RIDE_STALL_LOCATION_FRESH_DEFAULT_SECONDS = 45;
export const RIDE_STALL_LOCATION_FRESH_MIN_SECONDS = 5;
export const RIDE_STALL_LOCATION_FRESH_MAX_SECONDS = 300;
export const RIDE_MAX_SILENT_REMATCHES_DEFAULT = 2;
export const RIDE_MAX_SILENT_REMATCHES_MAX = 10;
export const RIDE_REMATCH_ON_DRIVER_CANCEL_DEFAULT = true;
export const RIDE_REWAVE_ON_DECLINE_DEFAULT = true;
export const RIDE_REWAVE_ON_EXPIRY_DEFAULT = true;
export const RIDE_LIFECYCLE_TICK_INTERVAL_DEFAULT_MS = 5000;
export const RIDE_LIFECYCLE_TICK_INTERVAL_MIN_MS = 1000;
export const RIDE_LIFECYCLE_TICK_INTERVAL_MAX_MS = 60000;

export interface RideStallRematchPolicy {
  enabled: boolean;
  thresholdSeconds: number;
  locationFreshSeconds: number;
  maxRematches: number;
}

export interface RideLifecyclePolicy {
  stallRematch: RideStallRematchPolicy;
  rematchOnDriverCancel: boolean;
  rewaveOnDecline: boolean;
  rewaveOnExpiry: boolean;
  tickIntervalMs: number;
}

function parseBool(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const value = String(raw).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(value)) return true;
  if (['0', 'false', 'no', 'off'].includes(value)) return false;
  return fallback;
}

function parseNumberInRange(raw: unknown, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(num)));
}

export function resolveRideStallRematchPolicy(
  env: NodeJS.ProcessEnv = process.env,
): RideStallRematchPolicy {
  return {
    enabled: parseBool(env?.RIDE_STALL_REMATCH_ENABLED, RIDE_STALL_REMATCH_DEFAULT_ENABLED),
    thresholdSeconds: parseNumberInRange(
      env?.RIDE_STALL_REMATCH_SECONDS,
      RIDE_STALL_REMATCH_DEFAULT_SECONDS,
      RIDE_STALL_REMATCH_MIN_SECONDS,
      RIDE_STALL_REMATCH_MAX_SECONDS,
    ),
    locationFreshSeconds: parseNumberInRange(
      env?.RIDE_STALL_LOCATION_FRESH_SECONDS,
      RIDE_STALL_LOCATION_FRESH_DEFAULT_SECONDS,
      RIDE_STALL_LOCATION_FRESH_MIN_SECONDS,
      RIDE_STALL_LOCATION_FRESH_MAX_SECONDS,
    ),
    maxRematches: parseNumberInRange(
      env?.RIDE_MAX_SILENT_REMATCHES,
      RIDE_MAX_SILENT_REMATCHES_DEFAULT,
      0,
      RIDE_MAX_SILENT_REMATCHES_MAX,
    ),
  };
}

export function resolveRideRematchOnDriverCancel(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseBool(env?.RIDE_REMATCH_ON_DRIVER_CANCEL, RIDE_REMATCH_ON_DRIVER_CANCEL_DEFAULT);
}

export function resolveRideRewaveOnDecline(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseBool(env?.RIDE_REWAVE_ON_DECLINE, RIDE_REWAVE_ON_DECLINE_DEFAULT);
}

export function resolveRideRewaveOnExpiry(env: NodeJS.ProcessEnv = process.env): boolean {
  return parseBool(env?.RIDE_REWAVE_ON_EXPIRY, RIDE_REWAVE_ON_EXPIRY_DEFAULT);
}

export function resolveRideLifecycleTickIntervalMs(env: NodeJS.ProcessEnv = process.env): number {
  return parseNumberInRange(
    env?.RIDE_LIFECYCLE_TICK_INTERVAL_MS,
    RIDE_LIFECYCLE_TICK_INTERVAL_DEFAULT_MS,
    RIDE_LIFECYCLE_TICK_INTERVAL_MIN_MS,
    RIDE_LIFECYCLE_TICK_INTERVAL_MAX_MS,
  );
}

export function resolveRideLifecyclePolicy(env: NodeJS.ProcessEnv = process.env): RideLifecyclePolicy {
  return {
    stallRematch: resolveRideStallRematchPolicy(env),
    rematchOnDriverCancel: resolveRideRematchOnDriverCancel(env),
    rewaveOnDecline: resolveRideRewaveOnDecline(env),
    rewaveOnExpiry: resolveRideRewaveOnExpiry(env),
    tickIntervalMs: resolveRideLifecycleTickIntervalMs(env),
  };
}

export type RideStallReason =
  | 'DISABLED'
  | 'NOT_PRE_PICKUP'
  | 'MAX_REMATCHES_REACHED'
  | 'ASSIGNED_TIME_MISSING'
  | 'TOO_EARLY'
  | 'DRIVER_MOVING'
  | 'LOCATION_STALE'
  | 'DRIVER_NOT_MOVING';

export interface RideDriverLocationEvidence {
  capturedAt?: Date | string | null;
  lat?: number | null;
  lng?: number | null;
  movingTowardPickup?: boolean;
  stale?: boolean;
}

export interface EvaluateRideStallInput {
  status: string;
  assignedAt?: Date | string | null;
  driverLocation?: RideDriverLocationEvidence | null;
  silentRematchCount?: number | null;
  now?: Date;
  policy?: RideStallRematchPolicy;
  env?: NodeJS.ProcessEnv;
}

export interface RideStallEvaluation {
  stalled: boolean;
  reason: RideStallReason;
  elapsedSeconds: number;
  silentRematchCount: number;
  thresholdSeconds: number;
  locationFreshSeconds: number;
}

const PRE_PICKUP_STALL_STATUSES = new Set(['driver_assigned', 'en_route_pickup']);

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Evaluate whether an accepted driver has stalled before pickup.
 * Stalled = assignment older than threshold AND no fresh GPS evidence of
 * movement toward pickup (missing/stale/non-moving location).
 */
export function evaluateRideDriverStall(input: EvaluateRideStallInput): RideStallEvaluation {
  const policy = input.policy ?? resolveRideStallRematchPolicy(input.env ?? process.env);
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const count = Math.max(0, Math.trunc(Number(input.silentRematchCount) || 0));
  const base = {
    elapsedSeconds: 0,
    silentRematchCount: count,
    thresholdSeconds: policy.thresholdSeconds,
    locationFreshSeconds: policy.locationFreshSeconds,
  };
  if (!policy.enabled) return { stalled: false, reason: 'DISABLED', ...base };
  if (!PRE_PICKUP_STALL_STATUSES.has(String(input.status))) {
    return { stalled: false, reason: 'NOT_PRE_PICKUP', ...base };
  }
  if (count >= policy.maxRematches) {
    return { stalled: false, reason: 'MAX_REMATCHES_REACHED', ...base };
  }
  const assignedAt = asDate(input.assignedAt);
  if (!assignedAt) return { stalled: false, reason: 'ASSIGNED_TIME_MISSING', ...base };
  const elapsedSeconds = Math.max(0, (now.getTime() - assignedAt.getTime()) / 1000);
  base.elapsedSeconds = Math.round(elapsedSeconds * 1000) / 1000;
  if (elapsedSeconds < policy.thresholdSeconds) {
    return { stalled: false, reason: 'TOO_EARLY', ...base };
  }
  const location = input.driverLocation ?? null;
  if (!location || location.stale === true) {
    return { stalled: true, reason: 'LOCATION_STALE', ...base };
  }
  const capturedAt = asDate(location.capturedAt);
  if (!capturedAt) {
    return { stalled: true, reason: 'LOCATION_STALE', ...base };
  }
  const locationAgeSeconds = Math.max(0, (now.getTime() - capturedAt.getTime()) / 1000);
  if (locationAgeSeconds > policy.locationFreshSeconds) {
    return { stalled: true, reason: 'LOCATION_STALE', ...base };
  }
  if (location.movingTowardPickup === true) {
    return { stalled: false, reason: 'DRIVER_MOVING', ...base };
  }
  return { stalled: true, reason: 'DRIVER_NOT_MOVING', ...base };
}
