import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RiderGpsStatusPanel } from '../components/RiderGpsStatusPanel';
import {
  RiderGpsTracker,
  getNativeRiderBridge,
  readBrowserRiderGpsPermission,
  requestRiderNativeGpsPermissions,
  type WheelHouseNativeBridge,
} from './native-background-gps';
import {
  RIDER_GPS_ACTIVE_MAX_SEC,
  RIDER_GPS_IDLE_MAX_SEC,
  decideRiderGpsSend,
  normalizeRiderGpsPermission,
  resolveRiderGpsCapability,
  resolveRiderGpsSchedule,
  riderGpsPermissionLabel,
  validRiderGpsFix,
  type RiderLocationPingPayload,
} from './rider-gps-policy';

describe('rider GPS policy + native background bridge (Track 8.5)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (globalThis as any).WheelHouseNative;
  });

  it('labels PWA foreground-only vs native background capability honestly', () => {
    const pwa = resolveRiderGpsCapability();
    expect(pwa).toMatchObject({
      runtime: 'pwa',
      platform: 'pwa',
      foregroundOnly: true,
      backgroundTrackingSupported: false,
    });
    expect(pwa.disclosure).toContain('foreground GPS only');
    expect(pwa.requiredPermissions).toEqual(['foreground_location']);

    const android = resolveRiderGpsCapability({
      nativePlatform: 'android',
      bridgePresent: true,
      appVersion: '1.2.0',
    });
    expect(android).toMatchObject({
      runtime: 'native',
      platform: 'android',
      foregroundOnly: false,
      backgroundTrackingSupported: true,
      appVersion: '1.2.0',
    });
    expect(android.disclosure).toContain('foreground service');

    const ios = resolveRiderGpsCapability({ nativePlatform: 'ios', bridgePresent: true });
    expect(ios).toMatchObject({ runtime: 'native', platform: 'ios', foregroundOnly: false });
    expect(ios.requiredPermissions).toContain('always_location');

    // A platform without an injected bridge stays an honest PWA.
    expect(
      resolveRiderGpsCapability({ nativePlatform: 'android', bridgePresent: false }),
    ).toMatchObject({ runtime: 'pwa', foregroundOnly: true });

    expect(normalizeRiderGpsPermission('ALWAYS')).toBe('granted');
    expect(normalizeRiderGpsPermission('never')).toBe('denied');
    expect(normalizeRiderGpsPermission('when_in_use')).toBe('prompt');
    expect(normalizeRiderGpsPermission(undefined)).toBe('unsupported');
    expect(riderGpsPermissionLabel('denied')).toContain('denied');
    expect(riderGpsPermissionLabel('restricted')).toContain('restricted');
  });

  it('derives adaptive active/idle schedule and pauses hidden PWA tabs', () => {
    const active = resolveRiderGpsSchedule({
      runtime: 'pwa',
      online: true,
      activeJob: true,
      nextPingAfterSec: 2,
    });
    expect(active).toMatchObject({
      mode: 'active',
      intervalMs: 2000,
      distanceFilterM: 10,
      backgroundAllowed: false,
      reason: 'ACTIVE_JOB',
    });
    expect(
      resolveRiderGpsSchedule({ runtime: 'native', online: true, activeJob: true, nextPingAfterSec: 99 })
        .intervalMs,
    ).toBe(RIDER_GPS_ACTIVE_MAX_SEC * 1000);

    const idle = resolveRiderGpsSchedule({ runtime: 'native', online: true, activeJob: false });
    expect(idle).toMatchObject({
      mode: 'idle',
      intervalMs: 20_000,
      distanceFilterM: 50,
      backgroundAllowed: true,
      reason: 'IDLE_ONLINE',
    });
    expect(
      resolveRiderGpsSchedule({
        runtime: 'native',
        online: true,
        activeJob: false,
        nextPingAfterSec: 600,
      }).intervalMs,
    ).toBe(RIDER_GPS_IDLE_MAX_SEC * 1000);

    expect(
      resolveRiderGpsSchedule({ runtime: 'pwa', online: true, activeJob: true, hidden: true }),
    ).toMatchObject({ mode: 'paused', intervalMs: 0, reason: 'PWA_FOREGROUND_ONLY' });
    expect(
      resolveRiderGpsSchedule({ runtime: 'native', online: true, activeJob: true, hidden: true })
        .mode,
    ).toBe('active');
    expect(
      resolveRiderGpsSchedule({ runtime: 'native', online: false, activeJob: true }),
    ).toMatchObject({ mode: 'paused', reason: 'SHIFT_OFFLINE' });
  });

  it('validates real fixes and sends only on movement, heartbeat or forced ack schedule', () => {
    expect(validRiderGpsFix({ lat: 12.9716, lng: 77.5946, accuracyM: 12 })).toBe(true);
    expect(validRiderGpsFix({ lat: 91, lng: 77, accuracyM: 12 })).toBe(false);
    expect(validRiderGpsFix({ lat: 12.97, lng: 77.59, accuracyM: -1 })).toBe(false);
    expect(validRiderGpsFix({ lat: 12.97, lng: 77.59, accuracyM: 12, heading: 400 })).toBe(false);
    expect(validRiderGpsFix({ lat: 12.97, lng: 77.59, accuracyM: 12, batteryPct: 101 })).toBe(false);
    expect(validRiderGpsFix(null)).toBe(false);

    const schedule = resolveRiderGpsSchedule({ runtime: 'pwa', online: true, activeJob: false });
    const base = { lat: 12.9716, lng: 77.5946, accuracyM: 10 };
    const start = Date.parse('2026-12-20T10:00:00.000Z');
    expect(
      decideRiderGpsSend({ nowMs: start, schedule, fix: base, lastFix: null, lastSentAtMs: null }),
    ).toMatchObject({ send: true, reason: 'first_fix' });

    // Still at the same point before heartbeat: not sent.
    expect(
      decideRiderGpsSend({
        nowMs: start + 2000,
        schedule,
        fix: base,
        lastFix: base,
        lastSentAtMs: start,
      }),
    ).toMatchObject({ send: false, reason: 'not_moved' });

    // Under the minimum send gap even after moving: too_soon.
    expect(
      decideRiderGpsSend({
        nowMs: start + 500,
        schedule,
        fix: { ...base, lat: 12.9725 },
        lastFix: base,
        lastSentAtMs: start,
      }),
    ).toMatchObject({ send: false, reason: 'too_soon' });

    // Moved beyond the idle filter: sends.
    expect(
      decideRiderGpsSend({
        nowMs: start + 3000,
        schedule,
        fix: { ...base, lat: 12.9725 },
        lastFix: base,
        lastSentAtMs: start,
      }),
    ).toMatchObject({ send: true, reason: 'moved' });

    // Heartbeat interval elapsed without movement: sends.
    expect(
      decideRiderGpsSend({
        nowMs: start + 20_000,
        schedule,
        fix: base,
        lastFix: base,
        lastSentAtMs: start,
      }),
    ).toMatchObject({ send: true, reason: 'heartbeat_due' });

    // Paused schedule never sends.
    expect(
      decideRiderGpsSend({
        nowMs: start + 40_000,
        schedule: { ...schedule, mode: 'paused' },
        fix: base,
        lastFix: base,
        lastSentAtMs: start,
      }).send,
    ).toBe(false);
  });

  it('detects a valid native bridge only when every required method exists', () => {
    const valid: WheelHouseNativeBridge = {
      platform: 'android',
      appVersion: '1.0.0',
      getLocationPermission: vi.fn(async () => 'granted'),
      requestLocationPermission: vi.fn(async () => 'granted'),
      getBackgroundLocationPermission: vi.fn(async () => 'granted'),
      requestBackgroundLocationPermission: vi.fn(async () => 'granted'),
      startBackgroundLocation: vi.fn(async () => ({ started: true })),
      stopBackgroundLocation: vi.fn(async () => undefined),
      addLocationListener: vi.fn(() => () => undefined),
    };
    expect(getNativeRiderBridge({ WheelHouseNative: valid })).toBe(valid);
    expect(getNativeRiderBridge({ WheelHouseNative: { platform: 'android' } })).toBeNull();
    expect(
      getNativeRiderBridge({ WheelHouseNative: { ...valid, platform: 'windows' } }),
    ).toBeNull();
    expect(getNativeRiderBridge({})).toBeNull();
  });

  it('reads/requests native permissions and requires both foreground + background', async () => {
    const bridge: WheelHouseNativeBridge = {
      platform: 'ios',
      appVersion: '2.0.0',
      getLocationPermission: vi.fn(async () => 'when_in_use'),
      requestLocationPermission: vi.fn(async () => 'granted'),
      getBackgroundLocationPermission: vi.fn(async () => 'denied'),
      requestBackgroundLocationPermission: vi.fn(async () => 'always'),
      startBackgroundLocation: vi.fn(async () => ({ started: true })),
      stopBackgroundLocation: vi.fn(async () => undefined),
      addLocationListener: vi.fn(() => () => undefined),
    };
    const read = await requestRiderNativeGpsPermissions(bridge, { request: false });
    expect(read).toMatchObject({
      foreground: 'prompt',
      background: 'denied',
      foregroundGranted: false,
      backgroundGranted: false,
      readyForBackground: false,
    });

    const requested = await requestRiderNativeGpsPermissions(bridge, { request: true });
    expect(requested).toMatchObject({
      foreground: 'granted',
      background: 'granted',
      foregroundGranted: true,
      backgroundGranted: true,
      readyForBackground: true,
      label: 'Background location ready',
    });

    const failed: WheelHouseNativeBridge = {
      ...bridge,
      getBackgroundLocationPermission: vi.fn(async () => {
        throw new Error('bridge down');
      }),
    };
    const failedRead = await requestRiderNativeGpsPermissions(failed, { request: false });
    expect(failedRead.background).toBe('restricted');
  });

  it('tracks real browser fixes in PWA mode, pauses hidden tabs and honours server throttle', async () => {
    let nowMs = Date.parse('2026-12-20T10:00:00.000Z');
    let hidden = false;
    let successCb: ((position: any) => void) | undefined;
    const clearWatch = vi.fn();
    const watchPosition = vi.fn((success: (position: any) => void) => {
      successCb = success;
      return 7;
    });
    const sent: RiderLocationPingPayload[] = [];
    const sendPing = vi.fn(async (payload: RiderLocationPingPayload) => {
      sent.push(payload);
      return { accepted: true, nextPingAfterSec: 3, seq: payload.seq };
    });
    const onStatus = vi.fn();

    const tracker = new RiderGpsTracker({
      sendPing,
      isOnline: () => true,
      isHidden: () => hidden,
      readBrowserPermission: async () => 'granted',
      watchPosition,
      clearWatch,
      getDeviceId: () => 'device-1',
      now: () => new Date(nowMs),
      onStatus,
    });
    expect(tracker.capability.foregroundOnly).toBe(true);

    await expect(tracker.start({ online: true, activeJob: true, jobId: 'job-1' })).resolves.toBe(true);
    expect(watchPosition).toHaveBeenCalledTimes(1);
    expect(tracker.snapshot().status).toBe('tracking');

    // Real geolocation callback supplies coordinates; nothing is fabricated.
    successCb?.({
      coords: { latitude: 12.9716, longitude: 77.5946, accuracy: 14, speed: 5 },
      timestamp: nowMs,
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(sendPing).toHaveBeenCalledTimes(1);
    expect(sent[0]).toMatchObject({
      lat: 12.9716,
      lng: 77.5946,
      accuracyM: 14,
      seq: 1,
      jobId: 'job-1',
      platform: 'pwa',
      deviceId: 'device-1',
      speedKph: 18,
    });
    expect(sent[0]?.ts).toBe('2026-12-20T10:00:00.000Z');
    expect(tracker.snapshot()).toMatchObject({ sentCount: 1, nextPingInSec: 3 });

    // Same fix too soon is throttled.
    await expect(
      tracker.handleFix({ lat: 12.9716, lng: 77.5946, accuracyM: 14 }),
    ).resolves.toEqual({ sent: false, reason: 'too_soon' });

    // Hidden PWA tab pauses and clears the watch; fixes are not sent.
    hidden = true;
    await tracker.setVisibility(true);
    expect(clearWatch).toHaveBeenCalledWith(7);
    expect(tracker.snapshot()).toMatchObject({
      status: 'paused',
      reason: 'PWA_FOREGROUND_ONLY',
      mode: 'paused',
    });
    await expect(
      tracker.handleFix({ lat: 12.973, lng: 77.5946, accuracyM: 12 }),
    ).resolves.toEqual({ sent: false, reason: 'PWA_FOREGROUND_ONLY' });

    // Visible again: watch restarts and a moved fix after the interval sends seq 2.
    hidden = false;
    await tracker.setVisibility(false);
    expect(watchPosition).toHaveBeenCalledTimes(2);
    nowMs += 4000;
    await expect(
      tracker.handleFix({ lat: 12.973, lng: 77.5946, accuracyM: 12 }),
    ).resolves.toEqual({ sent: true, reason: 'moved' });
    expect(sent[1]).toMatchObject({ seq: 2, lat: 12.973, platform: 'pwa' });
    expect(sent[1]?.batteryPct).toBeUndefined();

    // Invalid fix never sends.
    await expect(
      tracker.handleFix({ lat: 999, lng: 77.5946, accuracyM: 12 }),
    ).resolves.toEqual({ sent: false, reason: 'INVALID_FIX' });

    await tracker.stop();
    expect(clearWatch).toHaveBeenCalledWith(expect.any(Number));
    expect(tracker.snapshot()).toMatchObject({ status: 'idle', mode: 'paused', reason: 'STOPPED' });
    expect(onStatus).toHaveBeenCalled();
  });

  it('refuses to start PWA tracking when browser permission is denied', async () => {
    const tracker = new RiderGpsTracker({
      sendPing: vi.fn(async () => ({ accepted: true })),
      isOnline: () => true,
      isHidden: () => false,
      readBrowserPermission: async () => 'denied',
    });
    await expect(tracker.start({ online: true, activeJob: false })).resolves.toBe(false);
    expect(tracker.snapshot()).toMatchObject({
      status: 'denied',
      mode: 'paused',
      reason: 'LOCATION_PERMISSION_DENIED',
    });
  });

  it('uses the native bridge for real background fixes with battery and mock-location flags', async () => {
    let listener: ((fix: Record<string, any>) => void) | undefined;
    const startBackgroundLocation = vi.fn(async () => ({ started: true }));
    const stopBackgroundLocation = vi.fn(async () => undefined);
    const unsubscribe = vi.fn();
    const bridge: WheelHouseNativeBridge = {
      platform: 'android',
      appVersion: '3.4.5',
      getLocationPermission: async () => 'granted',
      requestLocationPermission: async () => 'granted',
      getBackgroundLocationPermission: async () => 'granted',
      requestBackgroundLocationPermission: async () => 'granted',
      startBackgroundLocation,
      stopBackgroundLocation,
      addLocationListener: (cb) => {
        listener = cb;
        return unsubscribe;
      },
      getBatteryLevel: async () => 64,
      isMockLocationEnabled: async () => true,
    };
    const sent: RiderLocationPingPayload[] = [];
    const tracker = new RiderGpsTracker({
      bridge,
      sendPing: async (payload) => {
        sent.push(payload);
        return { accepted: true, nextPingAfterSec: 2 };
      },
      isOnline: () => true,
      now: () => new Date('2026-12-20T11:00:00.000Z'),
    });
    expect(tracker.capability).toMatchObject({
      runtime: 'native',
      platform: 'android',
      foregroundOnly: false,
      backgroundTrackingSupported: true,
    });

    await expect(tracker.start({ online: true, activeJob: true, jobId: 'job-9' })).resolves.toBe(true);
    expect(startBackgroundLocation).toHaveBeenCalledWith({ intervalMs: 3000, distanceFilterM: 10 });
    expect(tracker.snapshot().status).toBe('tracking');
    expect(listener).toBeTypeOf('function');

    listener?.({ lat: 12.9716, lng: 77.5946, accuracyM: 9 });
    await Promise.resolve();
    await Promise.resolve();
    expect(sent[0]).toMatchObject({
      lat: 12.9716,
      lng: 77.5946,
      accuracyM: 9,
      seq: 1,
      platform: 'android',
      appVersion: '3.4.5',
      jobId: 'job-9',
      batteryPct: 64,
      mockLocationFlagged: true,
    });

    // Going offline pauses the native service; going online restarts it.
    await tracker.updateShift({ online: false });
    expect(stopBackgroundLocation).toHaveBeenCalledTimes(1);
    expect(tracker.snapshot()).toMatchObject({ status: 'paused', reason: 'SHIFT_OFFLINE' });
    await tracker.updateShift({ online: true });
    expect(startBackgroundLocation).toHaveBeenCalledTimes(2);
    expect(tracker.snapshot()).toMatchObject({ status: 'tracking', mode: 'active' });

    // Native tracking continues while the app is hidden.
    await tracker.setVisibility(true);
    expect(tracker.snapshot().status).toBe('tracking');

    await tracker.stop();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(stopBackgroundLocation).toHaveBeenCalledTimes(2);
    expect(tracker.snapshot()).toMatchObject({ status: 'idle', mode: 'paused' });
  });

  it('refuses native background tracking without background permission or bridge start', async () => {
    const noBackground: WheelHouseNativeBridge = {
      platform: 'ios',
      appVersion: '1.0.0',
      getLocationPermission: async () => 'granted',
      requestLocationPermission: async () => 'granted',
      getBackgroundLocationPermission: async () => 'when_in_use',
      requestBackgroundLocationPermission: async () => 'when_in_use',
      startBackgroundLocation: vi.fn(async () => ({ started: true })),
      stopBackgroundLocation: async () => undefined,
      addLocationListener: vi.fn(() => () => undefined),
    };
    const tracker = new RiderGpsTracker({
      bridge: noBackground,
      sendPing: vi.fn(async () => ({ accepted: true })),
      isOnline: () => true,
    });
    await expect(tracker.start({ online: true, activeJob: false })).resolves.toBe(false);
    expect(noBackground.startBackgroundLocation).not.toHaveBeenCalled();
    expect(tracker.snapshot()).toMatchObject({
      status: 'denied',
      reason: 'BACKGROUND_LOCATION_PERMISSION_DENIED',
    });

    const failingStart: WheelHouseNativeBridge = {
      ...noBackground,
      requestBackgroundLocationPermission: async () => 'always',
      startBackgroundLocation: vi.fn(async () => ({ started: false, reason: 'service_disabled' })),
    };
    const failing = new RiderGpsTracker({
      bridge: failingStart,
      sendPing: vi.fn(async () => ({ accepted: true })),
      isOnline: () => true,
    });
    await expect(failing.start({ online: true, activeJob: false })).resolves.toBe(false);
    expect(failing.snapshot()).toMatchObject({
      status: 'error',
      reason: 'START_FAILED:service_disabled',
    });
  });

  it('reads browser permission via navigator.permissions when available', async () => {
    vi.stubGlobal('navigator', {
      permissions: { query: vi.fn(async () => ({ state: 'granted' })) },
      geolocation: {},
    });
    await expect(readBrowserRiderGpsPermission()).resolves.toBe('granted');
    vi.stubGlobal('navigator', { geolocation: {} });
    await expect(readBrowserRiderGpsPermission()).resolves.toBe('prompt');
    vi.stubGlobal('navigator', {});
    await expect(readBrowserRiderGpsPermission()).resolves.toBe('unsupported');
  });

  it('renders the GPS status panel honestly for visitors, offline and online shifts', () => {
    const html = renderToStaticMarkup(createElement(RiderGpsStatusPanel));
    expect(html).toContain('data-testid="rider-gps-status-panel"');
    expect(html).toContain('data-gps-runtime="pwa"');
    expect(html).toContain('data-gps-foreground-only="true"');
    expect(html).toContain('PWA foreground GPS only');
    expect(html).toContain('data-testid="rider-gps-disclosure"');
    expect(html).toContain('data-testid="rider-gps-pwa-limitation"');
    expect(html).toContain('data-testid="rider-gps-permission-check"');
    expect(html).toContain('Check GPS permission');
    expect(html).not.toContain('rider-gps-error');
    expect(html).not.toContain('data-testid="rider-gps-start"');

    // Signed-in rider, offline: start disabled with honest hint.
    const offline = renderToStaticMarkup(
      createElement(RiderGpsStatusPanel, { token: 'rider-token', online: false }),
    );
    expect(offline).toContain('data-testid="rider-gps-offline-hint"');
    expect(offline).toMatch(/data-testid="rider-gps-start"[^>]*\sdisabled=""/);

    // Signed-in rider, online: can explicitly start live GPS; nothing auto-starts.
    const online = renderToStaticMarkup(
      createElement(RiderGpsStatusPanel, { token: 'rider-token', online: true }),
    );
    expect(online).not.toContain('data-testid="rider-gps-offline-hint"');
    expect(online).not.toMatch(/data-testid="rider-gps-start"[^>]*\sdisabled=""/);
    expect(online).toContain('data-gps-tracker-status="idle"');
    expect(online).not.toContain('data-testid="rider-gps-tracker-status"');
  });
});
