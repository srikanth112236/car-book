import {
  evaluateRideDriverStall,
  resolveRideLifecyclePolicy,
  resolveRideLifecycleTickIntervalMs,
  resolveRideRematchOnDriverCancel,
  resolveRideRewaveOnDecline,
  resolveRideRewaveOnExpiry,
  resolveRideStallRematchPolicy,
} from './ride-lifecycle.rules';

const NOW = new Date('2026-12-20T06:30:00.000Z');

function secondsAgo(seconds: number): string {
  return new Date(NOW.getTime() - seconds * 1000).toISOString();
}

describe('ride lifecycle policy + stall rules (Phase 2.4)', () => {
  it('resolves lifecycle policy defaults, env overrides and clamps', () => {
    expect(resolveRideLifecyclePolicy({})).toEqual({
      stallRematch: { enabled: true, thresholdSeconds: 180, locationFreshSeconds: 45, maxRematches: 2 },
      rematchOnDriverCancel: true,
      rewaveOnDecline: true,
      rewaveOnExpiry: true,
      tickIntervalMs: 5000,
    });
    expect(
      resolveRideLifecyclePolicy({
        RIDE_STALL_REMATCH_ENABLED: 'false',
        RIDE_STALL_REMATCH_SECONDS: '1',
        RIDE_STALL_LOCATION_FRESH_SECONDS: '9999',
        RIDE_MAX_SILENT_REMATCHES: '99',
        RIDE_REMATCH_ON_DRIVER_CANCEL: 'off',
        RIDE_REWAVE_ON_DECLINE: '0',
        RIDE_REWAVE_ON_EXPIRY: 'no',
        RIDE_LIFECYCLE_TICK_INTERVAL_MS: '10',
      }),
    ).toEqual({
      stallRematch: { enabled: false, thresholdSeconds: 30, locationFreshSeconds: 300, maxRematches: 10 },
      rematchOnDriverCancel: false,
      rewaveOnDecline: false,
      rewaveOnExpiry: false,
      tickIntervalMs: 1000,
    });
    expect(resolveRideStallRematchPolicy({ RIDE_STALL_REMATCH_SECONDS: '99999' }).thresholdSeconds).toBe(3600);
    expect(resolveRideStallRematchPolicy({ RIDE_STALL_REMATCH_ENABLED: 'maybe' }).enabled).toBe(true);
    expect(resolveRideRematchOnDriverCancel({ RIDE_REMATCH_ON_DRIVER_CANCEL: 'yes' })).toBe(true);
    expect(resolveRideRewaveOnDecline({ RIDE_REWAVE_ON_DECLINE: 'false' })).toBe(false);
    expect(resolveRideRewaveOnExpiry({ RIDE_REWAVE_ON_EXPIRY: 'false' })).toBe(false);
    expect(resolveRideLifecycleTickIntervalMs({ RIDE_LIFECYCLE_TICK_INTERVAL_MS: '999999' })).toBe(60000);
  });

  it('detects stalled pre-pickup drivers from elapsed time + stale/non-moving GPS evidence', () => {
    const basePolicy = resolveRideStallRematchPolicy({ RIDE_STALL_REMATCH_SECONDS: '60' });
    expect(
      evaluateRideDriverStall({
        status: 'driver_assigned',
        assignedAt: secondsAgo(120),
        driverLocation: { capturedAt: secondsAgo(60), stale: true },
        now: NOW,
        policy: basePolicy,
      }),
    ).toMatchObject({
      stalled: true,
      reason: 'LOCATION_STALE',
      elapsedSeconds: 120,
      thresholdSeconds: 60,
    });

    expect(
      evaluateRideDriverStall({
        status: 'en_route_pickup',
        assignedAt: secondsAgo(120),
        driverLocation: { capturedAt: secondsAgo(10), movingTowardPickup: true },
        now: NOW,
        policy: basePolicy,
      }),
    ).toMatchObject({ stalled: false, reason: 'DRIVER_MOVING' });

    expect(
      evaluateRideDriverStall({
        status: 'en_route_pickup',
        assignedAt: secondsAgo(120),
        driverLocation: { capturedAt: secondsAgo(10), movingTowardPickup: false },
        now: NOW,
        policy: basePolicy,
      }),
    ).toMatchObject({ stalled: true, reason: 'DRIVER_NOT_MOVING' });

    expect(
      evaluateRideDriverStall({
        status: 'driver_assigned',
        assignedAt: secondsAgo(120),
        driverLocation: { capturedAt: secondsAgo(90) },
        now: NOW,
        policy: basePolicy,
      }),
    ).toMatchObject({ stalled: true, reason: 'LOCATION_STALE' });

    expect(
      evaluateRideDriverStall({
        status: 'driver_assigned',
        assignedAt: secondsAgo(120),
        driverLocation: null,
        now: NOW,
        policy: basePolicy,
      }),
    ).toMatchObject({ stalled: true, reason: 'LOCATION_STALE' });

    expect(
      evaluateRideDriverStall({
        status: 'driver_assigned',
        assignedAt: secondsAgo(30),
        driverLocation: null,
        now: NOW,
        policy: basePolicy,
      }),
    ).toMatchObject({ stalled: false, reason: 'TOO_EARLY' });

    expect(
      evaluateRideDriverStall({
        status: 'arrived_pickup',
        assignedAt: secondsAgo(300),
        driverLocation: null,
        now: NOW,
        policy: basePolicy,
      }),
    ).toMatchObject({ stalled: false, reason: 'NOT_PRE_PICKUP' });

    expect(
      evaluateRideDriverStall({
        status: 'driver_assigned',
        assignedAt: undefined,
        now: NOW,
        policy: basePolicy,
      }),
    ).toMatchObject({ stalled: false, reason: 'ASSIGNED_TIME_MISSING' });

    expect(
      evaluateRideDriverStall({
        status: 'driver_assigned',
        assignedAt: secondsAgo(300),
        silentRematchCount: 2,
        driverLocation: null,
        now: NOW,
        policy: basePolicy,
      }),
    ).toMatchObject({ stalled: false, reason: 'MAX_REMATCHES_REACHED' });

    expect(
      evaluateRideDriverStall({
        status: 'driver_assigned',
        assignedAt: secondsAgo(300),
        driverLocation: null,
        now: NOW,
        env: { RIDE_STALL_REMATCH_ENABLED: 'false' },
      }),
    ).toMatchObject({ stalled: false, reason: 'DISABLED' });
  });
});
