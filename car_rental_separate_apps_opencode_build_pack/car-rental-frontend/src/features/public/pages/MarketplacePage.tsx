import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  BellRing,
  Bike,
  Bookmark,
  Bus,
  BusFront,
  CalendarDays,
  Car,
  CarFront,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Construction,
  Container,
  Fuel,
  Gauge,
  Layers,
  List,
  Map as MapIcon,
  MapPin,
  Minus,
  Plus,
  Route,
  Ruler,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  Snowflake,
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
import { usePortalStore } from '@/features/customer-portal/store';
import { mkDateTime, mkMoney, mkMoneyPlain } from '@/lib/marketplace-money';
import { useStorefront } from '../hooks/useStorefront';
import { useMarketplaceBase } from '../lib/marketplace-links';
import { searchStateToQuery } from '../lib/search-state';
import { getPrefetchedListing, prefetchListing, preloadListingDetail, primeListing } from '../api/listing-prefetch';
import { useMarketplaceSearch } from '../hooks/useMarketplaceSearch';
import { useModalFocus } from '../hooks/useModalFocus';
import { startMarketplaceTransition } from '../lib/view-transition';
import {
  ASSET_SPEC_CLASSES,
  compactSpecLabel,
  emptyStateHint,
  specMetricLabel,
  specValueFor,
} from '../lib/asset-specs';
import { RENTAL_DURATION_LABELS, rateOptions } from '../lib/rental-pricing';
import { SEGMENT_BLURBS, sellerTypeLabel } from '../lib/segments';
import { buildLiveSuggestionGroups, type LocationCatalogResponse } from '../lib/location-suggestions';
import { buildMarketplaceSpotlight, isSelectedSuggestionLabel } from '../lib/search-groups';
import { Chip, Combobox, CountUp, SegmentedControl } from '../components/marketplace/ui-kit';
import { TimestampRangePicker } from '../components/marketplace/TimestampRangePicker';
import { LocationCombobox } from '../components/marketplace/LocationCombobox';
import { DeliverySearchPanel } from '../components/marketplace/DeliverySearchPanel';
import { GeoRadiusBar } from '../components/marketplace/GeoRadiusBar';
import { SpecFilterPanel } from '../components/marketplace/SpecFilterPanel';
// Price slider + unit/all-in controls (Apply price / Price applied) live in PriceFilterPanel.
import { PriceFilterPanel } from '../components/marketplace/PriceFilterPanel';
import { TrustReadinessPanel } from '../components/marketplace/TrustReadinessPanel';
import { TRUST_FLAG_LABELS as FLAG_LABEL } from '../lib/trust-readiness';
import { specFilterChips } from '../lib/asset-filters';
import { priceUnitSuffix } from '../lib/price-estimate';
import { ListingGridSkeleton, RideCardsSkeleton } from '../components/marketplace/MarketplaceSkeletons';
import { SearchLoadingOverlay } from '../components/marketplace/SearchLoadingOverlay';
import { MarketplaceMap } from '../components/marketplace/MarketplaceMap';
import { BottomSheet } from '../components/marketplace/BottomSheet';
import { FxIndicativeNote } from '../components/marketplace/FxIndicativeNote';
import type { MarketplaceListing, MarketplaceRide, SuggestionGroup } from '../types/marketplace';
import '../components/marketplace/marketplace.css';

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

function AssetIcon({ assetClass, size = 18, className }: { assetClass: string; size?: number; className?: string }) {
  const Icon = ASSET_ICONS[assetClass] ?? Car;
  return <Icon size={size} strokeWidth={1.9} className={className} aria-hidden />;
}

const ASSET_LABEL: Record<string, string> = {
  car: 'Car', bike: 'Bike / scooter', threeWheeler: 'Auto / 3W', tempo: 'Tempo', bus: 'Bus / coach', truck: 'Truck', trailer: 'Trailer', jcb: 'JCB', crane: 'Crane', equipment: 'Equipment',
};
const PASSENGER_CODES = ['car', 'bike', 'threeWheeler', 'tempo', 'bus'];
const COMMERCIAL_CODES = ['truck', 'trailer', 'jcb', 'crane', 'equipment'];
/** Lucide icon for a per-class spec field (card chips, compare rows, detail cards). */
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
const SORT_LABEL: Record<string, string> = {
  recommended: 'Recommended', nearby: 'Nearest first', price_asc: 'Price: low to high', price_desc: 'Price: high to low', newest: 'Newest',
};
type Facets = {
  assetClasses: { code: string; count: number }[];
  cities: string[];
  price: { min: number; max: number };
  priceBands?: { min: number; max: number; count: number }[];
  priceBasis?: import('../lib/price-estimate').PriceBasisMeta;
  bookingBufferMinutes?: number;
  trust?: Partial<Record<'rcVerified' | 'zeroDeposit' | 'freeCancellation' | 'liveGps' | 'instantBook', number>>;
  total: number;
  flags?: { oneWay: number; instantBook: number };
  durations?: { hourly?: number; daily?: number; weekly?: number; monthly?: number };
};
type Segment = {
  type: string;
  title: string;
  blurb?: string;
  count: number;
  listings: MarketplaceListing[];
};
function dailyPrice(row: MarketplaceListing): number {
  return Number(row.ratePlan?.dailyRate || 0);
}
function priceLabel(row: MarketplaceListing): string {
  if (row.ratePlan?.dailyRate) return `${mkMoney(row.ratePlan.dailyRate)}/day`;
  if (row.ratePlan?.hourlyRate) return `${mkMoney(row.ratePlan.hourlyRate)}/hour`;
  return 'Rate on request';
}
function ListingCard({
  row,
  index,
  selected,
  datesChosen,
  onToggleCompare,
}: {
  row: MarketplaceListing;
  index: number;
  selected: boolean;
  datesChosen: boolean;
  onToggleCompare: () => void;
}) {
  const images = (row.images ?? []).filter(Boolean);
  const [slide, setSlide] = useState(0);
  const cover = images[slide] || row.mainImage;
  const navigate = useNavigate();
  const basePath = useMarketplaceBase();
  const titleId = useId();
  const todayKey = new Date().toISOString().slice(0, 10);
  const blockedToday = (row.blockedDates ?? []).includes(todayKey);
  const availability = datesChosen
    ? { dot: 'bg-emerald-500', label: 'Available for your dates' }
    : blockedToday
      ? { dot: 'bg-rose-500', label: 'Unavailable today' }
      : { dot: 'bg-emerald-500', label: 'Available today' };
  const openDetail = (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    const card = (e.currentTarget as HTMLElement).closest('[data-listing-card], .mk-card') as HTMLElement | null;
    primeListing(row._id, row);
    startMarketplaceTransition(card, (opts) => navigate(`${basePath}/${row._id}`, { state: { vt: true }, ...opts }));
  };
  const classDef = ASSET_SPEC_CLASSES[row.assetClass];
  const specChips: Array<{ icon: React.ComponentType<any>; label: string }> = [];
  for (const field of classDef?.fields ?? []) {
    const label = compactSpecLabel(field, specValueFor(row, field.key));
    if (label) specChips.push({ icon: SPEC_ICONS[field.key] ?? Wrench, label });
  }
  if (specChips.length === 0) {
    if (row.vehicle?.seats) specChips.push({ icon: Users, label: `${row.vehicle.seats} seats` });
    if (row.vehicle?.transmission) specChips.push({ icon: Settings2, label: row.vehicle.transmission });
    if (row.vehicle?.fuelType) specChips.push({ icon: Fuel, label: row.vehicle.fuelType });
  }
  if (row.vehicle?.year && specChips.length < 4) specChips.push({ icon: CalendarDays, label: String(row.vehicle.year) });
  const rates = rateOptions(row.ratePlan);
  return (
    <div
      data-listing-card
      className="mk-enter mk-card group relative flex flex-col overflow-hidden rounded-[22px] border border-[#e5dfd3] bg-[#fffdf9] shadow-[0_1px_2px_rgba(18,32,28,0.04)]"
      style={{ animationDelay: `${Math.min(index, 9) * 45}ms` }}
      onMouseEnter={() => prefetchListing(row._id)}
    >
      <div data-hero-img className="relative flex h-44 items-center justify-center overflow-hidden bg-[#f4f0e7]">
        <Link
          to={`${basePath}/${row._id}`}
          onClick={openDetail}
          aria-label={`View ${row.title}`}
          className="block h-full w-full"
        >
          {cover ? (
            <img
              key={cover}
              src={cover}
              alt=""
              loading="lazy"
              decoding="async"
              className="mk-fade-in h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
            />
          ) : (
            <span aria-hidden className="relative flex h-full w-full items-center justify-center">
              <span
                className="absolute inset-0 opacity-70"
                style={{ backgroundImage: 'radial-gradient(#d9d2c4 0.8px, transparent 0.8px)', backgroundSize: '18px 18px' }}
              />
              <span className="absolute -right-10 -top-10 h-36 w-36 rounded-full bg-[#0f5e4f]/[0.06]" />
              <span className="relative flex h-16 w-16 items-center justify-center rounded-2xl border border-[#e6dfd2] bg-white/85 text-[#0f5e4f] shadow-[0_14px_30px_-20px_rgba(18,32,28,0.55)]">
                <AssetIcon assetClass={row.assetClass} size={28} />
              </span>
            </span>
          )}
          <span className="absolute left-3 top-3 rounded-full border border-black/[0.04] bg-white/92 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em] text-[#3d4944] shadow-sm backdrop-blur">
            {row.assetClass}
          </span>
          {row.instantBook && (
            <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-[#fff3dc]/95 px-2 py-1 text-[10px] font-bold text-[#7a4c08] shadow-sm ring-1 ring-[#ecd2a5]">
              <span className="sr-only">⚡ </span>
              <Zap size={11} aria-hidden className="fill-[#d99a2b] text-[#b7791f]" />
              <span>Instant book</span>
            </span>
          )}
          {row.oneWay?.enabled && (
            <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-full border border-black/[0.04] bg-white/92 px-2 py-0.5 text-[10px] font-semibold text-[#0f5e4f] shadow-sm backdrop-blur">
              <Route size={11} aria-hidden />
              One-way
            </span>
          )}
          <span className="pointer-events-none absolute bottom-2.5 left-3 hidden translate-y-1 items-center gap-1 rounded-full bg-[#12201c]/85 px-2.5 py-1 text-[10px] font-semibold text-white opacity-0 backdrop-blur transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100 sm:inline-flex">
            View details
            <ArrowRight size={11} aria-hidden />
          </span>
        </Link>
        {images.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous photo"
              onClick={() => setSlide((s) => (s - 1 + images.length) % images.length)}
              className="mk-tap absolute left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-black/5 bg-white/92 text-[#3d4944] shadow-sm transition hover:bg-white sm:opacity-0 sm:group-hover:opacity-100"
            >
              <ChevronLeft size={16} aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Next photo"
              onClick={() => setSlide((s) => (s + 1) % images.length)}
              className="mk-tap absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full border border-black/5 bg-white/92 text-[#3d4944] shadow-sm transition hover:bg-white sm:opacity-0 sm:group-hover:opacity-100"
            >
              <ChevronRight size={16} aria-hidden />
            </button>
            <div className="absolute bottom-1.5 left-1/2 flex -translate-x-1/2 items-center">
              {images.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Show photo ${i + 1} of ${images.length}`}
                  aria-current={i === slide ? 'true' : undefined}
                  onClick={() => setSlide(i)}
                  className="flex h-5 w-5 items-center justify-center rounded-full"
                >
                  <span aria-hidden className={`h-1.5 rounded-full transition-all ${i === slide ? 'w-3 bg-[#0f5e4f]' : 'w-1.5 bg-white/80 shadow-sm'}`} />
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <Link
            id={titleId}
            data-hero-title
            to={`${basePath}/${row._id}`}
            onClick={openDetail}
            className="truncate text-[15px] font-bold tracking-[-0.01em] text-[#12201c] transition hover:text-[#0f5e4f]"
          >
            {row.title}
          </Link>
        </div>
        <div className="mt-1 flex items-center gap-1 text-[11px] text-[#77807b]">
          <MapPin size={12} aria-hidden className="shrink-0 text-[#9aa39f]" />
          <span className="truncate">{[row.location?.city, row.location?.area].filter(Boolean).join(' · ') || 'Location on request'}</span>
        </div>
        {row.distanceKm !== undefined && row.etaMinutes !== undefined && (
          <div
            data-testid="listing-eta"
            title={row.etaApproximate ? 'Approximate road estimate from straight-line distance, not live navigation' : 'Road ETA'}
            className="mt-1 inline-flex w-fit items-center gap-1 rounded-md bg-[#eef5f2] px-1.5 py-0.5 text-[10px] font-semibold text-[#0f5e4f]"
          >
            {row.etaApproximate ? 'Approx. ' : ''}{Number(row.distanceKm).toFixed(1)} km · {Math.round(Number(row.etaMinutes))} min
          </div>
        )}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px]">
          <span className="flex min-w-0 items-center gap-1.5 text-[#4b5752]">
            <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#e7f1ed] text-[9px] font-bold text-[#0f5e4f] ring-1 ring-[#0f5e4f]/10">
              {(row.seller?.displayName || 'P').slice(0, 1).toUpperCase()}
            </span>
            <span className="max-w-[120px] truncate font-semibold">{row.seller?.displayName || 'Partner seller'}</span>
            {row.seller?.rating ? (
              <span className="inline-flex items-center gap-0.5 font-bold text-[#7a4c08]">
                <Star size={10} aria-hidden className="fill-[#d99a2b] text-[#d99a2b]" />
                {Number(row.seller.rating).toFixed(1)}
              </span>
            ) : null}
          </span>
          <span className="flex items-center gap-1.5 text-[#77807b]">
            <span className={`h-1.5 w-1.5 rounded-full ${availability.dot}`} aria-hidden />
            {availability.label}
          </span>
        </div>
        {specChips.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {specChips.slice(0, 4).map(({ icon: Icon, label }, i) => (
              <span
                key={`${label}-${i}`}
                className="inline-flex items-center gap-1 rounded-md bg-[#f7f4ee] px-1.5 py-1 text-[10px] font-semibold text-[#5d6a65] ring-1 ring-[#ece6da]"
              >
                <Icon size={11} aria-hidden className="text-[#0f5e4f]" />
                {label}
              </span>
            ))}
          </div>
        )}
        <div className="mt-2.5 flex flex-wrap gap-1">
          {(row.trustFlags ?? []).slice(0, 5).map((flag) => (
            <span
              key={flag}
              title={FLAG_LABEL[flag] || flag}
              className="inline-flex items-center gap-1 rounded-md bg-[#f5f2ea] px-1.5 py-0.5 text-[10px] font-semibold text-[#5c6762] ring-1 ring-[#ece6da]"
            >
              {['verified_seller', 'rc_insurance_verified'].includes(flag) && <BadgeCheck size={10} aria-hidden className="text-[#0f5e4f]" />}
              {FLAG_LABEL[flag] || flag}
            </span>
          ))}
        </div>
        <div className="mt-auto flex items-end justify-between gap-3 border-t border-[#f0ebe1] pt-3.5">
          <div className="min-w-0">
            <div className="text-[17px] font-extrabold tracking-[-0.02em] text-[#12201c]">
              {row.ratePlan?.dailyRate
                ? <>{mkMoney(row.ratePlan.dailyRate)}<span className="text-[11px] font-semibold text-[#8b948f]"> /day</span></>
                : row.ratePlan?.hourlyRate
                  ? <>{mkMoney(row.ratePlan.hourlyRate)}<span className="text-[11px] font-semibold text-[#8b948f]"> /hr</span></>
                  : <span className="text-sm">Rate on request</span>}
            </div>
            {rates.length > 0 && (
              <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] font-semibold" aria-label="Available rates">
                {rates.map((opt, idx) => (
                  <span key={opt.mode} className="inline-flex items-center gap-1.5">
                    {idx > 0 && <span aria-hidden className="text-[#c8cec9]">·</span>}
                    <span
                      data-rate-mode={opt.mode}
                      data-cheapest={opt.cheapest ? 'true' : undefined}
                      className={
                        opt.cheapest
                          ? 'rounded-full bg-[#e7f1ed] px-1.5 py-0.5 font-bold text-[#0f5e4f]'
                          : 'text-[#8b948f]'
                      }
                    >
                      {opt.label}
                    </span>
                  </span>
                ))}
              </div>
            )}
            <div className="mt-1 truncate text-[10px] font-medium text-[#8b948f]">
              {row.ratePlan?.withDriver ? 'With driver' : row.ratePlan?.selfDrive === false ? 'Driver only' : 'Self drive'}
              {row.depositAmount ? ` · ${mkMoney(row.depositAmount)} deposit` : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleCompare}
            aria-pressed={selected}
            aria-describedby={titleId}
            aria-label={selected ? 'Remove from compare' : 'Compare'}
            className={`mk-tap inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ${
              selected
                ? 'border-[#0f5e4f] bg-[#0f5e4f] text-white'
                : 'border-[#ddd6c8] bg-white text-[#4b5752] hover:border-[#0f5e4f]/45 hover:text-[#12201c]'
            }`}
          >
            {selected ? <Check size={12} aria-hidden /> : <ArrowLeftRight size={12} aria-hidden />}
            Compare
          </button>
        </div>
      </div>
    </div>
  );
}
function SegmentMiniCard({ row }: { row: MarketplaceListing }) {
  const navigate = useNavigate();
  const basePath = useMarketplaceBase();
  const images = (row.images ?? []).filter(Boolean);
  const cover = images[0] || row.mainImage;
  const openDetail = (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    const card = (e.currentTarget as HTMLElement).closest('[data-listing-card]') as HTMLElement | null;
    primeListing(row._id, row);
    startMarketplaceTransition(card, (opts) => navigate(`${basePath}/${row._id}`, { state: { vt: true }, ...opts }));
  };
  return (
    <Link
      to={`${basePath}/${row._id}`}
      onClick={openDetail}
      data-listing-card
      className="group flex w-[292px] shrink-0 items-center gap-3 rounded-2xl border border-[#e7e1d6] bg-[#fffdf9] p-2.5 transition duration-200 hover:-translate-y-0.5 hover:border-[#0f5e4f]/35 hover:shadow-[0_18px_40px_-26px_rgba(18,32,28,0.5)]"
    >
      <div data-hero-img className="relative flex h-[68px] w-[86px] shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#f4f0e7] text-[#0f5e4f] transition-colors duration-200 group-hover:bg-[#e7f1ed]">
        {cover ? (
          <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <AssetIcon assetClass={row.assetClass} size={26} />
        )}
        {row.instantBook && (
          <span aria-hidden className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-[#fff3dc] text-[#9a650f] ring-1 ring-[#ecd2a5]">
            <Zap size={10} className="fill-[#d99a2b]" />
          </span>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div data-hero-title className="truncate text-[13px] font-bold tracking-[-0.01em] text-[#12201c] group-hover:text-[#0f5e4f]">{row.title}</div>
        <div className="mt-0.5 flex items-center gap-1 text-[10px] text-[#77807b]">
          <MapPin size={11} aria-hidden className="shrink-0 text-[#9aa39f]" />
          <span className="truncate">{row.location?.city || '—'}</span>
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className="truncate text-xs font-extrabold tracking-[-0.01em] text-[#12201c]">
            {row.ratePlan?.dailyRate ? (
              <>{mkMoney(row.ratePlan.dailyRate)}<span className="text-[9px] font-semibold text-[#8b948f]">/day</span></>
            ) : (
              priceLabel(row)
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {row.oneWay?.enabled && (
              <span className="rounded-full bg-[#edf4f1] px-1.5 py-0.5 text-[9px] font-semibold text-[#0f5e4f]">One-way</span>
            )}
            <ArrowUpRight size={13} aria-hidden className="text-[#9aa39f] transition-all duration-200 group-hover:translate-x-0.5 group-hover:text-[#0f5e4f]" />
          </span>
        </div>
      </div>
    </Link>
  );
}
type CompareMetric = {
  group: string;
  label: string;
  money?: boolean;
  best?: 'low' | 'high';
  /** Shown in the emerald tag on the winning column (e.g. "Lowest price"). */
  bestLabel?: string;
  get: (row: MarketplaceListing) => string | number;
};
const COMPARE_PRICING_METRICS: CompareMetric[] = [
  { group: 'Pricing', label: 'Daily rate', money: true, best: 'low', bestLabel: 'Lowest price', get: (r) => dailyPrice(r) },
  { group: 'Pricing', label: 'Weekly rate', money: true, best: 'low', bestLabel: 'Lowest', get: (r) => Number(r.ratePlan?.weeklyRate || 0) },
  { group: 'Pricing', label: 'Extra km', money: true, best: 'low', bestLabel: 'Lowest', get: (r) => Number(r.ratePlan?.extraKmRate || 0) },
  { group: 'Pricing', label: 'Deposit', money: true, best: 'low', bestLabel: 'Lowest deposit', get: (r) => Number(r.depositAmount || 0) },
];
const COMPARE_TRUST_METRICS: CompareMetric[] = [
  { group: 'Trust & policy', label: 'Seller rating', best: 'high', bestLabel: 'Top rated', get: (r) => Number(r.seller?.rating || 0) },
  { group: 'Trust & policy', label: 'Trust badges', get: (r) => (r.trustFlags ?? []).map((f) => FLAG_LABEL[f] || f).join(', ') || '—' },
  { group: 'Trust & policy', label: 'Min duration (days)', best: 'low', bestLabel: 'Shortest', get: (r) => Number(r.minDuration || 1) },
  {
    group: 'Trust & policy',
    label: 'Cancellation',
    get: (r) => {
      const c = (r as any).policies?.cancellation;
      if (!c) return '—';
      return `Free ≥${c.freeHours ?? 48}h · ${c.partialPct ?? 50}% ≥${c.partialHours ?? 24}h`;
    },
  },
  { group: 'Trust & policy', label: 'One-way allowed', get: (r) => (r.oneWay?.enabled ? 'Yes' : 'No') },
  { group: 'Trust & policy', label: 'Instant book', get: (r) => (r.instantBook ? 'Yes' : 'No') },
];
/**
 * Vehicle rows change with the selected asset class: truck compares tonnage and
 * body type instead of seats, JCB compares bucket capacity, lift height and
 * operator. Mixed-class comparisons fall back to type + key specs summary.
 */
function compareVehicleMetrics(items: MarketplaceListing[]): CompareMetric[] {
  const classes = new Set(items.map((item) => item.assetClass));
  if (items.length > 0 && classes.size === 1) {
    const def = ASSET_SPEC_CLASSES[items[0].assetClass];
    const metrics: CompareMetric[] = [
      { group: 'Vehicle', label: 'Type', get: (r) => ASSET_LABEL[r.assetClass] ?? r.assetClass },
    ];
    for (const field of def?.fields ?? []) {
      metrics.push({
        group: 'Vehicle',
        label: specMetricLabel(field),
        ...(field.best ? { best: field.best, bestLabel: field.bestLabel } : {}),
        get: (r) => {
          const value = specValueFor(r, field.key);
          if (value === undefined || value === null || value === '') return field.type === 'number' ? 0 : '—';
          if (field.type === 'number') return Number(value);
          if (field.type === 'boolean') return value ? 'Yes' : 'No';
          return String(value);
        },
      });
    }
    metrics.push({ group: 'Vehicle', label: 'Year', best: 'high', bestLabel: 'Newest', get: (r) => Number(r.vehicle?.year || 0) });
    return metrics;
  }
  return [
    { group: 'Vehicle', label: 'Type', get: (r) => ASSET_LABEL[r.assetClass] ?? r.assetClass },
    {
      group: 'Vehicle',
      label: 'Key specs',
      get: (r) => {
        const def = ASSET_SPEC_CLASSES[r.assetClass];
        const parts = (def?.fields ?? [])
          .map((field) => compactSpecLabel(field, specValueFor(r, field.key)))
          .filter(Boolean) as string[];
        return parts.length ? parts.join(' · ') : '—';
      },
    },
    { group: 'Vehicle', label: 'Year', best: 'high', bestLabel: 'Newest', get: (r) => Number(r.vehicle?.year || 0) },
  ];
}
function formatCompareValue(metric: CompareMetric, raw: string | number): string {
  if (metric.money) {
    const n = Number(raw);
    return n > 0 ? mkMoney(n) : '—';
  }
  if (raw === '' || raw === null || raw === undefined) return '—';
  if (typeof raw === 'number') {
    if (raw === 0) return '—';
    if (metric.label === 'Seller rating') return raw.toFixed(1);
  }
  return String(raw);
}
function CompareModal({
  items,
  onClose,
  onRemove,
}: {
  items: MarketplaceListing[];
  onClose: () => void;
  onRemove: (id: string) => void;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  const basePath = useMarketplaceBase();
  useModalFocus(true, onClose, modalRef);
  const groups = useMemo(() => {
    const map = new Map<string, CompareMetric[]>();
    const metrics = [...COMPARE_PRICING_METRICS, ...compareVehicleMetrics(items), ...COMPARE_TRUST_METRICS];
    for (const metric of metrics) map.set(metric.group, [...(map.get(metric.group) ?? []), metric]);
    return [...map.entries()];
  }, [items]);
  const bestIndexFor = (metric: CompareMetric): number => {
    if (!metric.best || items.length < 2) return -1;
    const values = items.map((item) => Number(metric.get(item)));
    const valid = values.filter((v) => Number.isFinite(v) && v > 0);
    if (valid.length < 2) return -1;
    const target = metric.best === 'low' ? Math.min(...valid) : Math.max(...valid);
    const idx = values.findIndex((v) => v === target);
    return idx;
  };
  return (
    <div className="mk-fade-in fixed inset-0 z-[100] flex items-stretch justify-center bg-slate-900/60 sm:items-center sm:p-4" onClick={onClose}>
      <div
        className="mk-enter flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl outline-none sm:h-auto sm:max-h-[90vh] sm:max-w-5xl sm:rounded-2xl"
        ref={modalRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Compare vehicles"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
          <div>
            <h2 className="text-base font-bold text-slate-900">Compare vehicles</h2>
            <p className="text-[11px] text-slate-500">Best value in each row is highlighted. Up to 3 vehicles.</p>
          </div>
          <button type="button" className="mk-tap rounded-lg px-3 py-2 text-sm text-slate-500 hover:bg-slate-100 hover:text-slate-700" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="border-b border-[#eee8dc] bg-[#eef5f2] px-4 py-2 text-[11px] font-medium text-[#0f5e4f] sm:hidden">
          Swipe sideways to see every vehicle →
        </div>
        <div tabIndex={0} role="region" aria-label="Comparison table, scroll sideways for more vehicles" className="flex-1 overflow-auto overscroll-contain">
          <table className="w-full min-w-[640px] border-collapse text-left text-sm">
            <caption className="sr-only">
              Compare {items.length} vehicles across pricing, vehicle details and trust policies
            </caption>
            <thead className="sticky top-0 z-10 bg-white">
              <tr>
                <th scope="col" className="sticky left-0 z-20 w-32 border-b border-slate-100 bg-white px-4 py-3 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Vehicle
                </th>
                {items.map((row) => (
                  <th key={row._id} scope="col" className="min-w-[170px] border-b border-slate-100 px-4 py-3 align-top font-normal">
                    <div className="flex flex-col gap-1.5">
                      <div className="flex h-16 items-center justify-center overflow-hidden rounded-xl bg-[#f4f0e7] text-[28px] text-[#0f5e4f]">
                        {row.mainImage || row.images?.[0] ? (
                          <img src={row.mainImage || row.images?.[0]} alt={row.title} className="h-full w-full object-cover" />
                        ) : (
                          <span aria-hidden><AssetIcon assetClass={row.assetClass} size={34} /></span>
                        )}
                      </div>
                      <div className="truncate text-sm font-semibold text-slate-900">{row.title}</div>
                      <div className="text-[11px] text-slate-500">{[row.location?.city, row.location?.area].filter(Boolean).join(' · ') || '—'}</div>
                      <div className="flex items-center gap-2">
                        <Link
                          to={`${basePath}/${row._id}`}
                          aria-label={`Book ${row.title}`}
                          className="mk-tap rounded-lg bg-[#0f5e4f] px-2.5 py-1 text-center text-[11px] font-semibold text-white"
                        >
                          Book
                        </Link>
                        <button
                          type="button"
                          aria-label={`Remove ${row.title} from compare`}
                          className="mk-tap rounded-lg border border-slate-300 px-2 py-1 text-[11px] text-slate-600"
                          onClick={() => onRemove(row._id)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </th>
                ))}
                {items.length < 3 && (
                  <th scope="col" className="min-w-[150px] border-b border-slate-100 px-4 py-3 align-middle font-normal">
                    <button
                      type="button"
                      onClick={onClose}
                      className="mk-tap flex h-full min-h-[140px] w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-[#d8d2c5] p-3 text-center text-[11px] font-medium text-[#77807b] transition hover:border-[#0f5e4f]/50 hover:bg-[#f4f8f6] hover:text-[#0f5e4f]"
                    >
                      <span className="text-xl" aria-hidden>＋</span>
                      Add another vehicle
                    </button>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {groups.map(([group, metrics]) => (
                <Fragment key={group}>
                  <tr>
                    <th
                      scope="colgroup"
                      colSpan={items.length + 2}
                      className="sticky left-0 bg-slate-50 px-4 py-2 text-left text-[10px] font-bold uppercase tracking-wider text-slate-500"
                    >
                      {group}
                    </th>
                  </tr>
                  {metrics.map((metric) => {
                    const bestIndex = bestIndexFor(metric);
                    return (
                      <tr key={`${group}-${metric.label}`} className="border-b border-slate-50">
                        <th scope="row" className="sticky left-0 z-10 bg-white px-4 py-2.5 text-left text-xs font-normal text-slate-500">
                          {metric.label}
                        </th>
                        {items.map((row, idx) => {
                          const value = formatCompareValue(metric, metric.get(row));
                          const isBest = idx === bestIndex;
                          return (
                            <td key={row._id} className="px-4 py-2.5">
                              <span
                                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs ${
                                  isBest ? 'bg-emerald-50 font-semibold text-emerald-800 ring-1 ring-emerald-200' : 'text-slate-800'
                                }`}
                              >
                                {value}
                                {isBest && <span className="rounded-full bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold text-white">{metric.bestLabel || 'Best'}</span>}
                              </span>
                            </td>
                          );
                        })}
                        {items.length < 3 && <td aria-hidden />}
                      </tr>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function MarketplacePage() {
  const { slug } = useParams();
  const companyId = slug || undefined;
  const { storefront } = useStorefront();
  const basePath = useMarketplaceBase();
  const { state, updateState, mode, setMode, query, setQuery, debouncedQuery, filters, setFilter, setMany, clearAll, activeCount } = useMarketplaceSearch();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  const [facets, setFacets] = useState<Facets | null>(null);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [rows, setRows] = useState<MarketplaceListing[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [suggestions, setSuggestions] = useState<any>(null);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [view, setView] = useState<'list' | 'area'>('list');
  const [compareCache, setCompareCache] = useState<Record<string, MarketplaceListing>>({});
  const [compareOpen, setCompareOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  // Progressive disclosure: detail filters start collapsed unless the URL
  // already carries an advanced filter (category, dates, price or duration).
  const [filtersOpen, setFiltersOpen] = useState(
    () =>
      Boolean(
        state.assetClass ||
          state.fromDate ||
          state.toDate ||
          state.duration ||
          state.fromTime ||
          state.toTime ||
          (state.passengers ?? 0) > 1 ||
          state.price?.min !== undefined ||
          state.price?.max !== undefined ||
          state.flags?.rcVerified ||
          state.flags?.zeroDeposit ||
          state.flags?.freeCancellation ||
          state.flags?.liveGps,
      ),
  );
  const [toast, setToast] = useState('');
  const portalPhone = usePortalStore((s) => s.phone);
  const [saveSearchOpen, setSaveSearchOpen] = useState(false);
  const [saveSearchName, setSaveSearchName] = useState('');
  const [saveSearchBusy, setSaveSearchBusy] = useState(false);
  const [saveSearchError, setSaveSearchError] = useState('');
  const saveSearchRef = useRef<HTMLDivElement>(null);
  useModalFocus(saveSearchOpen, () => setSaveSearchOpen(false), saveSearchRef);
  const [activeSegment, setActiveSegment] = useState<string>('');
  const [showAllCommercial, setShowAllCommercial] = useState(false);
  const [hoveredCity, setHoveredCity] = useState<string | null>(null);
  const [rides, setRides] = useState<MarketplaceRide[]>([]);
  const [ridesLoading, setRidesLoading] = useState(false);
  const [locations, setLocations] = useState<LocationCatalogResponse | null>(null);
  const [searchOverlay, setSearchOverlay] = useState(false);
  const [searchRefresh, setSearchRefresh] = useState(0);
  const suggestedSavedSearchName = () => {
    const parts: string[] = [];
    if (filters.q) parts.push(`“${String(filters.q).slice(0, 36)}”`);
    if (filters.assetClass) parts.push(ASSET_LABEL[filters.assetClass] || filters.assetClass);
    if (filters.city) parts.push(`in ${filters.city}`);
    else if (filters.origin && filters.destination) parts.push(`${filters.origin} → ${filters.destination}`);
    else if (filters.origin) parts.push(`from ${filters.origin}`);
    if (filters.oneWay === '1') parts.push('one-way');
    if (filters.instantBook === '1') parts.push('instant book');
    if (filters.withDriver === true) parts.push('with driver');
    if (filters.withDriver === false) parts.push('self-drive');
    return (parts.join(' ').trim() || 'All live vehicles').slice(0, 80);
  };
  const openSaveSearchDialog = () => {
    setSaveSearchError('');
    setSaveSearchName(portalPhone ? suggestedSavedSearchName() : '');
    setSaveSearchOpen(true);
  };
  const submitSaveSearch = async (event?: { preventDefault?: () => void }) => {
    event?.preventDefault?.();
    if (saveSearchBusy) return;
    setSaveSearchBusy(true);
    setSaveSearchError('');
    try {
      await portalApi.createSavedSearch({
        name: saveSearchName.trim() || suggestedSavedSearchName(),
        filters: filters as Record<string, any>,
        query: searchStateToQuery(state),
        alertsEnabled: true,
      });
      setSaveSearchOpen(false);
      setToast('Search saved — we will alert you when new listings match.');
      window.setTimeout(() => setToast(''), 3200);
    } catch (e: any) {
      setSaveSearchError(e?.message || 'Could not save the search');
    } finally {
      setSaveSearchBusy(false);
    }
  };
  // Compare ids live in the URL (?compare=id1,id2) so it is shareable.
  const compareIds = useMemo(
    () => (searchParams.get('compare') || '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 3),
    [searchParams],
  );
  const compareItems = useMemo(
    () => compareIds.map((id) => compareCache[id]).filter(Boolean),
    [compareIds, compareCache],
  );
  // Hysteresis prevents flicker while scrolling: show the fixed compact bar
  // once past the hero/search area, hide it again near the top. The expanded
  // shell stays in the flow, so nothing jumps or unmounts mid-interaction.
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      if (y < 80) {
        setCompact((prev) => (prev ? false : prev));
      } else if (y > 220) {
        setCompact((prev) => (prev ? prev : true));
      }
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  // Warm the lazy detail route as soon as the browser is idle so the first
  // card click opens instantly instead of waiting on a chunk download.
  useEffect(() => {
    const w = window as any;
    if (typeof w.requestIdleCallback === 'function') {
      const handle = w.requestIdleCallback(() => preloadListingDetail(), { timeout: 1500 });
      return () => w.cancelIdleCallback?.(handle);
    }
    const timer = window.setTimeout(() => preloadListingDetail(), 600);
    return () => window.clearTimeout(timer);
  }, []);
  // Server-backed operator segments (P8.7): counts and previews computed over
  // all live listings, not just the current page of search results.
  useEffect(() => {
    let cancelled = false;
    publicApi
      .marketplaceSegments(companyId)
      .then((data) => {
        if (!cancelled) setSegments(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (!cancelled) setSegments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId]);
  useEffect(() => {
    let cancelled = false;
    publicApi
      .marketplaceLocations({ limit: 500 })
      .then((data) => { if (!cancelled) setLocations(data); })
      .catch(() => { if (!cancelled) setLocations(null); });
    return () => { cancelled = true; };
  }, []);

  // Filter-aware category counts (P8.2): refetch when the other filters change.
  const facetKey = JSON.stringify([
    filters.city, filters.area, filters.state, filters.country, filters.pincode, filters.from, filters.to, filters.q,
    filters.withDriver, filters.oneWay, filters.instantBook, filters.sellerType, filters.duration,
    filters.seats, filters.fuel, filters.transmission, filters.origin, filters.destination, filters.passengers,
    filters.specs, filters.priceUnit, filters.allIn,
    filters.rcVerified, filters.zeroDeposit, filters.freeCancellation, filters.liveGps,
  ]);
  useEffect(() => {
    if (mode === 'delivery') {
      setFacets(null);
      return;
    }
    const scope = {
      city: filters.city, area: filters.area, state: filters.state, country: filters.country, pincode: filters.pincode,
      from: filters.from, to: filters.to, q: filters.q, withDriver: filters.withDriver,
      oneWay: filters.oneWay, instantBook: filters.instantBook, sellerType: filters.sellerType,
      duration: filters.duration,
      origin: filters.origin, destination: filters.destination, passengers: filters.passengers,
      seats: filters.seats, fuel: filters.fuel, transmission: filters.transmission, specs: filters.specs,
      priceUnit: filters.priceUnit, allIn: filters.allIn,
      rcVerified: filters.rcVerified, zeroDeposit: filters.zeroDeposit,
      freeCancellation: filters.freeCancellation, liveGps: filters.liveGps,
    };
    publicApi
      .marketplaceFacets(companyId, scope)
      .then((data) => {
        setFacets(data);
      })
      .catch(() => setFacets(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, facetKey, searchRefresh, mode]);

  useEffect(() => {
    let cancelled = false;
    if (debouncedQuery.length < 2) {
      setSuggestions(null);
      return;
    }
    setSuggestLoading(true);
    publicApi
      .marketplaceSuggest(debouncedQuery, companyId)
      .then((data) => {
        if (!cancelled) setSuggestions(data);
      })
      .catch(() => {
        if (!cancelled) setSuggestions(null);
      })
      .finally(() => {
        if (!cancelled) setSuggestLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, companyId]);

  useEffect(() => {
    if (mode === 'delivery') {
      // 5th tab shell (Chunk 1.2): no delivery inventory exists until Track 2;
      // never render vehicle listings or fake delivery results for this mode.
      setRows([]);
      setTotal(0);
      setError('');
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    publicApi
      .listMarketplace({ companyId, ...filters })
      .then((data) => {
        if (cancelled) return;
        setRows(data?.rows ?? []);
        setTotal(data?.total ?? 0);
      })
      .catch((e: any) => {
        if (!cancelled) setError(e?.message || 'Could not load the marketplace');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, filters, searchRefresh, mode]);

  // One-way scheduled rides fetched only in one-way mode.
  useEffect(() => {
    if (mode !== 'oneway') {
      setRides([]);
      setRidesLoading(false);
      return;
    }
    let cancelled = false;
    setRidesLoading(true);
    publicApi
      .marketplaceRides({
        companyId,
        origin: state.from || undefined,
        destination: state.to || undefined,
        date: state.fromDate || undefined,
        passengers: (state.passengers ?? 1) > 1 ? state.passengers : undefined,
      })
      .then((data) => {
        if (!cancelled) setRides(Array.isArray(data?.rows) ? data.rows : []);
      })
      .catch(() => {
        if (!cancelled) setRides([]);
      })
      .finally(() => {
        if (!cancelled) setRidesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, companyId, state.from, state.to, state.fromDate, state.passengers, searchRefresh]);

  // Resolve shareable compare ids that are not in the current result set yet.
  useEffect(() => {
    for (const id of compareIds) {
      if (compareCache[id]) continue;
      const inRows = rows.find((r) => r._id === id);
      if (inRows) {
        setCompareCache((prev) => ({ ...prev, [id]: inRows }));
        continue;
      }
      const prefetched = getPrefetchedListing(id);
      if (prefetched) {
        setCompareCache((prev) => ({ ...prev, [id]: prefetched }));
        continue;
      }
      publicApi
        .getMarketplaceListing(id)
        .then((data) => {
          if (data) setCompareCache((prev) => ({ ...prev, [id]: data }));
        })
        .catch(() => null);
    }
  }, [compareIds, rows, compareCache]);

  const tripMode = mode === 'oneway' || mode === 'roundtrip';

  // Empty query -> spotlight; typing >= 2 -> live grouped suggestions.
  const groups = useMemo(() => {
    const trimmed = query.trim();
    if (trimmed.length >= 2) return buildLiveSuggestionGroups(suggestions);
    return buildMarketplaceSpotlight({ facets, locations, assetLabels: ASSET_LABEL });
  }, [suggestions, query, facets, locations]);

  const onSuggestion = (value: string, item?: SuggestionGroup) => {
    if (!value) {
      setQuery('');
      setFilter('q', undefined);
      return;
    }
    if (item?.kind === 'booking') {
      setQuery(item.label);
      navigate(`${basePath}/${item.value}`);
      return;
    }
    setQuery(item?.label ?? value);
    if (!item) { setFilter('q', value); return; }
    const kind = item.kind;
    if (kind === 'country') setMany({ country: item.value, state: undefined, city: undefined, area: undefined, pincode: undefined });
    else if (kind === 'state') setMany({ state: item.value, country: undefined, city: undefined, area: undefined, pincode: undefined });
    else if (kind === 'city') setMany({ city: item.value, area: undefined, state: undefined, country: undefined, pincode: undefined });
    else if (kind === 'pincode') setMany({ pincode: item.value, city: undefined, area: undefined, state: undefined, country: undefined });
    else if (kind === 'locality' || kind === 'outskirt') setMany({ city: item.city, area: item.value, state: undefined, country: undefined, pincode: undefined });
    else if (kind === 'category' || (suggestions?.categories ?? []).some((c: any) => c.code === value)) setFilter('assetClass', value);
    else if (kind === 'place' || (suggestions?.places ?? []).includes(value)) setFilter('city', value);
    else setFilter('q', value);
  };

  const runSearch = () => {
    const trimmed = query.trim();
    if (!tripMode && trimmed && !isSelectedSuggestionLabel(trimmed, filters, suggestions?.categories)) {
      if (mode === 'place') setFilter('city', trimmed);
      else setFilter('q', trimmed);
    }
    setSearchOverlay(true);
    setSearchRefresh((value) => value + 1);
  };

  useEffect(() => {
    if (!searchOverlay) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - started;
      if ((elapsed >= 1500 && !loading && !ridesLoading) || elapsed >= 2800) {
        window.clearInterval(timer);
        setSearchOverlay(false);
      }
    }, 80);
    return () => window.clearInterval(timer);
  }, [searchOverlay, loading, ridesLoading]);

  const activeChips = useMemo(() => {
    const chips: { key: string; label: string; clear: () => void }[] = [];
    if (filters.assetClass) chips.push({ key: 'assetClass', label: ASSET_LABEL[filters.assetClass] ?? filters.assetClass, clear: () => setFilter('assetClass', undefined) });
    if (filters.q) chips.push({ key: 'q', label: `“${filters.q}”`, clear: () => { setQuery(''); setFilter('q', undefined); } });
    if (tripMode && state.from) chips.push({ key: 'origin', label: `From: ${state.from}`, clear: () => updateState({ from: undefined }) });
    if (state.mode === 'oneway' && state.to) chips.push({ key: 'destination', label: `To: ${state.to}`, clear: () => updateState({ to: undefined }) });
    if (tripMode && (state.passengers ?? 1) > 1) chips.push({ key: 'passengers', label: `${state.passengers} passengers`, clear: () => updateState({ passengers: undefined }) });
    if (filters.city) chips.push({ key: 'city', label: `📍 ${filters.city}`, clear: () => setFilter('city', undefined) });
    if (filters.area) chips.push({ key: 'area', label: `Area: ${filters.area}`, clear: () => setFilter('area', undefined) });
    if (filters.state) chips.push({ key: 'state', label: `State: ${filters.state}`, clear: () => setFilter('state', undefined) });
    if (filters.country) chips.push({ key: 'country', label: `Country: ${filters.country}`, clear: () => setFilter('country', undefined) });
    if (filters.pincode) chips.push({ key: 'pincode', label: `Pincode: ${filters.pincode}`, clear: () => setFilter('pincode', undefined) });
    if (filters.from && filters.to) chips.push({ key: 'dates', label: `📅 ${filters.from} → ${filters.to}`, clear: () => setMany({ fromDate: undefined, toDate: undefined }) });
    if (filters.duration) chips.push({ key: 'duration', label: `Rental: ${RENTAL_DURATION_LABELS[filters.duration] || filters.duration}`, clear: () => setFilter('duration', undefined) });
    if (state.fromTime) chips.push({ key: 'fromTime', label: `Pickup ${state.fromTime}`, clear: () => updateState({ fromTime: undefined }) });
    if (state.toTime) chips.push({ key: 'toTime', label: `Return ${state.toTime}`, clear: () => updateState({ toTime: undefined }) });
    if (filters.minPrice !== undefined || filters.maxPrice !== undefined) chips.push({ key: 'price', label: `${mkMoneyPlain(filters.minPrice ?? 0)}–${filters.maxPrice !== undefined ? mkMoneyPlain(filters.maxPrice) : '∞'}${state.priceUnit || state.flags?.allIn ? ` /${priceUnitSuffix(filters.priceUnit)}${state.flags?.allIn ? ' all-in' : ''}` : ''}`, clear: () => setMany({ minPrice: undefined, maxPrice: undefined }) });
    if (state.priceUnit) chips.push({ key: 'priceUnit', label: `Price per /${priceUnitSuffix(state.priceUnit)}`, clear: () => updateState({ priceUnit: undefined, price: undefined }) });
    if (state.flags?.allIn) chips.push({ key: 'allIn', label: 'Incl. GST + Fuel/Driver Bata', clear: () => updateState({ flags: { ...state.flags, allIn: undefined }, price: undefined }) });
    if (filters.withDriver !== undefined) chips.push({ key: 'withDriver', label: filters.withDriver ? 'With driver' : 'Self drive', clear: () => setFilter('withDriver', undefined) });
    if (filters.oneWay && state.mode !== 'oneway') chips.push({ key: 'oneWay', label: 'One-way', clear: () => setFilter('oneWay', undefined) });
    if (filters.instantBook) chips.push({ key: 'instantBook', label: '⚡ Instant book', clear: () => setFilter('instantBook', undefined) });
    if (state.flags?.rcVerified) chips.push({ key: 'rcVerified', label: 'RC/Insurance Verified', clear: () => setFilter('rcVerified', undefined) });
    if (state.flags?.zeroDeposit) chips.push({ key: 'zeroDeposit', label: 'Zero Deposit', clear: () => setFilter('zeroDeposit', undefined) });
    if (state.flags?.freeCancellation) chips.push({ key: 'freeCancellation', label: 'Free Cancellation', clear: () => setFilter('freeCancellation', undefined) });
    if (state.flags?.liveGps) chips.push({ key: 'liveGps', label: 'Live GPS Tracked', clear: () => setFilter('liveGps', undefined) });
    if (filters.sellerType) chips.push({ key: 'sellerType', label: sellerTypeLabel(filters.sellerType), clear: () => setFilter('sellerType', undefined) });
    if (filters.sort) chips.push({ key: 'sort', label: SORT_LABEL[filters.sort] || filters.sort, clear: () => setFilter('sort', undefined) });
    for (const chip of specFilterChips(state.assetClass, state.specs)) chips.push({ key: `spec-${chip.key}`, label: chip.label, clear: () => updateState({ specs: chip.nextSpecs }) });
    return chips;
  }, [filters, tripMode, state.from, state.to, state.mode, state.passengers, state.fromTime, state.toTime, state.assetClass, state.specs, state.priceUnit, state.flags, setFilter, setMany, setQuery, updateState]);

  const countFor = (code: string) => (facets?.assetClasses ?? []).find((c) => c.code === code)?.count ?? 0;

  const renderCategoryPill = (code: string | undefined, label: string, count?: number) => {
    const active = code ? filters.assetClass === code : !filters.assetClass;
    const zero = Boolean(code && count === 0);
    const iconColor = active ? 'text-white' : zero ? 'text-[#b8c0bb]' : 'text-[#0f5e4f]';
    return (
      <button
        key={code ?? 'all'}
        type="button"
        aria-pressed={active}
        aria-label={`${label}${count !== undefined ? `, ${count} available` : ''}`}
        onClick={() => setFilter('assetClass', code ? (filters.assetClass === code ? undefined : code) : undefined)}
        className={`mk-tap inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ${
          active
            ? 'border-[#0f5e4f] bg-[#0f5e4f] text-white shadow-[0_8px_18px_-12px_rgba(15,94,79,0.9)]'
            : zero
              ? 'border-[#e7e1d6] bg-[#faf8f3] text-[#a4aca7]'
              : 'border-[#e2dcd0] bg-white text-[#44504b] hover:border-[#0f5e4f]/40 hover:text-[#12201c]'
        }`}
      >
        {code ? (
          <AssetIcon assetClass={code} size={14} className={iconColor} />
        ) : (
          <Compass size={14} aria-hidden className={iconColor} />
        )}
        <span>{label}</span>
        {count !== undefined && (
          <span
            aria-hidden
            className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold tabular-nums ${
              active ? 'bg-white/15 text-white' : zero ? 'text-[#b8c0bb]' : 'bg-[#f2ede4] text-[#6c746f]'
            }`}
          >
            {count}
          </span>
        )}
      </button>
    );
  };

  const categoryRows = (
    <div role="group" aria-label="Vehicle categories" className="space-y-2">
      <div className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-[104px_1fr] sm:items-center">
        <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">All types</span>
        <div tabIndex={0} aria-label="All vehicle types" className="mk-no-scrollbar flex flex-wrap gap-1.5">
          {renderCategoryPill(undefined, 'All', facets?.total)}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-[104px_1fr] sm:items-start">
        <span className="pt-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Passenger</span>
        <div tabIndex={0} aria-label="Passenger vehicle types" className="mk-no-scrollbar flex flex-wrap gap-1.5">
          {PASSENGER_CODES.map((code) => renderCategoryPill(code, ASSET_LABEL[code], countFor(code)))}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-[104px_1fr] sm:items-start">
        <span className="pt-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Commercial &amp; equipment</span>
        <div tabIndex={0} aria-label="Commercial and equipment vehicle types" className="mk-no-scrollbar flex flex-wrap items-center gap-1.5">
          {(() => {
            const tail = COMMERCIAL_CODES.slice(3);
            const tailActive = tail.includes(filters.assetClass ?? '');
            const expanded = showAllCommercial || tailActive;
            return (
              <>
                {(expanded ? COMMERCIAL_CODES : COMMERCIAL_CODES.slice(0, 3)).map((code) =>
                  renderCategoryPill(code, ASSET_LABEL[code], countFor(code)),
                )}
                {tail.length > 0 && (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setShowAllCommercial((v) => !v)}
                    className="mk-tap inline-flex items-center gap-1 rounded-full border border-dashed border-[#cfc8ba] px-3 py-1.5 text-[11px] font-semibold text-[#5d6a65] transition hover:border-[#0f5e4f]/45 hover:text-[#0f5e4f]"
                  >
                    {showAllCommercial ? 'Show fewer types' : expanded ? `More types (${tail.length})` : `Show ${tail.length} more types`}
                  </button>
                )}
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );

  // Rental length (Phase 2): filters supply by hourly/daily/weekly/monthly rate
  // and updates the category counts through the facets endpoint.
  const durationRow = (
    <div role="group" aria-label="Rental length" className="mt-2 grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-[104px_1fr] sm:items-center">
      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Rental length</span>
      <div tabIndex={0} aria-label="Rental length options" className="mk-no-scrollbar flex flex-wrap gap-1.5">
        <Chip active={!filters.duration} icon={<Compass size={13} />} ariaLabel="Any length" onClick={() => setFilter('duration', undefined)}>
          Any length
        </Chip>
        {(['hourly', 'daily', 'weekly', 'monthly'] as const).map((mode) => (
          <Chip
            key={mode}
            active={filters.duration === mode}
            icon={<Clock size={13} />}
            ariaLabel={RENTAL_DURATION_LABELS[mode]}
            onClick={() => setFilter('duration', filters.duration === mode ? undefined : mode)}
          >
            {RENTAL_DURATION_LABELS[mode]}
            {typeof facets?.durations?.[mode] === 'number' && (
              <span aria-hidden className="ml-0.5 tabular-nums opacity-75">({facets.durations[mode]})</span>
            )}
          </Chip>
        ))}
      </div>
    </div>
  );

  // Local fallback if the segments endpoint is unreachable: derive rails from
  // the current result rows so the browsing experience still works.
  const segmentDefs = [
    { type: 'tenant', title: sellerTypeLabel('tenant'), blurb: SEGMENT_BLURBS.tenant },
    { type: 'sub_vendor', title: sellerTypeLabel('sub_vendor'), blurb: SEGMENT_BLURBS.sub_vendor },
    { type: 'independent', title: sellerTypeLabel('independent'), blurb: SEGMENT_BLURBS.independent },
  ];
  const localSegments = useMemo<Segment[]>(
    () =>
      segmentDefs
        .map((def) => {
          const listings = rows.filter((r) => r.seller?.type === def.type);
          return { ...def, count: listings.length, listings };
        })
        .filter((seg) => seg.count > 0)
        .sort((a, b) => b.count - a.count),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows],
  );
  const activeSegments = segments.length > 0 ? segments : localSegments;
  const showSegments = !loading && view === 'list' && activeCount === 0 && !filters.q && activeSegments.length > 0;
  const currentSegment = activeSegments.find((s) => s.type === activeSegment) ?? activeSegments[0];
  const segmentTabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const focusSegmentTab = (type: string) => {
    window.requestAnimationFrame(() => segmentTabRefs.current[type]?.focus());
  };
  const onSegmentKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (activeSegments.length === 0) return;
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % activeSegments.length;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + activeSegments.length) % activeSegments.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = activeSegments.length - 1;
    if (nextIndex === null) return;
    e.preventDefault();
    const nextType = activeSegments[nextIndex].type;
    setActiveSegment(nextType);
    focusSegmentTab(nextType);
  };

  const areaGroups = useMemo(() => {
    const map = new Map<string, MarketplaceListing[]>();
    for (const row of rows) {
      const key = row.location?.city || row.location?.area || 'Other';
      map.set(key, [...(map.get(key) ?? []), row]);
    }
    return [...map.entries()].map(([city, items]) => {
      // Forward-compatible: if listings carry coordinates, average them so the
      // city pin moves from the city-centre default to the real location.
      const geo = items
        .map((r: any) => r.location)
        .filter((loc: any) => loc && typeof loc.lat === 'number' && typeof loc.lng === 'number');
      const lat = geo.length ? geo.reduce((sum: number, loc: any) => sum + loc.lat, 0) / geo.length : undefined;
      const lng = geo.length ? geo.reduce((sum: number, loc: any) => sum + loc.lng, 0) / geo.length : undefined;
      return { city, items, ...(lat !== undefined && lng !== undefined ? { lat, lng } : {}) };
    });
  }, [rows]);

  /** Write ?compare=id1,id2 with literal commas (readable + shareable). */
  const writeCompare = (ids: string[]) => {
    const next = new URLSearchParams(searchParams);
    if (ids.length) next.set('compare', ids.join(','));
    else next.delete('compare');
    const qs = next.toString().replace(/%2C/gi, ',');
    navigate({ pathname: location.pathname, search: qs ? `?${qs}` : '' }, { replace: true });
  };

  const toggleCompare = (row: MarketplaceListing) => {
    const exists = compareIds.includes(row._id);
    let nextIds: string[];
    if (exists) {
      nextIds = compareIds.filter((id) => id !== row._id);
    } else if (compareIds.length >= 3) {
      setToast('Compare holds up to 3 vehicles — oldest removed');
      window.setTimeout(() => setToast(''), 2600);
      nextIds = [...compareIds.slice(1), row._id];
    } else {
      nextIds = [...compareIds, row._id];
    }
    setCompareCache((prev) => ({ ...prev, [row._id]: row }));
    writeCompare(nextIds);
  };

  const removeCompare = (id: string) => {
    writeCompare(compareIds.filter((x) => x !== id));
  };

  const clearCompare = () => {
    writeCompare([]);
  };

  const segmentTotal = activeSegments.reduce((sum, seg) => sum + (Number(seg.count) || 0), 0);
  const heroStats: Array<{ label: string; value: number | string; icon: React.ComponentType<any> }> = [
    { label: 'Live listings', value: segmentTotal || total || '—', icon: CarFront },
    { label: 'Operator types', value: segments.length || activeSegments.length || '—', icon: Layers },
    { label: 'Instant book', value: typeof facets?.flags?.instantBook === 'number' ? facets.flags.instantBook : '—', icon: Zap },
    { label: 'One-way ready', value: typeof facets?.flags?.oneWay === 'number' ? facets.flags.oneWay : '—', icon: Route },
  ];
  const datesChosen = Boolean(filters.from && filters.to);
  const summaryParts: string[] = [];
  if (tripMode) {
    summaryParts.push(mode === 'oneway' ? 'One-way trips' : 'Round trips');
    if (state.from) summaryParts.push(`from ${state.from}`);
    if (mode === 'oneway' && state.to) summaryParts.push(`to ${state.to}`);
    if (state.fromDate && state.toDate) summaryParts.push(`${state.fromDate} → ${state.toDate}`);
    if ((state.passengers ?? 1) > 1) summaryParts.push(`${state.passengers} passengers`);
  } else if (filters.city) {
    summaryParts.push(`in ${filters.city}`);
  }
  if (filters.assetClass) summaryParts.push(ASSET_LABEL[filters.assetClass] ?? filters.assetClass);
  if (filters.duration) summaryParts.push(`${RENTAL_DURATION_LABELS[filters.duration] || filters.duration} rentals`);
  const resultsSummary = summaryParts.length ? summaryParts.join(' · ') : 'Live availability from verified partners';

  return (
    <div className={`mk-root relative mx-auto max-w-7xl px-4 pt-24 sm:pt-28 md:px-8 ${compareIds.length > 0 ? 'pb-60 sm:pb-36' : 'pb-28'}`}>
      {/* Editorial hero */}
      <section className="mk-hero relative overflow-hidden px-6 pb-16 pt-9 md:px-12 md:pb-20 md:pt-12">
        {storefront && (
          <div
            data-testid="storefront-banner"
            className="relative z-10 mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/15 bg-white/[0.08] px-4 py-3 text-white backdrop-blur-md"
          >
            <div className="flex min-w-0 items-center gap-3">
              {storefront.logoUrl ? (
                <img
                  src={storefront.logoUrl}
                  alt={`${storefront.name} logo`}
                  className="h-10 w-10 shrink-0 rounded-xl bg-white/90 object-contain p-1"
                />
              ) : (
                <span
                  aria-hidden
                  className="mk-display flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-sm font-bold text-white"
                >
                  {storefront.name.slice(0, 2).toUpperCase()}
                </span>
              )}
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#9bd4c4]">
                  Verified tenant storefront
                </div>
                <div className="truncate text-base font-bold">{storefront.name}</div>
                <div className="truncate text-[11px] text-[#a9c8bf]">
                  {[storefront.city, storefront.state].filter(Boolean).join(', ') || storefront.legalName}
                  {storefront.contactPhone ? ` · ${storefront.contactPhone}` : ''}
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-[#e7f2ee]">
              <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1">
                {storefront.marketplace.liveListings} live listings
              </span>
              <span className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1">
                {storefront.marketplace.sellers} verified sellers
              </span>
              {storefront.contactEmail && (
                <a
                  href={`mailto:${storefront.contactEmail}`}
                  className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 underline-offset-2 hover:underline"
                >
                  {storefront.contactEmail}
                </a>
              )}
            </div>
          </div>
        )}
        <div className="relative z-10 max-w-3xl lg:max-w-[calc(100%-320px)]">
          <h1 className="mk-display text-[2.15rem] font-bold leading-[1.06] tracking-[-0.03em] text-white sm:text-[2.6rem] md:text-[3rem]">
            Rent from verified partners
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-[#cfe2dc] md:text-[15px]">
            Cars, bikes, buses, trucks and equipment from rental companies and independent owners. Every seller is verified before a listing goes live.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-semibold text-[#e7f2ee]">
            <span className="inline-flex items-center gap-2">
              <ShieldCheck size={15} aria-hidden className="text-[#9bd4c4]" />
              Verified sellers
            </span>
            <span className="inline-flex items-center gap-2">
              <BadgeCheck size={15} aria-hidden className="text-[#9bd4c4]" />
              Insured listings
            </span>
            <span className="inline-flex items-center gap-2">
              <Route size={15} aria-hidden className="text-[#9bd4c4]" />
              Transparent pricing
            </span>
          </div>
        </div>
        <aside
          aria-label="Live marketplace snapshot"
          className="relative z-10 mt-6 hidden lg:absolute lg:right-10 lg:top-1/2 lg:mt-0 lg:block lg:w-[272px] lg:-translate-y-1/2"
        >
          <div className="rounded-[22px] border border-white/15 bg-white/[0.08] p-4 shadow-[0_24px_50px_-30px_rgba(0,0,0,0.6)] backdrop-blur-md">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#9bd4c4]">Live marketplace</span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2 py-0.5 text-[9px] font-semibold text-[#e7f2ee]">
                <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#5fe0b9]" />
                Updating live
              </span>
            </div>
            <div className="mt-3.5 grid grid-cols-2 gap-2">
              {heroStats.map(({ label, value, icon: Icon }) => (
                <div key={label} className="rounded-2xl border border-white/10 bg-white/[0.06] px-3 py-2.5">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#a9c8bf]">
                    <Icon size={12} aria-hidden className="text-[#9bd4c4]" />
                    {label}
                  </div>
                  <div className="mk-display mt-2 text-2xl font-bold leading-none tracking-tight text-white tabular-nums">{value}</div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-[#a9c8bf]">
              Verified sellers only. Payment and handover are arranged directly with the seller after confirmation.
            </p>
          </div>
        </aside>
      </section>

      {/* Search shell overlapping the hero for a tighter first fold */}
      <div
        role="search"
        aria-label="Marketplace search and filters"
        className="relative z-20 -mt-9 rounded-[24px] border border-[#e2dcd0] bg-[#fffdf9]/95 p-4 shadow-[0_28px_70px_-36px_rgba(18,32,28,0.45)] backdrop-blur-xl md:-mt-11 md:mx-6 md:p-5"
      >
        <div className="flex flex-1 flex-wrap items-center justify-between gap-3">
          <div className="mk-no-scrollbar max-w-full overflow-x-auto">
            <SegmentedControl
              value={mode}
              onChange={(next) => setMode(next)}
              options={[
                { value: 'vehicle', label: 'Find a vehicle', icon: <CarFront size={14} aria-hidden /> },
                { value: 'place', label: 'Where are you going?', icon: <MapPin size={14} aria-hidden /> },
                { value: 'oneway', label: 'One-way trip', icon: <Route size={14} aria-hidden /> },
                { value: 'roundtrip', label: 'Round trip', icon: <ArrowLeftRight size={14} aria-hidden /> },
                { value: 'delivery', label: 'Local delivery ≤40 km', icon: <Truck size={14} aria-hidden /> },
              ]}
            />
          </div>
          <div className={`flex w-full items-center gap-2 md:w-auto ${tripMode ? 'justify-end' : ''}`}>
            {!tripMode && (
              <div className="min-w-0 flex-1 md:w-[24rem]">
                <Combobox
                  value={query}
                  onValueChange={onSuggestion}
                  onQueryChange={setQuery}
                  placeholder={mode === 'vehicle' ? 'Search cars, buses, Innova, 500081…' : 'Search a city, area or pincode…'}
                  groups={groups}
                  loading={suggestLoading || (query.trim().length >= 2 && query.trim() !== debouncedQuery.trim())}
                />
              </div>
            )}
            <button
              type="button"
              onClick={runSearch}
              aria-label="Search marketplace"
              data-testid="marketplace-search-button"
              className="mk-tap inline-flex h-[46px] shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-[#0f5e4f] to-[#147a67] px-4 text-xs font-bold text-white shadow-[0_12px_24px_-16px_rgba(15,94,79,0.9)] transition hover:brightness-110"
            >
              <Search size={15} aria-hidden />
              <span>Search</span>
            </button>
            {mode !== 'delivery' && (
            <button
              type="button"
              onClick={() => {
                if (typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 768px)').matches) {
                  setFiltersOpen((v) => !v);
                } else {
                  setSheetOpen(true);
                }
              }}
              aria-expanded={filtersOpen}
              aria-controls="mk-desktop-filters"
              title="Show or hide detail filters"
              className={`mk-tap inline-flex h-[46px] shrink-0 items-center gap-1.5 rounded-xl border px-3.5 text-xs font-bold transition ${
                filtersOpen
                  ? 'border-[#0f5e4f] bg-[#edf4f1] text-[#0f5e4f]'
                  : 'border-[#ddd6c8] bg-white text-[#25332e] hover:border-[#0f5e4f]/45'
              }`}
            >
              <SlidersHorizontal size={15} aria-hidden />
              <span>Filters</span>
              {activeCount > 0 && (
                <span aria-hidden className="rounded-full bg-[#0f5e4f] px-1.5 py-0.5 text-[9px] font-bold text-white tabular-nums">
                  {activeCount}
                </span>
              )}
              <ChevronDown size={14} aria-hidden className={`transition-transform duration-200 ${filtersOpen ? 'rotate-180' : ''}`} />
            </button>
            )}
          </div>
        </div>

        {tripMode && (
          <div className="mt-3.5 grid grid-cols-1 gap-2.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
            <LocationCombobox
              label="From"
              companyId={companyId}
              placeholder="From - pickup city or area"
              value={state.from}
              onChange={(next, item) => updateState({ from: item && ['locality', 'outskirt', 'pincode'].includes(item.kind) ? item.city ?? next : next })}
            />
            <LocationCombobox
              label="To"
              companyId={companyId}
              placeholder={mode === 'oneway' ? 'To - drop-off city' : 'To - destination (optional)'}
              value={state.to}
              onChange={(next, item) => updateState({ to: item && ['locality', 'outskirt', 'pincode'].includes(item.kind) ? item.city ?? next : next })}
            />
            <div className="min-w-0">
              <TimestampRangePicker state={state} updateState={updateState} bufferMinutes={facets?.bookingBufferMinutes} />
            </div>
            <div
              role="group"
              aria-label="Passengers"
              className="flex min-h-[46px] items-center justify-between gap-2 rounded-xl border border-[#ddd6c8] bg-white px-3 shadow-[0_1px_2px_rgba(18,32,28,0.04)]"
            >
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5d6a65]">
                <Users size={14} aria-hidden className="text-[#0f5e4f]" />
                Passengers
              </span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Decrease passengers"
                  disabled={(state.passengers ?? 1) <= 1}
                  onClick={() => updateState({ passengers: Math.max(1, (state.passengers ?? 1) - 1) })}
                  className="mk-tap flex h-7 w-7 items-center justify-center rounded-full border border-[#e2dcd0] text-[#3d4944] transition hover:border-[#0f5e4f]/45 disabled:opacity-35"
                >
                  <Minus size={13} aria-hidden />
                </button>
                <span aria-live="polite" data-testid="passenger-count" className="w-5 text-center text-sm font-bold tabular-nums text-[#12201c]">
                  {state.passengers ?? 1}
                </span>
                <button
                  type="button"
                  aria-label="Increase passengers"
                  onClick={() => updateState({ passengers: Math.min(100, (state.passengers ?? 1) + 1) })}
                  className="mk-tap flex h-7 w-7 items-center justify-center rounded-full border border-[#e2dcd0] text-[#3d4944] transition hover:border-[#0f5e4f]/45"
                >
                  <Plus size={13} aria-hidden />
                </button>
              </span>
            </div>
          </div>
        )}

        {mode !== 'delivery' && (
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          <span className="mr-1 hidden text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f] md:inline">Quick filters</span>
          <Chip
            active={!filters.oneWay && !filters.instantBook && !filters.rcVerified && !filters.zeroDeposit && !filters.freeCancellation && !filters.liveGps && filters.withDriver === undefined}
            icon={<Compass size={13} />}
            ariaLabel="All quick filters"
            onClick={() => updateState({ mode: mode === 'oneway' ? 'vehicle' : mode, flags: undefined })}
          >
            All
          </Chip>
          <Chip
            active={!!filters.oneWay}
            icon={<Route size={13} />}
            onClick={() => {
              if (mode === 'oneway') setMode('vehicle');
              else setFilter('oneWay', filters.oneWay ? undefined : 1);
            }}
          >
            One-way{typeof facets?.flags?.oneWay === 'number' && <span aria-hidden className="ml-0.5 tabular-nums opacity-75">({facets.flags.oneWay})</span>}
          </Chip>
          <Chip active={!!filters.instantBook} icon={<Zap size={13} />} ariaLabel="⚡ Instant book" onClick={() => setFilter('instantBook', filters.instantBook ? undefined : 1)}>
            Instant book{typeof facets?.flags?.instantBook === 'number' && <span aria-hidden className="ml-0.5 tabular-nums opacity-75">({facets.flags.instantBook})</span>}
          </Chip>
          <Chip active={filters.withDriver === true} icon={<UserRound size={13} />} onClick={() => setFilter('withDriver', filters.withDriver === true ? undefined : true)}>
            With driver
          </Chip>
          <Chip active={filters.withDriver === false} icon={<CarFront size={13} />} onClick={() => setFilter('withDriver', filters.withDriver === false ? undefined : 0)}>
            Self drive
          </Chip>
          {activeCount > 0 && (
            <button
              type="button"
              className="ml-auto text-xs font-semibold text-[#77807b] underline decoration-[#c9c2b6] underline-offset-4 transition hover:text-[#12201c]"
              onClick={clearAll}
            >
              Clear all ({activeCount})
            </button>
          )}
        </div>
        )}
        {(mode === 'vehicle' || mode === 'place' || mode === 'delivery') && <GeoRadiusBar state={state} updateState={updateState} mode={mode} />}

        {filtersOpen && (
          <div
            id="mk-desktop-filters"
            className="mk-enter mt-4 hidden rounded-2xl border border-[#eee8dc] bg-[#fbf9f4] p-4 md:block"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Refine your search</div>
              <div className="flex items-center gap-3">
                {activeCount > 0 && (
                  <button
                    type="button"
                    onClick={clearAll}
                    className="text-[11px] font-semibold text-[#0f5e4f] underline decoration-[#cfe0d9] underline-offset-4 transition hover:text-[#0b4b40]"
                  >
                    Reset all
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  className="text-[11px] font-semibold text-[#77807b] underline decoration-[#cfc8ba] underline-offset-4 transition hover:text-[#12201c]"
                >
                  Hide filters
                </button>
              </div>
            </div>
            {categoryRows}
            {durationRow}
            <SpecFilterPanel state={state} updateState={updateState} />
            {mode !== 'delivery' && <TrustReadinessPanel state={state} updateState={updateState} facets={facets} />}

            <div className="mt-4 grid grid-cols-1 gap-3 rounded-2xl border border-[#e5dfd3] bg-white/70 p-3.5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] md:items-start">
              <TimestampRangePicker state={state} updateState={updateState} bufferMinutes={facets?.bookingBufferMinutes} />
              <PriceFilterPanel state={state} updateState={updateState} filters={filters} facets={facets} setMany={setMany} />
            </div>

            {/* Sticky panel footer: reset or apply & collapse */}
            <div className="sticky bottom-0 z-10 -mx-4 mt-4 flex items-center justify-between gap-2 rounded-b-2xl border-t border-[#eee8dc] bg-[#fbf9f4]/95 px-4 py-3 backdrop-blur">
              <button
                type="button"
                disabled={activeCount === 0}
                onClick={clearAll}
                className="mk-tap rounded-xl border border-[#ddd6c8] bg-white px-4 py-2 text-xs font-semibold text-[#3d4944] transition hover:border-[#0f5e4f]/45 disabled:opacity-40"
              >
                Reset filters
              </button>
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                className="mk-tap rounded-xl bg-[#0f5e4f] px-5 py-2 text-xs font-bold text-white shadow-[0_12px_24px_-16px_rgba(15,94,79,0.9)] transition hover:bg-[#0b4b40]"
              >
                Apply filters · {loading ? '…' : `${total} result${total === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        )}

        {activeChips.length > 0 && (
          <div className="mt-3 hidden flex-wrap items-center gap-1.5 border-t border-[#eee8dc] pt-3 md:flex">
            <span className="mr-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Active</span>
            {activeChips.map((chip) => (
              <Chip key={chip.key} active onRemove={chip.clear}>{chip.label}</Chip>
            ))}
          </div>
        )}
      </div>

      {/* Fixed compact bar on scroll: search jump + filters, without duplicating inputs */}
      {compact && (
        <div className="pointer-events-none fixed inset-x-0 top-20 z-30 px-4 md:top-24">
          <div className="mk-enter pointer-events-auto mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e2dcd0] bg-[#fffdf9]/95 px-3 py-2 shadow-[0_18px_45px_-24px_rgba(18,32,28,0.45)] backdrop-blur-xl">
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="mk-tap flex min-w-0 items-center gap-2 rounded-lg px-2 py-1 text-sm font-semibold text-[#25332e] hover:bg-[#f5f2ea]"
            >
              <Search size={15} aria-hidden className="text-[#0f5e4f]" />
              <span className="max-w-[42vw] truncate">{query || (mode === 'place' ? 'Where are you going?' : mode === 'delivery' ? 'Local delivery ≤40 km' : 'Find a vehicle')}</span>
            </button>
            <div className="flex items-center gap-2">
              {activeCount > 0 && (
                <span className="hidden rounded-full bg-[#edf4f1] px-2 py-0.5 text-[10px] font-bold text-[#0f5e4f] sm:inline">
                  {activeCount} active
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                  window.setTimeout(() => document.querySelector<HTMLInputElement>('input[role="combobox"]')?.focus(), 320);
                }}
                className="mk-tap rounded-lg border border-[#ddd6c8] bg-white px-3 py-1.5 text-xs font-semibold text-[#3d4944] hover:border-[#0f5e4f]/45"
              >
                Search
              </button>
              <button
                type="button"
                onClick={() => {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                  if (typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 768px)').matches) {
                    setFiltersOpen(true);
                  } else {
                    setSheetOpen(true);
                  }
                }}
                aria-label={`Show filters${activeCount ? `, ${activeCount} active` : ''}`}
                className="mk-tap inline-flex items-center gap-1.5 rounded-lg bg-[#12201c] px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#0f5e4f]"
              >
                <SlidersHorizontal size={13} aria-hidden />
                Filters{activeCount ? ` (${activeCount})` : ''}
              </button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {filters.sellerType && (
        <section
          aria-label="Active segment"
          className="mt-7 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#d7e6e0] bg-[#eef5f2] px-5 py-4"
        >
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#0f5e4f]">Segment</div>
            <h2 className="mk-display mt-0.5 text-lg font-bold tracking-tight text-[#12201c]">{sellerTypeLabel(filters.sellerType)}</h2>
            <p className="text-xs text-[#5d6a65]">
              {SEGMENT_BLURBS[filters.sellerType] || 'Filtered by seller type'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setFilter('sellerType', undefined)}
            className="mk-tap inline-flex items-center gap-1.5 rounded-full border border-[#b9d3c9] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#0f5e4f] hover:bg-[#f6faf8]"
          >
            <ChevronLeft size={13} aria-hidden />
            All sellers
          </button>
        </section>
      )}

      {/* Interactive operator segments: one clean tabbed showcase on an unfiltered browse */}
      {showSegments && currentSegment && (
        <section className="mt-8" aria-labelledby="segment-browse-title">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 id="segment-browse-title" className="mk-display text-xl font-bold tracking-tight text-[#12201c] md:text-2xl">Browse by segment</h2>
              <p className="mt-0.5 text-xs text-[#77807b]">Verified supply grouped by operator type</p>
            </div>
            <div
              role="tablist"
              aria-label="Seller segments"
              className="mk-no-scrollbar flex max-w-full gap-1 overflow-x-auto rounded-full border border-[#e2dcd0] bg-[#f4f0e8] p-1"
            >
              {activeSegments.map((seg, index) => {
                const isActive = currentSegment.type === seg.type;
                return (
                  <button
                    key={seg.type}
                    ref={(el) => {
                      segmentTabRefs.current[seg.type] = el;
                    }}
                    type="button"
                    role="tab"
                    id={`seg-tab-${seg.type}`}
                    aria-selected={isActive}
                    aria-controls={`seg-panel-${seg.type}`}
                    tabIndex={isActive ? 0 : -1}
                    onClick={() => setActiveSegment(seg.type)}
                    onKeyDown={(e) => onSegmentKeyDown(e, index)}
                    className={`mk-tap inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                      isActive
                        ? 'bg-white text-[#12201c] shadow-[0_2px_10px_-5px_rgba(18,32,28,0.4)] ring-1 ring-black/[0.04]'
                        : 'text-[#6b746f] hover:text-[#12201c]'
                    }`}
                  >
                    {seg.title}
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                        isActive ? 'bg-[#e7f1ed] text-[#0f5e4f]' : 'bg-white/70 text-[#8b948f]'
                      }`}
                    >
                      {seg.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div
            key={currentSegment.type}
            role="tabpanel"
            id={`seg-panel-${currentSegment.type}`}
            aria-labelledby={`seg-tab-${currentSegment.type}`}
            data-segment={currentSegment.type}
            className="mk-enter mt-4 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-3.5 shadow-[0_16px_40px_-34px_rgba(18,32,28,0.4)] md:p-4"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 px-0.5">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <h3 className="text-sm font-bold tracking-[-0.01em] text-[#12201c]">{currentSegment.title}</h3>
                <span className="rounded-full bg-[#f1ede4] px-2 py-0.5 text-[10px] font-bold text-[#6c746f]">
                  {currentSegment.count} listing{currentSegment.count === 1 ? '' : 's'}
                </span>
                {currentSegment.blurb && <span className="text-[11px] text-[#8b948f]">{currentSegment.blurb}</span>}
              </div>
              <button
                type="button"
                aria-label={`View all ${currentSegment.title}`}
                className="mk-tap inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-[#0f5e4f] hover:underline hover:underline-offset-4"
                onClick={() => setFilter('sellerType', currentSegment.type)}
              >
                View all
                <ArrowRight size={13} aria-hidden />
              </button>
            </div>
            <div
              tabIndex={0}
              aria-label={`${currentSegment.title} listings, scroll horizontally`}
              className="mk-snap-rail mk-no-scrollbar flex gap-2.5 overflow-x-auto pb-1"
            >
              {currentSegment.listings.slice(0, 8).map((row) => (
                <SegmentMiniCard key={row._id} row={row} />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* One-way scheduled rides (Phase 4) */}
      {mode === 'oneway' && (
        <section className="mt-8" aria-labelledby="mk-rides-title">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="mk-rides-title" className="mk-display text-xl font-bold tracking-tight text-[#12201c] md:text-2xl">
                One-way rides
              </h2>
              <p className="mt-0.5 text-xs text-[#77807b]">
                Scheduled seats with stops and per-stop fares · {state.from || 'any pickup'}
                {state.to ? ` → ${state.to}` : ''}
                {state.fromDate ? ` · ${state.fromDate}` : ''}
              </p>
            </div>
            {rides.length > 0 && (
              <span className="rounded-full bg-[#eef5f2] px-3 py-1 text-[11px] font-bold text-[#0f5e4f] ring-1 ring-[#cfe0d9]">
                {rides.length} ride{rides.length === 1 ? '' : 's'}
              </span>
            )}
          </div>
          {ridesLoading ? (
            <RideCardsSkeleton />
          ) : rides.length === 0 ? (
            <div className="rounded-[20px] border border-dashed border-[#d8d2c5] bg-[#fffdf9]/70 px-4 py-4 text-xs text-[#77807b]">
              No scheduled one-way rides match yet — book a one-way vehicle below or try another date.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {rides.map((ride) => {
                const stops = ride.stops ?? [];
                const dep = ride.departureAt ? new Date(ride.departureAt) : null;
                return (
                  <Link
                    key={ride._id}
                    to={`${basePath}/rides/${ride._id}`}
                    data-testid="ride-card"
                    className="group flex flex-col rounded-[20px] border border-[#e5dfd3] bg-[#fffdf9] p-4 shadow-[0_1px_2px_rgba(18,32,28,0.04)] transition duration-200 hover:-translate-y-0.5 hover:border-[#b9d3c9] hover:shadow-[0_24px_48px_-28px_rgba(18,32,28,0.45)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full bg-[#eef5f2] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-[#0f5e4f] ring-1 ring-[#cfe0d9]">
                        One-way ride
                      </span>
                      <span className="text-[11px] font-bold text-[#12201c]">
                        {mkMoney(ride.totalPerSeat)}
                        <span className="font-medium text-[#8b948f]">/seat</span>
                      </span>
                    </div>
                    <div className="mt-2.5 truncate text-sm font-bold text-[#12201c] transition group-hover:text-[#0f5e4f]">{ride.title}</div>
                    <div className="mt-1 text-xs font-semibold text-[#0f5e4f]">
                      {ride.route?.start} → {ride.route?.end} · {stops.length} stop{stops.length === 1 ? '' : 's'} · {ride.seatsLeft} seat
                      {ride.seatsLeft === 1 ? '' : 's'}
                    </div>
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#5d6a65]">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={12} aria-hidden className="text-[#0f5e4f]" />
                        {dep
                          ? mkDateTime(dep, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }, 'Schedule soon')
                          : 'Schedule soon'}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <MapPin size={12} aria-hidden className="text-[#0f5e4f]" />
                        {ride.seller?.displayName || 'Verified operator'}
                      </span>
                    </div>
                    {stops.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {stops.slice(0, 3).map((stop, i) => (
                          <span key={`${stop.place}-${i}`} className="rounded-md bg-[#f7f4ee] px-1.5 py-0.5 text-[10px] font-semibold text-[#5d6a65] ring-1 ring-[#ece6da]">
                            via {stop.place}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="mt-3 flex items-center justify-between border-t border-[#f0ebe1] pt-2.5 text-[11px] font-semibold text-[#0f5e4f]">
                      View ride · stops &amp; fares
                      <ArrowRight size={12} aria-hidden className="transition group-hover:translate-x-0.5" />
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      )}

      {mode === 'delivery' ? (
        <DeliverySearchPanel state={state} updateState={updateState} />
      ) : (
        <>
      <h2 className="sr-only">Search results</h2>
      <div className="mb-4 mt-8 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div role="status" aria-live="polite" aria-atomic="true" className="mk-display text-xl font-bold tracking-tight text-[#12201c] md:text-2xl">
            {loading ? (
              <span className="flex items-center gap-2"><span className="mk-shimmer h-7 w-40 rounded-lg" aria-hidden /><span className="sr-only">Searching listings…</span></span>
            ) : (
              <>
                <span aria-hidden className="tabular-nums"><CountUp value={total} prefix="" /></span>
                <span className="sr-only">{total}</span>
                <span aria-hidden> </span> listing{total === 1 ? '' : 's'}
              </>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[#8b948f]">{resultsSummary}</p>
          <FxIndicativeNote className="mt-2 max-w-md" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeCount > 0 && (
            <button
              type="button"
              aria-label="Reset all filters"
              onClick={clearAll}
              className="mk-tap rounded-full border border-[#ddd6c8] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#3d4944] transition hover:border-[#0f5e4f]/45 hover:text-[#0f5e4f]"
            >
              Reset search
            </button>
          )}
          <button
            type="button"
            onClick={openSaveSearchDialog}
            className="mk-tap inline-flex items-center gap-1.5 rounded-full border border-[#ddd6c8] bg-white px-3 py-1.5 text-[11px] font-semibold text-[#3d4944] transition hover:border-[#0f5e4f]/45 hover:text-[#0f5e4f]"
          >
            <Bookmark size={12} aria-hidden /> Save search
          </button>
          <div role="group" aria-label="Results view" className="inline-flex rounded-xl border border-[#e2dcd0] bg-[#f4f0e8] p-1">
            <button
              type="button"
              aria-pressed={view === 'list'}
              onClick={() => setView('list')}
              className={`mk-tap inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                view === 'list' ? 'bg-white text-[#12201c] shadow-sm ring-1 ring-black/[0.04]' : 'text-[#6b746f] hover:text-[#12201c]'
              }`}
            >
              <List size={13} aria-hidden />
              List
            </button>
            <button
              type="button"
              aria-pressed={view === 'area'}
              onClick={() => setView('area')}
              className={`mk-tap inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                view === 'area' ? 'bg-white text-[#12201c] shadow-sm ring-1 ring-black/[0.04]' : 'text-[#6b746f] hover:text-[#12201c]'
              }`}
            >
              <MapIcon size={13} aria-hidden />
              Area map
            </button>
          </div>
          <div role="group" aria-label="Sort listings" className="flex flex-wrap items-center gap-1.5">
            {[
              ['', 'Recommended'],
              ...(filters.lat !== undefined && filters.lng !== undefined ? [['nearby', 'Nearest']] : []),
              ['price_asc', 'Price ↑'],
              ['price_desc', 'Price ↓'],
              ['newest', 'Newest'],
            ].map(([value, label]) => (
              <Chip key={value || 'rec'} active={(filters.sort ?? '') === value} onClick={() => setFilter('sort', value || undefined)}>
                {label}
              </Chip>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <ListingGridSkeleton />
      ) : rows.length === 0 ? (
        <div role="status" className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-12 text-center">
          <span aria-hidden className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f4f0e7] text-[#0f5e4f]">
            {filters.assetClass ? <AssetIcon assetClass={filters.assetClass} size={26} /> : <Compass size={26} />}
          </span>
          <h2 className="mk-display mt-4 text-lg font-bold tracking-tight text-[#12201c]">
            {filters.assetClass ? `No ${ASSET_LABEL[filters.assetClass] || filters.assetClass} listings match those filters` : 'No listings match those filters'}
          </h2>
          <div className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-[#77807b]">
            {emptyStateHint(filters.assetClass)}
          </div>
          {filters.assetClass && (
            <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
              {(ASSET_SPEC_CLASSES[filters.assetClass]?.fields ?? []).slice(0, 3).map((field) => (
                <span key={field.key} className="rounded-full border border-[#e5dfd3] bg-[#f7f4ee] px-2.5 py-1 text-[10px] font-semibold text-[#5d6a65]">
                  {field.label}
                </span>
              ))}
            </div>
          )}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {filters.assetClass && (
              <button
                type="button"
                className="mk-tap rounded-full border border-[#cfd9d4] bg-white px-4 py-2 text-xs font-semibold text-[#0f5e4f] hover:border-[#0f5e4f]/50"
                onClick={() => setFilter('assetClass', undefined)}
              >
                Browse all vehicle types
              </button>
            )}
            <button type="button" className="mk-tap rounded-full bg-[#12201c] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0f5e4f]" onClick={clearAll}>
              Clear all filters
            </button>
          </div>
        </div>
      ) : view === 'area' ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1.4fr_1fr]">
          <div>
            {tripMode && (state.from || state.to) && (
              <div className="mb-2.5 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[#4b5752]">
                <span className="rounded-full border border-[#cfe0d9] bg-[#eef5f2] px-2.5 py-1 text-[#0f5e4f]">
                  {mode === 'oneway' ? 'One-way route' : 'Round trip'}: {state.from || 'Pickup'} → {state.to || state.from || 'Destination'}
                </span>
                <span className="text-[#8b948f]">Approximate city centres; hover a listing to highlight its city pin.</span>
              </div>
            )}
            <MarketplaceMap
              groups={areaGroups}
              route={tripMode ? { from: state.from, to: state.to } : undefined}
              highlightCity={hoveredCity}
              onPickCity={(city) => {
                setFilter('city', city === 'Other' ? undefined : city);
                setView('list');
              }}
            />
          </div>
          <div className="space-y-2.5 overflow-auto lg:max-h-[460px] lg:pr-1">
            <div className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Listings in view</div>
            {rows.slice(0, 6).map((row, i) => (
              <div
                key={row._id}
                data-map-list-item={row._id}
                onMouseEnter={() => setHoveredCity(row.location?.city ?? null)}
                onMouseLeave={() => setHoveredCity(null)}
              >
                <ListingCard row={row} index={i} selected={compareIds.includes(row._id)} datesChosen={datesChosen} onToggleCompare={() => toggleCompare(row)} />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((row, i) => (
            <ListingCard key={row._id} row={row} index={i} selected={compareIds.includes(row._id)} datesChosen={datesChosen} onToggleCompare={() => toggleCompare(row)} />
          ))}
        </div>
      )}
        </>
      )}

      {/* Mobile filters bottom sheet */}
      {mode !== 'delivery' && (
      <button
        type="button"
        id="mk-open-filters"
        onClick={() => setSheetOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={sheetOpen}
        aria-controls="mk-filters-sheet"
        style={{ bottom: compareIds.length > 0 ? 'calc(9.5rem + env(safe-area-inset-bottom))' : 'max(1rem, env(safe-area-inset-bottom))' }}
        className="mk-tap fixed left-4 z-30 inline-flex items-center gap-1.5 rounded-full bg-[#12201c] px-4 py-2.5 text-xs font-semibold text-white shadow-[0_18px_40px_-18px_rgba(18,32,28,0.7)] transition-[bottom] md:hidden"
      >
        <SlidersHorizontal size={14} aria-hidden />
        Filters{activeCount ? ` (${activeCount})` : ''}
      </button>
      )}
      {mode !== 'delivery' && sheetOpen && (
        <BottomSheet
          onClose={() => setSheetOpen(false)}
          sheetId="mk-filters-sheet"
          title="Filters"
          titleId="mk-filters-title"
          closeLabel="Close filters"
          visibilityClass="md:hidden"
          maxHeightClass="max-h-[88dvh]"
          bodyClassName="p-4"
        >
            {categoryRows}
            {durationRow}
            <SpecFilterPanel state={state} updateState={updateState} />
            <TrustReadinessPanel state={state} updateState={updateState} facets={facets} />
            <div className="mt-3 grid grid-cols-1 gap-3">
              <TimestampRangePicker state={state} updateState={updateState} bufferMinutes={facets?.bookingBufferMinutes} />
              <div className="rounded-xl border border-slate-300 bg-white px-3 py-2">
                <PriceFilterPanel state={state} updateState={updateState} filters={filters} facets={facets} setMany={setMany} />
              </div>
            </div>
            {activeChips.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <span className="w-full text-[10px] font-bold uppercase tracking-[0.14em] text-[#9aa39f]">Active filters</span>
                {activeChips.map((chip) => (
                  <Chip key={chip.key} active onRemove={chip.clear}>{chip.label}</Chip>
                ))}
              </div>
            )}
            <div className="sticky bottom-0 -mx-4 mt-4 flex items-center gap-2 border-t border-[#eee8dc] bg-white px-4 pb-1 pt-3">
              {activeCount > 0 && (
                <button
                  type="button"
                  onClick={clearAll}
                  className="mk-tap rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-600"
                >
                  Clear all
                </button>
              )}
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="mk-tap min-h-11 flex-1 rounded-xl bg-[#0f5e4f] px-4 py-2.5 text-sm font-bold text-white"
              >
                Show {loading ? 'results' : `${total} result${total === 1 ? '' : 's'}`}
              </button>
            </div>
        </BottomSheet>
      )}

      {/* Compare tray */}
      {compareIds.length > 0 && (
        <div
          role="region"
          aria-label="Compare selection"
          className="mk-enter fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[60] mx-auto w-[min(94vw,720px)] rounded-2xl border border-[#e2dcd0] bg-[#fffdf9]/95 p-3 shadow-[0_24px_60px_-24px_rgba(18,32,28,0.45)] backdrop-blur"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Compare {compareIds.length}/3</span>
              {compareIds.map((id) => (
                <Chip key={id} active onRemove={() => removeCompare(id)}>{compareCache[id]?.title || 'Listing'}</Chip>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button type="button" className="mk-tap rounded-lg px-2.5 py-1.5 text-xs text-slate-500" onClick={clearCompare}>Clear</button>
              <button
                type="button"
                disabled={compareIds.length < 2}
                onClick={() => setCompareOpen(true)}
                className="mk-tap rounded-lg bg-[#0f5e4f] px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-[#0b4b40] disabled:opacity-40"
              >
                Compare {compareIds.length}
              </button>
            </div>
          </div>
        </div>
      )}

      {searchOverlay && (
        <SearchLoadingOverlay
          mode={mode}
          query={query}
          city={filters.city}
          state={filters.state}
          pincode={filters.pincode}
          from={state.from}
          to={state.to}
        />
      )}

      {toast && (
        <div role="status" aria-live="polite" aria-atomic="true" className="mk-enter fixed bottom-24 left-1/2 z-[120] -translate-x-1/2 rounded-xl bg-[#12201c] px-4 py-2 text-xs font-semibold text-white shadow-2xl">
          {toast}
        </div>
      )}

      {saveSearchOpen && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center bg-[#0b1f1a]/50 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSaveSearchOpen(false);
          }}
        >
          <div
            ref={saveSearchRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="save-search-title"
            data-testid="save-search-dialog"
            className="mk-root w-full max-w-md rounded-[26px] border border-[#e5dfd3] bg-[#fffdf9] p-5 shadow-2xl outline-none sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[#0f5e4f]">
                  <Bookmark size={12} aria-hidden /> Saved-search alerts
                </div>
                <h2 id="save-search-title" className="mk-display mt-1 text-xl font-bold tracking-tight text-[#12201c]">
                  Save this search
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSaveSearchOpen(false)}
                aria-label="Close save search"
                className="mk-tap flex h-8 w-8 items-center justify-center rounded-full border border-[#e2dcd0] bg-white text-[#6c746f] hover:text-[#12201c]"
              >
                <X size={15} aria-hidden />
              </button>
            </div>

            {!portalPhone ? (
              <>
                <p className="mt-3 text-xs leading-relaxed text-[#5d6a65]">
                  Sign in to your customer account to save this search and get alerted in your notification bell when
                  new listings match your filters.
                </p>
                <div className="mt-5 flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSaveSearchOpen(false)}
                    className="mk-tap rounded-full border border-[#e2dcd0] bg-white px-4 py-2 text-xs font-semibold text-[#5d6a65]"
                  >
                    Cancel
                  </button>
                  <Link
                    to="/customer/login"
                    className="mk-tap inline-flex items-center gap-1.5 rounded-full bg-[#0f5e4f] px-4 py-2 text-xs font-bold text-white hover:bg-[#0c4f43]"
                  >
                    Sign in to save
                  </Link>
                </div>
              </>
            ) : (
              <form onSubmit={submitSaveSearch} className="mt-3">
                <p className="text-xs leading-relaxed text-[#5d6a65]">
                  We&apos;ll notify you in the bell when a new live listing matches these filters. Manage or turn off
                  alerts any time in your portal.
                </p>
                {saveSearchError && (
                  <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    {saveSearchError}
                  </div>
                )}
                <label
                  htmlFor="save-search-name"
                  className="mt-4 block text-[11px] font-bold uppercase tracking-[0.1em] text-[#5d6a65]"
                >
                  Search name
                </label>
                <input
                  id="save-search-name"
                  aria-label="Search name"
                  value={saveSearchName}
                  maxLength={80}
                  onChange={(e) => setSaveSearchName(e.target.value)}
                  placeholder="e.g. Bikes in Hyderabad"
                  className="mt-1.5 w-full rounded-xl border border-[#ddd6c8] bg-white px-3.5 py-2.5 text-sm font-medium text-[#12201c] outline-none transition placeholder:text-[#a4aca7] focus:border-[#0f5e4f] focus:ring-2 focus:ring-[#0f5e4f]/15"
                />
                <div className="mt-5 flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSaveSearchOpen(false)}
                    className="mk-tap rounded-full border border-[#e2dcd0] bg-white px-4 py-2 text-xs font-semibold text-[#5d6a65]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saveSearchBusy}
                    className="mk-tap inline-flex items-center gap-1.5 rounded-full bg-[#0f5e4f] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#0c4f43] disabled:opacity-50"
                  >
                    <BellRing size={13} aria-hidden />
                    {saveSearchBusy ? 'Saving...' : 'Save search'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {compareOpen && compareItems.length >= 2 && (
        <CompareModal items={compareItems} onClose={() => setCompareOpen(false)} onRemove={removeCompare} />
      )}
    </div>
  );
}
