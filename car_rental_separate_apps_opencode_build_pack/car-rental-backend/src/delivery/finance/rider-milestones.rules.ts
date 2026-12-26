import type { RiderMilestoneDto, RiderMilestonesDto } from '../contracts/response.dto';

/**
 * Rider milestones (Four-gaps Phase 3, v1): pure deterministic catalog and
 * progress computation from real rider counters + weekly ledger job counts.
 * No monetary rewards are granted by this module; rewards remain explicit
 * admin-credited incentive ledger entries shown separately.
 */
export type RiderMilestoneCategory = 'lifetime' | 'weekly' | 'quality';
export type RiderMilestoneMetric = 'completed_jobs' | 'weekly_jobs' | 'rating';

export interface RiderMilestoneDefinition {
  id: string;
  category: RiderMilestoneCategory;
  title: string;
  description: string;
  metric: RiderMilestoneMetric;
  unit: string;
  target: number;
  badge: string;
  /** Quality milestone requires at least this many rated deliveries. */
  minRatings?: number;
}

export const RIDER_MILESTONE_MIN_RATINGS = 10;
export const RIDER_MILESTONE_QUALITY_TARGET = 4.8;

export const RIDER_MILESTONES: readonly RiderMilestoneDefinition[] = [
  {
    id: 'lifetime_1',
    category: 'lifetime',
    title: 'First delivery',
    description: 'Complete your first delivery.',
    metric: 'completed_jobs',
    unit: 'deliveries',
    target: 1,
    badge: 'Rookie',
  },
  {
    id: 'lifetime_10',
    category: 'lifetime',
    title: '10 deliveries',
    description: 'Complete 10 deliveries.',
    metric: 'completed_jobs',
    unit: 'deliveries',
    target: 10,
    badge: 'Rising rider',
  },
  {
    id: 'lifetime_25',
    category: 'lifetime',
    title: '25 deliveries',
    description: 'Complete 25 deliveries.',
    metric: 'completed_jobs',
    unit: 'deliveries',
    target: 25,
    badge: 'Steady pro',
  },
  {
    id: 'lifetime_50',
    category: 'lifetime',
    title: '50 deliveries',
    description: 'Complete 50 deliveries.',
    metric: 'completed_jobs',
    unit: 'deliveries',
    target: 50,
    badge: 'Road regular',
  },
  {
    id: 'lifetime_100',
    category: 'lifetime',
    title: '100 deliveries',
    description: 'Complete 100 deliveries.',
    metric: 'completed_jobs',
    unit: 'deliveries',
    target: 100,
    badge: 'Century club',
  },
  {
    id: 'lifetime_250',
    category: 'lifetime',
    title: '250 deliveries',
    description: 'Complete 250 deliveries.',
    metric: 'completed_jobs',
    unit: 'deliveries',
    target: 250,
    badge: 'City veteran',
  },
  {
    id: 'lifetime_500',
    category: 'lifetime',
    title: '500 deliveries',
    description: 'Complete 500 deliveries.',
    metric: 'completed_jobs',
    unit: 'deliveries',
    target: 500,
    badge: 'Delivery legend',
  },
  {
    id: 'lifetime_1000',
    category: 'lifetime',
    title: '1,000 deliveries',
    description: 'Complete 1,000 deliveries.',
    metric: 'completed_jobs',
    unit: 'deliveries',
    target: 1000,
    badge: 'Thousand club',
  },
  {
    id: 'weekly_5',
    category: 'weekly',
    title: '5 deliveries this week',
    description: 'Complete 5 deliveries in the current week (IST).',
    metric: 'weekly_jobs',
    unit: 'deliveries',
    target: 5,
    badge: 'Weekly starter',
  },
  {
    id: 'weekly_15',
    category: 'weekly',
    title: '15 deliveries this week',
    description: 'Complete 15 deliveries in the current week (IST).',
    metric: 'weekly_jobs',
    unit: 'deliveries',
    target: 15,
    badge: 'Weekly streak',
  },
  {
    id: 'quality_4_8',
    category: 'quality',
    title: '4.8+ customer rating',
    description: 'Maintain a 4.8+ average rating with at least 10 rated deliveries.',
    metric: 'rating',
    unit: 'stars',
    target: RIDER_MILESTONE_QUALITY_TARGET,
    badge: 'Top rated',
    minRatings: RIDER_MILESTONE_MIN_RATINGS,
  },
] as const;

export interface BuildRiderMilestonesInput {
  completedJobs?: number;
  weeklyJobs?: number;
  rating?: number;
  ratingCount?: number;
  now?: Date;
}

function nonNegativeInt(value: unknown): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.floor(numeric);
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

export function buildRiderMilestones(input: BuildRiderMilestonesInput = {}): RiderMilestonesDto {
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const completedJobs = nonNegativeInt(input.completedJobs);
  const weeklyJobs = nonNegativeInt(input.weeklyJobs);
  const ratingRaw = Number(input.rating);
  const rating = Number.isFinite(ratingRaw) && ratingRaw > 0 ? Math.round(Math.min(5, ratingRaw) * 100) / 100 : 0;
  const ratingCount = nonNegativeInt(input.ratingCount);

  const milestones: RiderMilestoneDto[] = RIDER_MILESTONES.map((definition) => {
    let rawCurrent = 0;
    let achieved = false;
    let progressPct = 0;
    if (definition.metric === 'completed_jobs') {
      rawCurrent = completedJobs;
      achieved = completedJobs >= definition.target;
      progressPct = achieved ? 100 : clampPct((completedJobs / definition.target) * 100);
    } else if (definition.metric === 'weekly_jobs') {
      rawCurrent = weeklyJobs;
      achieved = weeklyJobs >= definition.target;
      progressPct = achieved ? 100 : clampPct((weeklyJobs / definition.target) * 100);
    } else {
      rawCurrent = rating;
      const minRatings = definition.minRatings ?? RIDER_MILESTONE_MIN_RATINGS;
      achieved = rating >= definition.target && ratingCount >= minRatings;
      progressPct = achieved
        ? 100
        : clampPct((Math.min(ratingCount, minRatings) / minRatings) * 100);
    }
    const current =
      definition.metric === 'rating'
        ? rawCurrent
        : Math.min(rawCurrent, definition.target);
    return {
      id: definition.id,
      category: definition.category,
      title: definition.title,
      description: definition.description,
      metric: definition.metric,
      unit: definition.unit,
      current,
      target: definition.target,
      progressPct,
      achieved,
      badge: definition.badge,
      ...(definition.metric === 'rating'
        ? {
            ...(ratingCount > 0 ? { currentRating: rating } : {}),
            ratingCount,
            ratingsRequired: definition.minRatings ?? RIDER_MILESTONE_MIN_RATINGS,
          }
        : {}),
    };
  });

  const achievedCount = milestones.filter((item) => item.achieved).length;
  const next = milestones
    .filter((item) => !item.achieved)
    .reduce<RiderMilestoneDto | null>((best, item) => {
      if (!best) return item;
      if (item.progressPct > best.progressPct) return item;
      return best;
    }, null);

  return {
    generatedAt: now.toISOString(),
    timezone: 'Asia/Kolkata',
    summary: {
      total: milestones.length,
      achieved: achievedCount,
      completedJobs,
      weeklyJobs,
      ...(rating > 0 ? { rating } : {}),
      ratingCount,
      ...(next ? { nextMilestoneId: next.id, nextMilestoneTitle: next.title } : {}),
    },
    milestones,
  };
}
