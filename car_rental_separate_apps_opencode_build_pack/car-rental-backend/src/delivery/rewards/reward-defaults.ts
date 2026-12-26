import {
  DEFAULT_COMMISSION_SLAB_MODE,
  DEFAULT_COMMISSION_SLABS,
  type CommissionSlabMode,
  type CommissionSlabTier,
} from './commission-slabs.rules';
import {
  DEFAULT_CUSTOMER_CASHBACK_TIERS,
  type CustomerCashbackTier,
} from './customer-cashback.rules';
import {
  DEFAULT_CUSTOMER_DISCOUNT_CONFIG,
} from './customer-discount.rules';
import {
  DEFAULT_PARCEL_MIN_VALUE_PAISE,
  type RewardRuleDefinition,
} from './reward-eligibility.rules';
import {
  buildKwiqdoMilestoneRules,
  type KwiqdoVehicleCategory,
} from '../../rides/pricing/ride-kwiqdo.rules';

/**
 * Locked v3 reward program defaults used by the seed script and the admin
 * simulator fallback. Everything is editable from Superadmin after seeding.
 */

export const REWARD_PLATFORM_COMPANY_ID = 'platform';
export const DEFAULT_REWARD_PROGRAM_CODE = 'WHEELHOUSE_REWARDS_V1';
export const DEFAULT_REWARD_PROGRAM_NAME = 'Kwiqdo Pilot & Customer Rewards';
export const DEFAULT_REWARD_PROGRAM_DESCRIPTION =
  'Daily marginal commission slabs (15% -> 12% -> 10%), weekly/cumulative pilot bonuses with anti-gaming gates, 90-day free-day credits (monthly 400 / quarterly 1,300 / half-year 2,500 / annual 5,000 trips), and instant customer ride discounts (5% on 1st/3rd/5th rides; 10% every ride with Pass).';
export const DEFAULT_MONTHLY_BUDGET_CAP_PAISE = 50_000_000; // Rs 5,00,000 default tenant cap
export const DEFAULT_MONTHLY_CASHBACK_BUDGET_CAP_PAISE = 0; // 0 = auto 35% of gross monthly commission
export const DEFAULT_CREDIT_EXPIRY_DAYS = 90;
export const DEFAULT_MIN_ACCEPTANCE_RATE_BPS = 7000; // 70%
export const DEFAULT_MAX_CANCEL_RATE_BPS = 1000; // 10%

export function buildDefaultRewardProgram(companyId: string, now: Date = new Date()) {
  return {
    programId: `rprog_${companyId}_v1`,
    companyId,
    code: DEFAULT_REWARD_PROGRAM_CODE,
    name: DEFAULT_REWARD_PROGRAM_NAME,
    description: DEFAULT_REWARD_PROGRAM_DESCRIPTION,
    audience: 'both' as const,
    status: 'active' as const,
    currency: 'INR' as const,
    effectiveFrom: now,
    monthlyBudgetCapPaise: DEFAULT_MONTHLY_BUDGET_CAP_PAISE,
    monthlyCashbackBudgetCapPaise: DEFAULT_MONTHLY_CASHBACK_BUDGET_CAP_PAISE,
    parcelMinValuePaise: DEFAULT_PARCEL_MIN_VALUE_PAISE,
    settleRemainderAtMonthEnd: false,
    creditExpiryDays: DEFAULT_CREDIT_EXPIRY_DAYS,
    customerDiscountNoPassBps: DEFAULT_CUSTOMER_DISCOUNT_CONFIG.noPassBps,
    customerDiscountPassBps: DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passBps,
    customerDiscountNoPassRideOrdinals: [...DEFAULT_CUSTOMER_DISCOUNT_CONFIG.noPassRideOrdinals],
    customerDiscountPassAllRides: DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passAllRides,
    customerDiscountNoPassPerRideCapPaise:
      DEFAULT_CUSTOMER_DISCOUNT_CONFIG.noPassPerRideCapPaise,
    customerDiscountNoPassMonthlyCapPaise:
      DEFAULT_CUSTOMER_DISCOUNT_CONFIG.noPassMonthlyCapPaise,
    customerDiscountPassPerRideCapPaise: DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passPerRideCapPaise,
    customerDiscountPassMonthlyCapPaise: DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passMonthlyCapPaise,
    customerDiscountMinTripFarePaise: DEFAULT_CUSTOMER_DISCOUNT_CONFIG.minTripFarePaise,
    customerDiscountFunding: DEFAULT_CUSTOMER_DISCOUNT_CONFIG.funding,
    customerDiscountBase: DEFAULT_CUSTOMER_DISCOUNT_CONFIG.base,
    active: true,
    version: 1,
    createdBy: 'seed',
  };
}

export function buildDefaultCaptainRules(programId: string): RewardRuleDefinition[] {
  const base = {
    audience: 'captain' as const,
    serviceScope: 'all' as const,
    active: true,
  };
  return [
    {
      ruleId: `${programId}_weekly_100_trips`,
      code: 'WEEKLY_100_TRIPS',
      title: '100 trips in a week',
      description: 'Complete 100 qualifying trips (rides + ₹100+ parcels) in the IST calendar week.',
      ...base,
      metric: 'completed_trips',
      periodType: 'week',
      threshold: 100,
      minAcceptanceRateBps: DEFAULT_MIN_ACCEPTANCE_RATE_BPS,
      maxCancelRateBps: DEFAULT_MAX_CANCEL_RATE_BPS,
      rewardType: 'bonus_paise',
      rewardValuePaise: 20_000,
      displayOrder: 1,
    },
    {
      ruleId: `${programId}_weekly_rating_4_8`,
      code: 'WEEKLY_RATING_4_8',
      title: '4.8★ with 30 rated trips',
      description: 'Maintain a 4.8+ average rating across at least 30 rated trips this week.',
      ...base,
      metric: 'rating_avg',
      periodType: 'week',
      threshold: 4.8,
      minSample: 30,
      rewardType: 'bonus_paise',
      rewardValuePaise: 10_000,
      displayOrder: 2,
    },
    {
      ruleId: `${programId}_weekly_streak_5`,
      code: 'WEEKLY_STREAK_5',
      title: '5+ days of 12+ trips',
      description: 'Stay consistent: 5+ days with at least 12 qualifying trips in the week.',
      ...base,
      metric: 'streak_days',
      periodType: 'week',
      threshold: 5,
      minAcceptanceRateBps: DEFAULT_MIN_ACCEPTANCE_RATE_BPS,
      maxCancelRateBps: DEFAULT_MAX_CANCEL_RATE_BPS,
      rewardType: 'bonus_paise',
      rewardValuePaise: 10_000,
      displayOrder: 3,
    },
    {
      ruleId: `${programId}_monthly_400_trips`,
      code: 'MONTHLY_400_TRIPS',
      title: '400 trips in a month',
      description: 'Complete 400 qualifying trips in the IST calendar month to earn 1 commission-free day.',
      ...base,
      metric: 'completed_trips',
      periodType: 'month',
      threshold: 400,
      rewardType: 'commission_free_day',
      rewardDays: 1,
      creditExpiryDays: DEFAULT_CREDIT_EXPIRY_DAYS,
      displayOrder: 4,
    },
    {
      ruleId: `${programId}_monthly_active_25`,
      code: 'MONTHLY_ACTIVE_25',
      title: '25 active days in a month',
      description: 'Complete at least one qualifying trip on 25 days this month.',
      ...base,
      metric: 'active_days',
      periodType: 'month',
      threshold: 25,
      rewardType: 'bonus_paise',
      rewardValuePaise: 20_000,
      displayOrder: 5,
    },
    {
      ruleId: `${programId}_monthly_rating_4_9`,
      code: 'MONTHLY_RATING_4_9',
      title: '4.9★ with 100 rated trips',
      description: 'Maintain a 4.9+ average rating across at least 100 rated trips this month.',
      ...base,
      metric: 'rating_avg',
      periodType: 'month',
      threshold: 4.9,
      minSample: 100,
      rewardType: 'bonus_paise',
      rewardValuePaise: 20_000,
      displayOrder: 6,
    },
    {
      ruleId: `${programId}_quarter_1300_trips`,
      code: 'QUARTER_1300_TRIPS',
      title: '1,300 trips in 3 months',
      description: 'Complete 1,300 qualifying trips in the IST calendar quarter to earn 2 free-day credits.',
      ...base,
      metric: 'completed_trips',
      periodType: 'quarter',
      threshold: 1300,
      rewardType: 'commission_free_day',
      rewardDays: 2,
      creditExpiryDays: DEFAULT_CREDIT_EXPIRY_DAYS,
      displayOrder: 7,
    },
    {
      ruleId: `${programId}_half_year_2500_trips`,
      code: 'HALF_YEAR_2500_TRIPS',
      title: '2,500 trips in 6 months',
      description: 'Complete 2,500 qualifying trips in the IST calendar half-year to earn 5 free-day credits.',
      ...base,
      metric: 'completed_trips',
      periodType: 'half_year',
      threshold: 2500,
      rewardType: 'commission_free_day',
      rewardDays: 5,
      creditExpiryDays: DEFAULT_CREDIT_EXPIRY_DAYS,
      displayOrder: 8,
    },
    {
      ruleId: `${programId}_year_5000_trips`,
      code: 'YEAR_5000_TRIPS',
      title: '5,000 trips in a year',
      description: 'Complete 5,000 qualifying trips in the IST calendar year to earn 14 free-day credits.',
      ...base,
      metric: 'completed_trips',
      periodType: 'year',
      threshold: 5000,
      rewardType: 'commission_free_day',
      rewardDays: 14,
      creditExpiryDays: DEFAULT_CREDIT_EXPIRY_DAYS,
      displayOrder: 9,
    },
  ];
}

/**
 * Tuned Kwiqdo vehicle-specific captain milestone defaults (Bike / Auto / Cab).
 * Five reachable milestones per vehicle category; seeded for rides reward
 * programs. Legacy `buildDefaultCaptainRules` remains exported unchanged for
 * delivery/backward compatibility.
 */
export function buildKwiqdoCaptainRules(programId: string): RewardRuleDefinition[] {
  const categories: KwiqdoVehicleCategory[] = ['bike', 'auto', 'cab'];
  return categories.flatMap((category, index) =>
    buildKwiqdoMilestoneRules(programId, category).map((rule) => ({
      ...rule,
      displayOrder: index * 5 + (rule.displayOrder ?? 1),
    })),
  );
}

export function buildDefaultCustomerRules(programId: string): RewardRuleDefinition[] {
  // v3 replaces customer cashback with instant ride discounts. Legacy v2
  // cashback rule rows are kept for audit/history but seeded inactive so they
  // never drive new wallet grants.
  return DEFAULT_CUSTOMER_CASHBACK_TIERS.map((tier: CustomerCashbackTier, index: number) => ({
    ruleId: `${programId}_${tier.code.toLowerCase()}`,
    code: tier.code,
    title: tier.title,
    description: `Legacy v2 cashback tier (inactive; replaced by instant ride discounts).${tier.description ? ` ${tier.description}` : ''}`,
    audience: 'customer' as const,
    metric: (tier.minRideFarePaise > 0 ? 'value_rides' : 'completed_rides') as
      | 'value_rides'
      | 'completed_rides',
    serviceScope: 'rides' as const,
    periodType: 'month' as const,
    threshold: tier.minRides,
    ...(tier.minRideFarePaise > 0 ? { minRideFarePaise: tier.minRideFarePaise } : {}),
    rewardType: 'cashback_paise' as const,
    rewardValuePaise: tier.rewardValuePaise,
    maxRides: tier.maxRides,
    requiresPass: tier.requiresPass,
    active: false,
    displayOrder: index + 1,
  }));
}

export function buildDefaultSlabConfig(
  companyId: string,
  now: Date = new Date(),
): {
  configId: string;
  companyId: string;
  version: number;
  mode: CommissionSlabMode;
  slabs: CommissionSlabTier[];
  effectiveFrom: Date;
  active: boolean;
  notes: string;
  createdBy: string;
} {
  return {
    configId: `cslab_${companyId}_v1`,
    companyId,
    version: 1,
    mode: DEFAULT_COMMISSION_SLAB_MODE,
    slabs: DEFAULT_COMMISSION_SLABS.map((slab) => ({ ...slab })),
    effectiveFrom: now,
    active: true,
    notes:
      'Tuned v1 defaults for rides resolve vehicle-specific daily marginal slabs (Bike 1-10/11-16/17+; Auto 1-7/8-11/12+; Cab 1-4/5-8/9+ @ 15% -> 12% -> 10%). Legacy flat slabs apply to delivery/non-vehicle paths.',
    createdBy: 'seed',
  };
}
