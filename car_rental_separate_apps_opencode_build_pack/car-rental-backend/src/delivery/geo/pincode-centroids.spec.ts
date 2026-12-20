import { isValidCell, latLngToCell } from 'h3-js';
import {
  centroidGeoJson,
  getCityCentroid,
  getPincodeCentroid,
  getPincodeCentroidMeta,
  listCityCentroids,
  listPincodeCentroids,
} from './pincode-centroids';
import { haversineKm } from '../providers/geo.util';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const catalog = require('../../marketplace/locations/data/pincodes.json') as {
  count: number;
  pincodes: Record<string, { pincode: string }>;
};

describe('pincode centroid dataset integrity (Chunk 1.1)', () => {
  const records = listPincodeCentroids();
  const meta = getPincodeCentroidMeta();

  it('has one valid centroid for every catalog PIN (19,586)', () => {
    expect(records).toHaveLength(19586);
    expect(records).toHaveLength(catalog.count);
    expect(metadataCount(meta)).toBe(19586);
    const pins = new Set(records.map((r) => r.pincode));
    expect(pins.size).toBe(19586);
    const catalogPins = Object.keys(catalog.pincodes);
    expect(catalogPins.every((pin) => pins.has(pin))).toBe(true);
  });

  it('keeps every coordinate inside India bounds and every record valid/labelled', () => {
    const precisions = new Set(['post-office', 'geonames', 'district', 'city', 'prefix', 'state']);
    const bad: string[] = [];
    for (const record of records) {
      if (!/^[1-9][0-9]{5}$/.test(record.pincode)) bad.push(`${record.pincode}:pin`);
      if (!Number.isFinite(record.lat) || record.lat < 6 || record.lat > 38) bad.push(`${record.pincode}:lat`);
      if (!Number.isFinite(record.lng) || record.lng < 68 || record.lng > 98) bad.push(`${record.pincode}:lng`);
      if (!Number.isFinite(record.accuracyKm) || record.accuracyKm <= 0) bad.push(`${record.pincode}:accuracy`);
      if (!precisions.has(record.precision)) bad.push(`${record.pincode}:precision`);
      if (!record.source) bad.push(`${record.pincode}:source`);
      if (!isValidCell(record.h3r8) || latLngToCell(record.lat, record.lng, 8) !== record.h3r8) bad.push(`${record.pincode}:h3r8`);
      if (!isValidCell(record.h3r9) || latLngToCell(record.lat, record.lng, 9) !== record.h3r9) bad.push(`${record.pincode}:h3r9`);
    }
    expect(bad.slice(0, 20)).toEqual([]);
  });

  it('reports coverage that adds up and keeps post-office coverage >= 98%', () => {
    const coverage = meta.coverage;
    const sum =
      coverage.postOffice +
      coverage.geonames +
      coverage.districtFallback +
      coverage.cityFallback +
      coverage.prefixFallback +
      coverage.stateFallback;
    expect(sum).toBe(records.length);
    expect(coverage.postOffice).toBeGreaterThanOrEqual(19000);
    // Post-office or GeoNames coordinates for at least 98% of PINs; remainder are labelled derived fallbacks.
    expect((coverage.postOffice + coverage.geonames) / records.length).toBeGreaterThanOrEqual(0.98);
    expect(coverage.stateFallback).toBe(0);
    expect(meta.licenses.map((l) => l.license)).toEqual(expect.arrayContaining(['MIT', 'CC BY 4.0']));
    expect(meta.bounds.minLat).toBeGreaterThanOrEqual(6);
    expect(meta.bounds.maxLat).toBeLessThanOrEqual(38);
  });

  it('places well-known PINs near their city centres (data sanity)', () => {
    const expected: Array<[string, number, number, number]> = [
      ['110001', 28.6327, 77.2233, 3],
      ['560001', 12.9716, 77.5946, 3],
      ['400001', 18.9392, 72.8376, 3],
      ['600001', 13.093, 80.2915, 3],
      ['700001', 22.5728, 88.3475, 3],
      ['500001', 17.3931, 78.4763, 3],
      ['560034', 12.9271, 77.6266, 3],
      ['400050', 19.0569, 72.8342, 3],
    ];
    for (const [pin, lat, lng, maxKm] of expected) {
      const record = getPincodeCentroid(pin)!;
      expect(record).toBeDefined();
      expect(record.precision).toBe('post-office');
      expect(haversineKm({ lat, lng }, record)).toBeLessThanOrEqual(maxKm);
    }
  });

  it('exposes lookup, geoJSON and meta helpers safely', () => {
    const record = getPincodeCentroid('560001')!;
    expect(record).toMatchObject({ pincode: '560001', precision: 'post-office', accuracyKm: 1, source: 'indiapin-indi-post' });
    expect(centroidGeoJson(record)).toEqual({ type: 'Point', coordinates: [record.lng, record.lat] });
    expect(getPincodeCentroid('000000')).toBeUndefined();
    expect(getPincodeCentroid('56000')).toBeUndefined();
    expect(getPincodeCentroid(null)).toBeUndefined();
    expect(meta.count).toBe(records.length);
    expect(meta.catalogCount).toBe(19586);
  });

  it('derives city centroids from post-office PIN centroids', () => {
    const cities = listCityCentroids();
    expect(cities.length).toBeGreaterThan(100);
    const bengaluru = getCityCentroid('bengaluru')!;
    expect(bengaluru).toBeDefined();
    expect(bengaluru.stateCode).toBe('KA');
    expect(haversineKm({ lat: 12.9716, lng: 77.5946 }, { lat: bengaluru.lat, lng: bengaluru.lng })).toBeLessThan(25);
    expect(getCityCentroid('Bengaluru')?.cityId).toBe(bengaluru.cityId);
    expect(getCityCentroid('not-a-city')).toBeUndefined();
  });
});

function metadataCount(meta: ReturnType<typeof getPincodeCentroidMeta>): number {
  return meta.count;
}
