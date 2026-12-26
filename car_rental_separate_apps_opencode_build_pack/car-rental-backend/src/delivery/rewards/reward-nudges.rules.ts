import type { RewardRuleDefinition } from './reward-eligibility.rules';
import { formatGrantRewardLabel } from './milestone-engine.rules';

export interface CaptainProgressNudgeInput {
  rule: Pick<
    RewardRuleDefinition,
    'code' | 'title' | 'metric' | 'rewardType' | 'rewardValuePaise' | 'rewardDays'
  >;
  evaluation: {
    current: number;
    target: number;
    progressPct: number;
    achieved: boolean;
    periodKey: string;
  };
}

export interface CaptainProgressNudge {
  thresholdKey: '80' | 'last';
  dedupeKey: string;
  title: string;
  body: string;
  deepLink: string;
}

const INTEGER_UNIT: Record<string, { singular: string; plural: string }> = {
  completed_trips: { singular: 'trip', plural: 'trips' },
  completed_rides: { singular: 'ride', plural: 'rides' },
  active_days: { singular: 'active day', plural: 'active days' },
  streak_days: { singular: 'streak day', plural: 'streak days' },
  value_rides: { singular: 'value ride', plural: 'value rides' },
};

/**
 * Pure progress-nudge resolver: fires once at 80% and once at 1 remaining
 * (count-based metrics only). Achieved/gate-failed/already-past-target rules
 * never nudge.
 */
export function resolveCaptainProgressNudge(
  input: CaptainProgressNudgeInput,
): CaptainProgressNudge | null {
  const rule = input?.rule;
  const evaluation = input?.evaluation;
  if (!rule || !evaluation) return null;
  if (evaluation.achieved === true) return null;
  const target = Number(evaluation.target);
  const current = Number(evaluation.current);
  if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(current)) return null;
  const remaining = Math.max(0, Math.ceil(target - current));
  if (remaining <= 0) return null;
  const progressPct = Number(evaluation.progressPct);
  if (!Number.isFinite(progressPct) || progressPct < 80) return null;
  const unit = INTEGER_UNIT[String(rule.metric ?? '')];
  const rewardLabel = formatGrantRewardLabel({
    rewardType: String(rule.rewardType ?? 'bonus_paise'),
    rewardValuePaise: rule.rewardValuePaise,
    rewardDays: rule.rewardDays,
  });
  const periodKey = String(evaluation.periodKey ?? '').trim();
  const thresholdKey: '80' | 'last' = unit && remaining === 1 ? 'last' : '80';
  const dedupeKey = `${rule.code}:${periodKey}:${thresholdKey}`;
  if (unit) {
    const unitLabel = remaining === 1 ? unit.singular : unit.plural;
    const body = `${remaining} more ${unitLabel} to unlock ${rewardLabel}!${periodKey ? ` (${periodKey})` : ''}`;
    const title =
      thresholdKey === 'last'
        ? `Almost there: ${rule.title}`
        : `${Math.round(progressPct)}% complete: ${rule.title}`;
    return {
      thresholdKey,
      dedupeKey,
      title,
      body,
      deepLink: 'wheelhouse-captain://rewards',
    };
  }
  return {
    thresholdKey: '80',
    dedupeKey,
    title: `${Math.round(progressPct)}% complete: ${rule.title}`,
    body: `Keep going — ${Math.round(progressPct)}% toward ${rewardLabel}!${periodKey ? ` (${periodKey})` : ''}`,
    deepLink: 'wheelhouse-captain://rewards',
  };
}
