import { useCallback, useEffect, useRef, useState } from 'react';
import { MapPin, Play, RefreshCw, Square } from 'lucide-react';
import { riderAvailabilityApi } from '../api/rider-availability.api';
import { getOrCreateRiderDeviceId } from '../lib/rider-app-view';
import {
  RiderGpsTracker,
  getNativeRiderBridge,
  readBrowserRiderGpsPermission,
  requestRiderNativeGpsPermissions,
  type WheelHouseNativeBridge,
} from '../lib/native-background-gps';
import {
  resolveRiderGpsCapability,
  riderGpsPermissionLabel,
  type RiderGpsPermissionState,
  type RiderGpsStatusView,
} from '../lib/rider-gps-policy';

export interface RiderGpsStatusPanelProps {
  token?: string;
  online?: boolean;
  activeJob?: boolean;
}

function startFailureMessage(reason: string | undefined): string {
  const code = String(reason ?? '');
  if (code === 'SHIFT_OFFLINE' || code === 'NOT_TRACKING') {
    return 'Go online on your shift before starting live location.';
  }
  if (code === 'LOCATION_PERMISSION_DENIED') {
    return 'Location permission denied. Enable it in browser or system settings and retry.';
  }
  if (code === 'LOCATION_PERMISSION_RESTRICTED') {
    return 'Location permission is restricted on this device. Check system settings and retry.';
  }
  if (code === 'BACKGROUND_LOCATION_PERMISSION_DENIED') {
    return "Background location permission is required for native background tracking. Choose 'Allow all the time' in system settings.";
  }
  if (code === 'GEOLOCATION_UNAVAILABLE') {
    return 'This browser does not expose device location. Live location is unavailable here.';
  }
  return 'Live location could not start on this device. Check GPS settings and retry.';
}

/**
 * Honest GPS capability/permission + live-location panel (Track 8.5). PWA
 * mode explicitly labels foreground-only browser tracking; native container
 * mode reads/requests Android/iOS foreground + background location permissions
 * through the bridge. Live GPS starts only on explicit rider action while
 * online, sends only real device/bridge fixes and never fabricates a fix.
 * Unmounting or going offline stops/pauses tracking.
 */
export function RiderGpsStatusPanel({ token, online = false, activeJob = false }: RiderGpsStatusPanelProps) {
  const [bridge] = useState<WheelHouseNativeBridge | null>(() => getNativeRiderBridge());
  const [permission, setPermission] = useState<RiderGpsPermissionState>('prompt');
  const [backgroundPermission, setBackgroundPermission] = useState<RiderGpsPermissionState | undefined>();
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [status, setStatus] = useState<RiderGpsStatusView | null>(null);
  const trackerRef = useRef<RiderGpsTracker | null>(null);
  const onlineRef = useRef(online);
  const activeJobRef = useRef(activeJob);

  const capability = resolveRiderGpsCapability({
    nativePlatform: bridge?.platform ?? null,
    bridgePresent: Boolean(bridge),
    appVersion: bridge?.appVersion,
  });

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        if (bridge) {
          const result = await requestRiderNativeGpsPermissions(bridge, { request: false });
          if (cancelled) return;
          setPermission(result.foreground);
          setBackgroundPermission(result.background);
        } else {
          const value = await readBrowserRiderGpsPermission();
          if (!cancelled) setPermission(value);
        }
      } catch {
        if (!cancelled) setError('Could not read GPS permission state.');
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  useEffect(() => {
    return () => {
      const tracker = trackerRef.current;
      trackerRef.current = null;
      if (tracker) void tracker.stop();
    };
  }, []);

  useEffect(() => {
    onlineRef.current = online;
    activeJobRef.current = activeJob;
    const tracker = trackerRef.current;
    if (!tracker) return;
    void tracker.updateShift({ online, activeJob });
  }, [online, activeJob]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => {
      const tracker = trackerRef.current;
      if (tracker) void tracker.setVisibility(document.visibilityState === 'hidden');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const checkPermissions = async () => {
    if (checking) return;
    setChecking(true);
    setError(null);
    try {
      if (bridge) {
        const result = await requestRiderNativeGpsPermissions(bridge, { request: true });
        setPermission(result.foreground);
        setBackgroundPermission(result.background);
      } else {
        setPermission(await readBrowserRiderGpsPermission());
      }
    } catch {
      setError('Could not request GPS permission. Check system settings and retry.');
    } finally {
      setChecking(false);
    }
  };

  const startTracking = useCallback(async () => {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let tracker = trackerRef.current;
      if (!tracker) {
        tracker = new RiderGpsTracker({
          bridge,
          sendPing: (payload) => riderAvailabilityApi.sendLocationPing(token, payload),
          isOnline: () => onlineRef.current,
          getDeviceId: () => getOrCreateRiderDeviceId(),
          onStatus: (view) => setStatus(view),
        });
        trackerRef.current = tracker;
      }
      const started = await tracker.start({
        online: onlineRef.current,
        activeJob: activeJobRef.current,
      });
      const snapshot = tracker.snapshot();
      setStatus(snapshot);
      if (!started) {
        setError(startFailureMessage(snapshot.reason));
        return;
      }
      setNotice(
        capability.runtime === 'native'
          ? 'Live GPS started with background location.'
          : 'Live GPS started (foreground only - keep this screen open while en route).',
      );
    } catch {
      setError('Live location could not start on this device. Check GPS settings and retry.');
    } finally {
      setBusy(false);
    }
  }, [bridge, busy, capability.runtime, token]);

  const stopTracking = useCallback(async () => {
    if (busy) return;
    const tracker = trackerRef.current;
    if (!tracker) return;
    setBusy(true);
    setError(null);
    try {
      await tracker.stop();
      setStatus(tracker.snapshot());
      setNotice(null);
    } finally {
      setBusy(false);
    }
  }, [busy]);

  const trackingActive =
    status !== null && (status.status === 'tracking' || status.status === 'requesting');

  return (
    <section
      data-testid="rider-gps-status-panel"
      data-gps-runtime={capability.runtime}
      data-gps-foreground-only={capability.foregroundOnly ? 'true' : 'false'}
      data-gps-permission={permission}
      data-gps-background-permission={backgroundPermission ?? 'unsupported'}
      data-gps-tracker-status={status?.status ?? 'idle'}
      data-gps-tracker-mode={status?.mode ?? 'paused'}
      className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm"
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          <MapPin size={15} aria-hidden /> GPS &amp; background tracking
        </h2>
        <span className="rounded-full border border-[#e5e2dc] bg-[#f7f5f0] px-2 py-0.5 text-[10px] font-bold text-[#4a453d]">
          {capability.label}
        </span>
      </div>
      <p data-testid="rider-gps-disclosure" className="mt-2 text-xs text-[#6c655c]">
        {capability.disclosure}
      </p>
      <p data-testid="rider-gps-permission-label" className="mt-2 text-xs font-semibold text-[#4a453d]">
        {riderGpsPermissionLabel(permission)}
        {backgroundPermission ? `; background: ${riderGpsPermissionLabel(backgroundPermission)}` : ''}
      </p>
      {capability.foregroundOnly ? (
        <p data-testid="rider-gps-pwa-limitation" className="mt-1 text-[11px] text-[#7a5714]">
          Background tracking is not available in the PWA. Keep the active job screen open while en route.
        </p>
      ) : null}

      {status ? (
        <div
          data-testid="rider-gps-tracker-status"
          data-status={status.status}
          data-sent-count={status.sentCount}
          className="mt-3 rounded-xl border border-[#e5e2dc] bg-[#faf9f6] px-3 py-2 text-[11px] text-[#4a453d]"
        >
          <p className="font-bold">
            {status.status === 'tracking'
              ? status.mode === 'active'
                ? 'Live GPS tracking (active job)'
                : 'Live GPS tracking (idle)'
              : status.status === 'paused'
                ? `Live GPS paused${status.reason ? ` (${status.reason})` : ''}`
                : status.status === 'denied'
                  ? 'Live GPS permission denied'
                  : status.status === 'error'
                    ? 'Live GPS error'
                    : status.status === 'requesting'
                      ? 'Requesting location permission...'
                      : 'Live GPS stopped'}
          </p>
          <p className="mt-0.5">
            Pings sent: {status.sentCount}
            {status.lastPingAt
              ? `; last sent ${new Date(status.lastPingAt).toLocaleTimeString('en-IN')}`
              : ''}
            {status.nextPingInSec !== undefined ? `; next ping after ~${status.nextPingInSec}s` : ''}
          </p>
        </div>
      ) : null}

      {!online && token ? (
        <p data-testid="rider-gps-offline-hint" className="mt-2 text-[11px] text-[#6c655c]">
          Go online on your shift to start live location sharing.
        </p>
      ) : null}
      {error ? (
        <p role="alert" data-testid="rider-gps-error" className="mt-2 text-xs font-semibold text-[#8a2f25]">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" data-testid="rider-gps-notice" className="mt-2 text-xs font-semibold text-[#1f6b3a]">
          {notice}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="rider-gps-permission-check"
          disabled={checking}
          onClick={() => void checkPermissions()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[#e5e2dc] px-3 py-2 text-xs font-bold text-[#4a453d] disabled:opacity-45"
        >
          <RefreshCw size={13} aria-hidden />
          {checking ? 'Checking GPS permission...' : capability.runtime === 'native' ? 'Check/request GPS permission' : 'Check GPS permission'}
        </button>
        {token ? (
          trackingActive ? (
            <button
              type="button"
              data-testid="rider-gps-stop"
              disabled={busy}
              onClick={() => void stopTracking()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs font-bold text-[#8a2f25] disabled:opacity-45"
            >
              <Square size={12} aria-hidden />
              {busy ? 'Stopping...' : 'Stop live GPS'}
            </button>
          ) : (
            <button
              type="button"
              data-testid="rider-gps-start"
              disabled={busy || !online}
              onClick={() => void startTracking()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white disabled:opacity-45"
            >
              <Play size={12} aria-hidden />
              {busy ? 'Starting...' : 'Start live GPS'}
            </button>
          )
        ) : null}
      </div>
    </section>
  );
}
