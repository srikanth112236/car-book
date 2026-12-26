import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { createInMemoryModel } from '../rides/ride-test.models';
import { RideEngagementService } from './ride-engagement.service';

const NOW = new Date('2026-12-23T04:15:00.000Z'); // Wed 09:45 IST
const CUSTOMER_A = { companyId: 'comp_a', principalType: 'customer', principalId: 'cust_a' } as any;
const CAPTAIN_A = { companyId: 'comp_a', principalType: 'captain', principalId: 'rider_a' } as any;

function setup() {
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
  const inbox = createInMemoryModel({
    name: 'in_app_notifications',
    unique: [{ name: 'ux_in_app_notifications_notification_id', fields: ['notificationId'] }],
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
  const smsLogs = createInMemoryModel({
    name: 'sms_fallback_logs',
    unique: [{ name: 'ux_sms_fallback_logs_dedupe_key', fields: ['dedupeKey'] }],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new RideEngagementService(
    pushLogs.model as any,
    muteRules.model as any,
    inbox.model as any,
    templateConfigs.model as any,
    smsLogs.model as any,
    audit as any,
  );
  return { pushLogs, muteRules, inbox, templateConfigs, smsLogs, audit, service };
}

type Harness = ReturnType<typeof setup>;

async function seedInbox(h: Harness, overrides: Record<string, any> = {}) {
  return h.inbox.model.create({
    notificationId: overrides.notificationId ?? `in_app_${Math.random().toString(36).slice(2)}`,
    companyId: 'comp_a',
    subjectType: 'customer',
    subjectId: 'cust_a',
    templateId: 'commute.morning',
    title: 'Heading to Tech Park?',
    body: 'A ride is nearby.',
    deepLink: 'wheelhouse://book?repeat=last',
    data: { repeat: 'last' },
    read: false,
    deliveredAt: NOW,
    createdAt: NOW,
    ...overrides,
  });
}

describe('RideEngagementService (Phase 2 feedback, inbox, admin)', () => {
  it('records feedback idempotently and creates a log row when the push log is absent', async () => {
    const h = setup();
    const first = await h.service.recordFeedback(
      CUSTOMER_A,
      {
        templateId: 'commute.morning',
        dedupeKey: 'cust_a:commute.morning:2026-12-23',
        action: 'opened',
      },
      { now: NOW },
    );
    expect(first).toMatchObject({
      ok: true,
      templateId: 'commute.morning',
      dedupeKey: 'cust_a:commute.morning:2026-12-23',
      action: 'opened',
      logged: true,
      replayed: false,
      muted: false,
      mutedNow: false,
    });
    expect(h.pushLogs.rows).toHaveLength(1);
    expect(h.pushLogs.rows[0]).toMatchObject({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      channel: 'in_app',
      status: 'sent',
      actionTaken: 'opened',
      istDate: '2026-12-23',
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.engagement.feedback_recorded' }),
    );

    const replay = await h.service.recordFeedback(
      CUSTOMER_A,
      {
        templateId: 'commute.morning',
        dedupeKey: 'cust_a:commute.morning:2026-12-23',
        action: 'opened',
      },
      { now: NOW },
    );
    expect(replay.replayed).toBe(true);
    expect(h.pushLogs.rows).toHaveLength(1);

    // Subsequent action updates the same row (opened -> booked).
    const booked = await h.service.recordFeedback(
      CUSTOMER_A,
      {
        templateId: 'commute.morning',
        dedupeKey: 'cust_a:commute.morning:2026-12-23',
        action: 'booked',
      },
      { now: NOW },
    );
    expect(booked).toMatchObject({ action: 'booked', replayed: false });
    expect(h.pushLogs.rows[0].actionTaken).toBe('booked');
    expect(h.pushLogs.rows).toHaveLength(1);
  });

  it('auto-mutes a template for 7 days after skips on two consecutive IST days', async () => {
    const h = setup();
    const day1 = new Date('2026-12-22T04:15:00.000Z'); // Tue 09:45 IST
    const day2 = new Date('2026-12-23T04:15:00.000Z'); // Wed 09:45 IST
    const first = await h.service.recordFeedback(
      CUSTOMER_A,
      { templateId: 'commute.morning', dedupeKey: 'cust_a:commute.morning:2026-12-22', action: 'skipped' },
      { now: day1 },
    );
    expect(first).toMatchObject({ muted: false, mutedNow: false });
    expect(h.muteRules.rows[0]).toMatchObject({
      consecutiveSkipDays: 1,
      lastSkipIstDate: '2026-12-22',
    });

    const second = await h.service.recordFeedback(
      CUSTOMER_A,
      { templateId: 'commute.morning', dedupeKey: 'cust_a:commute.morning:2026-12-23', action: 'skipped' },
      { now: day2 },
    );
    expect(second).toMatchObject({
      muted: true,
      mutedNow: true,
      mutedUntil: '2026-12-30T04:15:00.000Z',
    });
    expect(h.muteRules.rows).toHaveLength(1);
    expect(h.muteRules.rows[0]).toMatchObject({
      consecutiveSkipDays: 2,
      lastSkipIstDate: '2026-12-23',
      reason: 'two_consecutive_skips',
    });
    expect(new Date(h.muteRules.rows[0].mutedUntil).toISOString()).toBe('2026-12-30T04:15:00.000Z');

    // Same-day duplicate skip is idempotent and does not extend/duplicate.
    const sameDay = await h.service.recordFeedback(
      CUSTOMER_A,
      { templateId: 'commute.morning', dedupeKey: 'cust_a:commute.morning:2026-12-23:retry', action: 'skipped' },
      { now: new Date('2026-12-23T05:00:00.000Z') },
    );
    expect(sameDay).toMatchObject({ muted: true, mutedNow: false });
    expect(h.muteRules.rows[0].consecutiveSkipDays).toBe(2);
    expect(new Date(h.muteRules.rows[0].mutedUntil).toISOString()).toBe('2026-12-30T04:15:00.000Z');

    // Non-skip feedback resets skip streak but leaves the active mute window.
    const booked = await h.service.recordFeedback(
      CUSTOMER_A,
      { templateId: 'commute.morning', dedupeKey: 'cust_a:commute.morning:2026-12-23:booked', action: 'booked' },
      { now: day2 },
    );
    expect(booked.muted).toBe(true);
    expect(h.muteRules.rows[0].consecutiveSkipDays).toBe(0);
    expect(h.muteRules.rows[0].lastSkipIstDate).toBeUndefined();
  });

  it('validates feedback input and identity', async () => {
    const h = setup();
    await expect(
      h.service.recordFeedback(
        { companyId: '', principalType: 'customer', principalId: 'cust_a' } as any,
        { templateId: 'commute.morning', dedupeKey: 'dedupe_123', action: 'opened' },
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.recordFeedback(
        CUSTOMER_A,
        { templateId: '', dedupeKey: 'dedupe_123', action: 'opened' },
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.recordFeedback(
        CUSTOMER_A,
        { templateId: 'commute.morning', dedupeKey: 'x', action: 'opened' },
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.recordFeedback(
        CUSTOMER_A,
        { templateId: 'commute.morning', dedupeKey: 'dedupe_123', action: 'dismissed' },
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lists the unified inbox with pagination/unread count, excludes expired and other subjects', async () => {
    const h = setup();
    await seedInbox(h, {
      notificationId: 'n_old',
      createdAt: new Date('2026-12-22T04:00:00.000Z'),
      deliveredAt: new Date('2026-12-22T04:00:00.000Z'),
      read: true,
      readAt: new Date('2026-12-22T05:00:00.000Z'),
    });
    await seedInbox(h, {
      notificationId: 'n_mid',
      createdAt: new Date('2026-12-23T03:00:00.000Z'),
      deliveredAt: new Date('2026-12-23T03:00:00.000Z'),
    });
    await seedInbox(h, {
      notificationId: 'n_new',
      templateId: 'commute.evening',
      createdAt: new Date('2026-12-23T04:00:00.000Z'),
      deliveredAt: new Date('2026-12-23T04:00:00.000Z'),
    });
    await seedInbox(h, {
      notificationId: 'n_expired',
      createdAt: new Date('2026-12-20T04:00:00.000Z'),
      expiresAt: new Date('2026-12-22T04:00:00.000Z'),
    });
    await seedInbox(h, { notificationId: 'n_other_subject', subjectId: 'cust_b' });
    await seedInbox(h, { notificationId: 'n_other_tenant', companyId: 'comp_b' });
    await seedInbox(h, { notificationId: 'n_captain', subjectType: 'captain', subjectId: 'rider_a' });

    const page = await h.service.listInbox(CUSTOMER_A, { page: 1, limit: 2 }, { now: NOW });
    expect(page).toMatchObject({ page: 1, limit: 2, total: 3, unreadCount: 2, hasMore: true });
    expect(page.items.map((item: any) => item.notificationId)).toEqual(['n_new', 'n_mid']);
    expect(page.items[0]).toMatchObject({
      templateId: 'commute.evening',
      title: 'Heading to Tech Park?',
      deepLink: 'wheelhouse://book?repeat=last',
      read: false,
    });
    const page2 = await h.service.listInbox(CUSTOMER_A, { page: 2, limit: 2 }, { now: NOW });
    expect(page2).toMatchObject({ total: 3, hasMore: false });
    expect(page2.items.map((item: any) => item.notificationId)).toEqual(['n_old']);
    expect(page2.items[0]).toMatchObject({ read: true, readAt: '2026-12-22T05:00:00.000Z' });

    // Captain inbox sees only its own row.
    const captainInbox = await h.service.listInbox(CAPTAIN_A, {}, { now: NOW });
    expect(captainInbox.total).toBe(1);
    expect(captainInbox.items[0].notificationId).toBe('n_captain');
  });

  it('marks one/all inbox notifications read idempotently with tenant/subject isolation', async () => {
    const h = setup();
    await seedInbox(h, { notificationId: 'n_1', createdAt: new Date('2026-12-23T03:00:00.000Z') });
    await seedInbox(h, { notificationId: 'n_2', createdAt: new Date('2026-12-23T04:00:00.000Z') });
    await seedInbox(h, { notificationId: 'n_other', subjectId: 'cust_b' });

    const read = await h.service.markInboxRead(CUSTOMER_A, 'n_1', { now: NOW });
    expect(read).toMatchObject({ ok: true, notificationId: 'n_1', read: true, unreadCount: 1 });
    expect(read.readAt).toBe(NOW.toISOString());
    const readAgain = await h.service.markInboxRead(CUSTOMER_A, 'n_1', {
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(readAgain.readAt).toBe(NOW.toISOString());
    expect(readAgain.unreadCount).toBe(1);

    await expect(h.service.markInboxRead(CUSTOMER_A, 'n_other', { now: NOW })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      h.service.markInboxRead({ ...CAPTAIN_A, principalId: 'rider_other' }, 'n_1', { now: NOW }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const all = await h.service.markAllInboxRead(CUSTOMER_A, { now: NOW });
    expect(all).toEqual({ ok: true, updated: 1, unreadCount: 0 });
    expect(h.inbox.rows.filter((row) => row.notificationId === 'n_other')[0].read).toBe(false);
    const after = await h.service.listInbox(CUSTOMER_A, {}, { now: NOW });
    expect(after.unreadCount).toBe(0);
    expect(after.items.every((item: any) => item.read === true)).toBe(true);
  });

  it('lists/updates tenant template configs with defaults and validation', async () => {
    const h = setup();
    const defaults = await h.service.listTemplateConfigs('comp_a');
    expect(defaults).toHaveLength(11);
    const morning = defaults.find((row: any) => row.templateId === 'commute.morning');
    expect(morning).toMatchObject({
      audience: 'customer',
      topic: 'commuteReminders',
      category: 'COMMUTE_SUGGESTION',
      notificationCategory: 'COMMUTE_SUGGESTION',
      enabled: true,
      smsFallbackEnabled: false,
      channelPolicy: 'in_app_fcm',
    });

    const updated = await h.service.updateTemplateConfig(
      'comp_a',
      'commute.morning',
      { enabled: false, channelPolicy: 'fcm_only' },
      { now: NOW, actorId: 'admin_1' },
    );
    expect(updated).toMatchObject({
      templateId: 'commute.morning',
      enabled: false,
      channelPolicy: 'fcm_only',
      smsFallbackEnabled: false,
    });
    expect(h.templateConfigs.rows).toHaveLength(1);
    expect(h.templateConfigs.rows[0]).toMatchObject({
      companyId: 'comp_a',
      templateId: 'commute.morning',
      enabled: false,
      channelPolicy: 'fcm_only',
      updatedBy: 'admin_1',
    });

    // Tenant isolation: another tenant still sees defaults.
    const otherTenant = await h.service.listTemplateConfigs('comp_b');
    expect(otherTenant.find((row: any) => row.templateId === 'commute.morning')).toMatchObject({
      enabled: true,
      channelPolicy: 'in_app_fcm',
    });

    await expect(
      h.service.updateTemplateConfig('comp_a', 'unknown.template', { enabled: false }, { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.updateTemplateConfig('comp_a', 'commute.morning', { enabled: 'no' }, { now: NOW }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.service.updateTemplateConfig(
        'comp_a',
        'commute.morning',
        { channelPolicy: 'sms_only' },
        { now: NOW },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('exposes channel-split metrics and template conversion rates', async () => {
    const h = setup();
    await h.pushLogs.model.create({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      dedupeKey: 'cust_a:commute.morning:2026-12-23',
      istDate: '2026-12-23',
      channel: 'fcm',
      status: 'sent',
      actionTaken: 'opened',
      sentAt: NOW,
      metadata: { prunedTokensCount: 2 },
    });
    await h.pushLogs.model.create({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_b',
      templateId: 'commute.evening',
      dedupeKey: 'cust_b:commute.evening:2026-12-23',
      istDate: '2026-12-23',
      channel: 'in_app',
      status: 'sent',
      actionTaken: 'booked',
      sentAt: NOW,
    });
    await h.pushLogs.model.create({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_c',
      templateId: 'commute.morning',
      dedupeKey: 'cust_c:commute.morning:2026-12-23',
      istDate: '2026-12-23',
      channel: 'in_app',
      status: 'skipped',
      reason: 'daily_cap',
    });
    await h.pushLogs.model.create({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_d',
      templateId: 'commute.morning',
      dedupeKey: 'cust_d:commute.morning:2026-12-23',
      istDate: '2026-12-23',
      channel: 'in_app',
      status: 'skipped',
      reason: 'quiet_hours',
    });
    await h.pushLogs.model.create({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_e',
      templateId: 'commute.morning',
      dedupeKey: 'cust_e:commute.morning:2026-12-23',
      istDate: '2026-12-23',
      channel: 'in_app',
      status: 'skipped',
      reason: 'auto_muted',
    });
    await h.inbox.model.create({
      notificationId: 'inbox_1',
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      title: 'Morning',
      read: false,
      createdAt: NOW,
    });
    await h.inbox.model.create({
      notificationId: 'inbox_2',
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_b',
      templateId: 'commute.evening',
      title: 'Evening',
      read: true,
      createdAt: NOW,
    });
    await h.smsLogs.model.create({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_a',
      templateId: 'ride.scheduled_reminder',
      eventType: 'ride.scheduled_reminder',
      dedupeKey: 'sms_sent_1',
      channel: 'sms',
      status: 'sent',
      costPaise: 25,
      istDate: '2026-12-23',
      istMonthKey: '2026-12',
      sentAt: NOW,
    });
    await h.smsLogs.model.create({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_b',
      templateId: 'commute.morning',
      eventType: 'commute.morning',
      dedupeKey: 'sms_blocked_1',
      channel: 'sms',
      status: 'blocked',
      reason: 'hard_blocked',
      istDate: '2026-12-23',
      istMonthKey: '2026-12',
    });

    const metrics = await h.service.getEngagementMetrics({ companyId: 'comp_a', now: NOW });
    expect(metrics).toMatchObject({
      inAppCount: 2,
      fcmCount: 1,
      smsCount: 1,
      smsBlockedByPolicyCount: 1,
      prunedTokensCount: 2,
      capHits: 1,
      quietHoursBlocks: 1,
      mutedBlocks: 1,
      dailySendCount: 2,
    });
    const morning = metrics.byTemplate.find((row: any) => row.templateId === 'commute.morning');
    expect(morning).toMatchObject({
      sends: 1,
      inApp: 1,
      fcm: 1,
      sms: 0,
      opened: 1,
      booked: 0,
      skipped: 0,
      openRatePct: 100,
      bookingRatePct: 0,
    });
    const evening = metrics.byTemplate.find((row: any) => row.templateId === 'commute.evening');
    expect(evening).toMatchObject({ sends: 1, inApp: 1, fcm: 0, booked: 1, bookingRatePct: 100 });
    const scheduled = metrics.byTemplate.find((row: any) => row.templateId === 'ride.scheduled_reminder');
    expect(scheduled).toMatchObject({ sms: 1 });
    expect(metrics.daily).toEqual([
      { istDate: '2026-12-23', sends: 2, inApp: 2, fcm: 1, sms: 1 },
    ]);
  });
});
