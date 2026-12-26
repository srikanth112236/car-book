import {
  DEFAULT_CREDIT_EXPIRY_DAYS,
  DEFAULT_MAX_CANCEL_RATE_BPS,
  DEFAULT_MIN_ACCEPTANCE_RATE_BPS,
  buildDefaultCaptainRules,
  buildDefaultCustomerRules,
  buildDefaultRewardProgram,
} from './reward-defaults';

describe('reward-defaults (v3 locked rules)', () => {
  it('builds program defaults with v3 customer discount config', () => {
    const program = buildDefaultRewardProgram('comp_a', new Date('2026-12-22T00:00:00.000Z'));
    expect(program).toMatchObject({
      code: 'WHEELHOUSE_REWARDS_V1',
      settleRemainderAtMonthEnd: false,
      creditExpiryDays: DEFAULT_CREDIT_EXPIRY_DAYS,
      customerDiscountNoPassBps: 500,
      customerDiscountPassBps: 1000,
      customerDiscountNoPassRideOrdinals: [1, 3, 5],
      customerDiscountPassAllRides: true,
      customerDiscountNoPassPerRideCapPaise: 3000,
      customerDiscountNoPassMonthlyCapPaise: 14900,
      customerDiscountPassPerRideCapPaise: 5000,
      customerDiscountPassMonthlyCapPaise: 34900,
      customerDiscountFunding: 'platform',
      customerDiscountBase: 'fare_before_tax',
    });
    expect(program.description).toContain('monthly 400 / quarterly 1,300');
    expect(program.description).toContain('instant customer ride discounts');
  });

  it('seeds locked captain thresholds, gates and 90-day credit expiry', () => {
    const rules = buildDefaultCaptainRules('prog_1');
    const byCode = Object.fromEntries(rules.map((rule) => [rule.code, rule]));
    expect(byCode.WEEKLY_100_TRIPS).toMatchObject({
      threshold: 100,
      rewardValuePaise: 20_000,
      minAcceptanceRateBps: DEFAULT_MIN_ACCEPTANCE_RATE_BPS,
      maxCancelRateBps: DEFAULT_MAX_CANCEL_RATE_BPS,
    });
    expect(byCode.WEEKLY_STREAK_5).toMatchObject({
      threshold: 5,
      title: '5+ days of 12+ trips',
      minAcceptanceRateBps: 7000,
      maxCancelRateBps: 1000,
    });
    expect(byCode.WEEKLY_RATING_4_8).toMatchObject({
      threshold: 4.8,
      minSample: 30,
      rewardValuePaise: 10_000,
    });
    expect(byCode.MONTHLY_ACTIVE_25).toMatchObject({ threshold: 25, rewardValuePaise: 20_000 });
    expect(byCode.MONTHLY_RATING_4_9).toMatchObject({
      threshold: 4.9,
      minSample: 100,
      rewardValuePaise: 20_000,
    });
    expect(byCode.MONTHLY_400_TRIPS).toMatchObject({
      threshold: 400,
      rewardType: 'commission_free_day',
      rewardDays: 1,
      creditExpiryDays: 90,
    });
    expect(byCode.QUARTER_1300_TRIPS).toMatchObject({
      threshold: 1300,
      rewardType: 'commission_free_day',
      rewardDays: 2,
      creditExpiryDays: 90,
    });
    expect(byCode.HALF_YEAR_2500_TRIPS).toMatchObject({
      threshold: 2500,
      rewardDays: 5,
      creditExpiryDays: 90,
    });
    expect(byCode.YEAR_5000_TRIPS).toMatchObject({
      threshold: 5000,
      rewardDays: 14,
      creditExpiryDays: 90,
    });
    expect(byCode.MONTHLY_700_TRIPS).toBeUndefined();
    expect(byCode.QUARTER_1500_TRIPS).toBeUndefined();
  });

  it('keeps legacy customer cashback rules inactive for audit/history', () => {
    const rules = buildDefaultCustomerRules('prog_1');
    expect(rules).toHaveLength(4);
    expect(rules.every((rule) => rule.active === false)).toBe(true);
    expect(rules.every((rule) => rule.description?.includes('Legacy v2 cashback tier'))).toBe(true);
  });
});
