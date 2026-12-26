import { describe, expect, it } from 'vitest';
import {
  ENGAGEMENT_POLICY_DISCLOSURE,
  buildEngagementTemplatePatch,
  engagementAudienceLabel,
  engagementCategoryLabel,
  engagementChannelPolicyLabel,
  engagementSmsFallbackDisclosure,
  engagementTopicLabel,
  formatEngagementCount,
  formatEngagementPercent,
  humanizeEngagementCode,
} from './rides-engagement-view';

describe('rides admin engagement console view helpers (Phase 7)', () => {
  it('labels topics, audiences, categories and channel policies honestly', () => {
    expect(engagementTopicLabel('commuteReminders')).toBe('Commute reminders');
    expect(engagementTopicLabel('offersAndSavings')).toBe('Offers & savings');
    expect(engagementTopicLabel('milestoneAlerts')).toBe('Milestone alerts');
    expect(engagementTopicLabel('custom_topic')).toBe('Custom Topic');
    expect(engagementAudienceLabel('captain')).toBe('Captain');
    expect(engagementAudienceLabel('customer')).toBe('Customer');
    expect(engagementChannelPolicyLabel('in_app_fcm')).toBe('In-app + FCM');
    expect(engagementChannelPolicyLabel('fcm_only')).toBe('FCM only');
    expect(engagementChannelPolicyLabel('sms_fallback_allowed')).toBe(
      'SMS fallback allowed (critical only)',
    );
    expect(engagementCategoryLabel('captain.slab_nudge')).toBe('Captain Slab Nudge');
    expect(humanizeEngagementCode('')).toBe('Unknown');
  });

  it('formats rates/counts and discloses the hard SMS block for engagement templates', () => {
    expect(formatEngagementPercent(12.345)).toBe('12.3%');
    expect(formatEngagementPercent(-5)).toBe('0%');
    expect(formatEngagementPercent(120)).toBe('100%');
    expect(formatEngagementPercent('nope')).toBe('0%');
    expect(formatEngagementCount(42)).toBe('42');
    expect(formatEngagementCount(-1)).toBe('0');
    expect(formatEngagementCount(undefined)).toBe('0');
    expect(engagementSmsFallbackDisclosure(false)).toContain('hard-blocked');
    expect(engagementSmsFallbackDisclosure(true)).toContain('hard-blocked');
    expect(ENGAGEMENT_POLICY_DISCLOSURE).toContain('max 2');
    expect(ENGAGEMENT_POLICY_DISCLOSURE).toContain('22:00-07:00 IST');
    expect(ENGAGEMENT_POLICY_DISCLOSURE).toContain('7 days');
  });

  it('builds minimal changed-only template patches', () => {
    const base = {
      enabled: true,
      smsFallbackEnabled: false,
      channelPolicy: 'in_app_fcm' as const,
    };
    expect(buildEngagementTemplatePatch(base, base)).toBeNull();
    expect(
      buildEngagementTemplatePatch(base, {
        ...base,
        enabled: false,
        channelPolicy: 'fcm_only',
      }),
    ).toEqual({ enabled: false, channelPolicy: 'fcm_only' });
    expect(
      buildEngagementTemplatePatch(base, { ...base, smsFallbackEnabled: true }),
    ).toEqual({ smsFallbackEnabled: true });
  });
});
