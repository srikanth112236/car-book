import { BadRequestException } from '@nestjs/common';
import {
  applyRideRatingAggregate,
  buildRideSosLocationSnapshot,
  evaluateRideSosStatusUpdate,
  normalizeRideRatingInput,
  normalizeRideSmoothDriverSignals,
  normalizeRideSosRequest,
  resolveRideSosLocationShareMinutes,
} from './ride-safety.rules';
import {
  RIDE_PREFERENCES_DISCLOSURE,
  defaultRidePreferences,
  deriveRidePreferenceTags,
  normalizeRidePreferencesUpdate,
} from './ride-preferences.rules';

const NOW = new Date('2026-12-21T07:00:00.000Z');

describe('ride SOS, rating and smooth-signal rules (Phase 6.5)', () => {
  it('normalizes SOS requests and builds honest location snapshots', () => {
    expect(normalizeRideSosRequest({})).toEqual({});
    expect(
      normalizeRideSosRequest({
        lat: 17.44,
        lng: 78.44,
        accuracyM: 12.34,
        capturedAt: NOW.toISOString(),
        note: '  Need help  ',
      }),
    ).toEqual({
      reportedLocation: {
        lat: 17.44,
        lng: 78.44,
        accuracyM: 12.3,
        capturedAt: NOW.toISOString(),
      },
      note: 'Need help',
    });
    expect(() => normalizeRideSosRequest({ lat: 17.44 })).toThrow(BadRequestException);
    expect(() => normalizeRideSosRequest({ lat: 91, lng: 78 })).toThrow(BadRequestException);
    expect(() => normalizeRideSosRequest({ lat: 17.44, lng: 78.44, accuracyM: 9999 })).toThrow(
      BadRequestException,
    );
    expect(() => normalizeRideSosRequest({ note: 'x'.repeat(501) })).toThrow(BadRequestException);

    const reportedAndServer = buildRideSosLocationSnapshot({
      reported: {
        lat: 17.4401,
        lng: 78.4402,
        accuracyM: 15,
        capturedAt: new Date(NOW.getTime() - 10_000).toISOString(),
      },
      server: {
        lat: 17.4402,
        lng: 78.4403,
        accuracyM: 20,
        capturedAt: new Date(NOW.getTime() - 5000).toISOString(),
        stale: false,
        mockLocationFlagged: false,
        source: 'assigned_rider_availability',
      },
      now: NOW,
    });
    expect(reportedAndServer).toMatchObject({
      capturedAt: NOW.toISOString(),
      available: true,
      source: 'reported',
      primary: { lat: 17.4401, lng: 78.4402, accuracyM: 15, source: 'device_gps', stale: false },
      reported: { lat: 17.4401, lng: 78.4402, source: 'device_gps' },
      server: {
        lat: 17.4402,
        lng: 78.4403,
        source: 'assigned_rider_availability',
        stale: false,
        mockLocationFlagged: false,
      },
    });

    const serverOnly = buildRideSosLocationSnapshot({
      reported: null,
      server: {
        lat: 17.44,
        lng: 78.44,
        accuracyM: 25,
        capturedAt: new Date(NOW.getTime() - 600_000).toISOString(),
        stale: false,
        mockLocationFlagged: true,
      },
      now: NOW,
    });
    expect(serverOnly).toMatchObject({
      available: true,
      source: 'server_availability',
      primary: {
        source: 'rider_availability',
        stale: true,
        mockLocationFlagged: true,
      },
    });
    const staleReported = buildRideSosLocationSnapshot({
      reported: {
        lat: 17.44,
        lng: 78.44,
        capturedAt: new Date(NOW.getTime() - 600_000).toISOString(),
      },
      now: NOW,
    });
    expect(staleReported.primary).toMatchObject({ stale: true });

    expect(buildRideSosLocationSnapshot({ now: NOW })).toEqual({
      capturedAt: NOW.toISOString(),
      available: false,
      source: 'none',
      primary: null,
      reported: null,
      server: null,
      reason: 'LOCATION_UNAVAILABLE',
    });
    expect(resolveRideSosLocationShareMinutes({})).toBe(30);
    expect(resolveRideSosLocationShareMinutes({ RIDES_SOS_LOCATION_SHARE_MINUTES: '1' })).toBe(5);
    expect(resolveRideSosLocationShareMinutes({ RIDES_SOS_LOCATION_SHARE_MINUTES: '999' })).toBe(120);
  });

  it('enforces SOS open -> acknowledged|resolved lifecycle and resolved immutability', () => {
    expect(evaluateRideSosStatusUpdate('open', 'acknowledged')).toEqual({ ok: true, changed: true });
    expect(evaluateRideSosStatusUpdate('open', 'resolved')).toEqual({ ok: true, changed: true });
    expect(evaluateRideSosStatusUpdate('acknowledged', 'resolved')).toEqual({ ok: true, changed: true });
    expect(evaluateRideSosStatusUpdate('acknowledged', 'acknowledged')).toEqual({ ok: true, changed: false });
    expect(evaluateRideSosStatusUpdate('resolved', 'acknowledged')).toMatchObject({
      ok: false,
      reason: 'SOS_ALREADY_RESOLVED',
    });
    expect(evaluateRideSosStatusUpdate('open', 'open')).toMatchObject({ ok: false, reason: 'SOS_STATUS_INVALID' });
    expect(evaluateRideSosStatusUpdate('open', 'bogus')).toMatchObject({ ok: false, reason: 'SOS_STATUS_INVALID' });
  });

  it('normalizes ratings, enforces bounds and computes rider aggregate ratings', () => {
    expect(
      normalizeRideRatingInput({
        rating: 5,
        comment: '  Great ride  ',
        tags: [' Smooth ', 'clean', 'smooth', 'Careful'],
      }),
    ).toEqual({
      rating: 5,
      comment: 'Great ride',
      tags: ['smooth', 'clean', 'careful'],
    });
    expect(() => normalizeRideRatingInput({ rating: 0 })).toThrow(BadRequestException);
    expect(() => normalizeRideRatingInput({ rating: 6 })).toThrow(BadRequestException);
    expect(() => normalizeRideRatingInput({ rating: 4.5 })).toThrow(BadRequestException);
    expect(() => normalizeRideRatingInput({ rating: 4, comment: 'x'.repeat(501) })).toThrow(BadRequestException);
    expect(() => normalizeRideRatingInput({ rating: 4, tags: Array(11).fill('tag') })).toThrow(BadRequestException);
    expect(() => normalizeRideRatingInput({ rating: 4, tags: [''] })).toThrow(BadRequestException);
    expect(() => normalizeRideRatingInput({ rating: 4, tags: ['x'.repeat(41)] })).toThrow(BadRequestException);

    expect(applyRideRatingAggregate({ rating: 4.5, ratingCount: 2 }, 5)).toEqual({
      rating: 4.67,
      ratingCount: 3,
    });
    expect(applyRideRatingAggregate({ rating: 0, ratingCount: 0 }, 4)).toEqual({
      rating: 4,
      ratingCount: 1,
    });
    expect(applyRideRatingAggregate(null, 5)).toEqual({ rating: 5, ratingCount: 1 });
  });

  it('validates smooth-driver signals with deterministic dedupe and bounds', () => {
    const occurredAt = new Date(NOW.getTime() - 10_000).toISOString();
    const signals = normalizeRideSmoothDriverSignals(
      {
        signals: [
          { type: 'harsh_brake', occurredAt, speedKmh: 42.36, magnitude: 71.2 },
          { type: 'harsh_brake', occurredAt, speedKmh: 42.36, magnitude: 71.2 },
          { type: 'smooth', occurredAt: new Date(NOW.getTime() - 5_000).toISOString() },
        ],
      },
      { rideId: 'rd_1', now: NOW },
    );
    expect(signals).toHaveLength(2);
    expect(signals[0]).toMatchObject({
      type: 'harsh_brake',
      occurredAt,
      speedKmh: 42.4,
      magnitude: 71.2,
      source: 'rider_app',
      ingestedAt: NOW.toISOString(),
    });
    expect(signals[0].signalId).toMatch(/^rsig_[0-9a-f]{20}$/);
    expect(signals[1]).toMatchObject({ type: 'smooth' });

    expect(
      normalizeRideSmoothDriverSignals(
        { signals: [{ type: 'smooth', occurredAt }] },
        { rideId: 'rd_1', now: NOW },
      )[0].signalId,
    ).toBe(
      normalizeRideSmoothDriverSignals(
        { signals: [{ type: 'smooth', occurredAt }] },
        { rideId: 'rd_1', now: NOW },
      )[0].signalId,
    );

    expect(() => normalizeRideSmoothDriverSignals({ signals: [] }, { rideId: 'rd_1', now: NOW })).toThrow(
      BadRequestException,
    );
    expect(() =>
      normalizeRideSmoothDriverSignals({ signals: Array(51).fill({ type: 'smooth', occurredAt }) }, { rideId: 'rd_1', now: NOW }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideSmoothDriverSignals({ signals: [{ type: 'bogus', occurredAt }] }, { rideId: 'rd_1', now: NOW }),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideSmoothDriverSignals(
        { signals: [{ type: 'smooth', occurredAt: new Date(NOW.getTime() + 120_000).toISOString() }] },
        { rideId: 'rd_1', now: NOW },
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      normalizeRideSmoothDriverSignals({ signals: [{ type: 'smooth', occurredAt, speedKmh: 400 }] }, { rideId: 'rd_1', now: NOW }),
    ).toThrow(BadRequestException);
  });

  it('normalizes minimal preferences flags/tags with explicit stored-for-later disclosure', () => {
    expect(defaultRidePreferences()).toEqual({
      quietRide: false,
      acPreferred: false,
      extraLuggage: false,
      tags: [],
    });
    expect(deriveRidePreferenceTags({ quietRide: true, extraLuggage: true })).toEqual([
      'quiet',
      'extra_luggage',
    ]);
    expect(RIDE_PREFERENCES_DISCLOSURE).toContain('not applied');

    expect(
      normalizeRidePreferencesUpdate(null, { tags: ['ac', 'quiet', 'ac'] }),
    ).toEqual({ quietRide: true, acPreferred: true, extraLuggage: false, tags: ['quiet', 'ac'] });
    expect(
      normalizeRidePreferencesUpdate(
        { quietRide: true, acPreferred: false, extraLuggage: false, tags: ['quiet'] },
        { acPreferred: true },
      ),
    ).toEqual({ quietRide: true, acPreferred: true, extraLuggage: false, tags: ['quiet', 'ac'] });
    expect(
      normalizeRidePreferencesUpdate(
        { quietRide: true, acPreferred: true, extraLuggage: true, tags: ['quiet', 'ac', 'extra_luggage'] },
        { tags: ['ac'], quietRide: true },
      ),
    ).toEqual({ quietRide: true, acPreferred: true, extraLuggage: false, tags: ['quiet', 'ac'] });

    expect(() => normalizeRidePreferencesUpdate(null, {})).toThrow(BadRequestException);
    expect(() => normalizeRidePreferencesUpdate(null, { quietRide: 'yes' })).toThrow(BadRequestException);
    expect(() => normalizeRidePreferencesUpdate(null, { tags: ['smoking'] })).toThrow(BadRequestException);
    expect(() =>
      normalizeRidePreferencesUpdate(null, { tags: ['quiet', 'ac', 'extra_luggage', 'quiet'] }),
    ).toThrow(BadRequestException);
  });
});
