import { api } from '@/lib/api-client';

export type RewardAudience = 'captain' | 'customer';
export type RewardProgramAudience = RewardAudience | 'both';
export type RewardProgramStatus = 'draft' | 'active' | 'paused' | 'archived';
export type RewardPeriodType = 'day' | 'week' | 'month' | 'quarter' | 'half_year' | 'year';
export type RewardMetric =
  | 'completed_trips'
  | 'rated_trips'
  | 'rating_avg'
  | 'active_days'
  | 'streak_days'
  | 'completed_rides'
  | 'value_rides';
export type RewardType = 'bonus_paise' | 'commission_free_day' | 'cashback_paise';
export type RewardServiceScope = 'all' | 'rides' | 'delivery';
export type CommissionSlabMode = 'marginal_per_ride' | 'whole_day_retroactive';

export interface CommissionSlabTier {
  fromRide: number;
  toRide: number | null;
  rateBps: number;
}

export interface RewardProgram {
  programId: string;
  companyId: string;
  code: string;
  name: string;
  description?: string;
  audience: RewardProgramAudience;
  status: RewardProgramStatus;
  currency: string;
  effectiveFrom?: string;
  effectiveTo?: string;
  monthlyBudgetCapPaise: number;
  monthlyCashbackBudgetCapPaise: number;
  parcelMinValuePaise: number;
  settleRemainderAtMonthEnd: boolean;
  creditExpiryDays: number;
  customerDiscountNoPassBps: number;
  customerDiscountPassBps: number;
  customerDiscountNoPassRideOrdinals: number[];
  customerDiscountPassAllRides: boolean;
  customerDiscountNoPassPerRideCapPaise: number;
  customerDiscountNoPassMonthlyCapPaise: number;
  customerDiscountPassPerRideCapPaise: number;
  customerDiscountPassMonthlyCapPaise: number;
  customerDiscountFunding: 'platform';
  customerDiscountBase: 'fare_before_tax';
  active: boolean;
  version: number;
  ruleCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface RewardProgramInput {
  code?: string;
  name?: string;
  description?: string;
  audience?: RewardProgramAudience;
  status?: RewardProgramStatus;
  effectiveFrom?: string;
  effectiveTo?: string;
  monthlyBudgetCapPaise?: number;
  monthlyCashbackBudgetCapPaise?: number;
  parcelMinValuePaise?: number;
  settleRemainderAtMonthEnd?: boolean;
  creditExpiryDays?: number;
  customerDiscountNoPassBps?: number;
  customerDiscountPassBps?: number;
  customerDiscountNoPassRideOrdinals?: number[];
  customerDiscountPassAllRides?: boolean;
  customerDiscountNoPassPerRideCapPaise?: number;
  customerDiscountNoPassMonthlyCapPaise?: number;
  customerDiscountPassPerRideCapPaise?: number;
  customerDiscountPassMonthlyCapPaise?: number;
  customerDiscountFunding?: 'platform';
  customerDiscountBase?: 'fare_before_tax';
  active?: boolean;
}

export interface SuperadminRewardProgramInput extends RewardProgramInput {
  companyId: string;
}

export interface RewardRule {
  ruleId: string;
  companyId: string;
  programId: string;
  code: string;
  title: string;
  description?: string;
  audience: RewardAudience;
  metric: RewardMetric;
  serviceScope: RewardServiceScope;
  periodType: RewardPeriodType;
  threshold: number;
  minSample?: number;
  minRideFarePaise?: number;
  rewardType: RewardType;
  rewardValuePaise?: number;
  rewardDays?: number;
  maxRides?: number;
  requiresPass?: boolean;
  minAcceptanceRateBps?: number;
  maxCancelRateBps?: number;
  creditExpiryDays?: number;
  maxPerPeriod: number;
  stackable: boolean;
  active: boolean;
  effectiveFrom?: string;
  effectiveTo?: string;
  displayOrder: number;
  version: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface RewardRuleInput {
  code?: string;
  title?: string;
  description?: string;
  audience?: RewardAudience;
  metric?: RewardMetric;
  serviceScope?: RewardServiceScope;
  periodType?: RewardPeriodType;
  threshold?: number;
  minSample?: number;
  minRideFarePaise?: number;
  rewardType?: RewardType;
  rewardValuePaise?: number;
  rewardDays?: number;
  maxRides?: number;
  requiresPass?: boolean;
  minAcceptanceRateBps?: number;
  maxCancelRateBps?: number;
  creditExpiryDays?: number;
  maxPerPeriod?: number;
  stackable?: boolean;
  active?: boolean;
  effectiveFrom?: string;
  effectiveTo?: string;
  displayOrder?: number;
}

export interface CommissionSlabConfig {
  configId: string;
  companyId: string;
  version: number;
  mode: CommissionSlabMode;
  slabs: CommissionSlabTier[];
  effectiveFrom: string;
  effectiveTo?: string;
  active: boolean;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface CommissionSlabConfigInput {
  mode?: CommissionSlabMode;
  slabs: CommissionSlabTier[];
  effectiveFrom?: string;
  effectiveTo?: string;
  notes?: string;
  active?: boolean;
}

export interface RewardSimulationRule {
  ruleId?: string;
  code: string;
  title: string;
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
  gateFailureReason?: string;
  estimatedPayoutPaise: number;
  estimatedFreeDayCredits: number;
}

export interface RewardSimulation {
  generatedAt: string;
  audience: RewardAudience;
  programId?: string;
  programCode?: string;
  timezone: string;
  rules: RewardSimulationRule[];
  metrics: Record<string, number>;
  summary: {
    totalRules: number;
    achievedRules: number;
    estimatedBonusPaise: number;
    estimatedCashbackPaise: number;
    estimatedFreeDayCredits: number;
    nextRuleCode?: string;
    nextRuleTitle?: string;
    nextRuleProgressPct?: number;
    periodLabel?: string;
  };
  slab?: {
    tripNumber: number;
    rateBps: number;
    slab?: CommissionSlabTier;
    mode: CommissionSlabMode;
    configVersion?: number;
    freeDayActive: boolean;
    overrideReason?: string;
    estimatedCommissionPaise?: number;
  };
  cashback?: {
    passActive: boolean;
    rideCount: number;
    valueRideCount: number;
    eligibleTierCode?: string;
    totalCashbackPaise: number;
    installmentsPaise: number[];
    unlockAfterRides?: number;
    redemptionWindowStartRide?: number;
    redemptionWindowEndRide?: number;
    monthlyCashbackBudgetCapPaise?: number;
  };
  discount?: {
    passActive: boolean;
    rideOrdinal: number;
    farePaise: number;
    eligible: boolean;
    rateBps: number;
    perRideCapPaise: number;
    monthlyCapPaise: number;
    monthlyUsedPaise: number;
    monthlyReservedPaise: number;
    monthlyRemainingPaise: number;
    appliedPaise: number;
    monthlyRemainingAfterPaise: number;
    ruleLabel: string;
    funding: string;
    base: string;
  };
  budget: {
    monthKey: string;
    capPaise: number;
    grantedPaise: number;
    remainingPaise: number;
    withinCap: boolean;
  };
}

export interface RewardSimulateInput {
  programId?: string;
  companyId?: string;
  audience: RewardAudience;
  completedRides?: number;
  completedJobs?: number;
  parcelValuesPaise?: number[];
  ratedTrips?: number;
  ratingAvg?: number;
  activeDays?: number;
  streakDays?: number;
  valueRides?: number;
  passActive?: boolean;
  tripNumber?: number;
  commissionBasePaise?: number;
  freeDayActive?: boolean;
  grossMonthlyCommissionPaise?: number;
  acceptanceRateBps?: number;
  cancelRateBps?: number;
  rideOrdinal?: number;
  rideFarePaise?: number;
  monthlyDiscountUsedPaise?: number;
  now?: string;
}

export interface RewardGrant {
  grantId: string;
  companyId: string;
  audience: RewardAudience;
  subjectId: string;
  ruleId: string;
  ruleCode: string;
  programId?: string;
  periodType?: string;
  periodKey: string;
  monthKey: string;
  rewardType: RewardType;
  rewardValuePaise?: number;
  rewardDays?: number;
  maxRides?: number;
  status: string;
  note?: string;
  ledgerEntryId?: string;
  voucherId?: string;
  grantedAt?: string;
  revokedAt?: string;
  revokedBy?: string;
  revokeReason?: string;
  version: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface RewardGrantList {
  items: RewardGrant[];
  total: number;
  page: number;
  limit: number;
}

export interface RewardGrantsQuery {
  page?: number;
  limit?: number;
  audience?: string;
  status?: string;
  monthKey?: string;
  programId?: string;
}

export interface RewardBudget {
  companyId: string;
  monthKey: string;
  capPaise: number;
  grantedPaise: number;
  pendingPaise: number;
  remainingPaise: number;
  usedPct: number;
  withinCap: boolean;
  grantsCount: number;
  grossCommissionPaise?: number;
  captainRewardsPaise?: number;
  captainRewardsPct?: number;
  captainRewardsAlert?: 'ok' | 'yellow' | 'red';
  generatedAt: string;
}

export interface SuperadminRewardBudgetCompany {
  companyId: string;
  programCode?: string;
  capPaise: number;
  grantedPaise: number;
  remainingPaise: number;
  usedPct: number;
  grantsCount: number;
  grossCommissionPaise?: number;
  captainRewardsPaise?: number;
  captainRewardsPct?: number;
  captainRewardsAlert?: 'ok' | 'yellow' | 'red';
}

export interface SuperadminRewardBudgetOverview {
  monthKey: string;
  generatedAt: string;
  companies: SuperadminRewardBudgetCompany[];
}

export const REWARD_AUDIENCE_OPTIONS: { value: RewardAudience; label: string }[] = [
  { value: 'captain', label: 'Captain' },
  { value: 'customer', label: 'Customer' },
];

export const REWARD_PROGRAM_AUDIENCE_OPTIONS: { value: RewardProgramAudience; label: string }[] = [
  { value: 'both', label: 'Pilot + Customer' },
  { value: 'captain', label: 'Pilot only' },
  { value: 'customer', label: 'Customer only' },
];

export const REWARD_PROGRAM_STATUS_OPTIONS: { value: RewardProgramStatus; label: string }[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'archived', label: 'Archived' },
];

export const REWARD_METRIC_OPTIONS: { value: RewardMetric; label: string }[] = [
  { value: 'completed_trips', label: 'Completed trips (rides + ₹100+ parcels)' },
  { value: 'completed_rides', label: 'Completed rides' },
  { value: 'value_rides', label: 'Rides above minimum fare' },
  { value: 'rated_trips', label: 'Rated trips' },
  { value: 'rating_avg', label: 'Average rating (with min sample)' },
  { value: 'active_days', label: 'Active days' },
  { value: 'streak_days', label: 'Streak days' },
];

export const REWARD_PERIOD_OPTIONS: { value: RewardPeriodType; label: string }[] = [
  { value: 'day', label: 'Day (IST)' },
  { value: 'week', label: 'Week (Mon–Sun IST)' },
  { value: 'month', label: 'Month (IST)' },
  { value: 'quarter', label: 'Quarter (IST)' },
  { value: 'half_year', label: 'Half-year (IST)' },
  { value: 'year', label: 'Year (IST)' },
];

export const CAPTAIN_REWARDS_ALERT_YELLOW_PCT = 18;
export const CAPTAIN_REWARDS_ALERT_RED_PCT = 22;

export const DEFAULT_CUSTOMER_DISCOUNT_CONFIG = {
  customerDiscountNoPassBps: 500,
  customerDiscountPassBps: 1000,
  customerDiscountNoPassRideOrdinals: [1, 3, 5],
  customerDiscountPassAllRides: true,
  customerDiscountNoPassPerRideCapPaise: 3000,
  customerDiscountNoPassMonthlyCapPaise: 19900,
  customerDiscountPassPerRideCapPaise: 5000,
  customerDiscountPassMonthlyCapPaise: 39900,
  customerDiscountFunding: 'platform' as const,
  customerDiscountBase: 'fare_before_tax' as const,
};

export const REWARD_TYPE_OPTIONS: { value: RewardType; label: string }[] = [
  { value: 'bonus_paise', label: 'Bonus (₹)' },
  { value: 'commission_free_day', label: 'Commission-free day credit' },
  { value: 'cashback_paise', label: 'Legacy customer cashback (₹)' },
];

export const REWARD_SCOPE_OPTIONS: { value: RewardServiceScope; label: string }[] = [
  { value: 'all', label: 'Rides + delivery' },
  { value: 'rides', label: 'Rides only' },
  { value: 'delivery', label: 'Delivery only' },
];

export const SLAB_MODE_OPTIONS: { value: CommissionSlabMode; label: string }[] = [
  { value: 'marginal_per_ride', label: 'Marginal per ride (default)' },
  { value: 'whole_day_retroactive', label: 'Whole-day retroactive' },
];

export const REWARD_METRIC_LABELS: Record<string, string> = Object.fromEntries(
  REWARD_METRIC_OPTIONS.map((item) => [item.value, item.label]),
);
export const REWARD_PERIOD_LABELS: Record<string, string> = Object.fromEntries(
  REWARD_PERIOD_OPTIONS.map((item) => [item.value, item.label]),
);
export const REWARD_TYPE_LABELS: Record<string, string> = Object.fromEntries(
  REWARD_TYPE_OPTIONS.map((item) => [item.value, item.label]),
);

export function newRewardAdminKey(prefix = 'reward-admin'): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`.slice(0, 128);
}

export function normalizeRewardCode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

export function formatPaiseToRupees(paise?: number | null): string {
  const value = Number(paise);
  if (!Number.isFinite(value)) return '—';
  return `₹${(value / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export function currentIstMonthKey(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + 330 * 60_000);
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function validateRewardProgramInput(
  input: RewardProgramInput,
  options: { requireIdentity?: boolean; requireCompanyId?: boolean } = {},
): { ok: boolean; errors: Record<string, string>; value?: RewardProgramInput } {
  const errors: Record<string, string> = {};
  const requireIdentity = options.requireIdentity !== false;
  const code = normalizeRewardCode(input?.code);
  const name = String(input?.name ?? '').trim();
  if (requireIdentity && (code.length < 2 || code.length > 40 || !/^[A-Z0-9][A-Z0-9_-]*$/.test(code))) {
    errors.code = 'Code must be 2–40 uppercase letters, digits, underscore or hyphen';
  }
  if (requireIdentity && (name.length < 2 || name.length > 80)) {
    errors.name = 'Name must be 2–80 characters';
  }
  const description = String(input?.description ?? '').trim();
  if (description.length > 500) errors.description = 'Description must be at most 500 characters';
  const capRaw = input?.monthlyBudgetCapPaise;
  if (capRaw !== undefined && capRaw !== null) {
    if (!Number.isInteger(Number(capRaw)) || Number(capRaw) < 0 || Number(capRaw) > 1_000_000_000) {
      errors.monthlyBudgetCapPaise = 'Budget cap must be a non-negative integer in paise';
    }
  }
  const parcelRaw = input?.parcelMinValuePaise;
  if (parcelRaw !== undefined && parcelRaw !== null) {
    if (!Number.isInteger(Number(parcelRaw)) || Number(parcelRaw) < 0 || Number(parcelRaw) > 1_000_000) {
      errors.parcelMinValuePaise = 'Parcel minimum value must be 0–10,000 ₹ in paise';
    }
  }
  const cashbackCapRaw = input?.monthlyCashbackBudgetCapPaise;
  if (cashbackCapRaw !== undefined && cashbackCapRaw !== null) {
    if (!Number.isInteger(Number(cashbackCapRaw)) || Number(cashbackCapRaw) < 0 || Number(cashbackCapRaw) > 1_000_000_000) {
      errors.monthlyCashbackBudgetCapPaise = 'Cashback budget cap must be a non-negative integer in paise (0 = auto 35% of gross commission)';
    }
  }
  const expiryRaw = input?.creditExpiryDays;
  if (expiryRaw !== undefined && expiryRaw !== null) {
    if (!Number.isInteger(Number(expiryRaw)) || Number(expiryRaw) < 0 || Number(expiryRaw) > 3650) {
      errors.creditExpiryDays = 'Credit expiry must be an integer 0–3650 days';
    }
  }
  const noPassBpsRaw = input?.customerDiscountNoPassBps;
  if (noPassBpsRaw !== undefined && noPassBpsRaw !== null) {
    if (!Number.isInteger(Number(noPassBpsRaw)) || Number(noPassBpsRaw) < 0 || Number(noPassBpsRaw) > 10_000) {
      errors.customerDiscountNoPassBps = 'No-Pass discount must be 0–100% (0–10,000 bps)';
    }
  }
  const passBpsRaw = input?.customerDiscountPassBps;
  if (passBpsRaw !== undefined && passBpsRaw !== null) {
    if (!Number.isInteger(Number(passBpsRaw)) || Number(passBpsRaw) < 0 || Number(passBpsRaw) > 10_000) {
      errors.customerDiscountPassBps = 'Pass discount must be 0–100% (0–10,000 bps)';
    }
  }
  let discountOrdinals: number[] | undefined;
  if (input?.customerDiscountNoPassRideOrdinals !== undefined) {
    const raw = input.customerDiscountNoPassRideOrdinals;
    if (!Array.isArray(raw) || raw.length === 0) {
      errors.customerDiscountNoPassRideOrdinals = 'Add at least one eligible ride number';
    } else {
      const parsed = raw.map((entry) => Number(entry));
      if (parsed.some((entry) => !Number.isInteger(entry) || entry < 1 || entry > 100)) {
        errors.customerDiscountNoPassRideOrdinals = 'Ride numbers must be integers 1–100';
      } else {
        discountOrdinals = [...new Set(parsed)].sort((a, b) => a - b);
      }
    }
  }
  const capFields: Array<[keyof RewardProgramInput, string]> = [
    ['customerDiscountNoPassPerRideCapPaise', 'No-Pass per-ride cap'],
    ['customerDiscountNoPassMonthlyCapPaise', 'No-Pass monthly cap'],
    ['customerDiscountPassPerRideCapPaise', 'Pass per-ride cap'],
    ['customerDiscountPassMonthlyCapPaise', 'Pass monthly cap'],
  ];
  for (const [key, label] of capFields) {
    const raw = input?.[key] as number | undefined;
    if (raw !== undefined && raw !== null) {
      if (!Number.isInteger(Number(raw)) || Number(raw) < 0 || Number(raw) > 1_000_000_000) {
        errors[String(key)] = `${label} must be a non-negative integer in paise`;
      }
    }
  }
  if (
    input?.customerDiscountFunding !== undefined &&
    input.customerDiscountFunding !== 'platform'
  ) {
    errors.customerDiscountFunding = 'Discount funding must be platform';
  }
  if (
    input?.customerDiscountBase !== undefined &&
    input.customerDiscountBase !== 'fare_before_tax'
  ) {
    errors.customerDiscountBase = 'Discount base must be fare before tax';
  }
  const from = input?.effectiveFrom ? new Date(input.effectiveFrom).getTime() : undefined;
  const to = input?.effectiveTo ? new Date(input.effectiveTo).getTime() : undefined;
  if (from !== undefined && !Number.isFinite(from)) errors.effectiveFrom = 'Effective from must be a valid date';
  if (to !== undefined && !Number.isFinite(to)) errors.effectiveTo = 'Effective to must be a valid date';
  if (from !== undefined && to !== undefined && Number.isFinite(from) && Number.isFinite(to) && from >= to) {
    errors.effectiveTo = 'Effective to must be after effective from';
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  const value: RewardProgramInput = {
    ...(requireIdentity ? { code, name } : {}),
    ...(description ? { description } : {}),
    ...(input?.audience ? { audience: input.audience } : {}),
    ...(input?.status ? { status: input.status } : {}),
    ...(input?.effectiveFrom ? { effectiveFrom: input.effectiveFrom } : {}),
    ...(input?.effectiveTo ? { effectiveTo: input.effectiveTo } : {}),
    ...(capRaw !== undefined && capRaw !== null ? { monthlyBudgetCapPaise: Number(capRaw) } : {}),
    ...(cashbackCapRaw !== undefined && cashbackCapRaw !== null
      ? { monthlyCashbackBudgetCapPaise: Number(cashbackCapRaw) }
      : {}),
    ...(parcelRaw !== undefined && parcelRaw !== null ? { parcelMinValuePaise: Number(parcelRaw) } : {}),
    ...(input?.settleRemainderAtMonthEnd !== undefined
      ? { settleRemainderAtMonthEnd: Boolean(input.settleRemainderAtMonthEnd) }
      : {}),
    ...(expiryRaw !== undefined && expiryRaw !== null ? { creditExpiryDays: Number(expiryRaw) } : {}),
    ...(noPassBpsRaw !== undefined && noPassBpsRaw !== null
      ? { customerDiscountNoPassBps: Number(noPassBpsRaw) }
      : {}),
    ...(passBpsRaw !== undefined && passBpsRaw !== null
      ? { customerDiscountPassBps: Number(passBpsRaw) }
      : {}),
    ...(discountOrdinals !== undefined
      ? { customerDiscountNoPassRideOrdinals: discountOrdinals }
      : {}),
    ...(input?.customerDiscountPassAllRides !== undefined
      ? { customerDiscountPassAllRides: Boolean(input.customerDiscountPassAllRides) }
      : {}),
    ...(input?.customerDiscountNoPassPerRideCapPaise !== undefined &&
    input?.customerDiscountNoPassPerRideCapPaise !== null
      ? { customerDiscountNoPassPerRideCapPaise: Number(input.customerDiscountNoPassPerRideCapPaise) }
      : {}),
    ...(input?.customerDiscountNoPassMonthlyCapPaise !== undefined &&
    input?.customerDiscountNoPassMonthlyCapPaise !== null
      ? { customerDiscountNoPassMonthlyCapPaise: Number(input.customerDiscountNoPassMonthlyCapPaise) }
      : {}),
    ...(input?.customerDiscountPassPerRideCapPaise !== undefined &&
    input?.customerDiscountPassPerRideCapPaise !== null
      ? { customerDiscountPassPerRideCapPaise: Number(input.customerDiscountPassPerRideCapPaise) }
      : {}),
    ...(input?.customerDiscountPassMonthlyCapPaise !== undefined &&
    input?.customerDiscountPassMonthlyCapPaise !== null
      ? { customerDiscountPassMonthlyCapPaise: Number(input.customerDiscountPassMonthlyCapPaise) }
      : {}),
    ...(input?.customerDiscountFunding ? { customerDiscountFunding: input.customerDiscountFunding } : {}),
    ...(input?.customerDiscountBase ? { customerDiscountBase: input.customerDiscountBase } : {}),
    ...(input?.active !== undefined ? { active: Boolean(input.active) } : {}),
  };
  return { ok: true, errors: {}, value };
}

export function validateRewardRuleInput(
  input: RewardRuleInput,
  options: { requireIdentity?: boolean } = {},
): { ok: boolean; errors: Record<string, string>; value?: RewardRuleInput } {
  const errors: Record<string, string> = {};
  const requireIdentity = options.requireIdentity !== false;
  const code = normalizeRewardCode(input?.code);
  const title = String(input?.title ?? '').trim();
  if (requireIdentity && (code.length < 2 || code.length > 48 || !/^[A-Z0-9][A-Z0-9_-]*$/.test(code))) {
    errors.code = 'Code must be 2–48 uppercase letters, digits, underscore or hyphen';
  }
  if (requireIdentity && (title.length < 2 || title.length > 120)) {
    errors.title = 'Title must be 2–120 characters';
  }
  if (requireIdentity) {
    if (input?.audience !== 'captain' && input?.audience !== 'customer') {
      errors.audience = 'Select pilot or customer';
    }
    if (!input?.metric || !REWARD_METRIC_OPTIONS.some((o) => o.value === input.metric)) {
      errors.metric = 'Select a metric';
    }
    if (!input?.periodType || !REWARD_PERIOD_OPTIONS.some((o) => o.value === input.periodType)) {
      errors.periodType = 'Select a period';
    }
    if (!input?.rewardType || !REWARD_TYPE_OPTIONS.some((o) => o.value === input.rewardType)) {
      errors.rewardType = 'Select a reward type';
    }
  }
  if (input?.threshold !== undefined) {
    const threshold = Number(input.threshold);
    if (!Number.isFinite(threshold) || threshold < 0) errors.threshold = 'Threshold must be 0 or more';
    if (input.metric === 'rating_avg' && threshold > 5) errors.threshold = 'Rating threshold must be 0–5';
  } else if (requireIdentity) {
    errors.threshold = 'Threshold is required';
  }
  if (input?.minSample !== undefined && input.minSample !== null) {
    const minSample = Number(input.minSample);
    if (!Number.isInteger(minSample) || minSample < 0) errors.minSample = 'Min sample must be a non-negative integer';
  } else if (requireIdentity && input?.metric === 'rating_avg') {
    errors.minSample = 'Min rated trips is required for rating rules';
  }
  const isValueReward = input?.rewardType === 'bonus_paise' || input?.rewardType === 'cashback_paise';
  if (isValueReward) {
    if (input?.rewardValuePaise === undefined || input?.rewardValuePaise === null) {
      errors.rewardValuePaise = 'Reward amount is required';
    } else {
      const value = Number(input.rewardValuePaise);
      if (!Number.isInteger(value) || value < 1) errors.rewardValuePaise = 'Reward must be a positive integer in paise';
    }
  }
  if (input?.rewardType === 'commission_free_day') {
    const days = input.rewardDays === undefined ? 1 : Number(input.rewardDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) errors.rewardDays = 'Days must be an integer 1–365';
  }
  if (input?.minRideFarePaise !== undefined && input.minRideFarePaise !== null) {
    const fare = Number(input.minRideFarePaise);
    if (!Number.isInteger(fare) || fare < 0) errors.minRideFarePaise = 'Minimum fare must be a non-negative integer in paise';
  }
  if (input?.maxRides !== undefined && input.maxRides !== null) {
    const rides = Number(input.maxRides);
    if (!Number.isInteger(rides) || rides < 0 || rides > 100) errors.maxRides = 'Max rides must be an integer 0–100';
  }
  const minAcceptanceRaw = input?.minAcceptanceRateBps;
  if (minAcceptanceRaw !== undefined && minAcceptanceRaw !== null) {
    if (!Number.isInteger(Number(minAcceptanceRaw)) || Number(minAcceptanceRaw) < 0 || Number(minAcceptanceRaw) > 10_000) {
      errors.minAcceptanceRateBps = 'Minimum acceptance rate must be 0–10,000 bps';
    }
  }
  const maxCancelRaw = input?.maxCancelRateBps;
  if (maxCancelRaw !== undefined && maxCancelRaw !== null) {
    if (!Number.isInteger(Number(maxCancelRaw)) || Number(maxCancelRaw) < 0 || Number(maxCancelRaw) > 10_000) {
      errors.maxCancelRateBps = 'Maximum cancel rate must be 0–10,000 bps';
    }
  }
  const ruleExpiryRaw = input?.creditExpiryDays;
  if (ruleExpiryRaw !== undefined && ruleExpiryRaw !== null) {
    if (!Number.isInteger(Number(ruleExpiryRaw)) || Number(ruleExpiryRaw) < 0 || Number(ruleExpiryRaw) > 3650) {
      errors.creditExpiryDays = 'Credit expiry override must be an integer 0–3650 days';
    }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  const value: RewardRuleInput = {
    ...(requireIdentity ? { code, title } : {}),
    ...(String(input?.description ?? '').trim() ? { description: String(input?.description).trim() } : {}),
    ...(input?.audience ? { audience: input.audience } : {}),
    ...(input?.metric ? { metric: input.metric } : {}),
    ...(input?.serviceScope ? { serviceScope: input.serviceScope } : {}),
    ...(input?.periodType ? { periodType: input.periodType } : {}),
    ...(input?.threshold !== undefined ? { threshold: Number(input.threshold) } : {}),
    ...(input?.minSample !== undefined && input.minSample !== null ? { minSample: Number(input.minSample) } : {}),
    ...(input?.minRideFarePaise !== undefined && input.minRideFarePaise !== null
      ? { minRideFarePaise: Number(input.minRideFarePaise) }
      : {}),
    ...(input?.rewardType ? { rewardType: input.rewardType } : {}),
    ...(input?.rewardValuePaise !== undefined && input.rewardValuePaise !== null
      ? { rewardValuePaise: Number(input.rewardValuePaise) }
      : {}),
    ...(input?.rewardType === 'commission_free_day'
      ? { rewardDays: input.rewardDays === undefined ? 1 : Number(input.rewardDays) }
      : {}),
    ...(input?.maxRides !== undefined && input.maxRides !== null ? { maxRides: Number(input.maxRides) } : {}),
    ...(input?.requiresPass !== undefined ? { requiresPass: Boolean(input.requiresPass) } : {}),
    ...(minAcceptanceRaw !== undefined && minAcceptanceRaw !== null
      ? { minAcceptanceRateBps: Number(minAcceptanceRaw) }
      : {}),
    ...(maxCancelRaw !== undefined && maxCancelRaw !== null ? { maxCancelRateBps: Number(maxCancelRaw) } : {}),
    ...(ruleExpiryRaw !== undefined && ruleExpiryRaw !== null
      ? { creditExpiryDays: Number(ruleExpiryRaw) }
      : {}),
    ...(input?.maxPerPeriod !== undefined ? { maxPerPeriod: Number(input.maxPerPeriod) } : {}),
    ...(input?.stackable !== undefined ? { stackable: Boolean(input.stackable) } : {}),
    ...(input?.active !== undefined ? { active: Boolean(input.active) } : {}),
    ...(input?.effectiveFrom ? { effectiveFrom: input.effectiveFrom } : {}),
    ...(input?.effectiveTo ? { effectiveTo: input.effectiveTo } : {}),
    ...(input?.displayOrder !== undefined ? { displayOrder: Number(input.displayOrder) } : {}),
  };
  return { ok: true, errors: {}, value };
}

export function validateCommissionSlabInput(input: CommissionSlabConfigInput): {
  ok: boolean;
  errors: Record<string, string>;
  value?: CommissionSlabConfigInput;
} {
  const errors: Record<string, string> = {};
  const slabs = Array.isArray(input?.slabs) ? input.slabs : [];
  if (slabs.length === 0) errors.slabs = 'Add at least one slab tier';
  const normalized = slabs.map((slab) => ({
    fromRide: Number(slab.fromRide),
    toRide: slab.toRide === null ? null : Number(slab.toRide),
    rateBps: Number(slab.rateBps),
  }));
  if (slabs.length > 0) {
    if (!Number.isInteger(normalized[0].fromRide) || normalized[0].fromRide !== 1) {
      errors.slabs = 'First tier must start at ride 1';
    }
    normalized.forEach((slab, index) => {
      if (!Number.isInteger(slab.fromRide) || slab.fromRide < 1) {
        errors.slabs = `Tier ${index + 1}: fromRide must be an integer ≥ 1`;
      }
      if (slab.toRide !== null && (!Number.isInteger(slab.toRide) || slab.toRide < slab.fromRide)) {
        errors.slabs = `Tier ${index + 1}: toRide must be blank or ≥ fromRide`;
      }
      if (!Number.isInteger(slab.rateBps) || slab.rateBps < 0 || slab.rateBps > 10000) {
        errors.slabs = `Tier ${index + 1}: rate must be 0–100%`;
      }
      const isLast = index === normalized.length - 1;
      if (!isLast) {
        if (slab.toRide === null) errors.slabs = `Tier ${index + 1}: only the last tier can be open-ended`;
        else if (normalized[index + 1].fromRide !== slab.toRide + 1) {
          errors.slabs = `Tier ${index + 2} must start at ${slab.toRide + 1}`;
        }
      } else if (slab.toRide !== null) {
        errors.slabs = 'Last tier must be open-ended (leave "to ride" blank)';
      }
    });
  }
  const from = input?.effectiveFrom ? new Date(input.effectiveFrom).getTime() : undefined;
  const to = input?.effectiveTo ? new Date(input.effectiveTo).getTime() : undefined;
  if (from !== undefined && !Number.isFinite(from)) errors.effectiveFrom = 'Effective from must be a valid date';
  if (to !== undefined && !Number.isFinite(to)) errors.effectiveTo = 'Effective to must be a valid date';
  if (from !== undefined && to !== undefined && Number.isFinite(from) && Number.isFinite(to) && from >= to) {
    errors.effectiveTo = 'Effective to must be after effective from';
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    errors: {},
    value: {
      mode: input.mode ?? 'marginal_per_ride',
      slabs: normalized,
      ...(input.effectiveFrom ? { effectiveFrom: input.effectiveFrom } : {}),
      ...(input.effectiveTo ? { effectiveTo: input.effectiveTo } : {}),
      ...(input.notes ? { notes: input.notes } : {}),
      active: input.active !== false,
    },
  };
}

function queryString(params: Record<string, string | number | undefined>): string {
  const entries = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '')
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`);
  return entries.length ? `?${entries.join('&')}` : '';
}

function mutationOptions(method: 'POST' | 'PATCH', body: unknown, key?: string) {
  return {
    method,
    ...(key ? { headers: { 'Idempotency-Key': key } } : {}),
    body,
  };
}

export const rewardProgramAdminApi = {
  listPrograms: () => api<RewardProgram[]>('/admin/rewards/programs'),
  createProgram: (input: RewardProgramInput, idempotencyKey: string) =>
    api<RewardProgram>('/admin/rewards/programs', mutationOptions('POST', input, idempotencyKey)),
  updateProgram: (id: string, input: RewardProgramInput, idempotencyKey: string) =>
    api<RewardProgram>(
      `/admin/rewards/programs/${encodeURIComponent(id)}`,
      mutationOptions('PATCH', input, idempotencyKey),
    ),
  listRules: (programId: string) =>
    api<RewardRule[]>(`/admin/rewards/programs/${encodeURIComponent(programId)}/rules`),
  createRule: (programId: string, input: RewardRuleInput, idempotencyKey: string) =>
    api<RewardRule>(
      `/admin/rewards/programs/${encodeURIComponent(programId)}/rules`,
      mutationOptions('POST', input, idempotencyKey),
    ),
  updateRule: (programId: string, ruleId: string, input: RewardRuleInput, idempotencyKey: string) =>
    api<RewardRule>(
      `/admin/rewards/programs/${encodeURIComponent(programId)}/rules/${encodeURIComponent(ruleId)}`,
      mutationOptions('PATCH', input, idempotencyKey),
    ),
  listSlabConfigs: () => api<CommissionSlabConfig[]>('/admin/rewards/commission-slabs'),
  createSlabConfig: (input: CommissionSlabConfigInput, idempotencyKey: string) =>
    api<CommissionSlabConfig>(
      '/admin/rewards/commission-slabs',
      mutationOptions('POST', input, idempotencyKey),
    ),
  updateSlabConfig: (
    id: string,
    input: { active?: boolean; effectiveTo?: string; notes?: string },
    idempotencyKey: string,
  ) =>
    api<CommissionSlabConfig>(
      `/admin/rewards/commission-slabs/${encodeURIComponent(id)}`,
      mutationOptions('PATCH', input, idempotencyKey),
    ),
  simulate: (input: RewardSimulateInput) =>
    api<RewardSimulation>('/admin/rewards/simulate', { method: 'POST', body: input }),
  getBudget: (monthKey?: string) =>
    api<RewardBudget>(`/admin/rewards/budget${queryString({ monthKey })}`),
  listGrants: (query: RewardGrantsQuery = {}) =>
    api<RewardGrantList>(
      `/admin/rewards/grants${queryString({
        page: query.page,
        limit: query.limit,
        audience: query.audience,
        status: query.status,
        monthKey: query.monthKey,
        programId: query.programId,
      })}`,
    ),
  revokeGrant: (grantId: string, reason: string, idempotencyKey: string) =>
    api<RewardGrant>(
      `/admin/rewards/grants/${encodeURIComponent(grantId)}/revoke`,
      mutationOptions('POST', { reason }, idempotencyKey),
    ),
};

export const superadminRewardProgramApi = {
  listPrograms: (companyId?: string) =>
    api<RewardProgram[]>(`/superadmin/rewards/programs${queryString({ companyId })}`),
  createProgram: (input: SuperadminRewardProgramInput, idempotencyKey: string) =>
    api<RewardProgram>('/superadmin/rewards/programs', mutationOptions('POST', input, idempotencyKey)),
  updateProgram: (id: string, input: RewardProgramInput, idempotencyKey: string) =>
    api<RewardProgram>(
      `/superadmin/rewards/programs/${encodeURIComponent(id)}`,
      mutationOptions('PATCH', input, idempotencyKey),
    ),
  listRules: (programId: string) =>
    api<RewardRule[]>(`/superadmin/rewards/programs/${encodeURIComponent(programId)}/rules`),
  createRule: (programId: string, input: RewardRuleInput, idempotencyKey: string) =>
    api<RewardRule>(
      `/superadmin/rewards/programs/${encodeURIComponent(programId)}/rules`,
      mutationOptions('POST', input, idempotencyKey),
    ),
  updateRule: (programId: string, ruleId: string, input: RewardRuleInput, idempotencyKey: string) =>
    api<RewardRule>(
      `/superadmin/rewards/programs/${encodeURIComponent(programId)}/rules/${encodeURIComponent(ruleId)}`,
      mutationOptions('PATCH', input, idempotencyKey),
    ),
  listSlabConfigs: (companyId?: string) =>
    api<CommissionSlabConfig[]>(`/superadmin/rewards/commission-slabs${queryString({ companyId })}`),
  createSlabConfig: (
    input: CommissionSlabConfigInput & { companyId: string },
    idempotencyKey: string,
  ) =>
    api<CommissionSlabConfig>(
      '/superadmin/rewards/commission-slabs',
      mutationOptions('POST', input, idempotencyKey),
    ),
  updateSlabConfig: (
    id: string,
    input: { active?: boolean; effectiveTo?: string; notes?: string },
    idempotencyKey: string,
  ) =>
    api<CommissionSlabConfig>(
      `/superadmin/rewards/commission-slabs/${encodeURIComponent(id)}`,
      mutationOptions('PATCH', input, idempotencyKey),
    ),
  simulate: (input: RewardSimulateInput) =>
    api<RewardSimulation>('/superadmin/rewards/simulate', { method: 'POST', body: input }),
  getBudgetOverview: (monthKey?: string) =>
    api<SuperadminRewardBudgetOverview>(`/superadmin/rewards/budget${queryString({ monthKey })}`),
};
