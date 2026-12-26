export type LifecycleSegment =
  | 'new'
  | 'vip'
  | 'habitual'
  | 'cooling'
  | 'at_risk'
  | 'dormant';

export type LifecycleAudience = 'customer' | 'captain';

export interface RfmInput {
  audience: LifecycleAudience;
  accountAgeDays: number;
  daysSinceLastActivity: number;
  tripsLast30Days: number;
  /** Spend (customer) or earnings (captain) over last 30 days in INR. */
  valueLast30Days: number;
  /** User's average gap between rides in days (defaults to 4). */
  avgGapDays?: number;
}

export interface SegmentPolicy {
  maxPromoPushesPerWeek: number;
  maxWeeklyIncentiveRs: number;
  stopAfterConsecutiveIgnores: number;
  allowPromoSpam: boolean;
}

export interface LifecycleClassification {
  segment: LifecycleSegment;
  rfmScore: number;
  churnRisk: 'low' | 'medium' | 'high';
  policy: SegmentPolicy;
}

const SEGMENT_POLICIES: Record<LifecycleSegment, SegmentPolicy> = {
  new: {
    maxPromoPushesPerWeek: 3,
    maxWeeklyIncentiveRs: 120,
    stopAfterConsecutiveIgnores: 3,
    allowPromoSpam: false,
  },
  vip: {
    maxPromoPushesPerWeek: 1,
    maxWeeklyIncentiveRs: 250,
    stopAfterConsecutiveIgnores: 2,
    allowPromoSpam: false,
  },
  habitual: {
    maxPromoPushesPerWeek: 3,
    maxWeeklyIncentiveRs: 100,
    stopAfterConsecutiveIgnores: 3,
    allowPromoSpam: false,
  },
  cooling: {
    maxPromoPushesPerWeek: 2,
    maxWeeklyIncentiveRs: 150,
    stopAfterConsecutiveIgnores: 3,
    allowPromoSpam: false,
  },
  at_risk: {
    maxPromoPushesPerWeek: 2,
    maxWeeklyIncentiveRs: 200,
    stopAfterConsecutiveIgnores: 2,
    allowPromoSpam: false,
  },
  dormant: {
    maxPromoPushesPerWeek: 1,
    maxWeeklyIncentiveRs: 150,
    stopAfterConsecutiveIgnores: 2,
    allowPromoSpam: false,
  },
};

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export function classifyLifecycleSegment(input: RfmInput): LifecycleClassification {
  const days = Math.max(0, input.daysSinceLastActivity);
  const trips = Math.max(0, input.tripsLast30Days);
  const value = Math.max(0, input.valueLast30Days);
  const avgGap = Math.max(1, input.avgGapDays ?? 4);
  const isCaptain = input.audience === 'captain';

  const recencyScore = Math.round(clamp01(1 - days / 30) * 40);
  const freqScore = Math.round(clamp01(trips / (isCaptain ? 60 : 12)) * 35);
  const moneyScore = Math.round(clamp01(value / (isCaptain ? 25000 : 4000)) * 25);
  const rfmScore = recencyScore + freqScore + moneyScore;

  let segment: LifecycleSegment;
  let churnRisk: 'low' | 'medium' | 'high';

  if (input.accountAgeDays <= 7 && trips <= 1) {
    segment = 'new';
    churnRisk = days >= 4 ? 'medium' : 'low';
  } else if (days >= 30) {
    segment = 'dormant';
    churnRisk = 'high';
  } else if (days >= 14) {
    segment = 'at_risk';
    churnRisk = 'high';
  } else if (trips >= (isCaptain ? 40 : 8) && days <= 7) {
    segment = 'vip';
    churnRisk = 'low';
  } else if (days >= Math.max(6, avgGap * 2)) {
    segment = 'cooling';
    churnRisk = 'medium';
  } else {
    segment = 'habitual';
    churnRisk = 'low';
  }

  return {
    segment,
    rfmScore,
    churnRisk,
    policy: SEGMENT_POLICIES[segment],
  };
}
