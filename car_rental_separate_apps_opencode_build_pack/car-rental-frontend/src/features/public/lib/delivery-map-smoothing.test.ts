import { describe, expect, it } from 'vitest';
import {
  buildRoutePolylinePoints,
  createMapProjection,
  easeOutCubic,
  haversineMeters,
  interpolateLatLng,
  snapPointToRoute,
} from './delivery-map-smoothing';

const ORIGIN = { lat: 12.9716, lng: 77.5946 };
const DEST = { lat: 12.9716, lng: 77.5956 };

describe('delivery map smoothing/projection helpers (Chunk 4.4)', () => {
  it('interpolates lat/lng with clamped progress and eases smoothly', () => {
    expect(interpolateLatLng(ORIGIN, DEST, 0)).toEqual(ORIGIN);
    expect(interpolateLatLng(ORIGIN, DEST, 1)).toEqual(DEST);
    expect(interpolateLatLng(ORIGIN, DEST, 0.5).lng).toBeCloseTo(77.5951, 8);
    expect(interpolateLatLng(ORIGIN, DEST, -2)).toEqual(ORIGIN);
    expect(interpolateLatLng(ORIGIN, DEST, 5)).toEqual(DEST);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 6);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(9)).toBe(1);
  });

  it('snaps noisy points to the nearest route segment and reports distance', () => {
    const route = [ORIGIN, { lat: ORIGIN.lat, lng: 77.5951 }, DEST];
    const noisy = { lat: ORIGIN.lat + 0.00007, lng: 77.5948 };
    const snapped = snapPointToRoute(noisy, route);
    expect(snapped.segmentIndex).toBe(0);
    expect(snapped.point.lat).toBeCloseTo(ORIGIN.lat, 6);
    expect(snapped.point.lng).toBeCloseTo(noisy.lng, 6);
    expect(snapped.distanceM).toBeGreaterThan(6);
    expect(snapped.distanceM).toBeLessThan(10);
    expect(haversineMeters(ORIGIN, DEST)).toBeGreaterThan(100);
    expect(haversineMeters(ORIGIN, DEST)).toBeLessThan(120);
    expect(snapPointToRoute(noisy, [])).toMatchObject({ segmentIndex: -1, distanceM: 0 });
    expect(snapPointToRoute(noisy, [DEST]).point).toEqual(DEST);
  });

  it('projects route points into a padded SVG viewport and builds a polyline string', () => {
    const projection = createMapProjection([ORIGIN, DEST, { lat: 12.9726, lng: 77.5951 }], 100, 100, 10);
    const origin = projection.project(ORIGIN);
    const dest = projection.project(DEST);
    const top = projection.project({ lat: 12.9726, lng: 77.5951 });
    for (const point of [origin, dest, top]) {
      expect(point.x).toBeGreaterThanOrEqual(10);
      expect(point.x).toBeLessThanOrEqual(90);
      expect(point.y).toBeGreaterThanOrEqual(10);
      expect(point.y).toBeLessThanOrEqual(90);
    }
    expect(top.y).toBeLessThan(origin.y);
    expect(dest.x).toBeGreaterThan(origin.x);
    const attr = buildRoutePolylinePoints([ORIGIN, DEST], projection);
    expect(attr).toBe(`${origin.x},${origin.y} ${dest.x},${dest.y}`);
    expect(createMapProjection([], 100, 100).project(ORIGIN)).toEqual({ x: 50, y: 50 });
    const single = createMapProjection([ORIGIN], 100, 100, 10).project(ORIGIN);
    expect(single.x).toBeGreaterThan(45);
    expect(single.x).toBeLessThan(55);
  });
});
