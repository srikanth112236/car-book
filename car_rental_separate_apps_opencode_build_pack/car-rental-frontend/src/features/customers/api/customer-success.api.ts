import { api } from '@/lib/api-client';

export type HealthBand = 'healthy' | 'watch' | 'at-risk' | 'churned' | 'unknown';
export type LifecycleSegment = 'at-risk' | 'win-back' | 'watch' | 'healthy';

export interface HealthSummary {
  total: number;
  healthy: number;
  watch: number;
  atRisk: number;
  churned: number;
  unknown: number;
  generatedAt: string;
}

export interface CustomerSuccessRow {
  _id: string;
  customerNumber: string;
  name: string;
  phone?: string;
  email?: string;
  city?: string;
  branchId?: string;
  healthScore?: number;
  healthBand?: HealthBand;
  healthUpdatedAt?: string;
  lifetimeValue?: number;
  lastCompletedAt?: string;
  lastBookingAt?: string;
  churnReason?: string;
  churnNote?: string;
  churnedAt?: string;
}

export interface SuccessPage {
  success: boolean;
  data: CustomerSuccessRow[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export interface AudienceResult {
  segment: LifecycleSegment;
  total: number;
  customers: CustomerSuccessRow[];
}

export interface LifecycleCampaignInput {
  segment: LifecycleSegment;
  title: string;
  subject: string;
  htmlContent: string;
  discountCode: string;
  discountType?: 'percentage' | 'flat';
  discountValue: number;
  validUntil?: string;
}

const qs = (params: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') p.set(key, String(value));
  }
  const query = p.toString();
  return query ? `?${query}` : '';
};

export const customerSuccessApi = {
  summary: () => api<HealthSummary>('/customers/success/summary'),
  list: (params: { page: number; band?: string; reason?: string; search?: string; branchId?: string }) =>
    api<SuccessPage>(`/customers/success${qs(params)}`),
  audience: (segment: LifecycleSegment) =>
    api<AudienceResult>(`/customers/success/audience${qs({ segment })}`),
  recompute: () => api<Record<string, number>>('/customers/success/recompute', { method: 'POST' }),
  churn: (id: string, reason: string, note?: string) =>
    api(`/customers/${id}/churn`, { method: 'POST', body: { reason, note } }),
  clearChurn: (id: string) => api(`/customers/${id}/churn`, { method: 'DELETE' }),
  campaign: (input: LifecycleCampaignInput) =>
    api('/customers/success/campaign', { method: 'POST', body: input }),
};
