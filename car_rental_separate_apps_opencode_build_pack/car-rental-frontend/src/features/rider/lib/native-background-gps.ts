import {
  RIDER_GPS_HEARTBEAT_MAX_AGE_SEC,
  buildRiderGpsStatusView,
  buildRiderLocationPingPayload,
  decideRiderGpsSend,
  normalizeRiderGpsPermission,
  resolveRiderGpsCapability,
  resolveRiderGpsSchedule,
  riderGpsPermissionLabel,
  validRiderGpsFix,
  type RiderGpsCapability,
  type RiderGpsFix,
  type RiderGpsPermissionState,
  type RiderGpsRuntime,
  type RiderGpsSchedule,
  type RiderGpsStatusView,
  type RiderLocationPingPayload,
} from './rider-gps-policy';

/**
 * Native rider bridge contract (Track 8.5). A Capacitor/React-Native/WebView
 * container injects `globalThis.WheelHouseNative`; the PWA never pretends to
 * have a bridge. Each method maps 1:1 to Android foreground-service location
 * or iOS background location APIs in the native wrapper.
 */
export interface WheelHouseNativeBridge {
  readonly platform: 'android' | 'ios';
  readonly appVersion: string;
  getLocationPermission(): Promise<string>;
  requestLocationPermission(): Promise<string>;
  getBackgroundLocationPermission?(): Promise<string>;
  requestBackgroundLocationPermission?(): Promise<string>;
  startBackgroundLocation(options: {
    intervalMs: number;
    distanceFilterM: number;
  }): Promise<{ started: boolean; reason?: string }>;
  stopBackgroundLocation(): Promise<void>;
  addLocationListener(listener: (fix: Record<string, any>) => void): () => void;
  getBatteryLevel?(): Promise<number | undefined>;
  isMockLocationEnabled?(): Promise<boolean>;
  openAppSettings?(): Promise<void>;
}

export function getNativeRiderBridge(scope: any = undefined): WheelHouseNativeBridge | null {
  const target = scope ?? (typeof window !== 'undefined' ? window : globalThis);
  const raw = (target as any)?.WheelHouseNative ?? (globalThis as any)?.WheelHouseNative;
  if (!raw || typeof raw !== 'object') return null;
  if (raw.platform !== 'android' && raw.platform !== 'ios') return null;
  if (typeof raw.getLocationPermission !== 'function' || typeof raw.requestLocationPermission !== 'function') return null;
  if (typeof raw.startBackgroundLocation !== 'function' || typeof raw.stopBackgroundLocation !== 'function') return null;
  if (typeof raw.addLocationListener !== 'function') return null;
  return raw as WheelHouseNativeBridge;
}

export interface RiderGpsPermissionResult {
  foreground: RiderGpsPermissionState;
  background: RiderGpsPermissionState;
  foregroundGranted: boolean;
  backgroundGranted: boolean;
  readyForBackground: boolean;
  label: string;
}

export async function requestRiderNativeGpsPermissions(
  bridge: WheelHouseNativeBridge,
  options: { request?: boolean } = {},
): Promise<RiderGpsPermissionResult> {
  const request = options.request === true;
  let foregroundRaw: unknown = 'unsupported';
  let backgroundRaw: unknown = 'unsupported';
  try {
    foregroundRaw = request
      ? await bridge.requestLocationPermission()
      : await bridge.getLocationPermission();
  } catch {
    foregroundRaw = 'restricted';
  }
  try {
    if (bridge.requestBackgroundLocationPermission && request) {
      backgroundRaw = await bridge.requestBackgroundLocationPermission();
    } else if (bridge.getBackgroundLocationPermission) {
      backgroundRaw = await bridge.getBackgroundLocationPermission();
    } else {
      backgroundRaw = 'unsupported';
    }
  } catch {
    backgroundRaw = 'restricted';
  }
  const foreground = normalizeRiderGpsPermission(foregroundRaw);
  const background = normalizeRiderGpsPermission(backgroundRaw);
  const foregroundGranted = foreground === 'granted';
  const backgroundGranted = background === 'granted';
  return {
    foreground,
    background,
    foregroundGranted,
    backgroundGranted,
    readyForBackground: foregroundGranted && backgroundGranted,
    label: foregroundGranted
      ? backgroundGranted
        ? 'Background location ready'
        : `Background location: ${riderGpsPermissionLabel(background)}`
      : riderGpsPermissionLabel(foreground),
  };
}

export async function readBrowserRiderGpsPermission(): Promise<RiderGpsPermissionState> {
  if (typeof navigator === 'undefined') return 'unsupported';
  const permissions = (navigator as any).permissions;
  if (permissions && typeof permissions.query === 'function') {
    try {
      const status = await permissions.query({ name: 'geolocation' });
      return normalizeRiderGpsPermission(status?.state);
    } catch {
      /* fall through to geolocation detection */
    }
  }
  return (navigator as any).geolocation ? 'prompt' : 'unsupported';
}

export interface RiderGpsAck {
  accepted?: boolean;
  stale?: boolean;
  reasonCode?: string;
  nextPingAfterSec?: number;
  seq?: number;
}

export type RiderGpsSendFn = (payload: RiderLocationPingPayload) => Promise<RiderGpsAck>;

export interface RiderGpsTrackerOptions {
  bridge?: WheelHouseNativeBridge | null;
  capability?: RiderGpsCapability;
  sendPing: RiderGpsSendFn;
  isOnline: () => boolean;
  isHidden?: () => boolean;
  getDeviceId?: () => string | undefined;
  appVersion?: string;
  watchPosition?: (
    success: (position: any) => void,
    error: (error: any) => void,
    options: PositionOptions,
  ) => number;
  clearWatch?: (id: number) => void;
  readBrowserPermission?: () => Promise<RiderGpsPermissionState>;
  now?: () => Date;
  onStatus?: (view: RiderGpsStatusView) => void;
}

interface TrackerState {
  status: RiderGpsStatusView['status'];
  mode: RiderGpsStatusView['mode'];
  reason?: string;
  permission: RiderGpsPermissionState;
  backgroundPermission?: RiderGpsPermissionState;
  sentCount: number;
  lastFixAt?: string;
  lastPingAt?: string;
  nextPingInSec?: number;
}

/**
 * Rider GPS tracker (Track 8.5): requests permissions honestly, uses the
 * native background bridge when present, and falls back to browser foreground
 * watchPosition in PWA mode (pausing while hidden with PWA_FOREGROUND_ONLY).
 * It only sends real fixes from the bridge/watch callbacks; failures never
 * fabricate coordinates.
 */
export class RiderGpsTracker {
  readonly capability: RiderGpsCapability;
  private readonly bridge: WheelHouseNativeBridge | null;
  private readonly sendPing: RiderGpsSendFn;
  private readonly isOnline: () => boolean;
  private readonly isHidden: () => boolean;
  private readonly now: () => Date;
  private readonly target: any;
  private state: TrackerState = {
    status: 'idle',
    mode: 'paused',
    permission: 'prompt',
    sentCount: 0,
  };
  private started = false;
  private online = true;
  private activeJob = false;
  private jobId?: string;
  private lastFix: RiderGpsFix | null = null;
  private lastSentAtMs: number | null = null;
  private nextPingAfterSec?: number;
  private seq = 1;
  private listenerUnsubscribe: (() => void) | null = null;
  private watchId: number | null = null;

  constructor(options: RiderGpsTrackerOptions) {
    this.bridge = options.bridge ?? null;
    this.capability =
      options.capability ??
      resolveRiderGpsCapability({
        nativePlatform: this.bridge?.platform ?? null,
        bridgePresent: Boolean(this.bridge),
        appVersion: options.appVersion ?? this.bridge?.appVersion,
      });
    this.sendPing = options.sendPing;
    this.isOnline = options.isOnline;
    this.isHidden = options.isHidden ?? (() => typeof document !== 'undefined' && document.visibilityState === 'hidden');
    this.now = options.now ?? (() => new Date());
    this.target = options;
  }

  snapshot(): RiderGpsStatusView {
    return buildRiderGpsStatusView({
      capability: this.capability,
      permission: this.state.permission,
      ...(this.state.backgroundPermission ? { backgroundPermission: this.state.backgroundPermission } : {}),
      status: this.state.status,
      mode: this.state.mode,
      ...(this.state.reason ? { reason: this.state.reason } : {}),
      sentCount: this.state.sentCount,
      ...(this.state.lastFixAt ? { lastFixAt: this.state.lastFixAt } : {}),
      ...(this.state.lastPingAt ? { lastPingAt: this.state.lastPingAt } : {}),
      ...(this.state.nextPingInSec !== undefined ? { nextPingInSec: this.state.nextPingInSec } : {}),
    });
  }

  private emit(): void {
    const options = this.target as RiderGpsTrackerOptions;
    try {
      options.onStatus?.(this.snapshot());
    } catch {
      /* UI status callback is additive */
    }
  }

  private schedule(): RiderGpsSchedule {
    const hidden = this.capability.runtime === 'pwa' ? this.isHidden() : false;
    return resolveRiderGpsSchedule({
      runtime: this.capability.runtime,
      online: this.online,
      activeJob: this.activeJob,
      hidden,
      nextPingAfterSec: this.nextPingAfterSec,
    });
  }

  async requestPermissions(options: { request?: boolean } = {}): Promise<RiderGpsPermissionResult> {
    if (this.capability.runtime === 'native' && this.bridge) {
      const result = await requestRiderNativeGpsPermissions(this.bridge, options);
      this.state.permission = result.foreground;
      this.state.backgroundPermission = result.background;
      this.emit();
      return result;
    }
    const optionsWithReader = this.target as RiderGpsTrackerOptions;
    let permission: RiderGpsPermissionState = 'unsupported';
    try {
      permission = optionsWithReader.readBrowserPermission
        ? await optionsWithReader.readBrowserPermission()
        : await readBrowserRiderGpsPermission();
    } catch {
      permission = 'unsupported';
    }
    this.state.permission = permission;
    this.emit();
    const granted = permission === 'granted' || permission === 'prompt';
    return {
      foreground: permission,
      background: 'unsupported',
      foregroundGranted: granted,
      backgroundGranted: false,
      readyForBackground: false,
      label: granted && permission === 'prompt'
        ? 'Browser will ask for location permission when watch starts'
        : riderGpsPermissionLabel(permission),
    };
  }

  private clearWatch(): void {
    if (this.watchId !== null) {
      const options = this.target as RiderGpsTrackerOptions;
      try {
        const clear = options.clearWatch ?? ((id: number) => (navigator as any)?.geolocation?.clearWatch?.(id));
        clear?.(this.watchId);
      } catch {
        /* best-effort clear */
      }
      this.watchId = null;
    }
  }

  private startBrowserWatch(): boolean {
    this.clearWatch();
    const options = this.target as RiderGpsTrackerOptions;
    const watch =
      options.watchPosition ??
      (typeof navigator !== 'undefined' && (navigator as any).geolocation?.watchPosition
        ? (success: (position: any) => void, error: (err: any) => void, opts: PositionOptions) =>
            (navigator as any).geolocation.watchPosition(success, error, opts)
        : undefined);
    if (!watch) {
      this.state = { ...this.state, status: 'error', mode: 'paused', reason: 'GEOLOCATION_UNAVAILABLE' };
      this.emit();
      return false;
    }
    try {
      this.watchId = watch(
        (position: any) => {
          const coords = position?.coords || position;
          void this.handleFix({
            lat: Number(coords?.latitude ?? coords?.lat),
            lng: Number(coords?.longitude ?? coords?.lng),
            accuracyM: Number(coords?.accuracy ?? coords?.accuracyM),
            heading: coords?.heading,
            speedKph: coords?.speed !== undefined ? Number(coords.speed) * 3.6 : coords?.speedKph,
            ts: position?.timestamp ?? coords?.ts,
          });
        },
        (error: any) => {
          const code = Number(error?.code);
          if (code === 1) {
            this.state = { ...this.state, status: 'denied', mode: 'paused', permission: 'denied', reason: 'LOCATION_PERMISSION_DENIED' };
          } else {
            this.state = { ...this.state, status: 'error', mode: 'paused', reason: 'GEOLOCATION_ERROR' };
          }
          this.emit();
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
      );
      return true;
    } catch {
      this.state = { ...this.state, status: 'error', mode: 'paused', reason: 'GEOLOCATION_WATCH_FAILED' };
      this.emit();
      return false;
    }
  }

  async start(input: { online: boolean; activeJob: boolean; jobId?: string }): Promise<boolean> {
    this.online = input.online === true;
    this.activeJob = input.activeJob === true;
    this.jobId = input.jobId ? String(input.jobId) : undefined;
    this.started = true;
    if (!this.online) {
      this.state = { ...this.state, status: 'paused', mode: 'paused', reason: 'SHIFT_OFFLINE' };
      this.emit();
      return false;
    }
    if (this.capability.runtime === 'native' && this.bridge) {
      this.state = { ...this.state, status: 'requesting', reason: undefined };
      this.emit();
      const permissions = await requestRiderNativeGpsPermissions(this.bridge, { request: true });
      this.state.permission = permissions.foreground;
      this.state.backgroundPermission = permissions.background;
      if (!permissions.foregroundGranted) {
        this.state = { ...this.state, status: 'denied', mode: 'paused', reason: 'LOCATION_PERMISSION_DENIED' };
        this.emit();
        return false;
      }
      if (!permissions.backgroundGranted) {
        this.state = { ...this.state, status: 'denied', mode: 'paused', reason: 'BACKGROUND_LOCATION_PERMISSION_DENIED' };
        this.emit();
        return false;
      }
      const schedule = this.schedule();
      try {
        const result = await this.bridge.startBackgroundLocation({
          intervalMs: Math.max(1000, schedule.intervalMs),
          distanceFilterM: schedule.distanceFilterM,
        });
        if (!result?.started) {
          this.state = {
            ...this.state,
            status: 'error',
            mode: 'paused',
            reason: `START_FAILED:${String(result?.reason || 'unknown').slice(0, 80)}`,
          };
          this.emit();
          return false;
        }
      } catch {
        this.state = { ...this.state, status: 'error', mode: 'paused', reason: 'START_FAILED:BRIDGE_ERROR' };
        this.emit();
        return false;
      }
      this.listenerUnsubscribe?.();
      try {
        this.listenerUnsubscribe = this.bridge.addLocationListener((fix) => {
          void this.handleFix(fix);
        });
      } catch {
        this.listenerUnsubscribe = null;
      }
      this.state = { ...this.state, status: 'tracking', mode: schedule.mode, reason: schedule.reason };
      this.emit();
      return true;
    }

    const permission = await this.requestPermissions({ request: false });
    if (permission.foreground === 'denied' || permission.foreground === 'restricted') {
      this.state = {
        ...this.state,
        status: 'denied',
        mode: 'paused',
        reason: permission.foreground === 'denied' ? 'LOCATION_PERMISSION_DENIED' : 'LOCATION_PERMISSION_RESTRICTED',
      };
      this.emit();
      return false;
    }
    const schedule = this.schedule();
    if (schedule.mode === 'paused') {
      this.state = { ...this.state, status: 'paused', mode: 'paused', reason: schedule.reason };
      this.emit();
      return false;
    }
    if (!this.startBrowserWatch()) return false;
    this.state = { ...this.state, status: 'tracking', mode: schedule.mode, reason: schedule.reason };
    this.emit();
    return true;
  }

  async updateShift(input: { online?: boolean; activeJob?: boolean; jobId?: string }): Promise<void> {
    if (input.online !== undefined) this.online = input.online === true;
    if (input.activeJob !== undefined) this.activeJob = input.activeJob === true;
    if (input.jobId !== undefined) this.jobId = input.jobId ? String(input.jobId) : undefined;
    if (!this.started) return;
    const schedule = this.schedule();
    if (schedule.mode === 'paused') {
      if (this.capability.runtime === 'pwa') this.clearWatch();
      else if (this.bridge) {
        try {
          await this.bridge.stopBackgroundLocation();
        } catch {
          /* best effort pause */
        }
      }
      this.state = { ...this.state, status: 'paused', mode: 'paused', reason: schedule.reason };
      this.emit();
      return;
    }
    if (this.capability.runtime === 'native' && this.bridge) {
      try {
        const result = await this.bridge.startBackgroundLocation({
          intervalMs: Math.max(1000, schedule.intervalMs),
          distanceFilterM: schedule.distanceFilterM,
        });
        if (!result?.started) {
          this.state = { ...this.state, status: 'error', mode: 'paused', reason: 'START_FAILED:SCHEDULE_UPDATE' };
          this.emit();
          return;
        }
      } catch {
        this.state = { ...this.state, status: 'error', mode: 'paused', reason: 'START_FAILED:SCHEDULE_UPDATE' };
        this.emit();
        return;
      }
    } else if (this.capability.runtime === 'pwa' && this.watchId === null) {
      if (!this.startBrowserWatch()) return;
    }
    this.state = { ...this.state, status: 'tracking', mode: schedule.mode, reason: schedule.reason };
    this.emit();
  }

  async setVisibility(hidden: boolean): Promise<void> {
    if (this.capability.runtime === 'native') return;
    if (hidden) {
      this.clearWatch();
      if (this.started) {
        this.state = { ...this.state, status: 'paused', mode: 'paused', reason: 'PWA_FOREGROUND_ONLY' };
        this.emit();
      }
      return;
    }
    if (this.started && this.isOnline()) {
      if (this.watchId === null) {
        if (!this.startBrowserWatch()) return;
      }
      const schedule = this.schedule();
      this.state = { ...this.state, status: 'tracking', mode: schedule.mode, reason: schedule.reason };
      this.emit();
    }
  }

  async handleFix(rawFix: unknown): Promise<{ sent: boolean; reason: string }> {
    if (!this.started || !this.isOnline()) return { sent: false, reason: 'NOT_TRACKING' };
    const schedule = this.schedule();
    if (schedule.mode === 'paused') {
      this.state = { ...this.state, mode: 'paused', reason: schedule.reason };
      this.emit();
      return { sent: false, reason: schedule.reason };
    }
    if (!validRiderGpsFix(rawFix)) {
      this.state = { ...this.state, reason: 'INVALID_FIX' };
      this.emit();
      return { sent: false, reason: 'INVALID_FIX' };
    }
    const fix: RiderGpsFix = {
      lat: Number(rawFix.lat),
      lng: Number(rawFix.lng),
      accuracyM: Number(rawFix.accuracyM),
      ...(rawFix.heading !== undefined ? { heading: Number(rawFix.heading) } : {}),
      ...(rawFix.speedKph !== undefined ? { speedKph: Number(rawFix.speedKph) } : {}),
      ...(rawFix.batteryPct !== undefined ? { batteryPct: Number(rawFix.batteryPct) } : {}),
      ...(rawFix.ts !== undefined ? { ts: rawFix.ts } : {}),
      ...(rawFix.mockLocationFlagged === true ? { mockLocationFlagged: true } : {}),
    };
    const now = this.now();
    const decision = decideRiderGpsSend({
      nowMs: now.getTime(),
      schedule,
      fix,
      lastFix: this.lastFix,
      lastSentAtMs: this.lastSentAtMs,
    });
    if (!decision.send) {
      this.state = { ...this.state, mode: schedule.mode, reason: decision.reason };
      this.emit();
      return { sent: false, reason: decision.reason };
    }
    const options = this.target as RiderGpsTrackerOptions;
    let batteryPct = fix.batteryPct;
    if (batteryPct === undefined) {
      try {
        const battery = this.bridge?.getBatteryLevel ? await this.bridge.getBatteryLevel() : undefined;
        if (battery !== undefined && Number.isFinite(Number(battery))) batteryPct = Number(battery);
      } catch {
        /* optional battery */
      }
    }
    let mockFlagged = fix.mockLocationFlagged === true;
    if (!mockFlagged) {
      try {
        mockFlagged = Boolean(this.bridge?.isMockLocationEnabled ? await this.bridge.isMockLocationEnabled() : false);
      } catch {
        mockFlagged = false;
      }
    }
    let payload: RiderLocationPingPayload;
    try {
      payload = buildRiderLocationPingPayload({
        fix: { ...fix, ...(batteryPct !== undefined ? { batteryPct } : {}), ...(mockFlagged ? { mockLocationFlagged: true } : {}) },
        seq: this.seq,
        runtime: this.capability.runtime,
        nativePlatform: this.capability.platform === 'pwa' ? null : this.capability.platform,
        now,
        ...(this.jobId ? { jobId: this.jobId } : {}),
        ...(options.getDeviceId?.() ? { deviceId: options.getDeviceId() } : {}),
        ...(options.appVersion || this.capability.appVersion
          ? { appVersion: options.appVersion ?? this.capability.appVersion }
          : {}),
        ...(batteryPct !== undefined ? { batteryPct } : {}),
      });
    } catch (error: any) {
      this.state = { ...this.state, reason: String(error?.message || 'INVALID_FIX').slice(0, 120) };
      this.emit();
      return { sent: false, reason: 'INVALID_FIX' };
    }
    this.seq += 1;
    this.lastFix = fix;
    this.lastSentAtMs = now.getTime();
    this.state = { ...this.state, lastFixAt: now.toISOString(), mode: schedule.mode };
    try {
      const ack = await this.sendPing(payload);
      if (ack?.nextPingAfterSec !== undefined && Number.isFinite(Number(ack.nextPingAfterSec))) {
        this.nextPingAfterSec = Number(ack.nextPingAfterSec);
        this.state.nextPingInSec = this.nextPingAfterSec;
      }
      if (ack?.accepted === false || ack?.stale === true) {
        this.state.reason = String(ack?.reasonCode || 'PING_REJECTED').slice(0, 120);
        this.emit();
        return { sent: false, reason: this.state.reason };
      }
      this.state.sentCount += 1;
      this.state.lastPingAt = now.toISOString();
      this.state.reason = decision.reason;
      this.emit();
      return { sent: true, reason: decision.reason };
    } catch (error: any) {
      this.state.reason = 'SEND_FAILED';
      this.emit();
      return { sent: false, reason: 'SEND_FAILED' };
    }
  }

  async stop(): Promise<void> {
    this.started = false;
    this.clearWatch();
    try {
      this.listenerUnsubscribe?.();
    } catch {
      /* ignore */
    }
    this.listenerUnsubscribe = null;
    if (this.bridge) {
      try {
        await this.bridge.stopBackgroundLocation();
      } catch {
        /* best effort */
      }
    }
    this.state = { ...this.state, status: 'idle', mode: 'paused', reason: 'STOPPED', nextPingInSec: undefined };
    this.emit();
  }

  /** Last server-acknowledged heartbeat threshold is kept in sync with backend policy. */
  static readonly heartbeatMaxAgeSec = RIDER_GPS_HEARTBEAT_MAX_AGE_SEC;
}
