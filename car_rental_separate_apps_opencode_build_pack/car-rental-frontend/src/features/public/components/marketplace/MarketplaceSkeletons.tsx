import { MapPin, Route as RouteIcon } from 'lucide-react';

/** Skeleton building blocks shared across every marketplace surface. */

function Line({ className = '' }: { className?: string }) {
  return <div className={`mk-shimmer rounded ${className}`} />;
}

export function ListingCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-[22px] border border-[#e8e2d7] bg-[#fffdf9]">
      <div className="relative">
        <div className="mk-shimmer h-48 w-full" />
        <div className="absolute left-3 top-3 flex gap-1.5">
          <div className="mk-shimmer h-5 w-20 rounded-full bg-white/60" />
          <div className="mk-shimmer h-5 w-16 rounded-full bg-white/60" />
        </div>
      </div>
      <div className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-2">
            <Line className="h-4 w-4/5" />
            <Line className="h-3 w-1/2" />
          </div>
          <div className="space-y-1.5 text-right">
            <Line className="ml-auto h-4 w-20" />
            <Line className="ml-auto h-2.5 w-12" />
          </div>
        </div>
        <div className="flex gap-1.5">
          <div className="mk-shimmer h-6 w-16 rounded-lg" />
          <div className="mk-shimmer h-6 w-20 rounded-lg" />
          <div className="mk-shimmer h-6 w-14 rounded-lg" />
        </div>
        <div className="flex items-center justify-between border-t border-[#f0ebe1] pt-3">
          <div className="mk-shimmer h-7 w-24 rounded-full" />
          <div className="mk-shimmer h-7 w-20 rounded-full" />
        </div>
      </div>
    </div>
  );
}

export function ListingGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div
      role="status"
      aria-label="Loading listings"
      data-testid="listing-skeleton-grid"
      className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3"
    >
      <span className="sr-only">Loading marketplace listings…</span>
      {Array.from({ length: count }).map((_, i) => (
        <ListingCardSkeleton key={i} />
      ))}
    </div>
  );
}

export function RideCardsSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading one-way rides"
      data-testid="ride-skeleton-grid"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
    >
      <span className="sr-only">Loading scheduled one-way rides…</span>
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="rounded-[20px] border border-[#e5dfd3] bg-[#fffdf9] p-4">
          <div className="flex items-center justify-between">
            <div className="mk-shimmer h-5 w-24 rounded-full" />
            <div className="mk-shimmer h-4 w-16 rounded" />
          </div>
          <div className="mt-3 space-y-2">
            <Line className="h-4 w-3/4" />
            <Line className="h-3 w-2/3" />
          </div>
          <div className="mt-3 flex gap-2">
            <div className="mk-shimmer h-5 w-20 rounded-md" />
            <div className="mk-shimmer h-5 w-16 rounded-md" />
            <div className="mk-shimmer h-5 w-14 rounded-md" />
          </div>
          <div className="mt-4 border-t border-[#f0ebe1] pt-3">
            <Line className="h-3 w-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function ListingDetailSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading listing details"
      data-testid="listing-detail-skeleton"
      className="mk-root mx-auto max-w-7xl px-4 pb-16 pt-24 sm:pt-28 md:px-8"
    >
      <span className="sr-only">Loading listing details…</span>
      <div className="grid grid-cols-1 gap-7 lg:grid-cols-[minmax(0,1.55fr)_minmax(340px,1fr)]">
        <div>
          <div className="grid grid-cols-4 gap-2">
            <div className="mk-shimmer col-span-4 h-[360px] w-full rounded-[26px]" />
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="mk-shimmer h-20 rounded-2xl" />
            ))}
          </div>
          <div className="mt-6 flex items-start justify-between gap-4">
            <div className="flex-1 space-y-2.5">
              <Line className="h-8 w-2/3" />
              <Line className="h-4 w-1/3" />
              <Line className="h-3 w-1/2" />
            </div>
            <div className="mk-shimmer h-12 w-28 rounded-2xl" />
          </div>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="mk-shimmer h-[72px] rounded-2xl" />
            ))}
          </div>
          <div className="mt-6 space-y-2.5 rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5">
            <Line className="h-4 w-1/3" />
            <Line className="h-3 w-full" />
            <Line className="h-3 w-11/12" />
            <Line className="h-3 w-4/5" />
          </div>
        </div>
        <div className="space-y-3">
          <div className="mk-shimmer h-24 w-full rounded-[22px]" />
          <div className="mk-shimmer h-16 w-full rounded-[22px]" />
          <div className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5">
            <Line className="h-5 w-1/2" />
            <div className="mt-4 space-y-2.5">
              <Line className="h-3 w-full" />
              <Line className="h-3 w-5/6" />
              <Line className="h-3 w-2/3" />
            </div>
            <div className="mk-shimmer mt-5 h-12 w-full rounded-xl" />
            <div className="mk-shimmer mt-2 h-10 w-full rounded-xl" />
          </div>
          <div className="mk-shimmer h-40 w-full rounded-[24px]" />
        </div>
      </div>
    </div>
  );
}

export function RideDetailSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading ride details"
      data-testid="ride-detail-skeleton"
      className="mk-root mx-auto max-w-6xl px-4 pb-16 pt-24 sm:pt-28 md:px-8"
    >
      <span className="sr-only">Loading one-way ride details…</span>
      <div className="grid grid-cols-1 gap-7 lg:grid-cols-[minmax(0,1.5fr)_minmax(330px,1fr)]">
        <div>
          <div className="rounded-[26px] border border-[#e5dfd3] bg-[#fffdf9] p-5">
            <div className="flex items-center gap-3">
              <div className="mk-shimmer flex h-12 w-12 items-center justify-center rounded-2xl">
                <RouteIcon size={20} className="text-[#c7cfc9]" />
              </div>
              <div className="flex-1 space-y-2">
                <Line className="h-6 w-2/3" />
                <Line className="h-3 w-1/2" />
              </div>
              <div className="mk-shimmer h-10 w-20 rounded-2xl" />
            </div>
            <div className="mt-6 flex items-center gap-3">
              <div className="mk-shimmer h-10 w-10 rounded-full" />
              <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-[#efeae0]">
                <div className="mk-shimmer absolute inset-y-0 left-0 w-3/4" />
              </div>
              <div className="mk-shimmer h-10 w-10 rounded-full" />
            </div>
          </div>
          <div className="mk-shimmer mt-6 h-8 w-2/3 rounded-xl" />
          <div className="mk-shimmer mt-3 h-4 w-1/3 rounded" />
          <div className="mt-6 space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="mk-shimmer h-16 w-full rounded-2xl" />
            ))}
          </div>
        </div>
        <div className="space-y-3">
          <div className="mk-shimmer h-28 w-full rounded-[24px]" />
          <div className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5">
            <Line className="h-5 w-1/2" />
            <div className="mt-4 space-y-2.5">
              <Line className="h-3 w-full" />
              <Line className="h-3 w-3/4" />
            </div>
            <div className="mk-shimmer mt-5 h-12 w-full rounded-xl" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function BookingDetailSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading booking details"
      data-testid="booking-detail-skeleton"
      className="mx-auto mt-6 max-w-5xl px-4 sm:px-6"
    >
      <span className="sr-only">Loading booking details…</span>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <Line className="h-8 w-56" />
          <Line className="h-3 w-72" />
        </div>
        <div className="mk-shimmer h-8 w-28 rounded-full" />
      </div>
      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(300px,1fr)]">
        <div className="space-y-4">
          <div className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5">
            <Line className="h-5 w-1/3" />
            <div className="mt-4 space-y-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="flex items-start gap-3">
                  <div className="mk-shimmer h-6 w-6 rounded-full" />
                  <div className="flex-1 space-y-1.5">
                    <Line className="h-3.5 w-2/3" />
                    <Line className="h-2.5 w-1/3" />
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="mk-shimmer h-32 w-full rounded-[24px]" />
          <div className="mk-shimmer h-40 w-full rounded-[24px]" />
        </div>
        <div className="space-y-4">
          <div className="rounded-[24px] border border-[#e5dfd3] bg-[#fffdf9] p-5">
            <Line className="h-5 w-1/2" />
            <div className="mt-4 space-y-2.5">
              <Line className="h-3 w-full" />
              <Line className="h-3 w-5/6" />
              <Line className="h-3 w-2/3" />
            </div>
            <div className="mk-shimmer mt-4 h-7 w-full rounded-lg" />
          </div>
          <div className="mk-shimmer h-36 w-full rounded-[24px]" />
        </div>
      </div>
    </div>
  );
}

export function ChatSkeleton() {
  return (
    <div role="status" aria-label="Loading messages" className="mt-4 space-y-3">
      <span className="sr-only">Loading messages…</span>
      <div className="flex items-end gap-2">
        <div className="mk-shimmer h-7 w-7 rounded-full" />
        <div className="mk-shimmer h-12 w-2/3 rounded-2xl rounded-bl-md" />
      </div>
      <div className="mk-shimmer ml-auto h-12 w-1/2 rounded-2xl rounded-br-md" />
      <div className="flex items-end gap-2">
        <div className="mk-shimmer h-7 w-7 rounded-full" />
        <div className="mk-shimmer h-16 w-3/5 rounded-2xl rounded-bl-md" />
      </div>
      <div className="mk-shimmer ml-auto h-10 w-2/5 rounded-2xl rounded-br-md" />
    </div>
  );
}

export function PanelListSkeleton({ rows = 4, label = 'Loading content' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-label={label} className="space-y-3 p-4" data-testid="panel-skeleton">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="rounded-2xl border border-[#e8e2d7] bg-white p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-1 items-center gap-3">
              <div className="mk-shimmer h-10 w-10 shrink-0 rounded-xl" />
              <div className="flex-1 space-y-2">
                <Line className="h-3.5 w-2/5" />
                <Line className="h-3 w-3/5" />
              </div>
            </div>
            <div className="mk-shimmer h-7 w-20 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function MapLoadingSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading map tiles"
      data-testid="map-skeleton"
      className="pointer-events-none absolute inset-0 z-[450] flex items-center justify-center overflow-hidden rounded-[24px] bg-[#edf4f1]/80 backdrop-blur-[1px]"
    >
      <span className="sr-only">Loading map tiles…</span>
      <div className="absolute inset-0 opacity-70">
        <div className="mk-shimmer absolute inset-0" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_35%,rgba(15,94,79,0.16),transparent_35%),radial-gradient(circle_at_72%_60%,rgba(15,94,79,0.12),transparent_38%)]" />
      </div>
      <div className="relative flex flex-col items-center gap-2 rounded-2xl border border-white/70 bg-white/90 px-4 py-3 text-xs font-semibold text-[#0f5e4f] shadow-lg">
        <MapPin size={20} className="animate-bounce" aria-hidden />
        Loading live map…
      </div>
    </div>
  );
}
