import { api } from '@/lib/api-client';

export type EngagementAudience = 'customer' | 'captain';
export type EngagementTopic = 'commuteReminders' | 'offersAndSavings' | 'milestoneAlerts';
export type EngagementChannelPolicy = 'in_app_fcm' | 'fcm_only' | 'sms_fallback_allowed';

export interface EngagementTemplateConfig {
  templateId: string;
  audience: EngagementAudience;
  topic: EngagementTopic;
  category: string;
  notificationCategory?: string;
  enabled: boolean;
  smsFallbackEnabled: boolean;
  channelPolicy: EngagementChannelPolicy;
}

export interface EngagementTemplatePatch {
  enabled?: boolean;
  smsFallbackEnabled?: boolean;
  channelPolicy?: EngagementChannelPolicy;
}

export interface EngagementTemplateMetric {
  templateId: string;
  sends: number;
  inApp: number;
  fcm: number;
  sms: number;
  opened: number;
  booked: number;
  snoozed15m: number;
  skipped: number;
  dismissed: number;
  openRatePct: number;
  bookingRatePct: number;
}

export interface EngagementDailyMetric {
  istDate: string;
  sends: number;
  inApp: number;
  fcm: number;
  sms: number;
}

export interface EngagementMetrics {
  inAppCount: number;
  fcmCount: number;
  smsCount: number;
  smsBlockedByPolicyCount: number;
  prunedTokensCount: number;
  capHits: number;
  quietHoursBlocks: number;
  mutedBlocks: number;
  dailySendCount: number;
  byTemplate: EngagementTemplateMetric[];
  daily: EngagementDailyMetric[];
}

export function validateEngagementTemplatePatch(
  patch: EngagementTemplatePatch,
): { ok: true } | { ok: false; error: string } {
  const keys = Object.keys(patch ?? {});
  if (keys.length === 0) {
    return { ok: false, error: 'Choose at least one template setting to save.' };
  }
  if (patch.enabled !== undefined && typeof patch.enabled !== 'boolean') {
    return { ok: false, error: 'Enabled must be true or false.' };
  }
  if (patch.smsFallbackEnabled !== undefined && typeof patch.smsFallbackEnabled !== 'boolean') {
    return { ok: false, error: 'SMS fallback flag must be true or false.' };
  }
  if (
    patch.channelPolicy !== undefined &&
    !['in_app_fcm', 'fcm_only', 'sms_fallback_allowed'].includes(String(patch.channelPolicy))
  ) {
    return { ok: false, error: 'Channel policy must be in_app_fcm, fcm_only or sms_fallback_allowed.' };
  }
  return { ok: true };
}

export function buildEngagementMetricsQuery(companyId?: string): string {
  const trimmed = String(companyId ?? '').trim();
  return trimmed ? `?companyId=${encodeURIComponent(trimmed)}` : '';
}

export const ridesEngagementApi = {
  listTemplates: () => api<EngagementTemplateConfig[]>('/admin/engagement/templates'),

  updateTemplate: (templateId: string, patch: EngagementTemplatePatch) =>
    api<EngagementTemplateConfig>(
      `/admin/engagement/templates/${encodeURIComponent(templateId)}`,
      {
        method: 'PATCH',
        body: patch,
      },
    ),

  metrics: (companyId?: string) =>
    api<EngagementMetrics>(`/admin/engagement/metrics${buildEngagementMetricsQuery(companyId)}`),
};
