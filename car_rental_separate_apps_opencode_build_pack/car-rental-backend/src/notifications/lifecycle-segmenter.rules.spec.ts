import { classifyLifecycleSegment } from './lifecycle-segmenter.rules';

describe('lifecycle-segmenter.rules (Phase R2)', () => {
  it('classifies customer segments across all 6 buckets', () => {
    expect(
      classifyLifecycleSegment({
        audience: 'customer',
        accountAgeDays: 3,
        daysSinceLastActivity: 2,
        tripsLast30Days: 0,
        valueLast30Days: 0,
      }).segment,
    ).toBe('new');

    const vip = classifyLifecycleSegment({
      audience: 'customer',
      accountAgeDays: 90,
      daysSinceLastActivity: 1,
      tripsLast30Days: 12,
      valueLast30Days: 4200,
    });
    expect(vip.segment).toBe('vip');
    expect(vip.churnRisk).toBe('low');
    expect(vip.policy.maxPromoPushesPerWeek).toBe(1);

    expect(
      classifyLifecycleSegment({
        audience: 'customer',
        accountAgeDays: 60,
        daysSinceLastActivity: 2,
        tripsLast30Days: 5,
        valueLast30Days: 1200,
      }).segment,
    ).toBe('habitual');

    expect(
      classifyLifecycleSegment({
        audience: 'customer',
        accountAgeDays: 60,
        daysSinceLastActivity: 9,
        tripsLast30Days: 3,
        valueLast30Days: 700,
        avgGapDays: 4,
      }).segment,
    ).toBe('cooling');

    expect(
      classifyLifecycleSegment({
        audience: 'customer',
        accountAgeDays: 100,
        daysSinceLastActivity: 18,
        tripsLast30Days: 1,
        valueLast30Days: 200,
      }).segment,
    ).toBe('at_risk');

    const dormant = classifyLifecycleSegment({
      audience: 'customer',
      accountAgeDays: 150,
      daysSinceLastActivity: 35,
      tripsLast30Days: 0,
      valueLast30Days: 0,
    });
    expect(dormant.segment).toBe('dormant');
    expect(dormant.churnRisk).toBe('high');
    expect(dormant.policy.stopAfterConsecutiveIgnores).toBe(2);
  });

  it('applies higher volume thresholds for captains', () => {
    const captainHabitual = classifyLifecycleSegment({
      audience: 'captain',
      accountAgeDays: 90,
      daysSinceLastActivity: 1,
      tripsLast30Days: 15,
      valueLast30Days: 8000,
    });
    expect(captainHabitual.segment).toBe('habitual');

    const captainVip = classifyLifecycleSegment({
      audience: 'captain',
      accountAgeDays: 120,
      daysSinceLastActivity: 0,
      tripsLast30Days: 50,
      valueLast30Days: 26000,
    });
    expect(captainVip.segment).toBe('vip');
    expect(captainVip.rfmScore).toBeGreaterThan(85);
  });
});
