import { BadRequestException } from '@nestjs/common';

/**
 * Pure validation helpers for delivery admin configuration (Chunk 2.1):
 * PIN normalization, GeoJSON Polygon/MultiPolygon validation, polygon
 * intersection and slot/pricing window checks.
 */

export interface GeoBbox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

const PIN_RE = /^[1-9][0-9]{5}$/;
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EPS = 1e-9;

export function normalizeZonePincodes(values: unknown): string[] {
  if (!Array.isArray(values) || values.length === 0) {
    throw new BadRequestException('pincodes must contain at least one valid 6-digit Indian PIN');
  }
  const out = new Set<string>();
  for (const raw of values) {
    const pin = String(raw ?? '').trim();
    if (!PIN_RE.test(pin)) throw new BadRequestException(`Invalid pincode '${pin || raw}': expected a 6-digit Indian PIN`);
    out.add(pin);
  }
  if (out.size > 500) throw new BadRequestException('pincodes cannot exceed 500 entries');
  return [...out].sort();
}

type Position = [number, number];

function normalizePosition(raw: unknown, path: string): Position {
  if (!Array.isArray(raw) || raw.length < 2) throw new BadRequestException(`${path} must be a [lng, lat] position`);
  const lng = Number(raw[0]);
  const lat = Number(raw[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new BadRequestException(`${path} must contain numeric lng/lat`);
  }
  if (lng < -180 || lng > 180) throw new BadRequestException(`${path} lng must be between -180 and 180`);
  if (lat < -90 || lat > 90) throw new BadRequestException(`${path} lat must be between -90 and 90`);
  return [lng, lat];
}

function ringArea(ring: Position[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return Math.abs(sum) / 2;
}

function normalizeRing(raw: unknown, path: string): Position[] {
  if (!Array.isArray(raw) || raw.length < 1) throw new BadRequestException(`${path} must be an array of positions`);
  const ring = raw.map((pos, index) => normalizePosition(pos, `${path}[${index}]`));
  if (ring.length < 4) throw new BadRequestException(`${path} must contain at least 4 positions (closed linear ring)`);
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    throw new BadRequestException(`${path} must be closed: first and last positions must match`);
  }
  const distinct = new Set(ring.slice(0, -1).map((pos) => `${pos[0]},${pos[1]}`));
  if (distinct.size < 3) throw new BadRequestException(`${path} must contain at least 3 distinct vertices`);
  if (ringArea(ring) <= EPS) throw new BadRequestException(`${path} must enclose a non-zero area`);
  return ring;
}

function normalizePolygonCoordinates(raw: unknown, path: string): Position[][] {
  if (!Array.isArray(raw) || raw.length === 0) throw new BadRequestException(`${path} must contain at least one linear ring`);
  return raw.map((ring, index) => normalizeRing(ring, `${path}[${index}]`));
}

/**
 * Validate + normalize a GeoJSON Polygon/MultiPolygon (or Feature wrapping one).
 * Returns null when the value is absent; throws BadRequestException otherwise.
 */
export function normalizeZonePolygon(input: unknown): { polygonGeoJson: Record<string, unknown>; bbox: GeoBbox } | null {
  if (input === undefined || input === null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException('polygonGeoJson must be a GeoJSON Polygon or MultiPolygon object');
  }
  let geo: any = input;
  if (geo.type === 'Feature') {
    if (!geo.geometry || typeof geo.geometry !== 'object') {
      throw new BadRequestException('polygonGeoJson Feature must include a Polygon/MultiPolygon geometry');
    }
    geo = geo.geometry;
  }
  if (geo.type === 'Polygon') {
    const coordinates = normalizePolygonCoordinates(geo.coordinates, 'polygonGeoJson.coordinates');
    const polygonGeoJson = { type: 'Polygon', coordinates };
    return { polygonGeoJson, bbox: geometryBbox(polygonGeoJson) };
  }
  if (geo.type === 'MultiPolygon') {
    if (!Array.isArray(geo.coordinates) || geo.coordinates.length === 0) {
      throw new BadRequestException('polygonGeoJson MultiPolygon must contain at least one polygon');
    }
    const coordinates = geo.coordinates.map((poly: unknown, index: number) =>
      normalizePolygonCoordinates(poly, `polygonGeoJson.coordinates[${index}]`),
    );
    const polygonGeoJson = { type: 'MultiPolygon', coordinates };
    return { polygonGeoJson, bbox: geometryBbox(polygonGeoJson) };
  }
  throw new BadRequestException('polygonGeoJson.type must be Polygon or MultiPolygon');
}

export function geometryBbox(geojson: any): GeoBbox {
  const positions: Position[] = [];
  const collect = (node: any) => {
    if (!Array.isArray(node)) return;
    if (node.length >= 2 && typeof node[0] === 'number' && typeof node[1] === 'number') {
      positions.push([node[0], node[1]]);
      return;
    }
    for (const child of node) collect(child);
  };
  if (geojson?.type === 'Polygon') collect(geojson.coordinates);
  else if (geojson?.type === 'MultiPolygon') collect(geojson.coordinates);
  else throw new BadRequestException('polygonGeoJson.type must be Polygon or MultiPolygon');
  if (positions.length === 0) throw new BadRequestException('polygonGeoJson has no coordinates');
  return {
    minLng: Math.min(...positions.map((p) => p[0])),
    minLat: Math.min(...positions.map((p) => p[1])),
    maxLng: Math.max(...positions.map((p) => p[0])),
    maxLat: Math.max(...positions.map((p) => p[1])),
  };
}

function outerRings(geojson: any): Position[][] {
  if (!geojson || typeof geojson !== 'object') return [];
  if (geojson.type === 'Polygon' && Array.isArray(geojson.coordinates?.[0])) return [geojson.coordinates[0]];
  if (geojson.type === 'MultiPolygon' && Array.isArray(geojson.coordinates)) {
    return geojson.coordinates.map((poly: any) => poly?.[0]).filter((ring: any) => Array.isArray(ring));
  }
  return [];
}

function bboxOverlaps(a: GeoBbox | undefined | null, b: GeoBbox | undefined | null): boolean {
  if (!a || !b) return true;
  return !(a.maxLng < b.minLng || b.maxLng < a.minLng || a.maxLat < b.minLat || b.maxLat < a.minLat);
}

function pointOnSegment(p: Position, a: Position, b: Position): boolean {
  const cross = (p[1] - a[1]) * (b[0] - a[0]) - (p[0] - a[0]) * (b[1] - a[1]);
  if (Math.abs(cross) > EPS) return false;
  return (
    p[0] >= Math.min(a[0], b[0]) - EPS &&
    p[0] <= Math.max(a[0], b[0]) + EPS &&
    p[1] >= Math.min(a[1], b[1]) - EPS &&
    p[1] <= Math.max(a[1], b[1]) + EPS
  );
}

function segmentsIntersect(a: Position, b: Position, c: Position, d: Position): boolean {
  if (pointOnSegment(a, c, d) || pointOnSegment(b, c, d) || pointOnSegment(c, a, b) || pointOnSegment(d, a, b)) {
    return true;
  }
  const orient = (p: Position, q: Position, r: Position) =>
    (q[1] - p[1]) * (r[0] - q[0]) - (q[0] - p[0]) * (r[1] - q[1]);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return (
    ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
    ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))
  );
}

function pointInRing(point: Position, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[j];
    const b = ring[i];
    if (pointOnSegment(point, a, b)) return true;
    const intersects =
      b[1] > point[1] !== a[1] > point[1] &&
      point[0] < ((a[0] - b[0]) * (point[1] - b[1])) / (a[1] - b[1] || EPS) + b[0];
    if (intersects) inside = !inside;
  }
  return inside;
}

function ringsOverlap(a: Position[], b: Position[]): boolean {
  if (a.some((point) => pointInRing(point, b)) || b.some((point) => pointInRing(point, a))) return true;
  for (let i = 0; i < a.length - 1; i += 1) {
    for (let j = 0; j < b.length - 1; j += 1) {
      if (segmentsIntersect(a[i], a[i + 1], b[j], b[j + 1])) return true;
    }
  }
  return false;
}

/** True when a point lies inside (or on the boundary of) a Polygon/MultiPolygon's outer rings. */
export function geoJsonContainsPoint(geojson: any, point: { lat: number; lng: number }): boolean {
  const rings = outerRings(geojson);
  if (!rings.length) return false;
  const target: Position = [point.lng, point.lat];
  return rings.some((ring) => pointInRing(target, ring));
}

export function polygonsOverlap(
  a: { polygonGeoJson: any; bbox?: GeoBbox },
  b: { polygonGeoJson: any; bbox?: GeoBbox },
): boolean {
  if (!a?.polygonGeoJson || !b?.polygonGeoJson) return false;
  const bboxA = a.bbox ?? geometryBbox(a.polygonGeoJson);
  const bboxB = b.bbox ?? geometryBbox(b.polygonGeoJson);
  if (!bboxOverlaps(bboxA, bboxB)) return false;
  const ringsA = outerRings(a.polygonGeoJson);
  const ringsB = outerRings(b.polygonGeoJson);
  for (const ra of ringsA) {
    for (const rb of ringsB) {
      if (ringsOverlap(ra, rb)) return true;
    }
  }
  return false;
}

export interface ZoneOverlapInput {
  zoneId?: string;
  pincodes: string[];
  polygonGeoJson?: Record<string, unknown> | null;
  bbox?: GeoBbox | null;
}

export function zonesOverlap(
  a: ZoneOverlapInput,
  b: ZoneOverlapInput,
): { overlap: boolean; reason?: string } {
  const other = b.zoneId ? ` (${b.zoneId})` : '';
  const pinsA = new Set((a.pincodes ?? []).map(String));
  const sharedPin = (b.pincodes ?? []).map(String).find((pin) => pinsA.has(pin));
  if (sharedPin) {
    return { overlap: true, reason: `Pincode ${sharedPin} is already assigned to active zone${other}` };
  }
  if (a.polygonGeoJson && b.polygonGeoJson) {
    if (polygonsOverlap({ polygonGeoJson: a.polygonGeoJson, bbox: a.bbox ?? undefined }, { polygonGeoJson: b.polygonGeoJson, bbox: b.bbox ?? undefined })) {
      return { overlap: true, reason: `Zone polygon overlaps active zone${other}` };
    }
  }
  return { overlap: false };
}

export function normalizeHHmm(value: unknown, label: string): string {
  const text = String(value ?? '').trim();
  if (!TIME_RE.test(text)) throw new BadRequestException(`${label} must be HH:mm (24-hour)`);
  return text;
}

export function assertValidCalendarDate(value: unknown, label = 'date'): string {
  const text = String(value ?? '').trim();
  if (!DATE_RE.test(text)) throw new BadRequestException(`${label} must be YYYY-MM-DD`);
  const date = new Date(`${text}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
    throw new BadRequestException(`${label} is not a valid calendar date`);
  }
  return text;
}

export function assertValidTimeRange(startTime: unknown, endTime: unknown): { startTime: string; endTime: string } {
  const start = normalizeHHmm(startTime, 'startTime');
  const end = normalizeHHmm(endTime, 'endTime');
  if (end <= start) throw new BadRequestException('endTime must be after startTime');
  return { startTime: start, endTime: end };
}

export function timeRangesOverlap(startA: string, endA: string, startB: string, endB: string): boolean {
  return startA < endB && startB < endA;
}

/** Compute the slot order-cutoff timestamp from the zone daily cutoff in its timezone. */
export function computeSlotCutoffAt(date: string, zone: { cutoffTime?: string; timezone?: string }): Date | null {
  const cutoff = /^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(String(zone?.cutoffTime || '')) ? String(zone.cutoffTime) : '21:00';
  const timezone = String(zone?.timezone || 'Asia/Kolkata');
  const offset = ['Asia/Kolkata', 'Asia/Calcutta'].includes(timezone) ? '+05:30' : 'Z';
  const parsed = new Date(`${date}T${cutoff}:00${offset}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function isValidObjectIdLike(value: string): boolean {
  return /^[a-f0-9]{24}$/i.test(String(value || ''));
}
