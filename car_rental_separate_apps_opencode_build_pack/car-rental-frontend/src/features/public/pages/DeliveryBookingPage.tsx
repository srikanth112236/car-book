import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  MapPin,
  Phone,
  Search,
  ShieldCheck,
  Truck,
} from 'lucide-react';
import { DeliveryApiError, deliveryApi, restoreDeliveryCustomerSession } from '../api/deliveryApi';
import { DeliveryBookingCard, DeliveryBookingOverlay } from '../components/delivery/DeliveryBookingCard';
import { DeliveryBookingForm, type DeliveryPhase } from '../components/delivery/DeliveryBookingForm';
import { DeliveryQuotePanel } from '../components/delivery/DeliveryQuotePanel';
import {
  DELIVERY_CATEGORY_OPTIONS,
  DELIVERY_PHONE_RE,
  DELIVERY_PINCODE_RE,
  buildBookRequest,
  buildQuoteRequest,
  buildServiceabilityRequest,
  createInitialDeliveryForm,
  deliveryErrorMessage,
  generateDeliveryIdempotencyKey,
  reasonCodeMessage,
  validateDeliveryForm,
  type DeliveryFormState,
} from '../lib/delivery-booking';
import type {
  DeliveryBookingResult,
  DeliveryCustomerProfile,
  DeliveryParcelCategory,
  DeliveryQuoteResult,
  DeliveryServiceabilityResult,
  DeliveryVehicleClass,
} from '../types/delivery';
import '../components/marketplace/marketplace.css';

/**
 * Delivery customer desk (Chunk 2.9).
 *
 * Flow: route/parcel/slot form -> serviceability (40 km road cap, zone,
 * capacity, prohibited check) -> eligible vehicle class cards -> signed quote
 * breakdown (line items, GST, cancellation schedule, declared-value insurance
 * disclosure) -> contact + terms -> idempotent booking -> confirmation with
 * job reference, honest payment disclosure and tracking link. Also includes
 * guest booking lookup by reference + phone.
 */
export function DeliveryBookingPage() {
  const [searchParams] = useSearchParams();
  const initialForm = useMemo(() => {
    const pickup = searchParams.get('pickupPincode') || '';
    const drop = searchParams.get('dropPincode') || '';
    const weight = searchParams.get('weightKg') || '';
    const itemType = searchParams.get('itemType') || '';
    const category = DELIVERY_CATEGORY_OPTIONS.some((option) => option.value === itemType)
      ? (itemType as DeliveryParcelCategory)
      : 'small_parcel';
    return createInitialDeliveryForm({
      ...(DELIVERY_PINCODE_RE.test(pickup) ? { pickupPincode: pickup } : {}),
      ...(DELIVERY_PINCODE_RE.test(drop) ? { dropPincode: drop } : {}),
      ...(weight && Number(weight) > 0 ? { weightKg: weight } : {}),
      category,
    });
  }, [searchParams]);

  const [form, setForm] = useState<DeliveryFormState>(initialForm);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<DeliveryPhase>('idle');
  const [serviceability, setServiceability] = useState<DeliveryServiceabilityResult | null>(null);
  const [serviceabilityError, setServiceabilityError] = useState<string | null>(null);
  const [quote, setQuote] = useState<DeliveryQuoteResult | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [selectedClass, setSelectedClass] = useState<DeliveryVehicleClass | null>(null);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [booking, setBooking] = useState<DeliveryBookingResult | null>(null);

  const [lookupRef, setLookupRef] = useState('');
  const [lookupPhone, setLookupPhone] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<DeliveryBookingResult | null>(null);

  // Phase 2 login-to-book: new delivery bookings require a verified customer
  // portal session; the booking is linked to the authenticated customer account.
  const location = useLocation();
  const redirectTo = `${location.pathname}${location.search}`;
  const loginHref = `/customer/login?redirect=${encodeURIComponent(redirectTo)}`;
  const registerHref = `/customer/register?redirect=${encodeURIComponent(redirectTo)}`;
  const [authState, setAuthState] = useState<'checking' | 'signed_out' | 'signed_in'>('checking');
  const [customerProfile, setCustomerProfile] = useState<DeliveryCustomerProfile | null>(null);

  const quoteSeqRef = useRef(0);
  const idempotencyKeyRef = useRef('');
  const bookingInFlightRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    restoreDeliveryCustomerSession()
      .then((profile) => {
        if (cancelled) return;
        if (!profile) {
          setAuthState('signed_out');
          return;
        }
        setCustomerProfile(profile);
        setAuthState('signed_in');
        setForm((prev) => ({
          ...prev,
          contactName: prev.contactName || profile.name || '',
          contactPhone: prev.contactPhone || profile.phone || '',
          contactEmail: prev.contactEmail || profile.email || '',
        }));
      })
      .catch(() => {
        if (!cancelled) setAuthState('signed_out');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (searchParams.get('tab') === 'track' && typeof document !== 'undefined') {
      document.getElementById('delivery-track')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [searchParams]);

  const handleFormChange = (patch: Partial<DeliveryFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setErrors((prev) => {
      const next = { ...prev };
      for (const key of Object.keys(patch)) delete next[key];
      return next;
    });
    // Any route/parcel/slot edit invalidates the signed quote and transport
    // results so the customer can never book a stale price/snapshot.
    quoteSeqRef.current += 1;
    idempotencyKeyRef.current = '';
    setServiceability(null);
    setServiceabilityError(null);
    setQuote(null);
    setQuoteError(null);
    setSelectedClass(null);
    setBookingError(null);
    setBooking(null);
    setPhase('idle');
  };

  const handleContactChange = (field: keyof DeliveryFormState, value: string | boolean) => {
    setForm((prev) => ({ ...prev, [field]: value }) as DeliveryFormState);
    setErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
    setBookingError(null);
  };

  const loadQuote = async (vehicleClass: DeliveryVehicleClass, snapshot: DeliveryFormState) => {
    const seq = ++quoteSeqRef.current;
    setPhase('quoting');
    setQuote(null);
    setQuoteError(null);
    setBookingError(null);
    try {
      const result = await deliveryApi.getQuote(buildQuoteRequest(snapshot, vehicleClass));
      if (seq !== quoteSeqRef.current) return;
      setQuote(result);
      idempotencyKeyRef.current = generateDeliveryIdempotencyKey();
    } catch (err: any) {
      if (seq !== quoteSeqRef.current) return;
      setQuoteError(deliveryErrorMessage(err));
    } finally {
      if (seq === quoteSeqRef.current) setPhase('idle');
    }
  };

  const handleCheckServiceability = async () => {
    if (phase !== 'idle') return;
    const validation = validateDeliveryForm(form, { stage: 'quote' });
    setErrors(validation.errors);
    if (!validation.ok) {
      setServiceability(null);
      setServiceabilityError(null);
      setQuote(null);
      setSelectedClass(null);
      return;
    }
    const snapshot = form;
    const seq = ++quoteSeqRef.current;
    setPhase('checking');
    setServiceability(null);
    setServiceabilityError(null);
    setQuote(null);
    setQuoteError(null);
    setBookingError(null);
    setBooking(null);
    setSelectedClass(null);
    idempotencyKeyRef.current = '';
    try {
      const svc = await deliveryApi.checkServiceability(buildServiceabilityRequest(snapshot));
      if (seq !== quoteSeqRef.current) return;
      setServiceability(svc);
      if (!svc.serviceable) {
        setServiceabilityError(reasonCodeMessage(svc.reasonCode) || 'This route is not serviceable right now.');
        setPhase('idle');
        return;
      }
      const eligible = Array.isArray(svc.eligibleVehicleClasses) ? svc.eligibleVehicleClasses : [];
      if (eligible.length === 0) {
        setServiceabilityError('No eligible vehicle class fits this parcel’s weight and dimensions.');
        setPhase('idle');
        return;
      }
      const first = eligible[0];
      setSelectedClass(first);
      setPhase('quoting');
      try {
        const result = await deliveryApi.getQuote(buildQuoteRequest(snapshot, first));
        if (seq !== quoteSeqRef.current) return;
        setQuote(result);
        idempotencyKeyRef.current = generateDeliveryIdempotencyKey();
      } catch (quoteErr: any) {
        if (seq !== quoteSeqRef.current) return;
        setQuoteError(deliveryErrorMessage(quoteErr));
      }
      if (seq === quoteSeqRef.current) setPhase('idle');
    } catch (err: any) {
      if (seq !== quoteSeqRef.current) return;
      setServiceabilityError(deliveryErrorMessage(err));
      setPhase('idle');
    }
  };

  const handleSelectClass = (vehicleClass: DeliveryVehicleClass) => {
    if (phase !== 'idle') return;
    if (selectedClass === vehicleClass && quote) return;
    setSelectedClass(vehicleClass);
    void loadQuote(vehicleClass, form);
  };

  const handleRefreshQuote = () => {
    if (phase !== 'idle' || !selectedClass) return;
    setBookingError(null);
    void loadQuote(selectedClass, form);
  };

  const handleBook = async () => {
    if (phase !== 'idle' || bookingInFlightRef.current) return;
    const validation = validateDeliveryForm(form, { stage: 'book' });
    setErrors(validation.errors);
    if (!validation.ok) {
      setBookingError('Please fix the highlighted contact/terms fields before confirming.');
      return;
    }
    if (!quote || !quote.quoteToken) {
      setBookingError('Get a fresh quote before confirming your booking.');
      return;
    }
    bookingInFlightRef.current = true;
    if (!idempotencyKeyRef.current) idempotencyKeyRef.current = generateDeliveryIdempotencyKey();
    const key = idempotencyKeyRef.current;
    setBookingError(null);
    setPhase('booking');
    try {
      const result = await deliveryApi.book(buildBookRequest(form, quote.quoteToken), key);
      setBooking(result);
      setLookupError(null);
      setLookupResult(null);
      setPhase('idle');
      if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      if (err instanceof DeliveryApiError && err.status === 401) {
        setAuthState('signed_out');
        setCustomerProfile(null);
        setBookingError('Session expired. Sign in to your customer account to confirm this booking.');
      } else {
        setBookingError(deliveryErrorMessage(err));
      }
      setPhase('idle');
    } finally {
      bookingInFlightRef.current = false;
    }
  };

  const runLookup = async (referenceArg = lookupRef, phoneArg = lookupPhone) => {
    const reference = String(referenceArg ?? '').trim();
    const phone = String(phoneArg ?? '').trim();
    if (reference.length < 4 || reference.length > 40) {
      setLookupError('Enter the booking reference (job number or job ID).');
      return;
    }
    if (!DELIVERY_PHONE_RE.test(phone)) {
      setLookupError('Enter the 10-digit phone number used to book.');
      return;
    }
    setLookupBusy(true);
    setLookupError(null);
    try {
      const result = await deliveryApi.lookupBooking({ reference, phone });
      setLookupResult(result);
    } catch (err: any) {
      setLookupResult(null);
      setLookupError(
        err?.status === 404
          ? 'No booking found for that reference and phone. Check both and try again.'
          : deliveryErrorMessage(err),
      );
    } finally {
      setLookupBusy(false);
    }
  };

  const trackFromBooking = (result: DeliveryBookingResult) => {
    const phone = form.contactPhone.trim();
    setLookupRef(result.jobNumber);
    setLookupPhone(phone);
    if (DELIVERY_PHONE_RE.test(phone)) {
      void runLookup(result.jobNumber, phone);
    } else {
      setLookupError('Enter the phone used to book to load the latest status.');
      if (typeof document !== 'undefined') {
        document.getElementById('delivery-track')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const handleReset = () => {
    quoteSeqRef.current += 1;
    idempotencyKeyRef.current = '';
    bookingInFlightRef.current = false;
    setForm(createInitialDeliveryForm());
    setErrors({});
    setPhase('idle');
    setServiceability(null);
    setServiceabilityError(null);
    setQuote(null);
    setQuoteError(null);
    setSelectedClass(null);
    setBookingError(null);
    setBooking(null);
    setLookupResult(null);
    setLookupError(null);
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const busy = phase !== 'idle';

  return (
    <div className="min-h-screen bg-[#f7f4ee]">
      <div className="mk-root relative mx-auto max-w-6xl px-4 pb-24 pt-24 sm:pt-28 md:px-8">
        <section className="mk-hero relative overflow-hidden px-5 pb-10 pt-8 sm:px-8 md:px-10 md:pb-12 md:pt-10">
          <div className="relative z-10 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.85fr)] lg:items-center">
            <div className="min-w-0">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#bfe3d7]">
                <Truck size={12} aria-hidden /> Local delivery · within 40 km road distance
              </span>
              <h1 className="mk-display mt-3 text-3xl font-bold leading-[1.05] tracking-[-0.03em] text-white sm:text-5xl">
                Send it across town, transparently.
              </h1>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#b7d2c9]">
                Check the service zone, pick a vehicle class and see the full itemised quote before you book. No hidden fees,
                no fake live-payment claims, and a tracking link on confirmation.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10px] font-semibold text-[#d5e8e1]">
                  <Lock size={11} aria-hidden /> Signed 5-min quote lock
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10px] font-semibold text-[#d5e8e1]">
                  <ShieldCheck size={11} aria-hidden /> 40 km road cap
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10px] font-semibold text-[#d5e8e1]">
                  <Clock size={11} aria-hidden /> Prepaid only (Phase 1)
                </span>
              </div>
            </div>
            <div className="rounded-[22px] border border-white/12 bg-white/[0.06] p-4 text-xs leading-relaxed text-[#d5e8e1] backdrop-blur-sm">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9fc2b8]">Honest by design</div>
              <ul className="mt-2 space-y-2">
                <li className="flex items-start gap-2">
                  <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0 text-[#7fd1b9]" />
                  <span>Approximate road distance is labelled when a dev routing adapter is used.</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0 text-[#7fd1b9]" />
                  <span>Declared-value insurance is disclosed as not active until legal sign-off (D8).</span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 size={14} aria-hidden className="mt-0.5 shrink-0 text-[#7fd1b9]" />
                  <span>Dev/staging payments use a no-op adapter with an explicit no-charge disclosure.</span>
                </li>
              </ul>
            </div>
          </div>
        </section>

        <div className="mt-7 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(300px,0.8fr)] lg:items-start">
          <div className="min-w-0 space-y-5">
            {authState === 'checking' ? (
              <section
                data-testid="delivery-booking-auth-checking"
                className="rounded-[24px] border border-[#e2dcd0] bg-[#fffdf9] p-5 text-xs font-semibold text-[#6b746f]"
              >
                Checking your customer sign-in...
              </section>
            ) : authState === 'signed_out' ? (
              <section
                data-testid="delivery-booking-auth-gate"
                className="rounded-[24px] border border-[#e2dcd0] bg-[#fffdf9] p-5"
              >
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#0f5e4f]">
                  <Lock size={12} aria-hidden /> Customer sign-in required
                </div>
                <h2 className="mk-display mt-1.5 text-lg font-bold text-[#12201c]">Sign in to book a delivery</h2>
                <p className="mt-1 text-[11px] leading-relaxed text-[#6b746f]">
                  Delivery booking is linked to your verified customer account so you can track and manage your bookings.
                  Sign in to continue, or create a customer account and verify your email first.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link
                    to={loginHref}
                    data-testid="delivery-auth-sign-in"
                    className="inline-flex rounded-xl bg-[#0f5e4f] px-4 py-2 text-xs font-bold text-white hover:bg-[#0b4a3f]"
                  >
                    Sign in
                  </Link>
                  <Link
                    to={registerHref}
                    data-testid="delivery-auth-register"
                    className="inline-flex rounded-xl border border-[#0f5e4f] px-4 py-2 text-xs font-bold text-[#0f5e4f] hover:bg-[#eef5f2]"
                  >
                    Create customer account
                  </Link>
                </div>
              </section>
            ) : (
              <>
                <div
                  data-testid="delivery-booking-signed-in"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#d5e4dd] bg-[#eef5f2] px-3 py-2 text-[11px] text-[#1f4f43]"
                >
                  <span>
                    Signed in as <strong>{customerProfile?.name || 'Customer'}</strong>
                    {customerProfile?.email ? ` (${customerProfile.email})` : ''}
                  </span>
                  <Link
                    to="/customer/deliveries"
                    data-testid="delivery-my-bookings-link"
                    className="font-bold underline underline-offset-2"
                  >
                    My delivery bookings
                  </Link>
                </div>
                {booking ? (
                  <>
                    <DeliveryBookingCard
                      booking={booking}
                      contactPhone={form.contactPhone}
                      onTrackHere={() => trackFromBooking(booking)}
                      onNewBooking={handleReset}
                    />
                    {lookupResult ? (
                      <DeliveryBookingCard
                        booking={lookupResult}
                        title="Latest booking status"
                        badgeLabel="Booking lookup"
                        subtitle="Status returned by the booking lookup for your reference and phone."
                        testId="delivery-lookup-result"
                      />
                    ) : null}
                  </>
                ) : (
                  <>
                    <DeliveryBookingForm
                      form={form}
                      errors={errors}
                      phase={phase}
                      onChange={handleFormChange}
                      onSubmit={() => void handleCheckServiceability()}
                    />
                    <DeliveryQuotePanel
                      form={form}
                      errors={errors}
                      phase={phase}
                      serviceability={serviceability}
                      serviceabilityError={serviceabilityError}
                      quote={quote}
                      quoteError={quoteError}
                      selectedClass={selectedClass}
                      bookingError={bookingError}
                      onSelectClass={handleSelectClass}
                      onRefreshQuote={handleRefreshQuote}
                      onContactChange={handleContactChange}
                      onBook={() => void handleBook()}
                    />
                    {lookupResult ? (
                      <DeliveryBookingCard
                        booking={lookupResult}
                        title="Latest booking status"
                        badgeLabel="Booking lookup"
                        subtitle="Status returned by the booking lookup for your reference and phone."
                        testId="delivery-lookup-result"
                        onNewBooking={handleReset}
                      />
                    ) : null}
                  </>
                )}
              </>
            )}
          </div>

          <aside className="min-w-0 space-y-4 lg:self-start">
            <section className="rounded-[24px] border border-[#e2dcd0] bg-[#fffdf9] p-4">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#0f5e4f]">How it works</div>
              <ol className="mt-3 space-y-3">
                {[
                  ['1', 'Route & parcel', 'Pickup/drop PIN, parcel size and slot (now or scheduled).'],
                  ['2', 'Vehicle & quote', 'See eligible classes, line items, GST and cancellation rules.'],
                  ['3', 'Confirm & track', 'Accept terms, book once, then share the expiring tracking link.'],
                ].map(([step, title, body]) => (
                  <li key={step} className="flex items-start gap-2.5">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0f5e4f] text-[10px] font-black text-white">
                      {step}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-[#12201c]">{title}</span>
                      <span className="mt-0.5 block text-[11px] leading-relaxed text-[#6b746f]">{body}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </section>

            <section className="rounded-[24px] border border-amber-200 bg-amber-50/60 p-4 text-[11px] leading-relaxed text-amber-900">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-amber-900">
                <ShieldCheck size={12} aria-hidden /> Payment &amp; coverage honesty
              </div>
              <p className="mt-1.5">
                Payments run through the configured provider. Outside production this is a dev no-op adapter: no real money
                is charged, and your confirmation shows the exact disclosure. Cash on delivery is disabled in Phase 1.
              </p>
              <p className="mt-1.5">
                Declared-value insurance is not active yet (D8 open). We never claim coverage or show fake live-payment states.
              </p>
            </section>

            <section id="delivery-track" aria-labelledby="delivery-track-title" className="scroll-mt-24 rounded-[24px] border border-[#e2dcd0] bg-[#fffdf9] p-4">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#0f5e4f]">
                <Search size={12} aria-hidden /> Track a delivery
              </div>
              <h2 id="delivery-track-title" className="mk-display mt-1.5 text-lg font-bold text-[#12201c]">
                Booking status lookup
              </h2>
              <p className="mt-1 text-[11px] leading-relaxed text-[#6b746f]">
                Use your job number (or job ID) and the phone number used to book. Wrong pairs return the same “not found”.
              </p>
              <form
                noValidate
                className="mt-3 space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void runLookup();
                }}
              >
                <div className="min-w-0">
                  <label htmlFor="delivery-lookup-reference" className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#77807b]">
                    <MapPin size={11} aria-hidden /> Booking reference
                  </label>
                  <input
                    id="delivery-lookup-reference"
                    name="reference"
                    autoComplete="off"
                    maxLength={40}
                    value={lookupRef}
                    placeholder="e.g. DEL-20261219-ABC123"
                    onChange={(event) => {
                      setLookupRef(event.target.value);
                      setLookupError(null);
                    }}
                    className="h-11 w-full min-w-0 rounded-xl border border-[#ddd6c8] bg-white px-3 text-sm font-medium text-[#12201c] outline-none transition placeholder:font-normal placeholder:text-[#9aa39f] focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15"
                  />
                </div>
                <div className="min-w-0">
                  <label htmlFor="delivery-lookup-phone" className="mb-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#77807b]">
                    <Phone size={11} aria-hidden /> Phone used to book
                  </label>
                  <input
                    id="delivery-lookup-phone"
                    name="phone"
                    inputMode="numeric"
                    autoComplete="tel"
                    maxLength={10}
                    value={lookupPhone}
                    placeholder="10-digit mobile"
                    onChange={(event) => {
                      setLookupPhone(event.target.value.replace(/\D/g, '').slice(0, 10));
                      setLookupError(null);
                    }}
                    className="h-11 w-full min-w-0 rounded-xl border border-[#ddd6c8] bg-white px-3 text-sm font-medium text-[#12201c] outline-none transition placeholder:font-normal placeholder:text-[#9aa39f] focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15"
                  />
                </div>
                {lookupError ? (
                  <div role="alert" data-testid="delivery-lookup-error" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/70 px-3 py-2 text-[11px] leading-relaxed text-red-800">
                    <AlertTriangle size={14} aria-hidden className="mt-0.5 shrink-0 text-red-600" />
                    <span>{lookupError}</span>
                  </div>
                ) : null}
                <button
                  type="submit"
                  data-testid="delivery-lookup-submit"
                  disabled={lookupBusy}
                  className="mk-tap inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-full bg-[#0f5e4f] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0b4d41] disabled:cursor-not-allowed disabled:opacity-70"
                >
                  {lookupBusy ? 'Checking status…' : 'Track booking'}
                </button>
              </form>
              <p className="mt-2.5 text-[10px] leading-relaxed text-[#8b948f]">
                Open your tracking link for the live route map, ETA, status stepper, handover proof and receipt.
              </p>
            </section>
          </aside>
        </div>

        <p className="mt-10 text-center text-[10px] leading-relaxed text-[#8b948f]">
          Local delivery footprint: road distance ≤ 40 km · pilot storefront seed is provisional (D10) · amounts in INR.
        </p>
      </div>

      {phase === 'booking' ? <DeliveryBookingOverlay /> : null}
      {busy && phase !== 'booking' ? <span className="sr-only" role="status" aria-live="polite">Working on your delivery request…</span> : null}
    </div>
  );
}
