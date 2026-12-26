import {
  MILESTONE_OUTBOX_TYPES,
  computeAcceptanceRateBps,
  computeActiveDayCounts,
  computeCaptainCancelRateBps,
  computeRatingMetrics,
  deterministicGrantId,
  deterministicOutboxEventId,
  deterministicProgressId,
  evaluateCaptainRule,
  formatGrantRewardLabel,
  incentiveTypeForRule,
  milestoneIstDayKey,
  outboxBackoffMs,
  periodCountdown,
  ruleEffectiveAt,
  tripTimestampWithinBounds,
} from './milestone-engine.rules';
import type { RewardRuleDefinition } from './reward-eligibility.rules';

const NOW = new Date('2026-12-22T06:00:00.000Z'); // Tue 11:30 IST

function rule(overrides: Partial<RewardRuleDefinition> = {}): RewardRuleDefinition {
  return {
    ruleId: 'rule_1',
    code: 'WEEKLY_100_TRIPS',
    title: '100 trips in a week',
    audience: 'captain',
    metric: 'completed_trips',
    serviceScope: 'all',
    periodType: 'week',
    threshold: 100,
    rewardType: 'bonus_paise',
    rewardValuePaise: 20_000,
    active: true,
    ...overrides,
  };
}

describe('milestone-engine.rules (Phase 3 pure helpers)', () => {
  it('computes IST day keys and active/streak day counts', () => {
    // 2026-12-21T18:29Z is 23:59 IST on 21st; 18:30Z is 00:00 IST on 22nd.
    expect(milestoneIstDayKey(new Date('2026-12-21T18:29:00.000Z'))).toBe('2026-12-21');
    expect(milestoneIstDayKey(new Date('2026-12-21T18:30:00.000Z'))).toBe('2026-12-22');

    const timestamps: Date[] = [];
    for (let i = 0; i < 12; i += 1) {
      timestamps.push(new Date(`2026-12-21T${String(i).padStart(2, '0')}:00:00.000Z`)); // 12 trips on 21st IST
    }
    for (let i = 0; i < 4; i += 1) {
      timestamps.push(new Date(`2026-12-22T0${i}:00:00.000Z`)); // 4 trips on 22nd IST
    }
    expect(computeActiveDayCounts(timestamps)).toEqual({ activeDays: 2, streakDays: 1 });
    expect(computeActiveDayCounts(timestamps, 4)).toEqual({ activeDays: 2, streakDays: 2 });
  });

  it('computes acceptance and captain cancel rates with zero-offer pass and zero-denominator guards', () => {
    expect(computeAcceptanceRateBps({ acceptedOffers: 0, declinedOffers: 0 })).toEqual({
      acceptanceRateBps: 10_000,
      resolvedOffers: 0,
      acceptedOffers: 0,
    });
    expect(
      computeAcceptanceRateBps({ acceptedOffers: 7, declinedOffers: 2, expiredOffers: 1, cancelledOffers: 0 }),
    ).toEqual({ acceptanceRateBps: 7_000, resolvedOffers: 10, acceptedOffers: 7 });
    expect(
      computeAcceptanceRateBps({ acceptedOffers: 6, declinedOffers: 3, expiredOffers: 1, cancelledOffers: 0 })
        .acceptanceRateBps,
    ).toBe(6_000);
    expect(computeCaptainCancelRateBps({ completedRides: 0, captainCancelledRides: 0 })).toEqual({
      cancelRateBps: 0,
      captainCancelledRides: 0,
    });
    expect(computeCaptainCancelRateBps({ completedRides: 9, captainCancelledRides: 1 })).toEqual({
      cancelRateBps: 1_000,
      captainCancelledRides: 1,
    });
    expect(computeCaptainCancelRateBps({ completedRides: 8, captainCancelledRides: 2 }).cancelRateBps).toBe(2_000);
  });

  it('computes rating average with sample count and ignores invalid values', () => {
    expect(computeRatingMetrics([5, 4, 5, 0, 6, null, undefined])).toEqual({
      ratedTrips: 3,
      ratingSum: 14,
      ratingAvg: 4.67,
    });
    expect(computeRatingMetrics([])).toEqual({ ratedTrips: 0, ratingSum: 0, ratingAvg: 0 });
  });

  it('maps rules to rider ledger incentive types', () => {
    expect(incentiveTypeForRule(rule({ metric: 'completed_trips', periodType: 'week' }))).toBe(
      'milestone_weekly',
    );
    expect(incentiveTypeForRule(rule({ metric: 'rating_avg', periodType: 'week' }))).toBe(
      'milestone_rating',
    );
    expect(incentiveTypeForRule(rule({ metric: 'active_days', periodType: 'month' }))).toBe(
      'milestone_monthly',
    );
    expect(incentiveTypeForRule(rule({ metric: 'streak_days', periodType: 'week' }))).toBe(
      'milestone_streak',
    );
    expect(incentiveTypeForRule(rule({ metric: 'completed_trips', periodType: 'quarter' }))).toBe(
      'milestone_other',
    );
  });

  it('produces deterministic grant/progress/outbox ids and backoff caps', () => {
    const grantA = deterministicGrantId({
      companyId: 'comp_a',
      audience: 'captain',
      subjectId: 'rider_1',
      ruleId: 'rule_1',
      periodKey: '2026-W52',
    });
    const grantB = deterministicGrantId({
      companyId: 'comp_a',
      audience: 'captain',
      subjectId: 'rider_1',
      ruleId: 'rule_1',
      periodKey: '2026-W52',
    });
    expect(grantA).toBe(grantB);
    expect(grantA).toMatch(/^rg_[a-f0-9]{24}$/);
    expect(
      deterministicGrantId({
        companyId: 'comp_a',
        audience: 'captain',
        subjectId: 'rider_1',
        ruleId: 'rule_1',
        periodKey: '2026-W53',
      }),
    ).not.toBe(grantA);

    expect(
      deterministicProgressId({
        companyId: 'comp_a',
        audience: 'captain',
        subjectId: 'rider_1',
        periodType: 'week',
        periodKey: '2026-W52',
        ruleId: 'rule_1',
      }),
    ).toMatch(/^mp_[a-f0-9]{24}$/);

    expect(
      deterministicOutboxEventId({
        type: MILESTONE_OUTBOX_TYPES.tripCompleted,
        companyId: 'comp_a',
        subjectKey: 'ride_1',
      }),
    ).toMatch(/^mev_[a-f0-9]{24}$/);

    expect(outboxBackoffMs(1)).toBe(5_000);
    expect(outboxBackoffMs(2)).toBe(10_000);
    expect(outboxBackoffMs(3)).toBe(20_000);
    expect(outboxBackoffMs(50)).toBe(10 * 60_000);
  });

  it('evaluates rating rules with minimum sample gating and period countdown', () => {
    const ratingRule = rule({
      metric: 'rating_avg',
      threshold: 4.8,
      minSample: 30,
      periodType: 'week',
    });
    const insufficient = evaluateCaptainRule(
      ratingRule,
      {
        completedRides: 29,
        qualifyingDeliveryJobs: 0,
        completedTrips: 29,
        ratedTrips: 29,
        ratingSum: 145,
        ratingAvg: 5,
        activeDays: 1,
        streakDays: 0,
        valueRides: 0,
        acceptanceRateBps: 10_000,
        cancelRateBps: 0,
        resolvedOffers: 0,
        acceptedOffers: 0,
        captainCancelledRides: 0,
      },
      NOW,
    );
    expect(insufficient).toMatchObject({
      achieved: false,
      sampleMet: false,
      current: 5,
      target: 4.8,
      periodKey: '2026-W52',
      countdownSeconds: expect.any(Number),
    });
    expect(insufficient.countdownSeconds).toBeGreaterThan(0);

    const achieved = evaluateCaptainRule(
      ratingRule,
      {
        completedRides: 30,
        qualifyingDeliveryJobs: 0,
        completedTrips: 30,
        ratedTrips: 30,
        ratingSum: 144,
        ratingAvg: 4.8,
        activeDays: 1,
        streakDays: 0,
        valueRides: 0,
        acceptanceRateBps: 10_000,
        cancelRateBps: 0,
        resolvedOffers: 0,
        acceptedOffers: 0,
        captainCancelledRides: 0,
      },
      NOW,
    );
    expect(achieved).toMatchObject({
      achieved: true,
      sampleMet: true,
      estimatedPayoutPaise: 20_000,
      progressPct: 100,
    });
  });

  it('checks period membership, effectiveness windows and labels', () => {
    const bounds = periodCountdown('week', NOW).bounds;
    expect(bounds.periodKey).toBe('2026-W52');
    expect(tripTimestampWithinBounds(new Date('2026-12-21T00:00:00.000Z'), bounds)).toBe(true);
    expect(tripTimestampWithinBounds(new Date('2026-12-20T00:00:00.000Z'), bounds)).toBe(false);
    expect(ruleEffectiveAt({ effectiveFrom: new Date('2026-12-01T00:00:00Z') }, NOW)).toBe(true);
    expect(ruleEffectiveAt({ effectiveTo: new Date('2026-12-01T00:00:00Z') }, NOW)).toBe(false);
    expect(
      formatGrantRewardLabel({ rewardType: 'commission_free_day', rewardDays: 2 }),
    ).toBe('2 commission-free days');
    expect(formatGrantRewardLabel({ rewardType: 'commission_free_day', rewardDays: 1 })).toBe(
      '1 commission-free day',
    );
    expect(formatGrantRewardLabel({ rewardType: 'bonus_paise', rewardValuePaise: 20_000 })).toBe(
      'Rs 200',
    );
  });
});
