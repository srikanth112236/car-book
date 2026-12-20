import { useEffect, useMemo, useRef, useState } from 'react';
import { mkMoney, mkMoneyPlain } from '@/lib/marketplace-money';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  BadgeCheck,
  Bike,
  Bus,
  BusFront,
  CalendarDays,
  CarFront,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Construction,
  Container,
  FileText,
  Fuel,
  Gauge,
  Heart,
  MapPin,
  MapPinned,
  Maximize2,
  Ruler,
  Snowflake,
  Wallet,
  Route,
  Settings2,
  Share2,
  ShieldCheck,
  Star,
  Tractor,
  Truck,
  UserRound,
  Users,
  Weight,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { publicApi } from '../api/publicApi';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import {
  isPortalAuthFailure,
  readPortalCheckoutIdentity,
  usePortalCheckoutIdentity,
} from '@/features/customer-portal/lib/portal-checkout';
import { getPrefetchedListing, isFullListingCached, primeListing } from '../api/listing-prefetch';
import { Accordion, CalendarPopover, CountUp } from '../components/marketplace/ui-kit';
import { useModalFocus } from '../hooks/useModalFocus';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { startMarketplaceTransition } from '../lib/view-transition';
import { ASSET_SPEC_CLASSES, formatSpecValue, type AssetSpecField } from '../lib/asset-specs';
import { rateOptions } from '../lib/rental-pricing';
import { saveRecentBooking } from '../lib/recent-bookings';
import { saveLastBooking } from '../lib/last-booking';
import { useMarketplaceBase } from '../lib/marketplace-links';
import { BottomSheet } from '../components/marketplace/BottomSheet';
import { AvailabilityHeatmap } from '../components/marketplace/AvailabilityHeatmap';
import { FxIndicativeNote } from '../components/marketplace/FxIndicativeNote';
import { TripDetailsFields } from '../components/marketplace/TripDetailsFields';
import { ListingDetailSkeleton } from '../components/marketplace/MarketplaceSkeletons';
import type { MarketplaceListingDetail, MarketplaceQuote } from '../types/marketplace';
import { TRUST_FLAG_LABELS as FLAG_LABEL } from '../lib/trust-readiness';
import '../components/marketplace/marketplace.css';

const isVideo = (url?: string) => Boolean(url && /\.(mp4|webm|mov)(\?|$)/i.test(url));

const SPEC_ICONS: Record<string, React.ComponentType<any>> = {
  seats: Users,
  fuelType: Fuel,
  transmission: Settings2,
  engineCc: Gauge,
  helmetIncluded: ShieldCheck,
  bodyType: Truck,
  ac: Snowflake,
  tonnage: Weight,
  capacityTons: Weight,
  maxLiftTons: Weight,
  axles: Ruler,
  bucketCapacity: Ruler,
  maxLiftHeight: Ruler,
  boomLength: Ruler,
  operatorIncluded: Wrench,
  attachment: Wrench,
  powerRating: Gauge,
  trailerType: Container,
  craneType: Construction,
};

const ASSET_ICONS: Record<string, React.ComponentType<any>> = {
  car: CarFront,
  bike: Bike,
  threeWheeler: Tractor,
  tempo: Bus,
  bus: BusFront,
  truck: Truck,
  trailer: Container,
  jcb: Tractor,
  crane: Construction,
  equipment: Wrench,
};

function AssetIcon({ assetClass, size = 20, className }: { assetClass: string; size?: number; className?: string }) {
  const Icon = ASSET_ICONS[assetClass] ?? CarFront;
  return <Icon size={size} strokeWidth={1.75} className={className} aria-hidden />;
}

const ASSET_LABEL: Record<string, string> = {
  car: 'Car', bike: 'Bike / scooter', threeWheeler: 'Auto / 3W', tempo: 'Tempo', bus: 'Bus / coach', truck: 'Truck', trailer: 'Trailer', jcb: 'JCB', crane: 'Crane', equipment: 'Equipment',
};

const inr = (n: number) => mkMoney(n);

export function MarketplaceListingPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const basePath = useMarketplaceBase();
  const portalIdentity = usePortalCheckoutIdentity();
  const bookingRef = useRef<HTMLElement | null>(null);
  const vtArrive = Boolean((location.state as any)?.vt);
  const [vtActive, setVtActive] = useState(vtArrive);
  const [scrolled, setScrolled] = useState(false);
  const lightboxRef = useRef<HTMLDivElement>(null);
  const sellerRef = useRef<HTMLElement>(null);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const [sellerOpen, setSellerOpen] = useState(false);
  const [bookSheetOpen, setBookSheetOpen] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [listing, setListing] = useState<MarketplaceListingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const [quote, setQuote] = useState<MarketplaceQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [customer, setCustomer] = useState(() => {
    const identity = readPortalCheckoutIdentity();
    return { name: identity.name || '', phone: identity.phone || '', email: identity.email || '' };
  });
  const [tripDetails, setTripDetails] = useState<Record<string, any>>({});
  const [consent, setConsent] = useState(false);
  const [booking, setBooking] = useState<any>(null);
  const [bookingError, setBookingError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [oneWay, setOneWay] = useState(false);
  const [dropOff, setDropOff] = useState('');
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [heroSlide, setHeroSlide] = useState(0);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  useModalFocus(!!lightbox, () => setLightbox(null), lightboxRef);
  useModalFocus(sellerOpen, () => setSellerOpen(false), sellerRef);

  useEffect(() => {
    try {
      setSaved(localStorage.getItem(`mk-saved-${id}`) === '1');
    } catch {
      setSaved(false);
    }
  }, [id]);

  // Signed-in customers get their portal identity prefilled so one account
  // books any vehicle class and the booking appears in /customer/marketplace.
  useEffect(() => {
    if (!portalIdentity.signedIn) return;
    setCustomer((prev) => ({
      name: prev.name || portalIdentity.name || '',
      phone: prev.phone || portalIdentity.phone || '',
      email: prev.email || portalIdentity.email || '',
    }));
  }, [portalIdentity.signedIn, portalIdentity.name, portalIdentity.phone, portalIdentity.email]);

  const toggleSaved = () => {
    setSaved((prev) => {
      const next = !prev;
      try {
        if (next) localStorage.setItem(`mk-saved-${id}`, '1');
        else localStorage.removeItem(`mk-saved-${id}`);
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  };

  const shareListing = async () => {
    try {
      await navigator.clipboard?.writeText(window.location.href);
    } catch {
      /* clipboard unavailable */
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  // Shared-element names only live while the enter transition is running; a
  // permanent name would clash with the next card → detail transition. Runs on
  // id too so similar-listing → similar-listing navigations re-arm the names.
  useEffect(() => {
    if (!vtArrive) {
      setVtActive(false);
      return;
    }
    setVtActive(true);
    const timer = window.setTimeout(() => setVtActive(false), 750);
    return () => window.clearTimeout(timer);
  }, [id, vtArrive]);

  // A new listing starts at the top (similar-listing navigation keeps the
  // component mounted and would otherwise keep the old scroll offset).
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    const cached = getPrefetchedListing(id);
    const cachedFull = isFullListingCached(id);
    if (cached) {
      setListing(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    if (!cachedFull) {
      publicApi
        .getMarketplaceListing(id)
        .then((data) => {
          if (!cancelled) {
            setListing(data);
            setLoading(false);
          }
        })
        .catch((e: any) => {
          if (!cancelled) {
            if (!cached) setError(e?.message || 'Listing not found');
            setLoading(false);
          }
        });
    } else {
      setLoading(false);
    }
    const onScroll = () => setScrolled(window.scrollY > 260);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelled = true;
      window.removeEventListener('scroll', onScroll);
    };
  }, [id]);

  /** Blocked day keys for the next 30 days (blocked dates + booked ranges). */
  const unavailable = useMemo(() => {
    const set = new Set<string>((listing as any)?.availability?.blockedDates ?? []);
    for (const busy of (listing as any)?.availability?.booked ?? []) {
      const from = new Date(busy.from);
      const to = new Date(busy.to);
      for (let d = new Date(from); d < to; d = new Date(d.getTime() + 86_400_000)) set.add(d.toISOString().slice(0, 10));
    }
    // Extend the heatmap 2 months: days past the 30-day server window stay optimistic.
    return [...set];
  }, [listing]);

  const gallery = useMemo(() => {
    const images = (listing?.images ?? []).filter(Boolean);
    return images.length ? images : listing?.mainImage ? [listing.mainImage] : [];
  }, [listing]);

  // Keyboard lightbox controls: Esc closes, arrows move between photos.
  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null);
      if (e.key === 'ArrowRight') {
        const next = (heroSlide + 1) % Math.max(1, gallery.length);
        if (gallery[next]) { setHeroSlide(next); setLightbox(gallery[next]); }
      }
      if (e.key === 'ArrowLeft') {
        const next = (heroSlide - 1 + gallery.length) % Math.max(1, gallery.length);
        if (gallery[next]) { setHeroSlide(next); setLightbox(gallery[next]); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, heroSlide, gallery]);

  const getQuote = async () => {
    if (!range.from || !range.to) {
      setError('Pick both dates to see the price');
      return;
    }
    setQuoting(true);
    setError('');
    setQuote(null);
    try {
      setQuote(await publicApi.quoteMarketplace({ listingId: id, from: range.from, to: range.to, oneWay: oneWay || undefined, dropOff: oneWay ? dropOff || undefined : undefined }));
    } catch (e: any) {
      setError(e?.message || 'Could not price those dates');
    } finally {
      setQuoting(false);
    }
  };

  const book = async () => {
    if (!quote) return;
    setSubmitting(true);
    setBookingError('');
    try {
      const cls = listing?.assetClass || 'car';
      const siteDefault = String(
        listing?.location?.address || listing?.location?.area || listing?.location?.city || 'Pickup location',
      );
      const tripDetailsPayload: Record<string, any> = {};
      if (cls === 'truck') {
        tripDetailsPayload.consignor = String(tripDetails.consignor ?? customer.name).trim() || customer.name.trim();
        tripDetailsPayload.consignee = String(tripDetails.consignee ?? customer.name).trim() || customer.name.trim();
        tripDetailsPayload.loadType = String(tripDetails.loadType ?? 'General goods').trim() || 'General goods';
      }
      if (cls === 'bus') {
        const names = String(tripDetails.manifestText ?? customer.name)
          .split(/\r?\n/)
          .map((name) => name.trim())
          .filter(Boolean);
        tripDetailsPayload.manifest = (names.length ? names : [customer.name.trim()]).map((name) => ({
          name,
          phone: customer.phone.trim(),
        }));
      }
      if (['jcb', 'crane', 'equipment'].includes(cls)) {
        tripDetailsPayload.site = String(tripDetails.site ?? siteDefault).trim() || siteDefault;
      }
      const hasTripDetails = Object.keys(tripDetailsPayload).length > 0;
      const payload = {
        quoteToken: quote.quoteToken,
        customer: { name: customer.name.trim(), phone: customer.phone.trim(), email: customer.email.trim() || undefined },
        consent,
        ...(hasTripDetails ? { tripDetails: tripDetailsPayload } : {}),
      };
      let result: any;
      if (portalIdentity.signedIn) {
        try {
          result = await portalApi.createMarketplaceBooking({
            quoteToken: quote.quoteToken,
            consent,
            customer: payload.customer,
            ...(hasTripDetails ? { tripDetails: tripDetailsPayload } : {}),
          });
        } catch (err: any) {
          if (!isPortalAuthFailure(err?.message)) throw err;
          result = await publicApi.bookMarketplace(payload);
        }
      } else {
        result = await publicApi.bookMarketplace(payload);
      }
      setBooking(result);
      saveLastBooking({ bookingNumber: result?.booking?.bookingNumber, phone: customer.phone });
      // Spotlight memory: lets the marketplace search offer "Book again".
      saveRecentBooking({
        listingId: id,
        title: listing?.title || 'Marketplace booking',
        bookingNumber: result?.booking?.bookingNumber,
        date: range.from || undefined,
        city: listing?.location?.city,
      });
    } catch (e: any) {
      setBookingError(e?.message || 'Could not create the booking');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) return <ListingDetailSkeleton />;

  if (!listing) {
    return (
      <div className="mk-root mx-auto max-w-4xl px-4 pb-16 pt-24 sm:pt-28">
        <div className="rounded-[26px] border border-[#e5dfd3] bg-[#fffdf9] p-10 text-center shadow-[0_24px_60px_-42px_rgba(18,32,28,0.4)]">
          <span aria-hidden className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f4f0e7] text-[#0f5e4f]">
            <CarFront size={26} />
          </span>
          <div className="mk-display mt-4 text-lg font-bold text-[#12201c]">Listing not available</div>
          <div className="mt-1 text-xs text-[#77807b]">{error || 'It may have been paused or removed.'}</div>
          <Link to={basePath} className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-[#0f5e4f] px-4 py-2 text-xs font-semibold text-white">
            Back to marketplace
          </Link>
        </div>
      </div>
    );
  }

  const specs = (listing as any).specs ?? {};
  const policies = (listing as any).policies ?? {};
  const similar = (listing as any).similar ?? [];
  const classSpecFields: AssetSpecField[] = (
    Array.isArray((listing as any).specFields) && (listing as any).specFields.length
      ? (listing as any).specFields
      : ASSET_SPEC_CLASSES[listing.assetClass]?.fields ?? []
  ) as AssetSpecField[];
  const legacyVehicleValue = (key: string) =>
    key === 'seats' ? specs.seats : key === 'fuelType' ? specs.fuelType : key === 'transmission' ? specs.transmission : undefined;
  const classSpecCards = classSpecFields
    .map((field) => {
      const raw = specs[field.key] ?? legacyVehicleValue(field.key);
      if (raw === undefined || raw === null || raw === '') return null;
      return {
        key: field.key,
        icon: SPEC_ICONS[field.key] ?? Wrench,
        label: field.label,
        value: formatSpecValue(field, raw),
      };
    })
    .filter(Boolean) as Array<{ key: string; icon: React.ComponentType<any>; label: string; value: string }>;
  const heroImage = gallery[heroSlide] || gallery[0];
  const deposit = policies.depositAmount ?? listing.depositAmount ?? 0;
  const rateOpts = rateOptions(listing.ratePlan);
  const hasHourlyRate = Number(listing.ratePlan?.hourlyRate || 0) > 0;
  const siteDefault = String(
    listing.location?.address || listing.location?.area || listing.location?.city || 'Pickup location',
  );
  const phoneDigits = customer.phone.replace(/\D/g, '');
  const nameValid = customer.name.trim().length >= 2;
  const phoneValid = /^[6-9]\d{9}$/.test(phoneDigits.slice(-10));
  const requestBooking = () => {
    if (!consent || !nameValid || !phoneValid) {
      setAttempted(true);
      return;
    }
    void book();
  };

  const openBooking = () => {
    if (isDesktop) bookingRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    else setBookSheetOpen(true);
  };

  const bookingPanel = (
    <>
          <div className="mb-3 flex items-end justify-between gap-3 rounded-[22px] border border-[#e5dfd3] bg-[#fffdf9] px-5 py-4 shadow-[0_14px_34px_-28px_rgba(18,32,28,0.4)]">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">From</div>
              <div className="mk-display mt-0.5 text-3xl font-bold tracking-[-0.03em] text-[#12201c]">
                {listing.ratePlan?.dailyRate
                  ? <>{mkMoney(listing.ratePlan.dailyRate)}<span className="text-sm font-semibold text-[#8b948f]"> /day</span></>
                  : listing.ratePlan?.hourlyRate
                    ? <>{mkMoney(listing.ratePlan.hourlyRate)}<span className="text-sm font-semibold text-[#8b948f]"> /hour</span></>
                    : 'Rate on request'}
              </div>
              {deposit > 0 && <div className="mt-1 text-[11px] font-medium text-[#77807b]">+ {inr(deposit)} refundable deposit</div>}
              <FxIndicativeNote className="mt-2" />
              {rateOpts.length > 0 && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5" aria-label="Available rates">
                  {rateOpts.map((opt) => (
                    <span
                      key={opt.mode}
                      data-rate-mode={opt.mode}
                      data-cheapest={opt.cheapest ? 'true' : undefined}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                        opt.cheapest
                          ? 'bg-[#e7f1ed] text-[#0f5e4f] ring-1 ring-[#cfe0d9]'
                          : 'bg-[#f4f0e8] text-[#6c746f]'
                      }`}
                    >
                      {opt.label}
                      {opt.cheapest && <span className="text-[9px] font-semibold uppercase tracking-wide">best</span>}
                    </span>
                  ))}
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] font-semibold text-[#6c7a75]">
                <span className="inline-flex items-center gap-1">
                  <Clock size={11} aria-hidden className="text-[#0f5e4f]" />
                  Min {policies.minDuration ?? 1} day{(policies.minDuration ?? 1) === 1 ? '' : 's'}
                </span>
                <span aria-hidden className="h-1 w-1 rounded-full bg-[#c8cec9]" />
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck size={11} aria-hidden className="text-[#0f5e4f]" />
                  Free cancellation {policies.cancellation?.freeHours ?? 48}h
                </span>
              </div>
            </div>
            {listing.instantBook && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#fff3dc] px-2.5 py-1 text-[10px] font-bold text-[#7a4c08] ring-1 ring-[#ecd2a5]">
                <span className="sr-only">⚡ </span>
                <Zap size={11} aria-hidden className="fill-[#d99a2b] text-[#b7791f]" />
                Instant book
              </span>
            )}
          </div>
          <div className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5 shadow-[0_24px_60px_-38px_rgba(18,32,28,0.45)]">
            {booking ? (
              <div className="mk-enter text-center" role="status" aria-live="polite">
                <div
                  aria-hidden
                  className={`mx-auto flex h-14 w-14 items-center justify-center rounded-2xl ${
                    booking.booking?.status === 'Confirmed'
                      ? 'bg-[#fff3dc] text-[#b7791f] ring-1 ring-[#ecd2a5]'
                      : 'bg-[#e7f1ed] text-[#0f5e4f] ring-1 ring-[#cfe0d9]'
                  }`}
                >
                  {booking.booking?.status === 'Confirmed' ? (
                    <Zap size={25} className="fill-[#d99a2b]" />
                  ) : (
                    <Check size={25} />
                  )}
                </div>
                <h2 className="mk-display mt-3 text-lg font-bold tracking-tight text-[#12201c]">
                  {booking.booking?.status === 'Confirmed' ? 'Instant book confirmed' : 'Booking requested'}
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#77807b]">
                  Booking <span className="font-mono font-semibold text-[#12201c]">{booking.booking?.bookingNumber}</span> is{' '}
                  {String(booking.booking?.status || 'Pending').toLowerCase()}.{' '}
                  {booking.booking?.status === 'Confirmed'
                    ? 'The seller will contact you for payment and handover.'
                    : 'The seller will confirm it and contact you for payment and handover.'}
                </p>
                <div className="mt-4 rounded-xl border border-[#eee8dc] bg-[#fbf9f4] px-3 py-2.5 text-sm font-bold text-[#12201c]">Total {inr(booking.booking?.total)}</div>
                {booking.booking?.deposit ? <div className="mt-1 text-[11px] text-[#77807b]">Refundable deposit {inr(booking.booking.deposit)}</div> : null}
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
                    Open Customer Portal
                  </Link>
                )}
                <p className="mt-2 text-[10px] leading-relaxed text-[#8b948f]">
                  We&apos;ll remember this booking in this tab — open tracking to see status, contact details and refunds.
                </p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="mk-display text-lg font-bold tracking-tight text-[#12201c]">Check price &amp; book</h2>
                  <span className="rounded-full bg-[#f1ede4] px-2 py-0.5 text-[10px] font-bold text-[#6c746f]">No payment now</span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[#77807b]">
                  Choose dates for an upfront quote. The seller arranges payment and handover after confirmation.
                </p>
                {portalIdentity.signedIn && (
                  <div
                    data-testid="portal-booking-hint"
                    className="mt-3 rounded-xl border border-[#cfe0d9] bg-[#eef5f2] px-3 py-2 text-[11px] font-medium text-[#0b4b40]"
                  >
                    Signed in as <strong>{portalIdentity.display || customer.name || customer.phone}</strong> — checkout is
                    prefilled and this booking will appear in your Customer Portal.
                  </div>
                )}
                <div className="mt-3.5">
                  <CalendarPopover
                    from={range.from}
                    to={range.to}
                    blockedDates={unavailable}
                    onChange={(next) => { setRange(next); setQuote(null); }}
                  />
                </div>

                <div className="mt-3 flex flex-wrap gap-2 text-[11px]">
                  {listing.oneWay?.enabled ? (
                    <>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={oneWay}
                        onClick={() => { setOneWay(!oneWay); setQuote(null); }}
                        className={`mk-tap flex items-center gap-2 rounded-full border px-3 py-1.5 font-semibold transition ${
                          oneWay ? 'border-[#0f5e4f] bg-[#edf4f1] text-[#0b4b40]' : 'border-[#e2dcd0] bg-white text-[#55625d] hover:border-[#0f5e4f]/40'
                        }`}
                      >
                        <span aria-hidden className={`relative inline-block h-3.5 w-6 rounded-full transition-colors ${oneWay ? 'bg-[#0f5e4f]' : 'bg-[#d5d0c5]'}`}>
                          <span className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white shadow transition-all ${oneWay ? 'left-3' : 'left-0.5'}`} />
                        </span>
                        One-way{listing.oneWay.flatFee ? ` (+${mkMoneyPlain(listing.oneWay.flatFee)})` : ''}
                      </button>
                      {oneWay && (
                        <input
                          type="text"
                          aria-label="Drop-off city"
                          autoComplete="off"
                          className="min-h-9 rounded-full border border-[#ddd6c8] bg-white px-3 py-1 text-[11px] text-[#25332e] outline-none placeholder:text-[#9aa39f] focus:border-[#0f5e4f]"
                          placeholder="Drop-off city"
                          value={dropOff}
                          onChange={(e) => { setDropOff(e.target.value); setQuote(null); }}
                        />
                      )}
                    </>
                  ) : (
                    <span className="cursor-not-allowed rounded-full border border-[#e7e1d6] bg-[#faf8f3] px-2.5 py-1 text-[#9aa39f]" title="This seller does not allow one-way rentals">One-way not offered</span>
                  )}
                  <span className="cursor-not-allowed rounded-full border border-[#e7e1d6] bg-[#faf8f3] px-2.5 py-1 text-[#9aa39f]" title="Pooling arrives in P4">Join a pool (soon)</span>
                </div>

                <button
                  type="button"
                  onClick={getQuote}
                  disabled={quoting}
                  aria-busy={quoting}
                  className="mk-tap mt-3.5 flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f5e4f] px-4 py-3 text-sm font-bold text-white shadow-[0_16px_30px_-18px_rgba(15,94,79,0.85)] transition hover:bg-[#0b4b40] disabled:opacity-50"
                >
                  {quoting ? 'Pricing...' : 'Get price'}
                </button>

                {error && (
                  <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
                    {error}
                  </div>
                )}

                {quote && (
                  <div className="mk-enter mt-4 rounded-2xl border border-[#e9e3d8] bg-[#fbf9f4] p-4">
                    <div role="status" aria-live="polite" className="sr-only">
                      Quote total {inr(quote.total)}, including GST {inr(quote.tax)}
                    </div>
                    <ul className="space-y-1.5 text-xs text-[#5d6a65]">
                      {quote.lineItems.map((line) => (
                        <li key={line.label} className="flex justify-between gap-2"><span>{line.label}</span><span className="font-medium text-[#25332e]">{inr(line.amount)}</span></li>
                      ))}
                      <li className="flex justify-between gap-2"><span>GST ({quote.taxPercent}%)</span><span className="font-medium text-[#25332e]">{inr(quote.tax)}</span></li>
                      <li className="mk-display mt-2 flex justify-between gap-2 border-t border-[#e2dcd0] pt-2.5 text-lg font-bold tracking-tight text-[#12201c]"><span>Total</span><span aria-hidden><CountUp value={quote.total} /></span></li>
                      {quote.deposit ? <li className="flex justify-between gap-2 text-[#77807b]"><span>Refundable deposit</span><span>{inr(quote.deposit)}</span></li> : null}
                    </ul>

                    <div className="mt-4 space-y-2">
                      <input
                        aria-label="Your name"
                        autoComplete="name"
                        aria-invalid={attempted && !nameValid}
                        aria-describedby={attempted && !nameValid ? 'mk-name-error' : undefined}
                        className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#12201c] outline-none transition placeholder:text-[#9aa39f] focus:border-[#0f5e4f] focus:ring-4 focus:ring-[#0f5e4f]/10 ${attempted && !nameValid ? 'border-rose-400' : 'border-[#ddd6c8]'}`}
                        placeholder="Your name"
                        value={customer.name}
                        onChange={(e) => setCustomer({ ...customer, name: e.target.value })}
                      />
                      {attempted && !nameValid && <p id="mk-name-error" role="alert" className="text-[10px] font-medium text-rose-600">Enter your full name.</p>}
                      <input
                        type="tel"
                        inputMode="tel"
                        aria-label="Mobile number"
                        autoComplete="tel"
                        aria-invalid={attempted && !phoneValid}
                        aria-describedby={attempted && !phoneValid ? 'mk-phone-error' : undefined}
                        className={`w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm text-[#12201c] outline-none transition placeholder:text-[#9aa39f] focus:border-[#0f5e4f] focus:ring-4 focus:ring-[#0f5e4f]/10 ${attempted && !phoneValid ? 'border-rose-400' : 'border-[#ddd6c8]'}`}
                        placeholder="Mobile number"
                        value={customer.phone}
                        onChange={(e) => setCustomer({ ...customer, phone: e.target.value })}
                      />
                      {attempted && !phoneValid && <p id="mk-phone-error" role="alert" className="text-[10px] font-medium text-rose-600">Enter a valid Indian mobile number.</p>}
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
                      <TripDetailsFields assetClass={listing.assetClass} customerName={customer.name} customerPhone={customer.phone} siteDefault={siteDefault} details={tripDetails} onChange={setTripDetails} />
                      <label className="flex items-start gap-2 text-[11px] leading-relaxed text-[#5d6a65]">
                        <input
                          type="checkbox"
                          aria-invalid={attempted && !consent}
                          aria-describedby={attempted && !consent ? 'mk-consent-error' : undefined}
                          className="mt-0.5 h-4 w-4 accent-[#0f5e4f]"
                          checked={consent}
                          onChange={(e) => setConsent(e.target.checked)}
                        />
                        I agree to the privacy notice and the seller&apos;s rental terms.
                      </label>
                      {attempted && !consent && <p id="mk-consent-error" role="alert" className="text-[10px] font-medium text-rose-600">Please accept the privacy notice and rental terms.</p>}
                      {listing.instantBook && (
                        <p className="rounded-xl border border-[#ecd2a5] bg-[#fff8ea] px-3 py-2 text-[11px] font-medium leading-relaxed text-[#7a4c08]">
                          ⚡ Instant book — this booking is confirmed immediately. The seller will contact you for payment and handover.
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={requestBooking}
                        disabled={submitting}
                        aria-busy={submitting}
                        className="mk-tap w-full rounded-xl bg-[#12201c] px-4 py-2.5 text-sm font-bold text-white shadow-[0_12px_24px_-16px_rgba(18,32,28,0.9)] transition hover:bg-[#0f5e4f] disabled:opacity-50"
                      >
                        {submitting
                          ? listing.instantBook
                            ? 'Confirming...'
                            : 'Requesting...'
                          : listing.instantBook
                            ? '⚡ Confirm instant booking'
                            : 'Request booking'}
                      </button>
                      {bookingError && (
                        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
                          {bookingError}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[#eee8dc] pt-3.5 text-[10px] font-semibold text-[#5d6a65]">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck size={13} aria-hidden className="shrink-0 text-[#0f5e4f]" />
                    Verified seller
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays size={13} aria-hidden className="shrink-0 text-[#0f5e4f]" />
                    Free cancellation {policies.cancellation?.freeHours ?? 48}h
                  </span>
                </div>
              </>
            )}
          </div>
    </>
  );

  return (
    <div className="mk-root mx-auto max-w-7xl px-4 pb-28 pt-24 sm:pt-28 md:px-8 lg:pb-12">
      {scrolled && (
        <div className="fixed inset-x-0 top-[72px] z-40 border-b border-[#e5dfd3] bg-[#fffdf9]/92 shadow-[0_8px_24px_-20px_rgba(18,32,28,0.35)] backdrop-blur-xl md:top-[76px]">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2.5 md:px-8">
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-[#12201c]">{listing.title}</div>
              <div className="text-[11px] text-[#8b948f]">{listing.location?.city || ''} · {specs.assetClassLabel ?? listing.assetClass}</div>
            </div>
            <div className="flex items-center gap-3">
              <div className="mk-display text-base font-bold text-[#12201c]">
                {listing.ratePlan?.dailyRate ? `${mkMoney(listing.ratePlan.dailyRate)}/day` : 'Rate on request'}
              </div>
              <button type="button" onClick={openBooking} aria-haspopup="dialog" className="mk-tap rounded-full bg-[#0f5e4f] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#0b4b40]">
                Book now
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          to={basePath}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            startMarketplaceTransition(null, (opts) => navigate(basePath, opts));
          }}
          className="mk-tap inline-flex items-center rounded-full border border-[#e2dcd0] bg-[#fffdf9] px-3.5 py-1.5 text-xs font-semibold text-[#0f5e4f] transition hover:border-[#0f5e4f]/40"
        >
          ← Marketplace
        </Link>
        <div className="flex items-center gap-2">
          {copied && (
            <span role="status" className="mr-1 text-[11px] font-semibold text-[#0f5e4f]">
              Link copied
            </span>
          )}
          <button
            type="button"
            onClick={toggleSaved}
            aria-pressed={saved}
            className={`mk-tap inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
              saved
                ? 'border-[#0f5e4f] bg-[#edf4f1] text-[#0f5e4f]'
                : 'border-[#e2dcd0] bg-[#fffdf9] text-[#4b5752] hover:border-[#0f5e4f]/40 hover:text-[#12201c]'
            }`}
          >
            <Heart size={14} aria-hidden className={saved ? 'fill-[#0f5e4f]' : ''} />
            {saved ? 'Saved' : 'Save'}
          </button>
          <button
            type="button"
            onClick={shareListing}
            className="mk-tap inline-flex items-center gap-1.5 rounded-full border border-[#e2dcd0] bg-[#fffdf9] px-3.5 py-1.5 text-xs font-semibold text-[#4b5752] transition hover:border-[#0f5e4f]/40 hover:text-[#12201c]"
          >
            <Share2 size={14} aria-hidden />
            Share
          </button>
        </div>
      </div>

      {/* Mobile sticky book bar (P8.3) */}
      <div className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t border-[#e5dfd3] bg-[#fffdf9]/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-12px_30px_-24px_rgba(18,32,28,0.4)] backdrop-blur-xl lg:hidden">
        <div>
          <div className="mk-display text-base font-bold text-[#12201c]">
            {listing.ratePlan?.dailyRate ? `${mkMoney(listing.ratePlan.dailyRate)}/day` : listing.ratePlan?.hourlyRate ? `${mkMoney(listing.ratePlan.hourlyRate)}/hour` : 'Rate on request'}
          </div>
          <div className="flex items-center gap-1.5 text-[10px] text-[#77807b]">
            <span>{listing.instantBook ? '⚡ Confirms instantly' : 'Check dates & price'}</span>
            {listing.oneWay?.enabled && (
              <span className="rounded-full bg-[#eef5f2] px-1.5 py-0.5 font-semibold text-[#0f5e4f] ring-1 ring-[#cfe0d9]">One-way</span>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={openBooking}
          aria-haspopup="dialog"
          aria-expanded={!isDesktop && bookSheetOpen}
          aria-controls="booking-sheet"
          className="mk-tap rounded-full bg-[#0f5e4f] px-5 py-2.5 text-sm font-bold text-white shadow-[0_16px_30px_-18px_rgba(15,94,79,0.85)] transition hover:bg-[#0b4b40]"
        >
          Book now
        </button>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-7 lg:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)] lg:items-start">
        <div>
          {/* Media hero */}
          <div className="mk-enter overflow-hidden rounded-[26px] border border-[#e5dfd3] bg-[#fffdf9] p-2 shadow-[0_24px_60px_-42px_rgba(18,32,28,0.45)]">
            <div
              className="relative flex h-[290px] w-full cursor-zoom-in items-center justify-center overflow-hidden rounded-[20px] bg-[#f4f0e7] md:h-[420px]"
              onClick={(e) => {
                if (e.target === e.currentTarget || (e.target as HTMLElement).tagName === 'IMG') {
                  if (heroImage && !isVideo(heroImage)) setLightbox(heroImage);
                }
              }}
            >
              {heroImage ? (
                isVideo(heroImage) ? (
                  <video key={heroImage} src={heroImage} controls muted playsInline onClick={(e) => e.stopPropagation()} className="mk-fade-in h-full w-full object-cover" />
                ) : (
                  <img key={heroImage} src={heroImage} alt={listing.title} style={vtActive ? { viewTransitionName: 'mk-hero-img' } : undefined} className="mk-fade-in h-full w-full object-cover" />
                )
              ) : (
                <span aria-hidden className="relative flex h-full w-full items-center justify-center">
                  <span
                    className="absolute inset-0 opacity-70"
                    style={{ backgroundImage: 'radial-gradient(#d9d2c4 0.9px, transparent 0.9px)', backgroundSize: '22px 22px' }}
                  />
                  <span className="absolute -right-12 -top-12 h-52 w-52 rounded-full bg-[#0f5e4f]/[0.06]" />
                  <span className="absolute -bottom-16 -left-10 h-48 w-48 rounded-full bg-[#c78d36]/[0.07]" />
                  <span className="relative flex h-24 w-24 items-center justify-center rounded-[28px] border border-[#e6dfd2] bg-white/85 text-[#0f5e4f] shadow-[0_20px_45px_-28px_rgba(18,32,28,0.55)]">
                    <AssetIcon assetClass={listing.assetClass} size={46} />
                  </span>
                  <span className="absolute bottom-4 left-4 rounded-full border border-black/[0.04] bg-white/85 px-3 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#3d4944] backdrop-blur">
                    {specs.assetClassLabel ?? ASSET_LABEL[listing.assetClass] ?? listing.assetClass}
                  </span>
                </span>
              )}
              {gallery.length > 0 && (heroImage && isVideo(heroImage) ? (
                <span className="absolute bottom-3 right-3 rounded-full bg-[#12201c]/75 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur">
                  {heroSlide + 1} / {gallery.length}
                </span>
              ) : (
                <button
                  type="button"
                  aria-label={`Open photo ${heroSlide + 1} of ${gallery.length} in full screen`}
                  onClick={(e) => { e.stopPropagation(); if (heroImage) setLightbox(heroImage); }}
                  className="mk-tap absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-full bg-[#12201c]/75 px-3 py-1.5 text-[10px] font-semibold text-white backdrop-blur transition hover:bg-[#12201c]"
                >
                  <Maximize2 size={12} aria-hidden />
                  {heroSlide + 1} / {gallery.length}
                </button>
              ))}
              {gallery.length > 1 && (
                <>
                  <button type="button" aria-label="Previous photo" onClick={(e) => { e.stopPropagation(); setHeroSlide((s) => (s - 1 + gallery.length) % gallery.length); }} className="mk-tap absolute left-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-black/5 bg-white/92 text-[#3d4944] shadow-sm transition hover:bg-white">
                    <ChevronLeft size={18} aria-hidden />
                  </button>
                  <button type="button" aria-label="Next photo" onClick={(e) => { e.stopPropagation(); setHeroSlide((s) => (s + 1) % gallery.length); }} className="mk-tap absolute right-3 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full border border-black/5 bg-white/92 text-[#3d4944] shadow-sm transition hover:bg-white">
                    <ChevronRight size={18} aria-hidden />
                  </button>
                </>
              )}
            </div>
            {gallery.length > 1 && (
              <div className="mk-no-scrollbar flex gap-2 overflow-x-auto p-2 pt-2.5">
                {gallery.map((src, i) => (
                  <button
                    key={`${src}-${i}`}
                    type="button"
                    aria-label={`View photo ${i + 1} of ${gallery.length}`}
                    aria-pressed={i === heroSlide}
                    className={`mk-tap h-14 w-20 shrink-0 overflow-hidden rounded-xl border-2 transition ${i === heroSlide ? 'border-[#0f5e4f]' : 'border-transparent opacity-70 hover:opacity-100'}`}
                    onClick={() => setHeroSlide(i)}
                  >
                    <img src={src} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="mt-6">
            <h1 style={vtActive ? { viewTransitionName: 'mk-title' } : undefined} className="mk-display text-[2rem] font-bold leading-[1.08] tracking-[-0.03em] text-[#12201c] md:text-[2.6rem]">{listing.title}</h1>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-[#5d6a65]">
              <span className="inline-flex items-center gap-1.5">
                <MapPin size={15} aria-hidden className="text-[#0f5e4f]" />
                {[listing.location?.city, listing.location?.area].filter(Boolean).join(' · ') || 'Location on request'}
              </span>
              <span aria-hidden className="h-1 w-1 rounded-full bg-[#c8cec9]" />
              <span>{specs.assetClassLabel ?? ASSET_LABEL[listing.assetClass] ?? listing.assetClass}</span>
              <span aria-hidden className="h-1 w-1 rounded-full bg-[#c8cec9]" />
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#f0e2c2] bg-[#fff8e9] px-2.5 py-1 text-xs font-bold text-[#7a4c08]">
                <Star size={13} aria-hidden className="fill-[#d99a2b] text-[#d99a2b]" />
                <span className="tabular-nums">{listing.seller?.rating ? listing.seller.rating.toFixed(1) : '-'}</span>
                <span className="text-[10px] font-semibold uppercase tracking-wide text-[#9a7437]">seller rating</span>
              </span>
            </div>
          </div>

          <div className="mt-3.5 flex flex-wrap gap-1.5">
            {(listing.trustFlags ?? []).map((flag) => (
              <span key={flag} className="inline-flex items-center gap-1 rounded-full border border-[#d7e6e0] bg-[#eef5f2] px-3 py-1 text-[11px] font-semibold text-[#0f5e4f]">
                <BadgeCheck size={13} aria-hidden />
                {FLAG_LABEL[flag] || flag}
              </span>
            ))}
            {listing.oneWay?.enabled && (
              <span className="rounded-full border border-[#cfe0e8] bg-[#eef6fa] px-3 py-1 text-[11px] font-semibold text-[#23607a]">
                ➜ One-way allowed
              </span>
            )}
            {listing.instantBook && (
              <span className="rounded-full border border-[#ecd2a5] bg-[#fff3dc] px-3 py-1 text-[11px] font-bold text-[#7a4c08]">
                ⚡ Instant book — confirms instantly
              </span>
            )}
          </div>

          {/* Specs */}
          <dl className="mt-6 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {[
              ...classSpecCards,
              { key: 'year', icon: CalendarDays, label: 'Year', value: specs.year },
              { key: 'make', icon: CarFront, label: 'Make', value: specs.make },
              { key: 'model', icon: CarFront, label: 'Model', value: specs.model },
              { key: 'driver', icon: UserRound, label: 'Driver', value: policies.withDriver ? 'With driver' : policies.selfDrive ? 'Self drive' : '-' },
              { key: 'minDuration', icon: Clock, label: 'Min duration', value: policies.minDuration ? `${policies.minDuration} day(s)` : undefined },
            ]
              .filter(({ value }) => value !== undefined && value !== null && value !== '')
              .map(({ key, icon: Icon, label, value }) => (
                <div key={key} className="flex min-h-[68px] items-center gap-3 rounded-2xl border border-[#ebe5da] bg-[#fffdf9] px-3.5 py-3 transition hover:border-[#cfe0d9] hover:shadow-[0_12px_24px_-20px_rgba(18,32,28,0.4)]">
                  <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#eef4f1] text-[#0f5e4f]">
                    <Icon size={16} />
                  </span>
                  <div className="min-w-0">
                    <dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">{label}</dt>
                    <dd className="mt-0.5 truncate font-bold text-[#12201c]">{String(value)}</dd>
                  </div>
                </div>
              ))}
          </dl>

          {/* Good to know — scannable policy highlights */}
          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              {
                icon: ShieldCheck,
                label: 'Cancellation',
                value: `Free until ${policies.cancellation?.freeHours ?? 48}h before pickup`,
                hint: `Then ${policies.cancellation?.partialPct ?? 50}% back up to ${policies.cancellation?.partialHours ?? 24}h`,
              },
              {
                icon: Wallet,
                label: 'Security deposit',
                value: deposit > 0 ? `${inr(deposit)} refundable` : 'No deposit required',
                hint: 'Returned after vehicle handback',
              },
              {
                icon: FileText,
                label: 'Documents',
                value: (policies.documentsRequired ?? []).slice(0, 2).join(' · ') || 'ID proof',
                hint: 'Carry originals at pickup',
              },
            ].map(({ icon: Icon, label, value, hint }) => (
              <div key={label} className="flex items-start gap-3 rounded-2xl border border-[#ebe5da] bg-[#fbf9f4] p-3.5">
                <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-[#0f5e4f] ring-1 ring-[#e5dfd3]">
                  <Icon size={16} />
                </span>
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#9aa39f]">{label}</div>
                  <div className="mt-0.5 text-xs font-bold leading-snug text-[#12201c]">{value}</div>
                  <div className="mt-0.5 text-[10px] leading-snug text-[#8b948f]">{hint}</div>
                </div>
              </div>
            ))}
          </div>

          {listing.description && (
            <div className="mt-5 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5 md:p-6">
              <h2 className="mk-display text-lg font-bold tracking-tight text-[#12201c]">About this vehicle</h2>
              <p className="mt-2 text-sm leading-relaxed text-[#5d6a65]">{listing.description}</p>
            </div>
          )}

          {/* Seller card */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-4 md:p-5">
            <div className="flex items-center gap-3.5">
              <div className="mk-display flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0f5e4f] text-sm font-bold text-white shadow-[0_12px_24px_-16px_rgba(15,94,79,0.9)]">
                {(listing.seller?.displayName || 'S').slice(0, 2).toUpperCase()}
              </div>
              <div>
                <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Offered by</div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[15px] font-bold text-[#12201c]">
                  {listing.seller?.displayName}
                  {(listing.trustFlags ?? []).includes('verified_seller') && (
                    <BadgeCheck size={15} aria-hidden className="text-[#0f5e4f]" />
                  )}
                </div>
                <div className="text-xs capitalize text-[#77807b]">
                  {listing.seller?.type?.replace(/_/g, ' ')} seller · verified partner
                  {listing.seller?.completedTrips ? ` · ${listing.seller.completedTrips} trips` : ''}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSellerOpen(true)}
              aria-haspopup="dialog"
              className="mk-tap inline-flex items-center gap-1 rounded-full border border-[#d7e6e0] bg-[#eef5f2] px-4 py-2 text-[11px] font-bold text-[#0f5e4f] transition hover:border-[#0f5e4f]/40 hover:bg-[#e3efea]"
            >
              View profile →
            </button>
          </div>

          {/* Pickup & handover */}
          <div className="mt-4 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5 md:p-6">
            <div className="flex items-start gap-3.5">
              <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#eef5f2] text-[#0f5e4f] ring-1 ring-[#d7e6e0]">
                <MapPinned size={19} />
              </span>
              <div className="min-w-0">
                <h2 className="mk-display text-lg font-bold tracking-tight text-[#12201c]">Pickup &amp; handover</h2>
                <p className="mt-0.5 text-xs leading-relaxed text-[#5d6a65]">
                  Pickup around{' '}
                  <span className="font-semibold text-[#12201c]">
                    {[listing.location?.area, listing.location?.city].filter(Boolean).join(', ') || 'the seller’s city'}
                  </span>
                  . The exact handover point and time are shared by the seller after your booking is confirmed.
                </p>
              </div>
            </div>
          </div>

          {/* What's included — accordion */}
          <div className="mt-4 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5 md:p-6">
            <h2 className="mk-display text-lg font-bold tracking-tight text-[#12201c]">What&apos;s included</h2>
            <p className="mb-3 mt-0.5 text-xs text-[#77807b]">Terms, cancellation windows and deposit details for this listing.</p>
            <Accordion
              items={[
                {
                  title: 'Rental terms',
                  icon: '📋',
                  body: (
                    <ul className="list-disc space-y-1.5 pl-4 marker:text-[#0f5e4f]">
                      <li>Minimum duration: {policies.minDuration ?? 1} day(s){policies.maxDuration ? ` · maximum ${policies.maxDuration} day(s)` : ''}</li>
                      {hasHourlyRate && <li>Hourly minimum: {listing.minHours ?? 1} hour(s)</li>}
                      <li>Documents required: {(policies.documentsRequired ?? []).join(', ') || 'ID proof'}</li>
                      <li>Driver mode: {policies.withDriver ? 'Chauffeur available' : policies.selfDrive ? 'Self drive' : 'As arranged'}</li>
                      <li>
                        One-way drop-off:{' '}
                        {listing.oneWay?.enabled
                          ? `Allowed${listing.oneWay.flatFee ? ` · flat fee ${inr(listing.oneWay.flatFee)}` : ' · no extra fee'}`
                          : 'Not offered for this listing'}
                      </li>
                      <li>Instant book: {listing.instantBook ? 'Enabled — booking confirms immediately' : 'Off — the seller confirms each request'}</li>
                    </ul>
                  ),
                },
                {
                  title: 'Cancellation policy',
                  icon: '↩️',
                  body: (
                    <div className="space-y-3">
                      <ol className="grid grid-cols-3 gap-2 text-center text-[11px]">
                        <li className="rounded-xl bg-[#e9f3ef] p-2.5 text-[#0b4b40] ring-1 ring-[#cfe0d9]">
                          <div className="font-bold">Free</div>
                          <div>until {policies.cancellation?.freeHours ?? 48}h before pickup</div>
                        </li>
                        <li className="rounded-xl bg-[#fff3dc] p-2.5 text-[#7a4c08] ring-1 ring-[#ecd2a5]">
                          <div className="font-bold">{policies.cancellation?.partialPct ?? 50}% refund</div>
                          <div>up to {policies.cancellation?.partialHours ?? 24}h before</div>
                        </li>
                        <li className="rounded-xl bg-[#fbe9e9] p-2.5 text-[#9a3b3b] ring-1 ring-[#f0cfcf]">
                          <div className="font-bold">Non-refundable</div>
                          <div>inside the last window</div>
                        </li>
                      </ol>
                      <p>The policy that applies is the seller&apos;s at the moment of booking.</p>
                    </div>
                  ),
                },
                {
                  title: 'Deposit & fuel',
                  icon: '⛽',
                  body: (
                    <ul className="list-disc space-y-1.5 pl-4 marker:text-[#0f5e4f]">
                      <li>Refundable security deposit: {inr(deposit)}</li>
                      <li>Fuel: {policies.fuelPolicy ?? 'Same-to-same fuel level at pick-up and return'}</li>
                      <li>Payment is arranged with the seller after the booking is confirmed.</li>
                    </ul>
                  ),
                },
              ]}
            />
          </div>

          {/* Availability heatmap */}
          <div className="mt-4 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5 md:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="mk-display text-lg font-bold tracking-tight text-[#12201c]">Availability calendar</h2>
                <p className="mt-0.5 text-xs text-[#77807b]">Booked and blocked days for the next 30 days are shown struck through.</p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#eef5f2] px-3 py-1 text-[10px] font-bold text-[#0f5e4f] ring-1 ring-[#cfe0d9]">
                <CalendarDays size={12} aria-hidden /> Live availability
              </span>
            </div>
            <div className="mt-4">
              <AvailabilityHeatmap unavailable={unavailable} />
            </div>
          </div>

          {/* Similar */}
          {similar.length > 0 && (
            <div className="mt-7">
              <div className="flex items-center justify-between gap-2">
                <h2 className="mk-display text-xl font-bold tracking-tight text-[#12201c]">Similar vehicles</h2>
                <Link
                  to={`${basePath}?compare=${[listing._id, ...similar.slice(0, 2).map((s: any) => s._id)].join(',')}`}
                  className="mk-tap inline-flex items-center gap-1 rounded-full border border-[#e2dcd0] bg-[#fffdf9] px-3 py-1.5 text-[11px] font-bold text-[#0f5e4f] transition hover:border-[#0f5e4f]/40"
                >
                  Compare with similar →
                </Link>
              </div>
              <div tabIndex={0} aria-label="Similar vehicles, scroll horizontally" className="mk-snap-rail mk-no-scrollbar mt-3 flex gap-3 overflow-x-auto pb-2">
                {similar.map((s: any) => (
                  <Link
                    key={s._id}
                    to={`${basePath}/${s._id}`}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                      e.preventDefault();
                      const card = (e.currentTarget as HTMLElement).closest('.mk-card') as HTMLElement | null;
                      primeListing(s._id, s);
                      startMarketplaceTransition(card, (opts) => navigate(`${basePath}/${s._id}`, { state: { vt: true }, ...opts }));
                    }}
                    className="mk-card group w-48 shrink-0 rounded-[20px] border border-[#e5dfd3] bg-[#fffdf9] p-3 transition duration-200 hover:-translate-y-0.5 hover:border-[#cfe0d9] hover:shadow-[0_18px_36px_-26px_rgba(18,32,28,0.5)]"
                  >
                    <div data-hero-img className="flex h-[86px] w-full items-center justify-center rounded-xl bg-[#f4f0e7] text-[#0f5e4f] transition-colors duration-200 group-hover:bg-[#e7f1ed]">
                      <AssetIcon assetClass={s.assetClass} size={30} />
                    </div>
                    <div data-hero-title className="mt-2.5 truncate text-xs font-bold text-[#12201c] transition-colors group-hover:text-[#0f5e4f]">{s.title}</div>
                    <div className="mt-0.5 flex items-center gap-1 text-[10px] text-[#77807b]">
                      <MapPin size={10} aria-hidden /> {s.location?.city || ''}
                    </div>
                    <div className="mt-1 text-sm font-bold text-[#12201c]">{s.ratePlan?.dailyRate ? `${inr(s.ratePlan.dailyRate)}/day` : 'Rate on request'}</div>
                    {(s.instantBook || s.oneWay?.enabled) && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {s.instantBook && (
                          <span className="rounded-full bg-[#fff3dc] px-2 py-0.5 text-[9px] font-bold text-[#7a4c08] ring-1 ring-[#ecd2a5]">
                            ⚡ Instant book
                          </span>
                        )}
                        {s.oneWay?.enabled && (
                          <span className="rounded-full bg-[#eef6fa] px-2 py-0.5 text-[9px] font-semibold text-[#23607a] ring-1 ring-[#cfe0e8]">
                            One-way
                          </span>
                        )}
                      </div>
                    )}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Sticky booking panel (desktop) */}
        {isDesktop && (
          <aside ref={bookingRef} id="booking-panel" className="scroll-mt-28 lg:sticky lg:top-24 lg:self-start">
            {bookingPanel}
          </aside>
        )}
      </div>

      {/* Mobile booking bottom sheet (P7.5) */}
      {!isDesktop && bookSheetOpen && (
        <BottomSheet
          onClose={() => setBookSheetOpen(false)}
          sheetId="booking-sheet"
          title={`Book ${listing.title}`}
          titleId="booking-sheet-title"
          closeLabel="Close booking"
          visibilityClass="lg:hidden"
          maxHeightClass="max-h-[92dvh]"
          bodyClassName="p-4"
        >
          {bookingPanel}
        </BottomSheet>
      )}

      {/* Lightbox */}
      {lightbox && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0c1512]/92 p-6 backdrop-blur-sm" onClick={() => setLightbox(null)}>
          <div
            ref={lightboxRef}
            role="dialog"
            aria-modal="true"
            aria-label="Image preview"
            tabIndex={-1}
            className="mk-enter relative flex h-full w-full items-center justify-center outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            {isVideo(lightbox) ? (
              <video key={lightbox} src={lightbox} controls autoPlay muted className="mk-fade-in max-h-full max-w-full rounded-2xl" />
            ) : (
              <img key={lightbox} src={lightbox} alt={listing.title} className="mk-fade-in max-h-full max-w-full rounded-2xl shadow-2xl" />
            )}
            <button
              type="button"
              aria-label="Close image preview"
              onClick={() => setLightbox(null)}
              className="mk-tap absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full bg-white/95 text-[#12201c] shadow-lg transition hover:bg-white"
            >
              <X size={18} aria-hidden />
            </button>
            {gallery.length > 1 && (
              <>
                <button type="button" aria-label="Previous photo" onClick={() => { const next = (heroSlide - 1 + gallery.length) % gallery.length; setHeroSlide(next); setLightbox(gallery[next]); }} className="mk-tap absolute left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 text-[#12201c] shadow-lg transition hover:bg-white"><ChevronLeft size={18} aria-hidden /></button>
                <button type="button" aria-label="Next photo" onClick={() => { const next = (heroSlide + 1) % gallery.length; setHeroSlide(next); setLightbox(gallery[next]); }} className="mk-tap absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/95 text-[#12201c] shadow-lg transition hover:bg-white"><ChevronRight size={18} aria-hidden /></button>
              </>
            )}
            <span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/55 px-3 py-1 text-[10px] text-white/90">
              Esc to close · ← → to browse
            </span>
          </div>
        </div>
      )}

      {/* Seller profile drawer */}
      {sellerOpen && (
        <div className="fixed inset-0 z-[100] flex justify-end bg-[#0c1512]/45 backdrop-blur-[2px]" onClick={() => setSellerOpen(false)}>
          <aside
            ref={sellerRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="seller-profile-title"
            tabIndex={-1}
            className="mk-enter flex h-full w-[340px] max-w-[92vw] flex-col gap-4 overflow-y-auto bg-[#fffdf9] p-5 shadow-2xl outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 id="seller-profile-title" className="mk-display text-lg font-bold tracking-tight text-[#12201c]">Seller profile</h2>
              <button type="button" className="mk-tap flex h-10 w-10 items-center justify-center rounded-full border border-[#e5dfd3] text-[#5d6a65] transition hover:bg-[#f4f0e8] hover:text-[#12201c]" onClick={() => setSellerOpen(false)} aria-label="Close seller profile"><X size={16} aria-hidden /></button>
            </div>
            <div className="flex items-center gap-3.5 rounded-2xl border border-[#e5dfd3] bg-white p-3.5">
              <div aria-hidden className="mk-display flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0f5e4f] text-base font-bold text-white">{(listing.seller?.displayName || 'S').slice(0, 2).toUpperCase()}</div>
              <div>
                <div className="text-sm font-bold text-[#12201c]">{listing.seller?.displayName}</div>
                <div className="mt-0.5 text-xs capitalize text-[#77807b]">{listing.seller?.type?.replace(/_/g, ' ')} seller</div>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-2xl border border-[#f0e2c2] bg-[#fff8e9] p-2.5"><div className="mk-display text-lg font-bold text-[#9a6a1a]">{listing.seller?.rating ? listing.seller.rating.toFixed(1) : '-'}</div><div className="mt-0.5 text-[10px] font-medium text-[#8b7a5c]">Rating</div></div>
              <div className="rounded-2xl border border-[#d7e6e0] bg-[#eef5f2] p-2.5"><div className="mk-display text-lg font-bold text-[#0f5e4f]">{listing.seller?.completedTrips ?? 0}</div><div className="mt-0.5 text-[10px] font-medium text-[#5d7a72]">Completed trips</div></div>
              <div className="rounded-2xl border border-[#d6e2ec] bg-[#eef6fa] p-2.5"><div className="mk-display text-lg font-bold text-[#23607a]">{listing.seller?.reviewsCount ?? 0}</div><div className="mt-0.5 text-[10px] font-medium text-[#5d7482]">Reviews</div></div>
            </div>
            <div className="rounded-2xl border border-[#e5dfd3] bg-white p-3.5 text-xs text-[#5d6a65]">
              <div className="flex justify-between"><span>Member since</span><span className="font-semibold text-[#12201c]">{listing.seller?.since ? new Date(listing.seller.since).getFullYear() : '—'}</span></div>
              <div className="mt-2.5 flex justify-between"><span>Verification</span><span className="inline-flex items-center gap-1 font-semibold text-[#0f5e4f]"><BadgeCheck size={13} aria-hidden /> {(listing.trustFlags ?? []).includes('verified_seller') ? 'Verified seller' : 'In review'}</span></div>
            </div>
            <p className="rounded-2xl bg-[#f4f0e8] p-3 text-[11px] leading-relaxed text-[#5d6a65]">
              Payment and handover are arranged directly with the seller after your booking is confirmed. Cancellation follows the seller policy shown on this page.
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}
