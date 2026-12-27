import { evaluateCustomerSmartTriggers } from './customer-smart-triggers';

describe('customer-smart-triggers (Phase 4)', () => {
  const baseEligibility = {
    optedIn: true,
    inActiveRide: false,
    smartPushesSentToday: 0,
    consecutiveIgnores: 0,
  };

  it('triggers habit route and proximity (only with location permission)', () => {
    const res = evaluateCustomerSmartTriggers({
      userId: 'u1',
      now: new Date('2026-12-26T03:30:00Z'),
      localMinutesOfDay: 9 * 60, // 9:00 AM
      locationPermissionGranted: true,
      habitRoute: { destination: 'Office', count: 4, usualMinuteOfDay: 9 * 60 + 10, etaMin: 3 },
      nearbyPlace: { name: 'Hitec City', distanceKm: 0.4 },
      daysSinceLastRide: 1,
      eligibility: baseEligibility,
    });
    expect(res.allowed).toBe(true);
    if (res.allowed) {
      expect(res.candidates.map((c) => c.topic)).toEqual([
        'customer.habit_route',
        'customer.proximity_place',
      ]);
      expect(res.candidates[0].title).toContain('Office');
    }

    const noPerm = evaluateCustomerSmartTriggers({
      userId: 'u1',
      now: new Date('2026-12-26T03:30:00Z'),
      localMinutesOfDay: 9 * 60,
      locationPermissionGranted: false,
      nearbyPlace: { name: 'Hitec City', distanceKm: 0.2 },
      daysSinceLastRide: 1,
      eligibility: baseEligibility,
    });
    expect(noPerm.allowed).toBe(true);
    if (noPerm.allowed) {
      expect(noPerm.candidates).toEqual([]);
    }
  });

  it('triggers daily digest in evening window and playful check-in when idle', () => {
    const digest = evaluateCustomerSmartTriggers({
      userId: 'u2',
      now: new Date('2026-12-26T15:00:00Z'),
      localMinutesOfDay: 20 * 60 + 30,
      locationPermissionGranted: false,
      daysSinceLastRide: 0,
      todaySummary: { rides: 2, spent: 340, saved: 48 },
      eligibility: baseEligibility,
    });
    expect(digest.allowed).toBe(true);
    if (digest.allowed) {
      expect(digest.candidates[0].topic).toBe('customer.daily_digest');
      expect(digest.candidates[0].pushConfig.style).toBe('inbox');
    }

    const idle = evaluateCustomerSmartTriggers({
      userId: 'u3',
      now: new Date('2026-12-26T08:00:00Z'),
      localMinutesOfDay: 13 * 60,
      locationPermissionGranted: false,
      daysSinceLastRide: 3,
      eligibility: baseEligibility,
    });
    expect(idle.allowed).toBe(true);
    if (idle.allowed) {
      expect(idle.candidates[0].topic).toBe('customer.playful_checkin');
    }
  });

  it('suppresses all triggers during active ride or quiet hours', () => {
    const res = evaluateCustomerSmartTriggers({
      userId: 'u4',
      now: new Date('2026-12-26T18:00:00Z'),
      localMinutesOfDay: 23 * 60,
      locationPermissionGranted: true,
      nearbyPlace: { name: 'Mall', distanceKm: 0.1 },
      daysSinceLastRide: 4,
      eligibility: baseEligibility,
    });
    expect(res).toEqual({ allowed: false, reason: 'quiet_hours' });
  });

  it('blocks sends at 07:30 (22:00-08:00 quiet hours) and when PROMO_PUSH_ENABLED=false', () => {
    const morningQuiet = evaluateCustomerSmartTriggers({
      userId: 'u5',
      now: new Date('2026-12-26T02:00:00Z'),
      localMinutesOfDay: 7 * 60 + 30,
      locationPermissionGranted: true,
      nearbyPlace: { name: 'Mall', distanceKm: 0.1 },
      daysSinceLastRide: 4,
      eligibility: baseEligibility,
    });
    expect(morningQuiet).toEqual({ allowed: false, reason: 'quiet_hours' });

    const killed = evaluateCustomerSmartTriggers({
      userId: 'u6',
      now: new Date('2026-12-26T08:00:00Z'),
      localMinutesOfDay: 13 * 60,
      locationPermissionGranted: false,
      daysSinceLastRide: 3,
      env: { PROMO_PUSH_ENABLED: 'false' } as any,
      eligibility: baseEligibility,
    });
    expect(killed).toEqual({ allowed: false, reason: 'promo_kill_switch' });
  });
});
