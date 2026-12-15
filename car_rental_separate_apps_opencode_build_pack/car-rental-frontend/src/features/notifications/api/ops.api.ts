import { api } from '@/lib/api-client';

export interface OpsChannelStat {
  channel: string;
  total: number;
  sent: number;
  failed: number;
  pending: number;
  attempts: number;
  successRate: number;
}

export interface OpsCategoryStat {
  category: string;
  count: number;
  failed: number;
}

export interface OpsEventStat {
  event: string;
  count: number;
  failed: number;
}

export interface OpsTrendPoint {
  date: string;
  total: number;
  sent: number;
  failed: number;
}

export interface OpsCompanyStat {
  companyId: string;
  total: number;
  sent: number;
  failed: number;
}

export interface OpsDeliveryRow {
  _id: string;
  id?: string;
  companyId?: string;
  to?: string;
  userId?: string;
  customerId?: string;
  event: string;
  channel: string;
  title: string;
  body?: string;
  status: 'pending' | 'sent' | 'failed' | 'read';
  attempts?: number;
  lastError?: string;
  createdAt?: string;
  sentAt?: string;
  readAt?: string;
  data?: Record<string, any>;
}

export interface OpsAnalytics {
  success: boolean;
  scope: 'tenant' | 'platform';
  windowDays: number;
  from: string;
  to: string;
  generatedAt: string;
  totals: {
    total: number;
    sent: number;
    failed: number;
    pending: number;
    read: number;
    deliveryRate: number;
  };
  byStatus: Array<{ status: string; count: number }>;
  byChannel: OpsChannelStat[];
  byCategory: OpsCategoryStat[];
  topEvents: OpsEventStat[];
  trend: OpsTrendPoint[];
  recentFailures: OpsDeliveryRow[];
  topCompanies?: OpsCompanyStat[];
}

export interface OpsDeliveriesResponse {
  success: boolean;
  data: OpsDeliveryRow[];
  meta: { total: number; page: number; limit: number; pages: number };
}

export interface OpsDeliveryFilters {
  status?: string;
  channel?: string;
  event?: string;
  search?: string;
  page?: number;
  limit?: number;
  companyId?: string;
}

function qs(params: Record<string, any>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const notificationOpsApi = {
  tenant: {
    analytics: (days = 14) =>
      api<OpsAnalytics>(`/notifications/ops/analytics${qs({ days })}`),
    deliveries: (filters: OpsDeliveryFilters = {}) =>
      api<OpsDeliveriesResponse>(`/notifications/ops/deliveries${qs(filters)}`),
    retry: (id: string) =>
      api<OpsDeliveryRow>(`/notifications/${encodeURIComponent(id)}/retry`, {
        method: 'POST',
        body: {},
      }),
    prune: (days?: number) =>
      api<{ success: boolean; deleted: number; retentionDays: number; cutoff: string }>(
        '/notifications/ops/prune',
        { method: 'POST', body: { ...(days ? { days } : {}) } },
      ),
  },
  platform: {
    analytics: (days = 14) =>
      api<OpsAnalytics>(`/superadmin/notifications/analytics${qs({ days })}`),
    deliveries: (filters: OpsDeliveryFilters = {}) =>
      api<OpsDeliveriesResponse>(`/superadmin/notifications/deliveries${qs(filters)}`),
    retry: (id: string) =>
      api<OpsDeliveryRow>(`/superadmin/notifications/${encodeURIComponent(id)}/retry`, {
        method: 'POST',
        body: {},
      }),
    prune: (days?: number) =>
      api<{ success: boolean; deleted: number; retentionDays: number; cutoff: string }>(
        '/superadmin/notifications/prune',
        { method: 'POST', body: { ...(days ? { days } : {}) } },
      ),
  },
};
