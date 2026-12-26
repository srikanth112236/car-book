import { evaluatePilotSmartTriggers } from './pilot-smart-triggers';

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
    }
  });
});
