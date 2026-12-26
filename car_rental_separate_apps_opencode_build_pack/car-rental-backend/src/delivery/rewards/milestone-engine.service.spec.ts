import { ForbiddenException } from '@nestjs/common';
import { FreeDayCreditService } from './free-day-credit.service';
import { MilestoneEngineService } from './milestone-engine.service';
import { MILESTONE_OUTBOX_TYPES } from './milestone-engine.rules';
import { RewardFakeModel } from './rewards-test.models';

const NOW = new Date('2026-12-22T06:00:00.000Z'); // Tue 11:30 IST, 2026-W52
const IN_WEEK = new Date('2026-12-21T06:00:00.000Z');
const COMPANY = 'comp_a';
const RIDER = 'rider_1';

function buildHarness(captainKyc?: any) {
  const programs = new RewardFakeModel();
  const rules = new RewardFakeModel([], {
    uniqueIndexes: [
      { name: 'ux_reward_rules_program_code', fields: ['companyId', 'programId', 'code'] },
    ],
  });
  const progress = new RewardFakeModel([], {
    uniqueIndexes: [
      {
        name: 'ux_milestone_progress_key',
        fields: ['companyId', 'audience', 'subjectId', 'periodType', 'periodKey', 'ruleId'],
      },
    ],
  });
  const grants = new RewardFakeModel([], {
    uniqueIndexes: [
      {
        name: 'ux_reward_grants_period',
        fields: ['companyId', 'audience', 'subjectId', 'ruleId', 'periodKey'],
      },
    ],
  });
  const credits = new RewardFakeModel([], {
    uniqueIndexes: [{ name: 'ux_free_day_credits_credit_id', fields: ['creditId'] }],
  });
  const activations = new RewardFakeModel([], {
    uniqueIndexes: [
      {
        name: 'ux_free_day_activations_rider_date',
        fields: ['companyId', 'riderId', 'istDate'],
      },
    ],
  });
  const rideFinancials = new RewardFakeModel();
  const rides = new RewardFakeModel();
  const deliveryJobs = new RewardFakeModel();
  const rideOffers = new RewardFakeModel();
  const fraudEvents = new RewardFakeModel([], {
    uniqueIndexes: [{ name: 'ux_deliveryfraudevents_event_id', fields: ['eventId'] }],
  });
  const mobilityLedger = {
    postEntry: jest.fn(async (input: any) => ({
      entry: { entryId: `mle_${input.referenceId}`, ...input },
      replayed: false,
    })),
    listEntries: jest.fn(async () => []),
  };
  const riderLedger = {
    recordIncentive: jest.fn(async (input: any) => ({
      entry: { entryId: `rle_${input.referenceId}`, ...input },
      duplicate: false,
      created: true,
    })),
    appendEntry: jest.fn(async (input: any) => ({
      entry: { entryId: `rle_${input.referenceId}`, ...input },
      duplicate: false,
      created: true,
    })),
    getEntriesRaw: jest.fn(async () => []),
  };
  const audit = { write: jest.fn(async () => undefined) };
  const notifications = {
    dispatch: jest.fn(async (input: any) => ({
      notificationId: input.notificationId,
      event: input.event,
      audience: input.recipient.audience,
      duplicate: false,
      channels: [],
      deliveredChannels: [],
      failedChannels: [],
      skippedChannels: [],
    })),
  };
  const realtime = {
    publishToRider: jest.fn(async () => ({})),
  };
  const deliveryMetrics = { inc: jest.fn(() => 0) };
  const rewardsRealtime = {
    publishCaptain: jest.fn(async () => ({ published: true })),
    publishCustomer: jest.fn(async () => ({ published: true })),
  };
  const rewardsPush = {
    sendToCaptain: jest.fn(async () => ({ sent: 1, failed: 0, devices: 1 })),
    sendToCustomer: jest.fn(async () => ({ sent: 1, failed: 0, devices: 1 })),
  };
  const rewardNotifications = {
    sendOnce: jest.fn(async () => ({ sent: true, deduped: false, devices: 1 })),
  };
  const commissionSlabs = {
    countQualifyingTripsToday: jest.fn(async () => ({
      total: 11,
      rides: 11,
      qualifyingJobs: 0,
      parcelMinValuePaise: 10_000,
    })),
    resolveForTrip: jest.fn(async () => ({
      companyId: COMPANY,
      riderId: RIDER,
      istDate: '2026-12-22',
      tripNumber: 11,
      rateBps: 1200,
      baseRateBps: 1200,
      slabNumber: 2,
      slab: { fromRide: 11, toRide: 15, rateBps: 1200 },
      mode: 'marginal_per_ride',
      freeDayActive: false,
    })),
  };
  const freeDays = new FreeDayCreditService(
    credits as any,
    activations as any,
    rideFinancials as any,
    deliveryJobs as any,
    mobilityLedger as any,
    riderLedger as any,
    audit as any,
  );
  const engine = new MilestoneEngineService(
    programs as any,
    rules as any,
    progress as any,
    grants as any,
    credits as any,
    rides as any,
    deliveryJobs as any,
    freeDays,
    riderLedger as any,
    audit as any,
    notifications as any,
    realtime as any,
    deliveryMetrics as any,
    rewardsRealtime as any,
    rewardsPush as any,
    rideOffers as any,
    rewardNotifications as any,
    commissionSlabs as any,
    captainKyc,
    fraudEvents as any,
  );
  return {
    engine,
    programs,
    rules,
    progress,
    grants,
    credits,
    activations,
    rideFinancials,
    rides,
    deliveryJobs,
    rideOffers,
    fraudEvents,
    mobilityLedger,
    riderLedger,
    audit,
    notifications,
    realtime,
    deliveryMetrics,
    rewardsRealtime,
    rewardsPush,
    rewardNotifications,
    commissionSlabs,
  };
}

async function seedProgram(
  h: ReturnType<typeof buildHarness>,
  overrides: Record<string, any> = {},
) {
  await h.programs.create({
    programId: 'rprog_1',
    companyId: COMPANY,
    code: 'WHEELHOUSE_REWARDS_V1',
    name: 'Kwiqdo Rewards',
    audience: 'both',
    status: 'active',
    currency: 'INR',
    monthlyBudgetCapPaise: 50_000_000,
    parcelMinValuePaise: 10_000,
    active: true,
    version: 1,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  });
}

async function seedRule(
  h: ReturnType<typeof buildHarness>,
  overrides: Record<string, any> = {},
) {
  const code = overrides.code ?? 'WEEKLY_100_TRIPS';
  await h.rules.create({
    ruleId: overrides.ruleId ?? `rprog_1_${code.toLowerCase()}`,
    companyId: COMPANY,
    programId: 'rprog_1',
    code,
    title: overrides.title ?? code,
    audience: 'captain',
    metric: 'completed_trips',
    serviceScope: 'all',
    periodType: 'week',
    threshold: 100,
    rewardType: 'bonus_paise',
    rewardValuePaise: 20_000,
    active: true,
    version: 1,
    displayOrder: 1,
    ...overrides,
  });
}

function rideRow(overrides: Record<string, any> = {}) {
  const rideId = overrides.rideId ?? `ride_${Math.random().toString(36).slice(2, 8)}`;
  return {
    rideId,
    companyId: COMPANY,
    customerId: `cust_${rideId}`,
    status: 'completed',
    completedAt: IN_WEEK,
    assignment: { riderId: RIDER },
    fareSnapshot: { totalChargePaise: 20_000 },
    ...overrides,
  };
}

async function seedRides(
  h: ReturnType<typeof buildHarness>,
  count: number,
  overrides: Record<string, any> = {},
) {
  const { riderId: riderOverride, ...rest } = overrides;
  const riderId = riderOverride ?? RIDER;
  for (let i = 0; i < count; i += 1) {
    await h.rides.create(
      rideRow({
        rideId: `ride_${riderId}_${i}`,
        ...(riderOverride ? { assignment: { riderId: riderOverride } } : {}),
        ...rest,
      }),
    );
  }
}

describe('MilestoneEngineService (Phase 3 captain rewards)', () => {
  it('grants a weekly volume bonus once and replays idempotently', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_weekly_100',
      code: 'WEEKLY_100_TRIPS',
      metric: 'completed_trips',
      periodType: 'week',
      threshold: 100,
      rewardValuePaise: 20_000,
    });
    await seedRides(h, 100, { completedAt: IN_WEEK });

    const event = {
      eventId: 'evt_1',
      companyId: COMPANY,
      type: MILESTONE_OUTBOX_TYPES.tripCompleted,
      payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: NOW.toISOString() },
    };
    const first = await h.engine.processEvent(event, { now: NOW });
    expect(first).toMatchObject({
      status: 'processed',
      rulesEvaluated: 1,
      progressUpdated: 1,
      grantsCreated: 1,
      grantsFulfilled: 1,
      grantsCapped: 0,
      grantsRevoked: 0,
      subjects: [RIDER],
    });
    expect(h.grants.rows).toHaveLength(1);
    const grant = h.grants.rows[0];
    expect(grant).toMatchObject({
      companyId: COMPANY,
      audience: 'captain',
      subjectId: RIDER,
      ruleCode: 'WEEKLY_100_TRIPS',
      periodType: 'week',
      periodKey: '2026-W52',
      monthKey: '2026-12',
      rewardType: 'bonus_paise',
      rewardValuePaise: 20_000,
      status: 'credited',
    });
    expect(grant.grantId).toMatch(/^rg_[a-f0-9]{24}$/);
    expect(grant.ledgerEntryId).toBe(`rle_${grant.grantId}`);

    expect(h.riderLedger.recordIncentive).toHaveBeenCalledTimes(1);
    expect(h.riderLedger.recordIncentive).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY,
        riderId: RIDER,
        type: 'milestone_weekly',
        amount: 200,
        referenceId: grant.grantId,
        reason: 'WEEKLY_100_TRIPS (2026-W52)',
      }),
    );
    expect(h.notifications.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY,
        event: 'milestone.unlocked',
        notificationId: `milestone_unlocked:${grant.grantId}`,
        recipient: { audience: 'rider', riderId: RIDER },
      }),
      expect.any(Object),
    );
    expect(h.realtime.publishToRider).toHaveBeenCalledWith(
      RIDER,
      'milestone.unlocked',
      expect.objectContaining({ grantId: grant.grantId, ruleCode: 'WEEKLY_100_TRIPS' }),
    );
    expect(h.realtime.publishToRider).toHaveBeenCalledWith(
      RIDER,
      'milestone.progress',
      expect.objectContaining({ ruleCode: 'WEEKLY_100_TRIPS', current: 100, target: 100 }),
    );
    expect(h.rewardsRealtime.publishCaptain).toHaveBeenCalledWith(
      COMPANY,
      RIDER,
      'milestone.progress',
      expect.objectContaining({ ruleCode: 'WEEKLY_100_TRIPS', current: 100, target: 100 }),
      NOW,
    );
    expect(h.rewardsRealtime.publishCaptain).toHaveBeenCalledWith(
      COMPANY,
      RIDER,
      'milestone.unlocked',
      expect.objectContaining({
        grantId: grant.grantId,
        ruleCode: 'WEEKLY_100_TRIPS',
        deepLink: 'wheelhouse-captain://rewards',
      }),
      NOW,
    );
    expect(h.rewardsPush.sendToCaptain).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY,
        riderId: RIDER,
        event: 'milestone.unlocked',
        notificationId: `milestone_unlocked:${grant.grantId}`,
        deepLink: 'wheelhouse-captain://rewards',
      }),
    );

    const progress = h.progress.rows[0];
    expect(progress).toMatchObject({
      audience: 'captain',
      subjectId: RIDER,
      periodType: 'week',
      periodKey: '2026-W52',
      completedTrips: 100,
      completedRides: 100,
      qualifyingDeliveryJobs: 0,
      currentValue: 100,
      target: 100,
      achieved: true,
      rewardStatus: 'credited',
    });
    expect(progress.appliedEventIds).toEqual(['evt_1']);

    const replay = await h.engine.processEvent(event, { now: NOW });
    expect(replay).toMatchObject({
      status: 'processed',
      grantsCreated: 0,
      grantsFulfilled: 0,
    });
    expect(h.grants.rows).toHaveLength(1);
    expect(h.riderLedger.recordIncentive).toHaveBeenCalledTimes(1);
  });

  it('counts delivered parcels only when booking value meets the threshold', async () => {
    const h = buildHarness();
    await seedProgram(h, { parcelMinValuePaise: 10_000 });
    await seedRule(h, {
      ruleId: 'rprog_1_weekly_3',
      code: 'WEEKLY_3_TRIPS',
      threshold: 3,
      rewardValuePaise: 20_000,
    });
    await seedRides(h, 2);
    await h.deliveryJobs.create({
      jobId: 'job_qualify',
      companyId: COMPANY,
      status: 'delivered',
      deliveredAt: NOW,
      updatedAt: NOW,
      assignment: { riderId: RIDER },
      pricingSnapshot: { subtotal: 118, total: 139.24 },
    });
    await h.deliveryJobs.create({
      jobId: 'job_low',
      companyId: COMPANY,
      status: 'delivered',
      deliveredAt: NOW,
      updatedAt: NOW,
      assignment: { riderId: RIDER },
      pricingSnapshot: { subtotal: 60, total: 80 },
    });
    // Below-threshold parcel for a second rider should not qualify either.
    await seedRides(h, 2, { riderId: 'rider_2' });
    await h.deliveryJobs.create({
      jobId: 'job_low_rider2',
      companyId: COMPANY,
      status: 'delivered',
      deliveredAt: NOW,
      updatedAt: NOW,
      assignment: { riderId: 'rider_2' },
      pricingSnapshot: { subtotal: 60, total: 80 },
    });

    const result = await h.engine.processEvent(
      {
        eventId: 'evt_parcel',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { jobId: 'job_qualify', riderId: RIDER, completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(result.grantsCreated).toBe(1);
    const rider1Progress = h.progress.rows.find((row) => row.subjectId === RIDER);
    expect(rider1Progress).toMatchObject({
      completedRides: 2,
      qualifyingDeliveryJobs: 1,
      completedTrips: 3,
      achieved: true,
    });

    const other = await h.engine.processEvent(
      {
        eventId: 'evt_parcel_other',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { jobId: 'job_low_rider2', riderId: 'rider_2', completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(other.grantsCreated).toBe(0);
    const rider2Progress = h.progress.rows.find((row) => row.subjectId === 'rider_2');
    expect(rider2Progress).toMatchObject({
      completedRides: 2,
      qualifyingDeliveryJobs: 0,
      completedTrips: 2,
      achieved: false,
    });
  });

  it('requires the minimum rated sample before granting rating quality bonus', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_weekly_rating',
      code: 'WEEKLY_RATING_4_8',
      metric: 'rating_avg',
      periodType: 'week',
      threshold: 4.8,
      minSample: 30,
      rewardValuePaise: 10_000,
    });
    await seedRides(h, 29, { rating: 5, ratedAt: IN_WEEK });
    const first = await h.engine.processEvent(
      {
        eventId: 'evt_rate_1',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.ratingSubmitted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, rating: 5, ratedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(first.grantsCreated).toBe(0);
    expect(h.progress.rows[0]).toMatchObject({
      ratedTrips: 29,
      ratingSum: 145,
      achieved: false,
      rewardStatus: 'in_progress',
    });
    expect(h.progress.rows[0].achievedAt).toBeUndefined();

    await seedRides(h, 1, { rating: 5, ratedAt: IN_WEEK, rideId: 'ride_rider_1_extra' });
    const second = await h.engine.processEvent(
      {
        eventId: 'evt_rate_2',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.ratingSubmitted,
        payload: { rideId: 'ride_rider_1_extra', riderId: RIDER, rating: 5, ratedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(second.grantsCreated).toBe(1);
    expect(second.grantsFulfilled).toBe(1);
    expect(h.progress.rows[0]).toMatchObject({
      ratedTrips: 30,
      ratingSum: 150,
      currentValue: 5,
      achieved: true,
      rewardStatus: 'credited',
    });
    expect(h.progress.rows[0].achievedAt).toBeInstanceOf(Date);
    expect(h.riderLedger.recordIncentive).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'milestone_rating',
        amount: 100,
        reason: 'WEEKLY_RATING_4_8 (2026-W52)',
      }),
    );
  });

  it('issues multiple free-day credits for a commission-free-day grant', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_monthly_free',
      code: 'MONTHLY_FREE_DAY',
      metric: 'completed_trips',
      periodType: 'month',
      threshold: 3,
      rewardType: 'commission_free_day',
      rewardValuePaise: undefined,
      rewardDays: 2,
    });
    await seedRides(h, 3, { completedAt: NOW });
    const result = await h.engine.processEvent(
      {
        eventId: 'evt_free',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(result.grantsCreated).toBe(1);
    expect(result.grantsFulfilled).toBe(1);
    const grant = h.grants.rows[0];
    expect(grant).toMatchObject({
      ruleCode: 'MONTHLY_FREE_DAY',
      periodType: 'month',
      periodKey: '2026-12',
      rewardType: 'commission_free_day',
      rewardDays: 2,
      status: 'issued',
    });
    expect(grant.creditIds).toHaveLength(2);
    expect(h.credits.rows).toHaveLength(2);
    for (const credit of h.credits.rows) {
      expect(credit).toMatchObject({
        companyId: COMPANY,
        riderId: RIDER,
        sourceRuleId: 'rprog_1_monthly_free',
        sourcePeriodKey: '2026-12',
        status: 'available',
      });
      expect(new Date(credit.expiresAt).getTime()).toBe(NOW.getTime() + 90 * 86_400_000);
    }
    expect(new Set(grant.creditIds).size).toBe(2);
    expect(h.notifications.dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'milestone.unlocked',
        body: expect.stringContaining('2 commission-free days'),
      }),
      expect.any(Object),
    );
  });

  it('applies program/rule credit expiry overrides and rejects gated rules on low acceptance or high cancel rate', async () => {
    const h = buildHarness();
    await seedProgram(h, { creditExpiryDays: 30 });
    await seedRule(h, {
      ruleId: 'rprog_1_monthly_free_override',
      code: 'MONTHLY_FREE_OVERRIDE',
      metric: 'completed_trips',
      periodType: 'month',
      threshold: 2,
      rewardType: 'commission_free_day',
      rewardValuePaise: undefined,
      rewardDays: 1,
      creditExpiryDays: 15,
    });
    await seedRides(h, 2, { completedAt: NOW });
    await h.engine.processEvent(
      {
        eventId: 'evt_free_override',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(h.credits.rows).toHaveLength(1);
    expect(new Date(h.credits.rows[0].expiresAt).getTime()).toBe(NOW.getTime() + 15 * 86_400_000);

    // 6 accepted / 4 declined = 60% acceptance < 70% -> weekly volume gate rejects.
    const lowAcceptance = buildHarness();
    await seedProgram(lowAcceptance);
    await seedRule(lowAcceptance, {
      ruleId: 'rprog_1_gated_volume',
      code: 'GATED_VOLUME',
      metric: 'completed_trips',
      periodType: 'week',
      threshold: 1,
      rewardValuePaise: 20_000,
      minAcceptanceRateBps: 7000,
      maxCancelRateBps: 1000,
    });
    await seedRides(lowAcceptance, 1, { completedAt: IN_WEEK });
    for (let i = 0; i < 10; i += 1) {
      await lowAcceptance.rideOffers.create({
        offerId: `offer_${i}`,
        companyId: COMPANY,
        riderId: RIDER,
        status: i < 6 ? 'accepted' : 'declined',
        acceptedAt: i < 6 ? IN_WEEK : undefined,
        declinedAt: i >= 6 ? IN_WEEK : undefined,
      });
    }
    const rejected = await lowAcceptance.engine.processEvent(
      {
        eventId: 'evt_gate_reject',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: IN_WEEK.toISOString() },
      },
      { now: NOW },
    );
    expect(rejected.grantsCreated).toBe(0);
    expect(lowAcceptance.progress.rows[0]).toMatchObject({
      achieved: false,
      acceptanceRateBps: 6000,
    });

    // 7 accepted / 3 declined = 70% acceptance passes, but 1 captain-cancelled + 1 completed = 50% > 10% rejects.
    const highCancel = buildHarness();
    await seedProgram(highCancel);
    await seedRule(highCancel, {
      ruleId: 'rprog_1_gated_volume',
      code: 'GATED_VOLUME',
      metric: 'completed_trips',
      periodType: 'week',
      threshold: 1,
      rewardValuePaise: 20_000,
      minAcceptanceRateBps: 7000,
      maxCancelRateBps: 1000,
    });
    await seedRides(highCancel, 1, { completedAt: IN_WEEK });
    await highCancel.rides.create({
      rideId: 'ride_cancelled_by_captain',
      companyId: COMPANY,
      status: 'cancelled_by_driver',
      cancelledAt: IN_WEEK,
      assignment: { riderId: RIDER },
    });
    for (let i = 0; i < 10; i += 1) {
      await highCancel.rideOffers.create({
        offerId: `offer_${i}`,
        companyId: COMPANY,
        riderId: RIDER,
        status: i < 7 ? 'accepted' : 'declined',
        acceptedAt: i < 7 ? IN_WEEK : undefined,
        declinedAt: i >= 7 ? IN_WEEK : undefined,
      });
    }
    const rejectedCancel = await highCancel.engine.processEvent(
      {
        eventId: 'evt_gate_cancel_reject',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: IN_WEEK.toISOString() },
      },
      { now: NOW },
    );
    expect(rejectedCancel.grantsCreated).toBe(0);
    expect(highCancel.progress.rows[0]).toMatchObject({
      achieved: false,
      cancelRateBps: 5000,
    });

    // 7/10 acceptance + 1 cancelled / 10 completed = 9.1% cancel -> passes and grants.
    const passing = buildHarness();
    await seedProgram(passing);
    await seedRule(passing, {
      ruleId: 'rprog_1_gated_volume',
      code: 'GATED_VOLUME',
      metric: 'completed_trips',
      periodType: 'week',
      threshold: 1,
      rewardValuePaise: 20_000,
      minAcceptanceRateBps: 7000,
      maxCancelRateBps: 1000,
    });
    await seedRides(passing, 10, { completedAt: IN_WEEK });
    await passing.rides.create({
      rideId: 'ride_cancelled_by_captain_2',
      companyId: COMPANY,
      status: 'cancelled_by_driver',
      cancelledAt: IN_WEEK,
      assignment: { riderId: RIDER },
    });
    for (let i = 0; i < 10; i += 1) {
      await passing.rideOffers.create({
        offerId: `offer_${i}`,
        companyId: COMPANY,
        riderId: RIDER,
        status: i < 7 ? 'accepted' : 'declined',
        acceptedAt: i < 7 ? IN_WEEK : undefined,
        declinedAt: i >= 7 ? IN_WEEK : undefined,
      });
    }
    const accepted = await passing.engine.processEvent(
      {
        eventId: 'evt_gate_pass',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: IN_WEEK.toISOString() },
      },
      { now: NOW },
    );
    expect(accepted.grantsCreated).toBe(1);
    expect(passing.grants.rows[0]).toMatchObject({ status: 'credited' });
  });

  it('caps bonus grants when the monthly budget cap is exhausted', async () => {
    const h = buildHarness();
    await seedProgram(h, { monthlyBudgetCapPaise: 15_000 });
    await seedRule(h, {
      ruleId: 'rprog_1_weekly_1',
      code: 'WEEKLY_1_TRIP',
      threshold: 1,
      rewardValuePaise: 20_000,
    });
    await seedRides(h, 1);
    const result = await h.engine.processEvent(
      {
        eventId: 'evt_cap',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(result).toMatchObject({
      grantsCreated: 1,
      grantsFulfilled: 0,
      grantsCapped: 1,
    });
    expect(h.grants.rows[0]).toMatchObject({
      status: 'capped',
      rewardValuePaise: 20_000,
      note: expect.stringContaining('Monthly reward budget cap reached'),
    });
    expect(h.riderLedger.recordIncentive).not.toHaveBeenCalled();
    expect(h.notifications.dispatch).not.toHaveBeenCalled();
    expect(h.progress.rows[0]).toMatchObject({ achieved: true, rewardStatus: 'capped' });
  });

  it('reversal recomputes counters and revokes an unspent bonus with a reversing ledger entry', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_weekly_2',
      code: 'WEEKLY_2_TRIPS',
      threshold: 2,
      rewardValuePaise: 20_000,
    });
    await seedRides(h, 2);
    await h.engine.processEvent(
      {
        eventId: 'evt_complete',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_1', riderId: RIDER, completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(h.grants.rows[0].status).toBe('credited');
    const grantId = h.grants.rows[0].grantId;

    // Dispute refund marks one ride as no longer completed.
    const refunded = h.rides.rows.find((row) => row.rideId === 'ride_rider_1_1')!;
    refunded.status = 'refunded';

    const reversal = await h.engine.processEvent(
      {
        eventId: 'evt_reverse',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripReversed,
        payload: {
          rideId: 'ride_rider_1_1',
          riderId: RIDER,
          completedAt: NOW.toISOString(),
          reversedAt: NOW.toISOString(),
          refundPaise: 20_000,
        },
      },
      { now: NOW },
    );
    expect(reversal).toMatchObject({
      status: 'processed',
      grantsRevoked: 1,
      grantsCreated: 0,
    });
    expect(h.grants.rows[0]).toMatchObject({
      grantId,
      status: 'revoked',
      revokedBy: 'milestone_engine',
      revokeReason: expect.stringContaining('Trip reversed'),
    });
    expect(h.progress.rows[0]).toMatchObject({
      completedTrips: 1,
      currentValue: 1,
      achieved: false,
      rewardStatus: 'revoked',
    });
    expect(h.progress.rows[0].achievedAt).toBeUndefined();
    expect(h.riderLedger.appendEntry).toHaveBeenCalledTimes(1);
    expect(h.riderLedger.appendEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY,
        riderId: RIDER,
        type: 'reversal',
        amount: -200,
        referenceType: 'reward_grant_reversal',
        referenceId: grantId,
      }),
    );

    // Replaying the reversal is idempotent (no duplicate reversal entry).
    const replay = await h.engine.processEvent(
      {
        eventId: 'evt_reverse_replay',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripReversed,
        payload: {
          rideId: 'ride_rider_1_1',
          riderId: RIDER,
          completedAt: NOW.toISOString(),
          reversedAt: NOW.toISOString(),
        },
      },
      { now: NOW },
    );
    expect(replay.grantsRevoked).toBe(0);
    expect(h.riderLedger.appendEntry).toHaveBeenCalledTimes(1);
  });

  it('reversal expires unused free-day credits and revokes the issued grant', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_monthly_free',
      code: 'MONTHLY_FREE_DAY',
      periodType: 'month',
      threshold: 2,
      rewardType: 'commission_free_day',
      rewardValuePaise: undefined,
      rewardDays: 1,
    });
    await seedRides(h, 2, { completedAt: NOW });
    await h.engine.processEvent(
      {
        eventId: 'evt_free_complete',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_1', riderId: RIDER, completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(h.grants.rows[0].status).toBe('issued');
    expect(h.credits.rows[0].status).toBe('available');

    h.rides.rows.find((row) => row.rideId === 'ride_rider_1_1')!.status = 'refunded';
    const reversal = await h.engine.processEvent(
      {
        eventId: 'evt_free_reverse',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripReversed,
        payload: {
          rideId: 'ride_rider_1_1',
          riderId: RIDER,
          completedAt: NOW.toISOString(),
          reversedAt: NOW.toISOString(),
        },
      },
      { now: NOW },
    );
    expect(reversal.grantsRevoked).toBe(1);
    expect(h.grants.rows[0].status).toBe('revoked');
    expect(h.credits.rows[0].status).toBe('expired');
    expect(h.riderLedger.appendEntry).not.toHaveBeenCalled();
  });

  it('grants once under concurrent event processing', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_weekly_1',
      code: 'WEEKLY_1_TRIP',
      threshold: 1,
      rewardValuePaise: 20_000,
    });
    await seedRides(h, 1);
    const base = {
      companyId: COMPANY,
      type: MILESTONE_OUTBOX_TYPES.tripCompleted,
      payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: NOW.toISOString() },
    };
    const [a, b] = await Promise.all([
      h.engine.processEvent({ ...base, eventId: 'evt_concurrent_a' }, { now: NOW }),
      h.engine.processEvent({ ...base, eventId: 'evt_concurrent_b' }, { now: NOW }),
    ]);
    expect(a.status).toBe('processed');
    expect(b.status).toBe('processed');
    expect(h.grants.rows).toHaveLength(1);
    expect(h.grants.rows[0].status).toBe('credited');
    expect(h.progress.rows).toHaveLength(1);
    expect(h.progress.rows[0].appliedEventIds.sort()).toEqual([
      'evt_concurrent_a',
      'evt_concurrent_b',
    ]);
  });

  it('skips events when the company has no active reward program', async () => {
    const h = buildHarness();
    const result = await h.engine.processEvent(
      {
        eventId: 'evt_none',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { riderId: RIDER, completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(result).toMatchObject({ status: 'skipped', reason: 'no_active_program' });
    expect(h.grants.rows).toHaveLength(0);
  });

  it('sends 80% and last-trip progress nudges via the deduped notification service', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_weekly_100',
      code: 'WEEKLY_100_TRIPS',
      threshold: 100,
      rewardValuePaise: 20_000,
    });
    await seedRides(h, 80, { completedAt: IN_WEEK });
    await h.engine.processEvent(
      {
        eventId: 'evt_nudge_80',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(h.rewardNotifications.sendOnce).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: COMPANY,
        audience: 'captain',
        subjectId: RIDER,
        eventType: 'milestone.progress_nudge',
        dedupeKey: 'WEEKLY_100_TRIPS:2026-W52:80',
        deepLink: 'wheelhouse-captain://rewards',
      }),
    );

    const last = buildHarness();
    await seedProgram(last);
    await seedRule(last, {
      ruleId: 'rprog_1_weekly_100',
      code: 'WEEKLY_100_TRIPS',
      threshold: 100,
      rewardValuePaise: 20_000,
    });
    await seedRides(last, 99, { completedAt: IN_WEEK });
    await last.engine.processEvent(
      {
        eventId: 'evt_nudge_last',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(last.rewardNotifications.sendOnce).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: 'WEEKLY_100_TRIPS:2026-W52:last',
        title: 'Almost there: WEEKLY_100_TRIPS',
        body: '1 more trip to unlock Rs 200! (2026-W52)',
      }),
    );
  });

  it('emits commission.slab_changed when a trip crosses the #11/#16 slab boundary', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_weekly_1',
      code: 'WEEKLY_1_TRIP',
      threshold: 1,
      rewardValuePaise: 20_000,
    });
    await seedRides(h, 1);
    await h.engine.processEvent(
      {
        eventId: 'evt_slab_11',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(h.realtime.publishToRider).toHaveBeenCalledWith(
      RIDER,
      'commission.slab_changed',
      expect.objectContaining({ tripNumber: 11, rateBps: 1200, slabNumber: 2 }),
    );
    expect(h.rewardsRealtime.publishCaptain).toHaveBeenCalledWith(
      COMPANY,
      RIDER,
      'commission.slab_changed',
      expect.objectContaining({ tripNumber: 11, rateBps: 1200, slabNumber: 2 }),
      NOW,
    );

    const other = buildHarness();
    await seedProgram(other);
    await seedRule(other, {
      ruleId: 'rprog_1_weekly_1',
      code: 'WEEKLY_1_TRIP',
      threshold: 1,
      rewardValuePaise: 20_000,
    });
    await seedRides(other, 1);
    other.commissionSlabs.countQualifyingTripsToday.mockResolvedValue({
      total: 10,
      rides: 10,
      qualifyingJobs: 0,
      parcelMinValuePaise: 10_000,
    });
    await other.engine.processEvent(
      {
        eventId: 'evt_slab_10',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: NOW.toISOString() },
      },
      { now: NOW },
    );
    expect(other.realtime.publishToRider).not.toHaveBeenCalledWith(
      RIDER,
      'commission.slab_changed',
      expect.anything(),
    );
  });

  it('holds milestone cash bonus as pending when KYC/bank payout gate fails, then releases after verification', async () => {
    let gateError: any = new ForbiddenException({
      code: 'BANK_VERIFICATION_REQUIRED',
      reasonCode: 'BANK_DETAILS_MISSING',
      message: 'Bank verification required',
    });
    const captainKyc = {
      ensureBankVerifiedForPayout: jest.fn(async () => {
        if (gateError) throw gateError;
        return { ok: true, bankVerified: true, cached: true, record: {} };
      }),
    };
    const h = buildHarness(captainKyc);
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_weekly_100',
      code: 'WEEKLY_100_TRIPS',
      metric: 'completed_trips',
      periodType: 'week',
      threshold: 100,
      rewardValuePaise: 20_000,
    });
    await seedRides(h, 100, { completedAt: IN_WEEK });

    const event = {
      eventId: 'evt_kyc_blocked',
      companyId: COMPANY,
      type: MILESTONE_OUTBOX_TYPES.tripCompleted,
      payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: NOW.toISOString() },
    };
    const blocked = await h.engine.processEvent(event, { now: NOW });
    expect(blocked).toMatchObject({
      status: 'processed',
      rulesEvaluated: 1,
      grantsCreated: 1,
      grantsFulfilled: 0,
    });
    expect(captainKyc.ensureBankVerifiedForPayout).toHaveBeenCalledWith(
      RIDER,
      COMPANY,
      expect.objectContaining({ now: NOW }),
    );
    expect(h.grants.rows).toHaveLength(1);
    expect(h.grants.rows[0]).toMatchObject({
      status: 'pending',
      note: 'kyc_blocked:BANK_VERIFICATION_REQUIRED',
    });
    expect(h.riderLedger.recordIncentive).not.toHaveBeenCalled();
    expect(
      h.audit.write.mock.calls.some(
        (call: any[]) => call[0]?.action === 'delivery.rewardGrant.blocked',
      ),
    ).toBe(true);

    // After bank verification, the next event releases the pending grant once.
    gateError = null;
    const released = await h.engine.processEvent(
      { ...event, eventId: 'evt_kyc_released' },
      { now: NOW },
    );
    expect(released.grantsCreated).toBe(0);
    expect(released.grantsFulfilled).toBe(1);
    expect(h.grants.rows[0]).toMatchObject({ status: 'credited' });
    expect(h.riderLedger.recordIncentive).toHaveBeenCalledTimes(1);
  });

  it('excludes sub-Rs60, test, invalid-integrity, pair-capped and shared-signal rides from milestones', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_gate_1',
      code: 'WEEKLY_1_GATE',
      threshold: 1,
      rewardValuePaise: 20_000,
    });
    await h.rides.create(
      rideRow({ rideId: 'r_low', fareSnapshot: { totalChargePaise: 5_999 }, completedAt: IN_WEEK }),
    );
    await h.rides.create(
      rideRow({ rideId: 'r_exact', fareSnapshot: { totalChargePaise: 6_000 }, completedAt: IN_WEEK }),
    );
    await h.rides.create(rideRow({ rideId: 'r_test', isTest: true, completedAt: IN_WEEK }));
    await h.rides.create(
      rideRow({ rideId: 'r_cancelled', status: 'cancelled_by_customer', completedAt: IN_WEEK }),
    );
    await h.rides.create(
      rideRow({
        rideId: 'r_zero_distance',
        pickup: { lat: 17.4, lng: 78.4 },
        drop: { lat: 17.4, lng: 78.4 },
        startedAt: IN_WEEK,
        completedAt: IN_WEEK,
        distanceKm: 5,
      }),
    );
    for (let i = 1; i <= 3; i += 1) {
      await h.rides.create(
        rideRow({
          rideId: `r_pair_${i}`,
          customerId: 'cust_same_pair',
          completedAt: new Date(IN_WEEK.getTime() + (i - 1) * 60_000),
        }),
      );
    }
    await h.rides.create(
      rideRow({
        rideId: 'r_signal_own',
        deviceFingerprint: 'device-shared-raw',
        completedAt: new Date(IN_WEEK.getTime() + 5 * 60_000),
      }),
    );
    await h.rides.create(
      rideRow({
        rideId: 'r_signal_other',
        assignment: { riderId: 'rider_2' },
        customerId: 'cust_signal_other',
        deviceFingerprint: 'device-shared-raw',
        completedAt: new Date(IN_WEEK.getTime() + 6 * 60_000),
      }),
    );

    const metrics = await h.engine.computeMetricsForPeriod({
      companyId: COMPANY,
      riderId: RIDER,
      periodType: 'week',
      now: NOW,
    });
    // r_exact + first two same-pair rides only.
    expect(metrics.completedRides).toBe(3);
    expect(metrics.excludedRideIds).toEqual(
      expect.arrayContaining([
        'r_zero_distance',
        'r_pair_3',
        'r_signal_own',
      ]),
    );
    expect(metrics.fraudFlags).toEqual(
      expect.arrayContaining([
        'PICKUP_DROP_TOO_CLOSE',
        'SAME_PAIR_DAILY_CAP',
        'SHARED_DEVICE_SIGNAL',
      ]),
    );
    expect(h.fraudEvents.rows.some((row) => row.reasonCode === 'PICKUP_DROP_TOO_CLOSE')).toBe(true);
    expect(h.fraudEvents.rows.some((row) => row.reasonCode === 'PAIR_DAILY_CAP_EXCEEDED')).toBe(true);
    expect(h.fraudEvents.rows.some((row) => row.riskFlags.includes('SHARED_DEVICE_SIGNAL'))).toBe(true);
    // Raw device identifiers are never persisted in fraud evidence.
    expect(JSON.stringify(h.fraudEvents.rows)).not.toContain('device-shared-raw');
  });

  it('denies milestone qualification and emits a fraud event on cancellation abuse', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_cancel_gate',
      code: 'WEEKLY_1_CANCEL_GATE',
      threshold: 1,
      rewardValuePaise: 20_000,
    });
    await seedRides(h, 1, { completedAt: IN_WEEK });
    for (let i = 0; i < 3; i += 1) {
      await h.rides.create({
        rideId: `r_cancel_abuse_${i}`,
        companyId: COMPANY,
        customerId: `cust_cancel_${i}`,
        status: 'cancelled_by_driver',
        assignment: { riderId: RIDER },
        createdAt: IN_WEEK,
        cancelledAt: IN_WEEK,
      });
    }
    const result = await h.engine.processEvent(
      {
        eventId: 'evt_cancel_abuse',
        companyId: COMPANY,
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: IN_WEEK.toISOString() },
      },
      { now: NOW },
    );
    expect(result.grantsCreated).toBe(0);
    expect(h.grants.rows).toHaveLength(0);
    expect(h.progress.rows[0]).toMatchObject({ achieved: false, rewardStatus: 'in_progress' });
    expect(
      h.fraudEvents.rows.some(
        (row) =>
          row.eventType === 'ride_cancellation_abuse' &&
          row.riskFlags.includes('REPEATED_CANCELLATIONS'),
      ),
    ).toBe(true);
  });

  it('holds cash and Free-Day grants as pending_review until rides settle cleanly', async () => {
    const h = buildHarness();
    await seedProgram(h);
    await seedRule(h, {
      ruleId: 'rprog_1_settlement_hold',
      code: 'WEEKLY_SETTLE_HOLD',
      threshold: 1,
      rewardValuePaise: 20_000,
    });
    await seedRides(h, 1, { completedAt: IN_WEEK, paymentStatus: 'failed' });
    const event = {
      eventId: 'evt_hold_1',
      companyId: COMPANY,
      type: MILESTONE_OUTBOX_TYPES.tripCompleted,
      payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: IN_WEEK.toISOString() },
    };
    const held = await h.engine.processEvent(event, { now: NOW });
    expect(held).toMatchObject({ status: 'processed', grantsCreated: 1, grantsFulfilled: 0 });
    expect(h.grants.rows[0]).toMatchObject({
      status: 'pending_review',
      holdReason: 'PAYMENT_FAILURE',
    });
    expect(h.progress.rows[0]).toMatchObject({ achieved: true, rewardStatus: 'pending_review' });
    expect(h.riderLedger.recordIncentive).not.toHaveBeenCalled();
    expect(h.audit.write.mock.calls.some((call: any[]) => call[0]?.action === 'delivery.rewardGrant.held')).toBe(true);
    expect(h.fraudEvents.rows.some((row) => row.eventType === 'reward_settlement_hold')).toBe(true);

    // Ride settles cleanly -> next reconcile/event releases the grant once.
    h.rides.rows[0].paymentStatus = 'paid';
    const released = await h.engine.processEvent(
      { ...event, eventId: 'evt_hold_release' },
      { now: NOW },
    );
    expect(released).toMatchObject({ grantsCreated: 0, grantsFulfilled: 1 });
    expect(h.grants.rows[0]).toMatchObject({ status: 'credited' });
    expect(h.riderLedger.recordIncentive).toHaveBeenCalledTimes(1);

    const freeDayHarness = buildHarness();
    await seedProgram(freeDayHarness);
    await seedRule(freeDayHarness, {
      ruleId: 'rprog_1_free_hold',
      code: 'MONTHLY_FREE_HOLD',
      periodType: 'month',
      threshold: 1,
      rewardType: 'commission_free_day',
      rewardValuePaise: undefined,
      rewardDays: 1,
    });
    await seedRides(freeDayHarness, 1, {
      completedAt: NOW,
      paymentStatus: 'failed',
    });
    const freeEvent = {
      eventId: 'evt_free_hold',
      companyId: COMPANY,
      type: MILESTONE_OUTBOX_TYPES.tripCompleted,
      payload: { rideId: 'ride_rider_1_0', riderId: RIDER, completedAt: NOW.toISOString() },
    };
    const freeHeld = await freeDayHarness.engine.processEvent(freeEvent, { now: NOW });
    expect(freeHeld).toMatchObject({ grantsCreated: 1, grantsFulfilled: 0 });
    expect(freeDayHarness.grants.rows[0].status).toBe('pending_review');
    expect(freeDayHarness.credits.rows).toHaveLength(0);
    freeDayHarness.rides.rows[0].paymentStatus = 'paid';
    const freeReleased = await freeDayHarness.engine.processEvent(
      { ...freeEvent, eventId: 'evt_free_release' },
      { now: NOW },
    );
    expect(freeReleased.grantsFulfilled).toBe(1);
    expect(freeDayHarness.grants.rows[0].status).toBe('issued');
    expect(freeDayHarness.credits.rows).toHaveLength(1);
    expect(freeDayHarness.credits.rows[0].status).toBe('available');
  });
});
