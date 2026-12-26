import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  Bike,
  Car,
  CarFront,
  CarTaxiFront,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  MapPin,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { usePortalStore } from '@/features/customer-portal/store';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { ridesCustomerApi, readCustomerCompanyId } from '../api/rides-customer.api';
import { RideLocationInput } from '../components/RideLocationInput';
import {
  buildCreateRidePayload,
  buildFareLines,
  buildRidePoint,
  describeCancellationPolicy,
  describeRouteApproximation,
  effectiveDiscountPaise,
  formatPaise,
  formatQuoteEtaLabel,
  formatRideDateTime,
  formatRideExpiry,
  formatVehicleClass,
  isQuoteExpired,
  newRideIdempotencyKey,
  orderedVehicleClasses,
  paymentModeBlurb,
  paymentModeLabel,
  quoteClassErrorMessage,
  quotePayableTotalPaise,
  quotePaymentModeOptions,
  quoteSecondsRemaining,
  rideErrorMessage,
  rideStatusLabel,
  rideStatusTone,
  serviceabilityReasonMessage,
  shortenAddressLabel,
  storePickupOtp,
  validateQuoteNotes,
  vehicleBlurb,
} from '../lib/rides-customer-view';
import type {
  RideLocation,
  RidePaymentMode,
  RideQuoteResponse,
  RideServiceabilityResponse,
  RideVehicleClass,
  RideView,
} from '../types';

type Phase = 'idle' | 'checking' | 'quoting' | 'booking';

function CategoryIcon({ vehicleClass }: { vehicleClass: string }) {
  const cls = 'h-5 w-5';
  if (vehicleClass === 'BIKE') return <Bike className={cls} aria-hidden />;
  if (vehicleClass === 'AUTO') return <CarTaxiFront className={cls} aria-hidden />;
  if (vehicleClass === 'CAB_SUV') return <CarFront className={cls} aria-hidden />;
  return <Car className={cls} aria-hidden />;
}

function preferredPaymentMode(
  quote: RideQuoteResponse | null | undefined,
  current?: RidePaymentMode | '',
): RidePaymentMode | '' {
  const options = quotePaymentModeOptions(quote);
  if (current && options.includes(current)) return current;
  return options.includes('online') ? 'online' : options[0] ?? '';
}

function serviceabilityErrorText(err: unknown): string {
  const any = err as any;
  const reason = any?.reasonCode ?? any?.payload?.reasonCode;
  if (reason && /ZONE|MAX_ROAD_KM|ROUTING_UNAVAILABLE|VEHICLE_CLASS/.test(String(reason))) {
    return serviceabilityReasonMessage(reason);
  }
  return rideErrorMessage(err);
}

function QuoteSkeleton({ vehicleClass }: { vehicleClass: RideVehicleClass }) {
  return (
    <div
      data-testid={`ride-category-loading-${vehicleClass}`}
      role="status"
      className="rounded-2xl border border-line bg-surface p-4"
    >
      <div className="flex items-center gap-2 text-xs font-semibold text-ink-soft">
        <Loader2 size={14} aria-hidden className="animate-spin text-brand-600" />
        Fetching {formatVehicleClass(vehicleClass)} fare…
      </div>
      <div className="mt-3 h-6 w-24 animate-pulse rounded bg-brand-100" />
      <div className="mt-2 h-3 w-3/4 animate-pulse rounded bg-brand-50" />
      <div className="mt-1.5 h-3 w-1/2 animate-pulse rounded bg-brand-50" />
    </div>
  );
}

/**
 * Customer web/PWA local ride booking desk (Phase 7.1).
 *
 * Route -> real pincode/device suggestions -> server serviceability -> one
 * upfront server quote per category -> choose category/payment preference ->
 * confirm (idempotent) -> live ride page.
 */
export function CustomerRideBookPage() {
  const navigate = useNavigate();
  const portalCompanyId = usePortalStore((s) => s.snapshot?.customer?.companyId);
  const companyId = useMemo(
    () => readCustomerCompanyId() ?? (portalCompanyId ? String(portalCompanyId) : undefined),
    [portalCompanyId],
  );

  const [pickup, setPickup] = useState<RideLocation | null>(null);
  const [drop, setDrop] = useState<RideLocation | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [serviceability, setServiceability] = useState<RideServiceabilityResponse | null>(null);
  const [serviceabilityError, setServiceabilityError] = useState<string | null>(null);
  const [quotes, setQuotes] = useState<Partial<Record<RideVehicleClass, RideQuoteResponse>>>({});
  const [quoteErrors, setQuoteErrors] = useState<Partial<Record<RideVehicleClass, string>>>({});
  const [quoteLoading, setQuoteLoading] = useState<RideVehicleClass[]>([]);
  const [selectedClass, setSelectedClass] = useState<RideVehicleClass | null>(null);
  const [paymentMode, setPaymentMode] = useState<RidePaymentMode | ''>('');
  const [pickupNote, setPickupNote] = useState('');
  const [dropNote, setDropNote] = useState('');
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledLocal, setScheduledLocal] = useState('');
  const scheduledIso =
    scheduleEnabled && scheduledLocal ? new Date(scheduledLocal).toISOString() : undefined;
  const [fieldErrors, setFieldErrors] = useState<{
    pickup?: string;
    drop?: string;
    pickupNote?: string;
    dropNote?: string;
  }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [online, setOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false,
  );

  const [recent, setRecent] = useState<RideView[]>([]);
  const [recentLoading, setRecentLoading] = useState(true);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [recentUnauthorized, setRecentUnauthorized] = useState(false);

  const requestSeqRef = useRef(0);
  const createKeyRef = useRef<string | null>(null);
  const busy = phase !== 'idle';

  const selectedQuote = selectedClass ? quotes[selectedClass] ?? null : null;
  const quoteExpired = Boolean(selectedQuote && isQuoteExpired(selectedQuote, nowMs));
  const paymentOptions = useMemo(() => quotePaymentModeOptions(selectedQuote), [selectedQuote]);
  const categoryClasses = useMemo(
    () => (serviceability?.serviceable ? orderedVehicleClasses(serviceability.enabledVehicleClasses) : []),
    [serviceability],
  );
  const routeApprox = describeRouteApproximation(serviceability);

  useEffect(() => {
    if (!selectedQuote) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [selectedQuote]);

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

  const loadRecent = useCallback(async () => {
    setRecentLoading(true);
    setRecentError(null);
    setRecentUnauthorized(false);
    try {
      const rows = await ridesCustomerApi.listMyRides(12);
      setRecent(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setRecent([]);
      const status = Number((err as any)?.status ?? 0);
      if (status === 401 || status === 403) {
        setRecentUnauthorized(true);
        setRecentError('Sign in again to view your recent local rides.');
      } else {
        setRecentError(rideErrorMessage(err));
      }
    } finally {
      setRecentLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  const resetResults = useCallback(() => {
    requestSeqRef.current += 1;
    createKeyRef.current = null;
    setServiceability(null);
    setServiceabilityError(null);
    setQuotes({});
    setQuoteErrors({});
    setQuoteLoading([]);
    setSelectedClass(null);
    setPaymentMode('');
    setFormError(null);
    setNotice(null);
    setPhase('idle');
  }, []);

  const onPickupChange = (next: RideLocation | null) => {
    setPickup(next);
    setFieldErrors((prev) => ({ ...prev, pickup: undefined }));
    resetResults();
  };

  const onDropChange = (next: RideLocation | null) => {
    setDrop(next);
    setFieldErrors((prev) => ({ ...prev, drop: undefined }));
    resetResults();
  };

  const onSwap = () => {
    const previousPickup = pickup;
    setPickup(drop);
    setDrop(previousPickup);
    setFieldErrors({});
    resetResults();
  };

  const onSearch = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy) return;
    const errors: typeof fieldErrors = {};
    if (!pickup) errors.pickup = 'Choose a pickup from the pincode suggestions or use your device location.';
    if (!drop) errors.drop = 'Choose a drop from the pincode suggestions or use your device location.';
    setFieldErrors((prev) => ({ ...prev, ...errors, pickup: errors.pickup, drop: errors.drop }));
    setFormError(null);
    setNotice(null);
    if (errors.pickup || errors.drop) {
      setFormError('Choose both pickup and drop locations to search fares.');
      return;
    }
    if (scheduleEnabled) {
      const when = scheduledLocal ? new Date(scheduledLocal).getTime() : NaN;
      if (!Number.isFinite(when) || when <= Date.now() + 15 * 60_000) {
        setFormError('Choose a pickup time at least 15 minutes from now (up to 7 days ahead) to schedule this ride.');
        return;
      }
    }
    if (!pickup || !drop) return;

    requestSeqRef.current += 1;
    const seq = requestSeqRef.current;
    createKeyRef.current = null;
    setServiceability(null);
    setServiceabilityError(null);
    setQuotes({});
    setQuoteErrors({});
    setQuoteLoading([]);
    setSelectedClass(null);
    setPaymentMode('');
    setPhase('checking');

    const pickupPoint = buildRidePoint(pickup);
    const dropPoint = buildRidePoint(drop);

    let svc: RideServiceabilityResponse;
    try {
      svc = await ridesCustomerApi.checkServiceability({ pickup: pickupPoint, drop: dropPoint }, companyId);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setServiceabilityError(serviceabilityErrorText(err));
      setPhase('idle');
      return;
    }
    if (seq !== requestSeqRef.current) return;
    setServiceability(svc);
    if (!svc.serviceable) {
      setServiceabilityError(serviceabilityReasonMessage(svc.reasonCode));
      setPhase('idle');
      return;
    }
    const classes = orderedVehicleClasses(svc.enabledVehicleClasses);
    if (!classes.length) {
      setServiceabilityError('No local ride categories are enabled in this zone right now.');
      setPhase('idle');
      return;
    }

    setQuoteLoading(classes);
    setPhase('quoting');
    const results = await Promise.allSettled(
      classes.map((vehicleClass) =>
        ridesCustomerApi
          .getQuote(
            {
              pickup: pickupPoint,
              drop: dropPoint,
              vehicleClass,
              ...(scheduledIso ? { scheduledAt: scheduledIso } : {}),
            },
            companyId,
          )
          .then((quote) => ({ vehicleClass, quote })),
      ),
    );
    if (seq !== requestSeqRef.current) return;

    const nextQuotes: Partial<Record<RideVehicleClass, RideQuoteResponse>> = {};
    const nextErrors: Partial<Record<RideVehicleClass, string>> = {};
    results.forEach((result, index) => {
      const vehicleClass = classes[index];
      if (result.status === 'fulfilled') {
        nextQuotes[vehicleClass] = result.value.quote;
      } else {
        nextErrors[vehicleClass] = quoteClassErrorMessage(result.reason, vehicleClass);
      }
    });
    setQuotes(nextQuotes);
    setQuoteErrors(nextErrors);
    setQuoteLoading([]);
    const first = classes.find((vehicleClass) => Boolean(nextQuotes[vehicleClass])) ?? null;
    setSelectedClass(first);
    if (first) {
      setPaymentMode(preferredPaymentMode(nextQuotes[first]));
      setNowMs(Date.now());
    } else {
      setFormError('No upfront fare quote is available for this route right now. Check the category messages and retry.');
    }
    setPhase('idle');
  };

  const onSelectClass = (vehicleClass: RideVehicleClass) => {
    if (busy) return;
    const quote = quotes[vehicleClass];
    if (!quote) return;
    setSelectedClass(vehicleClass);
    setPaymentMode((current) => preferredPaymentMode(quote, current));
    createKeyRef.current = null;
    setFormError(null);
    setNotice(null);
    setFieldErrors({});
  };

  const onRefreshSelectedQuote = async () => {
    if (busy || !selectedClass || !pickup || !drop) return;
    const vehicleClass = selectedClass;
    const seq = requestSeqRef.current;
    setPhase('quoting');
    setQuoteLoading((prev) => (prev.includes(vehicleClass) ? prev : [...prev, vehicleClass]));
    setFormError(null);
    setNotice(null);
    try {
      const quote = await ridesCustomerApi.getQuote(
        {
          pickup: buildRidePoint(pickup),
          drop: buildRidePoint(drop),
          vehicleClass,
          ...(scheduledIso ? { scheduledAt: scheduledIso } : {}),
        },
        companyId,
      );
      if (seq !== requestSeqRef.current) return;
      setQuotes((prev) => ({ ...prev, [vehicleClass]: quote }));
      setQuoteErrors((prev) => ({ ...prev, [vehicleClass]: undefined }));
      setSelectedClass(vehicleClass);
      setPaymentMode((current) => preferredPaymentMode(quote, current));
      createKeyRef.current = null;
      setNowMs(Date.now());
      setNotice('Fares refreshed with a new locked quote.');
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      const message = quoteClassErrorMessage(err, vehicleClass);
      setQuoteErrors((prev) => ({ ...prev, [vehicleClass]: message }));
      setFormError(message);
    } finally {
      if (seq === requestSeqRef.current) {
        setQuoteLoading((prev) => prev.filter((entry) => entry !== vehicleClass));
        setPhase('idle');
      }
    }
  };

  const onConfirm = async () => {
    if (busy) return;
    if (!selectedQuote || !selectedClass) {
      setFormError('Choose a ride category and fare first.');
      return;
    }
    const noteValidation = validateQuoteNotes(pickupNote, dropNote);
    if (!noteValidation.ok) {
      setFieldErrors((prev) => ({ ...prev, ...noteValidation.errors }));
      setFormError('Fix the highlighted notes before confirming.');
      return;
    }
    setFieldErrors({});
    if (quoteExpired || isQuoteExpired(selectedQuote)) {
      setNowMs(Date.now());
      setFormError('This fare quote expired. Refresh fares to get a new locked estimate before confirming.');
      return;
    }
    setFormError(null);
    setNotice(null);
    const key = createKeyRef.current ?? newRideIdempotencyKey('rides-book');
    createKeyRef.current = key;
    setPhase('booking');
    try {
      const payload = buildCreateRidePayload({
        quoteToken: selectedQuote.quoteToken,
        paymentMode: paymentMode || undefined,
        pickupNote,
        dropNote,
        scheduledAt: scheduledIso,
      });
      const created = await ridesCustomerApi.createRide(payload, key);
      storePickupOtp(created.rideId, created.pickupOtp);
      createKeyRef.current = null;
      navigate(`/customer/rides/${encodeURIComponent(created.rideId)}`, {
        state: { justBooked: true },
      });
    } catch (err) {
      const message = rideErrorMessage(err);
      setFormError(message);
      const status = Number((err as any)?.status ?? 0);
      const code = String((err as any)?.code ?? '');
      const reason = String((err as any)?.reasonCode ?? '');
      if (
        code === 'RIDE_QUOTE_EXPIRED' ||
        code === 'RIDE_QUOTE_ALREADY_USED' ||
        reason === 'RIDE_PASS_NOT_ACTIVE' ||
        (status === 409 && /quote/i.test(String((err as any)?.message ?? '')))
      ) {
        createKeyRef.current = null;
        setNowMs(Date.now());
      }
      setPhase('idle');
    }
  };

  const serviceabilityStatusText = serviceability?.serviceable
    ? `${Number(serviceability.distanceKm ?? 0).toFixed(1)} km · ${formatQuoteEtaLabel({ durationMin: serviceability.durationMin, approximate: serviceability.approximate })}`
    : '';

  return (
    <div data-testid="customer-ride-book-page" className="space-y-5">
      <header className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-700 via-brand-600 to-teal-600 p-5 text-white shadow-card sm:p-6">
        <div className="relative z-10 max-w-3xl">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white/90">
            <Bike size={12} aria-hidden /> Kwiqdo Local Rides
          </span>
          <h1 className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">Book a local ride</h1>
          <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-white/85 sm:text-sm">
            Search a real pincode or use your device location, compare all-in upfront estimates from the server,
            confirm once, then track status and pay in the same flow.
          </p>
          <div className="mt-4 flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-[0.08em]">
            <span className="rounded-full bg-white/15 px-2.5 py-1">All-in upfront estimate</span>
            <span className="rounded-full bg-white/15 px-2.5 py-1">No invented driver details</span>
            <span className="rounded-full bg-white/15 px-2.5 py-1">OTP at pickup</span>
            <span className="rounded-full bg-white/15 px-2.5 py-1">Customer PWA</span>
          </div>
        </div>
        <div className="pointer-events-none absolute -right-12 -top-16 h-56 w-56 rounded-full border border-white/15 bg-white/5" aria-hidden />
        <div className="pointer-events-none absolute -right-4 -top-8 h-36 w-36 rounded-full border border-white/10" aria-hidden />
      </header>

      {!online ? (
        <div
          role="status"
          data-testid="ride-book-offline-banner"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-semibold text-amber-900"
        >
          You are offline. New searches and booking need a connection; recent rides already loaded stay visible.
        </div>
      ) : null}

      {formError ? (
        <div
          role="alert"
          data-testid="ride-booking-error"
          className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-semibold text-rose-800"
        >
          <AlertTriangle size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>{formError}</span>
        </div>
      ) : null}
      {notice ? (
        <div
          role="status"
          data-testid="ride-booking-notice"
          className="flex items-start gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs font-semibold text-emerald-800"
        >
          <CheckCircle2 size={16} aria-hidden className="mt-0.5 shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_330px]">
        <div className="min-w-0 space-y-5">
          <section
            aria-labelledby="ride-search-title"
            className="rounded-2xl border border-line bg-surface p-5 shadow-card"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-500/25 bg-brand-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-brand-700">
                  <span className="flex h-4 w-4 items-center justify-center rounded-full bg-brand-600 text-[9px] font-black text-white">
                    1
                  </span>
                  Route
                </span>
                <h2 id="ride-search-title" className="mt-2 text-lg font-bold tracking-tight text-ink sm:text-xl">
                  Pickup &amp; drop
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                  Search a pincode or area for real suggestions, or use your device location. Pincode picks are
                  approximate community centroids, not exact door pins.
                </p>
              </div>
              <div className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-semibold text-ink-soft">
                <ShieldCheck size={12} aria-hidden className="text-brand-600" /> Server-priced fares
              </div>
            </div>

            <form onSubmit={(event) => void onSearch(event)} noValidate className="mt-4 space-y-3">
              <RideLocationInput
                kind="pickup"
                label="Pickup"
                value={pickup}
                onChange={onPickupChange}
                disabled={busy}
                error={fieldErrors.pickup}
              />

              <div className="flex items-center justify-between gap-3">
                <span className="h-px flex-1 bg-line/80" />
                <button
                  type="button"
                  data-testid="ride-swap-locations"
                  onClick={onSwap}
                  disabled={busy || (!pickup && !drop)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink-soft transition hover:border-brand-500 hover:text-brand-700 disabled:opacity-45"
                >
                  <ArrowUpDown size={14} aria-hidden /> Swap
                </button>
                <span className="h-px flex-1 bg-line/80" />
              </div>

              <RideLocationInput
                kind="drop"
                label="Drop"
                value={drop}
                onChange={onDropChange}
                disabled={busy}
                error={fieldErrors.drop}
              />

              <div className="flex flex-wrap items-center gap-3 border-t border-line/70 pt-4">
                <Button
                  type="submit"
                  data-testid="ride-search-submit"
                  loading={phase === 'checking' || phase === 'quoting'}
                  disabled={busy || !pickup || !drop}
                  className="min-h-11 min-w-44"
                >
                  {phase === 'checking'
                    ? 'Checking service zone…'
                    : phase === 'quoting'
                      ? 'Fetching upfront fares…'
                      : 'Search rides & fares'}
                  {phase === 'idle' ? <ArrowRight size={15} aria-hidden /> : null}
                </Button>
                <p className="text-[11px] leading-relaxed text-ink-mute">
                  No fare is invented. Serviceability, road distance and category prices are checked live by the server
                  when you are online.
                </p>
              </div>
            </form>
          </section>

          {serviceabilityError ? (
            <div
              role="alert"
              data-testid="ride-serviceability-error"
              className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-900"
            >
              <AlertTriangle size={18} aria-hidden className="mt-0.5 shrink-0 text-rose-600" />
              <div className="min-w-0">
                <h3 className="text-sm font-bold">We cannot quote this route right now</h3>
                <p className="mt-1 text-xs leading-relaxed">{serviceabilityError}</p>
                <p className="mt-2 text-[11px] leading-relaxed text-rose-700">
                  No fare was generated and no ride was created. Adjust pickup/drop and search again.
                </p>
              </div>
            </div>
          ) : null}

          {serviceability?.serviceable ? (
            <section
              data-testid="ride-serviceability-summary"
              className="rounded-2xl border border-brand-500/25 bg-surface p-4 shadow-card sm:p-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-1.5 text-base font-bold text-ink">
                    <CheckCircle2 size={17} aria-hidden className="text-brand-600" /> Serviceable route
                  </h2>
                  <p className="mt-0.5 text-xs text-ink-soft">
                    {serviceability.zoneId ? `Zone ${serviceability.zoneId} · ` : ''}
                    {serviceabilityStatusText}
                  </p>
                </div>
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] ${
                    serviceability.approximate
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-brand-500/25 bg-brand-50 text-brand-700'
                  }`}
                >
                  {routeApprox.label}
                </span>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-ink-mute">{routeApprox.detail}</p>
            </section>
          ) : null}

          {categoryClasses.length > 0 ? (
            <section aria-labelledby="ride-categories-title" data-testid="ride-categories">
              <div className="mb-2.5 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 id="ride-categories-title" className="text-base font-bold text-ink">
                    Choose a ride category
                  </h2>
                  <p className="mt-0.5 text-xs text-ink-soft">
                    Each card shows the server&apos;s all-in upfront estimate for the whole trip.
                  </p>
                </div>
                <span className="text-[10px] font-bold uppercase tracking-[0.1em] text-ink-mute">
                  {categoryClasses.length} categor{categoryClasses.length === 1 ? 'y' : 'ies'}
                </span>
              </div>
              <div role="group" aria-label="Ride categories" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {categoryClasses.map((vehicleClass) => {
                  const quote = quotes[vehicleClass];
                  const loading = quoteLoading.includes(vehicleClass);
                  const error = quoteErrors[vehicleClass];
                  const active = selectedClass === vehicleClass;

                  if (!quote && loading) return <QuoteSkeleton key={vehicleClass} vehicleClass={vehicleClass} />;
                  if (!quote && error) {
                    return (
                      <div
                        key={vehicleClass}
                        data-testid={`ride-category-${vehicleClass}`}
                        data-unavailable="true"
                        className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4 text-xs"
                      >
                        <div className="flex items-center gap-2 font-bold text-ink">
                          <CategoryIcon vehicleClass={vehicleClass} />
                          {formatVehicleClass(vehicleClass)}
                        </div>
                        <p className="mt-2 leading-relaxed text-amber-900">{error}</p>
                        <p className="mt-1.5 text-[10px] text-amber-800">Unavailable for this route right now.</p>
                      </div>
                    );
                  }
                  if (!quote) return null;

                  return (
                    <button
                      key={vehicleClass}
                      type="button"
                      data-testid={`ride-category-${vehicleClass}`}
                      aria-pressed={active}
                      disabled={busy}
                      onClick={() => onSelectClass(vehicleClass)}
                      className={`group min-h-[150px] rounded-2xl border p-4 text-left transition disabled:cursor-not-allowed disabled:opacity-70 ${
                        active
                          ? 'border-brand-600 bg-brand-50/80 shadow-pop'
                          : 'border-line bg-surface hover:border-brand-500/50 hover:shadow-card'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                              active ? 'bg-brand-600 text-white' : 'bg-brand-50 text-brand-700'
                            }`}
                          >
                            <CategoryIcon vehicleClass={vehicleClass} />
                          </span>
                          <span>
                            <span className="block text-sm font-bold text-ink">{formatVehicleClass(vehicleClass)}</span>
                            <span className="mt-0.5 block text-[10px] leading-snug text-ink-mute">
                              {vehicleBlurb(vehicleClass)}
                            </span>
                          </span>
                        </div>
                        <span
                          className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                            active ? 'border-brand-600 bg-brand-600 text-white' : 'border-line bg-surface'
                          }`}
                          aria-hidden
                        >
                          {active ? <CheckCircle2 size={12} /> : null}
                        </span>
                      </div>

                      <div className="mt-3 flex items-baseline justify-between gap-2">
                        <span className="text-xl font-extrabold tabular-nums text-ink">
                          {formatPaise(quotePayableTotalPaise(quote))}
                        </span>
                        <span className="rounded-full bg-surface/80 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-brand-700">
                          {effectiveDiscountPaise(quote) > 0 ? 'After discount' : 'All-in upfront'}
                        </span>
                      </div>
                      {effectiveDiscountPaise(quote) > 0 ? (
                        <p className="mt-1 text-[10px] font-bold text-emerald-700">
                          {formatPaise(effectiveDiscountPaise(quote))} instant ride discount applied
                        </p>
                      ) : null}
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold text-ink-soft">
                        <span className="inline-flex items-center gap-1">
                          <Clock size={11} aria-hidden /> {formatQuoteEtaLabel(quote)}
                        </span>
                        <span aria-hidden>·</span>
                        <span>{Number(quote.distanceKm).toFixed(1)} km</span>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {quote.approximate ? (
                          <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.06em] text-amber-900">
                            Approximate route
                          </span>
                        ) : null}
                        {quote.passApplied ? (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.06em] text-emerald-800">
                            Pass fee waived
                          </span>
                        ) : null}
                        {effectiveDiscountPaise(quote) > 0 ? (
                          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.06em] text-emerald-800">
                            Ride discount
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {selectedQuote && selectedClass ? (
            <section
              data-testid="ride-quote-panel"
              aria-labelledby="ride-quote-title"
              className="rounded-2xl border border-brand-500/30 bg-surface p-5 shadow-card"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-500/25 bg-brand-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-brand-700">
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-brand-600 text-[9px] font-black text-white">
                      2
                    </span>
                    Confirm
                  </span>
                  <h2 id="ride-quote-title" className="mt-2 text-lg font-bold tracking-tight text-ink">
                    {formatVehicleClass(selectedClass)} · {formatPaise(quotePayableTotalPaise(selectedQuote))}
                  </h2>
                  {effectiveDiscountPaise(selectedQuote) > 0 ? (
                    <p className="mt-1 text-[11px] font-bold text-emerald-700">
                      Instant ride discount −{formatPaise(effectiveDiscountPaise(selectedQuote))}
                      {selectedQuote.discountRuleLabel ? ` · ${selectedQuote.discountRuleLabel}` : ''}
                    </p>
                  ) : null}
                  <p className="mt-1 text-xs text-ink-soft">
                    {formatQuoteEtaLabel(selectedQuote)} · {Number(selectedQuote.distanceKm).toFixed(1)} km
                    {selectedQuote.approximate ? ' · approximate road distance' : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {!quoteExpired ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[10px] font-semibold text-ink-soft">
                      <Clock size={11} aria-hidden /> Locked for {quoteSecondsRemaining(selectedQuote, nowMs)}s
                      {selectedQuote.expiresAt ? ` (until ${formatRideExpiry(selectedQuote.expiresAt)} IST)` : ''}
                    </span>
                  ) : (
                    <span
                      data-testid="ride-quote-expired"
                      className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-900"
                    >
                      <AlertTriangle size={11} aria-hidden /> Quote expired
                    </span>
                  )}
                  <button
                    type="button"
                    data-testid="ride-refresh-quotes"
                    disabled={busy}
                    onClick={() => void onRefreshSelectedQuote()}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-bold text-ink-soft transition hover:border-brand-500 hover:text-brand-700 disabled:opacity-45"
                  >
                    <RefreshCw size={13} aria-hidden className={phase === 'quoting' ? 'animate-spin' : ''} />
                    Refresh fare
                  </button>
                </div>
              </div>

              {quoteExpired ? (
                <p
                  role="alert"
                  className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-semibold leading-relaxed text-amber-900"
                >
                  This quote is past its lock window. Refresh the fare before confirming so the price you see is the
                  price the server locks.
                </p>
              ) : null}

              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-[0.1em] text-ink-mute">Fare breakdown</h3>
                  <ul className="mt-2 divide-y divide-line/70 border-y border-line/70" data-testid="ride-fare-breakdown">
                    {buildFareLines(selectedQuote.fare, selectedQuote).map((line) => (
                      <li
                        key={line.key}
                        className={`flex items-start justify-between gap-3 py-2 text-xs ${
                          line.key === 'total'
                            ? 'font-bold text-ink'
                            : line.key === 'ride_discount'
                              ? 'font-semibold text-emerald-700'
                              : 'text-ink-soft'
                        }`}
                      >
                        <span className="min-w-0">
                          {line.label}
                          {line.hint ? <span className="mt-0.5 block text-[10px] font-normal text-ink-mute">{line.hint}</span> : null}
                        </span>
                        <span className="shrink-0 tabular-nums">{formatPaise(line.amountPaise)}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 flex items-start gap-1.5 text-[10px] leading-relaxed text-ink-mute">
                    <Info size={12} aria-hidden className="mt-0.5 shrink-0" />
                    The upfront quote includes base, distance, time, night, platform fee, tax and any toll pass-through.
                    Conditional waiting and verified dead-mile pickup compensation are not added upfront; they can only
                    be finalized later from GPS/geofence/routing evidence and are always shown as line items.
                  </p>
                </div>

                <div className="space-y-4">
                  {paymentOptions.length > 0 ? (
                    <fieldset>
                      <legend className="text-xs font-bold uppercase tracking-[0.1em] text-ink-mute">
                        Payment preference
                      </legend>
                      <div className="mt-2 grid gap-2">
                        {paymentOptions.map((mode) => {
                          const active = paymentMode === mode;
                          return (
                            <button
                              key={mode}
                              type="button"
                              data-testid={`ride-payment-mode-${mode}`}
                              aria-pressed={active}
                              disabled={busy}
                              onClick={() => {
                                setPaymentMode(mode);
                                createKeyRef.current = null;
                              }}
                              className={`min-h-11 rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-50 ${
                                active
                                  ? 'border-brand-600 bg-brand-50 text-brand-800'
                                  : 'border-line bg-surface text-ink-soft hover:border-brand-500/50'
                              }`}
                            >
                              <span className="flex items-center justify-between gap-2 text-xs font-bold">
                                <span>{paymentModeLabel(mode)}</span>
                                <span
                                  className={`flex h-4 w-4 items-center justify-center rounded-full border ${
                                    active ? 'border-brand-600 bg-brand-600 text-white' : 'border-line'
                                  }`}
                                  aria-hidden
                                >
                                  {active ? <CheckCircle2 size={10} /> : null}
                                </span>
                              </span>
                              <span className="mt-1 block text-[10px] leading-relaxed text-ink-mute">
                                {paymentModeBlurb(mode)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </fieldset>
                  ) : null}

                  <div className="space-y-2 rounded-xl border border-line/70 bg-surface p-3">
                    <label className="flex min-h-11 items-center gap-2 text-sm font-semibold text-ink">
                      <input
                        type="checkbox"
                        data-testid="ride-schedule-toggle"
                        checked={scheduleEnabled}
                        disabled={busy}
                        onChange={(event) => {
                          setScheduleEnabled(event.target.checked);
                          setFormError(null);
                        }}
                        className="h-5 w-5 accent-[#0f5e4f]"
                      />
                      Schedule for later
                    </label>
                    {scheduleEnabled ? (
                      <>
                        <input
                          type="datetime-local"
                          data-testid="ride-scheduled-at"
                          aria-label="Scheduled pickup date and time"
                          value={scheduledLocal}
                          disabled={busy}
                          onChange={(event) => setScheduledLocal(event.target.value)}
                          className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 disabled:opacity-60"
                        />
                        <p className="text-[11px] leading-relaxed text-ink-mute">
                          A pilot is assigned shortly before pickup. Free cancellation until 15
                          minutes before pickup; standard fee thereafter.
                        </p>
                      </>
                    ) : null}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block min-w-0">
                      <span className="mb-1 block text-[11px] font-bold uppercase tracking-[0.1em] text-ink-mute">
                        Pickup note (optional)
                      </span>
                      <input
                        data-testid="ride-pickup-note"
                        value={pickupNote}
                        maxLength={200}
                        disabled={busy}
                        onChange={(event) => {
                          setPickupNote(event.target.value);
                          setFieldErrors((prev) => ({ ...prev, pickupNote: undefined }));
                        }}
                        placeholder="Gate, landmark or floor"
                        aria-invalid={fieldErrors.pickupNote ? true : undefined}
                        aria-describedby={fieldErrors.pickupNote ? 'ride-pickup-note-error' : undefined}
                        className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 disabled:opacity-60"
                      />
                      {fieldErrors.pickupNote ? (
                        <span id="ride-pickup-note-error" role="alert" className="mt-1 block text-[11px] font-semibold text-rose-700">
                          {fieldErrors.pickupNote}
                        </span>
                      ) : null}
                    </label>
                    <label className="block min-w-0">
                      <span className="mb-1 block text-[11px] font-bold uppercase tracking-[0.1em] text-ink-mute">
                        Drop note (optional)
                      </span>
                      <input
                        data-testid="ride-drop-note"
                        value={dropNote}
                        maxLength={200}
                        disabled={busy}
                        onChange={(event) => {
                          setDropNote(event.target.value);
                          setFieldErrors((prev) => ({ ...prev, dropNote: undefined }));
                        }}
                        placeholder="Tower, block or landmark"
                        aria-invalid={fieldErrors.dropNote ? true : undefined}
                        aria-describedby={fieldErrors.dropNote ? 'ride-drop-note-error' : undefined}
                        className="min-h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 disabled:opacity-60"
                      />
                      {fieldErrors.dropNote ? (
                        <span id="ride-drop-note-error" role="alert" className="mt-1 block text-[11px] font-semibold text-rose-700">
                          {fieldErrors.dropNote}
                        </span>
                      ) : null}
                    </label>
                  </div>

                  <div className="rounded-xl border border-line/70 bg-brand-50/40 p-3">
                    <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.1em] text-ink-mute">
                      <ShieldCheck size={12} aria-hidden className="text-brand-600" /> Cancellation snapshot
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {describeCancellationPolicy(selectedQuote.cancellationPolicy).map((line, index) => (
                        <li key={index} className="text-[11px] leading-relaxed text-ink-soft">
                          {line}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line/70 pt-4">
                <p className="max-w-md text-[11px] leading-relaxed text-ink-mute">
                  Confirming creates the ride with this locked quote and starts driver search. No tip prompt or hidden
                  fee is added. Driver details appear only after a driver accepts.
                </p>
                <Button
                  type="button"
                  data-testid="ride-confirm-submit"
                  loading={phase === 'booking'}
                  disabled={busy || quoteExpired}
                  onClick={() => void onConfirm()}
                  className="min-h-12 min-w-48"
                >
                  {phase === 'booking' ? 'Confirming ride…' : `Confirm ${formatVehicleClass(selectedClass)}`}
                </Button>
              </div>
            </section>
          ) : null}
        </div>

        <aside className="min-w-0 space-y-5">
          <section
            aria-labelledby="ride-recent-title"
            className="rounded-2xl border border-line bg-surface p-5 shadow-card"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 id="ride-recent-title" className="text-sm font-bold text-ink">
                  Your recent local rides
                </h2>
                <p className="mt-0.5 text-[11px] text-ink-soft">Open a ride for tracking, OTP, payment, rating and receipt.</p>
              </div>
              <button
                type="button"
                data-testid="ride-recent-refresh"
                onClick={() => void loadRecent()}
                disabled={recentLoading}
                className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-xl border border-line px-2.5 text-[11px] font-bold text-ink-soft transition hover:border-brand-500 hover:text-brand-700 disabled:opacity-45"
              >
                <RefreshCw size={12} aria-hidden className={recentLoading ? 'animate-spin' : ''} /> Refresh
              </button>
            </div>

            {recentError ? (
              <div role="alert" data-testid="ride-recent-error" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] font-semibold leading-relaxed text-amber-900">
                {recentError}
                {recentUnauthorized ? (
                  <Link to="/customer/login?redirect=/customer/rides" className="mt-2 inline-flex min-h-11 items-center rounded-lg bg-slate-900 px-3 font-bold text-white">
                    Sign in
                  </Link>
                ) : null}
              </div>
            ) : null}

            {recentLoading && recent.length === 0 ? (
              <div role="status" className="mt-3 space-y-2">
                <div className="h-14 animate-pulse rounded-xl bg-brand-50" />
                <div className="h-14 animate-pulse rounded-xl bg-brand-50" />
              </div>
            ) : null}

            {!recentLoading && !recentError && recent.length === 0 ? (
              <p data-testid="ride-recent-empty" className="mt-3 rounded-xl border border-dashed border-line p-3 text-[11px] leading-relaxed text-ink-soft">
                No local rides yet. Your first confirmed ride will appear here, even after you close the app.
              </p>
            ) : null}

            {recent.length > 0 ? (
              <ul className="mt-3 space-y-2" data-testid="ride-recent-list">
                {recent.map((ride) => (
                  <li key={ride.rideId}>
                    <Link
                      to={`/customer/rides/${encodeURIComponent(ride.rideId)}`}
                      data-testid={`ride-recent-${ride.rideId}`}
                      className="block min-h-11 rounded-xl border border-line/80 bg-white/70 p-3 transition hover:border-brand-500/50 hover:bg-brand-50/40"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-ink">{formatVehicleClass(ride.vehicleClass)}</span>
                        <Badge tone={rideStatusTone(ride.status)}>{rideStatusLabel(ride.status)}</Badge>
                      </div>
                      <p className="mt-1 flex items-start gap-1 text-[11px] leading-relaxed text-ink-soft">
                        <MapPin size={12} aria-hidden className="mt-0.5 shrink-0 text-brand-600" />
                        <span className="min-w-0 break-words">
                          {shortenAddressLabel(ride.pickup?.addressLabel, 'Pickup')} →{' '}
                          {shortenAddressLabel(ride.drop?.addressLabel, 'Drop')}
                        </span>
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] font-semibold text-ink-mute">
                        <span>{formatPaise(ride.lockedFarePaise ?? ride.fare?.totalChargePaise)}</span>
                        <span>{ride.createdAt ? formatRideDateTime(ride.createdAt) : ride.rideId}</span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>

          <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
            <h2 className="flex items-center gap-1.5 text-sm font-bold text-ink">
              <ShieldCheck size={15} aria-hidden className="text-brand-600" /> Honest by default
            </h2>
            <ul className="mt-2.5 space-y-2 text-[11px] leading-relaxed text-ink-soft">
              <li>• Pincode picks use real centroid data and are labelled approximate; device GPS uses your browser permission only.</li>
              <li>• ETA is always marked as an estimate; approximate routes are labelled wherever shown.</li>
              <li>• No driver name, plate, rating or location is shown until the server provides it.</li>
              <li>• Fares, cancellation fees and refunds come from server snapshots, never from local guesses.</li>
              <li>• Payment is confirmed only from verified gateway/webhook facts; dev adapters never claim a real charge.</li>
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
