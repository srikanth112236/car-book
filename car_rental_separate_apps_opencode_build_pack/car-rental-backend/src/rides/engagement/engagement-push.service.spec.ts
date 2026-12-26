import { createInMemoryModel } from '../rides/ride-test.models';
import { RideEngagementService } from './ride-engagement.service';
import { EngagementPushService } from './engagement-push.service';

const NOW = new Date('2026-12-23T04:15:00.000Z'); // Wed 09:45 IST
const QUIET_NOW = new Date('2026-12-23T16:30:00.000Z'); // 22:00 IST
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  ENGAGEMENT_PUSHES_ENABLED: 'true',
  ENGAGEMENT_SMS_FALLBACK_ENABLED: 'true',
  ENGAGEMENT_DAILY_PUSH_CAP: '2',
  ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS: '60000',
  ENGAGEMENT_SCHEDULER_WINDOW_MINUTES: '5',
  ENGAGEMENT_SMS_DAILY_CAP: '2',
  ENGAGEMENT_SMS_MONTHLY_BUDGET_CAP_PAISE: '50000',
  ENGAGEMENT_SMS_COST_PAISE: '25',
};

function buildHarness(options: { prefs?: Record<string, boolean>; pushResult?: Record<string, any>; dispatcher?: any } = {}) {
  const pushLogs = createInMemoryModel({
    name: 'engagement_push_logs',
    unique: [{ name: 'ux_engagement_push_logs_dedupe_key', fields: ['dedupeKey'] }],
  });
  const muteRules = createInMemoryModel({
    name: 'engagement_mute_rules',
    unique: [
      {
        name: 'ux_engagement_mute_rules_subject_template',
        fields: ['companyId', 'subjectType', 'subjectId', 'templateId'],
      },
    ],
  });
  const templateConfigs = createInMemoryModel({
    name: 'engagement_template_configs',
    unique: [
      {
        name: 'ux_engagement_template_configs_company_template',
        fields: ['companyId', 'templateId'],
      },
    ],
  });
  const inbox = createInMemoryModel({
    name: 'in_app_notifications',
    unique: [{ name: 'ux_in_app_notifications_notification_id', fields: ['notificationId'] }],
  });
  const smsLogs = createInMemoryModel({
    name: 'sms_fallback_logs',
    unique: [{ name: 'ux_sms_fallback_logs_dedupe_key', fields: ['dedupeKey'] }],
  });
  const sentSms: any[] = [];
  const preferences = {
    getMine: jest.fn(async () => ({
      commuteReminders: options.prefs?.commuteReminders !== false,
      offersAndSavings: options.prefs?.offersAndSavings !== false,
      milestoneAlerts: options.prefs?.milestoneAlerts !== false,
    })),
  };
  const rewardsPush = {
    sendToPrincipal: jest.fn(async () => ({
      sent: 1,
      failed: 0,
      devices: 1,
      ...(options.pushResult ?? {}),
    })),
  };
  const realtime = {
    publishCustomer: jest.fn(async () => ({ published: true })),
    publishCaptain: jest.fn(async () => ({ published: true })),
  };
  const messaging = {
    send: jest.fn(async (input: any) => {
      sentSms.push(input);
      return { delivered: true, provider: 'dev-sms', messageId: 'msg_1', devMode: true };
    }),
  };
  const metrics = { inc: jest.fn(() => undefined) };
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new EngagementPushService(
    pushLogs.model as any,
    muteRules.model as any,
    templateConfigs.model as any,
    inbox.model as any,
    smsLogs.model as any,
    preferences as any,
    rewardsPush as any,
    realtime as any,
    messaging as any,
    metrics as any,
    audit as any,
    options.dispatcher as any,
  );
  const feedbackService = new RideEngagementService(
    pushLogs.model as any,
    muteRules.model as any,
    inbox.model as any,
    templateConfigs.model as any,
    smsLogs.model as any,
    audit as any,
  );
  return {
    service,
    feedbackService,
    pushLogs,
    muteRules,
    templateConfigs,
    inbox,
    smsLogs,
    preferences,
    rewardsPush,
    realtime,
    messaging,
    sentSms,
    metrics,
    audit,
  };
}

type Harness = ReturnType<typeof buildHarness>;

describe('EngagementPushService channel router (Phase 3)', () => {
  it('no-ops when the engagement feature flag is disabled', async () => {
    const h = buildHarness();
    const result = await h.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      now: NOW,
      env: { ...ENV, ENGAGEMENT_PUSHES_ENABLED: 'false' },
    });
    expect(result).toMatchObject({ dispatched: false, skipped: 'feature_disabled' });
    expect(h.pushLogs.rows).toHaveLength(0);
    expect(h.inbox.rows).toHaveLength(0);
    expect(h.rewardsPush.sendToPrincipal).not.toHaveBeenCalled();
  });

  it('persists the inbox row, publishes a realtime hint and dispatches FCM for a valid engagement push', async () => {
    const h = buildHarness();
    const result = await h.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      variables: {
        firstName: 'Asha',
        frequentDestination: 'Tech Park',
        vehicleType: 'Auto',
        nearestEtaMins: 4,
        estimatedFare: 85,
        phone: '9876543210',
      },
      phone: '9876543210',
      now: NOW,
      env: ENV,
    });
    expect(result).toMatchObject({
      dispatched: true,
      templateId: 'commute.morning',
      title: 'Heading to Tech Park?',
      body: 'Morning Asha! Heading to Tech Park? A Auto is ~4 mins away (~₹85).',
      deepLink: 'wheelhouse://book?repeat=last',
      dedupeKey: 'cust_a:commute.morning:2026-12-23',
      channel: 'fcm',
      inboxCreated: true,
      fcmSent: 1,
      smsUsed: false,
      actionCategory: 'COMMUTE_SUGGESTION',
    });
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.inbox.rows[0]).toMatchObject({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      category: 'COMMUTE_SUGGESTION',
      title: 'Heading to Tech Park?',
      read: false,
      deepLink: 'wheelhouse://book?repeat=last',
    });
    // Raw phone never stored in inbox or push log metadata.
    expect(JSON.stringify(h.inbox.rows[0])).not.toContain('9876543210');
    expect(JSON.stringify(h.pushLogs.rows[0])).not.toContain('9876543210');
    expect(h.realtime.publishCustomer).toHaveBeenCalledWith(
      'comp_a',
      'cust_a',
      'inbox.updated',
      expect.objectContaining({
        templateId: 'commute.morning',
        category: 'COMMUTE_SUGGESTION',
      }),
      NOW,
    );
    expect(h.rewardsPush.sendToPrincipal).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'customer',
        principalId: 'cust_a',
        event: 'commute.morning',
        title: 'Heading to Tech Park?',
        deepLink: 'wheelhouse://book?repeat=last',
        data: expect.objectContaining({
          actionCategory: 'COMMUTE_SUGGESTION',
          dedupeKey: 'cust_a:commute.morning:2026-12-23',
        }),
      }),
      { skipPreferenceCheck: true },
    );
    expect(h.pushLogs.rows).toHaveLength(1);
    expect(h.pushLogs.rows[0]).toMatchObject({
      templateId: 'commute.morning',
      istDate: '2026-12-23',
      channel: 'fcm',
      status: 'sent',
      deviceCount: 1,
    });
    expect(h.smsLogs.rows).toHaveLength(0);
    expect(h.messaging.send).not.toHaveBeenCalled();
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.engagement.push_dispatched' }),
    );
  });

  it('blocks quiet hours (22:00-07:00 IST) and disabled templates/topics without inbox or FCM send', async () => {
    const quiet = buildHarness();
    const quietResult = await quiet.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      now: QUIET_NOW,
      env: ENV,
    });
    expect(quietResult).toMatchObject({
      dispatched: false,
      skipped: 'quiet_hours',
      templateId: 'commute.morning',
    });
    expect(quiet.inbox.rows).toHaveLength(0);
    expect(quiet.rewardsPush.sendToPrincipal).not.toHaveBeenCalled();
    expect(quiet.pushLogs.rows[0]).toMatchObject({ status: 'skipped', reason: 'quiet_hours' });
    expect(quiet.metrics.inc).toHaveBeenCalledWith(
      'engagement_push_total',
      expect.objectContaining({ result: 'blocked', reason: 'quiet_hours' }),
    );

    const disabled = buildHarness();
    await disabled.templateConfigs.model.create({
      companyId: 'comp_a',
      templateId: 'commute.morning',
      enabled: false,
      smsFallbackEnabled: false,
      channelPolicy: 'in_app_fcm',
    });
    results(disabled, await disabled.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      now: NOW,
      env: ENV,
    }), 'template_disabled');
    expect(disabled.inbox.rows).toHaveLength(0);
    expect(disabled.rewardsPush.sendToPrincipal).not.toHaveBeenCalled();

    const optedOut = buildHarness({ prefs: { commuteReminders: false } });
    results(optedOut, await optedOut.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      now: NOW,
      env: ENV,
    }), 'topic_disabled');
    expect(optedOut.inbox.rows).toHaveLength(0);
    expect(optedOut.rewardsPush.sendToPrincipal).not.toHaveBeenCalled();
  });

  function results(
    h: Harness,
    actual: any,
    reason: string,
  ) {
    expect(actual).toMatchObject({ dispatched: false, skipped: reason });
    expect(h.pushLogs.rows.some((row) => row.status === 'skipped' && row.reason === reason)).toBe(true);
  }

  it('enforces the max 2 engagement pushes/day cap and dedupes replays', async () => {
    const h = buildHarness();
    const first = await h.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      now: NOW,
      env: ENV,
    });
    const replay = await h.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      now: NOW,
      env: ENV,
    });
    expect(first.dispatched).toBe(true);
    expect(replay).toMatchObject({ dispatched: false, skipped: 'duplicate' });
    expect(h.rewardsPush.sendToPrincipal).toHaveBeenCalledTimes(1);
    expect(h.inbox.rows).toHaveLength(1);

    const second = await h.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.evening',
      now: nowAtIst(18, 0), // different template/time/day can send under window; use same istDate below
      env: ENV,
    });
    expect(second.dispatched).toBe(true);

    // Third template same IST day is blocked by the hard cap of 2.
    const third = await h.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'pass.upsell',
      now: NOW,
      env: ENV,
    });
    expect(third).toMatchObject({ dispatched: false, skipped: 'daily_cap' });
    expect(h.rewardsPush.sendToPrincipal).toHaveBeenCalledTimes(2);
    expect(h.pushLogs.rows.filter((row) => row.status === 'sent')).toHaveLength(2);
    expect(h.pushLogs.rows.some((row) => row.status === 'skipped' && row.reason === 'daily_cap')).toBe(true);
  });

  it('suppresses a template while auto-muted after 2 consecutive skip days, then resumes after expiry', async () => {
    const h = buildHarness();
    const day1 = new Date('2026-12-22T04:15:00.000Z');
    const day2 = new Date('2026-12-23T04:15:00.000Z');
    await h.feedbackService.recordFeedback(
      { companyId: 'comp_a', principalType: 'customer', principalId: 'cust_a' } as any,
      { templateId: 'commute.morning', dedupeKey: 'cust_a:commute.morning:2026-12-22', action: 'skipped' },
      { now: day1 },
    );
    await h.feedbackService.recordFeedback(
      { companyId: 'comp_a', principalType: 'customer', principalId: 'cust_a' } as any,
      { templateId: 'commute.morning', dedupeKey: 'cust_a:commute.morning:2026-12-23', action: 'skipped' },
      { now: day2 },
    );
    const muted = await h.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      now: new Date('2026-12-24T04:15:00.000Z'),
      env: ENV,
    });
    expect(muted).toMatchObject({ dispatched: false, skipped: 'auto_muted' });
    expect(muted.mutedUntil).toBe('2026-12-30T04:15:00.000Z');
    expect(h.inbox.rows).toHaveLength(0);
    expect(h.rewardsPush.sendToPrincipal).not.toHaveBeenCalled();

    const afterMute = await h.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      now: new Date('2026-12-30T04:15:00.000Z'),
      env: ENV,
    });
    expect(afterMute.dispatched).toBe(true);
    expect(h.rewardsPush.sendToPrincipal).toHaveBeenCalledTimes(1);
  });

  it('never sends SMS for promo/milestone/discount engagement templates even when FCM fails and smsFallbackEnabled is true', async () => {
    const h = buildHarness({ pushResult: { sent: 0, failed: 1, devices: 1, prunedTokens: 1 } });
    await h.templateConfigs.model.create({
      companyId: 'comp_a',
      templateId: 'discount.reminder',
      enabled: true,
      smsFallbackEnabled: true,
      channelPolicy: 'sms_fallback_allowed',
    });
    const result = await h.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'discount.reminder',
      phone: '9876543210',
      variables: { stampNumber: '1st', discountPct: '5' },
      now: NOW,
      env: ENV,
    });
    expect(result).toMatchObject({
      dispatched: true, // inbox persisted
      channel: 'in_app',
      inboxCreated: true,
      fcmSent: 0,
      fcmFailed: 1,
      prunedTokens: 1,
      smsUsed: false,
      smsBlockedReason: 'hard_blocked',
    });
    expect(h.messaging.send).not.toHaveBeenCalled();
    expect(h.smsLogs.rows).toHaveLength(1);
    expect(h.smsLogs.rows[0]).toMatchObject({
      templateId: 'discount.reminder',
      status: 'blocked',
      reason: 'hard_blocked',
      costPaise: 0,
    });
    expect(h.pushLogs.rows[0].metadata.prunedTokens).toBe(1);
    expect(h.metrics.inc).toHaveBeenCalledWith(
      'engagement_push_pruned_tokens_total',
      { audience: 'customer' },
      1,
    );
  });

  it('dispatches critical OTP SMS fallback only when FCM token missing/failed, with daily cap and monthly budget guards', async () => {
    const fallback = buildHarness({ pushResult: { sent: 0, failed: 0, devices: 0 } });
    const otp = await fallback.service.dispatchCriticalNotification({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      event: 'ride.otp_alert',
      title: 'Your ride OTP',
      body: '123456',
      phone: '9876543210',
      criticalKind: 'otp',
      now: NOW,
      env: ENV,
    });
    expect(otp).toMatchObject({
      dispatched: true,
      channel: 'sms',
      smsUsed: true,
      inboxCreated: false,
    });
    expect(fallback.messaging.send).toHaveBeenCalledTimes(1);
    expect(fallback.messaging.send).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'sms',
        to: '9876543210',
        title: 'Your ride OTP',
        body: '123456',
      }),
    );
    expect(fallback.smsLogs.rows).toHaveLength(1);
    expect(fallback.smsLogs.rows[0]).toMatchObject({
      status: 'sent',
      costPaise: 25,
      eventType: 'ride.otp_alert',
      istDate: '2026-12-23',
      istMonthKey: '2026-12',
    });
    expect(JSON.stringify(fallback.smsLogs.rows[0])).not.toContain('9876543210');

    // Valid FCM token + delivered -> no SMS.
    const delivered = buildHarness({ pushResult: { sent: 1, failed: 0, devices: 1 } });
    const fcmOk = await delivered.service.dispatchCriticalNotification({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      event: 'ride.otp_alert',
      title: 'Your ride OTP',
      body: '123456',
      phone: '9876543210',
      criticalKind: 'otp',
      now: NOW,
      env: ENV,
    });
    expect(fcmOk).toMatchObject({ channel: 'fcm', fcmSent: 1, smsUsed: false });
    expect(delivered.messaging.send).not.toHaveBeenCalled();

    // Token present but FCM failed -> fallback allowed.
    const failedFcm = buildHarness({ pushResult: { sent: 0, failed: 1, devices: 1 } });
    const failedFcmResult = await failedFcm.service.dispatchCriticalNotification({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      event: 'ride.otp_alert',
      title: 'Your ride OTP',
      body: '123456',
      phone: '9876543210',
      criticalKind: 'otp',
      now: NOW,
      env: ENV,
    });
    expect(failedFcmResult.smsUsed).toBe(true);

    // Scheduled pickup <= 15m allowed; 16m blocked.
    const pickupDue = buildHarness({ pushResult: { sent: 0, failed: 0, devices: 0 } });
    const soon = await pickupDue.service.dispatchCriticalNotification({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      event: 'ride.pickup_soon',
      title: 'Pickup soon',
      phone: '9876543210',
      criticalKind: 'scheduled_pickup',
      minutesToScheduledPickup: 10,
      now: NOW,
      env: ENV,
    });
    expect(soon.smsUsed).toBe(true);
    const tooEarly = await pickupDue.service.dispatchCriticalNotification({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_b',
      event: 'ride.pickup_soon',
      title: 'Pickup soon',
      phone: '9876543210',
      criticalKind: 'scheduled_pickup',
      minutesToScheduledPickup: 16,
      now: NOW,
      env: ENV,
    });
    expect(tooEarly).toMatchObject({
      dispatched: false,
      smsUsed: false,
      smsBlockedReason: 'scheduled_too_early',
    });

    // Promo/milestone event is hard-blocked even on the critical path.
    const promo = buildHarness({ pushResult: { sent: 0, failed: 0, devices: 0 } });
    const blocked = await promo.service.dispatchCriticalNotification({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      event: 'discount.reminder',
      templateId: 'discount.reminder',
      title: 'Discount',
      phone: '9876543210',
      criticalKind: 'safety',
      now: NOW,
      env: ENV,
    });
    expect(blocked).toMatchObject({ smsUsed: false, smsBlockedReason: 'hard_blocked' });
    expect(promo.messaging.send).not.toHaveBeenCalled();

    // Daily SMS cap (2 sent already today) blocks fallback.
    const capped = buildHarness({ pushResult: { sent: 0, failed: 0, devices: 0 } });
    for (const idx of [1, 2]) {
      await capped.smsLogs.model.create({
        companyId: 'comp_a',
        subjectType: 'customer',
        subjectId: 'cust_a',
        templateId: 'ride.otp_alert',
        eventType: 'ride.otp_alert',
        dedupeKey: `seed_sms_${idx}:sms`,
        channel: 'sms',
        status: 'sent',
        costPaise: 25,
        istDate: '2026-12-23',
        istMonthKey: '2026-12',
        sentAt: NOW,
      });
    }
    const capResult = await capped.service.dispatchCriticalNotification({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      event: 'ride.otp_alert',
      title: 'Your ride OTP',
      phone: '9876543210',
      criticalKind: 'otp',
      now: NOW,
      env: ENV,
    });
    expect(capResult).toMatchObject({ smsUsed: false, smsBlockedReason: 'daily_cap' });
    expect(capped.messaging.send).not.toHaveBeenCalled();

    // Monthly SMS budget guard blocks fallback.
    const budgeted = buildHarness({ pushResult: { sent: 0, failed: 0, devices: 0 } });
    await budgeted.smsLogs.model.create({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_other',
      templateId: 'ride.otp_alert',
      eventType: 'ride.otp_alert',
      dedupeKey: 'seed_month_sms:sms',
      channel: 'sms',
      status: 'sent',
      costPaise: 49_990,
      istDate: '2026-12-22',
      istMonthKey: '2026-12',
      sentAt: new Date('2026-12-22T04:15:00.000Z'),
    });
    const budgetResult = await budgeted.service.dispatchCriticalNotification({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      event: 'ride.otp_alert',
      title: 'Your ride OTP',
      phone: '9876543210',
      criticalKind: 'otp',
      now: NOW,
      env: ENV,
    });
    expect(budgetResult).toMatchObject({ smsUsed: false, smsBlockedReason: 'monthly_budget' });
    expect(budgeted.messaging.send).not.toHaveBeenCalled();
  });
});

describe('EngagementPushService unified dispatch delegation (Phase 1)', () => {
  function dispatchResult(input: any, overrides: Record<string, any> = {}) {
    return {
      ok: true,
      event: input.event,
      notificationId: input.notificationId ?? 'ntf',
      inboxNotificationId: input.inboxNotificationId ?? input.notificationId,
      inboxCreated: true,
      inboxOk: true,
      push: {
        allowed: true,
        sent: 1,
        failed: 0,
        deduped: 0,
        devices: 1,
        prunedTokens: 0,
      },
      sent: 1,
      failed: 0,
      devices: 1,
      prunedTokens: 0,
      ...overrides,
    };
  }

  it('routes dispatchEngagement through NotificationDispatchService instead of manual inbox/FCM', async () => {
    const dispatcher = {
      dispatch: jest.fn(async (input: any) => dispatchResult(input)),
    };
    const h = buildHarness({ dispatcher });
    const result = await h.service.dispatchEngagement({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      variables: {
        firstName: 'Asha',
        frequentDestination: 'Tech Park',
        vehicleType: 'Auto',
        nearestEtaMins: 4,
        estimatedFare: 85,
        phone: '9876543210',
      },
      phone: '9876543210',
      now: NOW,
      env: ENV,
    });
    expect(result).toMatchObject({
      dispatched: true,
      templateId: 'commute.morning',
      title: 'Heading to Tech Park?',
      deepLink: 'wheelhouse://book?repeat=last',
      dedupeKey: 'cust_a:commute.morning:2026-12-23',
      channel: 'fcm',
      inboxCreated: true,
      fcmSent: 1,
      fcmFailed: 0,
      devices: 1,
      prunedTokens: 0,
      smsUsed: false,
      actionCategory: 'COMMUTE_SUGGESTION',
    });
    expect(dispatcher.dispatch).toHaveBeenCalledTimes(1);
    const call = dispatcher.dispatch.mock.calls[0][0];
    expect(call).toEqual(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'customer',
        principalId: 'cust_a',
        event: 'commute.morning',
        title: 'Heading to Tech Park?',
        deepLink: 'wheelhouse://book?repeat=last',
        dedupeKey: 'cust_a:commute.morning:2026-12-23',
        notificationId: expect.stringMatching(/^inapp_/),
        inboxNotificationId: expect.stringMatching(/^inapp_/),
        templateId: 'commute.morning',
        inboxCategory: 'COMMUTE_SUGGESTION',
        inboxMetadata: { notificationCategory: 'COMMUTE_SUGGESTION' },
        skipPreferenceCheck: true,
        forceInbox: true,
        now: NOW,
        env: ENV,
      }),
    );
    expect(call.notificationId).toBe(call.inboxNotificationId);
    expect(call.data).toEqual(
      expect.objectContaining({
        actionCategory: 'COMMUTE_SUGGESTION',
        dedupeKey: 'cust_a:commute.morning:2026-12-23',
        actions: expect.any(Array),
      }),
    );
    expect(JSON.stringify(call.data)).not.toContain('9876543210');
    // Unified dispatcher owns inbox/FCM; legacy side channels are not used.
    expect(h.rewardsPush.sendToPrincipal).not.toHaveBeenCalled();
    expect(h.realtime.publishCustomer).not.toHaveBeenCalled();
    expect(h.realtime.publishCaptain).not.toHaveBeenCalled();
    expect(h.inbox.rows).toHaveLength(0);
    expect(h.messaging.send).not.toHaveBeenCalled();
    expect(h.pushLogs.rows).toHaveLength(1);
    expect(h.pushLogs.rows[0]).toMatchObject({
      templateId: 'commute.morning',
      istDate: '2026-12-23',
      channel: 'fcm',
      status: 'sent',
      deviceCount: 1,
      inAppNotificationId: call.inboxNotificationId,
    });
  });

  it('routes critical notifications through the dispatcher, honoring persistInbox and SMS fallback', async () => {
    const noInboxDispatcher = {
      dispatch: jest.fn(async (input: any) =>
        dispatchResult(input, {
          ok: false,
          inboxCreated: false,
          inboxOk: false,
          push: {
            allowed: true,
            sent: 0,
            failed: 0,
            deduped: 0,
            devices: 0,
            prunedTokens: 0,
            skipped: 'no_active_device',
          },
          sent: 0,
          devices: 0,
        }),
      ),
    };
    const h = buildHarness({ dispatcher: noInboxDispatcher });
    const otp = await h.service.dispatchCriticalNotification({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      event: 'ride.otp_alert',
      title: 'Your ride OTP',
      body: '123456',
      phone: '9876543210',
      criticalKind: 'otp',
      now: NOW,
      env: ENV,
    });
    expect(otp).toMatchObject({
      dispatched: true,
      channel: 'sms',
      smsUsed: true,
      inboxCreated: false,
      fcmSent: 0,
    });
    const call = noInboxDispatcher.dispatch.mock.calls[0][0];
    expect(call).toEqual(
      expect.objectContaining({
        companyId: 'comp_a',
        audience: 'customer',
        principalId: 'cust_a',
        event: 'ride.otp_alert',
        title: 'Your ride OTP',
        body: '123456',
        dedupeKey: 'cust_a:ride.otp_alert:2026-12-23',
        notificationId: 'cust_a:ride.otp_alert:2026-12-23:push',
        templateId: 'ride.otp_alert',
        skipPreferenceCheck: true,
        disableInbox: true,
        now: NOW,
        env: ENV,
      }),
    );
    expect(call.forceInbox).toBeUndefined();
    expect(call.inboxNotificationId).toBeUndefined();
    expect(JSON.stringify(call)).not.toContain('9876543210');
    expect(h.rewardsPush.sendToPrincipal).not.toHaveBeenCalled();
    expect(h.inbox.rows).toHaveLength(0);
    expect(h.messaging.send).toHaveBeenCalledTimes(1);

    // persistInbox=true keeps the deterministic inbox id + forces the inbox row.
    const withInboxDispatcher = {
      dispatch: jest.fn(async (input: any) =>
        dispatchResult(input, {
          inboxNotificationId: input.inboxNotificationId,
          sent: 2,
          devices: 2,
          push: { allowed: true, sent: 2, failed: 0, deduped: 0, devices: 2, prunedTokens: 0 },
        }),
      ),
    };
    const h2 = buildHarness({ dispatcher: withInboxDispatcher });
    const persisted = await h2.service.dispatchCriticalNotification({
      companyId: 'comp_a',
      subjectType: 'captain',
      subjectId: 'capt_1',
      event: 'ride.new_offer',
      title: 'New ride offer',
      body: 'Pickup 2 km away',
      deepLink: 'wheelhouse-captain://home',
      data: { rideId: 'ride_9', phone: '9876543210' },
      criticalKind: 'other',
      persistInbox: true,
      now: NOW,
      env: ENV,
    });
    expect(persisted).toMatchObject({
      dispatched: true,
      channel: 'fcm',
      smsUsed: false,
      inboxCreated: true,
      fcmSent: 2,
      devices: 2,
    });
    const inboxCall = withInboxDispatcher.dispatch.mock.calls[0][0];
    expect(inboxCall).toEqual(
      expect.objectContaining({
        audience: 'captain',
        principalId: 'capt_1',
        event: 'ride.new_offer',
        notificationId: expect.stringMatching(/^inapp_/),
        inboxNotificationId: expect.stringMatching(/^inapp_/),
        skipPreferenceCheck: true,
        forceInbox: true,
        now: NOW,
      }),
    );
    expect(inboxCall.notificationId).toBe(inboxCall.inboxNotificationId);
    expect(inboxCall.disableInbox).toBeUndefined();
    expect(h2.rewardsPush.sendToPrincipal).not.toHaveBeenCalled();
    expect(h2.inbox.rows).toHaveLength(0);
    expect(h2.messaging.send).not.toHaveBeenCalled();
  });
});

function nowAtIst(hour: number, minute: number): Date {
  return new Date(Date.UTC(2026, 11, 23, hour, minute, 0) - 330 * 60_000);
}
