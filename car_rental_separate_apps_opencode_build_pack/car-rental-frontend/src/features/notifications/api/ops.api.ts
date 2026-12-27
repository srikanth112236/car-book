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

export interface RetentionConfig {
  enabled: boolean;
  dryRun: boolean;
  rolloutPct: number;
  weeklyBudgetCapRs: number;
  weeklyPromoSpentRs: number;
  quietStart: string;
  quietEnd: string;
  cronIntervalMinutes: number;
  lastRunAt?: string | null;
  lastSummary?: Record<string, any> | null;
}

export interface RetentionFunnel {
  eligible: number;
  sent: number;
  delivered: number;
  opened: number;
  booked: number;
  revenueRs: number;
  promoCostRs: number;
  deliveryRate: number;
  openRate: number;
  bookingRate: number;
  netRoiRs: number;
  roiPct: number;
}

export interface RetentionLogRow {
  _id: string;
  companyId: string;
  userId: string;
  audience: 'customer' | 'captain';
  segment: string;
  rfmScore: number;
  churnRisk: string;
  bestHour: number;
  armId: string;
  trigger: string;
  channel: string;
  action: string;
  incentiveRs: number;
  fatigueScore: number;
  title: string;
  body: string;
  dryRun: boolean;
  dispatched: boolean;
  outcome: string;
  createdAt?: string;
}

export interface RetentionOverview {
  success: boolean;
  config: RetentionConfig;
  funnel: RetentionFunnel;
  segments: Record<string, number>;
  recentLogs: RetentionLogRow[];
}

export interface RetentionSimulateInput {
  audience: 'customer' | 'captain';
  accountAgeDays: number;
  daysSinceLastActivity: number;
  tripsLast30Days: number;
  valueLast30Days: number;
  online?: boolean;
  inActiveRide?: boolean;
  idleMinutes?: number;
  dailyTargetRs?: number;
  earnedTodayRs?: number;
  zeroCancelStreakDays?: number;
  priceSensitive?: boolean;
  ignoredLast7Days?: number;
  dismissedLast7Days?: number;
  appNotificationsMuted?: boolean;
  promoChannelMuted?: boolean;
  requestedIncentiveRs?: number;
  weeklyPromoSpentRs?: number;
  weeklyBudgetCapRs?: number;
  appForeground?: boolean;
  socketConnected?: boolean;
  whatsappOptedIn?: boolean;
  localHour?: number;
}

export interface RetentionSimulateResult {
  success: boolean;
  phases: {
    r1Lifecycle: { segment: string; rfmScore: number; churnRisk: string; policy: Record<string, any> };
    r2SendTime: { bestHour: number; confidence: string; totalSamples: number; inStoWindow: boolean };
    r3Bandit: { armId: string; copyId: string; style: string; sound: string; incentiveRs: number } | null;
    r4Waterfall: { channel: string; reason: string; escalated: boolean };
    r5PilotLoops: Array<{ loop: string; title: string; body: string; priority: string }>;
    r6MicroTriggers: Array<{ trigger: string; title: string; body: string; incentiveRs: number }>;
    r7Guard: { action: string; allowedIncentiveRs: number; fatigueScore: number; reason: string };
  };
  summary: {
    trigger: string;
    title: string;
    body: string;
    action: string;
    channel: string;
    allowedIncentiveRs: number;
    fatigueScore: number;
  };
}

export const retentionEngineApi = {
  overview: () => api<RetentionOverview>('/superadmin/notifications/retention/overview'),
  updateConfig: (patch: Partial<RetentionConfig>) =>
    api<{ success: boolean; config: RetentionConfig }>('/superadmin/notifications/retention/config', {
      method: 'POST',
      body: patch,
    }),
  runNow: (opts: { dryRun?: boolean; limit?: number } = {}) =>
    api<{ success: boolean; summary?: Record<string, any>; message?: string }>(
      '/superadmin/notifications/retention/run',
      { method: 'POST', body: opts },
    ),
  simulate: (payload: RetentionSimulateInput) =>
    api<RetentionSimulateResult>('/superadmin/notifications/retention/simulate', {
      method: 'POST',
      body: payload,
    }),
};
