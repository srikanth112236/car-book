import { CarFront, MapPin, Route, Search, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import type { MarketplaceSearchMode } from '../../lib/search-state';

const MODE_LABEL: Record<string, string> = {
  vehicle: 'Find a vehicle',
  place: 'Places & pincodes',
  oneway: 'One-way trip',
  roundtrip: 'Round trip',
};

/**
 * Full-screen search transition overlay (shown for ~1.5s after clicking
 * Search). It confirms the exact criteria being searched and previews the
 * skeleton state while listings/facets/rides refresh.
 */
export function SearchLoadingOverlay({
  mode,
  query,
  city,
  state,
  pincode,
  from,
  to,
}: {
  mode: MarketplaceSearchMode;
  query?: string;
  city?: string;
  state?: string;
  pincode?: string;
  from?: string;
  to?: string;
}) {
  const chips = [
    MODE_LABEL[mode] || 'Marketplace search',
    query?.trim() || '',
    city ? `City: ${city}` : '',
    state ? `State: ${state}` : '',
    pincode ? `PIN ${pincode}` : '',
    from ? `From ${from}` : '',
    to ? `To ${to}` : '',
  ].filter(Boolean);

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Searching marketplace"
      data-testid="search-loading-overlay"
      className="mk-root mk-search-overlay fixed inset-0 z-[200] flex items-center justify-center overflow-hidden bg-[#061915]/95 px-4 text-white backdrop-blur-xl"
    >
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute -left-24 top-1/4 h-80 w-80 rounded-full bg-[#0f5e4f]/45 blur-3xl" />
        <div className="absolute -right-20 bottom-10 h-96 w-96 rounded-full bg-[#b98436]/25 blur-3xl" />
        <div className="absolute inset-0 bg-[radial-gradient(rgba(255,255,255,0.07)_1px,transparent_1px)] [background-size:26px_26px] opacity-60" />
      </div>

      <div className="mk-search-enter relative w-full max-w-2xl text-center">
        <div className="mx-auto mb-5 flex h-28 w-28 items-center justify-center">
          <div aria-hidden className="relative h-24 w-24">
            <span className="mk-search-ring absolute inset-0 rounded-full" />
            <span className="mk-search-ring-inner absolute inset-2 rounded-full" />
            <span className="absolute inset-[22px] flex items-center justify-center rounded-full bg-white text-[#0f5e4f] shadow-[0_18px_40px_-16px_rgba(0,0,0,0.6)]">
              <CarFront size={28} strokeWidth={2} />
            </span>
            <span className="mk-search-pin absolute -right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-[#d99a2b] text-white shadow-lg">
              <MapPin size={14} />
            </span>
            <span className="mk-search-pin-alt absolute -left-1 bottom-2 flex h-6 w-6 items-center justify-center rounded-full bg-[#2b8a73] text-white shadow-lg">
              <Route size={13} />
            </span>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.07] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#bfe3d7]">
          <Sparkles size={12} aria-hidden /> Live marketplace search
        </span>
        <h2 className="mk-display mt-3 text-3xl font-bold tracking-[-0.03em] sm:text-4xl">
          Finding your perfect ride
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#b7d2c9]">
          Checking verified partners, live availability, instant-book options and transparent pricing across India.
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
          {chips.map((chip) => (
            <span
              key={chip}
              className="rounded-full border border-white/15 bg-white/[0.08] px-3 py-1 text-[11px] font-semibold text-white/90"
            >
              {chip}
            </span>
          ))}
        </div>

        <div className="mx-auto mt-6 h-1.5 w-full max-w-md overflow-hidden rounded-full bg-white/10">
          <div className="mk-search-progress-bar h-full w-full rounded-full bg-gradient-to-r from-[#65c7ad] via-[#e8c477] to-[#65c7ad]" />
        </div>
        <div className="mt-2 flex items-center justify-center gap-3 text-[10px] font-medium uppercase tracking-[0.12em] text-[#9fc2b8]">
          <span className="mk-search-dot inline-block h-1.5 w-1.5 rounded-full bg-[#65c7ad]" />
          Matching listings
          <span className="mk-search-dot inline-block h-1.5 w-1.5 rounded-full bg-[#e8c477] [animation-delay:180ms]" />
          Pricing &amp; availability
          <span className="mk-search-dot inline-block h-1.5 w-1.5 rounded-full bg-[#65c7ad] [animation-delay:360ms]" />
          Ranking results
        </div>

        <div className="mt-7 grid grid-cols-3 gap-2.5 text-left">
          {[
            { icon: Search, title: 'Live inventory', sub: 'Verified sellers only' },
            { icon: Zap, title: 'Instant book', sub: 'Priority availability' },
            { icon: ShieldCheck, title: 'Clear pricing', sub: 'GST & FX disclosed' },
          ].map(({ icon: Icon, title, sub }, index) => (
            <div
              key={title}
              className="mk-search-preview rounded-2xl border border-white/10 bg-white/[0.06] p-3 backdrop-blur"
              style={{ animationDelay: `${index * 140}ms` }}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-white">
                <Icon size={13} aria-hidden className="text-[#82cdb8]" />
                {title}
              </div>
              <div className="mt-1 text-[10px] text-[#a9c8bf]">{sub}</div>
              <div className="mt-2.5 space-y-1.5" aria-hidden>
                <div className="mk-shimmer h-2 w-4/5 rounded bg-white/10" />
                <div className="mk-shimmer h-2 w-3/5 rounded bg-white/10" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
