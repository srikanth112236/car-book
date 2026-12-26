import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import { defaultNotificationPreferences } from '../../push/notification-preferences.rules';
import { createInMemoryModel } from '../rides/ride-test.models';
import {
  NotificationDailySchedulerService,
  resolveDailyNotificationPolicy,
} from './notification-daily-scheduler.service';

const DAY_MS = 86_400_000;

function ist(day: number, hour: number, minute: number = 0, month: number = 12): Date {
  return new Date(Date.UTC(2026, month - 1, day, hour, minute, 0) - 330 * 60_000);
}

const ENABLED_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  ENGAGEMENT_PUSHES_ENABLED: 'true',
  NOTIFICATION_DAILY_PUSHES_ENABLED: 'true',
  ENGAGEMENT_SCHEDULER_WINDOW_MINUTES: '5',
};

interface HarnessOptions {
  prefs?: any;
  devices?: any[];
}

function buildHarness(options: HarnessOptions = {}) {
  const rides = createInMemoryModel({ name: 'rides' });
  const passes = createInMemoryModel({ name: 'customer_passes' });
  const discountUsages = createInMemoryModel({ name: 'customer_discount_usages' });
  const availabilities = createInMemoryModel({ name: 'rideravailability' });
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
  const prefs = options.prefs ?? defaultNotificationPreferences();
  const preferences = { getMine: jest.fn(async () => prefs) };
  const devices = options.devices ?? [
    {
      _id: 'dev_1',
      deviceId: 'device-1',
      platform: 'android',
      pushToken: 'token-1',
    },
  ];
  const pushDevices = {
    listActiveDevices: jest.fn(async () => devices),
    markInvalid: jest.fn(async () => undefined),
  };
  const firebase = {
    isEnabled: jest.fn(() => true),
    sendToDevice: jest.fn(async () => ({ ok: true, messageId: 'projects/x/messages/1' })),
  };
  const realtime = { publishSubjectEvent: jest.fn(async () => ({ published: true })) };
  const audit = { write: jest.fn(async () => undefined) };
  const dispatcher = new NotificationDispatchService(
    inbox.model as any,
    deliveries.model as any,
    pushDevices as any,
    preferences as any,
    firebase as any,
    realtime as any,
    audit as any,
  );
  const scheduler = new NotificationDailySchedulerService(
    rides.model as any,
    passes.model as any,
    discountUsages.model as any,
    availabilities.model as any,
    dispatcher,
  );
  return {
    scheduler,
    dispatcher,
    rides,
    passes,
    discountUsages,
    availabilities,
    inbox,
    deliveries,
    preferences,
    pushDevices,
    firebase,
    realtime,
  };
}

type Harness = ReturnType<typeof buildHarness>;

async function seedCompletedRide(
  h: Harness,
  input: {
    rideId: string;
    customerId?: string;
    riderId?: string;
    at: Date;
    zoneId?: string;
    farePaise?: number;
    savedPaise?: number;
  },
) {
  return h.rides.model.create({
    rideId: input.rideId,
    companyId: 'comp_a',
    ...(input.customerId ? { customerId: input.customerId } : {}),
    ...(input.riderId ? { assignment: { riderId: input.riderId } } : {}),
    zoneId: input.zoneId ?? 'zone_a',
    status: 'completed',
    fareSnapshot: { totalChargePaise: input.farePaise ?? 10_000 },
    discountAppliedPaise: input.savedPaise ?? 0,
    completedAt: input.at,
    createdAt: input.at,
  });
}

describe('NotificationDailySchedulerService (Phase 5 cadence)', () => {
  it('sends critical payment pending reminders in bounded slots even during quiet hours and dedupes replays', async () => {
    const h = buildHarness();
    const now = ist(29, 23, 30); // 23:30 IST, inside quiet hours
    await h.rides.model.create({
      rideId: 'rd_pay',
      companyId: 'comp_a',
      customerId: 'cust_pay',
      zoneId: 'zone_a',
      status: 'payment_pending',
      paymentPendingAt: new Date(now.getTime() - 12 * 60_000),
      createdAt: new Date(now.getTime() - 40 * 60_000),
    });
    // Idle below the 10-minute threshold must not remind.
    await h.rides.model.create({
      rideId: 'rd_fresh',
      companyId: 'comp_a',
      customerId: 'cust_fresh',
      zoneId: 'zone_a',
      status: 'payment_pending',
      paymentPendingAt: new Date(now.getTime() - 4 * 60_000),
      createdAt: new Date(now.getTime() - 4 * 60_000),
    });

    const first = await h.scheduler.runTick(now, ENABLED_ENV);
    expect(first).toMatchObject({
      attempted: 1,
      dispatched: 1,
      skipped: 0,
      byEvent: { 'payment.pending_reminder': 1 },
    });
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.inbox.rows[0]).toMatchObject({
      companyId: 'comp_a',
      subjectType: 'customer',
      subjectId: 'cust_pay',
      templateId: 'payment.pending_reminder',
      eventType: 'payment.pending_reminder',
      category: 'rides',
      title: 'Payment pending',
      deepLink: 'wheelhouse://ride/rd_pay/payment',
      data: { rideId: 'rd_pay', slot: 1 },
      read: false,
      metadata: {
        dedupeKey: 'payment:rd_pay:pending_reminder:1',
        source: 'notification_dispatch',
      },
    });

    // Same slot replay: inbox + push dedupe, no second row/push.
    const replay = await h.scheduler.runTick(new Date(now.getTime() + 30_000), ENABLED_ENV);
    expect(replay).toMatchObject({ attempted: 1, dispatched: 0, skipped: 1 });
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.firebase.sendToDevice).toHaveBeenCalledTimes(1);

    // 30 minutes later the next slot fires as a new notification (and the
    // previously fresh ride crosses the 10-minute threshold into slot 1).
    const nextSlot = await h.scheduler.runTick(new Date(now.getTime() + 31 * 60_000), ENABLED_ENV);
    expect(nextSlot).toMatchObject({
      attempted: 2,
      dispatched: 2,
      skipped: 0,
      byEvent: { 'payment.pending_reminder': 2 },
    });
    expect(h.inbox.rows).toHaveLength(3);
    const secondSlotRow = h.inbox.rows.find(
      (row) => row.metadata?.dedupeKey === 'payment:rd_pay:pending_reminder:2',
    );
    expect(secondSlotRow).toMatchObject({
      subjectId: 'cust_pay',
      data: { rideId: 'rd_pay', slot: 2 },
    });
  });

  it('sends pass and monthly discount expiry digests in the 10:00 IST window with deterministic dedupe', async () => {
    const h = buildHarness();
    const now = ist(29, 10, 1); // 10:01 IST; 3 days before IST month end
    await h.passes.model.create({
      passId: 'pass_1',
      companyId: 'comp_a',
      customerId: 'cust_pass',
      status: 'active',
      isActive: true,
      periodStart: new Date(now.getTime() - 27 * DAY_MS),
      periodEnd: new Date(now.getTime() + 2 * DAY_MS + 60 * 60_000), // 49h -> 3 days left
    });
    await h.discountUsages.model.create({
      companyId: 'comp_a',
      customerId: 'cust_disc',
      monthKey: '2026-12',
      entries: [
        {
          discountId: 'disc_old',
          rideId: 'rd_old',
          status: 'reversed',
        },
        {
          discountId: 'disc_1',
          rideId: 'rd_1',
          status: 'applied',
        },
      ],
    });

    const result = await h.scheduler.runTick(now, ENABLED_ENV);
    expect(result).toMatchObject({
      attempted: 2,
      dispatched: 2,
      skipped: 0,
      byEvent: { 'pass.expiring': 1, 'discount.expiring': 1 },
    });
    expect(h.inbox.rows).toHaveLength(2);
    const passRow = h.inbox.rows.find((row) => row.templateId === 'pass.expiring');
    expect(passRow).toMatchObject({
      subjectId: 'cust_pass',
      category: 'rewards',
      title: 'Kwiqdo Pass expiring soon',
      deepLink: 'wheelhouse://pass',
      data: {
        passId: 'pass_1',
        daysLeft: 3,
        periodEnd: new Date(now.getTime() + 2 * DAY_MS + 60 * 60_000).toISOString(),
      },
      metadata: { dedupeKey: 'pass:pass_1:expiring:3d' },
    });
    const discountRow = h.inbox.rows.find((row) => row.templateId === 'discount.expiring');
    expect(discountRow).toMatchObject({
      subjectId: 'cust_disc',
      category: 'rewards',
      title: 'Discount expiring soon',
      deepLink: 'wheelhouse://rewards',
      data: {
        couponId: 'disc_1',
        daysLeft: 3,
        validUntil: '2026-12-31T18:30:00.000Z', // 2027-01-01 00:00 IST
      },
      metadata: { dedupeKey: 'discount:disc_1:expiring:2026-12-31T18:30:00.000Z' },
    });

    // Same-day replay inside the window dedupes both rows.
    const replay = await h.scheduler.runTick(ist(29, 10, 2), ENABLED_ENV);
    expect(replay).toMatchObject({ attempted: 2, dispatched: 0, skipped: 2 });
    expect(h.inbox.rows).toHaveLength(2);

    // Outside the 10:00 window no new expiry attempts are made.
    const later = await h.scheduler.runTick(ist(29, 11, 0), ENABLED_ENV);
    expect(later).toMatchObject({ attempted: 0, dispatched: 0, skipped: 0 });
  });

  it('honours topic opt-outs for expiry digests via the unified preferences gate', async () => {
    const prefs = defaultNotificationPreferences();
    prefs.offersAndSavings = false;
    const h = buildHarness({ prefs });
    const now = ist(29, 10, 1);
    await h.passes.model.create({
      passId: 'pass_1',
      companyId: 'comp_a',
      customerId: 'cust_pass',
      isActive: true,
      status: 'active',
      periodEnd: new Date(now.getTime() + 2 * DAY_MS),
    });
    await h.discountUsages.model.create({
      companyId: 'comp_a',
      customerId: 'cust_disc',
      monthKey: '2026-12',
      entries: [{ discountId: 'disc_1', rideId: 'rd_1', status: 'applied' }],
    });

    const result = await h.scheduler.runTick(now, ENABLED_ENV);
    expect(result).toMatchObject({ attempted: 2, dispatched: 0, skipped: 2 });
    expect(h.inbox.rows).toHaveLength(0);
    expect(h.firebase.sendToDevice).not.toHaveBeenCalled();
  });

  it('nudges customers whose daily streak is at risk at 18:00 IST only', async () => {
    const h = buildHarness();
    // Yesterday in IST: Dec 28.
    await seedCompletedRide(h, {
      rideId: 'rd_y',
      customerId: 'cust_streak',
      at: ist(28, 12, 0),
    });
    // Already rode today: no nudge.
    await seedCompletedRide(h, {
      rideId: 'rd_done_y',
      customerId: 'cust_done',
      at: ist(28, 12, 0),
    });
    await seedCompletedRide(h, {
      rideId: 'rd_done_t',
      customerId: 'cust_done',
      at: ist(29, 9, 0),
    });

    // Before the 18:00 window nothing fires.
    const early = await h.scheduler.runTick(ist(29, 17, 55), ENABLED_ENV);
    expect(early).toMatchObject({ attempted: 0, dispatched: 0, skipped: 0 });

    const result = await h.scheduler.runTick(ist(29, 18, 1), ENABLED_ENV);
    expect(result).toMatchObject({
      attempted: 1,
      dispatched: 1,
      skipped: 0,
      byEvent: { 'streak.at_risk': 1 },
    });
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.inbox.rows[0]).toMatchObject({
      subjectId: 'cust_streak',
      templateId: 'streak.at_risk',
      category: 'rewards',
      title: 'Keep your streak alive',
      deepLink: 'wheelhouse://rewards',
      data: { istDate: '2026-12-29' },
      metadata: { dedupeKey: 'streak:2026-12-29:at_risk' },
    });

    const replay = await h.scheduler.runTick(ist(29, 18, 2), ENABLED_ENV);
    expect(replay).toMatchObject({ attempted: 1, dispatched: 0, skipped: 1 });
    expect(h.inbox.rows).toHaveLength(1);
  });

  it('nudges customers when a repeat favourite captain is free nearby and they have not ridden today', async () => {
    const h = buildHarness();
    const now = ist(29, 12, 0);
    await seedCompletedRide(h, {
      rideId: 'rd_f1',
      customerId: 'cust_fav',
      riderId: 'rider_fav',
      at: ist(20, 10, 0),
    });
    await seedCompletedRide(h, {
      rideId: 'rd_f2',
      customerId: 'cust_fav',
      riderId: 'rider_fav',
      at: ist(23, 10, 0),
    });
    await h.availabilities.model.create({
      companyId: 'comp_a',
      riderId: 'rider_fav',
      status: 'ONLINE',
      acceptingJobs: true,
      stale: false,
    });

    // Same favourite two rides but an offline captain: no nudge.
    await seedCompletedRide(h, {
      rideId: 'rd_o1',
      customerId: 'cust_off',
      riderId: 'rider_off',
      at: ist(20, 10, 0),
    });
    await seedCompletedRide(h, {
      rideId: 'rd_o2',
      customerId: 'cust_off',
      riderId: 'rider_off',
      at: ist(23, 10, 0),
    });
    await h.availabilities.model.create({
      companyId: 'comp_a',
      riderId: 'rider_off',
      status: 'OFFLINE',
      stale: false,
    });

    // Repeat customer who already rode today: no nudge.
    await seedCompletedRide(h, {
      rideId: 'rd_t1',
      customerId: 'cust_rode',
      riderId: 'rider_fav',
      at: ist(20, 10, 0),
    });
    await seedCompletedRide(h, {
      rideId: 'rd_t2',
      customerId: 'cust_rode',
      riderId: 'rider_fav',
      at: ist(23, 10, 0),
    });
    await seedCompletedRide(h, {
      rideId: 'rd_t3',
      customerId: 'cust_rode',
      riderId: 'rider_other',
      at: ist(29, 9, 0),
    });

    const result = await h.scheduler.runTick(now, ENABLED_ENV);
    expect(result).toMatchObject({
      attempted: 1,
      dispatched: 1,
      skipped: 0,
      byEvent: { 'favorite_captain.nearby': 1 },
    });
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.inbox.rows[0]).toMatchObject({
      subjectId: 'cust_fav',
      templateId: 'favorite_captain.nearby',
      title: 'Your favourite pilot is nearby',
      deepLink: 'wheelhouse://book?repeat=last&captainId=rider_fav',
      data: { captainId: 'rider_fav', istDate: '2026-12-29' },
      metadata: { dedupeKey: 'favorite_captain:rider_fav:2026-12-29' },
    });
  });

  it('sends Monday weekly recaps for customers and captains from the previous IST week', async () => {
    const h = buildHarness();
    // Previous week: Mon Dec 21 - Sun Dec 27 2026 (Mon Dec 28 09:01 IST tick).
    await seedCompletedRide(h, {
      rideId: 'rd_week_1',
      customerId: 'cust_week',
      riderId: 'rider_week',
      at: ist(22, 12, 0),
      farePaise: 12_000,
      savedPaise: 1_500,
    });
    // Current-week ride must not trigger a recap for another customer.
    await seedCompletedRide(h, {
      rideId: 'rd_this_week',
      customerId: 'cust_current',
      riderId: 'rider_current',
      at: ist(28, 8, 30),
      farePaise: 9_000,
    });

    const result = await h.scheduler.runTick(ist(28, 9, 1), ENABLED_ENV);
    expect(result).toMatchObject({
      attempted: 2,
      dispatched: 2,
      skipped: 0,
      byEvent: { 'rewards.weekly_recap': 1, 'captain.weekly_recap': 1 },
    });
    expect(h.inbox.rows).toHaveLength(2);
    const customerRecap = h.inbox.rows.find((row) => row.templateId === 'rewards.weekly_recap');
    expect(customerRecap).toMatchObject({
      subjectType: 'customer',
      subjectId: 'cust_week',
      category: 'rewards',
      title: 'Your weekly ride recap',
      deepLink: 'wheelhouse://rewards',
      data: { istWeek: '2026-12-21', trips: 1, savedPaise: 1_500 },
      metadata: { dedupeKey: 'rewards:weekly_recap:2026-12-21' },
    });
    const captainRecap = h.inbox.rows.find((row) => row.templateId === 'captain.weekly_recap');
    expect(captainRecap).toMatchObject({
      subjectType: 'captain',
      subjectId: 'rider_week',
      category: 'rewards',
      title: 'Your weekly earnings recap',
      deepLink: 'wheelhouse-captain://earnings',
      data: { istWeek: '2026-12-21', trips: 1, earningsPaise: 12_000 },
      metadata: { dedupeKey: 'captain:weekly_recap:2026-12-21' },
    });

    // Not Monday / outside 09:00 window: no attempts.
    const tuesday = await h.scheduler.runTick(ist(29, 9, 1), ENABLED_ENV);
    expect(tuesday).toMatchObject({ attempted: 0, dispatched: 0, skipped: 0 });
    const mondayLater = await h.scheduler.runTick(ist(28, 9, 30), ENABLED_ENV);
    expect(mondayLater).toMatchObject({ attempted: 0, dispatched: 0, skipped: 0 });
  });

  it('nudges offline captains in zones with fresh searching-ride demand', async () => {
    const h = buildHarness();
    const now = ist(29, 14, 0);
    await seedCompletedRide(h, {
      rideId: 'rd_c_idle',
      riderId: 'rider_idle',
      zoneId: 'zone_hot',
      at: ist(25, 10, 0),
    });
    await h.availabilities.model.create({
      companyId: 'comp_a',
      riderId: 'rider_idle',
      status: 'OFFLINE',
      stale: false,
    });
    await seedCompletedRide(h, {
      rideId: 'rd_c_online',
      riderId: 'rider_online',
      zoneId: 'zone_hot',
      at: ist(25, 10, 0),
    });
    await h.availabilities.model.create({
      companyId: 'comp_a',
      riderId: 'rider_online',
      status: 'ONLINE',
      acceptingJobs: true,
      stale: false,
    });
    await seedCompletedRide(h, {
      rideId: 'rd_c_cold',
      riderId: 'rider_cold',
      zoneId: 'zone_cold',
      at: ist(25, 10, 0),
    });
    await h.availabilities.model.create({
      companyId: 'comp_a',
      riderId: 'rider_cold',
      status: 'OFFLINE',
      stale: false,
    });
    await h.rides.model.create({
      rideId: 'rd_searching',
      companyId: 'comp_a',
      customerId: 'cust_waiting',
      zoneId: 'zone_hot',
      status: 'searching_driver',
      createdAt: new Date(now.getTime() - 5 * 60_000),
    });

    const result = await h.scheduler.runTick(now, ENABLED_ENV);
    expect(result).toMatchObject({
      attempted: 1,
      dispatched: 1,
      skipped: 0,
      byEvent: { 'captain.zone_busy': 1 },
    });
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.inbox.rows[0]).toMatchObject({
      subjectType: 'captain',
      subjectId: 'rider_idle',
      templateId: 'captain.zone_busy',
      title: 'Your zone is buzzing',
      deepLink: 'wheelhouse-captain://home',
      data: { istDate: '2026-12-29', zoneId: 'zone_hot' },
      metadata: { dedupeKey: 'captain:zone_busy:2026-12-29' },
    });
  });

  it('gates playful cadence during quiet hours and honours the daily/engagement feature flags', async () => {
    // Env policy resolution: dedicated flag wins, else follows engagement master flag.
    expect(resolveDailyNotificationPolicy({ ENGAGEMENT_PUSHES_ENABLED: 'true' }).enabled).toBe(
      true,
    );
    expect(
      resolveDailyNotificationPolicy({
        ENGAGEMENT_PUSHES_ENABLED: 'true',
        NOTIFICATION_DAILY_PUSHES_ENABLED: 'false',
      }).enabled,
    ).toBe(false);
    expect(
      resolveDailyNotificationPolicy({
        ENGAGEMENT_PUSHES_ENABLED: 'false',
        NOTIFICATION_DAILY_PUSHES_ENABLED: 'true',
      }).enabled,
    ).toBe(true);
    expect(resolveDailyNotificationPolicy({}).enabled).toBe(false);

    const h = buildHarness();
    await h.passes.model.create({
      passId: 'pass_quiet',
      companyId: 'comp_a',
      customerId: 'cust_quiet',
      isActive: true,
      status: 'active',
      periodEnd: new Date(ist(29, 23, 30).getTime() + 2 * DAY_MS),
    });
    // 23:30 IST quiet hours: playful pass expiry digest skipped even though it is due.
    const quiet = await h.scheduler.runTick(ist(29, 23, 30), ENABLED_ENV);
    expect(quiet).toMatchObject({ attempted: 0, dispatched: 0, skipped: 0 });
    expect(h.inbox.rows).toHaveLength(0);

    // Disabled daily scheduler: no dispatch even inside a valid window.
    const disabledMock = { dispatch: jest.fn(async () => ({ ok: true })) };
    const disabledScheduler = new NotificationDailySchedulerService(
      h.rides.model as any,
      h.passes.model as any,
      undefined,
      undefined,
      disabledMock as any,
    );
    const disabled = await disabledScheduler.runTick(ist(29, 10, 1), {
      ENGAGEMENT_PUSHES_ENABLED: 'true',
      NOTIFICATION_DAILY_PUSHES_ENABLED: 'false',
    });
    expect(disabled).toMatchObject({ attempted: 0, dispatched: 0, skipped: 0 });
    expect(disabledMock.dispatch).not.toHaveBeenCalled();

    // No dispatcher injected (unit harness): safely no-op.
    const noDispatcher = new NotificationDailySchedulerService(h.rides.model as any);
    const noop = await noDispatcher.runTick(ist(29, 10, 1), ENABLED_ENV);
    expect(noop).toMatchObject({ attempted: 0, dispatched: 0, skipped: 0 });
  });
});
