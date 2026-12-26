import {
  formatRewardPeriodLabel,
  isWithinRewardPeriod,
  resolveAllRewardPeriodBounds,
  resolveRewardPeriodBounds,
  rewardPeriodKey,
} from './reward-periods.rules';

describe('reward-periods.rules (IST calendar periods)', () => {
  // 2026-12-22 01:30 IST = 2026-12-21 20:00 UTC (Tuesday)
  const now = new Date('2026-12-21T20:00:00.000Z');

  it('computes IST day boundaries and keys (midnight IST = 18:30 UTC previous day)', () => {
    const bounds = resolveRewardPeriodBounds('day', now);
    expect(bounds.periodKey).toBe('2026-12-22');
    expect(bounds.start.toISOString()).toBe('2026-12-21T18:30:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-12-22T18:30:00.000Z');
    expect(isWithinRewardPeriod('day', new Date('2026-12-21T18:29:59.999Z'), now)).toBe(false);
    expect(isWithinRewardPeriod('day', new Date('2026-12-21T18:30:00.000Z'), now)).toBe(true);
  });

  it('uses Monday-Sunday IST weeks with ISO week keys', () => {
    const bounds = resolveRewardPeriodBounds('week', now);
    // 2026-12-21 is a Monday; week starts Monday 00:00 IST = 2026-12-20T18:30Z
    expect(bounds.periodKey).toBe('2026-W52');
    expect(bounds.start.toISOString()).toBe('2026-12-20T18:30:00.000Z');
    expect(bounds.end.toISOString()).toBe('2026-12-27T18:30:00.000Z');
    // Sunday 2026-12-27 23:59 IST still in same week
    expect(isWithinRewardPeriod('week', new Date('2026-12-27T18:29:59.000Z'), now)).toBe(true);
    expect(isWithinRewardPeriod('week', new Date('2026-12-27T18:30:00.000Z'), now)).toBe(false);
  });

  it('computes month, quarter, half-year and year keys in IST', () => {
    expect(resolveRewardPeriodBounds('month', now)).toMatchObject({
      periodKey: '2026-12',
      start: new Date('2026-11-30T18:30:00.000Z'),
      end: new Date('2026-12-31T18:30:00.000Z'),
    });
    expect(resolveRewardPeriodBounds('quarter', now)).toMatchObject({
      periodKey: '2026-Q4',
      start: new Date('2026-09-30T18:30:00.000Z'),
      end: new Date('2026-12-31T18:30:00.000Z'),
    });
    expect(resolveRewardPeriodBounds('half_year', now)).toMatchObject({
      periodKey: '2026-H2',
      start: new Date('2026-06-30T18:30:00.000Z'),
      end: new Date('2026-12-31T18:30:00.000Z'),
    });
    expect(resolveRewardPeriodBounds('year', now)).toMatchObject({
      periodKey: '2026',
      start: new Date('2025-12-31T18:30:00.000Z'),
      end: new Date('2026-12-31T18:30:00.000Z'),
    });
  });

  it('handles IST new-year boundary (UTC still previous year)', () => {
    const istNewYear = new Date('2026-12-31T18:35:00.000Z'); // 2027-01-01 00:05 IST
    expect(rewardPeriodKey('day', istNewYear)).toBe('2027-01-01');
    expect(rewardPeriodKey('month', istNewYear)).toBe('2027-01');
    expect(rewardPeriodKey('year', istNewYear)).toBe('2027');
    expect(rewardPeriodKey('quarter', istNewYear)).toBe('2027-Q1');
  });

  it('resolves all period types, labels and rejects invalid input', () => {
    const all = resolveAllRewardPeriodBounds(now);
    expect(Object.keys(all)).toHaveLength(6);
    expect(formatRewardPeriodLabel('month', now)).toBe('Month 2026-12');
    expect(() => resolveRewardPeriodBounds('month', new Date('bad'))).toThrow(/valid date/);
    expect(() => resolveRewardPeriodBounds('decade' as any, now)).toThrow(/Unknown reward period/);
  });
});
