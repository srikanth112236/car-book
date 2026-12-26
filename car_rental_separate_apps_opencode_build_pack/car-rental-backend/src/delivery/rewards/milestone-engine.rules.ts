import { createHash } from 'node:crypto';
import type { RiderIncentiveType } from '../finance/rider-finance.rules';
import {
  evaluateRewardRule,
  type RewardRuleDefinition,
  type RewardRuleProgress,
} from './reward-eligibility.rules';
import {
  resolveRewardPeriodBounds,
  type RewardPeriodBounds,
  type RewardPeriodType,
} from './reward-periods.rules';

/**
 * Pure Phase 3 captain reward engine helpers.
 *
 * No I/O. The engine service gathers canonical rides/delivery jobs/ratings for
 * an IST calendar period, passes the aggregated metrics here, and persists
 * deterministic progress + grant ids. Everything in this module is unit-tested.
 */

export const MILESTONE_OUTBOX_TYPES = {
  tripCompleted: 'trip.completed',
  ratingSubmitted: 'rating.submitted',
  tripReversed: 'trip.reversed',
} as const;

export const MILESTONE_STREAK_MIN_TRIPS_PER_DAY = 12;
export const MILESTONE_VALUE_RIDE_FARE_PAISE = 13_000; // Rs 130 customer value ride
export const MILESTONE_OUTBOX_MAX_ATTEMPTS = 5;
export const MILESTONE_OUTBOX_BASE_BACKOFF_MS = 5_000;
export const MILESTONE_OUTBOX_MAX_BACKOFF_MS = 10 * 60_000;

export interface CaptainPeriodMetrics {
  completedRides: number;
  qualifyingDeliveryJobs: number;
  completedTrips: number;
  ratedTrips: number;
  ratingSum: number;
  ratingAvg: number;
  activeDays: number;
  streakDays: number;
  valueRides: number;
  /** Resolved offer acceptance rate in bps (10000 = 100%; zero resolved offers = pass). */
  acceptanceRateBps: number;
  /** Captain-cancelled ride rate in bps (1000 = 10%). */
  cancelRateBps: number;
  resolvedOffers: number;
  acceptedOffers: number;
  captainCancelledRides: number;
  /** Phase 8 anti-fraud: cancellation abuse / shared-signal flags deny qualification. */
  cancellationAbuse?: boolean;
  fraudFlags?: string[];
  excludedRideIds?: string[];
}

export interface CaptainRuleEvaluation extends RewardRuleProgress {
  metrics: CaptainPeriodMetrics;
  periodStart: string;
  periodEnd: string;
  resetsAt: string;
  countdownSeconds: number;
}

function finiteNonNegInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function milestoneIstDayKey(input: Date | string | number): string {
  const date = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(date.getTime())) return '';
  const shifted = new Date(date.getTime() + 330 * 60_000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Active days = distinct IST dates with >=1 trip; streak days = dates with >=12 trips. */
export function computeActiveDayCounts(
  timestamps: Array<Date | string | number>,
  minTripsForStreak: number = MILESTONE_STREAK_MIN_TRIPS_PER_DAY,
): { activeDays: number; streakDays: number } {
  const minStreak = Math.max(1, finiteNonNegInt(minTripsForStreak) || MILESTONE_STREAK_MIN_TRIPS_PER_DAY);
  const perDay = new Map<string, number>();
  for (const raw of Array.isArray(timestamps) ? timestamps : []) {
    const key = milestoneIstDayKey(raw);
    if (!key) continue;
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  }
  let activeDays = 0;
  let streakDays = 0;
  for (const count of perDay.values()) {
    if (count >= 1) activeDays += 1;
    if (count >= minStreak) streakDays += 1;
  }
  return { activeDays, streakDays };
}

export function computeRatingMetrics(ratings: Array<number | null | undefined>): {
  ratedTrips: number;
  ratingSum: number;
  ratingAvg: number;
} {
  let ratedTrips = 0;
  let ratingSum = 0;
  for (const raw of Array.isArray(ratings) ? ratings : []) {
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 1 || value > 5) continue;
    ratedTrips += 1;
    ratingSum += value;
  }
  return {
    ratedTrips,
    ratingSum: round2(ratingSum),
    ratingAvg: ratedTrips > 0 ? round2(ratingSum / ratedTrips) : 0,
  };
}

/** Count ride/delivery trip timestamps falling inside the half-open period bounds. */
export function tripTimestampWithinBounds(
  timestamp: Date | string | number | null | undefined,
  bounds: Pick<RewardPeriodBounds, 'start' | 'end'>,
): boolean {
  if (timestamp === null || timestamp === undefined) return false;
  const at = timestamp instanceof Date ? timestamp.getTime() : new Date(timestamp).getTime();
  if (!Number.isFinite(at)) return false;
  return at >= bounds.start.getTime() && at < bounds.end.getTime();
}

/**
 * Map a rule to the append-only rider ledger incentive type. This keeps the
 * captain ledger readable (weekly/rating/monthly/streak/other) while the
 * grant row carries the exact rule code.
 */
export function incentiveTypeForRule(rule: Pick<RewardRuleDefinition, 'metric' | 'periodType'>): RiderIncentiveType {
  if (rule.metric === 'rating_avg' || rule.metric === 'rated_trips') return 'milestone_rating';
  if (rule.metric === 'streak_days') return 'milestone_streak';
  if (rule.periodType === 'week') return 'milestone_weekly';
  if (rule.periodType === 'month') return 'milestone_monthly';
  return 'milestone_other';
}

export function deterministicGrantId(input: {
  companyId: string;
  audience: string;
  subjectId: string;
  ruleId: string;
  periodKey: string;
}): string {
  const digest = createHash('sha256')
    .update(
      [
        'reward_grant_v1',
        input.companyId,
        input.audience,
        input.subjectId,
        input.ruleId,
        input.periodKey,
      ].join('|'),
    )
    .digest('hex')
    .slice(0, 24);
  return `rg_${digest}`;
}

export function deterministicProgressId(input: {
  companyId: string;
  audience: string;
  subjectId: string;
  periodType: string;
  periodKey: string;
  ruleId: string;
}): string {
  const digest = createHash('sha256')
    .update(
      [
        'milestone_progress_v1',
        input.companyId,
        input.audience,
        input.subjectId,
        input.periodType,
        input.periodKey,
        input.ruleId,
      ].join('|'),
    )
    .digest('hex')
    .slice(0, 24);
  return `mp_${digest}`;
}

export function deterministicOutboxEventId(input: {
  type: string;
  companyId: string;
  subjectKey: string;
  suffix?: string;
}): string {
  const digest = createHash('sha256')
    .update(
      [
        'milestone_outbox_v1',
        input.type,
        input.companyId,
        input.subjectKey,
        input.suffix ?? '',
      ].join('|'),
    )
    .digest('hex')
    .slice(0, 24);
  return `mev_${digest}`;
}

export function outboxBackoffMs(attempts: number): number {
  const n = Math.max(1, Math.floor(Number(attempts) || 1));
  const delay = MILESTONE_OUTBOX_BASE_BACKOFF_MS * Math.pow(2, n - 1);
  return Math.min(MILESTONE_OUTBOX_MAX_BACKOFF_MS, delay);
}

export function ruleEffectiveAt(
  rule: { effectiveFrom?: Date | string | null; effectiveTo?: Date | string | null },
  now: Date,
): boolean {
  const at = now.getTime();
  if (rule.effectiveFrom) {
    const from = new Date(rule.effectiveFrom).getTime();
    if (Number.isFinite(from) && at < from) return false;
  }
  if (rule.effectiveTo) {
    const to = new Date(rule.effectiveTo).getTime();
    if (Number.isFinite(to) && at >= to) return false;
  }
  return true;
}

export function periodCountdown(
  periodType: RewardPeriodType,
  now: Date,
): { bounds: RewardPeriodBounds; resetsAt: string; countdownSeconds: number } {
  const bounds = resolveRewardPeriodBounds(periodType, now);
  const remaining = Math.max(0, bounds.end.getTime() - now.getTime());
  return {
    bounds,
    resetsAt: bounds.end.toISOString(),
    countdownSeconds: Math.floor(remaining / 1000),
  };
}

export function evaluateCaptainRule(
  rule: RewardRuleDefinition,
  metrics: CaptainPeriodMetrics,
  now: Date,
): CaptainRuleEvaluation {
  const progress = evaluateRewardRule(rule, metrics, { now });
  if (metrics?.cancellationAbuse === true && progress.achieved) {
    progress.achieved = false;
    progress.progressPct = Math.min(progress.progressPct, 99);
    progress.estimatedPayoutPaise = 0;
    progress.estimatedFreeDayCredits = 0;
  }
  const periodType = rule.periodType as RewardPeriodType;
  const bounds = resolveRewardPeriodBounds(periodType, now);
  const remaining = Math.max(0, bounds.end.getTime() - now.getTime());
  return {
    ...progress,
    metrics,
    periodStart: bounds.start.toISOString(),
    periodEnd: bounds.end.toISOString(),
    resetsAt: bounds.end.toISOString(),
    countdownSeconds: Math.floor(remaining / 1000),
  };
}

export function emptyCaptainMetrics(): CaptainPeriodMetrics {
  return {
    completedRides: 0,
    qualifyingDeliveryJobs: 0,
    completedTrips: 0,
    ratedTrips: 0,
    ratingSum: 0,
    ratingAvg: 0,
    activeDays: 0,
    streakDays: 0,
    valueRides: 0,
    acceptanceRateBps: 10_000,
    cancelRateBps: 0,
    resolvedOffers: 0,
    acceptedOffers: 0,
    captainCancelledRides: 0,
  };
}

/**
 * Offer acceptance rate in bps. Zero resolved offers counts as pass (10000)
 * so captains who did not receive ride offers in the period are not penalized.
 */
export function computeAcceptanceRateBps(input: {
  acceptedOffers?: number;
  declinedOffers?: number;
  expiredOffers?: number;
  cancelledOffers?: number;
}): { acceptanceRateBps: number; resolvedOffers: number; acceptedOffers: number } {
  const accepted = finiteNonNegInt(input?.acceptedOffers);
  const declined = finiteNonNegInt(input?.declinedOffers);
  const expired = finiteNonNegInt(input?.expiredOffers);
  const cancelled = finiteNonNegInt(input?.cancelledOffers);
  const resolved = accepted + declined + expired + cancelled;
  if (resolved <= 0) {
    return { acceptanceRateBps: 10_000, resolvedOffers: 0, acceptedOffers: 0 };
  }
  return {
    acceptanceRateBps: Math.min(10_000, Math.round((accepted * 10_000) / resolved)),
    resolvedOffers: resolved,
    acceptedOffers: accepted,
  };
}

/** Captain-cancelled ride rate in bps: cancelled / (completed + cancelled). */
export function computeCaptainCancelRateBps(input: {
  completedRides?: number;
  captainCancelledRides?: number;
}): { cancelRateBps: number; captainCancelledRides: number } {
  const completed = finiteNonNegInt(input?.completedRides);
  const cancelled = finiteNonNegInt(input?.captainCancelledRides);
  const total = completed + cancelled;
  return {
    cancelRateBps: total > 0 ? Math.min(10_000, Math.round((cancelled * 10_000) / total)) : 0,
    captainCancelledRides: cancelled,
  };
}

export function formatGrantRewardLabel(input: {
  rewardType: string;
  rewardValuePaise?: number | null;
  rewardDays?: number | null;
}): string {
  if (input.rewardType === 'commission_free_day') {
    const days = Math.max(1, Math.floor(Number(input.rewardDays) || 1));
    return `${days} commission-free day${days === 1 ? '' : 's'}`;
  }
  const paise = Math.max(0, Math.round(Number(input.rewardValuePaise) || 0));
  return `Rs ${Math.round(paise / 100)}`;
}
