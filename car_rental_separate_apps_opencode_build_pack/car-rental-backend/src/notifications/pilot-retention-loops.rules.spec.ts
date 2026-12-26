import { evaluatePilotRetentionLoops } from './pilot-retention-loops.rules';

describe('pilot-retention-loops.rules (Phase R4)', () => {
  it('suppresses all loops during an active ride', () => {
    const res = evaluatePilotRetentionLoops({
      pilotId: 'p1',
      online: true,
      inActiveRide: true,
      localMinutesOfDay: 18 * 60,
      idleMinutes: 30,
      dailyTargetRs: 1500,
      earnedTodayRs: 1200,
      bestDemandHex: { zone: 'Madhapur', distanceKm: 1.5, pingMultiplier: 2 },
    });
    expect(res).toEqual([]);
  });

  it('triggers dynamic goal, idle rescue, and streak protection', () => {
    const res = evaluatePilotRetentionLoops({
      pilotId: 'p2',
      online: true,
      inActiveRide: false,
      localMinutesOfDay: 18 * 60,
      dailyTargetRs: 1500,
      earnedTodayRs: 1120,
      tripsToday: 0,
      idleMinutes: 24,
      zeroCancelStreakDays: 5,
      bestDemandHex: { zone: 'Madhapur', distanceKm: 1.8, pingMultiplier: 2 },
    });
    expect(res.map((r) => r.loop)).toEqual([
      'dynamic_earnings_goal',
      'idle_time_rescue',
      'streak_protection',
    ]);
    expect(res[0].title).toContain('₹380');
  });

  it('blocks social proof with thin sample size and distant demand hexes', () => {
    const res = evaluatePilotRetentionLoops({
      pilotId: 'p3',
      online: false,
      inActiveRide: false,
      localMinutesOfDay: 12 * 60,
      zoneSocialProof: {
        zone: 'Gachibowli',
        avgEarningsRs: 1420,
        windowLabel: '6–10 PM',
        sampleSize: 4, // too small
      },
      bestDemandHex: { zone: 'Airport', distanceKm: 9.5, pingMultiplier: 3 },
    });
    expect(res).toEqual([]);
  });
});
