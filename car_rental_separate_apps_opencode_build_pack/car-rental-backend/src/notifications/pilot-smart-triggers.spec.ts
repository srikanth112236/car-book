import { evaluatePilotSmartTriggers } from './pilot-smart-triggers';
import { evaluatePilotRetentionLoops } from './pilot-retention-loops.rules';

describe('pilot-smart-triggers (Phase 5)', () => {
  const baseEligibility = {
    optedIn: true,
    inActiveRide: false,
    smartPushesSentToday: 0,
    consecutiveIgnores: 0,
  };

  it('delivers high-priority ride offer with looping sound and TTS even during daily cap', () => {
    const res = evaluatePilotSmartTriggers({
      pilotId: 'p1',
      now: new Date('2026-12-26T18:00:00Z'),
      localMinutesOfDay: 23 * 60, // quiet hours
      online: true,
      highPriorityOffer: {
        rideId: 'r99',
        fare: 480,
        pickup: 'Airport T1',
        distanceKm: 1.2,
        surge: 1.3,
      },
      eligibility: { ...baseEligibility, smartPushesSentToday: 2 },
    });
    expect(res.allowed).toBe(true);
    if (res.allowed) {
      expect(res.candidates).toHaveLength(1);
      const offer = res.candidates[0];
      expect(offer.topic).toBe('pilot.high_priority_nearby');
      expect(offer.pushConfig.style).toBe('fullscreen');
      expect(offer.meta.loopSound).toBe('true');
      expect(offer.meta.speakText).toContain('480');
    }
  });

  it('fires surge zone, bonus progress, and parcel peak alerts', () => {
    const res = evaluatePilotSmartTriggers({
      pilotId: 'p2',
      now: new Date('2026-12-26T09:30:00Z'),
      localMinutesOfDay: 15 * 60,
      online: false,
      busyZone: { zone: 'Madhapur', surge: 1.4 },
      bonusProgress: { done: 6, target: 8, bonusAmount: 600 },
      parcelPeakActive: true,
      eligibility: baseEligibility,
    });
    expect(res.allowed).toBe(true);
    if (res.allowed) {
      expect(res.candidates.map((c) => c.topic)).toEqual([
        'pilot.zone_busy',
        'pilot.bonus_progress',
        'pilot.parcel_peak',
      ]);
      expect(res.candidates[1].pushConfig.progress?.current).toBe(6);
      expect(res.candidates[1].pushConfig.progress?.max).toBe(8);
    }
  });

  it('fires end-of-day shift digest in evening window', () => {
    const res = evaluatePilotSmartTriggers({
      pilotId: 'p3',
      now: new Date('2026-12-26T16:00:00Z'),
      localMinutesOfDay: 21 * 60 + 20,
      online: false,
      todayShift: { trips: 7, earnings: 1620, bonus: 300, slabLabel: '4% Bronze' },
      eligibility: baseEligibility,
    });
    expect(res.allowed).toBe(true);
    if (res.allowed) {
      expect(res.candidates[0].topic).toBe('pilot.daily_digest');
      expect(res.candidates[0].pushConfig.style).toBe('inbox');
      expect(res.candidates[0].meta.dedupeKey).toBe('p3:pilot.daily_digest:2026-12-26');
      expect(res.candidates[0].pushConfig.inboxLines?.[1]).toContain('₹1,620');
    }
  });

  it('enforces kill switch, 22:30-06:30 quiet hours, active-ride skip, and go_online action', () => {
    const killed = evaluatePilotSmartTriggers({
      pilotId: 'p4',
      now: new Date('2026-12-26T09:30:00Z'),
      localMinutesOfDay: 15 * 60,
      online: false,
      busyZone: { zone: 'Gachibowli', surge: 1.5 },
      env: { PROMO_PUSH_ENABLED: 'false' } as any,
      eligibility: baseEligibility,
    });
    expect(killed).toEqual({ allowed: false, reason: 'promo_kill_switch' });

    const quiet = evaluatePilotSmartTriggers({
      pilotId: 'p5',
      now: new Date('2026-12-26T00:30:00Z'),
      localMinutesOfDay: 6 * 60, // 06:00 is inside 22:30-06:30
      online: false,
      busyZone: { zone: 'Gachibowli', surge: 1.5 },
      eligibility: baseEligibility,
    });
    expect(quiet).toEqual({ allowed: false, reason: 'quiet_hours' });

    const activeSkip = evaluatePilotRetentionLoops({
      pilotId: 'p6',
      online: true,
      inActiveRide: true,
      localMinutesOfDay: 15 * 60,
      dailyTargetPaise: 100_000,
      earnedTodayPaise: 75_000,
    });
    expect(activeSkip).toEqual([]);

    const goal = evaluatePilotRetentionLoops({
      pilotId: 'p7',
      online: false,
      inActiveRide: false,
      localMinutesOfDay: 15 * 60,
      now: new Date('2026-12-26T09:30:00Z'),
      dailyTargetPaise: 100_000,
      earnedTodayPaise: 75_000,
    });
    expect(goal).toHaveLength(1);
    expect(goal[0].dedupeKey).toBe('p7:dynamic_earnings_goal:2026-12-26');
    expect(goal[0].title).toContain('₹250');

    const zone = evaluatePilotSmartTriggers({
      pilotId: 'p8',
      now: new Date('2026-12-26T09:30:00Z'),
      localMinutesOfDay: 15 * 60,
      online: false,
      busyZone: { zone: 'Madhapur', surge: 1.4 },
      eligibility: baseEligibility,
    });
    expect(zone.allowed).toBe(true);
    if (zone.allowed) {
      expect(zone.candidates[0].pushConfig.actions?.[0].id).toBe('go_online');
      expect(zone.candidates[0].meta.dedupeKey).toBe('p8:pilot.zone_busy:2026-12-26');
    }
  });
});
