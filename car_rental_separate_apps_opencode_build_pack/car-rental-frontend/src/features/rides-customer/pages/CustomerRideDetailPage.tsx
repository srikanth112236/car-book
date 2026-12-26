import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Info,
  Loader2,
  Radio,
  RefreshCw,
  Share2,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { ridesCustomerApi } from '../api/rides-customer.api';
import { RideCancelPanel } from '../components/RideCancelPanel';
import { RidePaymentPanel } from '../components/RidePaymentPanel';
import { RideRatingPanel } from '../components/RideRatingPanel';
import { RideReceiptPanel } from '../components/RideReceiptPanel';
import { RideRouteMap } from '../components/RideRouteMap';
import { RideProgressStepper, RideSearchingWaves } from '../components/RideStatusVisuals';
import { RidesOfflineQueueBanner } from '@/shared/components/feedback/RidesOfflineQueueBanner';
import { RidesRealtimeClient, type RidesRealtimeTransport } from '@/shared/lib/rides-realtime';
import { resolveCustomerOfflineScope } from '@/shared/lib/rides-offline-actions';
import { RIDES_OFFLINE_SYNCED_EVENT } from '@/shared/lib/rides-offline-queue';
import {
  buildFareLines,
  buildRideSharePath,
  buildTimelineForRide,
  canCustomerCancelRide,
  clearStoredPickupOtp,
  effectiveDiscountPaise,
  formatPaise,
  formatRideClockTime,
  formatRideDateTime,
  formatRideEtaLabel,
  formatRideExpiry,
  formatVehicleClass,
  isRideActiveStatus,
  newRideIdempotencyKey,
  pickupOtpVisible,
  readStoredPickupOtp,
  rideErrorMessage,
  rideStatusDescription,
  rideStatusLabel,
  shouldClearStoredPickupOtp,
  shouldShowPaymentSection,
  shortenAddressLabel,
  storePickupOtp,
} from '../lib/rides-customer-view';
import type {
  RideCancellationResult,
  RidePaymentStatus,
  RideReceipt,
  RideShareLink,
  RideView,
} from '../types';

function DriverCard({ ride }: { ride: RideView }) {
  const driver = ride.driver;
  if (!driver) {
    const searching = String(ride.status) === 'searching_driver';
    return (
      <section
        data-testid="ride-driver-unavailable"
        className="rounded-2xl border border-dashed border-line bg-brand-50/30 p-4 text-xs leading-relaxed text-ink-soft"
      >
        <div className="flex items-center gap-1.5 font-bold text-ink">
          <UserRound size={15} aria-hidden className="text-brand-600" /> Driver details
        </div>
        <p className="mt-1.5">
          {searching
            ? 'No driver assigned yet. Name, vehicle number and rating appear only after a driver accepts.'
            : 'The server has not provided driver details for this ride yet. We do not invent a placeholder driver.'}
        </p>
      </section>
    );
  }
  const initials = String(driver.displayName || 'D')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'D';
  const rating = Number(driver.rating);
  return (
    <section
      data-testid="ride-driver-card"
      className="rounded-2xl border border-brand-500/25 bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          {driver.photoUrl ? (
            <img
              src={driver.photoUrl}
              alt=""
              className="h-12 w-12 shrink-0 rounded-full border border-line object-cover"
            />
          ) : (
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-600 text-sm font-extrabold text-white">
              {initials}
            </span>
          )}
          <div className="min-w-0">
            <div className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-mute">Your driver</div>
            <h2 className="truncate text-base font-bold text-ink">{driver.displayName}</h2>
            <p className="mt-0.5 text-[11px] text-ink-soft">
              {formatVehicleClass(driver.vehicleClass || ride.vehicleClass)}
              {driver.vehicleModel ? ` · ${driver.vehicleModel}` : ''}
            </p>
          </div>
        </div>
        <div className="text-right">
          <div className="inline-flex items-center rounded-lg border border-line bg-white/70 px-2.5 py-1.5 font-mono text-sm font-extrabold tracking-wider text-ink">
            {driver.vehicleNumber}
          </div>
          {Number.isFinite(rating) && rating > 0 ? (
            <p className="mt-1 text-[11px] font-bold text-amber-700">★ {rating.toFixed(1)} rating</p>
          ) : (
            <p className="mt-1 text-[10px] text-ink-mute">Rating not provided</p>
          )}
        </div>
      </div>
      <p className="mt-2.5 text-[10px] leading-relaxed text-ink-mute">
        Driver details come from the server assignment snapshot; verify the vehicle number before sharing your OTP.
      </p>
    </section>
  );
}

/**
 * Customer ride detail / live tracking page (Phase 7.1): status + waves,
 * verified driver snapshot only, live route preview, pickup OTP, cancel with
 * reason, payment choice/pay, rating and receipt, plus the no-app share link.
 */
export function CustomerRideDetailPage() {
  const { rideId = '' } = useParams<{ rideId: string }>();
  const location = useLocation();
  const justBooked = Boolean((location.state as any)?.justBooked);

  const [ride, setRide] = useState<RideView | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);
  const [pickupOtp, setPickupOtp] = useState('');
  const [notice, setNotice] = useState<string | null>(
    justBooked ? 'Ride requested. Searching for a nearby driver…' : null,
  );

  const [payment, setPayment] = useState<RidePaymentStatus | null>(null);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);

  const [receipt, setReceipt] = useState<RideReceipt | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptRetry, setReceiptRetry] = useState(0);

  const [shareLink, setShareLink] = useState<RideShareLink | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [cancelResult, setCancelResult] = useState<RideCancellationResult | null>(null);
  const [transport, setTransport] = useState<RidesRealtimeTransport>('offline');
  const [realtimeError, setRealtimeError] = useState<string | null>(null);
  const [lastRealtimeSeq, setLastRealtimeSeq] = useState(0);
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );
  const offlineScope = resolveCustomerOfflineScope();

  const rideRef = useRef<RideView | null>(null);
  const inFlightRef = useRef(false);

  const applyRide = useCallback((next: RideView) => {
    rideRef.current = next;
    setRide(next);
    setLastUpdatedAt(new Date());
    if (next.pickupOtp && pickupOtpVisible(next)) {
      storePickupOtp(next.rideId, next.pickupOtp);
      setPickupOtp(next.pickupOtp);
    } else if (shouldClearStoredPickupOtp(next)) {
      clearStoredPickupOtp(next.rideId);
      setPickupOtp('');
    } else {
      const stored = readStoredPickupOtp(next.rideId);
      if (stored) setPickupOtp(stored);
    }
  }, []);

  const loadRide = useCallback(
    async (silent = false) => {
      if (!rideId) {
        setLoading(false);
        setError('No ride id was found in this link.');
        return;
      }
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const next = await ridesCustomerApi.getRide(rideId);
        applyRide(next);
        setError(null);
        setRefreshError(null);
      } catch (err) {
        const message = rideErrorMessage(err);
        if (silent && rideRef.current) setRefreshError(message);
        else setError(message);
      } finally {
        inFlightRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [rideId, applyRide],
  );

  const loadPayment = useCallback(
    async (silent = false) => {
      if (!rideId) return;
      if (!silent) setPaymentLoading(true);
      try {
        const next = await ridesCustomerApi.getPaymentStatus(rideId);
        setPayment(next);
        setPaymentError(null);
      } catch (err) {
        setPaymentError(rideErrorMessage(err));
      } finally {
        if (!silent) setPaymentLoading(false);
      }
    },
    [rideId],
  );

  useEffect(() => {
    void loadRide(false);
  }, [loadRide]);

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

  const status = String(ride?.status ?? '');
  const activeForRealtime = Boolean(rideId && status && isRideActiveStatus(status));
  const ridePaymentStatus = String(ride?.paymentStatus ?? '');
  const paymentRelevant = Boolean(
    ride &&
      (['payment_pending', 'completed', 'closed', 'disputed', 'refunded'].includes(status) ||
        ridePaymentStatus === 'paid'),
  );
  const receiptReady = Boolean(
    ride &&
      (['completed', 'closed', 'disputed', 'refunded'].includes(status) ||
        ridePaymentStatus === 'paid' ||
        payment?.status === 'paid'),
  );
  const receiptTrigger = `${status}|${ridePaymentStatus}|${payment?.status ?? ''}|${receiptRetry}`;

  // Poll the authenticated ride snapshot while active. No data is cached as
  // current: every poll replaces the last verified server snapshot.
  useEffect(() => {
    if (!rideId || !status || !isRideActiveStatus(status)) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadRide(true);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [rideId, status, loadRide]);

  // WebSocket primary + verified snapshot polling fallback while ride is active.
  useEffect(() => {
    setLastRealtimeSeq(0);
    setRealtimeError(null);
    if (!activeForRealtime) {
      setTransport('offline');
      return;
    }
    let cancelled = false;
    let client: RidesRealtimeClient | null = null;
    setTransport('connecting');
    ridesCustomerApi
      .getAccessToken()
      .then((token) => {
        if (cancelled) return;
        if (!token) {
          setTransport('offline');
          return;
        }
        client = new RidesRealtimeClient({
          token,
          rideId,
          onEnvelope: (envelope) => {
            setLastRealtimeSeq(envelope.seq);
            void loadRide(true);
          },
          onStatus: (next) => {
            if (!cancelled) setTransport(next);
          },
          onError: (message) => {
            if (!cancelled) setRealtimeError(message);
          },
          onResumeTruncated: () => {
            void loadRide(true);
          },
        });
        client.start(0);
      })
      .catch(() => {
        if (!cancelled) setTransport('offline');
      });
    return () => {
      cancelled = true;
      try {
        client?.stop();
      } catch {
        /* ignore */
      }
    };
  }, [rideId, activeForRealtime, loadRide]);

  // Foreground ride push and completed offline-queue replay refresh the verified snapshot.
  useEffect(() => {
    if (!rideId) return;
    const refresh = () => {
      void loadRide(true);
      if (paymentRelevant) void loadPayment(true);
    };
    const onPush = () => refresh();
    const onSynced = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (!detail?.scope || String(detail.scope).startsWith('customer:') || Number(detail.synced) > 0) {
        refresh();
      }
    };
    window.addEventListener('wh:ride-push-received', onPush);
    window.addEventListener(RIDES_OFFLINE_SYNCED_EVENT, onSynced);
    return () => {
      window.removeEventListener('wh:ride-push-received', onPush);
      window.removeEventListener(RIDES_OFFLINE_SYNCED_EVENT, onSynced);
    };
  }, [rideId, loadRide, loadPayment, paymentRelevant]);

  // Load/poll server payment state once the ride reaches the payment stage.
  useEffect(() => {
    if (!rideId || !paymentRelevant) return;
    let cancelled = false;
    const run = async (silent: boolean) => {
      if (cancelled) return;
      await loadPayment(silent);
    };
    void run(false);
    if (status !== 'payment_pending') return () => { cancelled = true; };
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void run(true);
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [rideId, paymentRelevant, status, loadPayment]);

  // Deterministic receipt from the server once the ride is paid/completed.
  useEffect(() => {
    if (!rideId || !receiptReady) return;
    let cancelled = false;
    setReceiptLoading(true);
    setReceiptError(null);
    ridesCustomerApi
      .getReceipt(rideId)
      .then((next) => {
        if (cancelled) return;
        setReceipt(next);
      })
      .catch((err) => {
        if (cancelled) return;
        setReceiptError(rideErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setReceiptLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rideId, receiptReady, receiptTrigger]);

  const onCreateShareLink = async () => {
    if (!ride || shareBusy) return;
    setShareBusy(true);
    setShareError(null);
    setShareNotice(null);
    try {
      const link = await ridesCustomerApi.createShareLink(ride.rideId, newRideIdempotencyKey('rides-share'));
      setShareLink(link);
      setShareNotice('Share link ready. It is scoped to this ride and expires on its own.');
    } catch (err) {
      setShareError(rideErrorMessage(err));
    } finally {
      setShareBusy(false);
    }
  };

  const onCopyShareLink = async () => {
    if (!shareLink?.url) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareLink.url);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2200);
      } else {
        setShareNotice('Clipboard is unavailable in this browser. Select and copy the link text manually.');
      }
    } catch {
      setShareNotice('Clipboard permission was denied. Select and copy the link text manually.');
    }
  };

  const onCancelled = async (result: RideCancellationResult) => {
    setCancelResult(result);
    setNotice(null);
    await loadRide(true);
  };

  const onPaymentRefresh = async () => {
    await loadPayment(false);
    await loadRide(true);
  };

  const onRated = async () => {
    setNotice('Rating submitted. Thank you for keeping the platform honest.');
    await loadRide(true);
  };

  const onManualRefresh = async () => {
    await loadRide(true);
    if (paymentRelevant) await loadPayment(true);
    if (receiptReady) setReceiptRetry((value) => value + 1);
  };

  if (loading && !ride) {
    return (
      <div data-testid="customer-ride-detail-loading" className="space-y-4">
        <div className="h-36 animate-pulse rounded-2xl bg-brand-100" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-4">
            <div className="h-28 animate-pulse rounded-2xl bg-brand-50" />
            <div className="h-56 animate-pulse rounded-2xl bg-brand-50" />
          </div>
          <div className="h-64 animate-pulse rounded-2xl bg-brand-50" />
        </div>
        <p role="status" className="text-xs font-semibold text-ink-soft">
          Loading your ride from the server…
        </p>
      </div>
    );
  }

  if (error && !ride) {
    return (
      <div data-testid="customer-ride-detail-page" className="space-y-4">
        <Link
          to="/customer/rides"
          className="inline-flex min-h-11 items-center gap-1.5 text-xs font-bold text-brand-700 hover:underline"
        >
          <ArrowLeft size={14} aria-hidden /> Back to local rides
        </Link>
        <div
          role="alert"
          data-testid="ride-detail-error"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-900"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle size={18} aria-hidden className="mt-0.5 shrink-0 text-rose-600" />
            <div>
              <h1 className="text-base font-bold">Ride unavailable</h1>
              <p className="mt-1 leading-relaxed">{error}</p>
              <p className="mt-2 text-[11px] text-rose-700">
                No ride, driver, fare or status is fabricated when the server cannot confirm it.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button type="button" size="sm" onClick={() => void loadRide(false)} className="min-h-11">
                  Retry
                </Button>
                <Link
                  to="/customer/rides"
                  className="inline-flex min-h-11 items-center rounded-xl border border-rose-200 bg-white px-3 text-xs font-bold text-rose-800"
                >
                  Book another ride
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!ride) return null;

  const active = isRideActiveStatus(ride.status);
  const showOtp = Boolean(pickupOtp && pickupOtpVisible(ride));
  const pendingPickup = pickupOtpVisible(ride);
  const showCancel = canCustomerCancelRide(ride);
  const showPayment = shouldShowPaymentSection(ride, payment);
  const ratingVisible = ['completed', 'closed'].includes(String(ride.status));
  const canShare = Boolean(ride && isRideActiveStatus(ride.status));
  const etaLabel = formatRideEtaLabel({
    etaMin: ride.etaMin,
    approximate: ride.approximate,
    status: ride.status,
  });
  const rideDiscount = effectiveDiscountPaise(ride);
  const baseFareRows = Array.isArray(ride.lineItems) && ride.lineItems.length
    ? ride.lineItems.map((item, index) => ({
        key: `${item.code || 'line'}-${index}`,
        label: item.label || item.code,
        amountPaise: Number(item.amountPaise) || 0,
        hint:
          item.waived
            ? `Waived${item.listPaise ? ` (list ${formatPaise(item.listPaise)})` : ''}`
            : item.verified === false
              ? `Not charged${item.reason ? `: ${item.reason.replace(/_/g, ' ')}` : ''}`
              : item.note,
      }))
    : buildFareLines(ride.fare);
  const fareRows =
    rideDiscount > 0
      ? [
          ...baseFareRows,
          {
            key: 'ride_discount',
            label:
              ride.savingsLines?.[0]?.label ||
              ride.discountRuleLabel ||
              'Ride discount (platform-funded)',
            amountPaise: -rideDiscount,
            hint: 'Platform-funded instant discount applied to fare before tax/fees.',
          },
        ]
      : baseFareRows;
  const timeline = buildTimelineForRide(ride);
  const lockedFareGross = ride.lockedFarePaise ?? ride.fare?.totalChargePaise ?? 0;
  const lockedFare =
    rideDiscount > 0 ? Math.max(0, lockedFareGross - rideDiscount) : lockedFareGross;
  const paymentMode = payment?.mode ?? ride.paymentMode;

  return (
    <div data-testid="customer-ride-detail-page" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/customer/rides"
          className="inline-flex min-h-11 items-center gap-1.5 text-xs font-bold text-brand-700 hover:underline"
        >
          <ArrowLeft size={14} aria-hidden /> Back to local rides
        </Link>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          data-testid="ride-detail-refresh"
          loading={refreshing}
          onClick={() => void onManualRefresh()}
          className="min-h-11"
        >
          <RefreshCw size={14} aria-hidden /> Refresh status
        </Button>
      </div>

      {notice ? (
        <div
          role="status"
          data-testid="ride-detail-notice"
          className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-800"
        >
          <CheckCircle2 size={16} aria-hidden className="mt-0.5 shrink-0" /> {notice}
        </div>
      ) : null}
      {refreshError ? (
        <div
          role="alert"
          data-testid="ride-refresh-error"
          className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-semibold text-amber-900"
        >
          <AlertTriangle size={15} aria-hidden className="mt-0.5 shrink-0" />
          <span>
            Could not refresh: {refreshError} Showing the last verified server update
            {lastUpdatedAt ? ` from ${formatRideClockTime(lastUpdatedAt.toISOString())}` : ''}.
          </span>
        </div>
      ) : null}
      {!online ? (
        <div
          role="status"
          data-testid="ride-offline-banner"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-semibold text-amber-900"
        >
          You are offline. Showing the last verified server update; live updates and saved actions resume when your
          connection returns.
        </div>
      ) : null}
      {active && transport !== 'live' ? (
        <div
          role="status"
          data-testid="ride-realtime-banner"
          data-transport={transport}
          className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900"
        >
          <div className="flex items-center gap-1.5 font-bold">
            <Radio size={13} aria-hidden />
            {transport === 'connecting'
              ? 'Connecting to live ride updates…'
              : transport === 'reconnecting'
                ? 'Live ride connection lost; reconnecting and resuming from the last confirmed event.'
                : 'Live ride stream unavailable; verified status auto-refresh remains active.'}
          </div>
          {realtimeError ? <p className="mt-1 text-[11px] font-semibold">{realtimeError}</p> : null}
        </div>
      ) : null}
      <RidesOfflineQueueBanner scope={offlineScope} />

      <header className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-700 via-brand-600 to-teal-600 p-5 text-white shadow-card sm:p-6">
        <div className="relative z-10 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="ride-status"
                data-status={String(ride.status)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.1em]"
              >
                <Radio size={11} aria-hidden className={active ? 'animate-pulse motion-reduce:animate-none' : ''} />
                {rideStatusLabel(ride.status)}
              </span>
              <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-semibold text-white/85">
                {formatVehicleClass(ride.vehicleClass)}
              </span>
              {active ? (
                <span className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-semibold text-white/85">
                  Auto-refreshing every 4s
                </span>
              ) : null}
              {active ? (
                <span
                  data-testid="ride-realtime-transport"
                  data-transport={transport}
                  data-last-seq={lastRealtimeSeq}
                  className="rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-semibold text-white/85"
                >
                  {transport === 'live'
                    ? `Live stream${lastRealtimeSeq > 0 ? ` · seq ${lastRealtimeSeq}` : ''}`
                    : transport === 'reconnecting'
                      ? 'Reconnecting live stream'
                      : transport === 'connecting'
                        ? 'Connecting live stream'
                        : 'Verified auto-refresh'}
                </span>
              ) : null}
            </div>
            <h1 className="mt-2 break-all text-xl font-extrabold tracking-tight sm:text-2xl">
              Ride {ride.rideId}
            </h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-white/85">
              {rideStatusDescription(ride.status)}
            </p>
          </div>
          <div className="min-w-[190px] rounded-xl border border-white/20 bg-white/10 p-3 text-right">
            <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-white/75">ETA</div>
            <div data-testid="ride-eta-label" className="mt-1 text-sm font-extrabold leading-snug">
              {etaLabel}
            </div>
            <div className="mt-1 text-[10px] text-white/75">
              {lastUpdatedAt
                ? `Updated ${formatRideClockTime(lastUpdatedAt.toISOString())} IST`
                : 'Waiting for server update'}
            </div>
          </div>
        </div>
        <div className="pointer-events-none absolute -right-12 -top-16 h-56 w-56 rounded-full border border-white/15 bg-white/5" aria-hidden />
      </header>

      <RideProgressStepper ride={ride} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-5">
          {String(ride.status) === 'searching_driver' ? (
            <RideSearchingWaves vehicleClass={ride.vehicleClass} />
          ) : null}

          <DriverCard ride={ride} />

          {showOtp ? (
            <section
              data-testid="ride-pickup-otp-card"
              className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-center"
            >
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-amber-900">
                Pickup OTP — show to your driver only at pickup
              </div>
              <div
                data-testid="ride-pickup-otp-value"
                className="mt-2 font-mono text-3xl font-black tracking-[0.35em] text-ink sm:text-4xl"
              >
                {pickupOtp}
              </div>
              <p className="mx-auto mt-2 max-w-md text-[11px] leading-relaxed text-amber-900">
                Share this code only after the driver arrives and you verify the vehicle number. Never share it before
                the driver reaches pickup. It disappears once the ride starts.
              </p>
            </section>
          ) : null}

          {pendingPickup && !showOtp ? (
            <section
              data-testid="ride-pickup-otp-unavailable"
              className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs leading-relaxed text-amber-900"
            >
              <div className="flex items-center gap-1.5 font-bold">
                <AlertTriangle size={14} aria-hidden /> Pickup OTP not available on this screen
              </div>
              <p className="mt-1.5">
                The pickup OTP is returned only once when the ride is booked and is not stored in plain text on the
                server. It could not be restored in this tab/device. Do not share a guessed code — open the booking
                tab where you confirmed the ride, or cancel and rebook if needed.
              </p>
            </section>
          ) : null}

          <RideRouteMap
            pickup={ride.pickup}
            drop={ride.drop}
            etaLabel={etaLabel}
            statusLabel={rideStatusLabel(ride.status)}
            approximate={ride.approximate}
            testId="ride-tracking-map"
            title="Live tracking & route preview"
          />

          {timeline.length > 0 ? (
            <section
              data-testid="ride-timeline"
              className="rounded-2xl border border-line bg-surface p-4 shadow-card"
            >
              <h2 className="flex items-center gap-1.5 text-sm font-bold text-ink">
                <Clock size={15} aria-hidden className="text-brand-600" /> Ride timeline
              </h2>
              <ol className="mt-2.5 space-y-2">
                {timeline.map((entry, index) => (
                  <li key={`${entry.label}-${index}`} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line/60 pb-2 text-xs last:border-b-0 last:pb-0">
                    <span className="font-semibold text-ink-soft">{entry.label}</span>
                    <span className="text-[11px] font-semibold text-ink-mute">
                      {formatRideDateTime(entry.at)}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          {cancelResult ? (
            <section
              role="status"
              data-testid="ride-cancel-result"
              className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs leading-relaxed text-rose-900"
            >
              <div className="flex items-center gap-1.5 font-bold">
                <CheckCircle2 size={15} aria-hidden /> Cancellation recorded by the server
              </div>
              <p className="mt-1.5">
                Cancelled by {cancelResult.cancelledBy}. Customer fee:{' '}
                <strong>{formatPaise(cancelResult.feePaise)}</strong> · refund due:{' '}
                <strong>{formatPaise(cancelResult.refundDuePaise)}</strong>.
              </p>
              <p className="mt-1 text-[11px] text-rose-800">
                These are the exact server policy values. Any refund execution status is shown in the receipt when
                available; no refund is claimed until recorded.
              </p>
            </section>
          ) : null}

          {showCancel ? (
            <RideCancelPanel
              ride={ride}
              onCancelled={onCancelled}
              onQueued={() => {
                setNotice(
                  'Cancellation saved offline. It will replay automatically with the same idempotency key when you reconnect.',
                );
              }}
            />
          ) : null}

          {showPayment ? (
            payment || !paymentLoading ? (
              <div className="space-y-3">
                <RidePaymentPanel ride={ride} payment={payment} onRefresh={onPaymentRefresh} />
                {paymentError ? (
                  <p
                    role="alert"
                    data-testid="ride-payment-status-error"
                    className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-900"
                  >
                    Could not refresh payment status: {paymentError}
                  </p>
                ) : null}
              </div>
            ) : (
              <div
                data-testid="ride-payment-loading"
                role="status"
                className="flex items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-xs font-semibold text-ink-soft"
              >
                <Loader2 size={15} aria-hidden className="animate-spin text-brand-600" /> Loading payment status from the server…
              </div>
            )
          ) : null}

          {ratingVisible ? <RideRatingPanel ride={ride} onRated={onRated} /> : null}
        </div>

        <aside className="min-w-0 space-y-5">
          <section
            data-testid="ride-fare-card"
            className="rounded-2xl border border-line bg-surface p-5 shadow-card"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-ink">Fare summary</h2>
                <p className="mt-0.5 text-[11px] text-ink-soft">
                  {formatVehicleClass(ride.vehicleClass)} · {Number(ride.distanceKm ?? 0).toFixed(1)} km
                </p>
              </div>
              <span className="rounded-full border border-brand-500/25 bg-brand-50 px-2.5 py-1 text-[10px] font-bold text-brand-700">
                Locked fare
              </span>
            </div>

            <div className="mt-3 flex items-baseline justify-between gap-2 border-y border-line/70 py-3">
              <span className="text-xs font-bold uppercase tracking-[0.08em] text-ink-mute">
                {rideDiscount > 0 ? 'Total after discount' : 'Total'}
              </span>
              <span data-testid="ride-fare-total" className="text-2xl font-extrabold tabular-nums text-ink">
                {formatPaise(lockedFare)}
              </span>
            </div>
            {rideDiscount > 0 ? (
              <p className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-bold text-emerald-800">
                Instant ride discount −{formatPaise(rideDiscount)} applied · platform-funded
              </p>
            ) : null}

            {fareRows.length > 0 ? (
              <ul className="mt-1 divide-y divide-line/60" data-testid="ride-fare-lines">
                {fareRows.map((line) => (
                  <li key={line.key} className="flex items-start justify-between gap-3 py-2 text-[11px]">
                    <span className="min-w-0 text-ink-soft">
                      {line.label}
                      {line.hint ? (
                        <span className="mt-0.5 block text-[10px] leading-relaxed text-ink-mute">{line.hint}</span>
                      ) : null}
                    </span>
                    <span
                      className={`shrink-0 font-semibold tabular-nums ${
                        line.key === 'ride_discount' ? 'text-emerald-700' : 'text-ink'
                      }`}
                    >
                      {formatPaise(line.amountPaise)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}

            {ride.waiting && (ride.waiting.running || Number(ride.waiting.billablePaise ?? 0) > 0) ? (
              <div
                data-testid="ride-waiting-summary"
                className="mt-3 rounded-xl border border-line/70 bg-brand-50/40 p-3 text-[11px] leading-relaxed text-ink-soft"
              >
                <span className="font-bold text-ink">Waiting meter:</span>{' '}
                {ride.waiting.running ? 'running at pickup' : ride.waiting.status}
                {ride.waiting.billableMinutes !== undefined
                  ? ` · ${ride.waiting.billableMinutes} billable min`
                  : ''}
                {ride.waiting.billablePaise !== undefined
                  ? ` · ${formatPaise(ride.waiting.billablePaise)} recorded`
                  : ''}
                . Arrival and waiting depend on verified GPS evidence.
              </div>
            ) : null}

            {ride.fareFinalization?.applied || ride.fareFinalization?.locked ? (
              <p className="mt-2.5 rounded-xl border border-line/70 bg-white/70 p-2.5 text-[10px] leading-relaxed text-ink-mute">
                {ride.fareFinalization.locked
                  ? 'Prepaid fare is locked; verified waiting/pickup compensation cannot change it.'
                  : 'Verified waiting and pickup compensation were finalized into the fare line items.'}
              </p>
            ) : null}

            <p className="mt-3 text-[10px] leading-relaxed text-ink-mute">
              Fares come from the immutable server snapshot. Conditional waiting and verified dead-mile pickup
              compensation are only added when GPS/geofence/routing evidence passes; unverified evidence adds zero.
            </p>
          </section>

          {canShare || shareLink ? (
            <section
              data-testid="ride-share-card"
              className="rounded-2xl border border-line bg-surface p-5 shadow-card"
            >
              <h2 className="flex items-center gap-1.5 text-sm font-bold text-ink">
                <Share2 size={15} aria-hidden className="text-brand-600" /> Share live trip link
              </h2>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-soft">
                Let someone follow this ride without installing an app. The link is ride-scoped, expiring and never
                exposes your fare, OTP, phone, chat, SOS or rating.
              </p>
              {!shareLink ? (
                <Button
                  type="button"
                  data-testid="ride-share-link"
                  loading={shareBusy}
                  disabled={shareBusy || !canShare}
                  onClick={() => void onCreateShareLink()}
                  className="mt-3 min-h-11"
                >
                  {shareBusy ? 'Creating link…' : 'Create live trip link'}
                </Button>
              ) : (
                <div className="mt-3 space-y-2" data-testid="ride-share-result">
                  <label className="block">
                    <span className="mb-1 block text-[10px] font-bold uppercase tracking-[0.1em] text-ink-mute">
                      Shareable link
                    </span>
                    <input
                      data-testid="ride-share-url"
                      readOnly
                      value={shareLink.url}
                      onFocus={(event) => event.currentTarget.select()}
                      className="min-h-11 w-full rounded-xl border border-line bg-white/70 px-3 font-mono text-[10px] text-ink-soft outline-none focus:border-brand-500"
                    />
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      data-testid="ride-share-copy"
                      onClick={() => void onCopyShareLink()}
                      className="min-h-11"
                    >
                      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                      {copied ? 'Copied' : 'Copy link'}
                    </Button>
                    <Link
                      to={buildRideSharePath(shareLink.token)}
                      data-testid="ride-share-open"
                      className="inline-flex min-h-11 items-center rounded-xl border border-line px-3 text-xs font-bold text-brand-700 hover:border-brand-500"
                    >
                      Open shared tracking page
                    </Link>
                  </div>
                  <p className="text-[10px] leading-relaxed text-ink-mute">
                    Expires {formatRideExpiry(shareLink.expiresAt)} IST. Anyone with the link can see status, driver
                    snapshot, pickup/drop and ETA until it expires.
                  </p>
                </div>
              )}
              {shareNotice ? (
                <p role="status" data-testid="ride-share-notice" className="mt-2 text-[11px] font-semibold text-brand-700">
                  {shareNotice}
                </p>
              ) : null}
              {shareError ? (
                <p role="alert" data-testid="ride-share-error" className="mt-2 flex items-start gap-1.5 text-[11px] font-semibold text-rose-700">
                  <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0" /> {shareError}
                </p>
              ) : null}
            </section>
          ) : null}

          {receipt ? <RideReceiptPanel receipt={receipt} /> : null}

          {!receipt && receiptLoading ? (
            <section
              role="status"
              data-testid="ride-receipt-loading"
              className="flex items-center gap-2 rounded-2xl border border-line bg-surface p-4 text-xs font-semibold text-ink-soft"
            >
              <Loader2 size={15} aria-hidden className="animate-spin text-brand-600" /> Loading your receipt…
            </section>
          ) : null}

          {!receipt && !receiptLoading && receiptError ? (
            <section
              role="alert"
              data-testid="ride-receipt-error"
              className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900"
            >
              <p className="font-bold">Receipt could not be loaded</p>
              <p className="mt-1 text-[11px] leading-relaxed">{receiptError}</p>
              <button
                type="button"
                data-testid="ride-receipt-retry"
                onClick={() => setReceiptRetry((value) => value + 1)}
                className="mt-2 inline-flex min-h-11 items-center rounded-xl border border-amber-300 bg-white px-3 text-xs font-bold text-amber-900"
              >
                Retry receipt
              </button>
            </section>
          ) : null}

          {!receiptReady && !receipt ? (
            <section className="rounded-2xl border border-dashed border-line bg-brand-50/30 p-4 text-[11px] leading-relaxed text-ink-soft">
              <div className="flex items-center gap-1.5 font-bold text-ink">
                <Info size={14} aria-hidden className="text-brand-600" /> Receipt
              </div>
              Your deterministic receipt appears here once the ride completes or payment is recorded.
            </section>
          ) : null}

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-ink">
              <ShieldCheck size={15} aria-hidden className="text-brand-600" /> Trip facts
            </h2>
            <dl className="mt-2.5 space-y-2 text-[11px]">
              <div className="flex items-start justify-between gap-3">
                <dt className="text-ink-mute">Pickup</dt>
                <dd className="max-w-[65%] text-right font-semibold text-ink-soft">
                  {shortenAddressLabel(ride.pickup?.addressLabel, 'Not provided')}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-ink-mute">Drop</dt>
                <dd className="max-w-[65%] text-right font-semibold text-ink-soft">
                  {shortenAddressLabel(ride.drop?.addressLabel, 'Not provided')}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-ink-mute">Payment mode</dt>
                <dd className="text-right font-semibold text-ink-soft">
                  {paymentMode ? String(paymentMode).replace(/_/g, ' ') : 'Pending driver selection'}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-ink-mute">Payment status</dt>
                <dd className="text-right">
                  <Badge tone={ride.paymentStatus === 'paid' ? 'ok' : ride.paymentStatus === 'failed' ? 'danger' : 'warn'}>
                    {String(payment?.status ?? ride.paymentStatus ?? 'pending').replace(/_/g, ' ')}
                  </Badge>
                </dd>
              </div>
              {ride.createdAt ? (
                <div className="flex items-start justify-between gap-3">
                  <dt className="text-ink-mute">Requested</dt>
                  <dd className="text-right font-semibold text-ink-soft">{formatRideDateTime(ride.createdAt)}</dd>
                </div>
              ) : null}
            </dl>
          </section>
        </aside>
      </div>
    </div>
  );
}
