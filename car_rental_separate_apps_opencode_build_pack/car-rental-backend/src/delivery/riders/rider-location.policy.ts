import { resolveHeartbeatMaxAgeSeconds } from './rider-eligibility';

export const DELIVERY_LOCATION_DEFAULT_MAX_ACCURACY_M = 150;
export const DELIVERY_LOCATION_MIN_MAX_ACCURACY_M = 5;
export const DELIVERY_LOCATION_MAX_MAX_ACCURACY_M = 500;

export const DELIVERY_LOCATION_DEFAULT_MAX_SPEED_KPH = 120;
export const DELIVERY_LOCATION_MIN_MAX_SPEED_KPH = 20;
export const DELIVERY_LOCATION_MAX_MAX_SPEED_KPH = 300;

export const DELIVERY_LOCATION_DEFAULT_ACTIVE_INTERVAL_SEC = 3;
export const DELIVERY_LOCATION_MIN_ACTIVE_INTERVAL_SEC = 2;
export const DELIVERY_LOCATION_MAX_ACTIVE_INTERVAL_SEC = 4;

export const DELIVERY_LOCATION_DEFAULT_IDLE_INTERVAL_SEC = 20;
export const DELIVERY_LOCATION_MIN_IDLE_INTERVAL_SEC = 15;
export const DELIVERY_LOCATION_MAX_IDLE_INTERVAL_SEC = 30;

export const DELIVERY_LOCATION_ACTIVE_MOVE_THRESHOLD_M = 10;
export const DELIVERY_LOCATION_IDLE_MOVE_THRESHOLD_M = 50;
export const DELIVERY_LOCATION_DEFAULT_FUTURE_SKEW_MS = 5_000;

export const DELIVERY_LOCATION_DEFAULT_SWEEP_INTERVAL_MS = 15_000;
export const DELIVERY_LOCATION_MIN_SWEEP_INTERVAL_MS = 1_000;
export const DELIVERY_LOCATION_MAX_SWEEP_INTERVAL_MS = 60_000;

export const DELIVERY_LOCATION_ACTIVE_JOB_STATUSES = [
  'rider_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'picked_up',
  'in_transit',
  'arrived_drop',
] as const;

export type DeliveryLocationMode = 'active' | 'idle';

export interface DeliveryLocationPolicy {
  /** Reject pings with accuracy worse than this (Plan 8.4 default 50 m). */
  maxAccuracyM: number;
  /** Reject impossible reported and implied speeds above this. */
  maxSpeedKph: number;
  /** Active (assigned/en route/in transit) GPS cadence hint. */
  activeIntervalSec: number;
  /** Online idle GPS cadence hint. */
  idleIntervalSec: number;
  /** Movement distance that warrants an early active ping. */
  activeMoveThresholdM: number;
  /** Movement distance that warrants an early idle ping. */
  idleMoveThresholdM: number;
  /** Timestamp freshness limit (shares the eligibility heartbeat max age, default 45s). */
  staleAfterSec: number;
  /** Reject pings whose client timestamp is further than this in the future. */
  futureSkewMs: number;
  /** Interval for the stale-presence auto-offline sweep. */
  sweepIntervalMs: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function envNumber(env: NodeJS.ProcessEnv | undefined, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * GPS ingestion and adaptive-throttle policy (Chunk 4.3, Plan 8.4).
 * Stale location threshold reuses `DELIVERY_HEARTBEAT_MAX_AGE_SECONDS` (45s)
 * so ingestion freshness and dispatch eligibility cannot drift.
 */
export function resolveDeliveryLocationPolicy(
  env: NodeJS.ProcessEnv = process.env,
): DeliveryLocationPolicy {
  return {
    maxAccuracyM: clamp(
      Math.trunc(
        envNumber(env, 'DELIVERY_LOCATION_INGEST_MAX_ACCURACY_M', DELIVERY_LOCATION_DEFAULT_MAX_ACCURACY_M),
      ),
      DELIVERY_LOCATION_MIN_MAX_ACCURACY_M,
      DELIVERY_LOCATION_MAX_MAX_ACCURACY_M,
    ),
    maxSpeedKph: clamp(
      envNumber(env, 'DELIVERY_LOCATION_MAX_SPEED_KPH', DELIVERY_LOCATION_DEFAULT_MAX_SPEED_KPH),
      DELIVERY_LOCATION_MIN_MAX_SPEED_KPH,
      DELIVERY_LOCATION_MAX_MAX_SPEED_KPH,
    ),
    activeIntervalSec: clamp(
      Math.trunc(
        envNumber(env, 'DELIVERY_LOCATION_ACTIVE_INTERVAL_SEC', DELIVERY_LOCATION_DEFAULT_ACTIVE_INTERVAL_SEC),
      ),
      DELIVERY_LOCATION_MIN_ACTIVE_INTERVAL_SEC,
      DELIVERY_LOCATION_MAX_ACTIVE_INTERVAL_SEC,
    ),
    idleIntervalSec: clamp(
      Math.trunc(
        envNumber(env, 'DELIVERY_LOCATION_IDLE_INTERVAL_SEC', DELIVERY_LOCATION_DEFAULT_IDLE_INTERVAL_SEC),
      ),
      DELIVERY_LOCATION_MIN_IDLE_INTERVAL_SEC,
      DELIVERY_LOCATION_MAX_IDLE_INTERVAL_SEC,
    ),
    activeMoveThresholdM: DELIVERY_LOCATION_ACTIVE_MOVE_THRESHOLD_M,
    idleMoveThresholdM: DELIVERY_LOCATION_IDLE_MOVE_THRESHOLD_M,
    staleAfterSec: resolveHeartbeatMaxAgeSeconds(env),
    futureSkewMs: DELIVERY_LOCATION_DEFAULT_FUTURE_SKEW_MS,
    sweepIntervalMs: clamp(
      Math.trunc(
        envNumber(env, 'DELIVERY_LOCATION_PRESENCE_SWEEP_INTERVAL_MS', DELIVERY_LOCATION_DEFAULT_SWEEP_INTERVAL_MS),
      ),
      DELIVERY_LOCATION_MIN_SWEEP_INTERVAL_MS,
      DELIVERY_LOCATION_MAX_SWEEP_INTERVAL_MS,
    ),
  };
}

export function classifyDeliveryLocationMode(input: {
  jobStatus?: string | null;
  activeJobId?: string | null;
}): DeliveryLocationMode {
  const status = String(input?.jobStatus ?? '').trim();
  if ((DELIVERY_LOCATION_ACTIVE_JOB_STATUSES as readonly string[]).includes(status)) return 'active';
  if (status) return 'idle';
  return input?.activeJobId ? 'active' : 'idle';
}

export function locationThrottleForMode(
  mode: DeliveryLocationMode,
  policy: DeliveryLocationPolicy = resolveDeliveryLocationPolicy(),
): { mode: DeliveryLocationMode; nextPingAfterSec: number; moveThresholdM: number } {
  if (mode === 'active') {
    return {
      mode,
      nextPingAfterSec: policy.activeIntervalSec,
      moveThresholdM: policy.activeMoveThresholdM,
    };
  }
  return {
    mode,
    nextPingAfterSec: policy.idleIntervalSec,
    moveThresholdM: policy.idleMoveThresholdM,
  };
}
