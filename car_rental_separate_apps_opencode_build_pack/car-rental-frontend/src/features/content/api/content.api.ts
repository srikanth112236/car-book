import { api } from '@/lib/api-client';
import type {
  BlogPost,
  CaasPlan,
  ContentItem,
  ContentList,
  NewsletterSubscriber,
  PricingPlan,
} from '../types';

function qs(params: Record<string, string | number | undefined>) {
  const value = new URLSearchParams();
  Object.entries(params).forEach(([key, val]) => {
    if (val !== undefined && val !== '' && val !== 'all') value.set(key, String(val));
  });
  const text = value.toString();
  return text ? `?${text}` : '';
}

export const adminContentApi = {
  listBlogs: (params: { status?: string; q?: string; page?: number; limit?: number } = {}) =>
    api<ContentList<BlogPost>>(`/content/blogs${qs(params)}`),

  createBlog: (input: Partial<BlogPost>) =>
    api<ContentItem<BlogPost>>('/content/blogs', { method: 'POST', body: input }),

  updateBlog: (id: string, input: Partial<BlogPost>) =>
    api<ContentItem<BlogPost>>(`/content/blogs/${id}`, { method: 'PATCH', body: input }),

  publishBlog: (id: string) =>
    api<ContentItem<BlogPost>>(`/content/blogs/${id}/publish`, { method: 'PATCH' }),

  deleteBlog: (id: string) =>
    api<{ success: boolean; deleted: boolean }>(`/content/blogs/${id}`, { method: 'DELETE' }),

  listPlans: () => api<ContentList<PricingPlan>>('/content/pricing'),

  createPlan: (input: Partial<PricingPlan>) =>
    api<ContentItem<PricingPlan>>('/content/pricing', { method: 'POST', body: input }),

  updatePlan: (id: string, input: Partial<PricingPlan>) =>
    api<ContentItem<PricingPlan>>(`/content/pricing/${id}`, { method: 'PATCH', body: input }),

  deletePlan: (id: string) =>
    api<{ success: boolean; deleted: boolean }>(`/content/pricing/${id}`, { method: 'DELETE' }),

  listSubscribers: () =>
    api<ContentList<NewsletterSubscriber>>('/content/newsletter'),

  listCaasPlans: () => api<ContentList<CaasPlan>>('/content/caas-plans'),

  createCaasPlan: (input: Partial<CaasPlan>) =>
    api<ContentItem<CaasPlan>>('/content/caas-plans', { method: 'POST', body: input }),

  updateCaasPlan: (id: string, input: Partial<CaasPlan>) =>
    api<ContentItem<CaasPlan>>(`/content/caas-plans/${id}`, { method: 'PATCH', body: input }),

  deleteCaasPlan: (id: string) =>
    api<{ success: boolean; deleted: boolean }>(`/content/caas-plans/${id}`, {
      method: 'DELETE',
    }),

  deleteSubscriber: (id: string) =>
    api<{ success: boolean; deleted: boolean }>(`/content/newsletter/${id}`, {
      method: 'DELETE',
    }),
};
