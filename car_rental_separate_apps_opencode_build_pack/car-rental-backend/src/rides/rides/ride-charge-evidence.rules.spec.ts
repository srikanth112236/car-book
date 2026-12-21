import {
  bearingDegreesBetween,
  buildPickupArrivalEvidenceSnapshot,
  buildRideDriverMovementEvidence,
  evaluateRideCancellationWaitingEvidence,
  headingDeltaDegrees,
  normalizeRideHeadingDegrees,
  resolveRideMovementEvidencePolicy,
  resolveRideWrongWayEvidencePolicy,
} from './ride-charge-evidence.rules';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const PICKUP = { lat: 17.44, lng: 78.44 };

function ride(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    pickup: PICKUP,
    status: 'en_route_pickup',
    assignedAt: new Date(NOW.getTime() - 5 * 60000),
    assignment: {
      assignmentId: 'asg_1',
      riderId: 'rider_1',
      startLocation: { lat: 17.45, lng: 78.45, capturedAt: new Date(NOW.getTime() - 5 * 60000).toISOString() },
    },
    ...overrides,
  };
}

function availability(overrides: Record<string, any> = {}) {
  return {
    riderId: 'rider_1',
    companyId: 'comp_a',
    status: 'BUSY',
    lat: 17.45,
    lng: 78.45,
    accuracyM: 20,
    lastLocationAt: NOW,
    lastHeartbeatAt: NOW,
    stale: false,
    mockLocationFlagged: false,
    ...overrides,
  };
}

describe('ride cancellation evidence rules (Phase 3.5)', () => {
  it('resolves movement policy env clamps and preserves explicit evidence', () => {
    expect(resolveRideMovementEvidencePolicy({})).toEqual({ toleranceM: 25, maxAgeSeconds: 300 });
    expect(resolveRideMovementEvidencePolicy({ RIDE_MOVEMENT_TOLERANCE_M: '1' }).toleranceM).toBe(5);
    expect(resolveRideMovementEvidencePolicy({ RIDE_MOVEMENT_TOLERANCE_M: '999' }).toleranceM).toBe(200);
    expect(resolveRideMovementEvidencePolicy({ RIDE_MOVEMENT_EVIDENCE_MAX_AGE_SECONDS: '1' }).maxAgeSeconds).toBe(30);
    expect(resolveRideMovementEvidencePolicy({ RIDE_MOVEMENT_EVIDENCE_MAX_AGE_SECONDS: '99999' }).maxAgeSeconds).toBe(1800);
    const explicit = buildRideDriverMovementEvidence({
      ride: ride(),
      availability: null,
      now: NOW,
      explicitMovement: {
        tracked: true,
        movedTowardPickup: false,
        movingAway: true,
        stationaryMinutes: 4,
        source: 'ops_override',
        baselineDistanceM: 1200,
        currentDistanceM: 1300,
      },
    });
    expect(explicit).toMatchObject({
      capturedAt: NOW.toISOString(),
      tracked: true,
      source: 'ops_override',
      movedTowardPickup: false,
      movingAway: true,
      stationaryMinutes: 4,
      sufficientEvidence: true,
      reason: 'MOVING_AWAY',
      distanceDeltaM: -100,
    });
  });

  it('derives stationary/moving-away/moved-toward evidence only from baseline + fresh server location', () => {
    const stationary = buildRideDriverMovementEvidence({ ride: ride(), availability: availability(), now: NOW });
    expect(stationary).toMatchObject({
      tracked: true,
      source: 'assignment_baseline_availability_current',
      movedTowardPickup: false,
      movingAway: false,
      sufficientEvidence: true,
      reason: 'STATIONARY_OR_UNCHANGED',
    });
    expect(stationary.stationaryMinutes).toBeCloseTo(5, 1);
    expect(stationary.baseline?.distanceToPickupM).toBeGreaterThan(1000);
    expect(stationary.current?.distanceToPickupM).toBeGreaterThan(1000);
    expect(Math.abs(stationary.distanceDeltaM ?? 0)).toBeLessThan(1);

    // Current position farther from pickup than baseline -> moving away.
    const movingAway = buildRideDriverMovementEvidence({
      ride: ride(),
      availability: availability({ lat: 17.47, lng: 78.47 }),
      now: NOW,
    });
    expect(movingAway).toMatchObject({ tracked: true, movingAway: true, movedTowardPickup: false, stationaryMinutes: 0 });
    expect(movingAway.distanceDeltaM).toBeLessThan(0);
    expect(movingAway.reason).toBe('MOVING_AWAY');

    // Current position closer to pickup than baseline -> moved toward.
    const movedToward = buildRideDriverMovementEvidence({
      ride: ride(),
      availability: availability({ lat: 17.441, lng: 78.441 }),
      now: NOW,
    });
    expect(movedToward).toMatchObject({ tracked: true, movedTowardPickup: true, movingAway: false, stationaryMinutes: 0 });
    expect(movedToward.distanceDeltaM).toBeGreaterThan(0);
    expect(movedToward.reason).toBe('MOVED_TOWARD_PICKUP');
  });

  it('returns insufficient evidence (never waives) for missing baseline, stale, mocked or missing location', () => {
    const noBaseline = buildRideDriverMovementEvidence({
      ride: ride({ assignment: { assignmentId: 'asg_1', riderId: 'rider_1' } }),
      availability: availability(),
      now: NOW,
    });
    expect(noBaseline).toMatchObject({ tracked: false, sufficientEvidence: false, reason: 'BASELINE_LOCATION_MISSING' });

    const stale = buildRideDriverMovementEvidence({
      ride: ride(),
      availability: availability({ stale: true }),
      now: NOW,
    });
    expect(stale).toMatchObject({ tracked: false, reason: 'LOCATION_STALE' });

    const oldPing = buildRideDriverMovementEvidence({
      ride: ride(),
      availability: availability({ lastLocationAt: new Date(NOW.getTime() - 10 * 60000), lastHeartbeatAt: NOW }),
      now: NOW,
    });
    expect(oldPing).toMatchObject({ tracked: false, reason: 'LOCATION_STALE' });

    const mocked = buildRideDriverMovementEvidence({
      ride: ride(),
      availability: availability({ mockLocationFlagged: true }),
      now: NOW,
    });
    expect(mocked).toMatchObject({ tracked: false, reason: 'LOCATION_SPOOFED' });

    const noCoords = buildRideDriverMovementEvidence({
      ride: ride(),
      availability: availability({ lat: undefined, lng: undefined }),
      now: NOW,
    });
    expect(noCoords).toMatchObject({ tracked: false, reason: 'DRIVER_LOCATION_MISSING' });

    const noAvailability = buildRideDriverMovementEvidence({ ride: ride(), availability: null, now: NOW });
    expect(noAvailability).toMatchObject({ tracked: false, reason: 'DRIVER_LOCATION_MISSING' });
  });

  it('builds sanitized pickup-arrival and waiting-charge evidence snapshots', () => {
    const arrived = ride({
      arrivedPickupAt: new Date(NOW.getTime() - 10 * 60000),
      arrival: {
        pickup: {
          verified: true,
          startedAt: new Date(NOW.getTime() - 10 * 60000).toISOString(),
          distanceM: 23.4,
          radiusM: 100,
          maxAccuracyM: 150,
          request: { lat: 17.4403, lng: 78.4402, accuracyM: 20, capturedAt: new Date(NOW.getTime() - 10 * 60000).toISOString() },
          serverDistanceM: 30,
        },
      },
      rateCardSnapshot: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
    });
    expect(buildPickupArrivalEvidenceSnapshot(arrived)).toMatchObject({
      verified: true,
      present: true,
      arrivedAt: new Date(NOW.getTime() - 10 * 60000).toISOString(),
      distanceM: 23.4,
      radiusM: 100,
      maxAccuracyM: 150,
      request: { lat: 17.4403, lng: 78.4402, accuracyM: 20 },
      serverDistanceM: 30,
    });
    expect(buildPickupArrivalEvidenceSnapshot(ride())).toEqual({ verified: false, present: false });

    const waiting = evaluateRideCancellationWaitingEvidence(arrived, NOW);
    expect(waiting.snapshot).toMatchObject({
      arrivalVerified: true,
      waitedMinutes: 10,
      freeMinutes: 5,
      billableMinutes: 5,
      perMinutePaise: 100,
      billablePaise: 500,
      running: false,
    });
    expect(waiting.waiting?.billablePaise).toBe(500);

    const unverified = evaluateRideCancellationWaitingEvidence(
      ride({ arrivedPickupAt: NOW, arrival: {}, waiting: { freeMinutes: 5, perMinutePaise: 100 } }),
      NOW,
    );
    expect(unverified.snapshot).toMatchObject({
      arrivalVerified: false,
      billablePaise: 0,
      reason: 'ARRIVAL_NOT_VERIFIED',
    });
  });

  it('derives wrong-way GPS evidence from heading vs bearing to pickup and respects policy thresholds', () => {
    expect(normalizeRideHeadingDegrees(-90)).toBe(270);
    expect(normalizeRideHeadingDegrees(450)).toBe(90);
    expect(normalizeRideHeadingDegrees('bad')).toBeNull();
    expect(headingDeltaDegrees(90, 270)).toBe(180);
    expect(headingDeltaDegrees(350, 10)).toBe(20);
    expect(
      resolveRideWrongWayEvidencePolicy({
        enabled: false,
        headingThresholdDegrees: 45,
        minSpeedKmh: -5,
      }),
    ).toEqual({ enabled: false, headingThresholdDegrees: 60, minSpeedKmh: 0 });

    // Pickup is north of current point -> bearing ~0deg. Heading 180deg is opposite.
    const pickup = { lat: 17.5, lng: 78.44 };
    const current = { lat: 17.44, lng: 78.44 };
    const bearing = bearingDegreesBetween(current, pickup)!;
    expect(bearing).toBeGreaterThanOrEqual(0);
    expect(bearing).toBeLessThan(5);

    const wrongWay = buildRideDriverMovementEvidence({
      ride: ride({ pickup }),
      availability: availability({
        lat: 17.44,
        lng: 78.44,
        headingDegrees: 180,
        speedKmh: 20,
      }),
      now: NOW,
    });
    expect(wrongWay).toMatchObject({
      tracked: true,
      wrongWay: true,
      headingDegrees: 180,
      speedKmh: 20,
      sufficientEvidence: true,
      reason: 'WRONG_WAY',
      wrongWayWaiverEnabled: true,
      wrongWayHeadingThresholdDegrees: 120,
    });
    expect(wrongWay.bearingToPickupDegrees).toBeCloseTo(bearing, 0);
    expect(wrongWay.headingDeltaDegrees).toBeGreaterThanOrEqual(170);

    // Slow/stationary driver with heading is not treated as wrong-way when not moving away.
    const slow = buildRideDriverMovementEvidence({
      ride: ride({ pickup }),
      availability: availability({
        lat: 17.44,
        lng: 78.44,
        headingDegrees: 180,
        speedKmh: 1,
      }),
      now: NOW,
    });
    expect(slow.wrongWay).toBe(false);
    expect(slow.reason).not.toBe('WRONG_WAY');

    // Heading aligned toward pickup is not wrong-way.
    const aligned = buildRideDriverMovementEvidence({
      ride: ride({ pickup }),
      availability: availability({
        lat: 17.44,
        lng: 78.44,
        headingDegrees: 0,
        speedKmh: 20,
      }),
      now: NOW,
    });
    expect(aligned.wrongWay).toBe(false);

    // Zone threshold + disabled flag are honored.
    const strict = buildRideDriverMovementEvidence({
      ride: ride({ pickup }),
      availability: availability({
        lat: 17.44,
        lng: 78.44,
        headingDegrees: 100,
        speedKmh: 20,
      }),
      wrongWayPolicy: { headingThresholdDegrees: 90, minSpeedKmh: 5 },
      now: NOW,
    });
    expect(strict.wrongWay).toBe(true);
    const disabled = buildRideDriverMovementEvidence({
      ride: ride({ pickup }),
      availability: availability({
        lat: 17.44,
        lng: 78.44,
        headingDegrees: 180,
        speedKmh: 20,
      }),
      wrongWayPolicy: { enabled: false },
      now: NOW,
    });
    expect(disabled).toMatchObject({
      wrongWay: false,
      wrongWayWaiverEnabled: false,
    });
    expect(disabled.reason).not.toBe('WRONG_WAY');

    const explicit = buildRideDriverMovementEvidence({
      ride: ride(),
      availability: null,
      explicitMovement: {
        tracked: true,
        movingAway: false,
        wrongWay: true,
        headingDegrees: 270,
        bearingToPickupDegrees: 90,
        speedKmh: 18,
      },
      now: NOW,
    });
    expect(explicit).toMatchObject({
      wrongWay: true,
      sufficientEvidence: true,
      reason: 'WRONG_WAY',
      headingDegrees: 270,
      bearingToPickupDegrees: 90,
      headingDeltaDegrees: 180,
      speedKmh: 18,
    });
  });
});
