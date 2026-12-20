import { publicApi } from './publicApi';

/**
 * Tiny in-memory prefetch cache: hovering a listing card starts the detail
 * request so opening it feels instant. Purely an optimisation.
 */
const cache = new Map<string, any>();
const inflight = new Map<string, Promise<any>>();

let detailChunk: Promise<unknown> | null = null;

/**
 * Warm the lazy detail route chunk so the first card click does not suspend on
 * a network download while the shared-element transition is running.
 */
export function preloadListingDetail(): void {
  if (detailChunk) return;
  detailChunk = import('../pages/MarketplaceListingPage').catch(() => {
    detailChunk = null;
  });
}

export function prefetchListing(id: string): void {
  preloadListingDetail();
  if (!id || cache.has(id) || inflight.has(id)) return;
  const request = publicApi
    .getMarketplaceListing(id)
    .then((data) => {
      cache.set(id, data);
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inflight.delete(id);
    });
  inflight.set(id, request);
}

export function getPrefetchedListing(id: string): any | undefined {
  return cache.get(id);
}

/**
 * Seed the cache with a listing summary at click time so the detail page can
 * paint its hero image/title immediately for the shared-element transition,
 * while the full detail request finishes in the background.
 */
export function primeListing(id: string, summary: any): void {
  if (!id || !summary) return;
  const existing = cache.get(id);
  const existingIsFull = Boolean(existing && (existing.policies || Array.isArray(existing.similar)));
  if (existingIsFull) return;
  cache.set(id, { ...(existing || {}), ...summary });
  prefetchListing(id);
}

/** True when the cached listing came from the full detail endpoint. */
export function isFullListingCached(id: string): boolean {
  const cached = cache.get(id);
  return Boolean(cached && (cached.policies || Array.isArray(cached.similar)));
}

export function clearPrefetchedListings(): void {
  cache.clear();
}
