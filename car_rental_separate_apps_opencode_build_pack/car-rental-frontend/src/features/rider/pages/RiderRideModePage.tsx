import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  MapPin,
  Navigation,
  Pause,
  Play,
  Power,
  RefreshCw,
  ShieldCheck,
  Timer,
  Wallet,
} from 'lucide-react';
import { riderAppApi, type RiderMeView } from '../api/rider-app.api';
import { riderAvailabilityApi } from '../api/rider-availability.api';
import {
  RiderApiError,
  newRiderIdempotencyKey,
  riderRidesApi,
} from '../api/rider-rides.api';
import { riderBlockerLabel } from '../lib/rider-availability-view';
import {
  activeRideOffers,
  buildRideDevMapPreview,
  buildRideNavigationHandoff,
  buildRideWaitingDisplay,
  canArriveDrop,
  canArrivePickup,
  canCancelRide,
  canEndRide,
  canVerifyDrop,
  canVerifyPickup,
  formatPaise,
  formatRideCountdown,
  isRideOfferExpired,
  offerRemainingSeconds,
  resolveRideDevGeo,
  rideLockedFarePaise,
  rideNavigationStageForStatus,
  ridePaymentModeLabel,
  rideStatusLabel,
  validateRideCancelReason,
  validateRideOtp,
  type RideOfferView,
  type RidePaymentStatusView,
  type RideView,
  type RiderFinanceSummaryView,
} from '../lib/rider-rides-view';
import { readRiderToken } from '../lib/rider-app-view';
import { RiderRidePaymentPanel } from '../components/RiderRidePaymentPanel';
import { SlideAction } from '../components/SlideAction';
import { RidesOfflineQueueBanner } from '@/shared/components/feedback/RidesOfflineQueueBanner';
import { RidesRealtimeClient, type RidesRealtimeTransport } from '@/shared/lib/rides-realtime';
import {
  enqueueRiderRideAction,
  isRideOfflineNetworkFailure,
  resolveRiderOfflineScopeFromToken,
} from '@/shared/lib/rides-offline-actions';
import { RIDES_OFFLINE_SYNCED_EVENT } from '@/shared/lib/rides-offline-queue';
import { useFocusTrap } from '@/shared/lib/use-focus-trap';

function errorMessage(error: unknown): string {
  if (error instanceof RiderApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Please retry.';
}

function readDeviceGeo(): Promise<{ lat: number; lng: number; accuracyM?: number; source: string }> {
  const dev = resolveRideDevGeo(import.meta.env as any);
  if (dev) return Promise.resolve({ ...dev, source: 'dev-provider' });
  if (import.meta.env.DEV) {
    return Promise.resolve({ lat: 17.4435, lng: 78.3772, accuracyM: 12, source: 'dev-fallback' });
  }
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(
        new Error(
          'Device location is unavailable. Enable location permission or configure the dev geo provider.',
        ),
      );
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = Number(position.coords.latitude);
        const lng = Number(position.coords.longitude);
        const accuracyM = Math.max(0, Math.round(Number(position.coords.accuracy) || 0));
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          reject(new Error('Device location was invalid. Refresh GPS and retry.'));
          return;
        }
        resolve({
          lat,
          lng,
          accuracyM,
          source: 'browser-geolocation',
        });
      },
      (geoError) => {
        reject(new Error(geoError?.message || 'Unable to read device location.'));
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
    );
  });
}

function availabilityLabel(status: string): string {
  switch (status) {
    case 'ONLINE':
    case 'IDLE':
      return 'Online - offers on';
    case 'PAUSED':
      return 'On a break - offers paused';
    case 'BUSY':
      return 'On a ride / busy';
    default:
      return 'Offline';
  }
}

interface RideAvailabilityState {
  status: string;
  acceptingJobs?: boolean;
  pausedAt?: string;
  stale?: boolean;
}

/**
 * Local Rides rider-mode page (Phase 7.2).
 *
 * Online/pause/offline shift toggle, full-screen offers with countdown and
 * upfront net earnings preview, navigation handoff, geofence arrival, pickup
 * and drop OTP verification, waiting timer, end-ride flow, payment mode
 * selector / company QR screen with voice chime / cash confirmation, and dues
 * repayment links. All state and money come from server responses; the page
 * never fabricates GPS, paid state or earnings.
 */
export function RiderRideModePage() {
  const [token, setToken] = useState('');
  const [me, setMe] = useState<RiderMeView | null>(null);
  const [availability, setAvailability] = useState<RideAvailabilityState | null>(null);
  const [offers, setOffers] = useState<RideOfferView[]>([]);
  const [activeRide, setActiveRide] = useState<RideView | null>(null);
  const [completedPayment, setCompletedPayment] = useState<RidePaymentStatusView | null>(null);
  const [summary, setSummary] = useState<RiderFinanceSummaryView | null>(null);
  const [financeError, setFinanceError] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [declineReason, setDeclineReason] = useState('too_far');
  const [dismissedOfferIds, setDismissedOfferIds] = useState<Record<string, boolean>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [transport, setTransport] = useState<RidesRealtimeTransport>('offline');
  const [realtimeError, setRealtimeError] = useState<string | null>(null);
  const [lastRealtimeSeq, setLastRealtimeSeq] = useState(0);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const offlineScope = resolveRiderOfflineScopeFromToken(token);

  const completedRef = useRef<RidePaymentStatusView | null>(null);
  const activeRideRef = useRef<RideView | null>(null);
  const requestSeqRef = useRef(0);
  const offerDialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    activeRideRef.current = activeRide;
  }, [activeRide]);

  useEffect(() => {
    setToken(readRiderToken());
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const loadFinance = useCallback(async (authToken: string) => {
    if (!authToken) return;
    try {
      const next = await riderRidesApi.getFinanceSummary(authToken);
      setSummary(next ?? null);
      setFinanceError(null);
    } catch (err) {
      setFinanceError(errorMessage(err));
    }
  }, []);

  const load = useCallback(async (authToken: string, silent = false) => {
    if (!authToken) {
      setLoading(false);
      return;
    }
    const seq = ++requestSeqRef.current;
    if (!silent) setLoading(true);
    try {
      const [nextOffers, nextActive] = await Promise.all([
        riderRidesApi.listOffers(authToken),
        riderRidesApi.getActiveRide(authToken),
      ]);
      if (seq !== requestSeqRef.current) return;
      setOffers(Array.isArray(nextOffers) ? nextOffers : []);
      setActiveRide((prev) => {
        if (nextActive) {
          if (completedRef.current && completedRef.current.rideId !== nextActive.rideId) {
            completedRef.current = null;
            setCompletedPayment(null);
          }
          return nextActive;
        }
        if (prev && prev.status === 'payment_pending') return prev;
        if (completedRef.current && prev && completedRef.current.rideId === prev.rideId) {
          return prev;
        }
        return null;
      });
      setError(null);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      if (!silent) setError(errorMessage(err));
    } finally {
      if (seq === requestSeqRef.current) setLoading(false);
    }
  }, []);

  const loadMe = useCallback(async (authToken: string) => {
    if (!authToken) return;
    try {
      const next = await riderAppApi.getMe(authToken);
      setMe(next);
      setAvailability((prev) => prev ?? { status: String(next?.availabilityStatus || 'OFFLINE') });
    } catch {
      /* /rider/me failure does not block ride mode; server still enforces shift state */
    }
  }, []);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    void load(token);
    void loadFinance(token);
    void loadMe(token);
  }, [token, load, loadFinance, loadMe]);

  useEffect(() => {
    if (!token) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (activeRideRef.current?.status === 'payment_pending') return;
      void load(token, true);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [token, load]);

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

  const activeRideId = activeRide?.rideId ?? '';

  // WebSocket primary with verified snapshot polling fallback while a ride is active.
  useEffect(() => {
    setLastRealtimeSeq(0);
    setRealtimeError(null);
    if (!token || !activeRideId) {
      setTransport('offline');
      return;
    }
    let cancelled = false;
    let client: RidesRealtimeClient | null = null;
    setTransport('connecting');
    client = new RidesRealtimeClient({
      token,
      rideId: activeRideId,
      onEnvelope: (envelope) => {
        setLastRealtimeSeq(envelope.seq);
        void load(token, true);
        void loadFinance(token);
      },
      onStatus: (next) => {
        if (!cancelled) setTransport(next);
      },
      onError: (message) => {
        if (!cancelled) setRealtimeError(message);
      },
      onResumeTruncated: () => {
        void load(token, true);
        void loadFinance(token);
      },
    });
    client.start(0);
    return () => {
      cancelled = true;
      try {
        client?.stop();
      } catch {
        /* ignore */
      }
    };
  }, [token, activeRideId, load, loadFinance]);

  // Foreground push / replayed offline actions refresh the verified ride snapshot.
  useEffect(() => {
    if (!token) return;
    const refresh = () => {
      void load(token, true);
      void loadFinance(token);
    };
    const onPush = () => refresh();
    const onSynced = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!detail?.scope || String(detail.scope).startsWith('rider:') || Number(detail.synced) > 0) {
        refresh();
      }
    };
    window.addEventListener('wh:ride-push-received', onPush);
    window.addEventListener(RIDES_OFFLINE_SYNCED_EVENT, onSynced);
    return () => {
      window.removeEventListener('wh:ride-push-received', onPush);
      window.removeEventListener(RIDES_OFFLINE_SYNCED_EVENT, onSynced);
    };
  }, [token, load, loadFinance]);

  const runAction = async (action: () => Promise<string | void>) => {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const message = await action();
      if (message) setNotice(message);
      await load(token, true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const availabilityStatus = String(
    availability?.status ?? me?.availabilityStatus ?? 'OFFLINE',
  )
    .trim()
    .toUpperCase() || 'OFFLINE';
  const isShiftOnline =
    availabilityStatus === 'ONLINE' || availabilityStatus === 'IDLE' || availabilityStatus === 'BUSY';

  const pingSeqRef = useRef(0);
  useEffect(() => {
    if (!token || !isShiftOnline) return;
    let cancelled = false;
    const sendHeartbeat = async () => {
      try {
        const geo = await readDeviceGeo();
        if (cancelled) return;
        pingSeqRef.current += 1;
        await riderAvailabilityApi.sendLocationPing(token, {
          lat: geo.lat,
          lng: geo.lng,
          accuracyM: geo.accuracyM ?? 12,
          seq: pingSeqRef.current,
          ts: new Date().toISOString(),
          platform: 'pwa',
        });
      } catch {
        /* next interval retries */
      }
    };
    void sendHeartbeat();
    const timer = window.setInterval(() => {
      void sendHeartbeat();
    }, 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [token, isShiftOnline]);

  const availabilityAction = async (kind: 'online' | 'pause' | 'offline') => {
    if (!token || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      let body: Record<string, any> = {};
      if (kind === 'online') {
        const geo = await readDeviceGeo();
        body = {
          geo: { lat: geo.lat, lng: geo.lng },
          ...(geo.accuracyM !== undefined ? { accuracyM: geo.accuracyM } : {}),
        };
      } else if (kind === 'pause') {
        body = { reason: 'rider_break' };
      }
      const key = newRiderIdempotencyKey(`ride-availability-${kind}`);
      const result =
        kind === 'online'
          ? await riderAvailabilityApi.goOnline(token, body, key)
          : kind === 'pause'
            ? await riderAvailabilityApi.pause(token, body, key)
            : await riderAvailabilityApi.goOffline(token, body, key);
      const nextStatus = String(result?.status || (kind === 'pause' ? 'PAUSED' : kind === 'online' ? 'ONLINE' : 'OFFLINE'));
      setAvailability({
        status: nextStatus,
        acceptingJobs: result?.acceptingJobs,
        ...((result as any)?.pausedAt ? { pausedAt: String((result as any).pausedAt) } : {}),
        ...(result?.stale !== undefined ? { stale: result.stale } : {}),
      });
      setMe((prev) => (prev ? { ...prev, availabilityStatus: nextStatus } : prev));
      setNotice(
        kind === 'online'
          ? 'You are online for local ride offers.'
          : kind === 'pause'
            ? 'On a break: new ride offers are paused. No streak loss in v1.'
            : 'You are offline.',
      );
      await Promise.all([load(token, true), loadFinance(token)]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const onAccept = (offer: RideOfferView) => {
    if (isRideOfferExpired(offer.expiresAt, nowMs)) {
      setError('This ride offer has expired. Refresh for the next offer.');
      return;
    }
    void runAction(async () => {
      const result = await riderRidesApi.acceptOffer(
        token,
        offer.offerId,
        newRiderIdempotencyKey('ride-offer-accept'),
      );
      completedRef.current = null;
      setCompletedPayment(null);
      setOffers((prev) => prev.filter((entry) => entry.offerId !== offer.offerId));
      if (result.ride) setActiveRide(result.ride);
      return `Ride offer accepted. Active ride ${result.rideId || offer.rideId} assigned.`;
    });
  };

  const onDecline = (offer: RideOfferView) => {
    void runAction(async () => {
      await riderRidesApi.declineOffer(
        token,
        offer.offerId,
        declineReason || 'too_far',
        newRiderIdempotencyKey('ride-offer-decline'),
      );
      setOffers((prev) => prev.filter((entry) => entry.offerId !== offer.offerId));
      return 'Ride offer declined.';
    });
  };

  const onArrive = (stage: 'pickup' | 'drop') =>
    runAction(async () => {
      if (!activeRide) throw new Error('No active ride.');
      const targetPt = stage === 'pickup' ? activeRide.pickup : activeRide.drop;
      const geo =
        import.meta.env.DEV &&
        targetPt &&
        typeof targetPt.lat === 'number' &&
        typeof targetPt.lng === 'number'
          ? { lat: targetPt.lat, lng: targetPt.lng, accuracyM: 12, source: 'dev-geofence' }
          : await readDeviceGeo();
      if (import.meta.env.DEV) {
        await riderAvailabilityApi
          .sendLocationPing(token, {
            lat: geo.lat,
            lng: geo.lng,
            accuracyM: geo.accuracyM ?? 12,
            seq: Math.floor(Date.now() / 1000),
            ts: new Date().toISOString(),
            platform: 'pwa',
          })
          .catch(() => undefined);
      }
      const body = {
        lat: geo.lat,
        lng: geo.lng,
        ...(geo.accuracyM !== undefined ? { accuracyM: geo.accuracyM } : {}),
        capturedAt: new Date().toISOString(),
      };
      const key = newRiderIdempotencyKey(`ride-arrive-${stage}`);
      const kind = stage === 'pickup' ? 'rider-arrive-pickup' : 'rider-arrive-drop';
      const queueOffline = () => {
        enqueueRiderRideAction(kind, activeRide.rideId, body, { idempotencyKey: key });
        return `Saved offline. Arrival at ${stage} will replay automatically with the same idempotency key when online; nothing is marked arrived locally.`;
      };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return queueOffline();
      try {
        const ack =
          stage === 'pickup'
            ? await riderRidesApi.arrivePickup(token, activeRide.rideId, body, key)
            : await riderRidesApi.arriveDrop(token, activeRide.rideId, body, key);
        return `${ack.message || `Arrived at ${stage}`} (${geo.source}, server geofence verified).`;
      } catch (err) {
        if (isRideOfflineNetworkFailure(err)) return queueOffline();
        throw err;
      }
    });

  const onVerify = (stage: 'pickup' | 'drop') =>
    runAction(async () => {
      if (!activeRide) throw new Error('No active ride.');
      if (!validateRideOtp(otp)) throw new Error('Enter the 4-6 digit OTP.');
      const otpValue = otp.trim();
      const key = newRiderIdempotencyKey(`ride-${stage}-verify`);
      const kind = stage === 'pickup' ? 'rider-pickup-verify' : 'rider-drop-verify';
      const queueOffline = () => {
        enqueueRiderRideAction(kind, activeRide.rideId, { otp: otpValue }, { idempotencyKey: key });
        setOtp('');
        return `Saved offline. ${stage === 'pickup' ? 'Pickup' : 'Drop'} OTP verification will replay automatically with the same idempotency key when online; the ride is not marked verified locally.`;
      };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return queueOffline();
      try {
        const result =
          stage === 'pickup'
            ? await riderRidesApi.pickupVerify(token, activeRide.rideId, { otp: otpValue }, key)
            : await riderRidesApi.dropVerify(token, activeRide.rideId, { otp: otpValue }, key);
        setOtp('');
        setActiveRide(result);
        if (stage === 'drop') {
          void loadFinance(token);
          return `Drop OTP verified - ${rideStatusLabel(result.status)}. Select the payment mode to finish the ride.`;
        }
        return 'Pickup OTP verified - ride started. Waiting charges are now locked at pickup.';
      } catch (err) {
        if (isRideOfflineNetworkFailure(err)) return queueOffline();
        throw err;
      }
    });

  const onCancel = () =>
    runAction(async () => {
      if (!activeRide) throw new Error('No active ride.');
      if (!validateRideCancelReason(cancelReason)) {
        throw new Error('Enter a cancellation reason (2-64 chars).');
      }
      const body = { reasonCode: cancelReason.trim() };
      const key = newRiderIdempotencyKey('ride-cancel');
      const queueOffline = () => {
        enqueueRiderRideAction('rider-cancel', activeRide.rideId, body, { idempotencyKey: key });
        setCancelReason('');
        return 'Cancellation saved offline. It will replay automatically with the same idempotency key when online; no fee or refund is calculated locally.';
      };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return queueOffline();
      try {
        const result = await riderRidesApi.cancelRide(
          token,
          activeRide.rideId,
          body,
          key,
        );
        setCancelReason('');
        const fee = Number(result?.feePaise);
        const refund = Number(result?.refundDuePaise);
        const feeNote = Number.isFinite(fee) ? ` Cancellation fee: ${formatPaise(fee)}.` : '';
        const refundNote = Number.isFinite(refund) ? ` Refund due: ${formatPaise(refund)}.` : '';
        return `Ride cancelled.${feeNote}${refundNote}`;
      } catch (err) {
        if (isRideOfflineNetworkFailure(err)) return queueOffline();
        throw err;
      }
    });

  const onPaymentComplete = useCallback(
    (payment: RidePaymentStatusView) => {
      completedRef.current = payment;
      setCompletedPayment(payment);
      if (token) void loadFinance(token);
    },
    [token, loadFinance],
  );

  const onChooseAnotherRide = () => {
    completedRef.current = null;
    setCompletedPayment(null);
    setActiveRide(null);
    setOtp('');
    setError(null);
    setNotice(null);
    if (token) {
      void load(token, true);
      void loadFinance(token);
    }
  };

  const visibleOffer = useMemo(() => {
    if (activeRide) return null;
    const notDismissed = offers.filter((offer) => !dismissedOfferIds[offer.offerId]);
    const live = activeRideOffers(notDismissed, nowMs);
    if (live.length > 0) return live[0];
    return notDismissed.find((offer) => isRideOfferExpired(offer.expiresAt, nowMs)) ?? null;
  }, [activeRide, offers, dismissedOfferIds, nowMs]);

  const dismissVisibleOffers = useCallback(() => {
    if (!visibleOffer || busy) return;
    setDismissedOfferIds((previous) => {
      const next = { ...previous };
      for (const offer of offers) next[offer.offerId] = true;
      next[visibleOffer.offerId] = true;
      return next;
    });
    setNotice('Offer dismissed. Refresh when you are ready for current ride offers.');
  }, [visibleOffer, offers, busy]);

  useFocusTrap(offerDialogRef, Boolean(visibleOffer), {
    onEscape: dismissVisibleOffers,
  });

  // Alert captain on web (desktop notification + chime + title flash) when a new live offer arrives
  const alertedOfferIdsRef = useRef<Set<string>>(new Set());
  const baseTitleRef = useRef<string>(typeof document !== 'undefined' ? document.title : 'Kwiqdo');
  useEffect(() => {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') return;
    if (Notification.permission === 'default') {
      Notification.requestPermission().catch(() => undefined);
    }
  }, []);
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const liveOffers = activeRideOffers(
      offers.filter((offer) => !dismissedOfferIds[offer.offerId]),
      nowMs,
    );
    if (liveOffers.length === 0) {
      document.title = baseTitleRef.current;
      return;
    }
    document.title = `(${liveOffers.length}) New Ride Offer — Kwiqdo`;
    for (const offer of liveOffers) {
      if (alertedOfferIdsRef.current.has(offer.offerId)) continue;
      alertedOfferIdsRef.current.add(offer.offerId);
      // Audible two-tone chime via Web Audio API
      try {
        const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          [660, 880].forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = freq;
            gain.gain.setValueAtTime(0.18, ctx.currentTime + idx * 0.14);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.14 + 0.25);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(ctx.currentTime + idx * 0.14);
            osc.stop(ctx.currentTime + idx * 0.14 + 0.26);
          });
        }
      } catch {
        /* autoplay policy may block before user gesture */
      }
      // Browser desktop notification
      try {
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          const net = offer.netEarningsPaise;
          const vClass = String(offer.vehicleClass || 'RIDE');
          const notif = new Notification(`New ${vClass} ride offer`, {
            body: net ? `Est. net ${formatPaise(net)} · Tap to accept` : 'New nearby booking — tap to accept',
            requireInteraction: true,
            tag: offer.offerId,
          });
          notif.onclick = () => {
            window.focus();
            notif.close();
          };
        }
      } catch {
        /* notification API unavailable */
      }
    }
  }, [offers, dismissedOfferIds, nowMs]);

  const offerExpired = visibleOffer ? isRideOfferExpired(visibleOffer.expiresAt, nowMs) : false;
  const offerRemaining = visibleOffer ? offerRemainingSeconds(visibleOffer.expiresAt, nowMs) : 0;
  const waiting = activeRide ? buildRideWaitingDisplay(activeRide, nowMs) : null;
  const navStage = activeRide ? rideNavigationStageForStatus(activeRide.status) : null;
  const navHandoff = activeRide && navStage ? buildRideNavigationHandoff(activeRide, navStage) : null;
  const preview = activeRide ? buildRideDevMapPreview(activeRide) : null;
  const paidSnapshot = Boolean(
    completedPayment?.status === 'paid' &&
      activeRide &&
      completedRef.current?.rideId === activeRide.rideId,
  );
  const displayStatus = paidSnapshot ? 'Completed - paid' : activeRide ? rideStatusLabel(activeRide.status) : '';
  const activeLockedFare = rideLockedFarePaise(activeRide);
  const blockers = Array.isArray(me?.blockingReasons) ? me!.blockingReasons : [];
  const canStartShift =
    availabilityStatus === 'OFFLINE' && me?.canGoOnline !== false && !busy;
  const canResume = availabilityStatus === 'PAUSED' && !busy;
  const canPause = ['ONLINE', 'IDLE', 'BUSY'].includes(availabilityStatus) && !busy;
  const canOffline = ['ONLINE', 'IDLE', 'PAUSED', 'BUSY'].includes(availabilityStatus) && !busy;

  return (
    <section data-testid="rider-ride-mode-page" className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
            Kwiqdo Rider
          </p>
          <h1 className="text-lg font-bold">Local rides mode</h1>
          <p className="text-[11px] text-[#6c655c]">
            Passenger rides shift: offers, pickup/drop OTP, waiting timer, payment and dues.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/rider/earnings"
            data-testid="rider-ride-earnings-link"
            className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#1f6b3a] px-3 py-1.5 text-xs font-bold text-[#1f6b3a]"
          >
            <Wallet size={13} aria-hidden /> Earnings &amp; dues
          </Link>
          <button
            type="button"
            data-testid="rider-ride-refresh"
            disabled={!token || busy || loading}
            onClick={() => {
              if (!token) return;
              void load(token);
              void loadFinance(token);
              void loadMe(token);
            }}
            className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#e5e2dc] bg-white px-3 py-1.5 text-xs font-semibold text-[#555] disabled:opacity-45"
          >
            <RefreshCw size={13} aria-hidden /> Refresh
          </button>
        </div>
      </header>

      {!token ? (
        <p
          data-testid="rider-ride-token-missing"
          className="rounded-2xl border border-[#f0d9a6] bg-[#fbf3e1] p-4 text-sm text-[#7a5714]"
        >
          Rider sign-in required. Open this page from the rider app after rider OTP login.
        </p>
      ) : null}

      {token ? (
        <section
          data-testid="rider-ride-availability"
          data-status={availabilityStatus}
          className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
                Shift &amp; offers
              </h2>
              <p
                data-testid="rider-ride-availability-status"
                role="status"
                aria-live="polite"
                className={`mt-1 inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${
                  availabilityStatus === 'PAUSED'
                    ? 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]'
                    : ['ONLINE', 'IDLE', 'BUSY'].includes(availabilityStatus)
                      ? 'border-[#b9dfc6] bg-[#eef8f1] text-[#1f6b3a]'
                      : 'border-[#e5e2dc] bg-[#faf9f6] text-[#555]'
                }`}
              >
                {availabilityLabel(availabilityStatus)}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {availabilityStatus === 'OFFLINE' || availabilityStatus === 'PAUSED' ? (
                <button
                  type="button"
                  data-testid="rider-ride-go-online"
                  disabled={availabilityStatus === 'OFFLINE' ? !canStartShift : !canResume}
                  title={
                    availabilityStatus === 'OFFLINE' && me?.canGoOnline === false
                      ? 'Resolve the go-online checklist first'
                      : undefined
                  }
                  onClick={() => void availabilityAction('online')}
                  className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Play size={13} aria-hidden />
                  {availabilityStatus === 'PAUSED' ? 'Resume offers' : 'Go online'}
                </button>
              ) : null}
              {['ONLINE', 'IDLE', 'BUSY'].includes(availabilityStatus) ? (
                <button
                  type="button"
                  data-testid="rider-ride-pause"
                  disabled={!canPause}
                  onClick={() => void availabilityAction('pause')}
                  className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#e5e2dc] px-3 py-2 text-xs font-bold text-[#4a453d] disabled:opacity-45"
                >
                  <Pause size={13} aria-hidden /> Take a break
                </button>
              ) : null}
              {availabilityStatus !== 'OFFLINE' ? (
                <button
                  type="button"
                  data-testid="rider-ride-go-offline"
                  disabled={!canOffline}
                  onClick={() => void availabilityAction('offline')}
                  className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#e5e2dc] px-3 py-2 text-xs font-bold text-[#4a453d] disabled:opacity-45"
                >
                  <Power size={13} aria-hidden /> Go offline
                </button>
              ) : null}
            </div>
          </div>
          <p
            data-testid="rider-ride-break-note"
            className="mt-3 rounded-xl border border-[#e5e2dc] bg-[#faf9f6] px-3 py-2 text-[11px] leading-relaxed text-[#6c655c]"
          >
            Break / pause stops new ride offers without ending your shift. v1 has no streak-loss
            penalty for taking a break; resume offers to start receiving ride offers again.
          </p>
          {availabilityStatus === 'OFFLINE' && me?.canGoOnline === false && blockers.length > 0 ? (
            <ul
              data-testid="rider-ride-blockers"
              className="mt-2 list-disc space-y-0.5 rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] px-6 py-2 text-[11px] text-[#7a5714]"
            >
              {blockers.slice(0, 6).map((code) => (
                <li key={code}>{riderBlockerLabel(code)}</li>
              ))}
            </ul>
          ) : null}
          {availability?.pausedAt ? (
            <p className="mt-2 text-[10px] text-[#837b6f]">Paused since {new Date(availability.pausedAt).toLocaleTimeString('en-IN')}</p>
          ) : null}
        </section>
      ) : null}

      {token && loading ? (
        <p role="status" className="text-xs font-semibold text-[#837b6f]">
          Loading ride offers and active ride...
        </p>
      ) : null}
      {!online ? (
        <p
          role="status"
          data-testid="rider-ride-offline-banner"
          className="rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] px-3 py-2 text-xs font-semibold text-[#7a5714]"
        >
          You are offline. Offers and verified status stay from the last server snapshot; OTP/status actions are saved
          on this device and replay automatically when you reconnect.
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          data-testid="rider-ride-error"
          className="flex items-start gap-1.5 rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs text-[#8a2f25]"
        >
          <AlertCircle size={14} aria-hidden className="mt-0.5 shrink-0" /> <span>{error}</span>
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          data-testid="rider-ride-notice"
          className="flex items-start gap-1.5 rounded-xl border border-[#b9dfc6] bg-[#eef8f1] px-3 py-2 text-xs font-semibold text-[#1f6b3a]"
        >
          <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0" /> <span>{notice}</span>
        </p>
      ) : null}
      {realtimeError ? (
        <p
          role="status"
          data-testid="rider-ride-realtime-error"
          className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] px-3 py-2 text-[11px] text-[#6c655c]"
        >
          Live ride updates: {realtimeError} Verified status auto-refresh remains active.
        </p>
      ) : null}
      <RidesOfflineQueueBanner scope={offlineScope} />

      {token && !loading && !activeRide && !visibleOffer ? (
        <p data-testid="rider-ride-empty" className="text-sm text-[#837b6f]">
          No active ride right now. Go online and keep this screen open for full-screen ride offers.
        </p>
      ) : null}

      {visibleOffer ? (
        <div
          ref={offerDialogRef}
          tabIndex={-1}
          data-testid="rider-ride-offer-screen"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rider-offer-title"
          aria-describedby="rider-offer-hint"
          className="fixed inset-0 z-50 overflow-y-auto bg-[#111a14]/80 p-3 backdrop-blur-sm"
        >
          <article
            data-testid={`rider-ride-offer-${visibleOffer.offerId}`}
            data-expired={offerExpired ? 'true' : 'false'}
            className="mx-auto my-6 max-w-md space-y-3 rounded-3xl border border-[#e5e2dc] bg-white p-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#837b6f]">
                  New ride offer - {visibleOffer.vehicleClass}
                </p>
                <h2 id="rider-offer-title" className="mt-0.5 text-lg font-extrabold">
                  {visibleOffer.pickupAreaLabel || 'Pickup area'} &rarr;{' '}
                  {visibleOffer.dropAreaLabel || 'Drop area'}
                </h2>
                <p id="rider-offer-hint" className="mt-1 text-[11px] leading-relaxed text-[#6c655c]">
                  Review the server estimate and accept or decline before the countdown ends. Nothing is
                  earned until the ride completes.
                </p>
              </div>
              <span
                data-testid="rider-offer-countdown"
                data-remaining-sec={offerRemaining}
                role="timer"
                aria-label={
                  offerExpired
                    ? 'Ride offer expired'
                    : `Ride offer expires in ${offerRemaining} seconds`
                }
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold ${
                  offerExpired
                    ? 'border-[#e6c9c4] bg-[#fbeeeb] text-[#8a2f25]'
                    : 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]'
                }`}
              >
                <Clock size={13} aria-hidden />
                {offerExpired
                  ? 'Expired'
                  : `${formatRideCountdown(offerRemaining)} left`}
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-2.5">
                <dt className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                  Upfront pickup distance
                </dt>
                <dd data-testid="rider-offer-pickup-km" className="mt-0.5 flex items-center gap-1 font-bold">
                  <MapPin size={12} aria-hidden />
                  {Number.isFinite(Number(visibleOffer.pickupDistanceKm))
                    ? `${Number(visibleOffer.pickupDistanceKm)} km (approx)`
                    : 'Unavailable'}
                </dd>
              </div>
              <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-2.5">
                <dt className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                  Road distance
                </dt>
                <dd data-testid="rider-offer-road-km" className="mt-0.5 font-bold">
                  {Number.isFinite(Number(visibleOffer.roadKm))
                    ? `${Number(visibleOffer.roadKm)} km`
                    : 'Unavailable'}
                  {Number.isFinite(Number(visibleOffer.estimatedDurationMin))
                    ? ` - ${Number(visibleOffer.estimatedDurationMin)} min (est.)`
                    : ''}
                </dd>
              </div>
              <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-2.5">
                <dt className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                  Drop area
                </dt>
                <dd data-testid="rider-offer-drop-area" className="mt-0.5 font-bold">
                  {visibleOffer.dropAreaLabel || 'Drop area unavailable'}
                </dd>
              </div>
              <div className="rounded-xl border border-[#e5e2dc] bg-[#faf9f6] p-2.5">
                <dt className="text-[10px] font-bold uppercase tracking-wide text-[#837b6f]">
                  Payment mode
                </dt>
                <dd data-testid="rider-offer-payment-mode" className="mt-0.5 font-bold">
                  {ridePaymentModeLabel(visibleOffer.paymentMode)}
                </dd>
              </div>
            </dl>

            <div className="rounded-2xl border border-[#b9dfc6] bg-[#eef8f1] p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-[#1f6b3a]">
                Upfront net earnings preview
              </p>
              <p
                data-testid="rider-offer-net-earnings"
                className="mt-1 text-2xl font-extrabold text-[#1f6b3a]"
              >
                {formatPaise(visibleOffer.netEarningsPaise)}
              </p>
              <p className="mt-1 text-[11px] text-[#2f5d3e]">
                {Number.isFinite(Number(visibleOffer.fareSubtotalPaise))
                  ? `Fare subtotal ${formatPaise(visibleOffer.fareSubtotalPaise)}`
                  : 'Fare subtotal unavailable'}
                {Number.isFinite(Number(visibleOffer.pickupCompensationPaise)) &&
                Number(visibleOffer.pickupCompensationPaise) > 0
                  ? ` + pickup compensation ${formatPaise(visibleOffer.pickupCompensationPaise)}`
                  : ''}
                {visibleOffer.slabPreview?.ratePercent !== undefined
                  ? ` - slab ${String(visibleOffer.slabPreview.slab ?? '')} @ ${String(visibleOffer.slabPreview.ratePercent)}%`
                  : ''}
              </p>
              <p className="mt-1 text-[10px] text-[#2f5d3e]">
                Preview from the server for this offer. Final locked fare and slab apply at
                completion; no fare or ETA is invented by the app.
                {visibleOffer.approximate ? ' Distance/ETA may be approximate.' : ''}
              </p>
            </div>

            {offerExpired ? (
              <div
                data-testid="rider-ride-offer-expired"
                role="status"
                className="rounded-xl border border-[#e6c9c4] bg-[#fbeeeb] px-3 py-2 text-xs font-semibold text-[#8a2f25]"
              >
                This offer expired and can no longer be accepted.
                <button
                  type="button"
                  data-testid="rider-ride-offer-dismiss"
                  onClick={() => {
                    setDismissedOfferIds((prev) => ({ ...prev, [visibleOffer.offerId]: true }));
                    if (token) void load(token, true);
                  }}
                  className="ml-2 min-h-11 rounded-lg border border-[#e6c9c4] bg-white px-2 py-1 text-[11px] font-bold text-[#8a2f25]"
                >
                  Dismiss &amp; refresh
                </button>
              </div>
            ) : (
              <>
                <label className="block text-xs font-semibold text-[#555]">
                  Decline reason
                  <select
                    data-testid="rider-ride-offer-decline-reason"
                    value={declineReason}
                    onChange={(event) => setDeclineReason(event.target.value)}
                    className="mt-1 block min-h-11 w-full rounded-xl border border-[#d9d3c7] bg-white px-3 py-2 text-sm"
                  >
                    <option value="too_far">Too far</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <div className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    data-testid="rider-ride-offer-accept"
                    disabled={busy}
                    onClick={() => onAccept(visibleOffer)}
                    className="min-h-11 rounded-xl bg-[#1f6b3a] px-3 py-2.5 text-sm font-bold text-white disabled:opacity-45"
                  >
                    Accept ride
                  </button>
                  <button
                    type="button"
                    data-testid="rider-ride-offer-decline"
                    disabled={busy}
                    onClick={() => onDecline(visibleOffer)}
                    className="min-h-11 rounded-xl border border-[#e5e2dc] px-3 py-2.5 text-sm font-bold text-[#555] disabled:opacity-45"
                  >
                    Decline
                  </button>
                </div>
              </>
            )}
            {offers.length > 1 ? (
              <p className="text-center text-[10px] text-[#837b6f]">
                Showing 1 of {offers.length} offers (most recent first).
              </p>
            ) : null}
          </article>
        </div>
      ) : null}

      {token && activeRide ? (
        <div data-testid="rider-ride-active" className="space-y-3">
          <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 className="text-[11px] font-bold uppercase tracking-wide text-[#837b6f]">
                  Active ride
                </h2>
                <div className="font-bold">
                  {activeRide.rideId} - {activeRide.vehicleClass}
                </div>
              </div>
              <span
                data-testid="rider-ride-status"
                data-status={activeRide.status}
                data-paid={paidSnapshot ? 'true' : 'false'}
                role="status"
                aria-live="polite"
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                  paidSnapshot
                    ? 'border-[#b9dfc6] bg-[#eef8f1] text-[#1f6b3a]'
                    : 'border-[#c8d7ef] bg-[#eef4fc] text-[#274c8f]'
                }`}
              >
                {displayStatus}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] font-semibold text-[#6c655c]">
              <span
                data-testid="rider-ride-realtime"
                data-transport={transport}
                data-last-seq={lastRealtimeSeq}
                className={`inline-flex rounded-full border px-2 py-0.5 ${
                  transport === 'live'
                    ? 'border-[#b9dfc6] bg-[#eef8f1] text-[#1f6b3a]'
                    : transport === 'reconnecting' || transport === 'connecting'
                      ? 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]'
                      : 'border-[#e5e2dc] bg-[#faf9f6] text-[#6c655c]'
                }`}
              >
                {transport === 'live'
                  ? `Live stream${lastRealtimeSeq > 0 ? ` · seq ${lastRealtimeSeq}` : ''}`
                  : transport === 'reconnecting'
                    ? 'Live stream reconnecting; resuming from last confirmed event'
                    : transport === 'connecting'
                      ? 'Connecting live stream'
                      : 'Verified auto-refresh fallback'}
              </span>
            </div>

            <div className="mt-2 grid gap-1 text-xs text-[#555]">
              <p className="flex items-start gap-1.5">
                <MapPin size={13} aria-hidden className="mt-0.5 shrink-0 text-[#1f6b3a]" />
                <span>
                  <span className="font-bold">Pickup:</span>{' '}
                  {activeRide.pickup?.addressLabel || activeRide.pickup?.pincode || 'Unavailable'}
                </span>
              </p>
              <p className="flex items-start gap-1.5">
                <MapPin size={13} aria-hidden className="mt-0.5 shrink-0 text-[#1f6b3a]" />
                <span>
                  <span className="font-bold">Drop:</span>{' '}
                  {activeRide.drop?.addressLabel || activeRide.drop?.pincode || 'Unavailable'}
                </span>
              </p>
              <p>
                {Number.isFinite(Number(activeRide.distanceKm))
                  ? `${Number(activeRide.distanceKm)} km`
                  : 'Distance unavailable'}
                {' - '}Locked fare {activeLockedFare !== undefined ? formatPaise(activeLockedFare) : 'unavailable'}
                {activeRide.paymentMode ? ` - ${ridePaymentModeLabel(activeRide.paymentMode)}` : ''}
                {activeRide.approximate ? ' - approximate distance/ETA' : ''}
              </p>
            </div>

            {activeRide.lineItems && activeRide.lineItems.length > 0 ? (
              <ul data-testid="rider-ride-line-items" className="mt-2 space-y-1 rounded-xl border border-[#efede8] bg-[#faf9f6] p-2.5 text-[11px]">
                {activeRide.lineItems.map((item, index) => (
                  <li
                    key={`${item.code ?? 'item'}-${index}`}
                    data-testid={`rider-ride-line-item-${item.code ?? index}`}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="text-[#555]">
                      {item.label || item.code}
                      {item.verified === true
                        ? ' (verified)'
                        : item.verified === false
                          ? ' (unverified)'
                          : ''}
                    </span>
                    <span className="font-bold">{formatPaise(item.amountPaise)}</span>
                  </li>
                ))}
              </ul>
            ) : null}

            {preview ? (
              <div
                data-testid="rider-dev-map-preview"
                className="mt-3 rounded-xl border border-dashed border-[#cfc9be] bg-[#faf8f4] p-3 text-xs text-[#5c554a]"
              >
                <div className="font-semibold">{preview.label}</div>
                <div className="mt-1">
                  Pickup:{' '}
                  {preview.pickup
                    ? `${preview.pickup.lat.toFixed(5)}, ${preview.pickup.lng.toFixed(5)}`
                    : 'unavailable'}{' '}
                  - Drop:{' '}
                  {preview.drop
                    ? `${preview.drop.lat.toFixed(5)}, ${preview.drop.lng.toFixed(5)}`
                    : 'unavailable'}
                </div>
              </div>
            ) : null}

            {navStage && navHandoff ? (
              <div
                data-testid="rider-navigation-handoff"
                className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#c8d7ef] bg-[#eef4fc] p-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 font-bold text-[#274c8a]">
                    <Navigation size={13} aria-hidden /> Navigation handoff to {navStage}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#3c5d86]">
                    {navHandoff.destinationLabel} - {navHandoff.note}
                  </p>
                </div>
                {navHandoff.url ? (
                  <a
                    data-testid="rider-ride-navigate"
                    href={navHandoff.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-11 items-center rounded-xl bg-[#274c8a] px-3 py-2 text-xs font-bold text-white"
                  >
                    Open navigation
                  </a>
                ) : (
                  <span
                    data-testid="rider-ride-navigate-unavailable"
                    className="rounded-xl border border-[#e5e2dc] bg-white px-3 py-2 text-[11px] font-semibold text-[#8a2f25]"
                  >
                    Navigation unavailable
                  </span>
                )}
              </div>
            ) : null}

            {waiting ? (
              <div
                data-testid="rider-waiting-timer"
                data-running={waiting.running ? 'true' : 'false'}
                data-arrival-verified={waiting.arrivalVerified ? 'true' : 'false'}
                className={`mt-3 rounded-xl border p-3 text-xs ${
                  waiting.running
                    ? 'border-[#f0d9a6] bg-[#fbf3e1] text-[#7a5714]'
                    : 'border-[#e5e2dc] bg-[#faf9f6] text-[#555]'
                }`}
              >
                <p className="flex items-center gap-1.5 font-bold">
                  <Timer size={14} aria-hidden /> Waiting timer{' '}
                  <span data-testid="rider-waiting-clock" className="font-mono text-sm">
                    {waiting.elapsedLabel}
                  </span>
                </p>
                <p className="mt-1 text-[11px]">{waiting.sourceLabel}</p>
                {waiting.graceLabel ? (
                  <p data-testid="rider-waiting-grace" className="mt-1 text-[11px] font-semibold">
                    {waiting.graceLabel}
                  </p>
                ) : null}
                <p className="mt-1 text-[11px]">
                  Free grace {waiting.freeMinutes} min - {formatPaise(waiting.perMinutePaise)}/min after
                  grace - server snapshot: {waiting.billableMinutes} billable min (
                  {formatPaise(waiting.billablePaise)}). Final waiting charge locks at pickup OTP.
                </p>
              </div>
            ) : null}
          </section>

          {canArrivePickup(activeRide) ? (
            <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
              <h2 className="text-sm font-bold">Head to pickup</h2>
              <p className="mt-1 text-xs text-[#6c655c]">
                Use the navigation handoff above. Tap arrive when you reach the pickup point; the
                server verifies your live GPS within the pickup geofence (up to 100 m) before starting
                the waiting timer.
              </p>
              <button
                type="button"
                data-testid="rider-ride-arrive-pickup"
                disabled={busy}
                onClick={() => void onArrive('pickup')}
                className="mt-3 min-h-11 rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white disabled:opacity-45"
              >
                Arrive at pickup (geofence check)
              </button>
            </section>
          ) : null}

          {canVerifyPickup(activeRide) ? (
            <section className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm">
              <h2 className="text-sm font-bold">Pickup OTP &amp; start ride</h2>
              <p className="mt-1 text-xs text-[#6c655c]">
                Verify the customer and vehicle, then enter the pickup OTP from the customer. Pickup
                verification stops the waiting meter and starts the ride.
              </p>
              <div className="mt-3 space-y-3">
                <label className="block text-xs font-semibold text-[#555]">
                  Enter 4-digit Pickup OTP from customer
                  <input
                    data-testid="rider-ride-otp"
                    value={otp}
                    onChange={(event) => setOtp(event.target.value)}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]*"
                    maxLength={6}
                    placeholder="••••"
                    className="mt-1 block min-h-11 w-36 rounded-xl border border-[#d9d3c7] px-3 py-2 text-base font-bold tracking-[0.35em]"
                  />
                </label>
                <SlideAction
                  label="Slide to verify OTP & start ride"
                  tone="emerald"
                  testId="rider-ride-verify-pickup"
                  disabled={busy || !validateRideOtp(otp)}
                  onConfirm={() => onVerify('pickup')}
                />
              </div>
            </section>
          ) : null}

          {canEndRide(activeRide) ? (
            <section
              data-testid="rider-ride-end-ride"
              className="rounded-2xl border border-[#e5e2dc] bg-white p-4 shadow-sm"
            >
              <h2 className="text-sm font-bold">End ride</h2>
              <p className="mt-1 text-xs text-[#6c655c]">
                Follow navigation to drop. Tap arrive at drop for the server geofence check, then
                enter the drop OTP to end the trip and open payment mode selection.
              </p>
              {canArriveDrop(activeRide) ? (
                <button
                  type="button"
                  data-testid="rider-ride-arrive-drop"
                  disabled={busy}
                  onClick={() => void onArrive('drop')}
                  className="mt-3 min-h-11 rounded-xl bg-[#1f6b3a] px-3 py-2 text-xs font-bold text-white disabled:opacity-45"
                >
                  Arrive at drop (geofence check)
                </button>
              ) : null}
              {canVerifyDrop(activeRide) ? (
                <div className="mt-3 space-y-3">
                  <label className="block text-xs font-semibold text-[#555]">
                    Enter 4-digit Drop OTP from customer
                    <input
                      data-testid="rider-ride-otp"
                      value={otp}
                      onChange={(event) => setOtp(event.target.value)}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      pattern="[0-9]*"
                      maxLength={6}
                      placeholder="••••"
                      className="mt-1 block min-h-11 w-36 rounded-xl border border-[#d9d3c7] px-3 py-2 text-base font-bold tracking-[0.35em]"
                    />
                  </label>
                  <SlideAction
                    label="Slide to drop & end ride"
                    tone="amber"
                    testId="rider-ride-verify-drop"
                    disabled={busy || !validateRideOtp(otp)}
                    onConfirm={() => onVerify('drop')}
                  />
                </div>
              ) : null}
            </section>
          ) : null}

          {activeRide.status === 'payment_pending' || paidSnapshot ? (
            <>
              {financeError && !summary ? (
                <p
                  data-testid="rider-finance-error"
                  className="rounded-xl border border-[#f0d9a6] bg-[#fbf3e1] px-3 py-2 text-[11px] text-[#7a5714]"
                >
                  Finance summary could not be loaded ({financeError}); warnings are limited and the
                  server still enforces payment policy and dues caps.
                </p>
              ) : null}
              <RiderRidePaymentPanel
                token={token}
                ride={activeRide}
                summary={summary}
                onPaymentComplete={onPaymentComplete}
                onChooseAnotherRide={onChooseAnotherRide}
                onSummaryRefresh={() => loadFinance(token)}
              />
            </>
          ) : null}

          {canCancelRide(activeRide) ? (
            <section className="rounded-2xl border border-[#e6c9c4] bg-white p-4 shadow-sm">
              <h2 className="text-xs font-bold text-[#8a2f25]">Cancel ride</h2>
              <p className="mt-1 text-[11px] text-[#6c655c]">
                Cancelling after acceptance may apply the zone cancellation policy/penalty returned by
                the server.
              </p>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="text-xs font-semibold text-[#555]">
                  Cancel reason
                  <input
                    data-testid="rider-ride-cancel-reason"
                    value={cancelReason}
                    onChange={(event) => setCancelReason(event.target.value)}
                    maxLength={64}
                    className="mt-1 block min-h-11 w-full max-w-52 rounded-xl border border-[#d9d3c7] px-3 py-2 text-sm"
                  />
                </label>
                <button
                  type="button"
                  data-testid="rider-ride-cancel"
                  disabled={busy}
                  onClick={() => void onCancel()}
                  className="min-h-11 rounded-xl border border-[#e6c9c4] px-3 py-2 text-xs font-bold text-[#8a2f25] disabled:opacity-45"
                >
                  Cancel ride
                </button>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {token ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e5e2dc] bg-[#faf9f6] px-3 py-2 text-[11px] text-[#6c655c]">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck size={13} aria-hidden className="text-[#1f6b3a]" />
            GPS is read from your device only when needed; the server verifies geofence arrival and
            owns all ride, fare and paid state.
          </span>
          <Link to="/rider/earnings" className="inline-flex min-h-11 items-center font-bold text-[#1f6b3a] underline">
            Earnings, slabs &amp; dues
          </Link>
        </div>
      ) : null}
    </section>
  );
}
