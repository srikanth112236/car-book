import {
  RIDE_DEFAULT_SCORING_WEIGHTS,
  buildRideOfferSnapshot,
  computeRideOfferExpiresAt,
  isRideOfferExpired,
  normalizeRideDispatchActor,
  rankRideCandidates,
  resolveRideDispatchPolicy,
  resolveRideHeartbeatMaxAgeSeconds,
  rideEffectiveDispatchBatchSize,
  rideWaveAtElapsed,
  rideWaveDefinition,
  scoreRideCandidate,
} from './ride-dispatch.rules';

const NOW = new Date('2026-12-20T06:00:00.000Z');

describe('ride dispatch wave/offer/scoring rules (Phase 2.3)', () => {
  it('resolves the shared wave policy with rides env keys, defaults and clamps', () => {
    const defaults = resolveRideDispatchPolicy({});
    expect(defaults).toMatchObject({
      mode: 'sequential',
      offerTtlSeconds: 15,
      microBatchSize: 2,
      maxCandidates: 100,
      allowBackhaul: false,
      backhaulRequireCustomerConfirmation: true,
    });
    expect(defaults.waves.map((wave) => [wave.wave, wave.startSec, wave.endSec, wave.radiusKm, wave.maxEtaMin])).toEqual([
      [1, 0, 15, 2, 8],
      [2, 15, 35, 5, 20],
      [3, 35, 60, 10, 40],
    ]);
    expect(rideEffectiveDispatchBatchSize(defaults)).toBe(1);
    expect(rideWaveDefinition(defaults, 2)).toEqual(defaults.waves[1]);
    expect(rideWaveDefinition(defaults, 9)).toBeNull();
    expect(rideWaveAtElapsed(0, defaults)).toEqual({ wave: defaults.waves[0], elapsedSec: 0 });
    expect(rideWaveAtElapsed(15, defaults).wave?.wave).toBe(2);
    expect(rideWaveAtElapsed(60, defaults).wave).toBeNull();

    const custom = resolveRideDispatchPolicy(
      {
        RIDE_DISPATCH_MODE: 'micro_batch',
        RIDE_DISPATCH_OFFER_TTL_SECONDS: '30',
        RIDE_DISPATCH_MICRO_BATCH_SIZE: '9',
        RIDE_DISPATCH_MAX_CANDIDATES: '9999',
        RIDE_DISPATCH_WAVE1_END_SECONDS: '20',
        RIDE_DISPATCH_WAVE2_END_SECONDS: '45',
        RIDE_DISPATCH_WAVE3_END_SECONDS: '90',
      },
      {},
    );
    expect(custom).toMatchObject({
      mode: 'micro_batch',
      offerTtlSeconds: 30,
      microBatchSize: 3,
      maxCandidates: 500,
    });
    expect(custom.waves.map((wave) => wave.endSec)).toEqual([20, 45, 90]);
    expect(rideEffectiveDispatchBatchSize(custom)).toBe(3);

    const clamped = resolveRideDispatchPolicy(
      { RIDE_DISPATCH_OFFER_TTL_SECONDS: '1', RIDE_DISPATCH_WAVE1_END_SECONDS: '1' },
      {},
    );
    expect(clamped.offerTtlSeconds).toBe(3);
    expect(clamped.waves[0].endSec).toBe(5);

    const overridden = resolveRideDispatchPolicy({}, { mode: 'micro_batch', offerTtlSeconds: 12 });
    expect(overridden.mode).toBe('micro_batch');
    expect(overridden.offerTtlSeconds).toBe(12);
    expect(rideEffectiveDispatchBatchSize(overridden)).toBe(2);
  });

  it('computes offer expiry/expiry checks and heartbeat env clamping', () => {
    expect(computeRideOfferExpiresAt(NOW, { offerTtlSeconds: 15 })).toEqual(new Date(NOW.getTime() + 15000));
    expect(computeRideOfferExpiresAt(NOW, { offerTtlSeconds: 999 })).toEqual(new Date(NOW.getTime() + 120000));
    expect(computeRideOfferExpiresAt(NOW, { offerTtlSeconds: 0 })).toEqual(new Date(NOW.getTime() + 3000));
    expect(isRideOfferExpired(new Date(NOW.getTime() + 1000), NOW)).toBe(false);
    expect(isRideOfferExpired(NOW, NOW)).toBe(true);
    expect(isRideOfferExpired(null, NOW)).toBe(true);
    expect(isRideOfferExpired('not-a-date', NOW)).toBe(true);

    expect(resolveRideHeartbeatMaxAgeSeconds({})).toBe(45);
    expect(resolveRideHeartbeatMaxAgeSeconds({ RIDE_HEARTBEAT_MAX_AGE_SECONDS: '60' })).toBe(60);
    expect(resolveRideHeartbeatMaxAgeSeconds({ RIDE_HEARTBEAT_MAX_AGE_SECONDS: '1' })).toBe(5);
    expect(resolveRideHeartbeatMaxAgeSeconds({ RIDE_HEARTBEAT_MAX_AGE_SECONDS: '9999' })).toBe(300);
    expect(resolveRideHeartbeatMaxAgeSeconds({ RIDE_HEARTBEAT_MAX_AGE_SECONDS: 'bad' })).toBe(45);
  });

  it('builds deterministic upfront offer snapshots with paise-only earnings and slab preview', () => {
    const snapshot = buildRideOfferSnapshot({
      vehicleClass: 'cab_mini',
      pickup: { addressLabel: 'Gate 2, Hitech City' },
      drop: { locality: 'Jubilee Hills' },
      pickupDistanceKm: 1.256,
      roadKm: 6.004,
      estimatedDurationMin: 18,
      paymentMode: 'online',
      fareSubtotalPaise: 10000,
      platformFeeChargePaise: 300,
      pickupCompensationPaise: 1200,
      approximate: false,
      todayRideNumber: 1,
    });
    expect(snapshot).toMatchObject({
      vehicleClass: 'CAB_MINI',
      pickupAreaLabel: 'Gate 2, Hitech City',
      dropAreaLabel: 'Jubilee Hills',
      pickupDistanceKm: 1.26,
      pickupDistanceApproximate: true,
      roadKm: 6,
      tripDistanceKm: 6,
      estimatedDurationMin: 18,
      paymentMode: 'online',
      fareSubtotalPaise: 10000,
      grossFarePaise: 10000,
      platformFeeChargePaise: 300,
      pickupCompensationPaise: 1200,
      commissionBps: 1500,
      commissionPaise: 1500,
      netEarningsPaise: 8500,
      approximate: false,
      slabPreview: {
        rideNumberToday: 1,
        rateBps: 1500,
        commissionPaise: 1500,
        slabLabel: 'slab_1_1-10',
      },
    });
    expect(snapshot.slabPreview.slabs).toHaveLength(3);
    expect(snapshot.slabPreview.slabs.map((entry) => entry.rateBps)).toEqual([1500, 1200, 1000]);

    expect(buildRideOfferSnapshot({ vehicleClass: 'BIKE', fareSubtotalPaise: 5000, todayRideNumber: 15 })).toMatchObject({
      commissionPaise: 600,
      netEarningsPaise: 4400,
      paymentMode: 'online',
    });
    expect(buildRideOfferSnapshot({ vehicleClass: 'AUTO', fareSubtotalPaise: 5000, todayRideNumber: 25 })).toMatchObject({
      commissionPaise: 500,
      netEarningsPaise: 4500,
    });
    expect(() => buildRideOfferSnapshot({ vehicleClass: 'TRUCK' })).toThrow(/vehicleClass/);
  });

  it('scores and ranks candidates deterministically with penalties', () => {
    const weights = RIDE_DEFAULT_SCORING_WEIGHTS;
    expect(weights.proximity + weights.rating + weights.acceptanceRate + weights.priority + weights.experience + weights.idle).toBe(100);

    const near = scoreRideCandidate({
      pickupDistanceKm: 0.5,
      waveRadiusKm: 2,
      rating: 4.8,
      acceptanceRate: 90,
      completedJobs: 80,
      priorityDispatchWeight: 8,
      idleMinutes: 30,
    });
    const far = scoreRideCandidate({
      pickupDistanceKm: 1.8,
      waveRadiusKm: 2,
      rating: 4.8,
      acceptanceRate: 90,
      completedJobs: 80,
      priorityDispatchWeight: 8,
      idleMinutes: 30,
    });
    expect(near.score).toBeGreaterThan(far.score);
    expect(near.weightTotal).toBe(100);
    expect(Object.keys(near.weightedContributions)).toEqual(Object.keys(weights));

    const penalized = scoreRideCandidate({
      pickupDistanceKm: 0.5,
      waveRadiusKm: 2,
      rating: 4.8,
      acceptanceRate: 90,
      completedJobs: 80,
      priorityDispatchWeight: 8,
      idleMinutes: 30,
      staleLocation: true,
      recentCancellations: 2,
      activeWarnings: 1,
    });
    expect(penalized.penalty).toBe(20 + 6 + 2);
    expect(penalized.score).toBeLessThan(near.score);

    const ranked = rankRideCandidates(
      [
        { riderId: 'rider_b', distance: 1.8 },
        { riderId: 'rider_a', distance: 1.8 },
        { riderId: 'rider_c', distance: 0.2 },
      ],
      (candidate) => scoreRideCandidate({ pickupDistanceKm: candidate.distance, waveRadiusKm: 2, rating: 4.5 }),
    );
    expect(ranked[0].riderId).toBe('rider_c');
    expect(ranked.slice(1).map((entry) => entry.riderId)).toEqual(['rider_a', 'rider_b']);
    expect(normalizeRideDispatchActor({ role: 'ops', id: 'u1' })).toEqual({ role: 'ops', id: 'u1', type: 'ops' });
    expect(normalizeRideDispatchActor(undefined)).toEqual({ type: 'dispatch', role: 'system' });
  });
});
