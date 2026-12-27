export interface FatigueInput {
  ignoredLast7Days: number;
  dismissedLast7Days: number;
  appNotificationsMuted: boolean;
  promoChannelMuted: boolean;
}

export interface BudgetGuardInput extends FatigueInput {
  requestedIncentiveRs: number;
  weeklyPromoSpentRs: number;
  weeklyBudgetCapRs: number;
  userLtvRs: number;
  highLtvBypassRs?: number;
}

export type BudgetGuardDecision =
  | {
      action: 'send_push';
      allowedIncentiveRs: number;
      fatigueScore: number;
      reason: 'ok' | 'incentive_capped' | 'high_ltv_budget_bypass';
    }
  | {
      action: 'route_in_app_inbox';
      allowedIncentiveRs: number;
      fatigueScore: number;
      reason: 'app_muted' | 'promo_channel_muted';
    }
  | {
      action: 'suppress';
      allowedIncentiveRs: 0;
      fatigueScore: number;
      reason: 'high_fatigue' | 'promo_kill_switch';
    };

/** Global kill switch for cold/retention promo pushes (`PROMO_PUSH_ENABLED=false`). */
export function isPromoPushKilled(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env?.PROMO_PUSH_ENABLED ?? 'true').trim().toLowerCase() === 'false';
}

/** Progressive backoff after consecutive ignored promo pushes: 4d -> 8d -> 14d. */
export function computeIgnoredBackoffDays(consecutiveIgnores: number): number {
  const count = Math.max(0, Math.trunc(Number(consecutiveIgnores) || 0));
  if (count >= 4) return 14;
  if (count === 3) return 8;
  if (count === 2) return 4;
  return 0;
}

/** Per-day dedupe key: `trigger:userId:YYYY-MM-DD`. */
export function buildPromoDedupeKey(
  trigger: string,
  userId: string,
  now: Date = new Date(),
): string {
  const day = now.toISOString().slice(0, 10);
  return `${String(trigger).trim()}:${String(userId).trim()}:${day}`;
}

export interface SuperadminFunnelInput {
  eligible: number;
  sent: number;
  delivered: number;
  opened: number;
  booked: number;
  revenueRs: number;
  promoCostRs: number;
}

export interface SuperadminFunnelReport extends SuperadminFunnelInput {
  deliveryRate: number;
  openRate: number;
  bookingRate: number;
  netRoiRs: number;
  roiPct: number;
}

export function computeFatigueScore(input: FatigueInput): number {
  let score = 0;
  score += Math.max(0, input.ignoredLast7Days) * 10;
  score += Math.max(0, input.dismissedLast7Days) * 15;
  if (input.promoChannelMuted) score += 25;
  if (input.appNotificationsMuted) score += 50;
  return Math.min(100, Math.round(score));
}

export function evaluateBudgetAndMuteGuard(
  input: BudgetGuardInput,
): BudgetGuardDecision {
  const fatigueScore = computeFatigueScore(input);
  const requested = Math.max(0, Math.round(input.requestedIncentiveRs));
  const spent = Math.max(0, input.weeklyPromoSpentRs);
  const cap = Math.max(0, input.weeklyBudgetCapRs);
  const highLtvThreshold = input.highLtvBypassRs ?? 5000;

  let allowedIncentiveRs = requested;
  let budgetReason: 'ok' | 'incentive_capped' | 'high_ltv_budget_bypass' = 'ok';

  if (requested > 0 && spent + requested > cap) {
    if (input.userLtvRs >= highLtvThreshold) {
      budgetReason = 'high_ltv_budget_bypass';
    } else {
      allowedIncentiveRs = Math.max(0, Math.round(cap - spent));
      budgetReason = 'incentive_capped';
    }
  }

  if (isPromoPushKilled()) {
    return {
      action: 'suppress',
      allowedIncentiveRs: 0,
      fatigueScore,
      reason: 'promo_kill_switch',
    };
  }
  if (input.appNotificationsMuted) {
    return {
      action: 'route_in_app_inbox',
      allowedIncentiveRs,
      fatigueScore,
      reason: 'app_muted',
    };
  }
  if (input.promoChannelMuted) {
    return {
      action: 'route_in_app_inbox',
      allowedIncentiveRs,
      fatigueScore,
      reason: 'promo_channel_muted',
    };
  }
  if (fatigueScore >= 70) {
    return {
      action: 'suppress',
      allowedIncentiveRs: 0,
      fatigueScore,
      reason: 'high_fatigue',
    };
  }

  return {
    action: 'send_push',
    allowedIncentiveRs,
    fatigueScore,
    reason: budgetReason,
  };
}

function pct(num: number, den: number): number {
  if (!den || den <= 0) return 0;
  return Number(((num / den) * 100).toFixed(2));
}

export function computeFunnelMetrics(
  funnel: SuperadminFunnelInput,
): SuperadminFunnelReport {
  const netRoiRs = Number((funnel.revenueRs - funnel.promoCostRs).toFixed(2));
  return {
    ...funnel,
    deliveryRate: pct(funnel.delivered, funnel.sent),
    openRate: pct(funnel.opened, funnel.delivered),
    bookingRate: pct(funnel.booked, funnel.delivered),
    netRoiRs,
    roiPct: funnel.promoCostRs > 0 ? pct(netRoiRs, funnel.promoCostRs) : 0,
  };
}
