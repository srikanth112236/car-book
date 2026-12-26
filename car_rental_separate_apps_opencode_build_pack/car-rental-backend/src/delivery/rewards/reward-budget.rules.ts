/**
 * Pure monthly reward budget rules. Budget caps are company-wide per IST
 * calendar month; revoked/expired/capped grants do not consume the budget.
 */

export interface RewardBudgetGrantLike {
  status?: string;
  rewardType?: string;
  rewardValuePaise?: number;
  periodKey?: string;
  monthKey?: string;
}

export const DEFAULT_MONTHLY_CASHBACK_BUDGET_RATE_BPS = 3500; // 35% of gross monthly commission

/**
 * Resolve the monthly customer-cashback budget cap. An explicit override
 * (> 0 paise) wins; otherwise 35% of the month's gross commission.
 */
export function resolveMonthlyCashbackBudgetCap(input: {
  overrideCapPaise?: number | null;
  grossCommissionPaise?: number | null;
  rateBps?: number | null;
}): { capPaise: number; mode: 'override' | 'auto_commission_pct'; rateBps?: number } {
  const override = nonNegInt(input?.overrideCapPaise);
  if (override > 0) return { capPaise: override, mode: 'override' };
  const rateRaw = Number(input?.rateBps);
  const rateBps =
    Number.isFinite(rateRaw) && rateRaw > 0
      ? Math.min(10_000, Math.round(rateRaw))
      : DEFAULT_MONTHLY_CASHBACK_BUDGET_RATE_BPS;
  const gross = nonNegInt(input?.grossCommissionPaise);
  return {
    capPaise: Math.floor((gross * rateBps) / 10_000),
    mode: 'auto_commission_pct',
    rateBps,
  };
}

export interface RewardBudgetSummary {
  monthKey: string;
  capPaise: number;
  grantedPaise: number;
  pendingPaise: number;
  remainingPaise: number;
  usedPct: number;
  withinCap: boolean;
  grantsCount: number;
}

export interface RewardBudgetGrantCheck {
  allowed: boolean;
  capPaise: number;
  grantedPaise: number;
  requestedPaise: number;
  projectedPaise: number;
  remainingPaise: number;
  shortfallPaise: number;
}

const CONSUMING_STATUSES = new Set(['pending', 'pending_review', 'credited', 'issued', 'used']);

function nonNegInt(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

export function summarizeRewardBudget(input: {
  monthKey: string;
  capPaise: number;
  grants?: readonly RewardBudgetGrantLike[];
  rewardType?: string;
}): RewardBudgetSummary {
  const monthKey = String(input?.monthKey ?? '').trim();
  const capPaise = nonNegInt(input?.capPaise);
  const rewardTypeFilter = String(input?.rewardType ?? '').trim().toLowerCase();
  const grants = (Array.isArray(input?.grants) ? input.grants : []).filter((grant) => {
    if (rewardTypeFilter && String(grant?.rewardType ?? '').trim().toLowerCase() !== rewardTypeFilter) {
      return false;
    }
    if (grant?.monthKey) return !monthKey || grant.monthKey === monthKey;
    if (grant?.periodKey && /^\d{4}-\d{2}$/.test(grant.periodKey)) {
      return !monthKey || grant.periodKey === monthKey;
    }
    return true;
  });
  let grantedPaise = 0;
  let pendingPaise = 0;
  let consumingCount = 0;
  for (const grant of grants) {
    const status = String(grant?.status ?? '').trim().toLowerCase();
    if (!CONSUMING_STATUSES.has(status)) continue;
    consumingCount += 1;
    const value = nonNegInt(grant?.rewardValuePaise);
    grantedPaise += value;
    if (status === 'pending' || status === 'pending_review') pendingPaise += value;
  }
  const remainingPaise = Math.max(0, capPaise - grantedPaise);
  const usedPct = capPaise > 0 ? Math.round((grantedPaise / capPaise) * 1000) / 10 : 0;
  return {
    monthKey,
    capPaise,
    grantedPaise,
    pendingPaise,
    remainingPaise,
    usedPct: Math.min(100, Math.max(0, usedPct)),
    withinCap: grantedPaise <= capPaise,
    grantsCount: consumingCount,
  };
}

export const CAPTAIN_REWARDS_ALERT_YELLOW_PCT = 18;
export const CAPTAIN_REWARDS_ALERT_RED_PCT = 22;

export type CaptainRewardsAlertLevel = 'ok' | 'yellow' | 'red';

export interface CaptainRewardsAlertSummary {
  grossCommissionPaise: number;
  captainRewardsPaise: number;
  captainRewardsPct: number;
  captainRewardsAlert: CaptainRewardsAlertLevel;
}

/**
 * Captain rewards cost as % of gross commission for the IST month.
 * Yellow at >= 18%, red at >= 22% (locked alert thresholds).
 */
export function resolveCaptainRewardsAlert(input: {
  grossCommissionPaise?: number | null;
  captainRewardsPaise?: number | null;
}): CaptainRewardsAlertSummary {
  const grossCommissionPaise = nonNegInt(input?.grossCommissionPaise);
  const captainRewardsPaise = nonNegInt(input?.captainRewardsPaise);
  const pct =
    grossCommissionPaise > 0
      ? Math.round((captainRewardsPaise / grossCommissionPaise) * 1000) / 10
      : captainRewardsPaise > 0
        ? 100
        : 0;
  const captainRewardsAlert: CaptainRewardsAlertLevel =
    pct >= CAPTAIN_REWARDS_ALERT_RED_PCT
      ? 'red'
      : pct >= CAPTAIN_REWARDS_ALERT_YELLOW_PCT
        ? 'yellow'
        : 'ok';
  return {
    grossCommissionPaise,
    captainRewardsPaise,
    captainRewardsPct: pct,
    captainRewardsAlert,
  };
}

export function canGrantWithinBudget(input: {
  capPaise: number;
  grantedPaise: number;
  amountPaise: number;
}): RewardBudgetGrantCheck {
  const capPaise = nonNegInt(input?.capPaise);
  const grantedPaise = nonNegInt(input?.grantedPaise);
  const requestedPaise = nonNegInt(input?.amountPaise);
  const projectedPaise = grantedPaise + requestedPaise;
  const remainingPaise = Math.max(0, capPaise - grantedPaise);
  const shortfallPaise = Math.max(0, projectedPaise - capPaise);
  return {
    allowed: shortfallPaise === 0,
    capPaise,
    grantedPaise,
    requestedPaise,
    projectedPaise,
    remainingPaise,
    shortfallPaise,
  };
}
