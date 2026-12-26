import { createInMemoryModel } from '../rides/ride-test.models';
import { EngagementPushService } from './engagement-push.service';
import { EngagementPushSchedulerService } from './engagement-push-scheduler.service';

const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  ENGAGEMENT_PUSHES_ENABLED: 'true',
  ENGAGEMENT_SMS_FALLBACK_ENABLED: 'false',
  ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS: '60000',
  ENGAGEMENT_SCHEDULER_WINDOW_MINUTES: '5',
};

function ist(day: number, hour: number, minute: number = 0): Date {
  return new Date(Date.UTC(2026, 11, day, hour, minute, 0) - 330 * 60_000);
}

function buildHarness() {
  const rides = createInMemoryModel({
    name: 'rides',
    unique: [{ name: 'ux_rides_ride_id', fields: ['rideId'] }],
  });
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
  const riders = createInMemoryModel({
    name: 'riders',
    unique: [{ name: 'ux_riders_company_rider', fields: ['companyId', 'riderId'] }],
  });
  const customers = createInMemoryModel({ name: 'customers' });
  const credits = createInMemoryModel({
    name: 'free_day_credits',
    unique: [{ name: 'ux_free_day_credits_credit_id', fields: ['creditId'] }],
  });
  const preferences = {
    getMine: jest.fn(async () => ({
      commuteReminders: true,
      offersAndSavings: true,
      milestoneAlerts: true,
    })),
  };
  const rewardsPush = {
    sendToPrincipal: jest.fn(async () => ({ sent: 1, failed: 0, devices: 1 })),
  };
  const realtime = {
    publishCustomer: jest.fn(async () => ({ published: true })),
    publishCaptain: jest.fn(async () => ({ published: true })),
  };
  const messaging = {
    send: jest.fn(async () => ({ delivered: true, provider: 'dev-sms', messageId: 'msg', devMode: true })),
  };
  const metrics = { inc: jest.fn(() => undefined) };
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const engagementPush = new EngagementPushService(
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
  );
  const scheduler = new EngagementPushSchedulerService(
    rides.model as any,
    pushLogs.model as any,
    engagementPush,
    riders.model as any,
    customers.model as any,
    credits.model as any,
  );
  return {
    scheduler,
    engagementPush,
    rides,
    pushLogs,
    inbox,
    smsLogs,
    riders,
    credits,
    rewardsPush,
    realtime,
  };
}

type Harness = ReturnType<typeof buildHarness>;

async function seedCompletedRide(
  h: Harness,
  input: {
    rideId: string;
    companyId?: string;
    customerId?: string;
    riderId?: string;
    at: Date;
    vehicleClass?: string;
    zoneId?: string;
    pickupLabel?: string;
    dropLabel?: string;
    farePaise?: number;
    savedPaise?: number;
    status?: string;
  },
) {
  return h.rides.model.create({
    rideId: input.rideId,
    companyId: input.companyId ?? 'comp_a',
    ...(input.customerId ? { customerId: input.customerId } : {}),
    ...(input.riderId ? { assignment: { riderId: input.riderId } } : {}),
    zoneId: input.zoneId ?? 'zone_a',
    vehicleClass: input.vehicleClass ?? 'AUTO',
    status: input.status ?? 'completed',
    pickup: { lat: 14.01, lng: 77.6, label: input.pickupLabel ?? 'Home' },
    drop: { lat: 14.03, lng: 77.61, label: input.dropLabel ?? 'Tech Park' },
    fareSnapshot: { totalChargePaise: input.farePaise ?? 8500 },
    ...(input.savedPaise !== undefined ? { discountAppliedPaise: input.savedPaise } : {}),
    completedAt: input.at,
    createdAt: input.at,
  });
}

describe('EngagementPushSchedulerService (Phase 3)', () => {
  it('sends weekday morning/evening commute pushes for repeat customers once per day', async () => {
    const h = buildHarness();
    await seedCompletedRide(h, { rideId: 'rd_1', customerId: 'cust_a', at: ist(21, 9, 0) });
    await seedCompletedRide(h, { rideId: 'rd_2', customerId: 'cust_a', at: ist(22, 9, 0) });
    // A single-ride customer is not a repeat commuter yet.
    await seedCompletedRide(h, { rideId: 'rd_other', customerId: 'cust_one', at: ist(22, 9, 0) });

    const morning = await h.scheduler.runTick(ist(23, 8, 15), ENV);
    expect(morning).toMatchObject({ attempted: 1, dispatched: 1 });
    expect(morning.byTemplate['commute.morning']).toBe(1);
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.inbox.rows[0]).toMatchObject({
      subjectId: 'cust_a',
      templateId: 'commute.morning',
      title: 'Heading to Tech Park?',
      deepLink: 'wheelhouse://book?repeat=last',
      read: false,
    });
    expect(h.inbox.rows[0].body).toContain('Morning');
    expect(h.inbox.rows[0].body).toContain('Tech Park');
    expect(h.inbox.rows[0].body).toContain('A Auto is ~4 mins away (~₹85)');

    // Repeat tick same window: dedupe prevents second send.
    const again = await h.scheduler.runTick(ist(23, 8, 16), ENV);
    expect(again).toMatchObject({ attempted: 1, dispatched: 0, skipped: 1 });
    expect(h.inbox.rows).toHaveLength(1);
    expect(h.rewardsPush.sendToPrincipal).toHaveBeenCalledTimes(1);

    const evening = await h.scheduler.runTick(ist(23, 18, 0), ENV);
    expect(evening).toMatchObject({ attempted: 1, dispatched: 1 });
    expect(evening.byTemplate['commute.evening']).toBe(1);
    expect(h.inbox.rows).toHaveLength(2);
    const eveningRow = h.inbox.rows.find((row) => row.templateId === 'commute.evening');
    expect(eveningRow).toMatchObject({
      subjectId: 'cust_a',
      title: 'Heading back?',
      deepLink: 'wheelhouse://book?repeat=reverse',
    });
    expect(eveningRow.body).toContain('back to Home');

    // Weekend has no commute nudge.
    const weekend = await h.scheduler.runTick(ist(26, 8, 15), ENV);
    expect(weekend.byTemplate['commute.morning']).toBeUndefined();
  });

  it('sends captain morning kickoff/afternoon parcels using IST windows and rider roster', async () => {
    const h = buildHarness();
    await h.riders.model.create({
      companyId: 'comp_a',
      riderId: 'rider_a',
      fullName: 'Ravi Kumar',
    });
    const morning = await h.scheduler.runTick(ist(23, 7, 45), ENV);
    expect(morning.byTemplate['captain.morning_kickoff']).toBe(1);
    const morningRow = h.inbox.rows.find((row) => row.templateId === 'captain.morning_kickoff');
    expect(morningRow).toMatchObject({
      companyId: 'comp_a',
      subjectType: 'captain',
      subjectId: 'rider_a',
      deepLink: 'wheelhouse-captain://home',
    });
    expect(morningRow.body).toContain('Morning Ravi!');
    expect(h.realtime.publishCaptain).toHaveBeenCalledWith(
      'comp_a',
      'rider_a',
      'inbox.updated',
      expect.objectContaining({ templateId: 'captain.morning_kickoff' }),
      ist(23, 7, 45),
    );

    const afternoonHarness = buildHarness();
    await afternoonHarness.riders.model.create({
      companyId: 'comp_a',
      riderId: 'rider_a',
      fullName: 'Ravi Kumar',
    });
    const afternoon = await afternoonHarness.scheduler.runTick(ist(23, 12, 30), ENV);
    expect(afternoon.byTemplate['captain.afternoon_parcels']).toBe(1);
    const parcelsRow = afternoonHarness.inbox.rows.find(
      (row) => row.templateId === 'captain.afternoon_parcels',
    );
    expect(parcelsRow).toMatchObject({ deepLink: 'wheelhouse-captain://jobs' });
    expect(parcelsRow.body).toContain('₹100+ parcel jobs');
  });

  it('sends scheduled-ride reminders 30 minutes before pickup and dedupes repeats', async () => {
    const h = buildHarness();
    const scheduledAt = new Date(ist(23, 10, 5).getTime()); // 20 min after 09:45 IST
    await h.rides.model.create({
      rideId: 'rd_sched',
      companyId: 'comp_a',
      customerId: 'cust_sched',
      status: 'scheduled',
      scheduledAt,
      zoneId: 'zone_a',
      vehicleClass: 'CAB_ECONOMY',
      pickup: { lat: 14.01, lng: 77.6 },
      drop: { lat: 14.03, lng: 77.61 },
    });
    const result = await h.scheduler.runTick(ist(23, 9, 45), ENV);
    expect(result.byTemplate['ride.scheduled_reminder']).toBe(1);
    const row = h.inbox.rows.find((entry) => entry.templateId === 'ride.scheduled_reminder');
    expect(row).toMatchObject({
      subjectId: 'cust_sched',
      deepLink: 'wheelhouse://ride/scheduled',
      title: 'Scheduled ride reminder',
    });
    expect(row.body).toContain('10:05');
    expect(row.body).toContain("We're matching your captain now.");

    const replay = await h.scheduler.runTick(ist(23, 9, 46), ENV);
    expect(replay.byTemplate['ride.scheduled_reminder']).toBeUndefined();
    expect(h.inbox.rows.filter((entry) => entry.templateId === 'ride.scheduled_reminder')).toHaveLength(1);
  });

  it('sends discount reminder once for inactive customers whose next ride ordinal is 1/3/5', async () => {
    const h = buildHarness();
    await seedCompletedRide(h, { rideId: 'rd_prev_1', customerId: 'cust_d', at: ist(30, 9, 0) });
    // ist(30) spills into Dec 30 above; use explicit prior-month timestamps.
    await h.rides.model.updateMany(
      { rideId: 'rd_prev_1' },
      { $set: { completedAt: new Date('2026-11-20T04:00:00.000Z') } },
    );
    const result = await h.scheduler.runTick(ist(23, 9, 45), ENV);
    expect(result.byTemplate['discount.reminder']).toBe(1);
    const row = h.inbox.rows.find((entry) => entry.templateId === 'discount.reminder');
    expect(row).toMatchObject({ subjectId: 'cust_d', deepLink: 'wheelhouse://rewards' });
    expect(row.body).toContain('Ride #1st this month');
    expect(row.body).toContain('5% off');

    // Still inactive next day: already reminded during this inactive stretch.
    const nextDay = await h.scheduler.runTick(ist(24, 9, 45), ENV);
    expect(nextDay.byTemplate['discount.reminder']).toBeUndefined();
    expect(h.inbox.rows.filter((entry) => entry.templateId === 'discount.reminder')).toHaveLength(1);
  });

  it('triggers pass upsell once after the third completed ride this month', async () => {
    const h = buildHarness();
    for (let i = 0; i < 3; i += 1) {
      await seedCompletedRide(h, {
        rideId: `rd_pass_${i}`,
        customerId: 'cust_p',
        at: new Date(ist(23, 8, 0).getTime() - i * 60_000),
        savedPaise: 3000,
      });
    }
    const result = await h.scheduler.runTick(ist(23, 9, 45), ENV);
    expect(result.byTemplate['pass.upsell']).toBe(1);
    const row = h.inbox.rows.find((entry) => entry.templateId === 'pass.upsell');
    expect(row).toMatchObject({ subjectId: 'cust_p', deepLink: 'wheelhouse://pass' });
    expect(row.body).toContain('You saved ₹90 on your first 3 rides');

    const again = await h.scheduler.runTick(ist(23, 10, 30), ENV);
    expect(again.byTemplate['pass.upsell']).toBeUndefined();
    expect(h.inbox.rows.filter((entry) => entry.templateId === 'pass.upsell')).toHaveLength(1);
  });

  it('sends captain slab nudge after trip #8/#9 and milestone nudge at 80%/1-away progress', async () => {
    const slabHarness = buildHarness();
    await slabHarness.riders.model.create({ companyId: 'comp_a', riderId: 'rider_a', fullName: 'Ravi' });
    for (let i = 0; i < 8; i += 1) {
      await seedCompletedRide(slabHarness, {
        rideId: `rd_today_${i}`,
        riderId: 'rider_a',
        at: new Date(ist(23, 9, 0).getTime() - 3600_000 + i * 60_000),
      });
    }
    const slab = await slabHarness.scheduler.runTick(ist(23, 9, 45), ENV);
    expect(slab.byTemplate['captain.slab_nudge']).toBe(1);
    const slabRow = slabHarness.inbox.rows.find((entry) => entry.templateId === 'captain.slab_nudge');
    expect(slabRow).toMatchObject({ deepLink: 'wheelhouse-captain://home' });
    expect(slabRow.body).toContain('2 more trip(s) today unlocks 12% commission');

    const milestoneHarness = buildHarness();
    await milestoneHarness.riders.model.create({
      companyId: 'comp_a',
      riderId: 'rider_b',
      fullName: 'Meena',
    });
    for (let i = 0; i < 99; i += 1) {
      await seedCompletedRide(milestoneHarness, {
        rideId: `rd_week_${i}`,
        riderId: 'rider_b',
        at: new Date(ist(23, 9, 0).getTime() - 3600_000 + i * 1000),
      });
    }
    const milestone = await milestoneHarness.scheduler.runTick(ist(23, 9, 45), ENV);
    expect(milestone.byTemplate['captain.milestone_nudge']).toBe(1);
    const milestoneRow = milestoneHarness.inbox.rows.find(
      (entry) => entry.templateId === 'captain.milestone_nudge',
    );
    expect(milestoneRow).toMatchObject({ deepLink: 'wheelhouse-captain://rewards' });
    expect(milestoneRow.body).toContain('1 more trip(s) to unlock ₹200 weekly bonus');
  });

  it('sends free-day expiry reminder 7 days before available credits expire', async () => {
    const h = buildHarness();
    await h.riders.model.create({ companyId: 'comp_a', riderId: 'rider_a', fullName: 'Ravi' });
    const now = ist(23, 9, 45);
    await h.credits.model.create({
      creditId: 'fdc_1',
      companyId: 'comp_a',
      riderId: 'rider_a',
      status: 'available',
      expiresAt: new Date(now.getTime() + 3 * 86_400_000),
    });
    await h.credits.model.create({
      creditId: 'fdc_2',
      companyId: 'comp_a',
      riderId: 'rider_a',
      status: 'available',
      expiresAt: new Date(now.getTime() + 6 * 86_400_000),
    });
    await h.credits.model.create({
      creditId: 'fdc_3',
      companyId: 'comp_a',
      riderId: 'rider_a',
      status: 'available',
      expiresAt: new Date(now.getTime() + 9 * 86_400_000),
    });
    await h.credits.model.create({
      creditId: 'fdc_used',
      companyId: 'comp_a',
      riderId: 'rider_a',
      status: 'used',
      expiresAt: new Date(now.getTime() + 2 * 86_400_000),
    });
    const result = await h.scheduler.runTick(now, ENV);
    expect(result.byTemplate['captain.free_day_expiry']).toBe(1);
    const row = h.inbox.rows.find((entry) => entry.templateId === 'captain.free_day_expiry');
    expect(row).toMatchObject({ deepLink: 'wheelhouse-captain://rewards/free-day' });
    expect(row.body).toContain("You've got 2 Free Day credit(s) waiting");
  });

  it('no-ops when the feature flag is off and sends nothing during quiet hours', async () => {
    const offHarness = buildHarness();
    await offHarness.riders.model.create({ companyId: 'comp_a', riderId: 'rider_a', fullName: 'Ravi' });
    const off = await offHarness.scheduler.runTick(ist(23, 7, 45), {
      ...ENV,
      ENGAGEMENT_PUSHES_ENABLED: 'false',
    });
    expect(off).toEqual({ attempted: 0, dispatched: 0, skipped: 0, byTemplate: {} });
    expect(offHarness.inbox.rows).toHaveLength(0);

    const quietHarness = buildHarness();
    await quietHarness.riders.model.create({ companyId: 'comp_a', riderId: 'rider_a', fullName: 'Ravi' });
    await seedCompletedRide(quietHarness, {
      rideId: 'rd_q',
      riderId: 'rider_a',
      at: ist(23, 9, 0),
    });
    const quiet = await quietHarness.scheduler.runTick(ist(23, 23, 0), ENV);
    expect(quiet).toEqual({ attempted: 0, dispatched: 0, skipped: 0, byTemplate: {} });
    expect(quietHarness.inbox.rows).toHaveLength(0);
    expect(quietHarness.rewardsPush.sendToPrincipal).not.toHaveBeenCalled();
  });
});
