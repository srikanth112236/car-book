import {
  canGrantWithinBudget,
  resolveCaptainRewardsAlert,
  summarizeRewardBudget,
} from './reward-budget.rules';

describe('reward-budget.rules (monthly caps)', () => {
  it('summarises consuming statuses and ignores revoked/expired/capped grants', () => {
    const summary = summarizeRewardBudget({
      monthKey: '2026-12',
      capPaise: 100000,
      grants: [
        { status: 'credited', rewardValuePaise: 20000, periodKey: '2026-12' },
        { status: 'pending', rewardValuePaise: 10000, periodKey: '2026-12' },
        { status: 'issued', rewardValuePaise: 5000, periodKey: '2026-12' },
        { status: 'used', rewardValuePaise: 15000, periodKey: '2026-12' },
        { status: 'revoked', rewardValuePaise: 40000, periodKey: '2026-12' },
        { status: 'expired', rewardValuePaise: 30000, periodKey: '2026-12' },
        { status: 'capped', rewardValuePaise: 30000, periodKey: '2026-12' },
        { status: 'credited', rewardValuePaise: 99999, periodKey: '2026-11' },
      ],
    });
    expect(summary).toMatchObject({
      monthKey: '2026-12',
      capPaise: 100000,
      grantedPaise: 50000,
      pendingPaise: 10000,
      remainingPaise: 50000,
      usedPct: 50,
      withinCap: true,
      grantsCount: 4,
    });
  });

  it('handles zero cap and over-cap states', () => {
    const zeroCap = summarizeRewardBudget({ monthKey: '2026-12', capPaise: 0, grants: [] });
    expect(zeroCap).toMatchObject({ usedPct: 0, withinCap: true, remainingPaise: 0 });
    const over = summarizeRewardBudget({
      monthKey: '2026-12',
      capPaise: 10000,
      grants: [{ status: 'credited', rewardValuePaise: 15000 }],
    });
    expect(over).toMatchObject({ withinCap: false, remainingPaise: 0, usedPct: 100, grantedPaise: 15000 });
  });

  it('checks grant eligibility within the cap', () => {
    expect(canGrantWithinBudget({ capPaise: 100000, grantedPaise: 50000, amountPaise: 20000 })).toMatchObject({
      allowed: true,
      projectedPaise: 70000,
      remainingPaise: 50000,
      shortfallPaise: 0,
    });
    expect(canGrantWithinBudget({ capPaise: 100000, grantedPaise: 90000, amountPaise: 20000 })).toMatchObject({
      allowed: false,
      projectedPaise: 110000,
      shortfallPaise: 10000,
    });
  });

  it('computes captain rewards alert thresholds (yellow >=18%, red >=22%)', () => {
    expect(
      resolveCaptainRewardsAlert({ grossCommissionPaise: 100_000, captainRewardsPaise: 17_999 }),
    ).toMatchObject({ captainRewardsPct: 18, captainRewardsAlert: 'yellow' });
    expect(
      resolveCaptainRewardsAlert({ grossCommissionPaise: 100_000, captainRewardsPaise: 17_000 }),
    ).toMatchObject({ captainRewardsPct: 17, captainRewardsAlert: 'ok' });
    expect(
      resolveCaptainRewardsAlert({ grossCommissionPaise: 100_000, captainRewardsPaise: 18_000 }),
    ).toMatchObject({ captainRewardsPct: 18, captainRewardsAlert: 'yellow' });
    expect(
      resolveCaptainRewardsAlert({ grossCommissionPaise: 100_000, captainRewardsPaise: 22_000 }),
    ).toMatchObject({ captainRewardsPct: 22, captainRewardsAlert: 'red' });
    expect(
      resolveCaptainRewardsAlert({ grossCommissionPaise: 0, captainRewardsPaise: 0 }),
    ).toMatchObject({ captainRewardsPct: 0, captainRewardsAlert: 'ok' });
    expect(
      resolveCaptainRewardsAlert({ grossCommissionPaise: 0, captainRewardsPaise: 500 }),
    ).toMatchObject({ captainRewardsPct: 100, captainRewardsAlert: 'red' });
  });
});
