import {
  RIDE_LOYALTY_DEFAULTS,
  RIDE_LOYALTY_DISCLOSURE,
  RIDE_LOYALTY_ENV,
  buildRideLoyaltyTiers,
  computeCaptainLoyaltyStreaks,
  computeCustomerLoyaltyStreaks,
  deterministicLoyaltyProfileId,
  loyaltyBadgeRuleCode,
  loyaltyIstDayKey,
  loyaltyIstMonthKey,
  loyaltyIstWeekKey,
  nextLoyaltyIstDayReset,
  nextLoyaltyIstMonthReset,
  nextLoyaltyIstWeekReset,
  previousLoyaltyIstMonthKey,
  previousLoyaltyIstWeekKey,
  resolveRideLoyaltyConfig,
  resolveRideLoyaltyTier,
  selectRideLoyaltyBadgeAwards,
} from './ride-loyalty.rules';

const CONFIG = resolveRideLoyaltyConfig({});
const NOW = new Date('2026-12-23T07:00:00.000Z'); // Wednesday 12:30 IST

describe('loyalty streak, tier and perk rules (P2.5)', () => {
  it('resolves config defaults, env overrides, monotonic thresholds and milestone parsing', () => {
    expect(CONFIG).toMatchObject({
      customerThresholds: [10, 30, 60],
      captainThresholds: [100, 300, 600],
      customerWeekMilestones: [4, 12, 26],
      customerMonthMilestones: [3, 6, 12],
      captainDayMilestones: [7, 14, 30],
      captainDailyMinTrips: 12,
    });
    expect(RIDE_LOYALTY_DEFAULTS.captainDailyMinTrips).toBe(12);
    expect(RIDE_LOYALTY_DISCLOSURE).toContain('IST');
    const custom = resolveRideLoyaltyConfig({
      [RIDE_LOYALTY_ENV.customerSilverRides]: '5',
      [RIDE_LOYALTY_ENV.customerGoldRides]: '2',
      [RIDE_LOYALTY_ENV.customerPlatinumRides]: '8',
      [RIDE_LOYALTY_ENV.captainSilverTrips]: '20',
      [RIDE_LOYALTY_ENV.captainGoldTrips]: '15',
      [RIDE_LOYALTY_ENV.captainPlatinumTrips]: '40',
      [RIDE_LOYALTY_ENV.customerWeekMilestones]: '8, 2, 4, 2, bad',
      [RIDE_LOYALTY_ENV.customerMonthMilestones]: '',
      [RIDE_LOYALTY_ENV.captainDayMilestones]: '5,10',
      [RIDE_LOYALTY_ENV.captainDailyMinTrips]: '0',
    });
    expect(custom.customerThresholds).toEqual([5, 5, 8]);
    expect(custom.captainThresholds).toEqual([20, 20, 40]);
    expect(custom.customerWeekMilestones).toEqual([2, 4, 8]);
    expect(custom.customerMonthMilestones).toEqual([3, 6, 12]);
    expect(custom.captainDayMilestones).toEqual([5, 10]);
    expect(custom.captainDailyMinTrips).toBe(1);
  });

  it('computes deterministic IST week/month/day keys and reset boundaries', () => {
    // Sunday 23:59:59 IST == 18:29:59Z; Monday 00:00 IST == 18:30Z Sunday UTC.
    expect(loyaltyIstWeekKey('2026-12-27T18:29:59.000Z')).toBe('2026-12-21');
    expect(loyaltyIstWeekKey('2026-12-27T18:30:00.000Z')).toBe('2026-12-28');
    expect(loyaltyIstDayKey('2026-12-27T18:29:59.000Z')).toBe('2026-12-27');
    expect(loyaltyIstDayKey('2026-12-27T18:30:00.000Z')).toBe('2026-12-28');
    expect(loyaltyIstMonthKey('2027-01-31T18:29:59.000Z')).toBe('2027-01');
    expect(loyaltyIstMonthKey('2027-01-31T18:30:00.000Z')).toBe('2027-02');
    expect(previousLoyaltyIstWeekKey('2026-12-28')).toBe('2026-12-21');
    expect(previousLoyaltyIstWeekKey('2026-01-05')).toBe('2025-12-29');
    expect(previousLoyaltyIstMonthKey('2027-01')).toBe('2026-12');
    expect(previousLoyaltyIstMonthKey('2026-12')).toBe('2026-11');
    expect(loyaltyIstWeekKey(NOW)).toBe('2026-12-21');
    expect(nextLoyaltyIstWeekReset(NOW).toISOString()).toBe('2026-12-27T18:30:00.000Z');
    expect(nextLoyaltyIstMonthReset(NOW).toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(nextLoyaltyIstDayReset(NOW).toISOString()).toBe('2026-12-23T18:30:00.000Z');
  });

  it('computes customer weekly/monthly streaks with current-period grace and deterministic resets', () => {
    const w1 = '2026-12-08T06:00:00.000Z'; // week Dec 7
    const w2 = '2026-12-15T06:00:00.000Z'; // week Dec 14
    const w3 = '2026-12-22T06:00:00.000Z'; // week Dec 21
    const consecutive = computeCustomerLoyaltyStreaks([w1, w2, w3], NOW);
    expect(consecutive).toMatchObject({
      currentWeeks: 3,
      bestWeeks: 3,
      currentWeekQualified: true,
      currentWeekKey: '2026-12-21',
    });
    // Current week not yet ridden: previous week grace keeps streak alive.
    const grace = computeCustomerLoyaltyStreaks([w1, w2], NOW);
    expect(grace).toMatchObject({ currentWeeks: 2, bestWeeks: 2, currentWeekQualified: false });
    // Missed full middle week: reset to current run, best remembered.
    const gap = computeCustomerLoyaltyStreaks([w1, w3], NOW);
    expect(gap).toMatchObject({ currentWeeks: 1, bestWeeks: 1 });
    // Missed both current and previous week: streak resets to 0.
    const reset = computeCustomerLoyaltyStreaks([w1], NOW);
    expect(reset).toMatchObject({ currentWeeks: 0, bestWeeks: 1 });
    // Duplicate rides in same week count once for streaks.
    expect(
      computeCustomerLoyaltyStreaks([w1, w1, w2, w2], NOW).currentWeeks,
    ).toBe(2);

    const m1 = '2026-10-10T06:00:00.000Z';
    const m2 = '2026-11-10T06:00:00.000Z';
    const m3 = '2026-12-10T06:00:00.000Z';
    expect(computeCustomerLoyaltyStreaks([m1, m2, m3], NOW)).toMatchObject({
      currentMonths: 3,
      bestMonths: 3,
      currentMonthQualified: true,
      currentMonthKey: '2026-12',
    });
    expect(computeCustomerLoyaltyStreaks([m1, m2], NOW)).toMatchObject({
      currentMonths: 2,
      currentMonthQualified: false,
    });
    expect(computeCustomerLoyaltyStreaks([m1, '2026-12-10T06:00:00.000Z'], NOW)).toMatchObject({
      currentMonths: 1,
      bestMonths: 1,
    });
    expect(computeCustomerLoyaltyStreaks([], NOW)).toMatchObject({
      currentWeeks: 0,
      bestWeeks: 0,
      currentMonths: 0,
      bestMonths: 0,
    });
  });

  it('computes captain daily streaks requiring min trips/day with current-day grace', () => {
    const day = (key: string, hourUtc = 6) =>
      Array.from({ length: 12 }, (_, i) =>
        `${key}T${String(hourUtc).padStart(2, '0')}:${String(i).padStart(2, '0')}:00.000Z`,
      );
    const twoDays = [...day('2026-12-22'), ...day('2026-12-23')];
    expect(computeCaptainLoyaltyStreaks(twoDays, NOW, 12)).toMatchObject({
      currentDays: 2,
      bestDays: 2,
      currentDayKey: '2026-12-23',
      currentDayQualified: true,
      minTripsPerDay: 12,
    });
    const elevenToday = [...day('2026-12-22'), ...day('2026-12-23').slice(0, 11)];
    // Today is not qualifying yet and previous day is, so grace keeps 1-day streak.
    expect(computeCaptainLoyaltyStreaks(elevenToday, NOW, 12)).toMatchObject({
      currentDays: 1,
      currentDayQualified: false,
    });
    // Missed yesterday fully resets today's streak even if today qualifies.
    expect(
      computeCaptainLoyaltyStreaks([...day('2026-12-21'), ...day('2026-12-23')], NOW, 12),
    ).toMatchObject({ currentDays: 1, bestDays: 1 });
    expect(computeCaptainLoyaltyStreaks(day('2026-12-23'), NOW, 10).currentDays).toBe(1);
    expect(computeCaptainLoyaltyStreaks([], NOW, 12)).toMatchObject({
      currentDays: 0,
      bestDays: 0,
    });
  });

  it('resolves tiers, progress, perks and highest-only badge awards without retroactive backfill', () => {
    const bronze = resolveRideLoyaltyTier('customer', 0, CONFIG);
    expect(bronze.tier.code).toBe('bronze');
    expect(bronze.tier.perks).toEqual([]);
    expect(bronze.tiers).toHaveLength(4);
    expect(resolveRideLoyaltyTier('customer', 9, CONFIG)).toMatchObject({
      tier: { code: 'bronze', rank: 1 },
      nextTier: { code: 'silver', minCompletedTrips: 10 },
      progressPct: 90,
      tripsToNextTier: 1,
    });
    const silver = resolveRideLoyaltyTier('customer', 10, CONFIG);
    expect(silver).toMatchObject({
      tier: { code: 'silver', rank: 2, badgeCode: 'loyalty_customer_silver' },
      nextTier: { code: 'gold', minCompletedTrips: 30 },
      progressPct: 0,
      tripsToNextTier: 20,
    });
    expect(silver.tier.perks.map((perk) => perk.code)).toEqual([
      'priority_support',
      'free_cancellations',
    ]);
    const gold = resolveRideLoyaltyTier('customer', 30, CONFIG);
    expect(gold.tier.perks.find((perk) => perk.code === 'pass_discount')).toMatchObject({
      value: 1000,
      valueLabel: '10% off',
    });
    expect(gold.tier.perks.find((perk) => perk.code === 'free_cancellations')?.value).toBe(2);
    const platinum = resolveRideLoyaltyTier('customer', 600, CONFIG);
    expect(platinum).toMatchObject({
      tier: { code: 'platinum', rank: 4 },
      nextTier: null,
      progressPct: 100,
      tripsToNextTier: 0,
    });
    expect(platinum.tier.perks.find((perk) => perk.code === 'pass_discount')?.value).toBe(1500);
    const captainGold = resolveRideLoyaltyTier('captain', 300, CONFIG);
    expect(captainGold.tier).toMatchObject({
      code: 'gold',
      badgeCode: 'loyalty_captain_gold',
      badgeTitle: 'Gold Captain Badge',
    });
    expect(captainGold.tier.perks.some((perk) => perk.code === 'priority_support')).toBe(true);
    expect(buildRideLoyaltyTiers('captain', CONFIG).map((tier) => tier.code)).toEqual([
      'bronze',
      'silver',
      'gold',
      'platinum',
    ]);

    // First evaluation at Platinum + 12-week/6-month streak grants only the
    // highest badge per axis (no Silver/Gold or 4-week/3-month backfill).
    const customerAwards = selectRideLoyaltyBadgeAwards({
      audience: 'customer',
      tier: platinum.tier,
      customerStreaks: {
        currentWeeks: 12,
        bestWeeks: 12,
        currentMonths: 6,
        bestMonths: 6,
        currentWeekKey: '2026-12-21',
        currentMonthKey: '2026-12',
        currentWeekQualified: true,
        currentMonthQualified: true,
        weekResetsAt: new Date(NOW),
        monthResetsAt: new Date(NOW),
      },
      config: CONFIG,
    });
    expect(customerAwards.map((award) => award.code)).toEqual([
      'loyalty_customer_platinum',
      'loyalty_customer_week_streak_12',
      'loyalty_customer_month_streak_6',
    ]);
    expect(customerAwards.map((award) => award.kind)).toEqual([
      'tier',
      'week_streak',
      'month_streak',
    ]);
    expect(
      selectRideLoyaltyBadgeAwards({
        audience: 'customer',
        tier: bronze.tier,
        customerStreaks: {
          currentWeeks: 3,
          bestWeeks: 5,
          currentMonths: 2,
          bestMonths: 4,
          currentWeekKey: '2026-12-21',
          currentMonthKey: '2026-12',
          currentWeekQualified: true,
          currentMonthQualified: true,
          weekResetsAt: new Date(NOW),
          monthResetsAt: new Date(NOW),
        },
        config: CONFIG,
      }),
    ).toEqual([]);

    const captainAwards = selectRideLoyaltyBadgeAwards({
      audience: 'captain',
      tier: captainGold.tier,
      captainStreaks: {
        currentDays: 30,
        bestDays: 30,
        currentDayKey: '2026-12-23',
        currentDayQualified: true,
        minTripsPerDay: 12,
        dayResetsAt: new Date(NOW),
      },
      config: CONFIG,
    });
    expect(captainAwards.map((award) => award.code)).toEqual([
      'loyalty_captain_gold',
      'loyalty_captain_day_streak_30',
    ]);
    expect(deterministicLoyaltyProfileId({ companyId: 'c', audience: 'customer', subjectId: 'u' })).toMatch(
      /^loy_[0-9a-f]{24}$/,
    );
    expect(loyaltyBadgeRuleCode('loyalty_customer_gold')).toBe('LOYALTY_CUSTOMER_GOLD');
  });
});
