import {
  ENGAGEMENT_DAILY_PUSH_CAP,
  ENGAGEMENT_TEMPLATE_IDS,
  applyEngagementFeedbackMuteState,
  engagementDedupeKey,
  engagementIstDayKey,
  engagementIstMinutesOfDay,
  engagementIstMonthKey,
  evaluateEngagementPushGuard,
  evaluateSmsFallbackPolicy,
  isEngagementQuietHours,
  isEngagementTemplateMuted,
  isHardBlockedSmsTemplate,
  previousEngagementIstDayKey,
  renderEngagementTemplate,
  resolveEngagementFeatureFlags,
  resolveEngagementPushConfig,
  resolveEngagementRuntimeConfig,
} from './engagement-push.rules';

const NOW = new Date('2026-12-23T04:15:00.000Z'); // Wed 09:45 IST
const QUIET_START = new Date('2026-12-23T16:30:00.000Z'); // 22:00 IST
const QUIET_END = new Date('2026-12-23T01:30:00.000Z'); // 07:00 IST

describe('engagement push rules (Phase 1)', () => {
  it('defaults engagement flags OFF and clamps scheduler/SMS runtime config', () => {
    expect(ENGAGEMENT_DAILY_PUSH_CAP).toBe(2);
    expect(resolveEngagementFeatureFlags({})).toEqual({
      pushesEnabled: false,
      smsFallbackEnabled: false,
    });
    expect(
      resolveEngagementFeatureFlags({
        ENGAGEMENT_PUSHES_ENABLED: 'true',
        ENGAGEMENT_SMS_FALLBACK_ENABLED: 'on',
      }),
    ).toEqual({ pushesEnabled: true, smsFallbackEnabled: true });
    expect(resolveEngagementRuntimeConfig({})).toEqual({
      schedulerTickIntervalMs: 60_000,
      schedulerWindowMinutes: 5,
      smsDailyCap: 2,
      smsMonthlyBudgetCapPaise: 50_000,
      smsCostPaise: 25,
    });
    const clamped = resolveEngagementRuntimeConfig({
      ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS: '5',
      ENGAGEMENT_SCHEDULER_WINDOW_MINUTES: '99',
      ENGAGEMENT_SMS_DAILY_CAP: '99',
      ENGAGEMENT_SMS_MONTHLY_BUDGET_CAP_PAISE: '-1',
      ENGAGEMENT_SMS_COST_PAISE: '99999',
    });
    expect(clamped).toEqual({
      schedulerTickIntervalMs: 10_000,
      schedulerWindowMinutes: 30,
      smsDailyCap: 20,
      smsMonthlyBudgetCapPaise: 0,
      smsCostPaise: 10_000,
    });
  });

  it('resolves IST day/month keys and hard quiet hours 22:00-07:00', () => {
    expect(engagementIstDayKey(NOW)).toBe('2026-12-23');
    expect(engagementIstMonthKey(NOW)).toBe('2026-12');
    expect(engagementIstMinutesOfDay(QUIET_START)).toBe(22 * 60);
    expect(engagementIstMinutesOfDay(QUIET_END)).toBe(7 * 60);
    expect(previousEngagementIstDayKey('2026-12-23')).toBe('2026-12-22');
    expect(previousEngagementIstDayKey('2026-01-01')).toBe('2025-12-31');

    expect(engagementIstDayKey('2026-12-23T16:29:59.000Z')).toBe('2026-12-23'); // 21:59:59 IST
    expect(isEngagementQuietHours('2026-12-23T16:29:59.000Z')).toBe(false);
    expect(isEngagementQuietHours(QUIET_START)).toBe(true);
    expect(isEngagementQuietHours('2026-12-23T20:00:00.000Z')).toBe(true); // 01:30 IST
    expect(isEngagementQuietHours('2026-12-23T01:29:59.000Z')).toBe(true); // 06:59:59 IST
    expect(isEngagementQuietHours(QUIET_END)).toBe(false);
    expect(isEngagementQuietHours(NOW)).toBe(false);
  });

  it('enforces strict daily cap (never above 2) and clamps env overrides', () => {
    expect(ENGAGEMENT_DAILY_PUSH_CAP).toBe(2);
    expect(resolveEngagementPushConfig({}).dailyCap).toBe(2);
    expect(resolveEngagementPushConfig({ ENGAGEMENT_DAILY_PUSH_CAP: '10' }).dailyCap).toBe(2);
    expect(resolveEngagementPushConfig({ ENGAGEMENT_DAILY_PUSH_CAP: '1' }).dailyCap).toBe(1);
    expect(resolveEngagementPushConfig({ ENGAGEMENT_DAILY_PUSH_CAP: '0' }).dailyCap).toBe(1);
    expect(resolveEngagementPushConfig({ ENGAGEMENT_DAILY_PUSH_CAP: 'bad' }).dailyCap).toBe(2);

    expect(
      evaluateEngagementPushGuard({ now: NOW, sentToday: 0, templateId: 'commute.morning' }),
    ).toEqual({ allowed: true });
    expect(
      evaluateEngagementPushGuard({ now: NOW, sentToday: 1, templateId: 'commute.morning' }),
    ).toEqual({ allowed: true });
    expect(
      evaluateEngagementPushGuard({ now: NOW, sentToday: 2, templateId: 'commute.morning' }),
    ).toEqual({ allowed: false, reason: 'daily_cap' });
    expect(
      evaluateEngagementPushGuard({
        now: NOW,
        sentToday: 1,
        templateId: 'commute.morning',
        config: { dailyCap: 1 },
      }),
    ).toEqual({ allowed: false, reason: 'daily_cap' });
  });

  it('blocks quiet hours, disabled templates, opt-outs, active auto-mute and duplicates', () => {
    expect(
      evaluateEngagementPushGuard({ now: NOW, templateEnabled: false }),
    ).toEqual({ allowed: false, reason: 'template_disabled' });
    expect(
      evaluateEngagementPushGuard({ now: NOW, topicEnabled: false }),
    ).toEqual({ allowed: false, reason: 'topic_disabled' });
    expect(
      evaluateEngagementPushGuard({
        now: NOW,
        mutedUntil: new Date(NOW.getTime() + 60_000),
      }),
    ).toEqual({ allowed: false, reason: 'auto_muted' });
    expect(
      evaluateEngagementPushGuard({
        now: NOW,
        mutedUntil: new Date(NOW.getTime() - 60_000),
      }),
    ).toEqual({ allowed: true });
    expect(
      evaluateEngagementPushGuard({ now: QUIET_START, sentToday: 0 }),
    ).toEqual({ allowed: false, reason: 'quiet_hours' });
    expect(
      evaluateEngagementPushGuard({ now: '2026-12-23T20:00:00.000Z', sentToday: 0 }),
    ).toEqual({ allowed: false, reason: 'quiet_hours' });
    expect(
      evaluateEngagementPushGuard({ now: QUIET_END, sentToday: 0 }),
    ).toEqual({ allowed: true });
    expect(
      evaluateEngagementPushGuard({ now: NOW, sentToday: 0, dedupeExists: true }),
    ).toEqual({ allowed: false, reason: 'duplicate' });
  });

  it('builds deterministic dedupe keys per subject/template/IST day', () => {
    expect(
      engagementDedupeKey({ subjectId: 'cust_1', templateId: 'commute.morning', now: NOW }),
    ).toBe('cust_1:commute.morning:2026-12-23');
    expect(
      engagementDedupeKey({
        subjectId: 'cust_1',
        templateId: 'commute.morning',
        now: new Date('2026-12-23T18:45:00.000Z'), // 00:15 IST next day
      }),
    ).toBe('cust_1:commute.morning:2026-12-24');
    expect(() =>
      engagementDedupeKey({ subjectId: '', templateId: 'commute.morning', now: NOW }),
    ).toThrow();
    expect(() =>
      engagementDedupeKey({ subjectId: 'cust_1', templateId: '', now: NOW }),
    ).toThrow();
  });

  it('auto-mutes a template for 7 days after skips on 2 consecutive IST days', () => {
    const day1 = new Date('2026-12-22T04:15:00.000Z'); // Tue 09:45 IST
    const day2 = new Date('2026-12-23T04:15:00.000Z'); // Wed 09:45 IST
    const first = applyEngagementFeedbackMuteState({ action: 'skipped', now: day1, state: {} });
    expect(first).toMatchObject({
      consecutiveSkipDays: 1,
      lastSkipIstDate: '2026-12-22',
      muted: false,
      autoMutedNow: false,
    });
    expect(isEngagementTemplateMuted(first, day1)).toBe(false);

    // Same-day duplicate skip does not advance or mute.
    const sameDay = applyEngagementFeedbackMuteState({
      action: 'skipped',
      now: new Date('2026-12-22T06:00:00.000Z'),
      state: first,
    });
    expect(sameDay).toMatchObject({
      consecutiveSkipDays: 1,
      lastSkipIstDate: '2026-12-22',
      muted: false,
      autoMutedNow: false,
    });

    // Next consecutive IST day -> 7-day mute.
    const second = applyEngagementFeedbackMuteState({ action: 'skipped', now: day2, state: first });
    expect(second).toMatchObject({
      consecutiveSkipDays: 2,
      lastSkipIstDate: '2026-12-23',
      muted: true,
      autoMutedNow: true,
    });
    expect(second.mutedUntil?.toISOString()).toBe('2026-12-30T04:15:00.000Z');
    expect(isEngagementTemplateMuted(second, day2)).toBe(true);
    expect(isEngagementTemplateMuted(second, new Date('2026-12-30T04:14:59.000Z'))).toBe(true);
    expect(isEngagementTemplateMuted(second, new Date('2026-12-30T04:15:00.000Z'))).toBe(false);
    expect(
      evaluateEngagementPushGuard({ now: day2, sentToday: 0, mutedUntil: second.mutedUntil }),
    ).toEqual({ allowed: false, reason: 'auto_muted' });

    // Non-skip feedback resets the consecutive counter (keeps an active mute window).
    const booked = applyEngagementFeedbackMuteState({
      action: 'booked',
      now: new Date('2026-12-23T05:00:00.000Z'),
      state: second,
    });
    expect(booked.consecutiveSkipDays).toBe(0);
    expect(booked.lastSkipIstDate).toBeUndefined();
    expect(booked.muted).toBe(true);
    expect(booked.mutedUntil?.toISOString()).toBe(second.mutedUntil?.toISOString());

    // A skip after a gap of >1 day starts a fresh 1-day count.
    const afterGap = applyEngagementFeedbackMuteState({
      action: 'skipped',
      now: new Date('2026-12-25T04:15:00.000Z'),
      state: {},
    });
    expect(afterGap.consecutiveSkipDays).toBe(1);
    expect(afterGap.muted).toBe(false);
  });

  it('renders every engagement template with fallbacks and never leaks placeholders', () => {
    for (const templateId of ENGAGEMENT_TEMPLATE_IDS) {
      const rendered = renderEngagementTemplate(templateId, {});
      expect(rendered).toBeTruthy();
      expect(rendered!.templateId).toBe(templateId);
      expect(rendered!.title.length).toBeGreaterThan(3);
      expect(rendered!.body.length).toBeGreaterThan(10);
      expect(rendered!.deepLink).toMatch(/^wheelhouse(-captain)?:\/\//);
      const combined = `${rendered!.title} ${rendered!.body} ${rendered!.deepLink}`;
      expect(combined).not.toMatch(/undefined|null|NaN|\{\{|\{[a-zA-Z0-9_]+\}/);
    }
    expect(renderEngagementTemplate('unknown.template', {})).toBeNull();
  });

  it('interpolates known variables and clean fallbacks for missing firstName/favoriteCaptainName', () => {
    const morning = renderEngagementTemplate('commute.morning', {
      firstName: 'Asha',
      frequentDestination: 'Tech Park',
      vehicleType: 'Auto',
      nearestEtaMins: 4,
      estimatedFare: 85,
    })!;
    expect(morning.title).toBe('Heading to Tech Park?');
    expect(morning.body).toBe(
      'Morning Asha! Heading to Tech Park? A Auto is ~4 mins away (~₹85).',
    );
    expect(morning.notificationCategory).toBe('COMMUTE_SUGGESTION');
    expect(morning.actions.map((action) => action.title)).toEqual([
      'Book Now',
      'In 15 mins',
      'Skip Today',
    ]);

    const fallback = renderEngagementTemplate('commute.morning', {
      firstName: 'undefined',
      frequentDestination: '  ',
    })!;
    expect(fallback.body).toContain('Morning there!');
    expect(fallback.body).toContain('your usual stop');
    expect(fallback.body).not.toMatch(/undefined|NaN|\{/);

    const captainFallback = renderEngagementTemplate('captain.morning_kickoff', {})!;
    expect(captainFallback.body).toContain('Morning Captain!');
    expect(captainFallback.body).toContain('your zone is busy right now');
    expect(captainFallback.notificationCategory).toBe('CAPTAIN_SLAB_NUDGE');

    const favFallback = renderEngagementTemplate('favorite_captain.nearby', {})!;
    expect(favFallback.body).toContain('your favourite captain');
    expect(favFallback.deepLink).toBe('wheelhouse://book?repeat=last');
    expect(favFallback.actions.map((action) => action.title)).toEqual([
      'Request Ride',
      'Later',
    ]);

    const fav = renderEngagementTemplate('favorite_captain.nearby', {
      favoriteCaptainName: 'Ravi',
      nearestEtaMins: 6,
      captainId: 'rider_9',
    })!;
    expect(fav.body).toContain('Your 5-star captain Ravi is free 6 mins away');
    expect(fav.deepLink).toBe('wheelhouse://book?captainId=rider_9');
    expect(fav.deepLink).not.toContain('{');
  });

  it('hard-blocks promo/milestone/discount templates from SMS and gates critical fallback', () => {
    expect(isHardBlockedSmsTemplate('commute.morning')).toBe(true);
    expect(isHardBlockedSmsTemplate('discount.reminder')).toBe(true);
    expect(isHardBlockedSmsTemplate('pass.upsell')).toBe(true);
    expect(isHardBlockedSmsTemplate('captain.milestone_nudge')).toBe(true);
    expect(isHardBlockedSmsTemplate('captain.free_day_expiry')).toBe(true);
    expect(isHardBlockedSmsTemplate('ride.safety_sos')).toBe(false);

    const base = {
      companyId: 'comp_a',
      templateId: 'commute.morning',
      eventType: 'commute.morning',
      channelPolicy: 'sms_fallback_allowed',
      smsFallbackEnabled: true,
      criticalKind: 'safety' as const,
      hasValidPushToken: false,
      fcmFailed: true,
      dailySmsCount: 0,
      dailySmsCap: 2,
      monthlySpendPaise: 0,
      monthlyBudgetCapPaise: 10_000,
      estimatedCostPaise: 25,
    };
    expect(evaluateSmsFallbackPolicy(base)).toMatchObject({
      allowed: false,
      reason: 'hard_blocked',
    });

    const critical = {
      ...base,
      templateId: 'ride.otp_alert',
      eventType: 'ride.otp_alert',
      criticalKind: 'otp' as const,
    };
    expect(evaluateSmsFallbackPolicy(critical)).toMatchObject({
      allowed: true,
      reason: 'allowed',
      estimatedCostPaise: 25,
    });
    expect(
      evaluateSmsFallbackPolicy({ ...critical, channelPolicy: 'in_app_fcm' }),
    ).toMatchObject({ allowed: false, reason: 'channel_policy' });
    expect(
      evaluateSmsFallbackPolicy({ ...critical, channelPolicy: 'sms_fallback_allowed', smsFallbackEnabled: false }),
    ).toMatchObject({ allowed: false, reason: 'sms_fallback_disabled' });
    expect(
      evaluateSmsFallbackPolicy({ ...critical, criticalKind: 'scheduled_pickup', minutesToScheduledPickup: 15 }),
    ).toMatchObject({ allowed: true, reason: 'allowed' });
    expect(
      evaluateSmsFallbackPolicy({ ...critical, criticalKind: 'scheduled_pickup', minutesToScheduledPickup: 16 }),
    ).toMatchObject({ allowed: false, reason: 'scheduled_too_early' });
    expect(
      evaluateSmsFallbackPolicy({ ...critical, criticalKind: 'other' }),
    ).toMatchObject({ allowed: false, reason: 'not_critical' });

    // Valid FCM token + no FCM failure means no SMS.
    expect(
      evaluateSmsFallbackPolicy({ ...critical, hasValidPushToken: true, fcmFailed: false }),
    ).toMatchObject({ allowed: false, reason: 'fcm_available' });
    expect(
      evaluateSmsFallbackPolicy({ ...critical, hasValidPushToken: true, fcmFailed: true }),
    ).toMatchObject({ allowed: true, reason: 'allowed' });
    expect(
      evaluateSmsFallbackPolicy({ ...critical, dailySmsCount: 2 }),
    ).toMatchObject({ allowed: false, reason: 'daily_cap' });
    expect(
      evaluateSmsFallbackPolicy({ ...critical, monthlySpendPaise: 9_980 }),
    ).toMatchObject({ allowed: false, reason: 'monthly_budget' });
    expect(
      evaluateSmsFallbackPolicy({ ...critical, monthlyBudgetCapPaise: 0 }),
    ).toMatchObject({ allowed: false, reason: 'budget_unavailable' });
  });
});
