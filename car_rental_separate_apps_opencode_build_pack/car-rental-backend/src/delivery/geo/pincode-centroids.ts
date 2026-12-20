import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { latLngToCell } from 'h3-js';
import { haversineKm } from '../providers/geo.util';

export type CentroidPrecision = 'post-office' | 'geonames' | 'district' | 'city' | 'prefix' | 'state';

export interface PincodeCentroidRecord {
  pincode: string;
  lat: number;
  lng: number;
  /** Approximate radius of uncertainty in km; 1 km for post-office centroids. */
  accuracyKm: number;
  precision: CentroidPrecision;
  source: string;
  h3r8: string;
  h3r9: string;
}

export interface PincodeCentroidCoverage {
  postOffice: number;
  geonames: number;
  districtFallback: number;
  cityFallback: number;
  prefixFallback: number;
  stateFallback: number;
}

export interface PincodeCentroidMeta {
  source: string;
  generatedAt: string;
  count: number;
  catalogCount: number;
  coverage: PincodeCentroidCoverage;
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number };
  h3Resolutions: { h3r8: number; h3r9: number };
  licenses: Array<{ source: string; license: string; url: string }>;
}

interface PincodeCentroidFile extends PincodeCentroidMeta {
  records: Record<string, PincodeCentroidRecord>;
}

interface PincodeCatalogFile {
  pincodes: Record<string, { pincode: string; state?: string; stateCode?: string; district?: string; city?: string; cityId?: string | null }>;
}

export interface CityCentroid {
  cityId: string;
  city: string;
  stateCode: string;
  lat: number;
  lng: number;
  accuracyKm: number;
  pincodeCount: number;
  h3r8: string;
  h3r9: string;
}

const DATA_DIR = join(__dirname, 'data');
const DATA: PincodeCentroidFile = JSON.parse(readFileSync(join(DATA_DIR, 'pincode-centroids.json'), 'utf8'));
const RECORDS = DATA.records;
const CATALOG_PINCODES = join(__dirname, '..', '..', 'marketplace', 'locations', 'data', 'pincodes.json');

const PIN_PATTERN = /^[1-9][0-9]{5}$/;

export function normalizeGeoText(value: unknown): string {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function getPincodeCentroidMeta(): PincodeCentroidMeta {
  const { records: _records, ...meta } = DATA;
  return meta;
}

export function getPincodeCentroid(pincode: string | null | undefined): PincodeCentroidRecord | undefined {
  const pin = String(pincode || '').trim();
  if (!PIN_PATTERN.test(pin)) return undefined;
  return RECORDS[pin];
}

export function listPincodeCentroids(): PincodeCentroidRecord[] {
  return Object.values(RECORDS);
}

export function centroidGeoJson(record: Pick<PincodeCentroidRecord, 'lat' | 'lng'>): {
  type: 'Point';
  coordinates: [number, number];
} {
  return { type: 'Point', coordinates: [record.lng, record.lat] };
}

function h3Cell(lat: number, lng: number, res: number): string {
  return latLngToCell(lat, lng, res);
}

function percentile75(values: number[]): number {
  if (!values.length) return 25;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.75 * sorted.length) - 1));
  return sorted[idx];
}

function buildCityCentroids(): Map<string, CityCentroid> {
  const catalog: PincodeCatalogFile = JSON.parse(readFileSync(CATALOG_PINCODES, 'utf8'));
  const groups = new Map<string, { city: string; stateCode: string; points: Array<{ lat: number; lng: number }> }>();
  for (const [pin, record] of Object.entries(RECORDS)) {
    if (record.precision !== 'post-office' && record.precision !== 'geonames') continue;
    const cat = catalog.pincodes[pin];
    if (!cat?.city) continue;
    const key = `${cat.cityId || normalizeGeoText(cat.city)}`;
    if (!key) continue;
    const group = groups.get(key) || { city: cat.city, stateCode: cat.stateCode || '', points: [] };
    group.points.push({ lat: record.lat, lng: record.lng });
    groups.set(key, group);
  }
  const lookup = new Map<string, CityCentroid>();
  for (const [cityId, group] of groups) {
    const lats = group.points.map((p) => p.lat).sort((a, b) => a - b);
    const lngs = group.points.map((p) => p.lng).sort((a, b) => a - b);
    const mid = Math.floor(lats.length / 2);
    const lat = lats.length % 2 ? lats[mid] : (lats[mid - 1] + lats[mid]) / 2;
    const lng = lngs.length % 2 ? lngs[mid] : (lngs[mid - 1] + lngs[mid]) / 2;
    const radius = percentile75(group.points.map((p) => haversineKm({ lat, lng }, p)));
    const centroid: CityCentroid = {
      cityId,
      city: group.city,
      stateCode: group.stateCode,
      lat,
      lng,
      accuracyKm: Math.round(Math.min(100, Math.max(5, radius)) * 10) / 10,
      pincodeCount: group.points.length,
      h3r8: h3Cell(lat, lng, 8),
      h3r9: h3Cell(lat, lng, 9),
    };
    lookup.set(cityId, centroid);
  }
  return lookup;
}

let cityCentroidCache: Map<string, CityCentroid> | null = null;

export function listCityCentroids(): CityCentroid[] {
  if (!cityCentroidCache) cityCentroidCache = buildCityCentroids();
  return [...cityCentroidCache.values()];
}

/** Resolve a city by cityId ("bengaluru") or name ("Bengaluru"). */
export function getCityCentroid(query: string | null | undefined): CityCentroid | undefined {
  const key = normalizeGeoText(query).replace(/\s+/g, '');
  if (!key) return undefined;
  if (!cityCentroidCache) cityCentroidCache = buildCityCentroids();
  for (const [cityId, centroid] of cityCentroidCache) {
    const idNorm = normalizeGeoText(cityId).replace(/\s+/g, '');
    const nameNorm = normalizeGeoText(centroid.city).replace(/\s+/g, '');
    if (key === idNorm || key === nameNorm) return centroid;
  }
  return undefined;
}
