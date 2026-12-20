import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { DevRoutingProvider } from '../providers/dev-routing.provider';
import {
  DeliveryMapService,
  resolveMapSnapMaxDistanceM,
} from './delivery-map.service';
import {
  buildApproximateRoutePolyline,
  extractAddressGeo,
  interpolateLatLng,
  projectPointToSegment,
  smoothRiderLocation,
  snapPointToPolyline,
} from './delivery-map.geometry';

const ORIGIN = { lat: 12.9716, lng: 77.5946 };
const DEST = { lat: 12.9716, lng: 77.5956 };
const T0 = new Date('2026-12-19T10:00:00.000Z');

describe('delivery map geometry + Kalman/route snap helpers (Chunk 4.4)', () => {
  it('builds an explicitly approximate polyline with endpoints and predictable points', () => {
    const line = buildApproximateRoutePolyline(ORIGIN, DEST, { segments: 4 });
    expect(line).toMatchObject({
      source: 'approximate-straight-polyline',
      approximate: true,
    });
    expect(line.points).toHaveLength(5);
    expect(line.points[0]).toEqual(ORIGIN);
    expect(line.points[4]).toEqual(DEST);
    expect(line.points[2]).toEqual(interpolateLatLng(ORIGIN, DEST, 0.5));
    expect(line.points[2].lng).toBeCloseTo(77.5951, 6);

    // Segment count clamps to 2..32.
    expect(buildApproximateRoutePolyline(ORIGIN, DEST, { segments: 1 }).points).toHaveLength(3);
    expect(buildApproximateRoutePolyline(ORIGIN, DEST, { segments: 999 }).points).toHaveLength(33);
    expect(() => buildApproximateRoutePolyline({ lat: 200, lng: 77 }, DEST)).toThrow(BadRequestException);
  });

  it('projects and snaps points to the nearest polyline segment within the distance limit', () => {
    const polyline = buildApproximateRoutePolyline(ORIGIN, DEST, { segments: 2 }).points;
    const projection = projectPointToSegment({ lat: ORIGIN.lat + 0.00009, lng: ORIGIN.lng + 0.0002 }, ORIGIN, DEST);
    expect(projection.closest.lat).toBeCloseTo(ORIGIN.lat, 6);
    expect(projection.closest.lng).toBeGreaterThan(ORIGIN.lng);
    expect(projection.distanceM).toBeGreaterThan(9);
    expect(projection.distanceM).toBeLessThan(12);
    expect(projection.t).toBeGreaterThan(0);
    expect(projection.t).toBeLessThan(1);

    const noisy = { lat: ORIGIN.lat + 0.00009, lng: ORIGIN.lng + 0.0002 };
    const snapped = snapPointToPolyline(noisy, polyline, 20);
    expect(snapped.snapped).toBe(true);
    expect(snapped.distanceM).toBeLessThan(15);
    expect(snapped.point.lat).toBeCloseTo(ORIGIN.lat, 6);
    expect(snapped.point.lng).toBeCloseTo(noisy.lng, 6);
    expect(snapped.segmentIndex).toBe(0);

    // Outside the snap threshold returns the raw point with snapped=false.
    const far = snapPointToPolyline(noisy, polyline, 5);
    expect(far.snapped).toBe(false);
    expect(far.point).toEqual(noisy);
    expect(far.distanceM).toBeGreaterThan(5);

    // Empty/single-point polylines degrade honestly.
    expect(snapPointToPolyline(noisy, [], 20)).toMatchObject({ snapped: false, segmentIndex: -1, point: noisy });
    const single = snapPointToPolyline(ORIGIN, [DEST], 100_000);
    expect(single.snapped).toBe(true);
    expect(single.point).toEqual(DEST);
  });

  it('Kalman-style smoothing keeps the first fix exact and damps a noisy next fix', () => {
    const first = smoothRiderLocation(null, { ...ORIGIN, accuracyM: 10, ts: T0.toISOString() });
    expect(first).toMatchObject({
      lat: ORIGIN.lat,
      lng: ORIGIN.lng,
      accuracyM: 10,
      smoothed: false,
      gain: 1,
      rawLat: ORIGIN.lat,
      rawLng: ORIGIN.lng,
    });

    const noisy = { lat: ORIGIN.lat + 0.0004, lng: ORIGIN.lng + 0.0004, accuracyM: 15 };
    const second = smoothRiderLocation(first, { ...noisy, ts: new Date(T0.getTime() + 3_000).toISOString() });
    expect(second.smoothed).toBe(true);
    expect(second.gain).toBeGreaterThan(0.2);
    expect(second.gain).toBeLessThan(0.9);
    // Pulled toward the measurement but does not jump all the way to raw noise.
    expect(second.lat).toBeGreaterThan(first.lat);
    expect(second.lat).toBeLessThan(noisy.lat);
    expect(second.lng).toBeGreaterThan(first.lng);
    expect(second.lng).toBeLessThan(noisy.lng);
    expect(second.rawLat).toBeCloseTo(noisy.lat, 9);
    expect(second.rawLng).toBeCloseTo(noisy.lng, 9);
    expect(second.vLat).toBeGreaterThan(0);
    expect(second.accuracyM).toBeLessThan(15);

    // Next measurement continues from smoothed position/velocity.
    const third = smoothRiderLocation(second, {
      lat: noisy.lat + 0.0001,
      lng: noisy.lng + 0.0001,
      accuracyM: 12,
      ts: new Date(T0.getTime() + 6_000).toISOString(),
    });
    expect(third.lat).toBeGreaterThan(second.lat);
    expect(third.lng).toBeGreaterThan(second.lng);
    expect(Number.isFinite(third.vLat)).toBe(true);

    // Non-monotonic timestamps reset to raw (service rejects them before smoothing).
    const reset = smoothRiderLocation(second, {
      lat: noisy.lat,
      lng: noisy.lng,
      accuracyM: 12,
      ts: new Date(T0.getTime() + 1_000).toISOString(),
    });
    expect(reset.smoothed).toBe(false);
    expect(reset.lat).toBeCloseTo(noisy.lat, 9);
    expect(reset.lng).toBeCloseTo(noisy.lng, 9);
    expect(() => smoothRiderLocation(first, { ...ORIGIN, accuracyM: 10, ts: 'bad-date' })).toThrow(
      BadRequestException,
    );
  });

  it('extracts geo from address/geoJson coordinates shapes and clamps snap env', () => {
    expect(extractAddressGeo({ geo: ORIGIN })).toEqual(ORIGIN);
    expect(extractAddressGeo({ geoJson: { type: 'Point', coordinates: [77.5946, 12.9716] } })).toEqual({
      lat: 12.9716,
      lng: 77.5946,
    });
    expect(extractAddressGeo({ lat: 12.1, lng: 77.2 })).toEqual({ lat: 12.1, lng: 77.2 });
    expect(extractAddressGeo({ geo: { lat: 200, lng: 77 } })).toBeNull();
    expect(extractAddressGeo(null)).toBeNull();

    expect(resolveMapSnapMaxDistanceM({})).toBe(40);
    expect(resolveMapSnapMaxDistanceM({ DELIVERY_MAP_SNAP_MAX_DISTANCE_M: '1' })).toBe(5);
    expect(resolveMapSnapMaxDistanceM({ DELIVERY_MAP_SNAP_MAX_DISTANCE_M: '75' })).toBe(75);
    expect(resolveMapSnapMaxDistanceM({ DELIVERY_MAP_SNAP_MAX_DISTANCE_M: '9999' })).toBe(200);
    expect(resolveMapSnapMaxDistanceM({ DELIVERY_MAP_SNAP_MAX_DISTANCE_M: 'nope' })).toBe(40);
  });
});

describe('DeliveryMapService polyline adapter (Chunk 4.4)', () => {
  it('uses dev routing polyline geometry, labels it approximate and caches route lookups', async () => {
    const provider = new DevRoutingProvider();
    const spy = jest.spyOn(provider, 'route');
    const service = new DeliveryMapService({ routing: provider } as any);
    const first = await service.routePolyline(ORIGIN, DEST, { now: 1000 });
    expect(first.source).toBe('dev-haversine');
    expect(first.provider).toBe('dev-haversine');
    expect(first.approximate).toBe(true);
    expect(first.points.length).toBeGreaterThanOrEqual(2);
    expect(first.points[0]).toEqual(ORIGIN);
    expect(first.points[first.points.length - 1]).toEqual(DEST);
    expect(first.distanceKm).toBeGreaterThan(0);
    expect(spy).toHaveBeenCalledTimes(1);

    const cached = await service.routePolyline(ORIGIN, DEST, { now: 2000 });
    expect(cached).toEqual(first);
    expect(spy).toHaveBeenCalledTimes(1);

    service.clearRouteCache();
    await service.routePolyline(ORIGIN, DEST, { now: 3000 });
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('returns provider geometry when supplied and falls back honestly when the provider fails', async () => {
    const polylineProvider = {
      name: 'test-live-geometry',
      live: false,
      devMode: true,
      route: jest.fn(async () => ({
        distanceKm: 1.2,
        durationMin: 4,
        approximate: false,
        source: 'test-geometry',
        provider: 'test-live-geometry',
        polyline: [
          { lat: 12.9716, lng: 77.5946 },
          { lat: 12.9718, lng: 77.595 },
          { lat: 12.9716, lng: 77.5956 },
        ],
      })),
    };
    const withGeometry = new DeliveryMapService({ routing: polylineProvider } as any);
    const exact = await withGeometry.routePolyline(ORIGIN, DEST, { now: 10 });
    expect(exact).toMatchObject({
      source: 'test-geometry',
      provider: 'test-live-geometry',
      approximate: false,
      distanceKm: 1.2,
      durationMin: 4,
    });
    expect(exact.points).toHaveLength(3);

    const failingProvider = {
      name: 'broken-routing',
      live: true,
      devMode: false,
      route: jest.fn(async () => {
        throw new Error('provider timeout');
      }),
    };
    const fallback = new DeliveryMapService({ routing: failingProvider } as any);
    const route = await fallback.routePolyline(ORIGIN, DEST, { now: 20 });
    expect(route.source).toBe('approximate-straight-fallback');
    expect(route.provider).toBe('broken-routing');
    expect(route.approximate).toBe(true);
    expect(route.points[0]).toEqual(ORIGIN);
    expect(route.points[route.points.length - 1]).toEqual(DEST);

    const snap = fallback.snap({ lat: ORIGIN.lat + 0.00005, lng: ORIGIN.lng + 0.0001 }, route, {
      env: { DELIVERY_MAP_SNAP_MAX_DISTANCE_M: '15' },
    });
    expect(snap.snapped).toBe(true);
    expect(snap.point.lat).toBeCloseTo(ORIGIN.lat, 6);
    expect(snap.distanceM).toBeLessThan(15);

    const smooth = fallback.smooth(null, { ...ORIGIN, accuracyM: 10, ts: T0.toISOString() });
    expect(smooth).toMatchObject({ lat: ORIGIN.lat, lng: ORIGIN.lng, smoothed: false });
  });
});
