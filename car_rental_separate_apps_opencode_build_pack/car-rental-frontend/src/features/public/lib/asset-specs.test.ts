import { describe, expect, it } from 'vitest';
import {
  ASSET_SPEC_CATALOG,
  ASSET_SPEC_CLASSES,
  compactSpecLabel,
  emptyStateHint,
  formatSpecValue,
  specFieldsForClass,
  specMetricLabel,
  specValueFor,
} from './asset-specs';

describe('asset class specs mirror (Phase 1)', () => {
  it('covers all ten asset classes with fields and rate mode presets', () => {
    const codes = ['car', 'bike', 'threeWheeler', 'tempo', 'bus', 'truck', 'trailer', 'jcb', 'crane', 'equipment'];
    expect(Object.keys(ASSET_SPEC_CLASSES).sort()).toEqual([...codes].sort());
    expect(ASSET_SPEC_CATALOG.assetClasses).toHaveLength(10);
    for (const code of codes) {
      const def = ASSET_SPEC_CLASSES[code];
      expect(def.fields.length).toBeGreaterThan(0);
      expect(def.rateModes.length).toBeGreaterThan(0);
      for (const required of def.requiredFields) {
        expect(def.fields.some((field) => field.key === required)).toBe(true);
      }
    }
  });

  it('gives class-specific fields: truck tonnage, JCB bucket/lift, no seats for either', () => {
    const truck = specFieldsForClass('truck').map((f) => f.key);
    expect(truck).toContain('tonnage');
    expect(truck).not.toContain('seats');
    const jcb = specFieldsForClass('jcb').map((f) => f.key);
    expect(jcb).toEqual(expect.arrayContaining(['bucketCapacity', 'maxLiftHeight', 'operatorIncluded']));
    expect(jcb).not.toContain('seats');
    const car = specFieldsForClass('car').map((f) => f.key);
    expect(car).toEqual(['seats', 'fuelType', 'transmission', 'ac']);
    expect(truck).toEqual(expect.arrayContaining(['tonnage', 'bodyType', 'bodyLengthFt']));
    expect(specFieldsForClass(undefined)).toEqual([]);
    expect(specFieldsForClass('spaceship')).toEqual([]);
  });

  it('reads spec values from raw rows, flattened detail payloads and legacy vehicle fields', () => {
    const row = { specs: { tonnage: 7.5, bodyType: 'Open' }, vehicle: {} };
    expect(specValueFor(row, 'tonnage')).toBe(7.5);
    expect(specValueFor(row, 'bodyType')).toBe('Open');
    expect(specValueFor(row, 'seats')).toBeUndefined();

    // Detail payload flattens specs at the top level under `specs`.
    const detail = { specs: { assetClassLabel: 'Car', seats: 5, fuelType: 'Petrol', transmission: 'Automatic' } };
    expect(specValueFor(detail, 'seats')).toBe(5);
    expect(specValueFor(detail, 'fuelType')).toBe('Petrol');

    // Legacy rows carry seats/fuel/transmission under vehicle.
    const legacy = { vehicle: { seats: 7, fuelType: 'Diesel', transmission: 'Manual' } };
    expect(specValueFor(legacy, 'seats')).toBe(7);
    expect(specValueFor(legacy, 'fuelType')).toBe('Diesel');
  });

  it('formats values with units and booleans', () => {
    const tonnage = ASSET_SPEC_CLASSES.truck.fields.find((f) => f.key === 'tonnage')!;
    expect(formatSpecValue(tonnage, 7.5)).toBe('7.5 t');
    expect(compactSpecLabel(tonnage, 7.5)).toBe('7.5 t');
    expect(specMetricLabel(tonnage)).toBe('Tonnage (t)');

    const seats = ASSET_SPEC_CLASSES.car.fields.find((f) => f.key === 'seats')!;
    expect(formatSpecValue(seats, 5)).toBe('5 seats');
    expect(specMetricLabel(seats)).toBe('Seats');

    const operator = ASSET_SPEC_CLASSES.jcb.fields.find((f) => f.key === 'operatorIncluded')!;
    expect(formatSpecValue(operator, true)).toBe('Yes');
    expect(formatSpecValue(operator, false)).toBe('No');
    expect(compactSpecLabel(operator, true)).toBe('Operator included');
    expect(compactSpecLabel(operator, false)).toBeNull();

    const bucket = ASSET_SPEC_CLASSES.jcb.fields.find((f) => f.key === 'bucketCapacity')!;
    expect(specMetricLabel(bucket)).toBe('Bucket capacity (m³)');
    expect(formatSpecValue(bucket, undefined)).toBe('—');
    expect(formatSpecValue(bucket, 0.9)).toBe('0.9 m³');
  });

  it('gives class-specific empty-state hints', () => {
    expect(emptyStateHint('truck')).toMatch(/tonnage|trucks/i);
    expect(emptyStateHint('jcb')).toMatch(/jcb|excavator/i);
    expect(emptyStateHint()).toBe('Try another city or category, or clear the dates.');
    expect(emptyStateHint('unknown')).toBe('Try another city or category, or clear the dates.');
  });
});
