import { createInMemoryModel } from '../rides/rides/ride-test.models';
import { NotificationDispatchService } from './notification-dispatch.service';
import { defaultNotificationPreferences } from './notification-preferences.rules';

const NOW = new Date('2026-12-23T04:15:00.000Z'); // 09:45 IST
const QUIET_NOW = new Date('2026-12-23T17:30:00.000Z'); // 23:00 IST

interface HarnessOptions {
  prefs?: any;
  devices?: any[];
  sendResult?: (payload: any) => Promise<any>;
  pushEnabled?: boolean;
}

function buildHarness(options: HarnessOptions = {}) {
  const inbox = createInMemoryModel({
    name: 'in_app_notifications',
    unique: [{ name: 'ux_in_app_notifications_notification_id', fields: ['notificationId'] }],
  });
  const deliveries = createInMemoryModel({
    name: 'notification_deliveries',
    unique: [
      {
        name: 'ux_notification_deliveries_notification_device_channel',
        fields: ['notificationId', 'deviceId', 'channel'],
      },
    ],
  });
  const personalPrefs = options.prefs ?? defaultNotificationPreferences();
  const preferences = { getMine: jest.fn(async () => personalPrefs) };
  const devices = options.devices ?? [
    {
      _id: 'dev_a',
      deviceId: 'device-android',
      platform: 'android',
      pushToken: 'token-android-1234',
    },
    {
      _id: 'dev_i',
      deviceId: 'device-ios',
      platform: 'ios',
      pushToken: 'token-ios-1234',
    },
  ];
  const pushDevices = {
    listActiveDevices: jest.fn(async () => devices),
    markInvalid: jest.fn(async () => undefined),
  };
  const firebase = {
    isEnabled: jest.fn(() => options.pushEnabled !== false),
    sendToDevice: jest.fn(
      options.sendResult ?? (async () => ({ ok: true, messageId: 'projects/x/messages/1' })),
    ),
  };
  const realtime = { publishSubjectEvent: jest.fn(async () => ({ published: true })) };
  const audit = { write: jest.fn(async () => undefined) };
  const service = new NotificationDispatchService(
    inbox.model as any,
    deliveries.model as any,
    pushDevices as any,
    preferences as any,
    firebase as any,
    realtime as any,
    audit as any,
  );
  return { service, inbox, deliveries, preferences, pushDevices, firebase, realtime, audit };
}

describe('NotificationDispatchService (Phase 1 unified pipeline)', () => {
  it('writes an idempotent inbox row, publishes inbox.updated, sends FCM v1 to active devices and logs deliveries', async () => {
    const h = buildHarness();
    const result = await h.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'ride.booked',
      title: 'Ride booked',
      body: 'Your ride is confirmed.',
      deepLink: 'wheelhouse://ride/ride_1',
      notificationId: 'ntf_ride_booked_1',
      dedupeKey: 'ride:ride_1:booked',
      data: { rideId: 'ride_1' },
      now: NOW,
    });

    expect(result).toMatchObject({
      ok: true,
      event: 'ride.booked',
      notificationId: 'ntf_ride_booked_1',
      inboxNotificationId: 'ntf_ride_booked_1',
      inboxCreated: true,
      inboxOk: true,
      sent: 2,
      failed: 0,
      devices: 2,
      prunedTokens: 0,
      push: { allowed: true, sent: 2, failed: 0, devices: 2, prunedTokens: 0 },
    });
    expect(result.skipped).toBeUndefined();

    expect(h.preferences.getMine).toHaveBeenCalledWith('comp_a', 'customer', 'cust_1');
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.inbox.rows[0]).toMatchObject({
      notificationId: 'ntf_ride_booked_1',
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_1',
      templateId: 'ride.booked',
      eventType: 'ride.booked',
      category: 'rides',
      title: 'Ride booked',
      body: 'Your ride is confirmed.',
      deepLink: 'wheelhouse://ride/ride_1',
      data: { rideId: 'ride_1' },
      read: false,
      metadata: { dedupeKey: 'ride:ride_1:booked', source: 'notification_dispatch' },
    });
    expect(h.realtime.publishSubjectEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        role: 'customer',
        subjectId: 'cust_1',
        event: 'inbox.updated',
        data: expect.objectContaining({
          notificationId: 'ntf_ride_booked_1',
          templateId: 'ride.booked',
          category: 'rides',
          dedupeKey: 'ride:ride_1:booked',
          asOf: NOW.toISOString(),
        }),
        now: NOW,
      }),
    );

    expect(h.pushDevices.listActiveDevices).toHaveBeenCalledWith('comp_a', 'customer', 'cust_1');
    expect(h.firebase.sendToDevice).toHaveBeenCalledTimes(2);
    const payloads = h.firebase.sendToDevice.mock.calls.map((call: any[]) => call[0]);
    expect(payloads).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          token: 'token-android-1234',
          platform: 'android',
          notificationId: 'ntf_ride_booked_1',
          event: 'ride.booked',
          title: 'Ride booked',
          body: 'Your ride is confirmed.',
          deepLink: 'wheelhouse://ride/ride_1',
          data: { rideId: 'ride_1' },
          collapseKey: 'notif:comp_a:customer:ntf_ride_booked_1',
          ttlSec: 3600,
        }),
        expect.objectContaining({
          token: 'token-ios-1234',
          platform: 'ios',
          notificationId: 'ntf_ride_booked_1',
          event: 'ride.booked',
        }),
      ]),
    );

    const pushRows = h.deliveries.rows.filter((row) => row.channel === 'push');
    expect(pushRows).toHaveLength(2);
    for (const row of pushRows) {
      expect(row).toMatchObject({
        notificationId: 'ntf_ride_booked_1',
        event: 'ride.booked',
        companyId: 'comp_a',
        audience: 'customer',
        principalId: 'cust_1',
        status: 'sent',
        provider: 'fcm_v1',
        providerMessageId: 'projects/x/messages/1',
        attempts: 1,
      });
    }
    expect(pushRows.map((row) => row.platform).sort()).toEqual(['android', 'ios']);
    expect(pushRows.map((row) => row.deviceId).sort()).toEqual(['device-android', 'device-ios']);
    const inboxDelivery = h.deliveries.rows.find((row) => row.channel === 'inbox');
    expect(inboxDelivery).toMatchObject({
      notificationId: 'ntf_ride_booked_1',
      deviceId: 'inbox',
      status: 'sent',
      attempts: 1,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        action: 'notifications.dispatch',
        entityId: 'ntf_ride_booked_1',
      }),
    );
  });

  it('skips on topic opt-out and when both channels are muted without touching devices or push', async () => {
    const topicOff = defaultNotificationPreferences();
    topicOff.offersAndSavings = false;
    const topicHarness = buildHarness({ prefs: topicOff });
    const topicResult = await topicHarness.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'discount.reminder',
      title: 'Your ride discount is ready',
      now: NOW,
    });
    expect(topicResult).toMatchObject({
      ok: false,
      skipped: 'topic_disabled',
      inboxCreated: false,
      inboxOk: false,
      sent: 0,
      failed: 0,
      devices: 0,
      push: { allowed: false, skipped: 'topic_disabled' },
    });
    expect(topicHarness.inbox.rows).toHaveLength(0);
    expect(topicHarness.deliveries.rows).toHaveLength(0);
    expect(topicHarness.pushDevices.listActiveDevices).not.toHaveBeenCalled();
    expect(topicHarness.firebase.sendToDevice).not.toHaveBeenCalled();
    expect(topicHarness.audit.write).not.toHaveBeenCalled();

    const bothMuted = defaultNotificationPreferences();
    bothMuted.categories.rewards = { push: false, inApp: false };
    const mutedHarness = buildHarness({ prefs: bothMuted });
    const mutedResult = await mutedHarness.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'discount.reminder',
      title: 'Your ride discount is ready',
      now: NOW,
    });
    expect(mutedResult).toMatchObject({
      ok: false,
      skipped: 'category_push_disabled',
      inboxCreated: false,
      push: { allowed: false, skipped: 'category_push_disabled' },
    });
    expect(mutedHarness.inbox.rows).toHaveLength(0);
    expect(mutedHarness.firebase.sendToDevice).not.toHaveBeenCalled();
  });

  it('still writes the inbox row and skips push when only the push channel is muted', async () => {
    const pushMuted = defaultNotificationPreferences();
    pushMuted.categories.rewards.push = false;
    const h = buildHarness({ prefs: pushMuted });
    const result = await h.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'discount.reminder',
      title: 'Your ride discount is ready',
      deepLink: 'wheelhouse://rewards',
      now: NOW,
    });
    expect(result).toMatchObject({
      ok: true,
      inboxCreated: true,
      inboxOk: true,
      sent: 0,
      failed: 0,
      devices: 0,
      push: { allowed: false, sent: 0, failed: 0, devices: 0, skipped: 'category_push_disabled' },
    });
    expect(result.skipped).toBeUndefined();
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.pushDevices.listActiveDevices).not.toHaveBeenCalled();
    expect(h.firebase.sendToDevice).not.toHaveBeenCalled();
    expect(h.deliveries.rows.some((row) => row.channel === 'inbox' && row.status === 'sent')).toBe(true);
  });

  it('respects quiet hours for non-critical categories while critical ride alerts still push', async () => {
    const quiet = defaultNotificationPreferences();
    quiet.quietHours = { enabled: true, start: '22:00', end: '07:00' };
    const h = buildHarness({ prefs: quiet });
    const reward = await h.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'discount.reminder',
      title: 'Your ride discount is ready',
      now: QUIET_NOW,
    });
    expect(reward).toMatchObject({
      ok: true,
      inboxCreated: true,
      sent: 0,
      devices: 0,
      push: { allowed: false, skipped: 'quiet_hours' },
    });
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.pushDevices.listActiveDevices).not.toHaveBeenCalled();
    expect(h.firebase.sendToDevice).not.toHaveBeenCalled();

    // Critical ride alert (rides category) bypasses quiet hours.
    const critical = await h.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'ride.driver_arrived',
      title: 'Your pilot has arrived',
      body: 'Tap to view ride details.',
      deepLink: 'wheelhouse://ride/ride_1',
      notificationId: 'ntf_arrived_1',
      now: QUIET_NOW,
    });
    expect(critical).toMatchObject({
      ok: true,
      inboxCreated: true,
      sent: 2,
      failed: 0,
      devices: 2,
    });
    expect(h.inbox.rows).toHaveLength(2);
    expect(h.firebase.sendToDevice).toHaveBeenCalledTimes(2);
    expect(h.firebase.sendToDevice).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'ride.driver_arrived',
        priority: 'critical',
        notificationId: 'ntf_arrived_1',
      }),
    );
  });

  it('honors skipPreferenceCheck for callers that already enforced their own guards', async () => {
    const prefs = defaultNotificationPreferences();
    prefs.offersAndSavings = false;
    prefs.quietHours = { enabled: true, start: '22:00', end: '07:00' };
    const h = buildHarness({ prefs });
    const result = await h.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'discount.reminder',
      title: 'Your ride discount is ready',
      notificationId: 'ntf_skip_gate',
      skipPreferenceCheck: true,
      now: QUIET_NOW,
    });
    expect(result).toMatchObject({
      ok: true,
      inboxCreated: true,
      sent: 2,
      failed: 0,
      devices: 2,
    });
    expect(h.preferences.getMine).not.toHaveBeenCalled();
    expect(h.firebase.sendToDevice).toHaveBeenCalledTimes(2);
  });

  it('dedupes inbox and per-device push deliveries for the same notification id', async () => {
    const h = buildHarness({
      devices: [
        {
          _id: 'dev_a',
          deviceId: 'device-android',
          platform: 'android',
          pushToken: 'token-android-1234',
        },
      ],
    });
    const input = {
      companyId: 'comp_a',
      audience: 'customer' as const,
      principalId: 'cust_1',
      event: 'ride.booked',
      title: 'Ride booked',
      body: 'Your ride is confirmed.',
      deepLink: 'wheelhouse://ride/ride_1',
      notificationId: 'ntf_dedupe_1',
      dedupeKey: 'ride:ride_1:booked',
      now: NOW,
    };
    const first = await h.service.dispatch(input);
    const replay = await h.service.dispatch(input);
    expect(first).toMatchObject({
      ok: true,
      inboxCreated: true,
      inboxOk: true,
      sent: 1,
      failed: 0,
      devices: 1,
      push: { sent: 1, failed: 0, deduped: 0 },
    });
    expect(replay).toMatchObject({
      ok: true,
      inboxCreated: false,
      inboxOk: true,
      sent: 0,
      failed: 0,
      devices: 1,
      push: { sent: 0, failed: 0, deduped: 1 },
    });
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.firebase.sendToDevice).toHaveBeenCalledTimes(1);
    expect(h.realtime.publishSubjectEvent).toHaveBeenCalledTimes(1);
    expect(h.deliveries.rows.filter((row) => row.channel === 'push')).toHaveLength(1);
  });

  it('prunes invalid tokens, records dead deliveries and prunes via PushDevicesService', async () => {
    const h = buildHarness({
      devices: [
        {
          _id: 'dev_bad',
          deviceId: 'device-bad',
          platform: 'android',
          pushToken: 'bad-token-1234',
        },
        {
          _id: 'dev_good',
          deviceId: 'device-good',
          platform: 'ios',
          pushToken: 'good-token-1234',
        },
      ],
      sendResult: async (payload: any) =>
        payload.token === 'bad-token-1234'
          ? {
              ok: false,
              errorCode: 'messaging/registration-token-not-registered',
              invalidToken: true,
              retryable: false,
            }
          : { ok: true, messageId: 'projects/x/messages/good' },
    });
    const result = await h.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'ride.booked',
      title: 'Ride booked',
      notificationId: 'ntf_prune_1',
      now: NOW,
    });
    expect(result).toMatchObject({
      ok: true,
      inboxCreated: true,
      sent: 1,
      failed: 1,
      devices: 2,
      prunedTokens: 1,
      push: { sent: 1, failed: 1, devices: 2, prunedTokens: 1 },
    });
    expect(h.pushDevices.markInvalid).toHaveBeenCalledWith(
      'dev_bad',
      'messaging/registration-token-not-registered',
      NOW,
    );
    const deadRow = h.deliveries.rows.find(
      (row) => row.deviceId === 'device-bad' && row.channel === 'push',
    );
    expect(deadRow).toMatchObject({
      status: 'dead',
      errorCode: 'messaging/registration-token-not-registered',
      provider: 'fcm_v1',
      attempts: 1,
    });
    const sentRow = h.deliveries.rows.find(
      (row) => row.deviceId === 'device-good' && row.channel === 'push',
    );
    expect(sentRow).toMatchObject({
      status: 'sent',
      providerMessageId: 'projects/x/messages/good',
      attempts: 1,
    });
  });

  it('skips push cleanly when FCM is unavailable or there is no active device', async () => {
    const unavailable = buildHarness({
      devices: [
        {
          _id: 'dev_a',
          deviceId: 'device-android',
          platform: 'android',
          pushToken: 'token-android-1234',
        },
      ],
      sendResult: async () => ({
        ok: false,
        skipped: true,
        errorCode: 'PROVIDER_UNAVAILABLE',
      }),
    });
    const unavailableResult = await unavailable.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'ride.booked',
      title: 'Ride booked',
      notificationId: 'ntf_unavailable',
      now: NOW,
    });
    expect(unavailableResult).toMatchObject({
      ok: true,
      inboxCreated: true,
      sent: 0,
      failed: 0,
      devices: 1,
      push: { sent: 0, failed: 0, devices: 1, skipped: 'provider_unavailable' },
    });
    const skippedRow = unavailable.deliveries.rows.find(
      (row) => row.channel === 'push' && row.deviceId === 'device-android',
    );
    expect(skippedRow).toMatchObject({
      status: 'skipped',
      provider: 'fcm_v1_unavailable',
      errorCode: 'PROVIDER_UNAVAILABLE',
    });

    const noDevices = buildHarness({ devices: [] });
    const noDeviceResult = await noDevices.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'ride.booked',
      title: 'Ride booked',
      notificationId: 'ntf_no_device',
      now: NOW,
    });
    expect(noDeviceResult).toMatchObject({
      ok: true,
      inboxCreated: true,
      sent: 0,
      failed: 0,
      devices: 0,
      push: { sent: 0, failed: 0, devices: 0, skipped: 'no_active_device' },
    });
    expect(noDevices.firebase.sendToDevice).not.toHaveBeenCalled();
    expect(noDevices.deliveries.rows.filter((row) => row.channel === 'push')).toHaveLength(0);
  });

  it('skips push when RIDES_PUSH_ENABLED is off but still writes the inbox row', async () => {
    const h = buildHarness({ pushEnabled: false });
    const result = await h.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'ride.booked',
      title: 'Ride booked',
      notificationId: 'ntf_push_off',
      now: NOW,
    });
    expect(result).toMatchObject({
      ok: true,
      inboxCreated: true,
      inboxOk: true,
      sent: 0,
      failed: 0,
      devices: 0,
      push: { allowed: false, sent: 0, failed: 0, devices: 0, skipped: 'push_disabled' },
    });
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.pushDevices.listActiveDevices).not.toHaveBeenCalled();
    expect(h.firebase.sendToDevice).not.toHaveBeenCalled();
  });

  it('renders catalog title/body/deep links from data placeholders when callers omit copy', async () => {
    const h = buildHarness();
    const rating = await h.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_1',
      event: 'rating.requested',
      data: { rideId: 'rd_9' },
      now: NOW,
    });
    expect(rating.ok).toBe(true);
    expect(h.inbox.rows.find((row) => row.notificationId === rating.notificationId)).toMatchObject({
      templateId: 'rating.requested',
      title: expect.any(String),
      deepLink: 'wheelhouse://ride/rd_9/receipt',
      data: { rideId: 'rd_9' },
    });
    expect(h.firebase.sendToDevice).toHaveBeenCalledWith(
      expect.objectContaining({
        deepLink: 'wheelhouse://ride/rd_9/receipt',
        title: expect.not.stringMatching(/[{}]/),
        body: expect.not.stringMatching(/[{}]/),
      }),
    );

    const referral = await h.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: 'cust_2',
      event: 'referral.rewarded',
      data: { referralId: 'ref_1', code: 'KWQ123' },
      now: NOW,
    });
    expect(h.firebase.sendToDevice).toHaveBeenCalledWith(
      expect.objectContaining({
        deepLink: 'wheelhouse://invite?code=KWQ123',
        event: 'referral.rewarded',
      }),
    );
    expect(referral.ok).toBe(true);
  });

  it('returns invalid_input without side effects when required fields are missing', async () => {
    const h = buildHarness();
    const result = await h.service.dispatch({
      companyId: 'comp_a',
      audience: 'customer',
      principalId: '',
      event: 'ride.booked',
      title: 'Ride booked',
      now: NOW,
    });
    expect(result).toMatchObject({
      ok: false,
      skipped: 'invalid_input',
      sent: 0,
      failed: 0,
      devices: 0,
      inboxCreated: false,
    });
    expect(h.inbox.rows).toHaveLength(0);
    expect(h.preferences.getMine).not.toHaveBeenCalled();
    expect(h.firebase.sendToDevice).not.toHaveBeenCalled();
  });
});
