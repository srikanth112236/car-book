import { api } from '@/lib/api-client';

export type InAppPromoFormat =
  | 'story_strip'
  | 'floating_pill'
  | 'bottom_sheet'
  | 'route_sheet'
  | 'scratch_card'
  | 'reward_wheel'
  | 'countdown_hero'
  | 'interactive_slider'
  | 'streak_bar'
  | 'share_sheet'
  | 'confetti_modal';

export type InAppPromoTrigger =
  | 'app_open'
  | 'app_resume'
  | 'home_view'
  | 'fare_check'
  | 'post_ride';

export interface InAppPromoMetrics {
  impressions: number;
  clicks: number;
  claims: number;
  dismisses: number;
  ctr: number;
}

export interface InAppPromoTemplate {
  _id: string;
  key: string;
  name: string;
  format: InAppPromoFormat;
  audience: 'customer';
  title: string;
  body: string;
  ctaLabel: string;
  deepLink: string;
  couponCode: string;
  imageUrl: string;
  accentColor: string;
  trigger: InAppPromoTrigger;
  segmentFilter: string[];
  priority: number;
  cooldownHours: number;
  maxImpressionsPerUser: number;
  totalClaimsLimit: number;
  claimsCount: number;
  interactiveConfig: Record<string, any>;
  startsAt?: string | null;
  endsAt?: string | null;
  scheduleDays?: number[];
  windowStart?: string;
  windowEnd?: string;
  timezone?: string;
  active: boolean;
  isSystemSeed?: boolean;
  metrics?: InAppPromoMetrics;
}

export interface InAppPromoBroadcastLog {
  _id: string;
  templateId: string;
  templateKey: string;
  templateName: string;
  format: string;
  scope: string;
  durationMinutes: number;
  delayMinutes: number;
  dryRun: boolean;
  firesAt?: string | null;
  expiresAt?: string | null;
  createdAt?: string;
}

export const inAppPromosApi = {
  list: () => api<{ success: boolean; data: InAppPromoTemplate[] }>('/superadmin/in-app-promos'),
  broadcastLogs: (limit = 25) =>
    api<{ success: boolean; data: InAppPromoBroadcastLog[] }>(
      `/superadmin/in-app-promos/broadcast-logs?limit=${limit}`,
    ),
  seed: () =>
    api<{ success: boolean; inserted: number; skipped: number; total: number }>(
      '/superadmin/in-app-promos/seed',
      { method: 'POST', body: {} },
    ),
  create: (body: Partial<InAppPromoTemplate>) =>
    api<{ success: boolean; data: InAppPromoTemplate }>('/superadmin/in-app-promos', {
      method: 'POST',
      body,
    }),
  update: (id: string, body: Partial<InAppPromoTemplate>) =>
    api<{ success: boolean; data: InAppPromoTemplate }>(
      `/superadmin/in-app-promos/${encodeURIComponent(id)}`,
      { method: 'PATCH', body },
    ),
  duplicate: (id: string) =>
    api<{ success: boolean; data: InAppPromoTemplate }>(
      `/superadmin/in-app-promos/${encodeURIComponent(id)}/duplicate`,
      { method: 'POST', body: {} },
    ),
  toggle: (id: string, active?: boolean) =>
    api<{ success: boolean; data: InAppPromoTemplate }>(
      `/superadmin/in-app-promos/${encodeURIComponent(id)}/toggle`,
      { method: 'POST', body: { ...(typeof active === 'boolean' ? { active } : {}) } },
    ),
  remove: (id: string) =>
    api<{ success: boolean; deletedId: string }>(
      `/superadmin/in-app-promos/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  broadcast: (
    id: string,
    opts: {
      companyId?: string;
      dryRun?: boolean;
      durationMinutes?: number;
      delayMinutes?: number;
    } = {},
  ) =>
    api<{
      success: boolean;
      dryRun: boolean;
      scheduled?: boolean;
      delayMinutes?: number;
      durationMinutes?: number;
      firesAt?: string;
      expiresAt?: string | null;
      scope: string;
    }>(
      `/superadmin/in-app-promos/${encodeURIComponent(id)}/broadcast`,
      { method: 'POST', body: opts },
    ),
};
