import type {
  EngagementChannelPolicy,
  EngagementTemplateConfig,
  EngagementTemplatePatch,
} from '../api/rides-engagement.api';

/**
 * Pure Local Rides admin engagement console helpers (Phase 7): honest copy for
 * the engagement guardrails, template labels and minimal patch building.
 * Backend remains authoritative for every guardrail and money/rewards state.
 */

export const ENGAGEMENT_TOPIC_LABELS: Record<string, string> = {
  commuteReminders: 'Commute reminders',
  offersAndSavings: 'Offers & savings',
  milestoneAlerts: 'Milestone alerts',
};

export const ENGAGEMENT_CHANNEL_POLICY_OPTIONS: readonly EngagementChannelPolicy[] = [
  'in_app_fcm',
  'fcm_only',
  'sms_fallback_allowed',
] as const;

export const ENGAGEMENT_POLICY_DISCLOSURE =
  'Guardrails: max 2 engagement pushes per user per IST day, zero sends 22:00-07:00 IST, topic opt-in required, 2 consecutive Skip Today taps auto-mute a template for 7 days. Engagement, promo, discount and milestone templates are hard-blocked from SMS/WhatsApp fallback.';

export function engagementTopicLabel(topic: unknown): string {
  const key = String(topic ?? '').trim();
  return ENGAGEMENT_TOPIC_LABELS[key] ?? humanizeEngagementCode(key);
}

export function engagementAudienceLabel(audience: unknown): string {
  const key = String(audience ?? '').trim().toLowerCase();
  if (key === 'customer') return 'Customer';
  if (key === 'captain') return 'Captain';
  return humanizeEngagementCode(key);
}

export function engagementChannelPolicyLabel(policy: unknown): string {
  switch (String(policy ?? '').trim()) {
    case 'in_app_fcm':
      return 'In-app + FCM';
    case 'fcm_only':
      return 'FCM only';
    case 'sms_fallback_allowed':
      return 'SMS fallback allowed (critical only)';
    default:
      return humanizeEngagementCode(policy);
  }
}

export function engagementCategoryLabel(category: unknown): string {
  return humanizeEngagementCode(category);
}

export function humanizeEngagementCode(value: unknown): string {
  const text = String(value ?? '')
    .trim()
    .replace(/[._-]+/g, ' ')
    .trim();
  if (!text) return 'Unknown';
  return text.replace(/\b\w/g, (char) => char.toUpperCase());
}

/** Engagement templates are hard-blocked from SMS even if config is misconfigured. */
export function engagementSmsFallbackDisclosure(smsFallbackEnabled: boolean): string {
  return smsFallbackEnabled
    ? 'Recorded on, but hard-blocked by policy (engagement templates never send SMS/WhatsApp).'
    : 'Off; engagement templates are hard-blocked from SMS/WhatsApp fallback.';
}

export function formatEngagementPercent(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0%';
  const clamped = Math.min(100, Math.max(0, num));
  const rounded = Math.round(clamped * 10) / 10;
  return `${rounded}%`;
}

export function formatEngagementCount(value: unknown): string {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return '0';
  return String(Math.trunc(num));
}

/** Returns only the changed keys, or null when nothing changed. */
export function buildEngagementTemplatePatch(
  original: Pick<EngagementTemplateConfig, 'enabled' | 'smsFallbackEnabled' | 'channelPolicy'>,
  next: Pick<EngagementTemplateConfig, 'enabled' | 'smsFallbackEnabled' | 'channelPolicy'>,
): EngagementTemplatePatch | null {
  const patch: EngagementTemplatePatch = {};
  if (original.enabled !== next.enabled) patch.enabled = next.enabled === true;
  if (original.smsFallbackEnabled !== next.smsFallbackEnabled) {
    patch.smsFallbackEnabled = next.smsFallbackEnabled === true;
  }
  if (original.channelPolicy !== next.channelPolicy) patch.channelPolicy = next.channelPolicy;
  return Object.keys(patch).length > 0 ? patch : null;
}
