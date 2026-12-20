import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bell,
  Clock,
  FileText,
  Lock,
  MapPin,
  Phone,
  Radio,
  ShieldCheck,
  Truck,
  UserRound,
} from 'lucide-react';
import { apiUrl } from '@/lib/api-client';
import { deliveryApi } from '../api/deliveryApi';
import { DeliveryReconnectBanner } from '../components/delivery/DeliveryReconnectBanner';
import { DeliveryStatusStepper } from '../components/delivery/DeliveryStatusStepper';
import { DeliveryTrackingMap } from '../components/delivery/DeliveryTrackingMap';
import {
  DeliveryPushClient,
  type DeliveryPushPayload,
} from '../lib/delivery-notifications';
import {
  formatDeliveryEta,
  isDeliveryTerminalStatus,
} from '../lib/delivery-tracking-view';
import {
  DeliveryTrackingRealtime,
  type DeliveryTrackingTransport,
} from '../lib/delivery-tracking-realtime';
import { formatDeliveryMoney, summarizeTrackingToken } from '../lib/delivery-booking';
import type {
  DeliveryRealtimeEnvelope,
  DeliveryTrackingLocation,
  DeliveryTrackingProofStage,
  DeliveryTrackingResult,
  DeliveryTrackingTimelineEntry,
} from '../types/delivery';
import '../components/marketplace/marketplace.css';

const STATUS_LABELS: Record<string, string> = {
  quoted: 'Quote ready',
  booked: 'Booking confirmed',
  searching_rider: 'Finding a rider',
  rider_assigned: 'Rider assigned',
  en_route_pickup: 'Rider en route to pickup',
  arrived_pickup: 'Rider at pickup',
  picked_up: 'Parcel picked up',
  in_transit: 'In transit',
  arrived_drop: 'Rider at drop',
  delivered: 'Delivered',
  closed: 'Closed',
  no_rider_found: 'No rider found',
  cancelled_by_customer: 'Cancelled by customer',
  cancelled_by_rider: 'Cancelled by rider',
  rto_in_progress: 'Return to origin in progress',
  rto_completed: 'Returned to origin',
  disputed: 'Under dispute review',
  failed: 'Delivery failed',
  refunded: 'Refunded',
};

export function deliveryTrackingStatusLabel(status: string): string {
  const key = String(status ?? '').trim();
  return STATUS_LABELS[key] ?? (key ? key.replace(/_/g, ' ') : 'Status unavailable');
}

const TRANSPORT_LABELS: Record<DeliveryTrackingTransport, string> = {
  connecting: 'Connecting',
  live: 'Live updates',
  sse: 'SSE fallback',
  polling: 'Polling fallback',
  reconnecting: 'Reconnecting…',
  offline: 'Offline',
};

const TRANSPORT_CLASSES: Record<DeliveryTrackingTransport, string> = {
  connecting: 'border-[#d5e4dd] bg-[#eef5f2] text-[#255a4d]',
  live: 'border-[#b9e2d3] bg-[#e3f5ee] text-[#0f5e4f]',
  sse: 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]',
  polling: 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]',
  reconnecting: 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]',
  offline: 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]',
};

function appendTimeline(
  previous: DeliveryTrackingTimelineEntry[],
  entry: DeliveryTrackingTimelineEntry,
): DeliveryTrackingTimelineEntry[] {
  const last = previous[previous.length - 1];
  if (last && last.status === entry.status && last.at === entry.at) return previous;
  return [...previous, entry].slice(-40);
}

function formatTime(value: string | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function locationFromEnvelope(
  data: Record<string, any>,
  fallbackUpdatedAt: string,
): DeliveryTrackingLocation | null {
  const lat = Number(data?.lat);
  const lng = Number(data?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  const headingRaw = data?.heading;
  const heading = headingRaw === null || headingRaw === undefined || headingRaw === '' ? NaN : Number(headingRaw);
  const accuracyRaw = data?.accuracyM ?? data?.accuracy;
  const accuracy =
    accuracyRaw === null || accuracyRaw === undefined || accuracyRaw === '' ? NaN : Number(accuracyRaw);
  const updatedAt = typeof data?.ts === 'string' && data.ts ? data.ts : fallbackUpdatedAt;
  return {
    lat,
    lng,
    ...(Number.isFinite(heading) ? { heading } : {}),
    ...(Number.isFinite(accuracy) ? { accuracyM: accuracy } : {}),
    updatedAt,
    stale: false,
  };
}

/**
 * Customer tracking page (Chunk 2.9 landing + Chunk 4.2 realtime fallback).
 * Loads the verified tracking read model, then subscribes through WebSocket
 * with SSE and adaptive polling fallback, replaying from the last sequence
 * number. No location or status is fabricated: only server events are shown.
 */
export function DeliveryTrackingPage() {
  const { token } = useParams<{ token: string }>();
  const value = String(token ?? '').trim();
  const [tracking, setTracking] = useState<DeliveryTrackingResult | null>(null);
  const [timeline, setTimeline] = useState<DeliveryTrackingTimelineEntry[]>([]);
  const [transport, setTransport] = useState<DeliveryTrackingTransport>('connecting');
  const [lastSeq, setLastSeq] = useState(0);
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [liveNote, setLiveNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(value));
  const [error, setError] = useState<string | null>(null);
  const [pushLatest, setPushLatest] = useState<DeliveryPushPayload | null>(null);
  const [pushAccepted, setPushAccepted] = useState(0);
  const [pushDropped, setPushDropped] = useState(0);
  const [actionNote, setActionNote] = useState<string | null>(null);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );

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

  useEffect(() => {
    setPushLatest(null);
    setPushAccepted(0);
    setPushDropped(0);
    const pushClient = new DeliveryPushClient({
      scope: 'delivery-tracking',
      onNotification: (payload) => {
        setPushLatest(payload);
        setPushAccepted((count) => count + 1);
      },
      onDropped: () => {
        setPushDropped((count) => count + 1);
      },
    });
    pushClient.start();
    return () => pushClient.stop();
  }, [value]);

  useEffect(() => {
    let cancelled = false;
    let client: DeliveryTrackingRealtime | null = null;
    setTracking(null);
    setTimeline([]);
    setTransport('connecting');
    setLastSeq(0);
    setLastEventAt(null);
    setLiveNote(null);
    setActionNote(null);
    setError(null);

    if (!value) {
      setLoading(false);
      setError('No tracking token was found in this link.');
      return;
    }

    setLoading(true);
    deliveryApi
      .getTracking(value)
      .then((result) => {
        if (cancelled) return;
        if (!result || !result.jobId || !result.jobNumber || !result.status) {
          throw new Error('Tracking link did not return a valid delivery status.');
        }
        setTracking(result);
        setTimeline(Array.isArray(result.timeline) ? result.timeline : []);
        setLoading(false);

        client = new DeliveryTrackingRealtime({
          token: value,
          jobId: result.jobId,
          apiUrl,
          onEnvelope: (envelope: DeliveryRealtimeEnvelope) => {
            if (cancelled) return;
            setLastSeq(envelope.seq);
            setLastEventAt(envelope.ts);
            setLiveNote(null);
            const data = (envelope.data ?? {}) as Record<string, any>;

            if (envelope.type === 'job:state_changed') {
              const nextState = String(data.nextState ?? data.status ?? '').trim();
              const eventEta = Number(data.etaSec);
              const etaSec =
                data.etaSec !== undefined &&
                data.etaSec !== null &&
                data.etaSec !== '' &&
                Number.isFinite(eventEta) &&
                eventEta >= 0
                  ? eventEta
                  : undefined;
              if (nextState) {
                setTracking((previous) =>
                  previous
                    ? {
                        ...previous,
                        status: nextState,
                        ...(etaSec !== undefined ? { etaSec } : {}),
                      }
                    : previous,
                );
                setTimeline((previous) =>
                  appendTimeline(previous, {
                    status: nextState,
                    at: envelope.ts,
                    ...(data.note ? { note: String(data.note) } : {}),
                  }),
                );
              }
              return;
            }

            if (envelope.type === 'rider:location_update') {
              const location = locationFromEnvelope(data, envelope.ts);
              if (location) {
                setTracking((previous) =>
                  previous ? { ...previous, riderLocation: location } : previous,
                );
              }
              return;
            }

            if (envelope.type === 'rider:presence') {
              const presence = String(data.status ?? '').trim();
              if (presence) setLiveNote(`Rider presence: ${presence}`);
              return;
            }

            if (envelope.type === 'presence:offline') {
              setLiveNote('Rider presence is offline (heartbeat lost).');
            }
          },
          onStatus: (next) => {
            if (!cancelled) setTransport(next);
          },
          onError: (message) => {
            if (!cancelled) setLiveNote(message);
          },
          fetchEvents: (trackingToken, lastSeqValue) =>
            deliveryApi.getTrackingEvents(trackingToken, lastSeqValue),
        });
        client.start(0);
      })
      .catch((err: any) => {
        if (cancelled) return;
        setLoading(false);
        setError(
          String(err?.message || 'Unable to load this tracking link. Check the link and try again.'),
        );
      });

    return () => {
      cancelled = true;
      try {
        client?.stop();
      } catch {
        /* ignore */
      }
    };
  }, [value]);

  // When a terminal status arrives over realtime (e.g. delivered), refresh the
  // verified read model once so proof and the completion receipt load from the server.
  useEffect(() => {
    if (!value || !tracking) return;
    if (!['delivered', 'closed'].includes(tracking.status)) return;
    if (tracking.receipt) return;
    let active = true;
    deliveryApi
      .getTracking(value)
      .then((result) => {
        if (!active || !result || !result.jobId || !result.status) return;
        setTracking(result);
        if (Array.isArray(result.timeline)) setTimeline(result.timeline);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [value, tracking?.status, tracking?.receipt]);

  const statusLabel = tracking ? deliveryTrackingStatusLabel(tracking.status) : '';
  const etaLabel = tracking ? formatDeliveryEta(tracking.etaSec) : null;
  const deliveredNow = Boolean(tracking && ['delivered', 'closed'].includes(tracking.status));
  const terminalNow = Boolean(tracking && isDeliveryTerminalStatus(tracking.status));
  const etaText = deliveredNow
    ? 'Delivered'
    : terminalNow
      ? 'Not available'
      : etaLabel ?? 'ETA pending';

  const proofStages: Array<{ key: 'pickup' | 'drop'; label: string; proof?: DeliveryTrackingProofStage }> =
    tracking
      ? [
          { key: 'pickup', label: 'Pickup proof', proof: tracking.proofOfPickup },
          { key: 'drop', label: 'Drop proof', proof: tracking.proofOfDrop },
        ]
      : [];

  const runTrackingAction = (action: 'cancel' | 'dispute' | 'rate') => {
    const labels = {
      cancel: 'Cancel booking',
      dispute: 'Report an issue',
      rate: 'Rate delivery',
    } as const;
    setActionNote(
      `${labels[action]} is not wired to the public tracking link yet; no request was sent. Use the booking desk or support with reference ${tracking?.jobNumber ?? ''}.`,
    );
  };

  return (
    <div className="min-h-screen bg-[#f7f4ee]">
      <div
        className="mk-root relative mx-auto max-w-3xl px-4 pb-24 pt-24 sm:pt-28 md:px-8"
        data-testid="delivery-tracking-page"
      >
        <Link
          to="/delivery"
          className="mk-tap inline-flex items-center gap-1.5 text-xs font-semibold text-[#0f5e4f] hover:underline"
        >
          <ArrowLeft size={13} aria-hidden /> Back to delivery desk
        </Link>

        <DeliveryReconnectBanner online={online} transport={tracking ? transport : undefined} />

        <section className="mt-5 overflow-hidden rounded-[28px] border border-[#e2dcd0] bg-[#fffdf9] shadow-[0_28px_70px_-48px_rgba(18,32,28,0.55)]">
          <div className="bg-[linear-gradient(135deg,#0a241f_0%,#10342d_58%,#0c2936_100%)] px-6 py-7 text-white sm:px-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#bfe3d7]">
                <Truck size={12} aria-hidden /> Delivery tracking link
              </span>
              {tracking && (
                <span
                  data-testid="delivery-tracking-transport"
                  data-transport={transport}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] ${TRANSPORT_CLASSES[transport]}`}
                >
                  <Radio size={11} aria-hidden /> {TRANSPORT_LABELS[transport]}
                </span>
              )}
            </div>
            <h1 className="mk-display mt-3 text-3xl font-bold tracking-[-0.03em] sm:text-4xl">
              {loading
                ? 'Checking your tracking link…'
                : error
                  ? 'Tracking link unavailable'
                  : 'Live delivery status'}
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#b7d2c9]">
              {loading
                ? 'Verifying the secure token and loading the latest delivery status.'
                : error
                  ? 'This link could not be used to load delivery status. Tracking links expire and can be rotated, so use the latest link from your booking.'
                  : `${tracking?.jobNumber ?? ''} · ${statusLabel}`}
            </p>
          </div>

          <div className="space-y-4 p-6 sm:p-8">
            {loading && (
              <div
                data-testid="delivery-tracking-loading"
                className="rounded-2xl border border-[#d5e4dd] bg-[#eef5f2] p-4 text-xs font-semibold text-[#255a4d]"
              >
                Loading verified delivery status…
              </div>
            )}

            {!loading && error && (
              <div
                data-testid="delivery-tracking-error"
                className="rounded-2xl border border-[#e6c9c4] bg-[#fbeeeb] p-4 text-xs leading-relaxed text-[#8a2f25]"
              >
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle size={14} aria-hidden /> {error}
                </div>
                <p className="mt-1.5">
                  No live location is shown without a verified tracking link, so we never fabricate
                  live data. Use your booking reference and phone on the delivery desk to look up
                  status.
                </p>
                <div className="mt-3 rounded-xl border border-[#e6c9c4] bg-white/60 px-3 py-2 text-[11px]">
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <Lock size={12} aria-hidden /> Token{' '}
                    {value ? summarizeTrackingToken(value) : 'missing'}
                  </span>
                </div>
              </div>
            )}

            {!loading && !error && tracking && (
              <>
                <div
                  data-testid="delivery-tracking-status"
                  data-status={tracking.status}
                  className="rounded-2xl border border-[#d5e4dd] bg-[#eef5f2] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#4d756a]">
                      Current status
                    </div>
                    <div
                      data-testid="delivery-tracking-last-seq"
                      className="text-[10px] font-semibold text-[#5b7f75]"
                    >
                      {lastSeq > 0 ? `Last event seq ${lastSeq}` : 'Awaiting live events'}
                    </div>
                  </div>
                  <div className="mt-1.5 text-xl font-bold tracking-[-0.02em] text-[#12201c]">
                    {statusLabel}
                  </div>
                  <div
                    data-testid="delivery-tracking-eta"
                    data-eta-sec={tracking.etaSec ?? ''}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[#cfe0d9] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#255a4d]"
                  >
                    <Clock size={12} aria-hidden />
                    <span>ETA</span>
                    <span className="font-bold">{etaText}</span>
                  </div>
                  {lastEventAt && (
                    <div className="mt-1 text-[11px] text-[#4d756a]">
                      Last update {formatTime(lastEventAt)}
                    </div>
                  )}
                  {liveNote && (
                    <div
                      data-testid="delivery-tracking-live-note"
                      className="mt-2 rounded-lg border border-[#f0d9a6] bg-[#fbf3e1] px-2.5 py-1.5 text-[11px] text-[#7a5714]"
                    >
                      {liveNote}
                    </div>
                  )}
                </div>

                <DeliveryStatusStepper
                  status={tracking.status}
                  timeline={timeline}
                  statusLabel={statusLabel}
                />

                {(pushAccepted > 0 || pushDropped > 0) && (
                  <div
                    data-testid="delivery-push-status"
                    data-accepted={pushAccepted}
                    data-dropped={pushDropped}
                    className="rounded-2xl border border-[#d5e4dd] bg-white p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-[0.12em] text-[#4d756a]">
                      <span className="inline-flex items-center gap-1.5">
                        <Bell size={12} aria-hidden /> Push notifications
                      </span>
                      <span>
                        {pushAccepted} accepted · {pushDropped} duplicate/stale/expired dropped
                      </span>
                    </div>
                    {pushLatest && (
                      <div
                        data-testid="delivery-push-latest"
                        data-notification-id={pushLatest.notificationId}
                        data-event={pushLatest.event}
                        data-event-seq={pushLatest.eventSeq}
                        className="mt-2 rounded-xl border border-[#b9e2d3] bg-[#e3f5ee] px-3 py-2"
                      >
                        <div className="text-xs font-bold text-[#0f5e4f]">{pushLatest.title}</div>
                        {pushLatest.body && (
                          <p className="mt-0.5 text-[11px] leading-relaxed text-[#255a4d]">
                            {pushLatest.body}
                          </p>
                        )}
                        <div className="mt-1 text-[10px] font-semibold text-[#5b7f75]">
                          {pushLatest.event} · event seq {pushLatest.eventSeq}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-4">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
                      <MapPin size={12} aria-hidden className="text-[#0f5e4f]" /> Pickup
                    </div>
                    <p className="mt-1.5 text-sm font-semibold text-[#12201c]">
                      {tracking.pickupArea}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-4">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
                      <MapPin size={12} aria-hidden className="text-[#0f5e4f]" /> Drop
                    </div>
                    <p className="mt-1.5 text-sm font-semibold text-[#12201c]">
                      {tracking.dropArea}
                    </p>
                  </div>
                </div>

                {(tracking.routePolyline || (tracking.pickupGeo && tracking.dropGeo)) && (
                  <DeliveryTrackingMap tracking={tracking} />
                )}

                {tracking.rider && (
                  <div
                    data-testid="delivery-tracking-rider"
                    className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-4"
                  >
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
                      <UserRound size={12} aria-hidden className="text-[#0f5e4f]" /> Assigned rider
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      <span className="font-bold text-[#12201c]">{tracking.rider.name}</span>
                      <span className="text-xs text-[#3d4944]">
                        {tracking.rider.vehicleClass}
                      </span>
                      {tracking.rider.vehicleNumberMasked && (
                        <span className="rounded-full border border-[#ddd6c8] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#3d4944]">
                          {tracking.rider.vehicleNumberMasked}
                        </span>
                      )}
                      {tracking.rider.rating !== undefined && (
                        <span className="text-[11px] text-[#6b746f]">
                          ★ {tracking.rider.rating.toFixed(1)}
                        </span>
                      )}
                    </div>
                    {tracking.riderLocation && (
                      <div
                        data-testid="delivery-tracking-location"
                        className="mt-3 rounded-xl border border-[#d5e4dd] bg-[#eef5f2] px-3 py-2 text-[11px] text-[#255a4d]"
                      >
                        Rider location {tracking.riderLocation.lat.toFixed(5)},{' '}
                        {tracking.riderLocation.lng.toFixed(5)} · updated{' '}
                        {formatTime(tracking.riderLocation.updatedAt)}
                        {tracking.riderLocation.stale ? ' · stale' : ''}
                      </div>
                    )}
                    <div
                      data-testid="delivery-masked-contact"
                      className="mt-3 rounded-xl border border-[#eee8dc] bg-white px-3 py-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#3d4944]">
                          <Phone size={12} aria-hidden className="text-[#0f5e4f]" />
                          Masked contact{' '}
                          <span data-testid="delivery-masked-phone" className="font-bold text-[#12201c]">
                            {tracking.rider.phoneMasked ?? 'Not available'}
                          </span>
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled
                            aria-disabled="true"
                            data-testid="delivery-masked-call"
                            className="mk-tap inline-flex items-center gap-1 rounded-full border border-[#ddd6c8] bg-[#fbf9f4] px-2.5 py-1 text-[10px] font-bold text-[#6b746f] opacity-70"
                          >
                            Call rider (masked)
                          </button>
                          <button
                            type="button"
                            disabled
                            aria-disabled="true"
                            data-testid="delivery-masked-chat"
                            className="mk-tap inline-flex items-center gap-1 rounded-full border border-[#ddd6c8] bg-[#fbf9f4] px-2.5 py-1 text-[10px] font-bold text-[#6b746f] opacity-70"
                          >
                            Message rider
                          </button>
                        </div>
                      </div>
                      <p className="mt-1.5 text-[10px] leading-relaxed text-[#6b746f]">
                        Only the masked number is exposed on this tracking link. Masked call and
                        chat sessions are not enabled on this public link yet.
                      </p>
                    </div>
                  </div>
                )}

                {(tracking.proofOfPickup ||
                  tracking.proofOfDrop ||
                  ['delivered', 'closed'].includes(tracking.status)) && (
                  <div
                    data-testid="delivery-tracking-proof"
                    className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-4"
                  >
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
                      <ShieldCheck size={12} aria-hidden className="text-[#0f5e4f]" /> Proof of
                      handover
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {proofStages.map(({ key, label, proof }) => (
                        <div
                          key={key}
                          data-testid={`delivery-proof-${key}`}
                          data-status={proof?.status ?? 'not_recorded'}
                          className="rounded-xl border border-[#eee8dc] bg-white px-3 py-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-[#12201c]">{label}</span>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] ${
                                proof?.status === 'verified'
                                  ? 'border-[#b9e2d3] bg-[#e3f5ee] text-[#0f5e4f]'
                                  : proof
                                    ? 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]'
                                    : 'border-[#e7e1d5] bg-[#fbf9f4] text-[#7b847f]'
                              }`}
                            >
                              {proof?.status === 'verified'
                                ? 'Verified'
                                : proof
                                  ? 'Pending'
                                  : 'Not recorded'}
                            </span>
                          </div>
                          {proof ? (
                            <div className="mt-1.5 space-y-1 text-[10px] leading-relaxed text-[#5d6a65]">
                              <div>
                                {proof.otpVerified
                                  ? 'Handover OTP verified'
                                  : 'Handover OTP not verified yet'}
                              </div>
                              {proof.arrivalVerified && (
                                <div>
                                  Geofence arrival verified
                                  {proof.arrivalDistanceM !== undefined
                                    ? ` (~${Math.round(proof.arrivalDistanceM)} m)`
                                    : ''}
                                </div>
                              )}
                              {proof.photoCount !== undefined && (
                                <div>
                                  {proof.photoCount} photo{proof.photoCount === 1 ? '' : 's'}{' '}
                                  captured
                                </div>
                              )}
                              {proof.hasSignature && <div>Signature captured</div>}
                              {proof.capturedAt && (
                                <div>Captured {formatTime(proof.capturedAt)}</div>
                              )}
                            </div>
                          ) : (
                            <p className="mt-1.5 text-[10px] leading-relaxed text-[#6b746f]">
                              No proof recorded yet.
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {tracking.receipt && (
                  <div
                    data-testid="delivery-tracking-receipt"
                    data-payment-status={tracking.receipt.paymentStatus}
                    className="rounded-2xl border border-[#b9e2d3] bg-[#f4fbf8] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#0f5e4f]">
                        <FileText size={12} aria-hidden /> Delivery receipt
                      </div>
                      <span
                        data-testid="delivery-receipt-payment-status"
                        className="rounded-full border border-[#b9e2d3] bg-white px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-[#0f5e4f]"
                      >
                        {tracking.receipt.paymentMode} · {tracking.receipt.paymentStatus}
                      </span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-[#3d4944]">
                        {tracking.receipt.jobNumber}
                      </span>
                      <span
                        data-testid="delivery-receipt-total"
                        className="mk-display text-xl font-bold text-[#12201c]"
                      >
                        {formatDeliveryMoney(tracking.receipt.total)}
                      </span>
                    </div>
                    {tracking.receipt.deliveredAt && (
                      <div
                        data-testid="delivery-receipt-delivered-at"
                        className="mt-1 text-[11px] text-[#4d756a]"
                      >
                        Delivered {formatTime(tracking.receipt.deliveredAt)}
                      </div>
                    )}
                    {tracking.receipt.paymentDisclosure && (
                      <p className="mt-2 rounded-lg border border-[#d5e4dd] bg-white/70 px-2.5 py-1.5 text-[10px] leading-relaxed text-[#5d6a65]">
                        {tracking.receipt.paymentDisclosure}
                      </p>
                    )}
                  </div>
                )}

                <div
                  data-testid="delivery-tracking-timeline"
                  className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-4"
                >
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
                    <Clock size={12} aria-hidden className="text-[#0f5e4f]" /> Delivery timeline
                  </div>
                  {timeline.length === 0 ? (
                    <p className="mt-2 text-xs text-[#6b746f]">No timeline events recorded yet.</p>
                  ) : (
                    <ol className="mt-2 space-y-2">
                      {timeline.map((entry, index) => (
                        <li
                          key={`${entry.at}-${entry.status}-${index}`}
                          className="flex items-start justify-between gap-3 rounded-xl border border-[#eee8dc] bg-white px-3 py-2"
                        >
                          <div>
                            <div className="text-xs font-bold text-[#12201c]">
                              {deliveryTrackingStatusLabel(entry.status)}
                            </div>
                            {entry.note && (
                              <div className="mt-0.5 text-[11px] text-[#6b746f]">{entry.note}</div>
                            )}
                          </div>
                          <div className="shrink-0 text-[10px] font-semibold text-[#6b746f]">
                            {formatTime(entry.at)}
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>

                <div
                  data-testid="delivery-tracking-actions"
                  className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-4"
                >
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#6b746f]">
                    <ShieldCheck size={12} aria-hidden className="text-[#0f5e4f]" /> Booking actions
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-[#6b746f]">
                    Cancel, dispute and rating controls are exposed here as hooks for the booking
                    action APIs. They do not send a request from this read-only tracking link yet.
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid="delivery-action-cancel"
                      onClick={() => runTrackingAction('cancel')}
                      className="mk-tap inline-flex min-h-[36px] items-center rounded-full border border-[#ddd6c8] bg-white px-3 py-1.5 text-[11px] font-bold text-[#3d4944]"
                    >
                      Cancel booking
                    </button>
                    <button
                      type="button"
                      data-testid="delivery-action-dispute"
                      onClick={() => runTrackingAction('dispute')}
                      className="mk-tap inline-flex min-h-[36px] items-center rounded-full border border-[#ddd6c8] bg-white px-3 py-1.5 text-[11px] font-bold text-[#3d4944]"
                    >
                      Report an issue
                    </button>
                    <button
                      type="button"
                      data-testid="delivery-action-rate"
                      onClick={() => runTrackingAction('rate')}
                      className="mk-tap inline-flex min-h-[36px] items-center rounded-full border border-[#ddd6c8] bg-white px-3 py-1.5 text-[11px] font-bold text-[#3d4944]"
                    >
                      Rate delivery
                    </button>
                  </div>
                  {actionNote && (
                    <div
                      role="status"
                      data-testid="delivery-tracking-action-note"
                      className="mt-2.5 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] px-3 py-2 text-[11px] leading-relaxed text-[#7a5714]"
                    >
                      {actionNote}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-3.5">
                    <ShieldCheck size={16} aria-hidden className="text-[#0f5e4f]" />
                    <div className="mt-1.5 text-xs font-bold text-[#12201c]">Token scoped</div>
                    <p className="mt-0.5 text-[10px] leading-relaxed text-[#6b746f]">
                      This link only exposes this delivery and expires automatically.
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-3.5">
                    <Radio size={16} aria-hidden className="text-[#0f5e4f]" />
                    <div className="mt-1.5 text-xs font-bold text-[#12201c]">Resumable updates</div>
                    <p className="mt-0.5 text-[10px] leading-relaxed text-[#6b746f]">
                      Sequence numbers replay missed events after reconnects or fallback.
                    </p>
                  </div>
                  <div className="rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-3.5">
                    <Lock size={16} aria-hidden className="text-[#0f5e4f]" />
                    <div className="mt-1.5 text-xs font-bold text-[#12201c]">No fabricated location</div>
                    <p className="mt-0.5 text-[10px] leading-relaxed text-[#6b746f]">
                      Locations only appear from verified server telemetry updates.
                    </p>
                  </div>
                </div>
              </>
            )}

            <div className="flex flex-wrap gap-2.5 pt-1">
              <Link
                to="/delivery?tab=track"
                className="mk-tap inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-[#0f5e4f] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0b4d41]"
              >
                Look up booking status <ArrowRight size={13} aria-hidden />
              </Link>
              <Link
                to="/delivery"
                className="mk-tap inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[#ddd6c8] bg-white px-4 py-2 text-xs font-bold text-[#3d4944]"
              >
                Book a delivery
              </Link>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
