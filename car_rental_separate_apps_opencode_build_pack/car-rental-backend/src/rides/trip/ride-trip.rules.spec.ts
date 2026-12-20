import { UnprocessableEntityException } from '@nestjs/common';
import {
  RIDE_ARRIVAL_REASON_CODES,
  evaluateRideArrival,
  evaluateRideWaitingCharge,
  extractRideGeoPoint,
  filterRideRealtimeEvents,
  haversineMeters,
  resolveRideArrivalPolicy,
} from './ride-trip.rules';
import {
  buildRideTrackingUrl,
  hashRideTrackingToken,
  resolveRideShareTtlSeconds,
  resolveRideTrackingSecret,
  signRideTrackingToken,
  verifyRideTrackingToken,
} from './ride-tracking.rules';

const NOW = new Date('2026-12-20T07:00:00.000Z');
const PICKUP = { lat: 17.44, lng: 78.44 };

function errorOf(fn: () => any): any {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

function responseOf(error: any): any {
  return error?.getResponse?.() ?? {};
}

describe('ride trip rules: geofence arrival, waiting, events (Phase 2.5)', () => {
  it('resolves arrival policy defaults/clamps and haversine/geo parsing', () => {
    expect(resolveRideArrivalPolicy({})).toEqual({ radiusM: 100, maxAccuracyM: 150, staleAfterSec: 60 });
    expect(
      resolveRideArrivalPolicy({
        RIDE_ARRIVAL_GEOFENCE_M: '10',
        RIDE_ARRIVAL_MAX_ACCURACY_M: '1000',
        RIDE_ARRIVAL_STALE_SECONDS: '1',
      }),
    ).toEqual({ radiusM: 25, maxAccuracyM: 500, staleAfterSec: 5 });
    expect(
      resolveRideArrivalPolicy({}, { geofenceRadiusM: 200, maxAccuracyM: 30, staleAfterSec: 30 }),
    ).toEqual({ radiusM: 100, maxAccuracyM: 30, staleAfterSec: 30 });

    expect(haversineMeters(PICKUP, PICKUP)).toBe(0);
    const movedNorth = haversineMeters(PICKUP, { lat: 17.4409, lng: 78.44 });
    expect(movedNorth).toBeGreaterThan(95);
    expect(movedNorth).toBeLessThan(105);
    expect(extractRideGeoPoint({ type: 'Point', coordinates: [78.44, 17.44] })).toEqual({
      lat: 17.44,
      lng: 78.44,
    });
    expect(extractRideGeoPoint({ lat: 100, lng: 0 })).toBeNull();
    expect(extractRideGeoPoint(null)).toBeNull();
  });

  it('accepts arrival within 100m with good accuracy and rejects out-of-geofence/stale/inaccurate/spoofed evidence', () => {
    const serverLocation = {
      lat: 17.4402,
      lng: 78.4402,
      lastLocationAt: new Date(NOW.getTime() - 5000),
    };
    const ok = evaluateRideArrival({
      stage: 'pickup',
      target: PICKUP,
      request: { lat: 17.4403, lng: 78.4402, accuracyM: 20, capturedAt: NOW.toISOString() },
      serverLocation,
      now: NOW,
      env: {},
    });
    expect(ok).toMatchObject({
      stage: 'pickup',
      verified: true,
      radiusM: 100,
      maxAccuracyM: 150,
      startedAt: NOW.toISOString(),
      request: { lat: 17.4403, lng: 78.4402, accuracyM: 20, capturedAt: NOW.toISOString() },
    });
    expect(ok.distanceM).toBeLessThan(100);
    expect(ok.serverDistanceM).toBeLessThan(100);
    expect(ok.serverLocationAt).toBe(new Date(NOW.getTime() - 5000).toISOString());

    const outside = errorOf(() =>
      evaluateRideArrival({
        stage: 'pickup',
        target: PICKUP,
        request: { lat: 17.442, lng: 78.44, accuracyM: 10 },
        now: NOW,
        env: {},
      }),
    );
    expect(outside).toBeInstanceOf(UnprocessableEntityException);
    expect(responseOf(outside)).toMatchObject({ code: RIDE_ARRIVAL_REASON_CODES.outsideGeofence });

    const inaccurate = errorOf(() =>
      evaluateRideArrival({
        stage: 'pickup',
        target: PICKUP,
        request: { lat: 17.4402, lng: 78.44, accuracyM: 200 },
        now: NOW,
        env: {},
      }),
    );
    expect(responseOf(inaccurate)).toMatchObject({ code: RIDE_ARRIVAL_REASON_CODES.accuracyTooLow });

    const stale = errorOf(() =>
      evaluateRideArrival({
        stage: 'pickup',
        target: PICKUP,
        request: {
          lat: 17.4402,
          lng: 78.44,
          accuracyM: 10,
          capturedAt: new Date(NOW.getTime() - 120_000),
        },
        now: NOW,
        env: {},
      }),
    );
    expect(responseOf(stale)).toMatchObject({ code: RIDE_ARRIVAL_REASON_CODES.locationStale });

    const spoofed = errorOf(() =>
      evaluateRideArrival({
        stage: 'pickup',
        target: PICKUP,
        request: { lat: 17.4402, lng: 78.44, accuracyM: 10 },
        serverLocation: { ...serverLocation, mockLocationFlagged: true },
        now: NOW,
        env: {},
      }),
    );
    expect(responseOf(spoofed)).toMatchObject({ code: RIDE_ARRIVAL_REASON_CODES.spoofed });

    const serverStale = errorOf(() =>
      evaluateRideArrival({
        stage: 'drop',
        target: PICKUP,
        request: { lat: 17.4402, lng: 78.44, accuracyM: 10 },
        serverLocation: { ...serverLocation, lastLocationAt: new Date(NOW.getTime() - 300_000) },
        now: NOW,
        env: {},
      }),
    );
    expect(responseOf(serverStale)).toMatchObject({ code: RIDE_ARRIVAL_REASON_CODES.locationStale });

    const serverOutside = errorOf(() =>
      evaluateRideArrival({
        stage: 'drop',
        target: PICKUP,
        request: { lat: 17.4402, lng: 78.44, accuracyM: 10 },
        serverLocation: { lat: 17.442, lng: 78.44, lastLocationAt: new Date(NOW.getTime() - 5000) },
        now: NOW,
        env: {},
      }),
    );
    expect(responseOf(serverOutside)).toMatchObject({ code: RIDE_ARRIVAL_REASON_CODES.outsideGeofence });

    const missingTarget = errorOf(() =>
      evaluateRideArrival({
        stage: 'pickup',
        target: null,
        request: { lat: 17.44, lng: 78.44 },
        now: NOW,
      }),
    );
    expect(responseOf(missingTarget)).toMatchObject({ code: RIDE_ARRIVAL_REASON_CODES.geofenceUnavailable });

    const missingLocation = errorOf(() =>
      evaluateRideArrival({ stage: 'pickup', target: PICKUP, request: {}, now: NOW }),
    );
    expect(responseOf(missingLocation)).toMatchObject({ code: RIDE_ARRIVAL_REASON_CODES.locationRequired });
  });

  it('computes waiting charges after grace with verified-arrival evidence only', () => {
    const unverified = errorOf(() =>
      evaluateRideWaitingCharge({
        arrivedAt: NOW,
        endedAt: new Date(NOW.getTime() + 600_000),
        arrivalVerified: false,
        rateCard: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
        now: NOW,
      }),
    );
    expect(unverified).toBeInstanceOf(UnprocessableEntityException);
    expect(responseOf(unverified)).toMatchObject({ code: 'RIDE_WAITING_NOT_VERIFIED' });

    const grace = evaluateRideWaitingCharge({
      arrivedAt: NOW,
      endedAt: new Date(NOW.getTime() + 300_000),
      arrivalVerified: true,
      rateCard: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
      now: NOW,
    });
    expect(grace).toMatchObject({
      arrivedAt: NOW.toISOString(),
      running: false,
      waitedSeconds: 300,
      waitedMinutes: 5,
      freeMinutes: 5,
      billableMinutes: 0,
      billablePaise: 0,
      perMinutePaise: 100,
      graceEndsAt: new Date(NOW.getTime() + 300_000).toISOString(),
    });

    const overByOneSecond = evaluateRideWaitingCharge({
      arrivedAt: NOW,
      endedAt: new Date(NOW.getTime() + 301_000),
      arrivalVerified: true,
      rateCard: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
      now: NOW,
    });
    expect(overByOneSecond).toMatchObject({ waitedMinutes: 6, billableMinutes: 1, billablePaise: 100 });

    const sevenMinutes = evaluateRideWaitingCharge({
      arrivedAt: NOW,
      endedAt: new Date(NOW.getTime() + 420_000),
      arrivalVerified: true,
      rateCard: { waitingFreeMinutes: 5, waitingPerMinPaise: 150 },
      now: NOW,
    });
    expect(sevenMinutes).toMatchObject({
      waitedSeconds: 420,
      waitedMinutes: 7,
      billableMinutes: 2,
      billablePaise: 300,
    });

    const custom = evaluateRideWaitingCharge({
      arrivedAt: NOW,
      endedAt: new Date(NOW.getTime() + 750_000),
      arrivalVerified: true,
      rateCard: { waitingFreeMinutes: 3, waitingPerMinPaise: 250 },
      now: NOW,
    });
    expect(custom).toMatchObject({ waitedMinutes: 13, freeMinutes: 3, billableMinutes: 10, billablePaise: 2500 });

    const running = evaluateRideWaitingCharge({
      arrivedAt: NOW,
      arrivalVerified: true,
      rateCard: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
      now: new Date(NOW.getTime() + 360_000),
    });
    expect(running).toMatchObject({
      running: true,
      endedAt: null,
      computedAt: new Date(NOW.getTime() + 360_000).toISOString(),
      waitedSeconds: 360,
      waitedMinutes: 6,
      billableMinutes: 1,
      billablePaise: 100,
    });

    const missingArrival = evaluateRideWaitingCharge({
      arrivedAt: null,
      endedAt: new Date(NOW.getTime() + 600_000),
      arrivalVerified: true,
      rateCard: { waitingFreeMinutes: 5, waitingPerMinPaise: 100 },
      now: NOW,
    });
    expect(missingArrival).toMatchObject({
      arrivedAt: null,
      waitedSeconds: 0,
      billableMinutes: 0,
      billablePaise: 0,
      graceEndsAt: null,
    });
  });

  it('filters ride realtime events after lastSeq with pagination', () => {
    const events = [
      { seq: 1, rideId: 'rd_1', type: 'ride.created' },
      { seq: 3, rideId: 'rd_1', type: 'ride.state_changed' },
      { seq: 2, rideId: 'rd_1', type: 'ride.state_changed' },
    ];
    const all = filterRideRealtimeEvents({ events, lastSeq: 0, maxSeq: 3 });
    expect(all.events.map((event) => event.seq)).toEqual([1, 2, 3]);
    expect(all.nextSeq).toBe(3);
    expect(all.hasMore).toBe(false);

    const afterOne = filterRideRealtimeEvents({ events, lastSeq: 1, maxSeq: 3 });
    expect(afterOne.events.map((event) => event.seq)).toEqual([2, 3]);
    expect(afterOne.nextSeq).toBe(3);

    const page = filterRideRealtimeEvents({ events, lastSeq: 0, limit: 2, maxSeq: 3 });
    expect(page.events.map((event) => event.seq)).toEqual([1, 2]);
    expect(page.nextSeq).toBe(2);
    expect(page.hasMore).toBe(true);

    const none = filterRideRealtimeEvents({ events, lastSeq: 3, maxSeq: 3 });
    expect(none.events).toEqual([]);
    expect(none.nextSeq).toBe(3);
    expect(none.hasMore).toBe(false);
  });

  it('signs, hashes and verifies expiring ride tracking tokens', () => {
    const env = { RIDE_QUOTE_SECRET: 'tracking-test-secret' };
    expect(resolveRideTrackingSecret(env)).toBe('tracking-test-secret');
    expect(resolveRideTrackingSecret({})).toBe('dev-rides-tracking-secret');
    expect(() => resolveRideTrackingSecret({ NODE_ENV: 'production' })).toThrow();
    expect(resolveRideShareTtlSeconds({})).toBe(4 * 3600);
    expect(resolveRideShareTtlSeconds({ RIDE_SHARE_TTL_SECONDS: '10' })).toBe(300);
    expect(resolveRideShareTtlSeconds({ RIDE_SHARE_TTL_SECONDS: '9999999' })).toBe(7 * 24 * 3600);
    expect(resolveRideShareTtlSeconds({}, 600)).toBe(600);

    const expiresAt = new Date(NOW.getTime() + 3600_000);
    const token = signRideTrackingToken(
      { rideId: 'rd_1', companyId: 'comp_a', issuedAt: NOW, expiresAt },
      env,
    );
    expect(token.split('.')).toHaveLength(2);
    expect(hashRideTrackingToken(token)).toMatch(/^[a-f0-9]{64}$/);
    expect(hashRideTrackingToken(token)).not.toBe(token);
    const payload = verifyRideTrackingToken(token, { now: NOW, env });
    expect(payload).toEqual({
      v: 1,
      rideId: 'rd_1',
      companyId: 'comp_a',
      iat: NOW.getTime(),
      exp: expiresAt.getTime(),
    });
    expect(errorOf(() => verifyRideTrackingToken(token, { now: expiresAt, env }))).toBeTruthy();
    expect(
      responseOf(errorOf(() => verifyRideTrackingToken(token, { now: expiresAt, env }))),
    ).toMatchObject({ code: 'RIDE_TRACKING_TOKEN_EXPIRED' });
    expect(
      responseOf(errorOf(() => verifyRideTrackingToken(`${token}x`, { now: NOW, env }))),
    ).toMatchObject({ code: 'RIDE_TRACKING_TOKEN_INVALID' });
    expect(
      responseOf(errorOf(() => verifyRideTrackingToken('bad-token', { now: NOW, env }))),
    ).toMatchObject({ code: 'RIDE_TRACKING_TOKEN_INVALID' });
    expect(buildRideTrackingUrl(token, env)).toBe(
      `http://localhost:5174/rides/track/${encodeURIComponent(token)}`,
    );
    expect(buildRideTrackingUrl(token, { RIDE_TRACKING_BASE_URL: 'https://app.example/' })).toBe(
      `https://app.example/rides/track/${encodeURIComponent(token)}`,
    );
  });
});
