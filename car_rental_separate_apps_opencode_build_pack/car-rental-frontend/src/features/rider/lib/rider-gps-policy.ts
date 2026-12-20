/**
 * Rider GPS capability / adaptive scheduling / ping payload rules (Track 8.5).
 *
 * PWA first (D12): browser background geolocation is throttled or suspended
 * when the tab is hidden or the screen locks, so PWA mode is explicitly
 * foreground-only. Native Android/iOS bridge mode can use background location
 * only after OS permissions are granted; these rules never fabricate a fix.
 */

export type RiderGpsRuntime = 'native' | 'pwa';
export type RiderNativePlatform = 'android' | 'ios';
export type RiderGpsPermissionState = 'granted' | 'denied' | 'prompt' | 'restricted' | 'unsupported';
export type RiderGpsScheduleMode = 'active' | 'idle' | 'paused';

export const RIDER_GPS_ACTIVE_INTERVAL_SEC = 3;
export const RIDER_GPS_ACTIVE_MIN_SEC = 2;
export const RIDER_GPS_ACTIVE_MAX_SEC = 4;
export const RIDER_GPS_IDLE_INTERVAL_SEC = 20;
export const RIDER_GPS_IDLE_MIN_SEC = 15;
export const RIDER_GPS_IDLE_MAX_SEC = 30;
export const RIDER_GPS_ACTIVE_DISTANCE_M = 10;
export const RIDER_GPS_IDLE_DISTANCE_M = 50;
export const RIDER_GPS_HEARTBEAT_MAX_AGE_SEC = 45;
export const RIDER_GPS_MIN_SEND_INTERVAL_MS = 1500;

export const RIDER_GPS_PWA_DISCLOSURE =
  'PWA foreground GPS only: browsers throttle or suspend location when the tab is hidden or the screen is locked. Keep the job screen open while en route; reliable background tracking requires the native rider app.';
export const RIDER_GPS_NATIVE_ANDROID_DISCLOSURE =
  'Native Android background GPS uses a foreground service with a persistent notification; it starts only while you are online with background location permission granted.';
export const RIDER_GPS_NATIVE_IOS_DISCLOSURE =
  'Native iOS background GPS requires Always location permission and the location background mode enabled; it starts only while you are online and never claims a fix without one from the OS.';

export interface RiderGpsCapability {
  runtime: RiderGpsRuntime;
  platform: RiderNativePlatform | 'pwa';
  foregroundOnly: boolean;
  backgroundTrackingSupported: boolean;
  label: string;
  disclosure: string;
  requiredPermissions: string[];
  appVersion?: string;
}

export interface RiderGpsCapabilityInput {
  nativePlatform?: RiderNativePlatform | null;
  bridgePresent?: boolean;
  appVersion?: string;
}

export function resolveRiderGpsCapability(input: RiderGpsCapabilityInput = {}): RiderGpsCapability {
  const platform = input.nativePlatform === 'android' || input.nativePlatform === 'ios' ? input.nativePlatform : null;
  const native = Boolean(input.bridgePresent && platform);
  if (native && platform === 'android') {
    return {
      runtime: 'native',
      platform: 'android',
      foregroundOnly: false,
      backgroundTrackingSupported: true,
      label: 'Native Android background GPS',
      disclosure: RIDER_GPS_NATIVE_ANDROID_DISCLOSURE,
      requiredPermissions: ['foreground_location', 'background_location', 'notifications'],
      ...(input.appVersion ? { appVersion: String(input.appVersion) } : {}),
    };
  }
  if (native && platform === 'ios') {
    return {
      runtime: 'native',
      platform: 'ios',
      foregroundOnly: false,
      backgroundTrackingSupported: true,
      label: 'Native iOS background GPS',
      disclosure: RIDER_GPS_NATIVE_IOS_DISCLOSURE,
      requiredPermissions: ['when_in_use_location', 'always_location', 'background_location_mode'],
      ...(input.appVersion ? { appVersion: String(input.appVersion) } : {}),
    };
  }
  return {
    runtime: 'pwa',
    platform: 'pwa',
    foregroundOnly: true,
    backgroundTrackingSupported: false,
    label: 'PWA foreground GPS only',
    disclosure: RIDER_GPS_PWA_DISCLOSURE,
    requiredPermissions: ['foreground_location'],
  };
}

export function normalizeRiderGpsPermission(raw: unknown): RiderGpsPermissionState {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === 'granted' || value === 'always' || value === 'allowed') return 'granted';
  if (value === 'denied' || value === 'never') return 'denied';
  if (value === 'restricted' || value === 'disabled') return 'restricted';
  if (value === 'prompt' || value === 'prompt-with-rationale' || value === 'when_in_use') return 'prompt';
  return 'unsupported';
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export interface RiderGpsScheduleInput {
  runtime: RiderGpsRuntime;
  online: boolean;
  activeJob: boolean;
  hidden?: boolean;
  nextPingAfterSec?: number;
}

export interface RiderGpsSchedule {
  mode: RiderGpsScheduleMode;
  intervalMs: number;
  distanceFilterM: number;
  backgroundAllowed: boolean;
  reason: string;
}

/**
 * Adaptive GPS schedule mirroring server policy: active job 2-4s / 10 m, idle
 * 15-30s / 50 m. Hidden PWA tabs pause with explicit foreground-only reason;
 * native mode continues only when online.
 */
export function resolveRiderGpsSchedule(input: RiderGpsScheduleInput): RiderGpsSchedule {
  const runtime: RiderGpsRuntime = input.runtime === 'native' ? 'native' : 'pwa';
  if (!input.online) {
    return {
      mode: 'paused',
      intervalMs: 0,
      distanceFilterM: 0,
      backgroundAllowed: false,
      reason: 'SHIFT_OFFLINE',
    };
  }
  if (runtime === 'pwa' && input.hidden === true) {
    return {
      mode: 'paused',
      intervalMs: 0,
      distanceFilterM: 0,
      backgroundAllowed: false,
      reason: 'PWA_FOREGROUND_ONLY',
    };
  }
  const hint = Number(input.nextPingAfterSec);
  if (input.activeJob) {
    const sec = Number.isFinite(hint) && hint > 0
      ? clamp(hint, RIDER_GPS_ACTIVE_MIN_SEC, RIDER_GPS_ACTIVE_MAX_SEC)
      : RIDER_GPS_ACTIVE_INTERVAL_SEC;
    return {
      mode: 'active',
      intervalMs: Math.round(sec * 1000),
      distanceFilterM: RIDER_GPS_ACTIVE_DISTANCE_M,
      backgroundAllowed: runtime === 'native',
      reason: 'ACTIVE_JOB',
    };
  }
  const sec = Number.isFinite(hint) && hint > 0
    ? clamp(hint, RIDER_GPS_IDLE_MIN_SEC, RIDER_GPS_IDLE_MAX_SEC)
    : RIDER_GPS_IDLE_INTERVAL_SEC;
  return {
    mode: 'idle',
    intervalMs: Math.round(sec * 1000),
    distanceFilterM: RIDER_GPS_IDLE_DISTANCE_M,
    backgroundAllowed: runtime === 'native',
    reason: 'IDLE_ONLINE',
  };
}

export interface RiderGpsFix {
  lat: number;
  lng: number;
  accuracyM: number;
  heading?: number;
  speedKph?: number;
  batteryPct?: number;
  ts?: string | number;
  mockLocationFlagged?: boolean;
}

export function validRiderGpsFix(fix: unknown): fix is RiderGpsFix {
  if (!fix || typeof fix !== 'object') return false;
  const row = fix as Record<string, any>;
  const lat = Number(row.lat);
  const lng = Number(row.lng);
  const accuracy = Number(row.accuracyM);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(accuracy)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || accuracy < 0 || accuracy > 5000) return false;
  if (row.heading !== undefined && (!Number.isFinite(Number(row.heading)) || Number(row.heading) < 0 || Number(row.heading) > 360)) {
    return false;
  }
  if (row.speedKph !== undefined && (!Number.isFinite(Number(row.speedKph)) || Number(row.speedKph) < 0 || Number(row.speedKph) > 300)) {
    return false;
  }
  if (row.batteryPct !== undefined && (!Number.isFinite(Number(row.batteryPct)) || Number(row.batteryPct) < 0 || Number(row.batteryPct) > 100)) {
    return false;
  }
  return true;
}

function distanceMeters(a: RiderGpsFix, b: RiderGpsFix): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earth = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface RiderGpsSendDecision {
  send: boolean;
  reason: 'first_fix' | 'moved' | 'heartbeat_due' | 'not_moved' | 'too_soon';
  movedM: number;
}

export interface RiderGpsSendDecisionInput {
  nowMs: number;
  schedule: RiderGpsSchedule;
  fix: RiderGpsFix;
  lastFix?: RiderGpsFix | null;
  lastSentAtMs?: number | null;
  force?: boolean;
}

/** Decide whether a real fix should be sent now based on movement + heartbeat interval. */
export function decideRiderGpsSend(input: RiderGpsSendDecisionInput): RiderGpsSendDecision {
  if (!input.lastFix || input.lastSentAtMs === null || input.lastSentAtMs === undefined) {
    return { send: input.schedule.mode !== 'paused', reason: 'first_fix', movedM: 0 };
  }
  if (input.schedule.mode === 'paused') {
    return { send: false, reason: 'too_soon', movedM: distanceMeters(input.lastFix, input.fix) };
  }
  const movedM = distanceMeters(input.lastFix, input.fix);
  if (input.force) return { send: true, reason: movedM >= input.schedule.distanceFilterM ? 'moved' : 'heartbeat_due', movedM };
  const elapsed = input.nowMs - input.lastSentAtMs;
  if (elapsed < RIDER_GPS_MIN_SEND_INTERVAL_MS) {
    return { send: false, reason: 'too_soon', movedM };
  }
  if (movedM >= input.schedule.distanceFilterM) {
    return { send: true, reason: 'moved', movedM };
  }
  if (elapsed >= input.schedule.intervalMs) {
    return { send: true, reason: 'heartbeat_due', movedM };
  }
  return { send: false, reason: 'not_moved', movedM };
}

export interface RiderLocationPingPayload {
  lat: number;
  lng: number;
  accuracyM: number;
  seq: number;
  ts: string;
  heading?: number;
  speedKph?: number;
  batteryPct?: number;
  jobId?: string;
  platform: 'pwa' | 'android' | 'ios';
  deviceId?: string;
  appVersion?: string;
  mockLocationFlagged?: boolean;
}

export interface BuildRiderLocationPingInput {
  fix: RiderGpsFix;
  seq: number;
  runtime: RiderGpsRuntime;
  nativePlatform?: RiderNativePlatform | null;
  now: Date;
  jobId?: string;
  deviceId?: string;
  appVersion?: string;
  batteryPct?: number;
}

/** Build the validated API ping; timestamps come from the real fix or explicitly from now. */
export function buildRiderLocationPingPayload(input: BuildRiderLocationPingInput): RiderLocationPingPayload {
  if (!validRiderGpsFix(input.fix)) throw new Error('Invalid GPS fix; ping was not created.');
  const seq = Math.trunc(Number(input.seq));
  if (!Number.isFinite(seq) || seq < 1) throw new Error('A positive ping sequence is required.');
  const platform: 'pwa' | 'android' | 'ios' =
    input.runtime === 'native'
      ? input.nativePlatform === 'ios'
        ? 'ios'
        : 'android'
      : 'pwa';
  const rawTs = input.fix.ts;
  const parsedTs = rawTs !== undefined ? new Date(rawTs) : input.now;
  const ts = Number.isFinite(parsedTs.getTime()) ? parsedTs : input.now;
  const battery =
    input.fix.batteryPct !== undefined
      ? Math.round(Number(input.fix.batteryPct))
      : input.batteryPct !== undefined && Number.isFinite(Number(input.batteryPct))
        ? Math.round(clamp(Number(input.batteryPct), 0, 100))
        : undefined;
  return {
    lat: Number(input.fix.lat),
    lng: Number(input.fix.lng),
    accuracyM: Math.max(0, Math.round(Number(input.fix.accuracyM))),
    seq,
    ts: ts.toISOString(),
    ...(input.fix.heading !== undefined ? { heading: Number(input.fix.heading) } : {}),
    ...(input.fix.speedKph !== undefined ? { speedKph: Number(input.fix.speedKph) } : {}),
    ...(battery !== undefined ? { batteryPct: battery } : {}),
    ...(input.jobId ? { jobId: input.jobId } : {}),
    platform,
    ...(input.deviceId ? { deviceId: input.deviceId } : {}),
    ...(input.appVersion ? { appVersion: input.appVersion } : {}),
    ...(input.fix.mockLocationFlagged === true ? { mockLocationFlagged: true } : {}),
  };
}

export function riderGpsRetryBackoffMs(attempt: number, baseMs = 3000, maxMs = 60000): number {
  const safeAttempt = Math.max(1, Math.trunc(Number(attempt) || 1));
  const base = Math.max(250, Number.isFinite(baseMs) ? baseMs : 3000);
  const max = Math.max(base, Number.isFinite(maxMs) ? maxMs : 60000);
  return Math.min(max, base * 2 ** (safeAttempt - 1));
}

export interface RiderGpsStatusView {
  runtime: RiderGpsRuntime;
  platform: RiderNativePlatform | 'pwa';
  foregroundOnly: boolean;
  backgroundTrackingSupported: boolean;
  label: string;
  disclosure: string;
  permission: RiderGpsPermissionState;
  backgroundPermission?: RiderGpsPermissionState;
  status: 'idle' | 'requesting' | 'tracking' | 'paused' | 'denied' | 'error';
  mode: RiderGpsScheduleMode;
  reason?: string;
  sentCount: number;
  lastFixAt?: string;
  lastPingAt?: string;
  nextPingInSec?: number;
  appVersion?: string;
}

export function buildRiderGpsStatusView(input: {
  capability: RiderGpsCapability;
  permission: RiderGpsPermissionState;
  backgroundPermission?: RiderGpsPermissionState;
  status: RiderGpsStatusView['status'];
  mode?: RiderGpsScheduleMode;
  reason?: string;
  sentCount?: number;
  lastFixAt?: string;
  lastPingAt?: string;
  nextPingInSec?: number;
}): RiderGpsStatusView {
  return {
    runtime: input.capability.runtime,
    platform: input.capability.platform,
    foregroundOnly: input.capability.foregroundOnly,
    backgroundTrackingSupported: input.capability.backgroundTrackingSupported,
    label: input.capability.label,
    disclosure: input.capability.disclosure,
    permission: input.permission,
    ...(input.backgroundPermission ? { backgroundPermission: input.backgroundPermission } : {}),
    status: input.status,
    mode: input.mode ?? 'paused',
    ...(input.reason ? { reason: input.reason } : {}),
    sentCount: Math.max(0, Math.trunc(Number(input.sentCount) || 0)),
    ...(input.lastFixAt ? { lastFixAt: input.lastFixAt } : {}),
    ...(input.lastPingAt ? { lastPingAt: input.lastPingAt } : {}),
    ...(input.nextPingInSec !== undefined ? { nextPingInSec: input.nextPingInSec } : {}),
    ...(input.capability.appVersion ? { appVersion: input.capability.appVersion } : {}),
  };
}

export function riderGpsPermissionLabel(state: RiderGpsPermissionState): string {
  if (state === 'granted') return 'Location permission granted';
  if (state === 'denied') return 'Location permission denied - enable it in system settings';
  if (state === 'restricted') return 'Location permission restricted by device policy';
  if (state === 'prompt') return 'Location permission not decided yet';
  return 'Location permission unsupported on this device';
}
