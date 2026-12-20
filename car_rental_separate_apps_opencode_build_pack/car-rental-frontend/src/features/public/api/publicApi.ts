import { apiUrl } from '@/lib/api-client';
import type { BlogPost, CaasPlan, ContentItem, ContentList, PricingPlan } from '@/features/content/types';

export const PUBLIC_COMPANY_ID =
  (import.meta.env.VITE_LEAD_COMPANY_ID as string | undefined) || 'comp_demo_seed01';

const PUBLIC_API_KEY = import.meta.env.VITE_PUBLIC_API_KEY as string | undefined;

function withCompany(path: string) {
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}companyId=${encodeURIComponent(PUBLIC_COMPANY_ID)}`;
}

async function publicRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(PUBLIC_API_KEY ? { 'x-api-key': PUBLIC_API_KEY } : {}),
      ...(init?.headers ?? {}),
    },
  });

  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    /* empty body */
  }

  if (!response.ok) {
    const message = Array.isArray(payload?.message)
      ? payload.message.join(', ')
      : payload?.message || 'Something went wrong. Please try again.';
    throw new Error(message);
  }
  return payload as T;
}

export const publicApi = {
  listMarketplace: (
    params: {
      companyId?: string;
      city?: string;
      origin?: string;
      destination?: string;
      passengers?: number;
      assetClass?: string;
      from?: string;
      to?: string;
      minPrice?: number;
      maxPrice?: number;
      sellerType?: string;
      duration?: string;
      page?: number;
      limit?: number;
      oneWay?: string;
      instantBook?: string;
      pincode?: string;
      lat?: number;
      lng?: number;
      radiusKm?: number;
      priceUnit?: string;
      allIn?: string;
      rcVerified?: string;
      zeroDeposit?: string;
      freeCancellation?: string;
      liveGps?: string;
    } = {},
  ) => {
    const query = new URLSearchParams();
    query.set('companyId', params.companyId || PUBLIC_COMPANY_ID);
    for (const [key, value] of Object.entries(params)) {
      if (key !== 'companyId' && value !== undefined && value !== '') query.set(key, String(value));
    }
    return publicRequest<any>(`/public/marketplace/listings?${query}`);
  },
  /** Chunk 1.3: nearest PIN lookup for "Near me" (straight-line centroid; labelled approximate). */
  marketplaceNearbyPincodes: (params: { lat: number; lng: number; radiusKm?: number; limit?: number; strategy?: 'geo' | 'h3' }) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && String(value) !== '') query.set(key, String(value));
    }
    return publicRequest<any>(`/public/marketplace/geo/pincodes/near?${query.toString()}`);
  },
  getMarketplaceListing: (id: string) =>
    publicRequest<any>(`/public/marketplace/listings/${encodeURIComponent(id)}`),
  marketplaceStorefront: (slug: string) =>
    publicRequest<any>(`/public/marketplace/storefront/${encodeURIComponent(slug)}`),
  marketplaceRides: (params: { companyId?: string; origin?: string; destination?: string; date?: string; passengers?: number } = {}) => {
    const query = new URLSearchParams();
    query.set('companyId', params.companyId || PUBLIC_COMPANY_ID);
    for (const [key, value] of Object.entries(params)) {
      if (key !== 'companyId' && value !== undefined && value !== '') query.set(key, String(value));
    }
    return publicRequest<{ rows: any[]; total: number }>(`/public/marketplace/rides?${query.toString()}`);
  },
  getMarketplaceRide: (id: string) =>
    publicRequest<any>(`/public/marketplace/rides/${encodeURIComponent(id)}`),
  bookMarketplaceRide: (
    id: string,
    body: {
      seats: number;
      customer: { name: string; phone: string; email?: string };
      extras?: string[];
      notes?: string;
      consent: boolean;
    },
  ) => publicRequest<any>(`/public/marketplace/rides/${encodeURIComponent(id)}/book`, { method: 'POST', body: JSON.stringify(body) }),
  lookupMarketplaceBooking: (body: { bookingNumber: string; phone: string }) =>
    publicRequest<any>(`/public/marketplace/bookings/lookup`, { method: 'POST', body: JSON.stringify(body) }),
  getMarketplaceMessages: (bookingNumber: string, phone: string) =>
    publicRequest<any>(`/public/marketplace/bookings/messages/list`, {
      method: 'POST',
      body: JSON.stringify({ bookingNumber, phone }),
    }),
  sendMarketplaceMessage: (body: { bookingNumber: string; phone: string; message: string }) =>
    publicRequest<any>(`/public/marketplace/bookings/messages/send`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  cancelMarketplaceBookingPublic: (body: { bookingNumber: string; phone: string; reason?: string }) =>
    publicRequest<any>(`/public/marketplace/bookings/cancel`, { method: 'POST', body: JSON.stringify(body) }),
  listMarketplaceCategories: () => publicRequest<any[]>(`/public/marketplace/categories`),
  marketplaceSegments: (companyId?: string) =>
    publicRequest<any[]>(`/public/marketplace/segments?companyId=${encodeURIComponent(companyId || PUBLIC_COMPANY_ID)}`),
  marketplaceFacets: (companyId?: string, filters: Record<string, any> = {}) => {
    const query = new URLSearchParams();
    query.set('companyId', companyId || PUBLIC_COMPANY_ID);
    for (const [key, value] of Object.entries(filters)) {
      if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
    }
    return publicRequest<any>(`/public/marketplace/facets?${query.toString()}`);
  },
  marketplaceSuggest: (q: string, companyId?: string) =>
    publicRequest<any>(
      `/public/marketplace/suggest?q=${encodeURIComponent(q)}&companyId=${encodeURIComponent(companyId || PUBLIC_COMPANY_ID)}`,
    ),
  marketplacePincodes: (
    params: { q?: string; state?: string; district?: string; areaType?: 'urban' | 'semi-urban' | 'rural'; limit?: number; page?: number } = {},
  ) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
    }
    const suffix = query.toString();
    return publicRequest<any>(`/public/marketplace/pincodes${suffix ? `?${suffix}` : ''}`);
  },
  marketplaceLocations: (
    params: { companyId?: string; country?: string; state?: string; q?: string; limit?: number } = {},
  ) => {
    const query = new URLSearchParams();
    if (params.companyId) query.set('companyId', params.companyId);
    if (params.country) query.set('country', params.country);
    if (params.state) query.set('state', params.state);
    if (params.q) query.set('q', params.q);
    if (params.limit) query.set('limit', String(params.limit));
    const suffix = query.toString();
    return publicRequest<any>(`/public/marketplace/locations${suffix ? `?${suffix}` : ''}`);
  },
  quoteMarketplace: (body: { listingId: string; from: string; to: string; withDriver?: boolean; oneWay?: boolean; dropOff?: string }) =>
    publicRequest<any>(`/public/marketplace/quote`, { method: 'POST', body: JSON.stringify(body) }),
  bookMarketplace: (body: {
    quoteToken: string;
    customer: { name: string; phone: string; email?: string };
    consent: boolean;
    marketingConsent?: boolean;
    notes?: string;
    tripDetails?: Record<string, any>;
  }) => publicRequest<any>(`/public/marketplace/bookings`, { method: 'POST', body: JSON.stringify(body) }),
  listBlogs: (params: { category?: string; q?: string; limit?: number } = {}) => {
    const query = new URLSearchParams();
    if (params.category && params.category !== 'All') query.set('category', params.category);
    if (params.q) query.set('q', params.q);
    if (params.limit) query.set('limit', String(params.limit));
    const queryText = query.toString();
    return publicRequest<ContentList<BlogPost>>(
      withCompany(`/public/content/blogs${queryText ? `?${queryText}` : ''}`),
    );
  },

  getBlog: (slug: string) =>
    publicRequest<ContentItem<BlogPost>>(
      withCompany(`/public/content/blogs/${encodeURIComponent(slug)}`),
    ),

  listPricing: () => publicRequest<ContentList<PricingPlan>>(withCompany('/public/content/pricing')),

  listCaasPlans: () => publicRequest<ContentList<CaasPlan>>(withCompany('/public/content/caas-plans')),

  subscribeNewsletter: (email: string, source = 'footer', turnstileToken?: string) =>
    publicRequest<{ success: boolean }>(withCompany('/public/content/newsletter'), {
      method: 'POST',
      body: JSON.stringify({
        email,
        source,
        consent: true,
        ...(turnstileToken ? { 'cf-turnstile-response': turnstileToken } : {}),
      }),
    }),

  saveConsent: (payload: {
    consentId: string;
    necessary: boolean;
    analytics: boolean;
    marketing: boolean;
    policyVersion: string;
  }) =>
    publicRequest<{ success: boolean }>(withCompany('/public/content/consent'), {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
