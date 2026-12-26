/**
 * Pure captain rewards view helpers (Phase 6).
 *
 * Every value displayed on the rewards surfaces comes from server snapshots
 * (integer paise, basis points, IST period keys). These helpers only format
 * labels and derive progress percentages; they never compute fares, payouts,
 * commissions or eligibility.
 */

export type RewardPeriodType = 'day' | 'week' | 'month' | 'quarter' | 'half_year' | 'year' | string;

export type RewardCategory = 'daily' | 'weekly' | 'monthly' | 'long_term' | 'other';

export interface CommissionSlabTierView {
  slab: number;
  fromRide: number;
  toRide?: number | null;
  rateBps: number;
  ratePercent?: number;
  current?: boolean;
}

export interface CaptainCommissionView {
  istDate?: string;
  todayCount?: number;
  todayRideCount?: number;
  todayQualifyingJobCount?: number;
  nextTripNumber?: number;
  rateBps?: number;
  baseRateBps?: number;
  slabNumber?: number;
  freeDayActive?: boolean;
  freeDayCreditsAvailable?: number;
  slabs?: CommissionSlabTierView[];
  nextSlabFromRide?: number;
  ridesToNextSlab?: number;
  generatedAt?: string;
}

export interface RewardRuleProgressView {
  ruleId: string;
  code: string;
  title: string;
  description?: string;
  metric: string;
  periodType: RewardPeriodType;
  periodKey?: string;
  periodStart?: string;
  periodEnd?: string;
  resetsAt?: string;
  countdownSeconds?: number;
  current: number;
  target: number;
  minSample?: number;
  sampleMet?: boolean;
  progressPct: number;
  achieved: boolean;
  rewardType: string;
  rewardValuePaise?: number;
  rewardDays?: number;
  minAcceptanceRateBps?: number;
  maxCancelRateBps?: number;
  acceptanceRateBps?: number;
  cancelRateBps?: number;
  gateMet?: boolean;
  gateFailureReason?: string;
  creditExpiryDays?: number;
  grantId?: string;
  grantStatus?: string;
}

export interface FreeDayCreditView {
  creditId: string;
  status: string;
  sourceRuleId?: string;
  sourcePeriodKey?: string;
  usedIstDate?: string;
  commissionSavedPaise?: number;
  grantedAt?: string;
  expiresAt?: string;
  usedAt?: string;
}

export interface FreeDayActivationView {
  activationId: string;
  istDate: string;
  status: string;
  activatedAt?: string;
  closedAt?: string;
  commissionSavedPaise?: number;
  coveredRideIds?: string[];
  coveredJobIds?: string[];
}

export interface FreeDayWalletView {
  istDate?: string;
  availableCount?: number;
  availableCredits?: FreeDayCreditView[];
  activeToday?: FreeDayActivationView;
  activations?: FreeDayActivationView[];
  history?: FreeDayCreditView[];
  totalCommissionSavedPaise?: number;
  generatedAt?: string;
}

export interface RewardGrantView {
  grantId: string;
  ruleId?: string;
  ruleCode?: string;
  periodType?: string;
  periodKey?: string;
  rewardType?: string;
  rewardValuePaise?: number;
  rewardDays?: number;
  status?: string;
  grantedAt?: string;
  createdAt?: string;
}

export interface RewardSnapshotView {
  asOf?: string;
  commission?: CaptainCommissionView;
  rules?: RewardRuleProgressView[];
  freeDays?: FreeDayWalletView;
  recentGrants?: RewardGrantView[];
  bonusEarnedPaise?: number;
  commissionSavedPaise?: number;
  totalEarnedPaise?: number;
  freeDayActive?: boolean;
  nextResetAt?: string;
}

export interface OfferSlabPreviewView {
  rideNumberToday?: number;
  rateBps?: number;
  commissionPaise?: number;
  baseRateBps?: number;
  freeDayActive?: boolean;
  overrideReason?: string;
  slabLabel?: string;
}

export interface CaptainNotificationLike {
  type?: string;
  title?: string;
  body?: string;
  event?: string;
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function clampRewardPct(value: unknown): number {
  return Math.max(0, Math.min(100, Math.round(num(value))));
}

/** Format basis points as a compact percent label: 1500 -> "15%", 1250 -> "12.5%". */
export function formatCommissionRate(rateBps: unknown): string {
  const pct = Math.round((num(rateBps) / 100) * 10) / 10;
  return `${pct}%`;
}

/** Format whole-rupee reward amounts (server paise) as Indian-grouped rupees. */
export function formatRewardRupees(paise: unknown): string {
  const rupees = Math.round(Math.max(0, num(paise)) / 100);
  return `₹${rupees.toLocaleString('en-IN')}`;
}

export function formatRewardAmount(input: {
  rewardType?: string;
  rewardValuePaise?: number;
  rewardDays?: number;
}): string {
  if (String(input?.rewardType ?? '') === 'commission_free_day') {
    const days = Math.max(1, Math.floor(num(input?.rewardDays, 1)));
    return `${days} free-day credit${days === 1 ? '' : 's'}`;
  }
  return formatRewardRupees(input?.rewardValuePaise ?? 0);
}

export function rewardCategoryForPeriod(periodType: RewardPeriodType): RewardCategory {
  switch (String(periodType ?? '').trim().toLowerCase()) {
    case 'day':
      return 'daily';
    case 'week':
      return 'weekly';
    case 'month':
      return 'monthly';
    case 'quarter':
    case 'half_year':
    case 'year':
      return 'long_term';
    default:
      return 'other';
  }
}

export function partitionRulesByCategory(rules: RewardRuleProgressView[] | undefined | null): {
  daily: RewardRuleProgressView[];
  weekly: RewardRuleProgressView[];
  monthly: RewardRuleProgressView[];
  longTerm: RewardRuleProgressView[];
  other: RewardRuleProgressView[];
} {
  const groups = {
    daily: [] as RewardRuleProgressView[],
    weekly: [] as RewardRuleProgressView[],
    monthly: [] as RewardRuleProgressView[],
    longTerm: [] as RewardRuleProgressView[],
    other: [] as RewardRuleProgressView[],
  };
  for (const rule of Array.isArray(rules) ? rules : []) {
    if (!rule) continue;
    const category = rewardCategoryForPeriod(rule.periodType);
    if (category === 'daily') groups.daily.push(rule);
    else if (category === 'weekly') groups.weekly.push(rule);
    else if (category === 'monthly') groups.monthly.push(rule);
    else if (category === 'long_term') groups.longTerm.push(rule);
    else groups.other.push(rule);
  }
  return groups;
}

export function formatRuleProgressLabel(rule: RewardRuleProgressView): string {
  const metric = String(rule?.metric ?? '').toLowerCase();
  const current = num(rule?.current);
  const target = num(rule?.target);
  if (metric === 'rating_avg') {
    const minSample = Math.max(0, Math.floor(num(rule?.minSample)));
    const sampleNote =
      minSample > 0
        ? rule?.sampleMet
          ? `${minSample} rated trips met`
          : `needs ${minSample} rated trips`
        : 'rated trips';
    return `${current.toFixed(2)}★ · ${sampleNote}`;
  }
  if (metric === 'completed_trips') return `${Math.floor(current)} / ${Math.floor(target)} trips`;
  if (metric === 'active_days') return `${Math.floor(current)} / ${Math.floor(target)} active days`;
  if (metric === 'streak_days') return `${Math.floor(current)} / ${Math.floor(target)} streak days`;
  if (metric === 'value_rides') return `${Math.floor(current)} / ${Math.floor(target)} value rides`;
  return `${Math.floor(current)} / ${Math.floor(target)}`;
}

/** Format the server-provided reset countdown (seconds) as a compact label. */
export function formatResetCountdown(countdownSeconds: unknown): string {
  const seconds = Math.max(0, Math.floor(num(countdownSeconds)));
  if (seconds <= 0) return 'Resets now';
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  if (days > 0) return `Resets in ${days}d ${hours}h`;
  if (hours > 0) return `Resets in ${hours}h ${minutes}m`;
  if (minutes > 0) return `Resets in ${minutes}m`;
  return 'Resets in <1m';
}

export function formatResetCountdownUntil(resetsAt: unknown, nowMs: number = Date.now()): string {
  const target = new Date(String(resetsAt ?? '')).getTime();
  if (!Number.isFinite(target)) return '';
  return formatResetCountdown(Math.max(0, (target - nowMs) / 1000));
}

export interface CommissionSlabProgressView {
  pct: number;
  currentSlab?: CommissionSlabTierView;
  nextSlab?: CommissionSlabTierView;
  ridesToNextSlab?: number;
  nextSlabRateBps?: number;
  nextSlabHint: string;
}

/** Progress inside the captain's current daily slab (server slabs + counters). */
export function commissionSlabProgress(
  commission: CaptainCommissionView | null | undefined,
): CommissionSlabProgressView {
  const slabs = Array.isArray(commission?.slabs) ? commission!.slabs! : [];
  const currentSlab =
    slabs.find((tier) => tier.current) ??
    slabs.find((tier) => Number(tier.slab) === Number(commission?.slabNumber));
  if (!currentSlab) {
    return { pct: 0, nextSlabHint: 'Slab data unavailable' };
  }
  const nextSlab = slabs.find((tier) => Number(tier.slab) === Number(currentSlab.slab) + 1);
  const ridesToNextSlab =
    commission?.ridesToNextSlab !== undefined && commission?.ridesToNextSlab !== null
      ? Math.max(0, Math.floor(num(commission.ridesToNextSlab)))
      : undefined;
  if (!nextSlab) {
    return {
      pct: 100,
      currentSlab,
      nextSlabHint: commission?.freeDayActive
        ? 'Free day active — 0% commission today'
        : 'Lowest marginal slab active today',
    };
  }
  const span = Math.max(1, num(nextSlab.fromRide) - num(currentSlab.fromRide));
  let completedInSlab: number;
  if (ridesToNextSlab !== undefined) {
    completedInSlab = Math.max(0, span - ridesToNextSlab);
  } else {
    completedInSlab = Math.max(
      0,
      num(commission?.todayCount) - (num(currentSlab.fromRide) - 1),
    );
  }
  const pct = clampRewardPct((Math.min(span, completedInSlab) / span) * 100);
  if (commission?.freeDayActive) {
    return {
      pct,
      currentSlab,
      nextSlab,
      ridesToNextSlab,
      nextSlabRateBps: nextSlab.rateBps,
      nextSlabHint: 'Free day active — 0% commission today',
    };
  }
  const nextRate = formatCommissionRate(nextSlab.rateBps);
  const hint =
    ridesToNextSlab !== undefined && ridesToNextSlab > 0
      ? `${ridesToNextSlab} more trip${ridesToNextSlab === 1 ? '' : 's'} to ${nextRate} slab`
      : ridesToNextSlab === 0
        ? `Next trip moves to the ${nextRate} slab`
        : `Next slab at ${nextRate}`;
  return {
    pct,
    currentSlab,
    nextSlab,
    ridesToNextSlab,
    nextSlabRateBps: nextSlab.rateBps,
    nextSlabHint: hint,
  };
}

/** Headline describing the commission rate that applies to the next completed trip. */
export function commissionNextTripLabel(commission: CaptainCommissionView | null | undefined): string {
  if (!commission) return '';
  if (commission.freeDayActive) return 'Free day active → 0% commission';
  const tripNumber = Math.max(1, Math.floor(num(commission.nextTripNumber, 1)));
  return `Trip #${tripNumber} → ${formatCommissionRate(commission.rateBps)} commission`;
}

export function slabRangeLabel(tier: CommissionSlabTierView): string {
  const from = Math.max(1, Math.floor(num(tier.fromRide, 1)));
  const to = tier.toRide === null || tier.toRide === undefined ? null : Math.floor(num(tier.toRide));
  return to === null ? `${from}+` : `${from}–${to}`;
}

export interface OfferCommissionPreview {
  label: string;
  commissionPaise: number;
  freeDayActive: boolean;
  savedPaise: number;
}

/** Build the offer-screen commission preview from server `slabPreview` only. */
export function formatOfferCommissionPreview(
  slabPreview: OfferSlabPreviewView | null | undefined,
): OfferCommissionPreview | null {
  if (!slabPreview || typeof slabPreview !== 'object') return null;
  const rateBps = slabPreview.rateBps;
  if (rateBps === undefined || rateBps === null) return null;
  const freeDayActive =
    slabPreview.freeDayActive === true ||
    String(slabPreview.overrideReason ?? '').toLowerCase().includes('free_day') ||
    String(slabPreview.slabLabel ?? '').toLowerCase().includes('free_day');
  const commissionPaise = Math.max(0, Math.floor(num(slabPreview.commissionPaise)));
  if (freeDayActive) {
    return {
      label: 'Free day active → 0% commission',
      commissionPaise: 0,
      freeDayActive: true,
      savedPaise: commissionPaise,
    };
  }
  const tripNumber = Math.max(1, Math.floor(num(slabPreview.rideNumberToday, 1)));
  return {
    label: `Trip #${tripNumber} → ${formatCommissionRate(rateBps)} commission`,
    commissionPaise,
    freeDayActive: false,
    savedPaise: 0,
  };
}

export interface FreeDaySummaryView {
  availableCount: number;
  activeToday: boolean;
  savedTodayPaise: number;
  totalSavedPaise: number;
  nextExpiresAt?: string;
  expiringSoonCount: number;
  usedDays: {
    key: string;
    istDate: string;
    savedPaise: number;
  }[];
}

export const FREE_DAY_EXPIRING_SOON_DAYS = 14;

/** Countdown label for a free-day credit expiry (server `expiresAt`). */
export function freeDayExpiryLabel(expiresAt: unknown, nowMs: number = Date.now()): string {
  const raw = String(expiresAt ?? '').trim();
  if (!raw) return 'No expiry';
  const target = new Date(raw).getTime();
  if (!Number.isFinite(target)) return 'No expiry';
  const diff = target - nowMs;
  if (diff <= 0) return 'Expired';
  if (diff >= 86_400_000) {
    const days = Math.ceil(diff / 86_400_000);
    return `Expires in ${days} day${days === 1 ? '' : 's'}`;
  }
  const hours = Math.max(1, Math.ceil(diff / 3_600_000));
  return `Expires in ${hours}h`;
}

export interface RuleGateStatusView {
  met: boolean;
  acceptanceLabel?: string;
  cancelLabel?: string;
  failureLabel?: string;
}

function bpsToPercentLabel(bps: unknown): string {
  const pct = Math.round((num(bps) / 100) * 10) / 10;
  return `${pct}%`;
}

/** Eligibility status for captain anti-gaming gates (acceptance / cancel rates). */
export function ruleGateStatus(
  rule: RewardRuleProgressView | null | undefined,
): RuleGateStatusView | null {
  if (!rule) return null;
  const hasAcceptance =
    rule.minAcceptanceRateBps !== undefined || rule.acceptanceRateBps !== undefined;
  const hasCancel = rule.maxCancelRateBps !== undefined || rule.cancelRateBps !== undefined;
  if (!hasAcceptance && !hasCancel) return null;
  const acceptanceRateBps =
    rule.acceptanceRateBps === undefined ? 10_000 : num(rule.acceptanceRateBps, 10_000);
  const cancelRateBps = rule.cancelRateBps === undefined ? 0 : num(rule.cancelRateBps);
  const acceptanceLabel =
    rule.minAcceptanceRateBps !== undefined
      ? `Acceptance ${bpsToPercentLabel(acceptanceRateBps)} (min ${bpsToPercentLabel(rule.minAcceptanceRateBps)})`
      : undefined;
  const cancelLabel =
    rule.maxCancelRateBps !== undefined
      ? `Cancels ${bpsToPercentLabel(cancelRateBps)} (max ${bpsToPercentLabel(rule.maxCancelRateBps)})`
      : undefined;
  const met =
    rule.gateMet !== undefined
      ? rule.gateMet === true
      : (rule.minAcceptanceRateBps === undefined ||
          acceptanceRateBps >= num(rule.minAcceptanceRateBps)) &&
        (rule.maxCancelRateBps === undefined || cancelRateBps <= num(rule.maxCancelRateBps));
  const failureLabel = met
    ? undefined
    : rule.gateFailureReason === 'acceptance_rate_below_min'
      ? 'Acceptance below minimum'
      : rule.gateFailureReason === 'cancel_rate_above_max'
        ? 'Cancel rate above maximum'
        : 'Anti-gaming gate not met';
  return { met, acceptanceLabel, cancelLabel, failureLabel };
}

export function summarizeFreeDayWallet(
  wallet: FreeDayWalletView | null | undefined,
  nowMs: number = Date.now(),
): FreeDaySummaryView {
  const available = Array.isArray(wallet?.availableCredits) ? wallet!.availableCredits! : [];
  const availableCount = Math.max(
    available.length,
    Math.floor(num(wallet?.availableCount)),
  );
  const expiries = available
    .map((credit) => ({ credit, at: new Date(String(credit?.expiresAt ?? '')).getTime() }))
    .filter((entry) => Number.isFinite(entry.at))
    .sort((a, b) => a.at - b.at);
  const nextExpiresAt = expiries.length ? expiries[0].credit.expiresAt : undefined;
  const expiringSoonCount = expiries.filter(
    (entry) => entry.at - nowMs <= FREE_DAY_EXPIRING_SOON_DAYS * 86_400_000,
  ).length;
  const activations = Array.isArray(wallet?.activations) ? wallet!.activations! : [];
  const usedCredits = (Array.isArray(wallet?.history) ? wallet!.history! : []).filter(
    (credit) => String(credit?.status ?? '').toLowerCase() === 'used',
  );
  const usedByDate = new Map<string, number>();
  for (const activation of activations) {
    if (String(activation?.status ?? '').toLowerCase() !== 'closed') continue;
    const date = String(activation.istDate ?? '').trim();
    if (!date) continue;
    usedByDate.set(date, Math.max(num(activation.commissionSavedPaise), usedByDate.get(date) ?? 0));
  }
  for (const credit of usedCredits) {
    const date = String(credit.usedIstDate ?? '').trim();
    if (!date) continue;
    usedByDate.set(date, Math.max(num(credit.commissionSavedPaise), usedByDate.get(date) ?? 0));
  }
  const usedDays = [...usedByDate.entries()]
    .map(([istDate, savedPaise]) => ({ key: istDate, istDate, savedPaise }))
    .sort((a, b) => b.istDate.localeCompare(a.istDate));
  return {
    availableCount,
    activeToday: Boolean(wallet?.activeToday),
    savedTodayPaise: Math.max(0, num(wallet?.activeToday?.commissionSavedPaise)),
    totalSavedPaise: Math.max(0, num(wallet?.totalCommissionSavedPaise)),
    nextExpiresAt,
    expiringSoonCount,
    usedDays,
  };
}

/** Resolve the in-app destination for a captain inbox notification. */
export function resolveCaptainNotificationRoute(
  notification: CaptainNotificationLike | null | undefined,
): string | null {
  const type = String(notification?.type ?? notification?.event ?? '').trim().toLowerCase();
  if (!type) return null;
  if (type.includes('free_day') || type.includes('free-day') || type.includes('expiry')) {
    return '/rewards/free-day';
  }
  if (
    type.includes('milestone') ||
    type.includes('reward') ||
    type.includes('commission') ||
    type.includes('slab')
  ) {
    return '/rewards';
  }
  if (type.includes('payout') || type.includes('incentive') || type.includes('earning')) {
    return '/(tabs)/earnings';
  }
  return null;
}

export function grantStatusLabel(status: unknown): string {
  const value = String(status ?? '').trim().toLowerCase();
  if (value === 'credited' || value === 'used') return 'Credited';
  if (value === 'issued' || value === 'active') return 'Issued';
  if (value === 'revoked') return 'Revoked';
  if (value === 'pending') return 'Pending';
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : 'Recorded';
}
