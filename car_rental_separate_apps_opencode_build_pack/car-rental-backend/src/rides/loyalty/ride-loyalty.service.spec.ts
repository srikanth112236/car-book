import { createInMemoryModel } from '../rides/ride-test.models';
import { deterministicGrantId } from '../../delivery/rewards/milestone-engine.rules';
import { RideLoyaltyService, RIDE_LOYALTY_AUDIT_ACTIONS } from './ride-loyalty.service';

const NOW = new Date('2026-12-23T07:00:00.000Z');
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  RIDES_ENABLED: 'true',
  RIDES_LOYALTY_STREAKS_ENABLED: 'true',
  RIDE_LOYALTY_CUSTOMER_SILVER_RIDES: '2',
  RIDE_LOYALTY_CUSTOMER_GOLD_RIDES: '4',
  RIDE_LOYALTY_CUSTOMER_PLATINUM_RIDES: '6',
  RIDE_LOYALTY_CAPTAIN_SILVER_TRIPS: '3',
  RIDE_LOYALTY_CAPTAIN_GOLD_TRIPS: '5',
  RIDE_LOYALTY_CAPTAIN_PLATINUM_TRIPS: '7',
  RIDE_LOYALTY_CUSTOMER_WEEK_STREAK_MILESTONES: '2,4',
  RIDE_LOYALTY_CUSTOMER_MONTH_STREAK_MILESTONES: '2,3',
  RIDE_LOYALTY_CAPTAIN_DAY_STREAK_MILESTONES: '2,3',
  RIDE_LOYALTY_CAPTAIN_DAILY_MIN_TRIPS: '2',
};
const CUSTOMER = { companyId: 'comp_a', customerId: 'cust_a' } as any;
const CAPTAIN = { companyId: 'comp_a', riderId: 'rider_a' } as any;

function setup() {
  const profiles = createInMemoryModel({
    name: 'loyalty_profiles',
    unique: [
      { name: 'ux_loyalty_profiles_profile_id', fields: ['profileId'] },
      { name: 'ux_loyalty_profiles_company_audience_subject', fields: ['companyId', 'audience', 'subjectId'] },
    ],
  });
  const grants = createInMemoryModel({
    name: 'reward_grants',
    unique: [
      { name: 'ux_reward_grants_grant_id', fields: ['grantId'] },
      { name: 'ux_reward_grants_period', fields: ['companyId', 'audience', 'subjectId', 'ruleId', 'periodKey'] },
    ],
  });
  const rides = createInMemoryModel({ name: 'rides', unique: [{ name: 'ux_rides_ride_id', fields: ['rideId'] }] });
  const jobs = createInMemoryModel({ name: 'deliveryjobs', unique: [{ name: 'ux_deliveryjobs_job_id', fields: ['jobId'] }] });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const service = new RideLoyaltyService(
    profiles.model as any,
    grants.model as any,
    rides.model as any,
    jobs.model as any,
    audit as any,
  );
  return { profiles, grants, rides, jobs, audit, service };
}

type Harness = ReturnType<typeof setup>;

async function addRide(
  h: Harness,
  input: {
    rideId: string;
    at: string;
    companyId?: string;
    customerId?: string;
    riderId?: string;
  },
) {
  return h.rides.model.create({
    rideId: input.rideId,
    companyId: input.companyId ?? 'comp_a',
    customerId: input.customerId ?? 'cust_a',
    status: 'completed',
    paymentStatus: 'paid',
    completedAt: new Date(input.at),
    fareSnapshot: { totalChargePaise: 15_000 },
    assignment: { riderId: input.riderId ?? 'rider_a' },
  });
}

async function addDeliveredJob(
  h: Harness,
  input: { jobId: string; at: string; companyId?: string; riderId?: string },
) {
  return h.jobs.model.create({
    jobId: input.jobId,
    companyId: input.companyId ?? 'comp_a',
    status: 'delivered',
    paymentStatus: 'paid',
    deliveredAt: new Date(input.at),
    timeline: [{ status: 'delivered', at: new Date(input.at) }],
    pricingSnapshot: { total: 150 },
    assignment: { riderId: input.riderId ?? 'rider_a' },
  });
}

describe('RideLoyaltyService (P2.5 loyalty streaks, tiers and grants)', () => {
  it('ignores completed rides below the Rs 60 floor for loyalty trips/streaks', async () => {
    const h = setup();
    await addRide(h, { rideId: 'rd_ok', at: '2026-12-23T06:00:00.000Z' });
    await h.rides.model.create({
      rideId: 'rd_low',
      companyId: 'comp_a',
      customerId: 'cust_a',
      status: 'completed',
      paymentStatus: 'paid',
      completedAt: new Date('2026-12-23T06:30:00.000Z'),
      fareSnapshot: { totalChargePaise: 5_999 },
    });
    const snap = await h.service.getCustomerSnapshot(CUSTOMER, { now: NOW, env: ENV });
    const lowSnap = await h.service.getCaptainSnapshot(CAPTAIN, { now: NOW, env: ENV });
    expect(snap.tierProgress.completedTrips).toBe(1);
    expect(lowSnap.tierProgress.completedTrips).toBe(1);
  });

  it('computes customer tier/streaks/perks and grants only the highest badges once with deterministic lifetime grants', async () => {
    const h = setup();
    const rides = [
      ['rd_1', '2026-10-10T06:00:00.000Z'],
      ['rd_2', '2026-11-10T06:00:00.000Z'],
      ['rd_3', '2026-12-08T06:00:00.000Z'],
      ['rd_4', '2026-12-15T06:00:00.000Z'],
      ['rd_5', '2026-12-22T06:00:00.000Z'],
      ['rd_6', '2026-12-23T06:00:00.000Z'],
    ] as const;
    for (const [rideId, at] of rides) await addRide(h, { rideId, at });

    const snap = await h.service.getCustomerSnapshot(CUSTOMER, { now: NOW, env: ENV });
    expect(snap).toMatchObject({
      audience: 'customer',
      companyId: 'comp_a',
      subjectId: 'cust_a',
      timezone: 'Asia/Kolkata',
      asOf: NOW.toISOString(),
      tier: {
        code: 'platinum',
        name: 'Platinum',
        rank: 4,
        minCompletedTrips: 6,
        badgeCode: 'loyalty_customer_platinum',
      },
      tierProgress: {
        completedTrips: 6,
        currentTierMinTrips: 6,
        tripsToNextTier: 0,
        progressPct: 100,
      },
      streaks: {
        weekly: { current: 3, best: 3, weekKey: '2026-12-21', currentWeekQualified: true },
        monthly: { current: 3, best: 3, monthKey: '2026-12', currentMonthQualified: true },
      },
    });
    expect(snap.tierProgress.nextTierCode).toBeUndefined();
    expect(snap.perks.map((perk: any) => perk.code)).toEqual([
      'priority_support',
      'pass_discount',
      'free_cancellations',
    ]);
    expect(snap.perks.find((perk: any) => perk.code === 'pass_discount')).toMatchObject({
      value: 1500,
      valueLabel: '15% off',
    });
    expect(snap.perks.find((perk: any) => perk.code === 'free_cancellations')?.value).toBe(4);
    // First evaluation at Platinum + 12-week? no: 3-week/3-month current streak
    // grants only current highest: platinum, week 2 milestone, month 3 milestone.
    expect(snap.badges.map((badge: any) => badge.code)).toEqual([
      'loyalty_customer_platinum',
      'loyalty_customer_week_streak_2',
      'loyalty_customer_month_streak_3',
    ]);
    expect(snap.badges.map((badge: any) => badge.kind)).toEqual([
      'tier',
      'week_streak',
      'month_streak',
    ]);
    expect(h.grants.rows).toHaveLength(3);
    for (const grant of h.grants.rows) {
      expect(grant).toMatchObject({
        companyId: 'comp_a',
        audience: 'customer',
        subjectId: 'cust_a',
        periodKey: 'lifetime',
        periodType: 'lifetime',
        rewardType: 'loyalty_badge',
        status: 'issued',
        monthKey: '2026-12',
        createdBy: 'loyalty_engine',
      });
      expect(grant.ruleCode).toMatch(/^LOYALTY_CUSTOMER_/);
      expect(String(grant.ruleId)).toMatch(/^loyalty_customer_/);
    }
    expect(new Set(h.grants.rows.map((grant) => grant.grantId)).size).toBe(3);
    expect(h.audit.write).toHaveBeenCalledTimes(3);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: RIDE_LOYALTY_AUDIT_ACTIONS.badgeGranted,
        actorId: 'loyalty_engine',
        entityId: expect.stringMatching(/^rg_/),
      }),
    );
    expect(snap.grants).toHaveLength(3);
    expect(snap.disclosure).toContain('IST');
    expect(h.profiles.rows).toHaveLength(1);
    expect(h.profiles.rows[0]).toMatchObject({
      companyId: 'comp_a',
      audience: 'customer',
      subjectId: 'cust_a',
      tierCode: 'platinum',
      tierRank: 4,
      completedTrips: 6,
      weeklyCurrent: 3,
      weeklyBest: 3,
      monthlyCurrent: 3,
      monthlyBest: 3,
    });
    expect(h.profiles.rows[0].badges).toHaveLength(3);
    expect(h.profiles.rows[0].grantIds).toHaveLength(3);

    // Repeat evaluation: no duplicate grants, badges or profile rows.
    const second = await h.service.getCustomerSnapshot(CUSTOMER, { now: NOW, env: ENV });
    expect(h.grants.rows).toHaveLength(3);
    expect(h.profiles.rows).toHaveLength(1);
    expect(second.badges.map((badge: any) => badge.code)).toEqual(
      snap.badges.map((badge: any) => badge.code),
    );
    expect(second.badges.map((badge: any) => badge.grantId)).toEqual(
      snap.badges.map((badge: any) => badge.grantId),
    );
    expect(h.audit.write).toHaveBeenCalledTimes(3);
  });

  it('upgrades tiers incrementally and never backfills lower tier/streak badges on first high evaluation', async () => {
    const h = setup();
    const customer = { companyId: 'comp_a', customerId: 'cust_up' } as any;
    await addRide(h, { rideId: 'u1', at: '2026-12-22T06:00:00.000Z', customerId: 'cust_up' });
    await addRide(h, { rideId: 'u2', at: '2026-12-23T06:00:00.000Z', customerId: 'cust_up' });
    const silver = await h.service.getCustomerSnapshot(customer, { now: NOW, env: ENV });
    expect(silver.tier.code).toBe('silver');
    expect(silver.badges.map((b: any) => b.code)).toEqual(['loyalty_customer_silver']);
    expect(silver.streaks.weekly.current).toBe(1);
    expect(h.grants.rows).toHaveLength(1);

    await addRide(h, { rideId: 'u3', at: '2026-12-22T07:00:00.000Z', customerId: 'cust_up' });
    await addRide(h, { rideId: 'u4', at: '2026-12-23T07:00:00.000Z', customerId: 'cust_up' });
    const gold = await h.service.getCustomerSnapshot(customer, { now: NOW, env: ENV });
    expect(gold.tier.code).toBe('gold');
    expect(gold.badges.map((b: any) => b.code)).toEqual([
      'loyalty_customer_silver',
      'loyalty_customer_gold',
    ]);
    expect(h.grants.rows).toHaveLength(2);

    await addRide(h, { rideId: 'u5', at: '2026-12-22T08:00:00.000Z', customerId: 'cust_up' });
    await addRide(h, { rideId: 'u6', at: '2026-12-23T08:00:00.000Z', customerId: 'cust_up' });
    await addRide(h, { rideId: 'u7', at: '2026-12-15T08:00:00.000Z', customerId: 'cust_up' });
    await addRide(h, { rideId: 'u8', at: '2026-12-15T09:00:00.000Z', customerId: 'cust_up' });
    const platinum = await h.service.getCustomerSnapshot(customer, { now: NOW, env: ENV });
    expect(platinum.tier.code).toBe('platinum');
    expect(platinum.streaks.weekly.current).toBe(2);
    expect(platinum.badges.map((b: any) => b.code)).toEqual([
      'loyalty_customer_silver',
      'loyalty_customer_gold',
      'loyalty_customer_platinum',
      'loyalty_customer_week_streak_2',
    ]);
    expect(h.grants.rows).toHaveLength(4);

    // A brand new customer evaluated directly at 6 rides gets only platinum
    // (plus streak badges), never silver/gold retroactively.
    const high = setup();
    const vip = { companyId: 'comp_a', customerId: 'cust_vip' } as any;
    for (let i = 0; i < 6; i += 1) {
      await addRide(high, {
        rideId: `v${i}`,
        at: i < 3 ? '2026-12-22T06:00:00.000Z' : '2026-12-23T06:00:00.000Z',
        customerId: 'cust_vip',
      });
    }
    const vipSnap = await high.service.getCustomerSnapshot(vip, { now: NOW, env: ENV });
    expect(vipSnap.badges.map((b: any) => b.code)).toEqual(['loyalty_customer_platinum']);
    expect(high.grants.rows).toHaveLength(1);
  });

  it('resets streaks deterministically after a missed full IST period while preserving lifetime badges/grants', async () => {
    const h = setup();
    const customer = { companyId: 'comp_a', customerId: 'cust_reset' } as any;
    await addRide(h, { rideId: 'r1', at: '2026-12-08T06:00:00.000Z', customerId: 'cust_reset' });
    await addRide(h, { rideId: 'r2', at: '2026-12-15T06:00:00.000Z', customerId: 'cust_reset' });

    // Current week (Dec 21) has no ride yet -> grace keeps 2-week streak.
    const grace = await h.service.getCustomerSnapshot(customer, { now: NOW, env: ENV });
    expect(grace.streaks.weekly).toMatchObject({
      current: 2,
      best: 2,
      currentWeekQualified: false,
      weekKey: '2026-12-21',
    });
    expect(grace.badges.map((b: any) => b.code)).toContain('loyalty_customer_week_streak_2');
    const grantsAfterGrace = h.grants.rows.length;

    // Now a full missed week (Dec 21) has elapsed: streak resets to 0.
    const resetAt = new Date('2026-12-30T07:00:00.000Z'); // week key Dec 28
    const reset = await h.service.getCustomerSnapshot(customer, { now: resetAt, env: ENV });
    expect(reset.streaks.weekly).toMatchObject({
      current: 0,
      best: 2,
      currentWeekQualified: false,
      weekKey: '2026-12-28',
    });
    expect(reset.badges.map((b: any) => b.code)).toEqual(grace.badges.map((b: any) => b.code));
    expect(h.grants.rows).toHaveLength(grantsAfterGrace);
    expect(h.profiles.rows[0]).toMatchObject({ weeklyCurrent: 0, weeklyBest: 2 });
  });

  it('reuses a pre-existing rewards grant row for the same lifetime rule without creating duplicate grants', async () => {
    const h = setup();
    const customer = { companyId: 'comp_a', customerId: 'cust_pre' } as any;
    await addRide(h, { rideId: 'p1', at: '2026-12-22T06:00:00.000Z', customerId: 'cust_pre' });
    await addRide(h, { rideId: 'p2', at: '2026-12-23T06:00:00.000Z', customerId: 'cust_pre' });
    const ruleId = 'loyalty_customer_silver';
    const grantId = deterministicGrantId({
      companyId: 'comp_a',
      audience: 'customer',
      subjectId: 'cust_pre',
      ruleId,
      periodKey: 'lifetime',
    });
    await h.grants.model.create({
      grantId,
      companyId: 'comp_a',
      audience: 'customer',
      subjectId: 'cust_pre',
      ruleId,
      ruleCode: 'LOYALTY_CUSTOMER_SILVER',
      periodType: 'lifetime',
      periodKey: 'lifetime',
      monthKey: '2026-12',
      rewardType: 'loyalty_badge',
      status: 'issued',
      note: 'Silver Loyalty Badge',
      grantedAt: new Date('2026-12-23T06:30:00.000Z'),
      version: 1,
    });
    const snap = await h.service.getCustomerSnapshot(customer, { now: NOW, env: ENV });
    expect(h.grants.rows).toHaveLength(1);
    expect(snap.badges).toEqual([
      expect.objectContaining({
        code: 'loyalty_customer_silver',
        grantId,
        title: 'Silver Loyalty Badge',
      }),
    ]);
    expect(h.audit.write).not.toHaveBeenCalled();
  });

  it('counts captain completed rides + delivered jobs toward IST daily streaks, tiers and badge grants', async () => {
    const h = setup();
    await addRide(h, { rideId: 'c1', at: '2026-12-22T06:00:00.000Z' });
    await addRide(h, { rideId: 'c2', at: '2026-12-22T07:00:00.000Z' });
    await addDeliveredJob(h, { jobId: 'j1', at: '2026-12-22T08:00:00.000Z' });
    await addRide(h, { rideId: 'c3', at: '2026-12-23T06:00:00.000Z' });
    await addRide(h, { rideId: 'c4', at: '2026-12-23T07:00:00.000Z' });
    // Cancelled/undelivered jobs do not count.
    await h.jobs.model.create({
      jobId: 'j_ignore',
      companyId: 'comp_a',
      status: 'cancelled',
      assignment: { riderId: 'rider_a' },
      deliveredAt: new Date('2026-12-21T06:00:00.000Z'),
    });

    const snap = await h.service.getCaptainSnapshot(CAPTAIN, { now: NOW, env: ENV });
    expect(snap).toMatchObject({
      audience: 'captain',
      subjectId: 'rider_a',
      tier: { code: 'gold', rank: 3, badgeCode: 'loyalty_captain_gold' },
      tierProgress: { completedTrips: 5, tripsToNextTier: 2, progressPct: 0 },
      streaks: {
        daily: {
          current: 2,
          best: 2,
          dayKey: '2026-12-23',
          currentDayQualified: true,
          minTripsPerDay: 2,
        },
      },
    });
    expect(snap.perks.map((perk: any) => perk.code)).toEqual([
      'priority_support',
      'free_cancellations',
    ]);
    expect(snap.perks.find((perk: any) => perk.code === 'free_cancellations')?.value).toBe(2);
    expect(snap.badges.map((badge: any) => badge.code)).toEqual([
      'loyalty_captain_gold',
      'loyalty_captain_day_streak_2',
    ]);
    expect(snap.streaks.weekly).toBeUndefined();
    expect(snap.streaks.monthly).toBeUndefined();
    expect(h.grants.rows).toHaveLength(2);
    expect(h.profiles.rows).toHaveLength(1);
    expect(h.profiles.rows[0]).toMatchObject({
      audience: 'captain',
      subjectId: 'rider_a',
      completedTrips: 5,
      dailyCurrent: 2,
      dailyBest: 2,
    });

    // Captain with below-threshold trips/day gets no daily streak and bronze.
    const h2 = setup();
    const otherCaptain = { companyId: 'comp_a', riderId: 'rider_b' } as any;
    await addRide(h2, { rideId: 'b1', at: '2026-12-23T06:00:00.000Z', riderId: 'rider_b' });
    const low = await h2.service.getCaptainSnapshot(otherCaptain, { now: NOW, env: ENV });
    expect(low.tier.code).toBe('bronze');
    expect(low.streaks.daily).toMatchObject({ current: 0, best: 0, currentDayQualified: false });
    expect(low.badges).toEqual([]);
    expect(h2.grants.rows).toHaveLength(0);
    expect(low.perks).toEqual([]);
  });

  it('keeps loyalty snapshots and grants isolated per tenant and subject and ignores non-loyalty reward grants', async () => {
    const h = setup();
    await addRide(h, { rideId: 'a1', at: '2026-12-22T06:00:00.000Z', companyId: 'comp_a', customerId: 'shared_id' });
    await addRide(h, { rideId: 'a2', at: '2026-12-23T06:00:00.000Z', companyId: 'comp_a', customerId: 'shared_id' });
    await addRide(h, { rideId: 'b1', at: '2026-12-22T06:00:00.000Z', companyId: 'comp_b', customerId: 'shared_id' });
    // A non-loyalty rewards-engine grant for the same subject must not appear
    // in loyalty grantIds / grants summaries or satisfy a badge rule.
    await h.grants.model.create({
      grantId: 'rg_other_program',
      companyId: 'comp_a',
      audience: 'customer',
      subjectId: 'shared_id',
      ruleId: 'weekly_rides_5',
      ruleCode: 'WEEKLY_RIDES_5',
      periodType: 'weekly',
      periodKey: '2026-12-21',
      monthKey: '2026-12',
      rewardType: 'cashback_wallet',
      status: 'issued',
      grantedAt: new Date('2026-12-23T06:00:00.000Z'),
    });

    const snapA = await h.service.getCustomerSnapshot(
      { companyId: 'comp_a', customerId: 'shared_id' } as any,
      { now: NOW, env: ENV },
    );
    const snapB = await h.service.getCustomerSnapshot(
      { companyId: 'comp_b', customerId: 'shared_id' } as any,
      { now: NOW, env: ENV },
    );
    expect(snapA.tierProgress.completedTrips).toBe(2);
    expect(snapA.tier.code).toBe('silver');
    expect(snapB.tierProgress.completedTrips).toBe(1);
    expect(snapB.tier.code).toBe('bronze');
    expect(snapB.badges).toEqual([]);
    expect(h.profiles.rows).toHaveLength(2);
    expect(h.profiles.rows.find((row) => row.companyId === 'comp_a')?.grantIds).toEqual([
      expect.stringMatching(/^rg_/),
    ]);
    expect(snapA.grants).toHaveLength(1);
    expect(snapA.grants[0]).toMatchObject({
      ruleCode: 'LOYALTY_CUSTOMER_SILVER',
      rewardType: 'loyalty_badge',
    });
    expect(snapA.grants.some((grant: any) => grant.grantId === 'rg_other_program')).toBe(false);
    expect(h.grants.rows.filter((row) => row.companyId === 'comp_a')).toHaveLength(2);
  });
});
