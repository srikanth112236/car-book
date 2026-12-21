import {
  evaluateRidePickupCompensationEvidence,
  inspectRidePickupCompensationBaseline,
  resolveRidePickupCompensationPolicy,
  resolveVerifiedRidePickupCompensation,
} from './ride-pickup-compensation.rules';

const NOW = new Date('2026-12-21T07:00:00.000Z');
const PICKUP = { lat: 17.44, lng: 78.44 };
const BASELINE = { lat: 17.45, lng: 78.45, accuracyM: 15, capturedAt: NOW.toISOString() };
const RATE_CARD = { freePickupKm: 2, pickupPerKmPaise: 300 };
const ROUTE = {
  distanceKm: 4.5,
  approximate: false,
  source: 'provider-road',
  provider: 'test-route',
  basis: 'provider-road',
  straightLineKm: 3.2,
};

function baseInput(overrides: Record<string, any> = {}) {
  return {
    pickup: PICKUP,
    startLocation: BASELINE,
    availability: {
      lat: BASELINE.lat,
      lng: BASELINE.lng,
      accuracyM: BASELINE.accuracyM,
      lastLocationAt: NOW,
      stale: false,
      mockLocationFlagged: false,
    },
    route: ROUTE,
    zoneFallbackAllowed: false,
    rateCard: RATE_CARD,
    now: NOW,
    env: {},
    ...overrides,
  };
}

describe('dead-mile pickup compensation evidence rules (Phase 6.4)', () => {
  it('computes compensation only beyond free pickup km from a verified routed road distance', () => {
    const evidence = evaluateRidePickupCompensationEvidence(baseInput());
    expect(evidence).toMatchObject({
      version: 1,
      verified: true,
      pickupRoadKm: 4.5,
      freePickupKm: 2,
      chargeableKm: 2.5,
      perKmPaise: 300,
      compensationPaise: 750,
      currency: 'INR',
      source: 'provider-road',
      approximate: false,
      zoneFallbackAllowed: false,
      basis: 'provider-road',
      provider: 'test-route',
      baseline: { lat: 17.45, lng: 78.45, capturedAt: NOW.toISOString(), accuracyM: 15 },
      pickup: { lat: 17.44, lng: 78.44 },
    });
    expect(evidence.reason).toBeUndefined();

    const within = evaluateRidePickupCompensationEvidence(
      baseInput({ route: { ...ROUTE, distanceKm: 1.8 } }),
    );
    expect(within).toMatchObject({
      verified: true,
      chargeableKm: 0,
      compensationPaise: 0,
      pickupRoadKm: 1.8,
    });

    const noRate = evaluateRidePickupCompensationEvidence(
      baseInput({ rateCard: { freePickupKm: 2, pickupPerKmPaise: 0 } }),
    );
    expect(noRate).toMatchObject({ verified: true, compensationPaise: 0 });
  });

  it('fails closed on missing, stale, spoofed and low-accuracy baseline location', () => {
    expect(
      evaluateRidePickupCompensationEvidence(baseInput({ pickup: null })),
    ).toMatchObject({ verified: false, compensationPaise: 0, reason: 'PICKUP_COORDINATES_MISSING' });
    expect(
      evaluateRidePickupCompensationEvidence(
        baseInput({ startLocation: null, availability: { lastLocationAt: NOW } }),
      ),
    ).toMatchObject({ verified: false, compensationPaise: 0, reason: 'BASELINE_LOCATION_MISSING' });

    const staleNow = new Date(NOW.getTime() + 600_000);
    expect(
      evaluateRidePickupCompensationEvidence(baseInput({ now: staleNow })),
    ).toMatchObject({ verified: false, compensationPaise: 0, reason: 'LOCATION_STALE' });
    expect(
      evaluateRidePickupCompensationEvidence(
        baseInput({ availability: { ...baseInput().availability, stale: true } }),
      ),
    ).toMatchObject({ verified: false, compensationPaise: 0, reason: 'LOCATION_STALE' });
    expect(
      evaluateRidePickupCompensationEvidence(
        baseInput({ availability: { ...baseInput().availability, mockLocationFlagged: true } }),
      ),
    ).toMatchObject({ verified: false, compensationPaise: 0, reason: 'LOCATION_SPOOFED' });
    expect(
      inspectRidePickupCompensationBaseline({
        pickup: PICKUP,
        startLocation: { ...BASELINE, accuracyM: 900 },
        availability: null,
        now: NOW,
        env: {},
      }),
    ).toMatchObject({ ok: false, reason: 'LOCATION_ACCURACY_TOO_LOW' });
    expect(
      evaluateRidePickupCompensationEvidence(
        baseInput({ startLocation: { ...BASELINE, capturedAt: null }, availability: { lat: 17.45, lng: 78.45 } }),
      ),
    ).toMatchObject({ verified: false, reason: 'LOCATION_CAPTURED_AT_MISSING' });
  });

  it('fails closed on unavailable/invalid/approximate-disallowed/excessive routes', () => {
    expect(evaluateRidePickupCompensationEvidence(baseInput({ route: null }))).toMatchObject({
      verified: false,
      compensationPaise: 0,
      reason: 'PICKUP_ROUTE_UNAVAILABLE',
    });
    expect(
      evaluateRidePickupCompensationEvidence(
        baseInput({ route: null, routeErrorReason: 'PICKUP_ROUTE_UNAVAILABLE' }),
      ),
    ).toMatchObject({ verified: false, reason: 'PICKUP_ROUTE_UNAVAILABLE' });
    expect(
      evaluateRidePickupCompensationEvidence(baseInput({ route: { ...ROUTE, distanceKm: -1 } })),
    ).toMatchObject({ verified: false, reason: 'PICKUP_ROUTE_INVALID' });
    expect(
      evaluateRidePickupCompensationEvidence(baseInput({ route: { ...ROUTE, distanceKm: NaN } })),
    ).toMatchObject({ verified: false, reason: 'PICKUP_ROUTE_INVALID' });

    expect(
      evaluateRidePickupCompensationEvidence(
        baseInput({ route: { ...ROUTE, approximate: true }, zoneFallbackAllowed: false }),
      ),
    ).toMatchObject({
      verified: false,
      compensationPaise: 0,
      reason: 'PICKUP_ROUTE_APPROXIMATE_NOT_ALLOWED',
      approximate: true,
    });
    expect(
      evaluateRidePickupCompensationEvidence(
        baseInput({ route: { ...ROUTE, approximate: true }, zoneFallbackAllowed: true }),
      ),
    ).toMatchObject({
      verified: true,
      approximate: true,
      zoneFallbackAllowed: true,
      compensationPaise: 750,
    });
    expect(
      evaluateRidePickupCompensationEvidence(
        baseInput({ route: { ...ROUTE, distanceKm: 150 }, env: { RIDE_PICKUP_COMPENSATION_MAX_KM: '100' } }),
      ),
    ).toMatchObject({ verified: false, reason: 'PICKUP_DISTANCE_EXCEEDS_LIMIT' });
  });

  it('re-derives payable compensation from persisted evidence and rejects tampering', () => {
    const evidence = evaluateRidePickupCompensationEvidence(baseInput());
    const ride = { rateCardSnapshot: RATE_CARD, pickupCompensation: { ...evidence, compensationPaise: 99_999 } };
    expect(resolveVerifiedRidePickupCompensation({ ride })).toMatchObject({
      verified: true,
      pickupRoadKm: 4.5,
      chargeableKm: 2.5,
      compensationPaise: 750,
    });

    expect(
      resolveVerifiedRidePickupCompensation({
        ride: { rateCardSnapshot: RATE_CARD, pickupCompensation: { ...evidence, verified: false } },
      }),
    ).toMatchObject({ verified: false, compensationPaise: 0, reason: 'PICKUP_EVIDENCE_UNVERIFIED' });
    expect(
      resolveVerifiedRidePickupCompensation({
        ride: {
          rateCardSnapshot: RATE_CARD,
          pickupCompensation: { ...evidence, approximate: true, zoneFallbackAllowed: false },
        },
      }),
    ).toMatchObject({ verified: false, compensationPaise: 0, reason: 'PICKUP_ROUTE_APPROXIMATE_NOT_ALLOWED' });
    expect(
      resolveVerifiedRidePickupCompensation({
        ride: { rateCardSnapshot: RATE_CARD, pickupCompensation: { ...evidence, baseline: null } },
      }),
    ).toMatchObject({ verified: false, compensationPaise: 0, reason: 'PICKUP_EVIDENCE_INVALID' });
    expect(
      resolveVerifiedRidePickupCompensation({
        ride: { rateCardSnapshot: RATE_CARD, pickupCompensation: { ...evidence, pickupRoadKm: -2 } },
      }),
    ).toMatchObject({ verified: false, compensationPaise: 0, reason: 'PICKUP_DISTANCE_INVALID' });
    expect(
      resolveVerifiedRidePickupCompensation({ ride: { rateCardSnapshot: RATE_CARD } }),
    ).toMatchObject({ verified: false, compensationPaise: 0, reason: 'PICKUP_EVIDENCE_MISSING' });
  });

  it('clamps evidence age and max distance policy from env', () => {
    expect(resolveRidePickupCompensationPolicy({})).toEqual({
      maxEvidenceAgeSec: 300,
      maxPickupRoadKm: 100,
    });
    expect(
      resolveRidePickupCompensationPolicy({
        RIDE_PICKUP_EVIDENCE_MAX_AGE_SECONDS: '5',
        RIDE_PICKUP_COMPENSATION_MAX_KM: '9999',
      }),
    ).toEqual({ maxEvidenceAgeSec: 30, maxPickupRoadKm: 500 });
    expect(
      resolveRidePickupCompensationPolicy({
        RIDE_PICKUP_EVIDENCE_MAX_AGE_SECONDS: 'not-a-number',
        RIDE_PICKUP_COMPENSATION_MAX_KM: '0',
      }),
    ).toEqual({ maxEvidenceAgeSec: 300, maxPickupRoadKm: 1 });
  });
});
