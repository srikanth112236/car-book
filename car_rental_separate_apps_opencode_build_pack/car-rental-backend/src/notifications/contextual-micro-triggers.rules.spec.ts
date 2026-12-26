import { evaluateContextualMicroTriggers } from './contextual-micro-triggers.rules';

describe('contextual-micro-triggers.rules (Phase R3)', () => {
  it('fires airport return, hex-matched rain, drop-off recovery (price sensitive), and favorite pilot', () => {
    const res = evaluateContextualMicroTriggers({
      userId: 'u1',
      dayOfWeek: 5,
      dayOfMonth: 12,
      localMinutesOfDay: 18 * 60,
      priceSensitive: true,
      outboundAirportDaysAgo: 4,
      hexAlert: {
        userHexId: '87608b1a',
        alertHexId: '87608b1a',
        zoneLabel: 'Madhapur',
        kind: 'rain',
      },
      fareDropOff: {
        destination: 'Airport',
        checksCount: 2,
        minutesSinceLastCheck: 15,
      },
      favoritePilotNearby: {
        name: 'Ravi',
        rating: 4.9,
        distanceKm: 1.4,
      },
    });
    expect(res.map((r) => r.trigger)).toEqual([
      'airport_return_loop',
      'payday_weekend',
      'hex_event_rain_surge',
      'dropoff_recovery',
      'favorite_pilot_nearby',
    ]);
    expect(res.find((r) => r.trigger === 'dropoff_recovery')?.incentiveRs).toBe(25);
  });

  it('isolates mismatched hexes, omits incentive for non-price-sensitive users, and deduplicates', () => {
    const res = evaluateContextualMicroTriggers({
      userId: 'u2',
      dayOfWeek: 2,
      dayOfMonth: 15,
      localMinutesOfDay: 12 * 60,
      priceSensitive: false,
      sentDedupKeys: ['airport_return:u2'],
      outboundAirportDaysAgo: 5,
      hexAlert: {
        userHexId: 'hex_A',
        alertHexId: 'hex_B',
        zoneLabel: 'Banjara Hills',
        kind: 'event',
      },
      fareDropOff: {
        destination: 'Office',
        checksCount: 3,
        minutesSinceLastCheck: 14,
      },
    });
    expect(res).toHaveLength(1);
    expect(res[0].trigger).toBe('dropoff_recovery');
    expect(res[0].incentiveRs).toBe(0);
  });
});
