import {
  rewardPeriodKey,
  type RewardPeriodType,
} from './reward-periods.rules';

/**
 * Pure reward eligibility / progress rules.
 *
 * Counts only completed, payment-settled trips. Parcel/delivery jobs count as
 * a qualifying trip only when the parcel booking value is >= the configured
 * threshold (default Rs 100 = 10000 paise). Rating rules require a minimum
 * rated-trip sample so a single 5-star rating cannot unlock quality bonuses.
 */

export type RewardAudience = 'captain' | 'customer';
export const REWARD_AUDIENCES = ['captain', 'customer'] as const;

export type RewardMetric =
  | 'completed_trips'
  | 'rated_trips'
  | 'rating_avg'
  | 'active_days'
  | 'streak_days'
  | 'completed_rides'
  | 'value_rides';
export const REWARD_METRICS = [
  'completed_trips',
  'rated_trips',
  'rating_avg',
  'active_days',
  'streak_days',
  'completed_rides',
  'value_rides',
] as const;

export type RewardServiceScope = 'all' | 'rides' | 'delivery';
export const REWARD_SERVICE_SCOPES = ['all', 'rides', 'delivery'] as const;

export type RewardType = 'bonus_paise' | 'commission_free_day' | 'cashback_paise';
export const REWARD_TYPES = ['bonus_paise', 'commission_free_day', 'cashback_paise'] as const;

export const DEFAULT_PARCEL_MIN_VALUE_PAISE = 10_000;

export interface RewardRuleDefinition {
  ruleId?: string;
  code: string;
  title: string;
  description?: string;
  audience: RewardAudience;
  metric: RewardMetric;
  serviceScope?: RewardServiceScope;
  periodType: RewardPeriodType;
  threshold: number;
  minSample?: number;
  minRideFarePaise?: number;
  rewardType: RewardType;
  rewardValuePaise?: number;
  rewardDays?: number;
  maxRides?: number;
  requiresPass?: boolean;
  /** Optional Kwiqdo tuned fields (additive, backward compatible). */
  vehicleCategory?: 'bike' | 'auto' | 'cab';
  minTripsPerDay?: number;
  /** Phase 7 v2 anti-gaming gates (basis points, 7000 = 70%, 1000 = 10%). */
  minAcceptanceRateBps?: number;
  maxCancelRateBps?: number;
  /** Optional override for commission-free-day credit expiry (days from grant). */
  creditExpiryDays?: number;
  active?: boolean;
  displayOrder?: number;
}

export interface RewardMetricsInput {
  completedRides?: number;
  completedJobs?: number;
  qualifyingDeliveryJobs?: number;
  parcelValuesPaise?: number[];
  parcelMinValuePaise?: number;
  serviceScope?: RewardServiceScope;
  ratedTrips?: number;
  ratingAvg?: number;
  activeDays?: number;
  streakDays?: number;
  valueRides?: number;
  acceptanceRateBps?: number;
  cancelRateBps?: number;
}

export interface RewardRuleProgress {
  ruleId?: string;
  code: string;
  title: string;
  description?: string;
  audience: RewardAudience;
  metric: RewardMetric;
  periodType: RewardPeriodType;
  periodKey: string;
  current: number;
  target: number;
  minSample?: number;
  sampleMet: boolean;
  progressPct: number;
  achieved: boolean;
  rewardType: RewardType;
  rewardValuePaise?: number;
  rewardDays?: number;
  maxRides?: number;
  requiresPass?: boolean;
  minAcceptanceRateBps?: number;
  maxCancelRateBps?: number;
  acceptanceRateBps?: number;
  cancelRateBps?: number;
  gateMet?: boolean;
  gateFailureReason?: 'acceptance_rate_below_min' | 'cancel_rate_above_max';
  estimatedPayoutPaise: number;
  estimatedFreeDayCredits: number;
}

export interface RewardEvaluationSummary {
  totalRules: number;
  achievedRules: number;
  estimatedBonusPaise: number;
  estimatedCashbackPaise: number;
  estimatedFreeDayCredits: number;
  nextRuleCode?: string;
  nextRuleTitle?: string;
  nextRuleProgressPct?: number;
}

export interface RewardRulesEvaluation {
  generatedAt: string;
  timezone: 'Asia/Kolkata';
  metrics: {
    completedTrips: number;
    completedRides: number;
    qualifyingDeliveryJobs: number;
    ratedTrips: number;
    ratingAvg: number;
    activeDays: number;
    streakDays: number;
    valueRides: number;
    acceptanceRateBps: number;
    cancelRateBps: number;
  };
  rules: RewardRuleProgress[];
  summary: RewardEvaluationSummary;
}

function nonNegInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function ratingValue(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(Math.min(5, num) * 100) / 100;
}

function rateBpsValue(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(10_000, Math.round(num));
}

/** A parcel/delivery job counts only when its booking value meets the threshold. */
export function isQualifyingParcelTrip(
  parcelValuePaise: unknown,
  minValuePaise: number = DEFAULT_PARCEL_MIN_VALUE_PAISE,
): boolean {
  const value = Number(parcelValuePaise);
  const min = Number.isFinite(Number(minValuePaise)) ? Number(minValuePaise) : DEFAULT_PARCEL_MIN_VALUE_PAISE;
  return Number.isFinite(value) && value >= Math.max(0, min);
}

/**
 * Count qualifying trips for a service scope. Delivery jobs are filtered by
 * parcel value when the list of parcel values is provided.
 */
export function countQualifyingTrips(input: {
  completedRides?: number;
  completedJobs?: number;
  qualifyingDeliveryJobs?: number;
  parcelValuesPaise?: number[];
  parcelMinValuePaise?: number;
  serviceScope?: RewardServiceScope;
}): number {
  const rides = nonNegInt(input?.completedRides);
  const minValue = input?.parcelMinValuePaise ?? DEFAULT_PARCEL_MIN_VALUE_PAISE;
  let jobs: number;
  if (Array.isArray(input?.parcelValuesPaise)) {
    jobs = input!.parcelValuesPaise!.filter((value) => isQualifyingParcelTrip(value, minValue)).length;
  } else if (input?.qualifyingDeliveryJobs !== undefined) {
    jobs = nonNegInt(input.qualifyingDeliveryJobs);
  } else {
    jobs = nonNegInt(input?.completedJobs);
  }
  const scope = input?.serviceScope ?? 'all';
  if (scope === 'rides') return rides;
  if (scope === 'delivery') return jobs;
  return rides + jobs;
}

function metricValue(
  metric: RewardMetric,
  metrics: {
    completedTrips: number;
    completedRides: number;
    ratedTrips: number;
    ratingAvg: number;
    activeDays: number;
    streakDays: number;
    valueRides: number;
  },
): number {
  switch (metric) {
    case 'completed_trips':
      return metrics.completedTrips;
    case 'completed_rides':
      return metrics.completedRides;
    case 'rated_trips':
      return metrics.ratedTrips;
    case 'rating_avg':
      return metrics.ratingAvg;
    case 'active_days':
      return metrics.activeDays;
    case 'streak_days':
      return metrics.streakDays;
    case 'value_rides':
      return metrics.valueRides;
  }
}

export function evaluateRewardRule(
  rule: RewardRuleDefinition,
  metrics: RewardMetricsInput,
  options: { now?: Date | string | number } = {},
): RewardRuleProgress {
  const completedRides = nonNegInt(metrics?.completedRides);
  const completedTrips = countQualifyingTrips({
    completedRides,
    completedJobs: metrics?.completedJobs,
    qualifyingDeliveryJobs: metrics?.qualifyingDeliveryJobs,
    parcelValuesPaise: metrics?.parcelValuesPaise,
    parcelMinValuePaise: metrics?.parcelMinValuePaise,
    serviceScope: rule.serviceScope ?? 'all',
  });
  const normalized = {
    completedTrips,
    completedRides,
    ratedTrips: nonNegInt(metrics?.ratedTrips),
    ratingAvg: ratingValue(metrics?.ratingAvg),
    activeDays: nonNegInt(metrics?.activeDays),
    streakDays: nonNegInt(metrics?.streakDays),
    valueRides: nonNegInt(metrics?.valueRides),
    acceptanceRateBps:
      metrics?.acceptanceRateBps === undefined ? 10_000 : rateBpsValue(metrics.acceptanceRateBps),
    cancelRateBps:
      metrics?.cancelRateBps === undefined ? 0 : rateBpsValue(metrics.cancelRateBps),
  };
  const periodKey = rewardPeriodKey(rule.periodType, options.now);
  const target = Number.isFinite(Number(rule.threshold)) ? Math.max(0, Number(rule.threshold)) : 0;
  const rawCurrent = metricValue(rule.metric, normalized);

  let current: number;
  let achieved: boolean;
  let progressPct: number;
  let sampleMet = true;

  if (rule.metric === 'rating_avg') {
    const minSample = Math.max(1, nonNegInt(rule.minSample) || 1);
    sampleMet = normalized.ratedTrips >= minSample;
    current = normalized.ratingAvg;
    achieved = sampleMet && normalized.ratingAvg >= target && target > 0;
    if (achieved) {
      progressPct = 100;
    } else if (!sampleMet) {
      progressPct = clampPct((normalized.ratedTrips / minSample) * 100);
    } else {
      progressPct = target > 0 ? Math.min(99, clampPct((normalized.ratingAvg / target) * 100)) : 99;
    }
  } else {
    current = rawCurrent;
    achieved = target === 0 ? true : current >= target;
    progressPct = achieved ? 100 : target > 0 ? clampPct((current / target) * 100) : 100;
  }

  const minAcceptanceRateBps =
    rule.minAcceptanceRateBps !== undefined
      ? rateBpsValue(rule.minAcceptanceRateBps)
      : undefined;
  const maxCancelRateBps =
    rule.maxCancelRateBps !== undefined ? rateBpsValue(rule.maxCancelRateBps) : undefined;
  const hasGate = minAcceptanceRateBps !== undefined || maxCancelRateBps !== undefined;
  let gateMet = true;
  let gateFailureReason: 'acceptance_rate_below_min' | 'cancel_rate_above_max' | undefined;
  if (minAcceptanceRateBps !== undefined && normalized.acceptanceRateBps < minAcceptanceRateBps) {
    gateMet = false;
    gateFailureReason = 'acceptance_rate_below_min';
  } else if (maxCancelRateBps !== undefined && normalized.cancelRateBps > maxCancelRateBps) {
    gateMet = false;
    gateFailureReason = 'cancel_rate_above_max';
  }
  if (!gateMet) {
    achieved = false;
    progressPct = Math.min(progressPct, 99);
  }

  const rewardValuePaise =
    rule.rewardValuePaise !== undefined && Number.isFinite(Number(rule.rewardValuePaise))
      ? Math.max(0, Math.round(Number(rule.rewardValuePaise)))
      : undefined;
  const rewardDays =
    rule.rewardDays !== undefined && Number.isFinite(Number(rule.rewardDays))
      ? Math.max(0, Math.floor(Number(rule.rewardDays)))
      : undefined;
  const estimatedPayoutPaise =
    achieved && (rule.rewardType === 'bonus_paise' || rule.rewardType === 'cashback_paise')
      ? rewardValuePaise ?? 0
      : 0;
  const estimatedFreeDayCredits =
    achieved && rule.rewardType === 'commission_free_day' ? rewardDays ?? 1 : 0;

  return {
    ...(rule.ruleId ? { ruleId: rule.ruleId } : {}),
    code: rule.code,
    title: rule.title,
    ...(rule.description ? { description: rule.description } : {}),
    audience: rule.audience,
    metric: rule.metric,
    periodType: rule.periodType,
    periodKey,
    current: rule.metric === 'rating_avg' ? current : Math.min(current, target === 0 ? current : target),
    target,
    ...(rule.minSample !== undefined ? { minSample: nonNegInt(rule.minSample) } : {}),
    sampleMet,
    progressPct,
    achieved,
    rewardType: rule.rewardType,
    ...(rewardValuePaise !== undefined ? { rewardValuePaise } : {}),
    ...(rewardDays !== undefined ? { rewardDays } : {}),
    ...(rule.maxRides !== undefined ? { maxRides: Math.max(0, Math.floor(Number(rule.maxRides)) || 0) } : {}),
    ...(rule.requiresPass !== undefined ? { requiresPass: rule.requiresPass === true } : {}),
    ...(minAcceptanceRateBps !== undefined ? { minAcceptanceRateBps } : {}),
    ...(maxCancelRateBps !== undefined ? { maxCancelRateBps } : {}),
    ...(hasGate || metrics?.acceptanceRateBps !== undefined
      ? { acceptanceRateBps: normalized.acceptanceRateBps }
      : {}),
    ...(hasGate || metrics?.cancelRateBps !== undefined
      ? { cancelRateBps: normalized.cancelRateBps }
      : {}),
    ...(hasGate ? { gateMet, ...(gateFailureReason ? { gateFailureReason } : {}) } : {}),
    estimatedPayoutPaise,
    estimatedFreeDayCredits,
  };
}

export function evaluateRewardRules(
  rules: RewardRuleDefinition[],
  metrics: RewardMetricsInput,
  options: { now?: Date | string | number } = {},
): RewardRulesEvaluation {
  const now = options.now === undefined ? new Date() : new Date(options.now);
  if (!Number.isFinite(now.getTime())) throw new Error('now must be a valid date');
  const activeRules = (Array.isArray(rules) ? rules : [])
    .filter((rule) => rule && rule.active !== false)
    .slice()
    .sort((a, b) => (a.displayOrder ?? 999) - (b.displayOrder ?? 999) || a.code.localeCompare(b.code));
  const results = activeRules.map((rule) => evaluateRewardRule(rule, metrics, { now }));
  const completedRides = nonNegInt(metrics?.completedRides);
  const completedTrips = countQualifyingTrips({
    completedRides,
    completedJobs: metrics?.completedJobs,
    qualifyingDeliveryJobs: metrics?.qualifyingDeliveryJobs,
    parcelValuesPaise: metrics?.parcelValuesPaise,
    parcelMinValuePaise: metrics?.parcelMinValuePaise,
    serviceScope: metrics?.serviceScope ?? 'all',
  });
  const qualifyingDeliveryJobs = countQualifyingTrips({
    completedRides: 0,
    completedJobs: metrics?.completedJobs,
    qualifyingDeliveryJobs: metrics?.qualifyingDeliveryJobs,
    parcelValuesPaise: metrics?.parcelValuesPaise,
    parcelMinValuePaise: metrics?.parcelMinValuePaise,
    serviceScope: 'delivery',
  });
  const estimatedBonusPaise = results
    .filter((rule) => rule.rewardType === 'bonus_paise')
    .reduce((sum, rule) => sum + rule.estimatedPayoutPaise, 0);
  const estimatedCashbackPaise = results
    .filter((rule) => rule.rewardType === 'cashback_paise')
    .reduce((sum, rule) => sum + rule.estimatedPayoutPaise, 0);
  const estimatedFreeDayCredits = results.reduce(
    (sum, rule) => sum + rule.estimatedFreeDayCredits,
    0,
  );
  const next = results
    .filter((rule) => !rule.achieved)
    .reduce<RewardRuleProgress | null>((best, rule) => {
      if (!best) return rule;
      if (rule.progressPct > best.progressPct) return rule;
      return best;
    }, null);
  return {
    generatedAt: now.toISOString(),
    timezone: 'Asia/Kolkata',
    metrics: {
      completedTrips,
      completedRides,
      qualifyingDeliveryJobs,
      ratedTrips: nonNegInt(metrics?.ratedTrips),
      ratingAvg: ratingValue(metrics?.ratingAvg),
      activeDays: nonNegInt(metrics?.activeDays),
      streakDays: nonNegInt(metrics?.streakDays),
      valueRides: nonNegInt(metrics?.valueRides),
      acceptanceRateBps:
        metrics?.acceptanceRateBps === undefined ? 10_000 : rateBpsValue(metrics.acceptanceRateBps),
      cancelRateBps:
        metrics?.cancelRateBps === undefined ? 0 : rateBpsValue(metrics.cancelRateBps),
    },
    rules: results,
    summary: {
      totalRules: results.length,
      achievedRules: results.filter((rule) => rule.achieved).length,
      estimatedBonusPaise,
      estimatedCashbackPaise,
      estimatedFreeDayCredits,
      ...(next
        ? {
            nextRuleCode: next.code,
            nextRuleTitle: next.title,
            nextRuleProgressPct: next.progressPct,
          }
        : {}),
    },
  };
}
