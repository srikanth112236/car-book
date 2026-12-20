import {
  buildPickupArrivalEvidenceSnapshot,
  buildRideDriverMovementEvidence,
  evaluateRideCancellationWaitingEvidence,
  resolveRideMovementEvidencePolicy,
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
});
