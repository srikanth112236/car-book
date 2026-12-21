import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Lock,
  Navigation,
  Radio,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { ridesCustomerApi, RidesApiError } from '../api/rides-customer.api';
import { RideRouteMap } from '../components/RideRouteMap';
import {
  formatRideClockTime,
  formatRideDateTime,
  formatRideEtaLabel,
  formatVehicleClass,
  isRideActiveStatus,
  rideErrorMessage,
  rideStatusDescription,
  rideStatusLabel,
  shortenAddressLabel,
} from '../lib/rides-customer-view';
import type { RidePublicTracking, RideRealtimeEnvelope } from '../types';
import { RidesRealtimeClient } from '@/shared/lib/rides-realtime';
import '../../public/components/marketplace/marketplace.css';

type Transport = 'connecting' | 'live' | 'polling';

const TRANSPORT_LABELS: Record<Transport, string> = {
  connecting: 'Connecting',
  live: 'Live stream',
  polling: 'Auto-refresh',
};

/**
 * Public, no-app shared ride tracking page (`/rides/track/:token`).
 *
 * Uses only the ride-scoped expiring tracking read model + realtime stream/
 * events fallback. It never renders fare, OTP, phone, chat, SOS or rating
 * data, and never fabricates a driver or position.
 */
export function RidePublicTrackingPage() {
  const { token = '' } = useParams<{ token: string }>();
  const value = String(token ?? '').trim();

  const [tracking, setTracking] = useState<RidePublicTracking | null>(null);
  const [loading, setLoading] = useState(Boolean(value));
  const [error, setError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [transport, setTransport] = useState<Transport>('connecting');
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );

  const trackingRef = useRef<RidePublicTracking | null>(null);
  const lastSeqRef = useRef(0);
  const transportRef = useRef<Transport>('connecting');
  const refreshInFlightRef = useRef(false);

  useEffect(() => {
    transportRef.current = transport;
  }, [transport]);

  // Shared links are private to the holder; keep them out of search indexes.
  useEffect(() => {
    const existing = document.head.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    const previous = existing?.getAttribute('content') ?? null;
    let meta = existing;
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'robots');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', 'noindex, nofollow');
    document.title = 'Shared ride tracking | WheelHouse';
    return () => {
      if (!meta) return;
      if (previous === null) meta.remove();
      else meta.setAttribute('content', previous);
    };
  }, []);

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    setOnline(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const applyTracking = useCallback((next: RidePublicTracking) => {
    trackingRef.current = next;
    setTracking(next);
    setLastUpdatedAt(new Date());
    setError(null);
    setRefreshError(null);
  }, []);

  const refreshSnapshot = useCallback(
    async (silent = false) => {
      if (!value || refreshInFlightRef.current) return;
      refreshInFlightRef.current = true;
      try {
        const next = await ridesCustomerApi.getPublicTracking(value);
        if (!next || !next.rideId || !next.status) {
          throw new RidesApiError(500, 'Tracking link did not return a valid ride status.');
        }
        applyTracking(next);
      } catch (err) {
        const message = rideErrorMessage(err);
        if (silent && trackingRef.current) setRefreshError(message);
        else setError(message);
      } finally {
        refreshInFlightRef.current = false;
      }
    },
    [value, applyTracking],
  );

  useEffect(() => {
    let cancelled = false;
    let source: EventSource | null = null;
    let realtimeClient: RidesRealtimeClient | null = null;
    let timer: number | null = null;

    trackingRef.current = null;
    lastSeqRef.current = 0;
    setTracking(null);
    setError(null);
    setRefreshError(null);
    setTransport('connecting');
    setLastUpdatedAt(null);

    if (!value) {
      setLoading(false);
      setError('No tracking token was found in this link.');
      return;
    }

    setLoading(true);
    ridesCustomerApi
      .getPublicTracking(value)
      .then((initial) => {
        if (cancelled) return;
        if (!initial || !initial.rideId || !initial.status) {
          throw new RidesApiError(500, 'Tracking link did not return a valid ride status.');
        }
        applyTracking(initial);
        setLoading(false);
        if (!isRideActiveStatus(initial.status)) return;

        const handleEnvelope = (envelope: RideRealtimeEnvelope | null) => {
          if (cancelled || !envelope) return;
          const seq = Number(envelope.seq);
          if (Number.isFinite(seq) && seq > lastSeqRef.current) {
            lastSeqRef.current = seq;
          }
          void refreshSnapshot(true);
        };

        // Primary ride WebSocket with share-token auth; resumes from lastSeq.
        realtimeClient = new RidesRealtimeClient({
          token: value,
          rideId: initial.rideId,
          onEnvelope: (envelope) => handleEnvelope(envelope as RideRealtimeEnvelope),
          onStatus: (next) => {
            if (cancelled) return;
            if (next === 'live') setTransport('live');
          },
          onResumeTruncated: () => {
            void refreshSnapshot(true);
          },
        });
        realtimeClient.start(0);

        if (typeof EventSource !== 'undefined') {
          try {
            source = new EventSource(ridesCustomerApi.publicTrackingStreamUrl(value, 0));
            source.addEventListener('realtime:ready', () => {
              if (cancelled) return;
              setTransport('live');
            });
            source.onmessage = (event) => {
              try {
                handleEnvelope(JSON.parse(String(event.data)) as RideRealtimeEnvelope);
              } catch {
                /* ignore malformed event payload; snapshot polling remains active */
              }
            };
            source.onerror = () => {
              if (!cancelled) setTransport('polling');
            };
          } catch {
            setTransport('polling');
          }
        } else {
          setTransport('polling');
        }

        timer = window.setInterval(() => {
          if (cancelled) return;
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          if (transportRef.current === 'polling') {
            void ridesCustomerApi
              .pollPublicTrackingEvents(value, lastSeqRef.current)
              .then((result) => {
                if (cancelled) return;
                if (Array.isArray(result?.events) && result.events.length > 0) {
                  lastSeqRef.current = Math.max(
                    lastSeqRef.current,
                    Number(result.nextSeq) || 0,
                  );
                }
              })
              .catch(() => undefined);
          }
          void refreshSnapshot(true);
        }, 5000);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoading(false);
        setError(
          err instanceof RidesApiError && err.status === 404
            ? 'This ride tracking link was not found or is no longer active.'
            : rideErrorMessage(err),
        );
      });

    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
      try {
        source?.close();
      } catch {
        /* ignore */
      }
      try {
        realtimeClient?.stop();
      } catch {
        /* ignore */
      }
    };
  }, [value, applyTracking, refreshSnapshot]);

  const status = String(tracking?.status ?? '');
  const active = Boolean(tracking && isRideActiveStatus(status));
  const etaLabel = formatRideEtaLabel({
    etaMin: tracking?.etaMin,
    approximate: tracking?.approximate,
    status,
  });
  const driver = tracking?.driver;

  return (
    <div className="min-h-screen bg-[#f7f4ee]">
      <div
        className="mk-root relative mx-auto max-w-3xl px-4 pb-24 pt-24 sm:pt-28 md:px-8"
        data-testid="ride-public-tracking-page"
      >
        <Link
          to="/"
          className="mk-tap inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-[#0f5e4f] hover:underline"
        >
          <ArrowLeft size={13} aria-hidden /> WheelHouse local rides
        </Link>

        {loading ? (
          <div role="status" className="mt-5 rounded-[24px] border border-[#e2dcd0] bg-[#fffdf9] p-6">
            <p className="flex items-center gap-2 text-xs font-semibold text-[#5d6a65]">
              <Radio size={14} aria-hidden className="animate-pulse text-[#0f5e4f]" />
              Loading this shared ride tracking link…
            </p>
            <div className="mt-4 h-24 animate-pulse rounded-2xl bg-[#f1ece2]" />
            <div className="mt-3 h-48 animate-pulse rounded-2xl bg-[#f1ece2]" />
          </div>
        ) : null}

        {!loading && error && !tracking ? (
          <section
            role="alert"
            data-testid="ride-public-tracking-error"
            className="mt-5 rounded-[24px] border border-red-200 bg-red-50/70 p-5"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle size={18} aria-hidden className="mt-0.5 shrink-0 text-red-600" />
              <div>
                <h1 className="mk-display text-lg font-bold text-red-900">Tracking link unavailable</h1>
                <p className="mt-1 text-xs leading-relaxed text-red-800">{error}</p>
                <p className="mt-2 text-[10px] leading-relaxed text-red-700/80">
                  No ride status, driver or location is fabricated here. Ask the person who shared this link for a
                  fresh one if it expired or was revoked.
                </p>
              </div>
            </div>
          </section>
        ) : null}

        {tracking ? (
          <>
            <section className="mt-5 overflow-hidden rounded-[28px] border border-[#e2dcd0] bg-[#fffdf9] shadow-[0_28px_70px_-48px_rgba(18,32,28,0.55)]">
              <div className="bg-[linear-gradient(135deg,#0a241f_0%,#10342d_58%,#0c2936_100%)] px-6 py-7 text-white sm:px-8">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#bfe3d7]">
                    <Navigation size={12} aria-hidden /> Shared ride tracking link
                  </span>
                  <span
                    data-testid="ride-public-transport"
                    data-transport={active ? transport : 'closed'}
                    role="status"
                    className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#bfe3d7]"
                  >
                    <Radio size={11} aria-hidden /> {active ? TRANSPORT_LABELS[transport] : 'Ride ended'}
                  </span>
                </div>
                <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#bfe3d7]">Ride status</p>
                    <h1
                      data-testid="ride-public-status"
                      data-status={status}
                      className="mk-display mt-1 text-2xl font-bold tracking-tight sm:text-3xl"
                    >
                      {rideStatusLabel(status)}
                    </h1>
                    <p className="mt-1 max-w-xl text-xs leading-relaxed text-white/75">
                      {rideStatusDescription(status)}
                    </p>
                  </div>
                  <div className="min-w-[180px] rounded-2xl border border-white/15 bg-white/[0.07] px-4 py-3 text-right">
                    <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#bfe3d7]">ETA</div>
                    <div data-testid="ride-public-eta" className="mt-1 text-sm font-extrabold leading-snug">
                      {etaLabel}
                    </div>
                    <div className="mt-1 text-[10px] text-white/65">
                      {lastUpdatedAt
                        ? `Updated ${formatRideClockTime(lastUpdatedAt.toISOString())} IST`
                        : 'Waiting for update'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-4 p-5 sm:p-6">
                {!online ? (
                  <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
                    You are offline. Showing the last verified server snapshot; updates resume when you reconnect.
                  </p>
                ) : null}
                {refreshError ? (
                  <p role="status" data-testid="ride-public-refresh-error" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900">
                    Auto-refresh could not reach the server ({refreshError}). Showing the last verified update.
                  </p>
                ) : null}

                {active && transport === 'polling' ? (
                  <p className="rounded-xl border border-[#e8dfcd] bg-[#fbf8f1] px-3 py-2 text-[11px] text-[#5d6a65]">
                    Live stream is reconnecting; this page is auto-refreshing the verified server snapshot every 5
                    seconds.
                  </p>
                ) : null}

                <div data-testid="ride-public-driver">
                  {driver ? (
                    <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-[#d5e4dd] bg-[#f2f7f4] p-4">
                      <div className="flex min-w-0 items-center gap-3">
                        {driver.photoUrl ? (
                          <img src={driver.photoUrl} alt="" className="h-11 w-11 shrink-0 rounded-full object-cover" />
                        ) : (
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#0f5e4f] text-sm font-black text-white">
                            {String(driver.displayName || 'D').slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <div className="min-w-0">
                          <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#4d6b62]">
                            Assigned driver
                          </div>
                          <div className="font-bold text-[#12201c]">{driver.displayName}</div>
                          <div className="text-[11px] text-[#5d6a65]">
                            {formatVehicleClass(driver.vehicleClass || '')}
                            {driver.vehicleModel ? ` · ${driver.vehicleModel}` : ''}
                          </div>
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="inline-flex rounded-lg border border-[#cfe0d9] bg-white px-2.5 py-1 font-mono text-sm font-extrabold tracking-wider text-[#12201c]">
                          {driver.vehicleNumber}
                        </div>
                        {Number.isFinite(Number(driver.rating)) && Number(driver.rating) > 0 ? (
                          <p className="mt-1 text-[11px] font-bold text-[#7a5714]">★ {Number(driver.rating).toFixed(1)}</p>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2.5 rounded-2xl border border-dashed border-[#d5d0c5] bg-[#fbf9f4] p-4 text-xs leading-relaxed text-[#5d6a65]">
                      <UserRound size={16} aria-hidden className="mt-0.5 shrink-0 text-[#4d6b62]" />
                      <span>
                        {status === 'searching_driver'
                          ? 'Driver details will appear here only after a driver accepts the ride. No placeholder driver is shown.'
                          : 'The server has not shared driver details for this ride yet.'}
                      </span>
                    </div>
                  )}
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="rounded-xl border border-[#eee8dc] bg-[#fbf9f4] p-3 text-xs">
                    <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8b948f]">Pickup</div>
                    <div className="mt-1 font-semibold text-[#12201c]">
                      {shortenAddressLabel(tracking.pickup?.addressLabel, 'Pickup area not provided')}
                    </div>
                    {tracking.pickup?.pincode ? (
                      <div className="mt-0.5 font-mono text-[10px] text-[#77807b]">PIN {tracking.pickup.pincode}</div>
                    ) : null}
                  </div>
                  <div className="rounded-xl border border-[#eee8dc] bg-[#fbf9f4] p-3 text-xs">
                    <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#8b948f]">Drop</div>
                    <div className="mt-1 font-semibold text-[#12201c]">
                      {shortenAddressLabel(tracking.drop?.addressLabel, 'Drop area not provided')}
                    </div>
                    {tracking.drop?.pincode ? (
                      <div className="mt-0.5 font-mono text-[10px] text-[#77807b]">PIN {tracking.drop.pincode}</div>
                    ) : null}
                  </div>
                </div>

                <RideRouteMap
                  pickup={tracking.pickup}
                  drop={tracking.drop}
                  etaLabel={etaLabel}
                  statusLabel={rideStatusLabel(status)}
                  approximate={tracking.approximate}
                  testId="ride-public-map"
                  title="Live route preview"
                />

                {Array.isArray(tracking.timeline) && tracking.timeline.length > 0 ? (
                  <section className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-4" data-testid="ride-public-timeline">
                    <h2 className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
                      <Clock size={12} aria-hidden /> Ride updates
                    </h2>
                    <ol className="mt-2.5 space-y-2">
                      {tracking.timeline.map((entry, index) => (
                        <li
                          key={`${entry.status}-${entry.at ?? index}`}
                          className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#eee8dc] pb-2 text-xs last:border-b-0 last:pb-0"
                        >
                          <span className="font-semibold text-[#3d4944]">
                            {rideStatusLabel(entry.status)}
                            {entry.reasonCode ? (
                              <span className="ml-1.5 text-[10px] font-normal text-[#8b948f]">
                                {entry.reasonCode.replace(/_/g, ' ')}
                              </span>
                            ) : null}
                          </span>
                          <span className="text-[10px] font-semibold text-[#8b948f]">
                            {entry.at ? formatRideDateTime(entry.at) : 'Time not provided'}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </section>
                ) : null}

                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="rounded-2xl border border-[#e8dfcd] bg-[#fbf8f1] p-3.5 text-[11px] leading-relaxed text-[#5d6a65]">
                    <span className="flex items-center gap-1.5 font-bold text-[#12201c]">
                      <ShieldCheck size={13} aria-hidden className="text-[#0f5e4f]" /> Privacy on this link
                    </span>
                    <p className="mt-1">
                      This shared link never shows the fare, pickup OTP, phone number, chat, SOS or rating. It expires on
                      its own; ask the person who shared it for a fresh link if needed.
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#e8dfcd] bg-[#fbf8f1] p-3.5 text-[11px] leading-relaxed text-[#5d6a65]">
                    <span className="flex items-center gap-1.5 font-bold text-[#12201c]">
                      <Lock size={13} aria-hidden className="text-[#0f5e4f]" /> Honest live data
                    </span>
                    <p className="mt-1">
                      Status, ETA and driver details come only from the server. Approximate ETA/route labels are shown
                      wherever the server marks them approximate; no live driver marker is invented.
                    </p>
                  </div>
                </div>
              </div>
            </section>

            <p className="mt-6 text-center text-[11px] leading-relaxed text-[#77807b]">
              Looking for your own ride?{' '}
              <Link to="/customer/rides" className="inline-flex min-h-11 items-center font-bold text-[#0f5e4f] underline underline-offset-2">
                Open customer local rides
              </Link>
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}
