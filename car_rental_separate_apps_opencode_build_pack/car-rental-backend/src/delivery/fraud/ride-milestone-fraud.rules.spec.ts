import {
  MILESTONE_FRAUD_DEFAULTS,
  createPairRideCapTracker,
  detectCancellationAbuse,
  evaluateCancellationAbuse,
  evaluatePairCap,
  evaluateRideIntegrity,
  evaluateRideSettlementCleanliness,
  evaluateSharedSignalFlags,
  hashRideSignal,
  isQualifyingCompletedRide,
  resolveMilestoneFraudConfig,
} from './ride-milestone-fraud.rules';

const DAY = new Date('2026-12-22T06:00:00.000Z');
const PICKUP = { lat: 17.44, lng: 78.44 };
const DROP = { lat: 17.45, lng: 78.46 };

function ride(overrides: Record<string, any> = {}) {
  return {
    rideId: 'r1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    status: 'completed',
    completedAt: DAY,
    fareSnapshot: { totalChargePaise: 6_000 },
    assignment: { riderId: 'rider_1' },
    ...overrides,
  };
}

describe('ride-milestone-fraud.rules (Phase 8 pure anti-fraud)', () => {
  it('resolves anti-fraud config defaults and clamps env overrides', () => {
    expect(resolveMilestoneFraudConfig({})).toEqual({
      minRideFarePaise: MILESTONE_FRAUD_DEFAULTS.minRideFarePaise,
      maxPairRidesPerDay: MILESTONE_FRAUD_DEFAULTS.maxPairRidesPerDay,
      minTripDistanceKm: MILESTONE_FRAUD_DEFAULTS.minTripDistanceKm,
      minTripDurationSec: MILESTONE_FRAUD_DEFAULTS.minTripDurationSec,
      cancelAbuseWindowMinutes: MILESTONE_FRAUD_DEFAULTS.cancelAbuseWindowMinutes,
      cancelAbuseMaxCancels: MILESTONE_FRAUD_DEFAULTS.cancelAbuseMaxCancels,
    });
    expect(
      resolveMilestoneFraudConfig({
        MILESTONE_MIN_RIDE_FARE_PAISE: '10000',
        MILESTONE_MAX_SAME_PAIR_RIDES_PER_DAY: '0',
        MILESTONE_MIN_TRIP_DISTANCE_KM: '999',
        MILESTONE_CANCEL_ABUSE_WINDOW_MINUTES: 'abc',
      }),
    ).toMatchObject({
      minRideFarePaise: 10_000,
      maxPairRidesPerDay: 1,
      minTripDistanceKm: 50,
      cancelAbuseWindowMinutes: MILESTONE_FRAUD_DEFAULTS.cancelAbuseWindowMinutes,
    });
  });

  it('applies the Rs 60 fare/completion gate boundary', () => {
    expect(isQualifyingCompletedRide(ride({ fareSnapshot: { totalChargePaise: 5_999 } }))).toBe(false);
    expect(isQualifyingCompletedRide(ride({ fareSnapshot: { totalChargePaise: 6_000 } }))).toBe(true);
    expect(isQualifyingCompletedRide(ride({ amountPaidPaise: 6_000 }))).toBe(true);
    expect(isQualifyingCompletedRide(ride({ status: 'payment_pending' }))).toBe(false);
    expect(isQualifyingCompletedRide(ride({ isTest: true }))).toBe(false);
    expect(isQualifyingCompletedRide(ride({ paymentStatus: 'refunded' }))).toBe(false);
    expect(isQualifyingCompletedRide(ride({ fareSnapshot: { totalChargePaise: 6_000 } }), { minRideFarePaise: 6_001 })).toBe(false);
  });

  it('flags GPS/route integrity anomalies and accepts valid trips', () => {
    const valid = evaluateRideIntegrity(
      ride({
        pickup: PICKUP,
        drop: DROP,
        distanceKm: 4,
        startedAt: new Date(DAY.getTime() - 10 * 60_000),
        completedAt: DAY,
      }),
    );
    expect(valid.ok).toBe(true);
    expect(valid.violations).toEqual([]);

    const zeroDistance = evaluateRideIntegrity(
      ride({ pickup: PICKUP, drop: PICKUP, distanceKm: 4 }),
    );
    expect(zeroDistance.ok).toBe(false);
    expect(zeroDistance.violations).toContain('PICKUP_DROP_TOO_CLOSE');

    const instant = evaluateRideIntegrity(
      ride({
        pickup: PICKUP,
        drop: DROP,
        startedAt: DAY,
        completedAt: new Date(DAY.getTime() + 5_000),
      }),
    );
    expect(instant.ok).toBe(false);
    expect(instant.violations).toContain('INSTANT_COMPLETION');

    const spoof = evaluateRideIntegrity(ride({ gpsSpoofSuspected: true, tracking: { spoofSuspected: true } }));
    expect(spoof.ok).toBe(false);
    expect(spoof.violations).toContain('GPS_SPOOF_SUSPECTED');

    const flagged = evaluateRideIntegrity(
      ride({ pickup: PICKUP, drop: DROP, fraudFlags: ['GPS_SPOOF_SUSPECTED'] }),
    );
    expect(flagged.ok).toBe(false);
    expect(flagged.violations).toContain('GPS_SPOOF_SUSPECTED');
  });

  it('caps same customer-captain pair rides per IST day while allowing other pairs', () => {
    const base = new Date('2026-12-22T06:00:00.000Z');
    const rides = [
      ride({ rideId: 'pair_1', customerId: 'cust_a', completedAt: new Date(base.getTime() + 1_000) }),
      ride({ rideId: 'pair_2', customerId: 'cust_a', completedAt: new Date(base.getTime() + 2_000) }),
      ride({ rideId: 'pair_3', customerId: 'cust_a', completedAt: new Date(base.getTime() + 3_000) }),
      ride({ rideId: 'other_1', customerId: 'cust_b', completedAt: new Date(base.getTime() + 4_000) }),
      ride({
        rideId: 'next_day',
        customerId: 'cust_a',
        completedAt: new Date(base.getTime() + 24 * 60 * 60_000),
      }),
    ];
    const result = evaluatePairCap(rides, { maxPerDay: 2 });
    expect(result.excludedRideIds).toEqual(['pair_3']);
    expect(result.allowedRideIds).toEqual(['pair_1', 'pair_2', 'other_1', 'next_day']);
    expect(Object.values(result.counts).reduce((sum, count) => sum + count, 0)).toBe(4);

    const tracker = createPairRideCapTracker(1);
    expect(tracker.allow(rides[0])).toBe(true);
    expect(tracker.allow(rides[1])).toBe(false);
    expect(tracker.allow(rides[3])).toBe(true);
  });

  it('detects shared device/IP/payment signals across different accounts', () => {
    const target = ride({
      rideId: 'r1',
      customerId: 'cust_a',
      assignment: { riderId: 'rider_a' },
      deviceFingerprint: 'dev-1',
      ipAddress: '10.0.0.1',
      paymentInstrumentHash: 'pmt-1',
    });
    const otherPair = ride({
      rideId: 'r2',
      customerId: 'cust_b',
      assignment: { riderId: 'rider_b' },
      deviceFingerprint: 'dev-1',
      ipAddress: '10.0.0.1',
      paymentInstrument: 'pmt-1',
    });
    const samePair = ride({
      rideId: 'r3',
      customerId: 'cust_a',
      assignment: { riderId: 'rider_a' },
      deviceFingerprint: 'dev-1',
    });
    const flags = evaluateSharedSignalFlags(target, [otherPair], {});
    expect(flags).toEqual(
      expect.arrayContaining(['SHARED_DEVICE_SIGNAL', 'SHARED_IP_SIGNAL', 'SHARED_PAYMENT_SIGNAL']),
    );
    expect(evaluateSharedSignalFlags(target, [samePair], {})).toEqual([]);
    expect(hashRideSignal('device', 'dev-1', { RIDE_FRAUD_HASH_PEPPER: 'pepper' })).not.toBe(
      hashRideSignal('device', 'dev-1', { RIDE_FRAUD_HASH_PEPPER: 'other' }),
    );
  });

  it('flags repeated rapid-driver cancellations and phantom pickups', () => {
    const cancels = [0, 1, 2].map((i) =>
      ride({
        rideId: `cancel_${i}`,
        status: 'cancelled_by_driver',
        createdAt: new Date(DAY.getTime() - 20_000),
        cancelledAt: new Date(DAY.getTime() - 10_000 + i * 1_000),
      }),
    );
    const result = detectCancellationAbuse(
      cancels,
      { cancelAbuseWindowMinutes: 30, cancelAbuseMaxCancels: 3 },
      DAY,
    );
    expect(result.abuse).toBe(true);
    expect(result.cancelCount).toBe(3);
    expect(result.rapidCancelCount).toBe(3);
    expect(result.flags).toEqual(
      expect.arrayContaining(['REPEATED_CANCELLATIONS', 'RAPID_LAST_SECOND_CANCELLATIONS']),
    );

    const phantom = evaluateCancellationAbuse(
      [
        ride({ rideId: 'p1', phantomPickup: true }),
        ride({ rideId: 'p2', arrival: { phantom: true } }),
      ],
      MILESTONE_FRAUD_DEFAULTS,
      DAY,
    );
    expect(phantom.abuse).toBe(true);
    expect(phantom.phantomPickupCount).toBe(2);
    expect(phantom.flags).toContain('REPEATED_PHANTOM_PICKUPS');

    expect(
      evaluateCancellationAbuse(
        [ride({ rideId: 'normal', status: 'cancelled_by_customer' })],
        MILESTONE_FRAUD_DEFAULTS,
        DAY,
      ).abuse,
    ).toBe(false);
  });

  it('classifies settlement cleanliness (paid clean vs failed/chargeback/dispute dirty)', () => {
    expect(evaluateRideSettlementCleanliness(ride({ paymentStatus: 'paid' }))).toEqual({
      clean: true,
      reasons: [],
    });
    expect(evaluateRideSettlementCleanliness(ride({ paymentStatus: 'failed' }))).toMatchObject({
      clean: false,
      reasons: ['PAYMENT_FAILURE'],
    });
    expect(evaluateRideSettlementCleanliness(ride({ chargeback: true }))).toMatchObject({
      clean: false,
      reasons: expect.arrayContaining(['CHARGEBACK']),
    });
    expect(
      evaluateRideSettlementCleanliness(ride({ dispute: { status: 'open' } })),
    ).toMatchObject({
      clean: false,
      reasons: expect.arrayContaining(['OPEN_DISPUTE']),
    });
    expect(evaluateRideSettlementCleanliness(ride({ paymentStatus: 'refunded' }))).toMatchObject({
      clean: false,
      reasons: expect.arrayContaining(['REFUNDED']),
    });
  });
});
