import {
  DEFAULT_PARCEL_MIN_VALUE_PAISE,
  countQualifyingTrips,
  evaluateRewardRule,
  evaluateRewardRules,
  isQualifyingParcelTrip,
} from './reward-eligibility.rules';
import { buildDefaultCaptainRules, buildDefaultCustomerRules } from './reward-defaults';

const NOW = new Date('2026-12-21T20:00:00.000Z'); // 2026-12-22 01:30 IST

describe('reward-eligibility.rules (captain + customer progress)', () => {
  it('counts parcel jobs only when value >= Rs 100 and respects service scope', () => {
    expect(DEFAULT_PARCEL_MIN_VALUE_PAISE).toBe(10000);
    expect(isQualifyingParcelTrip(9999)).toBe(false);
    expect(isQualifyingParcelTrip(10000)).toBe(true);
    expect(isQualifyingParcelTrip(undefined)).toBe(false);
    expect(
      countQualifyingTrips({
        completedRides: 4,
        parcelValuesPaise: [12000, 9999, 15000, 500],
        serviceScope: 'all',
      }),
    ).toBe(6);
    expect(
      countQualifyingTrips({
        completedRides: 4,
        parcelValuesPaise: [12000, 9999, 15000, 500],
        serviceScope: 'rides',
      }),
    ).toBe(4);
    expect(
      countQualifyingTrips({
        completedRides: 4,
        parcelValuesPaise: [12000, 9999, 15000, 500],
        serviceScope: 'delivery',
      }),
    ).toBe(2);
  });

  it('evaluates weekly volume, rating sample and streak rules with IST period keys', () => {
    const rules = buildDefaultCaptainRules('prog_1');
    const progress = evaluateRewardRule(
      rules.find((rule) => rule.code === 'WEEKLY_100_TRIPS')!,
      { completedRides: 100, completedJobs: 0 },
      { now: NOW },
    );
    expect(progress).toMatchObject({
      periodKey: '2026-W52',
      current: 100,
      target: 100,
      progressPct: 100,
      achieved: true,
      estimatedPayoutPaise: 20000,
    });

    const ratingRule = rules.find((rule) => rule.code === 'WEEKLY_RATING_4_8')!;
    const sampleNotMet = evaluateRewardRule(ratingRule, { ratingAvg: 4.9, ratedTrips: 10 }, { now: NOW });
    expect(sampleNotMet).toMatchObject({ achieved: false, sampleMet: false, progressPct: 33.3 });
    const achieved = evaluateRewardRule(ratingRule, { ratingAvg: 4.8, ratedTrips: 30 }, { now: NOW });
    expect(achieved).toMatchObject({ achieved: true, sampleMet: true, progressPct: 100, estimatedPayoutPaise: 10000 });
    const lowRating = evaluateRewardRule(ratingRule, { ratingAvg: 4.5, ratedTrips: 30 }, { now: NOW });
    expect(lowRating.achieved).toBe(false);
    expect(lowRating.progressPct).toBeLessThan(100);

    const streakRule = rules.find((rule) => rule.code === 'WEEKLY_STREAK_5')!;
    expect(streakRule.title).toContain('12+');
    expect(evaluateRewardRule(streakRule, { streakDays: 5 }, { now: NOW }).achieved).toBe(true);
    // Anti-gaming gates reject low acceptance or high cancellation rates.
    expect(
      evaluateRewardRule(
        rules.find((rule) => rule.code === 'WEEKLY_100_TRIPS')!,
        { completedRides: 100, acceptanceRateBps: 6900, cancelRateBps: 0 },
        { now: NOW },
      ),
    ).toMatchObject({
      achieved: false,
      gateMet: false,
      gateFailureReason: 'acceptance_rate_below_min',
      acceptanceRateBps: 6900,
      minAcceptanceRateBps: 7000,
    });
    expect(
      evaluateRewardRule(streakRule, { streakDays: 5, acceptanceRateBps: 9000, cancelRateBps: 1001 }, { now: NOW }),
    ).toMatchObject({
      achieved: false,
      gateMet: false,
      gateFailureReason: 'cancel_rate_above_max',
      cancelRateBps: 1001,
      maxCancelRateBps: 1000,
    });
    expect(
      evaluateRewardRule(
        streakRule,
        { streakDays: 5, acceptanceRateBps: 7000, cancelRateBps: 1000 },
        { now: NOW },
      ),
    ).toMatchObject({ achieved: true, gateMet: true });
  });

  it('summarises captain rules and selects the next best milestone', () => {
    const evaluation = evaluateRewardRules(buildDefaultCaptainRules('prog_1'), {
      completedRides: 100,
      ratedTrips: 10,
      ratingAvg: 4.9,
      activeDays: 20,
      streakDays: 5,
    }, { now: NOW });
    expect(evaluation.timezone).toBe('Asia/Kolkata');
    expect(evaluation.metrics.completedTrips).toBe(100);
    expect(evaluation.summary.achievedRules).toBe(2);
    expect(evaluation.summary.estimatedBonusPaise).toBe(30000);
    expect(evaluation.summary.estimatedFreeDayCredits).toBe(0);
    expect(evaluation.summary.nextRuleCode).toBe('MONTHLY_ACTIVE_25');
  });

  it('awards cumulative free-day credits from default rules and customer cashback tiers', () => {
    const captain = evaluateRewardRules(
      buildDefaultCaptainRules('prog_1'),
      { completedRides: 5000 },
      { now: NOW },
    );
    expect(captain.summary.estimatedFreeDayCredits).toBe(1 + 2 + 5 + 14);
    expect(captain.summary.estimatedBonusPaise).toBe(20000);

    const customerRules = buildDefaultCustomerRules('prog_1');
    const passValue = evaluateRewardRule(
      customerRules.find((rule) => rule.code === 'CASHBACK_PASS_VALUE')!,
      { completedRides: 10, valueRides: 10 },
      { now: NOW },
    );
    expect(passValue).toMatchObject({ achieved: true, estimatedPayoutPaise: 25000, maxRides: 5, requiresPass: true });
    const noPassValue = evaluateRewardRule(
      customerRules.find((rule) => rule.code === 'CASHBACK_NOPASS_VALUE')!,
      { completedRides: 4, valueRides: 4 },
      { now: NOW },
    );
    expect(noPassValue.achieved).toBe(false);
    expect(noPassValue.progressPct).toBe(40);
  });
});
