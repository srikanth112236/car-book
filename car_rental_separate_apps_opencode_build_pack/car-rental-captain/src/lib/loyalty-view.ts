/**
 * Pure loyalty streak/tier/perks view helpers (P2.5). Server state only:
 * tiers, streaks, perks and badge grants come from the loyalty snapshot API.
 */

export interface LoyaltyPerk {
  code: string;
  label: string;
  description: string;
  value?: number;
  valueLabel?: string;
}

export interface LoyaltyTier {
  code: string;
  name: string;
  rank: number;
  minCompletedTrips: number;
  badgeCode?: string;
  badgeTitle?: string;
}

export interface LoyaltyTierProgress {
  completedTrips: number;
  currentTierMinTrips: number;
  nextTierCode?: string;
  nextTierName?: string;
  nextTierMinTrips?: number;
  tripsToNextTier: number;
  progressPct: number;
}

export interface LoyaltyWeeklyStreak {
  current: number;
  best: number;
  weekKey: string;
  currentWeekQualified: boolean;
  resetsAt: string;
}

export interface LoyaltyMonthlyStreak {
  current: number;
  best: number;
  monthKey: string;
  currentMonthQualified: boolean;
  resetsAt: string;
}

export interface LoyaltyDailyStreak {
  current: number;
  best: number;
  dayKey: string;
  currentDayQualified: boolean;
  minTripsPerDay: number;
  resetsAt: string;
}

export interface LoyaltyStreaks {
  weekly?: LoyaltyWeeklyStreak;
  monthly?: LoyaltyMonthlyStreak;
  daily?: LoyaltyDailyStreak;
}

export interface LoyaltyBadge {
  code: string;
  title: string;
  kind: string;
  grantedAt: string;
  grantId?: string;
}

export interface LoyaltyGrant {
  grantId: string;
  ruleCode: string;
  rewardType: string;
  status: string;
  note?: string;
  grantedAt?: string;
}

export interface LoyaltySnapshot {
  audience: 'customer' | 'captain';
  companyId: string;
  subjectId: string;
  asOf: string;
  timezone: string;
  tier: LoyaltyTier;
  tierProgress: LoyaltyTierProgress;
  perks: LoyaltyPerk[];
  streaks: LoyaltyStreaks;
  badges: LoyaltyBadge[];
  grants: LoyaltyGrant[];
  disclosure: string;
}

export type LoyaltyTone = 'emerald' | 'amber' | 'neutral' | 'danger';

export function loyaltyTierTone(tierCode?: string): LoyaltyTone {
  switch (String(tierCode ?? '').trim().toLowerCase()) {
    case 'platinum':
      return 'emerald';
    case 'gold':
      return 'amber';
    case 'silver':
      return 'neutral';
    default:
      return 'neutral';
  }
}

export function loyaltyTierLabel(tier?: Pick<LoyaltyTier, 'name'> | null): string {
  return tier?.name ? `${tier.name} tier` : 'Loyalty tier';
}

export function loyaltyProgressHeadline(progress?: LoyaltyTierProgress | null): string {
  if (!progress) return 'Tier progress unavailable';
  if (!progress.nextTierCode) return 'Top loyalty tier unlocked';
  const remaining = Math.max(0, Number(progress.tripsToNextTier) || 0);
  return `${remaining} more completed trip${remaining === 1 ? '' : 's'} to ${progress.nextTierName ?? progress.nextTierCode}`;
}

export function loyaltyProgressMeta(progress?: LoyaltyTierProgress | null): string {
  if (!progress) return '';
  const completed = Math.max(0, Number(progress.completedTrips) || 0);
  const next = progress.nextTierMinTrips
    ? ` / ${progress.nextTierMinTrips} for ${progress.nextTierName ?? progress.nextTierCode}`
    : ' completed trips';
  return `${completed}${next}`;
}

export interface LoyaltyStreakRow {
  key: 'weekly' | 'monthly' | 'daily';
  label: string;
  currentLabel: string;
  bestLabel: string;
  graceNote?: string;
  resetsAt: string;
}

export function loyaltyStreakRows(snapshot?: LoyaltySnapshot | null): LoyaltyStreakRow[] {
  const rows: LoyaltyStreakRow[] = [];
  const weekly = snapshot?.streaks?.weekly;
  if (weekly) {
    rows.push({
      key: 'weekly',
      label: 'Weekly ride streak',
      currentLabel: `${weekly.current}-week streak`,
      bestLabel: `Best ${weekly.best} week${weekly.best === 1 ? '' : 's'}`,
      ...(weekly.current > 0 && !weekly.currentWeekQualified
        ? { graceNote: 'Complete a ride this week to keep your streak' }
        : weekly.current === 0
          ? { graceNote: 'Complete a ride this week to start a streak' }
          : {}),
      resetsAt: weekly.resetsAt,
    });
  }
  const monthly = snapshot?.streaks?.monthly;
  if (monthly) {
    rows.push({
      key: 'monthly',
      label: 'Monthly ride streak',
      currentLabel: `${monthly.current}-month streak`,
      bestLabel: `Best ${monthly.best} month${monthly.best === 1 ? '' : 's'}`,
      ...(monthly.current > 0 && !monthly.currentMonthQualified
        ? { graceNote: 'Complete a ride this month to keep your streak' }
        : monthly.current === 0
          ? { graceNote: 'Complete a ride this month to start a streak' }
          : {}),
      resetsAt: monthly.resetsAt,
    });
  }
  const daily = snapshot?.streaks?.daily;
  if (daily) {
    rows.push({
      key: 'daily',
      label: 'Daily trip streak',
      currentLabel: `${daily.current}-day streak`,
      bestLabel: `Best ${daily.best} day${daily.best === 1 ? '' : 's'}`,
      ...(daily.current > 0 && !daily.currentDayQualified
        ? { graceNote: `Complete ${daily.minTripsPerDay} trips today to keep your streak` }
        : daily.current === 0
          ? { graceNote: `Complete ${daily.minTripsPerDay} trips in a day to start a streak` }
          : {}),
      resetsAt: daily.resetsAt,
    });
  }
  return rows;
}

export function formatLoyaltyTimeLeft(resetsAt: string | undefined, nowMs: number): string {
  if (!resetsAt) return '';
  const target = new Date(resetsAt).getTime();
  if (!Number.isFinite(target)) return '';
  const remaining = Math.max(0, target - nowMs);
  const seconds = Math.floor(remaining / 1000);
  if (seconds >= 86_400) return `Resets in ${Math.floor(seconds / 86_400)}d ${Math.floor((seconds % 86_400) / 3_600)}h`;
  if (seconds >= 3_600) return `Resets in ${Math.floor(seconds / 3_600)}h ${Math.floor((seconds % 3_600) / 60)}m`;
  if (seconds >= 60) return `Resets in ${Math.floor(seconds / 60)}m`;
  return `Resets in ${seconds}s`;
}

export function loyaltyPerkTexts(snapshot?: LoyaltySnapshot | null): string[] {
  return (snapshot?.perks ?? []).map((perk) => perk.valueLabel || perk.label);
}

export function loyaltyBadgeSubtitle(badge: Pick<LoyaltyBadge, 'kind'>): string {
  switch (String(badge.kind ?? '').toLowerCase()) {
    case 'tier':
      return 'Tier badge';
    case 'week_streak':
      return 'Weekly streak badge';
    case 'month_streak':
      return 'Monthly streak badge';
    case 'day_streak':
      return 'Daily streak badge';
    default:
      return 'Milestone badge';
  }
}
