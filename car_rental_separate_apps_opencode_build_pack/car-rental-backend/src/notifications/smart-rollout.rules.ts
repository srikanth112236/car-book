export type SmartRolloutVariant = 'control' | 'treatment';

export interface SmartTriggerMetrics {
  delivered: number;
  opened: number;
  actionTapped: number;
  dismissed: number;
  converted: number;
  optedOut: number;
}

export interface SmartRolloutDecision {
  eligible: boolean;
  variant: SmartRolloutVariant;
  bucket: number;
}

export interface SmartHealthReport {
  openRate: number;
  actionRate: number;
  conversionRate: number;
  optOutRate: number;
  status: 'healthy' | 'warning' | 'pause_recommended';
}

function stableHashBucket(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 100;
}

/**
 * Deterministic 0..99 rollout bucketing for progressive launch
 * (e.g. 0% -> 10% pilot -> 50% -> 100%).
 */
export function evaluateSmartRollout(input: {
  userId: string;
  topic: string;
  rolloutPct: number;
  enabled: boolean;
  isInternalTester?: boolean;
}): SmartRolloutDecision {
  if (!input.enabled) {
    return { eligible: false, variant: 'control', bucket: -1 };
  }
  const bucket = stableHashBucket(`${input.topic}:${input.userId}`);
  const variant: SmartRolloutVariant = bucket % 2 === 0 ? 'treatment' : 'control';
  if (input.isInternalTester) {
    return { eligible: true, variant: 'treatment', bucket };
  }
  const pct = Math.max(0, Math.min(100, Math.round(input.rolloutPct)));
  return {
    eligible: bucket < pct,
    variant,
    bucket,
  };
}

function safeRate(num: number, den: number): number {
  if (!den || den <= 0) return 0;
  return Number(((num / den) * 100).toFixed(2));
}

export function evaluateSmartTriggerHealth(
  metrics: SmartTriggerMetrics,
): SmartHealthReport {
  const openRate = safeRate(metrics.opened, metrics.delivered);
  const actionRate = safeRate(metrics.actionTapped, metrics.delivered);
  const conversionRate = safeRate(metrics.converted, metrics.delivered);
  const optOutRate = safeRate(metrics.optedOut, metrics.delivered);

  let status: SmartHealthReport['status'] = 'healthy';
  if (metrics.delivered >= 20 && optOutRate >= 2) {
    status = 'pause_recommended';
  } else if (metrics.delivered >= 20 && optOutRate >= 1) {
    status = 'warning';
  }

  return { openRate, actionRate, conversionRate, optOutRate, status };
}
