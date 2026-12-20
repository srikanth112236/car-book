import { publicApi } from './publicApi';

export type MarketplaceStorefront = {
  slug: string;
  companyId: string;
  name: string;
  legalName?: string;
  logoUrl?: string | null;
  website?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string;
  locale?: string;
  currency?: string;
  displayCurrency?: string;
  timezone?: string;
  marketplace: {
    enabled: boolean;
    liveListings: number;
    publishedRides: number;
    sellers: number;
  };
  seo: {
    title: string;
    description: string;
    canonicalPath: string;
  };
};

const cache = new Map<string, Promise<MarketplaceStorefront | null>>();

/** Extracts the tenant slug from `/t/:slug/...` public storefront routes. */
export function tenantSlugFromPathname(pathname: string): string | null {
  const match = /^\/t\/([^/]+)(?:\/|$)/.exec(String(pathname || ''));
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function fetchStorefront(slug: string): Promise<MarketplaceStorefront | null> {
  const key = String(slug || '').trim().toLowerCase();
  if (!key) return Promise.resolve(null);
  const existing = cache.get(key);
  if (existing) return existing;
  const promise = publicApi
    .marketplaceStorefront(key)
    .then((data) => (data && data.slug ? (data as MarketplaceStorefront) : null))
    .catch(() => null);
  cache.set(key, promise);
  return promise;
}

export function clearStorefrontCache(): void {
  cache.clear();
}
