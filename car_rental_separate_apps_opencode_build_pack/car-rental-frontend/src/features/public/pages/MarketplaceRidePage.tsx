import { useEffect, useMemo, useState } from 'react';
import { mkDateTime, mkMoney } from '@/lib/marketplace-money';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  Check,
  Clock,
  Luggage,
  MapPin,
  Minus,
  Plus,
  Route as RouteIcon,
  ShieldCheck,
  Star,
  Users,
} from 'lucide-react';
import { publicApi } from '../api/publicApi';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import {
  isPortalAuthFailure,
  readPortalCheckoutIdentity,
  usePortalCheckoutIdentity,
} from '@/features/customer-portal/lib/portal-checkout';
import { startMarketplaceTransition } from '../lib/view-transition';
import { saveLastBooking } from '../lib/last-booking';
import { useMarketplaceBase } from '../lib/marketplace-links';
import { MarketplaceMap } from '../components/marketplace/MarketplaceMap';
import { FxIndicativeNote } from '../components/marketplace/FxIndicativeNote';
import { RideDetailSkeleton } from '../components/marketplace/MarketplaceSkeletons';
import type { MarketplaceRide } from '../types/marketplace';
import '../components/marketplace/marketplace.css';

const inr = (n: number) => mkMoney(n);
const GST_PCT = 18;

function formatDateTime(iso?: string): string {
  if (!iso) return 'Departure to be confirmed';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return mkDateTime(
    d,
    {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    },
    iso,
  );
}

/**
 * Public one-way ride detail (Phase 4): approximate route map, stop timeline
 * with breaks and per-stop costs, price breakdown, luggage/extras and a seat
 * booking form.
 */
export function MarketplaceRidePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const basePath = useMarketplaceBase();
  const portalIdentity = usePortalCheckoutIdentity();
  const [ride, setRide] = useState<MarketplaceRide | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [seats, setSeats] = useState(1);
  const [selectedExtras, setSelectedExtras] = useState<string[]>([]);
  const [customer, setCustomer] = useState(() => {
    const identity = readPortalCheckoutIdentity();
    return { name: identity.name || '', phone: identity.phone || '', email: identity.email || '' };
  });
  const [consent, setConsent] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [bookingError, setBookingError] = useState('');
  const [booking, setBooking] = useState<any>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    publicApi
      .getMarketplaceRide(id)
      .then((data) => {
        if (!cancelled) setRide(data);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Ride not found');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [id]);

  useEffect(() => {
    if (!portalIdentity.signedIn) return;
    setCustomer((prev) => ({
      name: prev.name || portalIdentity.name || '',
      phone: prev.phone || portalIdentity.phone || '',
      email: prev.email || portalIdentity.email || '',
    }));
  }, [portalIdentity.signedIn, portalIdentity.name, portalIdentity.phone, portalIdentity.email]);

  const perSeat = useMemo(() => {
    if (!ride) return 0;
    if (Number(ride.totalPerSeat) > 0) return Number(ride.totalPerSeat);
    return (Number(ride.basePrice) || 0) + (ride.stops ?? []).reduce((sum, stop) => sum + (Number(stop.cost) || 0), 0);
  }, [ride]);

  const extrasPerSeat = useMemo(() => {
    if (!ride) return 0;
    return (ride.extras ?? [])
      .filter((extra) => selectedExtras.includes(extra.name))
      .reduce((sum, extra) => sum + (Number(extra.price) || 0), 0);
  }, [ride, selectedExtras]);

  const seatsLeft = ride?.seatsLeft ?? 0;
  const maxSeats = Math.max(1, Math.min(seatsLeft, 10));
  const subtotal = Math.round((perSeat + extrasPerSeat) * seats * 100) / 100;
  const estimateTax = Math.round(subtotal * GST_PCT) / 100;
  const estimateTotal = Math.round((subtotal + estimateTax) * 100) / 100;

  const phoneDigits = customer.phone.replace(/\D/g, '');
  const nameValid = customer.name.trim().length >= 2;
  const phoneValid = /^[6-9]\d{9}$/.test(phoneDigits.slice(-10));

  const toggleExtra = (name: string) =>
    setSelectedExtras((prev) => (prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]));

  const submit = async () => {
    if (!ride) return;
    setAttempted(true);
    if (!nameValid || !phoneValid || !consent) return;
    setSubmitting(true);
    setBookingError('');
    try {
      const payload = {
        seats,
        customer: { name: customer.name.trim(), phone: customer.phone.trim(), email: customer.email.trim() || undefined },
        extras: selectedExtras,
        consent,
      };
      let result: any;
      if (portalIdentity.signedIn) {
        try {
          result = await portalApi.createMarketplaceRideBooking(ride._id, {
            seats: payload.seats,
            customer: payload.customer,
            extras: payload.extras,
            consent: payload.consent,
          });
        } catch (err: any) {
          if (!isPortalAuthFailure(err?.message)) throw err;
          result = await publicApi.bookMarketplaceRide(ride._id, payload);
        }
      } else {
        result = await publicApi.bookMarketplaceRide(ride._id, payload);
      }
      setBooking(result);
      saveLastBooking({ bookingNumber: result?.booking?.bookingNumber, phone: customer.phone });
      setRide((prev) => (prev ? { ...prev, seatsLeft: Math.max(0, prev.seatsLeft - seats) } : prev));
    } catch (e: any) {
      setBookingError(e?.message || 'Could not book those seats');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <RideDetailSkeleton />;

  if (!ride) {
    return (
      <div className="mk-root mx-auto max-w-4xl px-4 pb-16 pt-24 sm:pt-28">
        <div className="rounded-[26px] border border-[#e5dfd3] bg-[#fffdf9] p-10 text-center shadow-[0_24px_60px_-42px_rgba(18,32,28,0.4)]">
          <span aria-hidden className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f4f0e7] text-[#0f5e4f]">
            <RouteIcon size={26} />
          </span>
          <div className="mk-display mt-4 text-lg font-bold text-[#12201c]">Ride not available</div>
          <div className="mt-1 text-xs text-[#77807b]">{error || 'It may have been paused, cancelled or already departed.'}</div>
          <Link to={`${basePath}?mode=oneway`} className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-[#0f5e4f] px-4 py-2 text-xs font-semibold text-white">
            Browse one-way trips
          </Link>
        </div>
      </div>
    );
  }

  const stops = ride.stops ?? [];
  const basePrice = Number(ride.basePrice) || 0;
  const stopsTotal = stops.reduce((sum, stop) => sum + (Number(stop.cost) || 0), 0);
  const start = ride.route?.start || 'Pickup';
  const end = ride.route?.end || 'Drop-off';
  const luggage = ride.luggage ?? {};
  const cancellation = ride.cancellationPolicy ?? {};
  const seller = ride.seller;
  const departed = ride.departureAt ? new Date(ride.departureAt).getTime() <= Date.now() : false;

  return (
    <div className="mk-root mx-auto max-w-6xl px-4 pb-24 pt-24 sm:pt-28 md:px-8 lg:pb-12">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to={`${basePath}?mode=oneway`}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            startMarketplaceTransition(null, (opts) => navigate(`${basePath}?mode=oneway`, opts));
          }}
          className="mk-tap inline-flex items-center gap-1.5 rounded-full border border-[#e2dcd0] bg-[#fffdf9] px-3.5 py-1.5 text-xs font-semibold text-[#0f5e4f] transition hover:border-[#0f5e4f]/40"
        >
          <ArrowLeft size={13} aria-hidden />
          Marketplace
        </Link>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef5f2] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#0f5e4f] ring-1 ring-[#cfe0d9]">
          <RouteIcon size={12} aria-hidden /> One-way ride
        </span>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-7 lg:grid-cols-[minmax(0,1.5fr)_minmax(330px,1fr)] lg:items-start">
        <div>
          <h1 className="mk-display text-[2rem] font-bold leading-[1.08] tracking-[-0.03em] text-[#12201c] md:text-[2.5rem]">
            {ride.title}
          </h1>
          <div className="mk-display mt-2 text-lg font-bold text-[#0f5e4f] md:text-xl" data-testid="ride-route-heading">
            {start} <span aria-hidden>→</span> <span className="sr-only">to</span> {end}
          </div>
          {ride.description && <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#5d6a65]">{ride.description}</p>}

          <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-[#4b5752]">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e5dfd3] bg-[#fffdf9] px-3 py-1.5">
              <CalendarDays size={13} aria-hidden className="text-[#0f5e4f]" />
              {formatDateTime(ride.departureAt)}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e5dfd3] bg-[#fffdf9] px-3 py-1.5">
              <Users size={13} aria-hidden className="text-[#0f5e4f]" />
              {seatsLeft} seat{seatsLeft === 1 ? '' : 's'} left
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e5dfd3] bg-[#fffdf9] px-3 py-1.5">
              <Clock size={13} aria-hidden className="text-[#0f5e4f]" />
              {stops.length} stop{stops.length === 1 ? '' : 's'}
            </span>
            {luggage.allowanceKg ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e5dfd3] bg-[#fffdf9] px-3 py-1.5">
                <Luggage size={13} aria-hidden className="text-[#0f5e4f]" />
                {luggage.allowanceKg} kg luggage
              </span>
            ) : null}
          </div>

          {/* Route map */}
          <div className="mt-5 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-4 shadow-[0_16px_40px_-36px_rgba(18,32,28,0.4)]">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="mk-display text-lg font-bold tracking-tight text-[#12201c]">Route map</h2>
              <span className="text-[10px] font-medium text-[#8b948f]">Approximate city centres · stops listed below</span>
            </div>
            <MarketplaceMap
              groups={[]}
              route={{ from: start, to: end }}
              onPickCity={() => undefined}
              heightClass="h-[280px] sm:h-[340px]"
            />
          </div>

          {/* Timeline */}
          <div className="mt-4 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5 md:p-6">
            <h2 className="mk-display text-lg font-bold tracking-tight text-[#12201c]">Route &amp; stops</h2>
            <ol className="mt-4 space-y-0" aria-label="Route stops and timeline">
              <li className="relative flex gap-3.5 pb-5">
                <span aria-hidden className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#0f5e4f] text-white">
                  <MapPin size={14} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="text-sm font-bold text-[#12201c]">Start · {start}</div>
                    <div className="text-[11px] font-semibold text-[#0f5e4f]">{formatDateTime(ride.departureAt)}</div>
                  </div>
                  <div className="mt-0.5 text-xs text-[#5d6a65]">Board at {start} · base fare {inr(basePrice)} per seat</div>
                </div>
              </li>
              {stops.map((stop, index) => (
                <li key={`${stop.place}-${index}`} className="relative flex gap-3.5 pb-5" data-testid="ride-timeline-stop">
                  <span aria-hidden className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#cfe0d9] bg-[#eef5f2] text-[#0f5e4f]">
                    <span className="text-[11px] font-bold">{index + 1}</span>
                  </span>
                  <div className="min-w-0 flex-1 rounded-2xl border border-[#ebe5da] bg-[#fbf9f4] px-3.5 py-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="text-sm font-bold text-[#12201c]">{stop.place}</div>
                      {stop.arriveAt ? <div className="text-[11px] font-semibold text-[#5d6a65]">Arrives {stop.arriveAt}</div> : null}
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                      {Number(stop.cost) > 0 && (
                        <span className="rounded-full bg-[#eef5f2] px-2 py-0.5 text-[#0f5e4f] ring-1 ring-[#cfe0d9]">
                          +{inr(Number(stop.cost))} per seat
                        </span>
                      )}
                      {Number(stop.breakMinutes) > 0 && (
                        <span className="rounded-full bg-[#fff3dc] px-2 py-0.5 text-[#7a4c08] ring-1 ring-[#ecd2a5]">
                          {stop.breakMinutes} min break
                        </span>
                      )}
                      {stop.note && <span className="rounded-full bg-white px-2 py-0.5 text-[#5d6a65] ring-1 ring-[#e5dfd3]">{stop.note}</span>}
                    </div>
                  </div>
                </li>
              ))}
              <li className="relative flex gap-3.5">
                <span aria-hidden className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#c78d36] text-white">
                  <MapPin size={14} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="text-sm font-bold text-[#12201c]">Destination · {end}</div>
                    <div className="text-[11px] font-semibold text-[#0f5e4f]">{inr(perSeat)} per seat total</div>
                  </div>
                  <div className="mt-0.5 text-xs text-[#5d6a65]">One-way drop-off at {end}</div>
                </div>
              </li>
            </ol>
          </div>

          {/* Price breakdown */}
          <div className="mt-4 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5 md:p-6">
            <h2 className="mk-display text-lg font-bold tracking-tight text-[#12201c]">Fare per seat</h2>
            <ul className="mt-3 space-y-2 text-sm text-[#5d6a65]">
              <li className="flex justify-between gap-2">
                <span>Base fare · {start} → {end}</span>
                <span className="font-semibold text-[#12201c]">{inr(basePrice)}</span>
              </li>
              {stops.map((stop, index) =>
                Number(stop.cost) > 0 ? (
                  <li key={`fare-${stop.place}-${index}`} className="flex justify-between gap-2">
                    <span>Stop fare · {stop.place}</span>
                    <span className="font-semibold text-[#12201c]">+{inr(Number(stop.cost))}</span>
                  </li>
                ) : null,
              )}
              <li className="flex justify-between gap-2 border-t border-[#e5dfd3] pt-2.5 text-base font-bold text-[#12201c]">
                <span>Total per seat</span>
                <span data-testid="ride-total-per-seat" className="mk-display text-xl">
                  {inr(perSeat)}
                </span>
              </li>
              {stopsTotal > 0 && (
                <li className="text-[11px] text-[#8b948f]">
                  Includes {inr(stopsTotal)} in stop fares ({stops.length} stop{stops.length === 1 ? '' : 's'}).
                </li>
              )}
            </ul>
            <FxIndicativeNote className="mt-3" />
            {(ride.extras ?? []).length > 0 && (
              <div className="mt-4 border-t border-[#eee8dc] pt-3">
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Optional extras</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {(ride.extras ?? []).map((extra) => (
                    <span key={extra.name} className="rounded-full border border-[#e5dfd3] bg-[#f7f4ee] px-2.5 py-1 text-[11px] font-semibold text-[#5d6a65]">
                      {extra.name} · +{inr(extra.price)}/seat
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Inclusions */}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-start gap-3 rounded-2xl border border-[#ebe5da] bg-[#fbf9f4] p-4">
              <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#0f5e4f] ring-1 ring-[#e5dfd3]">
                <Luggage size={16} />
              </span>
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">Luggage</div>
                <div className="mt-0.5 text-xs font-bold text-[#12201c]">
                  {luggage.allowanceKg ? `${luggage.allowanceKg} kg per seat` : 'Luggage allowance on request'}
                  {luggage.carryOn ? ' · carry-on included' : ''}
                </div>
                {luggage.note && <div className="mt-0.5 text-[11px] text-[#77807b]">{luggage.note}</div>}
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-2xl border border-[#ebe5da] bg-[#fbf9f4] p-4">
              <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#0f5e4f] ring-1 ring-[#e5dfd3]">
                <ShieldCheck size={16} />
              </span>
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">Cancellation</div>
                <div className="mt-0.5 text-xs font-bold text-[#12201c]">
                  Free until {cancellation.freeHours ?? 24}h before departure
                </div>
                <div className="mt-0.5 text-[11px] text-[#77807b]">
                  Then {cancellation.partialPct ?? 50}% refund until {cancellation.partialHours ?? 6}h before
                </div>
              </div>
            </div>
          </div>

          {seller && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-4">
              <div className="flex items-center gap-3">
                <div className="mk-display flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0f5e4f] text-sm font-bold text-white">
                  {seller.displayName.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Operated by</div>
                  <div className="flex items-center gap-1.5 text-sm font-bold text-[#12201c]">
                    {seller.displayName}
                    <BadgeCheck size={14} aria-hidden className="text-[#0f5e4f]" />
                  </div>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#f0e2c2] bg-[#fff8e9] px-3 py-1 text-xs font-bold text-[#7a4c08]">
                <Star size={13} aria-hidden className="fill-[#d99a2b] text-[#d99a2b]" />
                {seller.rating ? seller.rating.toFixed(1) : 'New'} seller rating
              </span>
            </div>
          )}
        </div>

        {/* Booking rail */}
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="rounded-[22px] border border-[#e5dfd3] bg-[#fffdf9] px-5 py-4 shadow-[0_14px_34px_-28px_rgba(18,32,28,0.4)]">
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Per seat</div>
            <div className="mk-display mt-0.5 text-3xl font-bold tracking-[-0.03em] text-[#12201c]">
              {inr(perSeat)}
              <span className="text-sm font-semibold text-[#8b948f]"> /seat</span>
            </div>
            <div className="mt-1 text-[11px] font-medium text-[#77807b]">
              {start} → {end} · {seatsLeft} seat{seatsLeft === 1 ? '' : 's'} left
            </div>
          </div>

          <div className="mt-3 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5 shadow-[0_24px_60px_-38px_rgba(18,32,28,0.45)]">
            {booking ? (
              <div className="mk-enter text-center" role="status" aria-live="polite">
                <div aria-hidden className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e7f1ed] text-[#0f5e4f] ring-1 ring-[#cfe0d9]">
                  <Check size={25} />
                </div>
                <h2 className="mk-display mt-3 text-lg font-bold tracking-tight text-[#12201c]">Ride seats requested</h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#77807b]">
                  Booking <span className="font-mono font-semibold text-[#12201c]">{booking.booking?.bookingNumber}</span> is{' '}
                  {String(booking.booking?.status || 'Pending').toLowerCase()}. The seller will confirm and contact you for payment and handover.
                </p>
                <div className="mt-4 rounded-xl border border-[#eee8dc] bg-[#fbf9f4] px-3 py-2.5 text-sm font-bold text-[#12201c]">
                  Total {inr(booking.booking?.total ?? booking.total)} · {booking.seats ?? seats} seat{(booking.seats ?? seats) === 1 ? '' : 's'}
                </div>
                <Link
                  to={`/marketplace/booking?bookingNumber=${encodeURIComponent(booking.booking?.bookingNumber || '')}`}
                  className="mk-tap mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-[#0f5e4f] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#0c4f43]"
                >
                  Track booking
                </Link>
                {portalIdentity.signedIn && (
                  <Link
                    to="/customer/marketplace"
                    data-testid="portal-booking-link"
                    className="mk-tap mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-[#cfe0d9] bg-white px-4 py-2.5 text-xs font-bold text-[#0f5e4f] transition hover:bg-[#eef5f2]"
                  >
                    Open in Customer Portal
                  </Link>
                )}
                <p className="mt-2 text-[10px] leading-relaxed text-[#8b948f]">
                  We&apos;ll remember this booking in this tab — see status, driver details and refunds any time.
                </p>
              </div>
            ) : departed || seatsLeft === 0 ? (
              <div role="status" className="text-center">
                <div className="mk-display text-base font-bold text-[#12201c]">
                  {departed ? 'This ride has already departed' : 'All seats are booked'}
                </div>
                <p className="mt-1.5 text-xs text-[#77807b]">
                  Browse other scheduled one-way rides or book a one-way vehicle from the marketplace.
                </p>
                <Link to={`${basePath}?mode=oneway`} className="mt-4 inline-flex rounded-full bg-[#0f5e4f] px-4 py-2 text-xs font-semibold text-white">
                  Find another ride
                </Link>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="mk-display text-lg font-bold tracking-tight text-[#12201c]">Book seats</h2>
                  <span className="rounded-full bg-[#f1ede4] px-2 py-0.5 text-[10px] font-bold text-[#6c746f]">No payment now</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#77807b]">
                  Choose seats and share your contact details. The seller confirms the ride and arranges payment and handover.
                </p>

                <div className="mt-3.5 flex items-center justify-between gap-3 rounded-xl border border-[#ddd6c8] bg-white px-3.5 py-2.5">
                  <span className="text-xs font-semibold text-[#5d6a65]">Seats</span>
                  <span className="flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Decrease seats"
                      disabled={seats <= 1}
                      onClick={() => setSeats((s) => Math.max(1, s - 1))}
                      className="mk-tap flex h-8 w-8 items-center justify-center rounded-full border border-[#e2dcd0] text-[#3d4944] disabled:opacity-35"
                    >
                      <Minus size={14} aria-hidden />
                    </button>
                    <span data-testid="ride-seat-count" className="w-6 text-center text-base font-bold tabular-nums text-[#12201c]">
                      {seats}
                    </span>
                    <button
                      type="button"
                      aria-label="Increase seats"
                      disabled={seats >= maxSeats}
                      onClick={() => setSeats((s) => Math.min(maxSeats, s + 1))}
                      className="mk-tap flex h-8 w-8 items-center justify-center rounded-full border border-[#e2dcd0] text-[#3d4944] disabled:opacity-35"
                    >
                      <Plus size={14} aria-hidden />
                    </button>
                  </span>
                </div>

                {(ride.extras ?? []).length > 0 && (
                  <div className="mt-3">
                    <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Add-ons</div>
                    <div className="mt-1.5 space-y-1.5">
                      {(ride.extras ?? []).map((extra) => (
                        <label key={extra.name} className="flex items-center justify-between gap-2 rounded-xl border border-[#ebe5da] bg-[#fbf9f4] px-3 py-2 text-xs font-medium text-[#3d4944]">
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-[#0f5e4f]"
                              checked={selectedExtras.includes(extra.name)}
                              onChange={() => toggleExtra(extra.name)}
                            />
                            {extra.name}
                          </span>
                          <span className="font-bold text-[#12201c]">+{inr(extra.price)}/seat</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mt-3 space-y-2">
                  {portalIdentity.signedIn && (
                    <div
                      data-testid="portal-booking-hint"
                      className="rounded-xl border border-[#cfe0d9] bg-[#eef5f2] px-3 py-2 text-[11px] font-medium text-[#0b4b40]"
                    >
                      Signed in as <strong>{portalIdentity.display || customer.name || customer.phone}</strong> — this ride
                      booking will appear in your Customer Portal.
                    </div>
                  )}
                  <input
                    aria-label="Your name"
                    autoComplete="name"
                    aria-invalid={attempted && !nameValid}
                    className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#12201c] outline-none transition placeholder:text-[#9aa39f] focus:border-[#0f5e4f] focus:ring-4 focus:ring-[#0f5e4f]/10 ${attempted && !nameValid ? 'border-rose-400' : 'border-[#ddd6c8]'}`}
                    placeholder="Your name"
                    value={customer.name}
                    onChange={(e) => setCustomer({ ...customer, name: e.target.value })}
                  />
                  {attempted && !nameValid && <p role="alert" className="text-[10px] font-medium text-rose-600">Enter your full name.</p>}
                  <input
                    type="tel"
                    inputMode="tel"
                    aria-label="Mobile number"
                    autoComplete="tel"
                    aria-invalid={attempted && !phoneValid}
                    className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#12201c] outline-none transition placeholder:text-[#9aa39f] focus:border-[#0f5e4f] focus:ring-4 focus:ring-[#0f5e4f]/10 ${attempted && !phoneValid ? 'border-rose-400' : 'border-[#ddd6c8]'}`}
                    placeholder="Mobile number"
                    value={customer.phone}
                    onChange={(e) => setCustomer({ ...customer, phone: e.target.value })}
                  />
                  {attempted && !phoneValid && <p role="alert" className="text-[10px] font-medium text-rose-600">Enter a valid Indian mobile number.</p>}
                  <input
                    type="email"
                    inputMode="email"
                    aria-label="Email (optional)"
                    autoComplete="email"
                    className="w-full rounded-xl border border-[#ddd6c8] bg-white px-3.5 py-2.5 text-sm text-[#12201c] outline-none transition placeholder:text-[#9aa39f] focus:border-[#0f5e4f] focus:ring-4 focus:ring-[#0f5e4f]/10"
                    placeholder="Email (optional)"
                    value={customer.email}
                    onChange={(e) => setCustomer({ ...customer, email: e.target.value })}
                  />
                  <label className="flex items-start gap-2 text-[11px] leading-relaxed text-[#5d6a65]">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-[#0f5e4f]"
                      checked={consent}
                      aria-invalid={attempted && !consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    I agree to the privacy notice and the seller&apos;s ride terms.
                  </label>
                  {attempted && !consent && <p role="alert" className="text-[10px] font-medium text-rose-600">Please accept the privacy notice and ride terms.</p>}
                </div>

                <div className="mt-3.5 rounded-2xl border border-[#e9e3d8] bg-[#fbf9f4] p-3.5 text-xs text-[#5d6a65]">
                  <div className="flex justify-between gap-2">
                    <span>
                      {inr(perSeat + extrasPerSeat)} × {seats} seat{seats === 1 ? '' : 's'}
                    </span>
                    <span className="font-semibold text-[#25332e]">{inr(subtotal)}</span>
                  </div>
                  <div className="mt-1 flex justify-between gap-2">
                    <span>GST ({GST_PCT}%)</span>
                    <span className="font-semibold text-[#25332e]">{inr(estimateTax)}</span>
                  </div>
                  <div className="mk-display mt-2 flex justify-between gap-2 border-t border-[#e2dcd0] pt-2 text-base font-bold text-[#12201c]">
                    <span>Estimated total</span>
                    <span>{inr(estimateTotal)}</span>
                  </div>
                </div>

                {bookingError && (
                  <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
                    {bookingError}
                  </div>
                )}

                <button
                  type="button"
                  onClick={submit}
                  disabled={submitting}
                  aria-busy={submitting}
                  className="mk-tap mt-3.5 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f5e4f] px-4 py-3 text-sm font-bold text-white shadow-[0_16px_30px_-18px_rgba(15,94,79,0.85)] transition hover:bg-[#0b4b40] disabled:opacity-50"
                >
                  {submitting ? 'Requesting...' : 'Request seats'}
                </button>
                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[#eee8dc] pt-3.5 text-[10px] font-semibold text-[#5d6a65]">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck size={13} aria-hidden className="shrink-0 text-[#0f5e4f]" />
                    Verified operator
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays size={13} aria-hidden className="shrink-0 text-[#0f5e4f]" />
                    Free cancellation {cancellation.freeHours ?? 24}h
                  </span>
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
