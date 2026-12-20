import { BadRequestException } from '@nestjs/common';
import { haversineKm, type LatLng } from '../providers/geo.util';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface RoutePolyline {
  source: string;
  provider?: string;
  approximate: boolean;
  points: LatLngPoint[];
}

export interface SmoothedLocationState {
  lat: number;
  lng: number;
  accuracyM: number;
  ts: string;
  vLat: number;
  vLng: number;
  rawLat?: number;
  rawLng?: number;
}

export interface SmoothLocationResult extends SmoothedLocationState {
  smoothed: boolean;
  gain: number;
}

export interface SnapResult {
  point: LatLngPoint;
  distanceM: number;
  snapped: boolean;
  segmentIndex: number;
}

export const MAP_POLYLINE_DEFAULT_SEGMENTS = 8;
export const MAP_POLYLINE_MIN_SEGMENTS = 2;
export const MAP_POLYLINE_MAX_SEGMENTS = 32;
export const MAP_SNAP_DEFAULT_MAX_DISTANCE_M = 40;
export const MAP_SNAP_MIN_MAX_DISTANCE_M = 5;
export const MAP_SNAP_MAX_MAX_DISTANCE_M = 200;
export const MAP_SMOOTHING_MIN_ACCURACY_M = 3;

function roundCoord(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function validLatLng(point: any): point is LatLngPoint {
  const lat = Number(point?.lat);
  const lng = Number(point?.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export function assertLatLng(point: any, label = 'point'): LatLngPoint {
  if (!validLatLng(point)) {
    throw new BadRequestException(`${label} must have valid lat (-90..90) and lng (-180..180)`);
  }
  return { lat: Number(point.lat), lng: Number(point.lng) };
}

export function haversineMeters(a: LatLng, b: LatLng): number {
  return haversineKm(a, b) * 1000;
}

export function interpolateLatLng(a: LatLngPoint, b: LatLngPoint, t: number): LatLngPoint {
  const ratio = clamp(Number(t), 0, 1);
  return {
    lat: roundCoord(a.lat + (b.lat - a.lat) * ratio),
    lng: roundCoord(a.lng + (b.lng - a.lng) * ratio),
  };
}

export function buildApproximateRoutePolyline(
  origin: LatLng,
  destination: LatLng,
  options: {
    segments?: number;
    source?: string;
    provider?: string;
    approximate?: boolean;
  } = {},
): RoutePolyline {
  const start = assertLatLng(origin, 'origin');
  const end = assertLatLng(destination, 'destination');
  const segments = clamp(
    Math.trunc(Number(options.segments ?? MAP_POLYLINE_DEFAULT_SEGMENTS)),
    MAP_POLYLINE_MIN_SEGMENTS,
    MAP_POLYLINE_MAX_SEGMENTS,
  );
  const points: LatLngPoint[] = [];
  for (let i = 0; i <= segments; i += 1) {
    points.push(interpolateLatLng(start, end, i / segments));
  }
  return {
    source: options.source ?? 'approximate-straight-polyline',
    ...(options.provider ? { provider: options.provider } : {}),
    approximate: options.approximate !== false,
    points,
  };
}

/**
 * Project a point onto a segment using a local equirectangular metre plane.
 * Accurate enough for short urban delivery segments (a few hundred metres).
 */
export function projectPointToSegment(
  point: LatLng,
  a: LatLng,
  b: LatLng,
): { closest: LatLngPoint; distanceM: number; t: number } {
  const p = assertLatLng(point, 'point');
  const start = assertLatLng(a, 'segmentStart');
  const end = assertLatLng(b, 'segmentEnd');
  const midLatRad = ((start.lat + end.lat) / 2) * (Math.PI / 180);
  const metersPerLat = 110_540;
  const metersPerLng = 111_320 * Math.max(0.01, Math.cos(midLatRad));
  const toXY = (value: LatLngPoint) => ({
    x: (value.lng - start.lng) * metersPerLng,
    y: (value.lat - start.lat) * metersPerLat,
  });
  const bp = toXY(p);
  const be = toXY(end);
  const lenSq = be.x * be.x + be.y * be.y;
  if (lenSq === 0) {
    return {
      closest: { lat: roundCoord(start.lat), lng: roundCoord(start.lng) },
      distanceM: haversineMeters(p, start),
      t: 0,
    };
  }
  const t = clamp((bp.x * be.x + bp.y * be.y) / lenSq, 0, 1);
  const projX = be.x * t;
  const projY = be.y * t;
  const dx = bp.x - projX;
  const dy = bp.y - projY;
  const distanceM = Math.sqrt(dx * dx + dy * dy);
  const closest: LatLngPoint = {
    lat: roundCoord(start.lat + (end.lat - start.lat) * t),
    lng: roundCoord(start.lng + (end.lng - start.lng) * t),
  };
  return { closest, distanceM, t };
}

export function snapPointToPolyline(
  point: LatLng,
  polyline: LatLngPoint[],
  maxDistanceM = MAP_SNAP_DEFAULT_MAX_DISTANCE_M,
): SnapResult {
  const raw = assertLatLng(point, 'point');
  const limit = clamp(Number(maxDistanceM), 0, 100_000);
  const points = Array.isArray(polyline) ? polyline.filter(validLatLng) : [];
  if (points.length === 0) {
    return { point: raw, distanceM: 0, snapped: false, segmentIndex: -1 };
  }
  if (points.length === 1) {
    const distanceM = haversineMeters(raw, points[0]);
    return {
      point: distanceM <= limit ? { lat: points[0].lat, lng: points[0].lng } : raw,
      distanceM,
      snapped: distanceM <= limit,
      segmentIndex: 0,
    };
  }
  let best: { closest: LatLngPoint; distanceM: number; segmentIndex: number } | null = null;
  for (let i = 0; i < points.length - 1; i += 1) {
    const projected = projectPointToSegment(raw, points[i], points[i + 1]);
    if (!best || projected.distanceM < best.distanceM) {
      best = {
        closest: projected.closest,
        distanceM: projected.distanceM,
        segmentIndex: i,
      };
    }
  }
  const distanceM = best?.distanceM ?? 0;
  const snapped = Boolean(best && distanceM <= limit);
  return {
    point: snapped && best ? best.closest : raw,
    distanceM,
    snapped,
    segmentIndex: best?.segmentIndex ?? -1,
  };
}

function timestampMs(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim()) return new Date(value).getTime();
  return NaN;
}

/**
 * Accuracy-weighted Kalman-style GPS smoother (position + damped velocity).
 * Keeps the first accepted fix exact; later fixes move toward the measurement
 * with a gain derived from prior uncertainty/process noise vs GPS accuracy.
 */
export function smoothRiderLocation(
  previous: Partial<SmoothedLocationState> | null | undefined,
  incoming: { lat: number; lng: number; accuracyM: number; ts: Date | string | number },
): SmoothLocationResult {
  const raw = assertLatLng(incoming, 'incoming');
  const tsMs = timestampMs(incoming.ts);
  if (!Number.isFinite(tsMs)) throw new BadRequestException('incoming.ts must be a valid timestamp');
  const rawAccuracy = clamp(Number(incoming.accuracyM) || 15, MAP_SMOOTHING_MIN_ACCURACY_M, 5000);
  const ts = new Date(tsMs).toISOString();

  const prevTsMs = timestampMs(previous?.ts);
  const prevLat = Number(previous?.lat);
  const prevLng = Number(previous?.lng);
  const hasPrevious =
    previous !== null &&
    previous !== undefined &&
    Number.isFinite(prevLat) &&
    Number.isFinite(prevLng) &&
    prevLat >= -90 &&
    prevLat <= 90 &&
    prevLng >= -180 &&
    prevLng <= 180 &&
    Number.isFinite(prevTsMs) &&
    tsMs > prevTsMs;
  if (!hasPrevious) {
    return {
      lat: roundCoord(raw.lat),
      lng: roundCoord(raw.lng),
      accuracyM: rawAccuracy,
      ts,
      vLat: 0,
      vLng: 0,
      rawLat: roundCoord(raw.lat),
      rawLng: roundCoord(raw.lng),
      smoothed: false,
      gain: 1,
    };
  }

  const dtSec = clamp((tsMs - prevTsMs!) / 1000, 0.1, 30);
  const prevAccuracy = clamp(Number(previous?.accuracyM) || rawAccuracy, MAP_SMOOTHING_MIN_ACCURACY_M, 5000);
  const prevVLat = Number.isFinite(Number(previous?.vLat)) ? Number(previous?.vLat) : 0;
  const prevVLng = Number.isFinite(Number(previous?.vLng)) ? Number(previous?.vLng) : 0;
  const predictedLat = prevLat + prevVLat * dtSec;
  const predictedLng = prevLng + prevVLng * dtSec;
  const processNoiseM = 5 + Math.min(25, dtSec * 2);
  const prevVariance = prevAccuracy * prevAccuracy + processNoiseM * processNoiseM;
  const measurementVariance = rawAccuracy * rawAccuracy;
  const gain = clamp(prevVariance / (prevVariance + measurementVariance), 0.05, 0.95);
  const lat = roundCoord(predictedLat + (raw.lat - predictedLat) * gain);
  const lng = roundCoord(predictedLng + (raw.lng - predictedLng) * gain);
  const vLat = ((lat - prevLat) / dtSec) * 0.5;
  const vLng = ((lng - prevLng) / dtSec) * 0.5;
  const accuracyM = clamp(
    Math.sqrt(Math.max(1, (1 - gain) * prevVariance)),
    MAP_SMOOTHING_MIN_ACCURACY_M,
    Math.max(prevAccuracy, rawAccuracy),
  );
  return {
    lat,
    lng,
    accuracyM: Math.round(accuracyM * 10) / 10,
    ts,
    vLat: Number.isFinite(vLat) ? vLat : 0,
    vLng: Number.isFinite(vLng) ? vLng : 0,
    rawLat: roundCoord(raw.lat),
    rawLng: roundCoord(raw.lng),
    smoothed: true,
    gain,
  };
}

/** Extract {lat,lng} from a delivery address/job snapshot/stop geo shape. */
export function extractAddressGeo(address: any): LatLngPoint | null {
  if (!address || typeof address !== 'object') return null;
  const candidates: any[] = [
    address.geo,
    address.geoJson?.coordinates?.length === 2
      ? { lat: address.geoJson.coordinates[1], lng: address.geoJson.coordinates[0] }
      : null,
    address.geo?.coordinates?.length === 2
      ? { lat: address.geo.coordinates[1], lng: address.geo.coordinates[0] }
      : null,
    address.lat !== undefined && address.lng !== undefined ? { lat: address.lat, lng: address.lng } : null,
  ];
  for (const candidate of candidates) {
    if (validLatLng(candidate)) return { lat: Number(candidate.lat), lng: Number(candidate.lng) };
  }
  return null;
}
