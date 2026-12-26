import { resolveCaptainProgressNudge } from './reward-nudges.rules';

const baseRule = {
  code: 'WEEKLY_100_TRIPS',
  title: '100 trips in a week',
  metric: 'completed_trips' as const,
  rewardType: 'bonus_paise' as const,
  rewardValuePaise: 20_000,
  rewardDays: undefined,
};

describe('reward-nudges.rules (progress nudges)', () => {
  it('fires at 80% and at last remaining trip with deduped keys', () => {
    expect(
      resolveCaptainProgressNudge({
        rule: baseRule,
        evaluation: { current: 79, target: 100, progressPct: 79, achieved: false, periodKey: '2026-W52' },
      }),
    ).toBeNull();

    const at80 = resolveCaptainProgressNudge({
      rule: baseRule,
      evaluation: { current: 80, target: 100, progressPct: 80, achieved: false, periodKey: '2026-W52' },
    });
    expect(at80).toMatchObject({
      thresholdKey: '80',
      dedupeKey: 'WEEKLY_100_TRIPS:2026-W52:80',
      title: '80% complete: 100 trips in a week',
      body: '20 more trips to unlock Rs 200! (2026-W52)',
      deepLink: 'wheelhouse-captain://rewards',
    });

    const last = resolveCaptainProgressNudge({
      rule: {
        ...baseRule,
        code: 'MONTHLY_400_TRIPS',
        title: '400 trips in a month',
        rewardType: 'commission_free_day',
        rewardValuePaise: undefined,
        rewardDays: 1,
      },
      evaluation: { current: 399, target: 400, progressPct: 99, achieved: false, periodKey: '2026-12' },
    });
    expect(last).toMatchObject({
      thresholdKey: 'last',
      dedupeKey: 'MONTHLY_400_TRIPS:2026-12:last',
      title: 'Almost there: 400 trips in a month',
      body: '1 more trip to unlock 1 commission-free day! (2026-12)',
    });
  });

  it('handles rating rules at 80% and skips achieved/past-target rules', () => {
    const rating = resolveCaptainProgressNudge({
      rule: {
        code: 'WEEKLY_RATING_4_8',
        title: '4.8★ with 30 rated trips',
        metric: 'rating_avg',
        rewardType: 'bonus_paise',
        rewardValuePaise: 10_000,
      },
      evaluation: { current: 4.0, target: 4.8, progressPct: 83.3, achieved: false, periodKey: '2026-W52' },
    });
    expect(rating).toMatchObject({
      thresholdKey: '80',
      dedupeKey: 'WEEKLY_RATING_4_8:2026-W52:80',
      title: '83% complete: 4.8★ with 30 rated trips',
      body: 'Keep going — 83% toward Rs 100! (2026-W52)',
    });

    expect(
      resolveCaptainProgressNudge({
        rule: baseRule,
        evaluation: { current: 100, target: 100, progressPct: 100, achieved: true, periodKey: '2026-W52' },
      }),
    ).toBeNull();
    // Gate failure with count >= target must not nudge.
    expect(
      resolveCaptainProgressNudge({
        rule: baseRule,
        evaluation: { current: 100, target: 100, progressPct: 99, achieved: false, periodKey: '2026-W52' },
      }),
    ).toBeNull();
  });
});
