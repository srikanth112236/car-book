import {
  RIDER_MILESTONES,
  RIDER_MILESTONE_MIN_RATINGS,
  buildRiderMilestones,
} from './rider-milestones.rules';

describe('rider milestones pure rules (Phase 3)', () => {
  const NOW = new Date('2026-12-21T10:00:00.000Z');

  it('reports deterministic zero-state progress without fabricating achievements', () => {
    const result = buildRiderMilestones({ now: NOW });
    expect(result.generatedAt).toBe(NOW.toISOString());
    expect(result.timezone).toBe('Asia/Kolkata');
    expect(result.milestones).toHaveLength(RIDER_MILESTONES.length);
    expect(result.summary).toMatchObject({
      total: RIDER_MILESTONES.length,
      achieved: 0,
      completedJobs: 0,
      weeklyJobs: 0,
      ratingCount: 0,
    });
    expect(result.summary.rating).toBeUndefined();
    expect(result.summary.nextMilestoneId).toBe('lifetime_1');
    expect(result.milestones.every((item) => item.achieved === false && item.progressPct === 0)).toBe(true);
    expect(result.milestones.every((item) => item.current === 0)).toBe(true);
  });

  it('computes real lifetime/weekly/rating progress and picks the nearest achievable next milestone', () => {
    const result = buildRiderMilestones({
      completedJobs: 21,
      weeklyJobs: 2,
      rating: 4.92,
      ratingCount: 12,
      now: NOW,
    });
    expect(result.summary).toMatchObject({
      total: RIDER_MILESTONES.length,
      achieved: 3,
      completedJobs: 21,
      weeklyJobs: 2,
      rating: 4.92,
      ratingCount: 12,
      nextMilestoneId: 'lifetime_25',
      nextMilestoneTitle: '25 deliveries',
    });
    const byId = Object.fromEntries(result.milestones.map((item) => [item.id, item]));
    expect(byId.lifetime_1).toMatchObject({ achieved: true, current: 1, target: 1, progressPct: 100 });
    expect(byId.lifetime_10).toMatchObject({ achieved: true, current: 10, target: 10, progressPct: 100 });
    expect(byId.lifetime_25).toMatchObject({
      achieved: false,
      current: 21,
      target: 25,
      progressPct: 84,
      category: 'lifetime',
    });
    expect(byId.lifetime_1000).toMatchObject({ achieved: false, current: 21, target: 1000, progressPct: 2.1 });
    expect(byId.weekly_5).toMatchObject({
      achieved: false,
      current: 2,
      target: 5,
      progressPct: 40,
      category: 'weekly',
      unit: 'deliveries',
    });
    expect(byId.weekly_15).toMatchObject({ achieved: false, current: 2, target: 15, progressPct: 13.3 });
    expect(byId.quality_4_8).toMatchObject({
      achieved: true,
      current: 4.92,
      target: 4.8,
      progressPct: 100,
      currentRating: 4.92,
      ratingCount: 12,
      ratingsRequired: RIDER_MILESTONE_MIN_RATINGS,
    });
  });

  it('requires enough ratings before the quality milestone is achieved and clamps out-of-range inputs', () => {
    const lowCount = buildRiderMilestones({ rating: 5, ratingCount: 3, now: NOW });
    const quality = lowCount.milestones.find((item) => item.id === 'quality_4_8')!;
    expect(quality).toMatchObject({ achieved: false, current: 5, progressPct: 30, ratingCount: 3 });
    expect(lowCount.summary.achieved).toBe(0);

    const lowRating = buildRiderMilestones({ rating: 4.5, ratingCount: 20, now: NOW });
    expect(lowRating.milestones.find((item) => item.id === 'quality_4_8')).toMatchObject({
      achieved: false,
      current: 4.5,
      progressPct: 100,
      ratingCount: 20,
    });

    const clamped = buildRiderMilestones({
      completedJobs: 5000,
      weeklyJobs: 20,
      rating: 7,
      ratingCount: 100,
      now: NOW,
    });
    const byId = Object.fromEntries(clamped.milestones.map((item) => [item.id, item]));
    expect(byId.lifetime_1000).toMatchObject({ achieved: true, current: 1000, progressPct: 100 });
    expect(byId.weekly_15).toMatchObject({ achieved: true, current: 15, progressPct: 100 });
    expect(byId.quality_4_8).toMatchObject({ achieved: true, current: 5, progressPct: 100 });
    expect(clamped.summary.achieved).toBe(RIDER_MILESTONES.length);
    expect(clamped.summary.nextMilestoneId).toBeUndefined();

    const junk = buildRiderMilestones({
      completedJobs: Number.NaN,
      weeklyJobs: -5,
      rating: 'nope' as any,
      ratingCount: 0,
      now: NOW,
    });
    expect(junk.summary.completedJobs).toBe(0);
    expect(junk.summary.achieved).toBe(0);
  });
});
