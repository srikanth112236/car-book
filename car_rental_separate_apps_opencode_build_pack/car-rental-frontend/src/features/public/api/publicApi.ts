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
