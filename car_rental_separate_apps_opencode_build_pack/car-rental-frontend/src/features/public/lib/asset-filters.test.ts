import { describe, expect, it } from 'vitest';
import {
  ASSET_CLASS_FILTERS,
  assetFiltersFor,
  normalizeSpecFiltersForClass,
  parseSpecFiltersParam,
  serializeSpecFilters,
  specFilterChips,
  specFilterShortValue,
  validateSpecFilterValue,
} from './asset-filters';
import { ASSET_SPEC_CLASSES } from './asset-specs';

describe('schema-driven asset-class filters (Chunk 1.4)', () => {
  it('defines filters for all 10 asset classes backed by spec fields', () => {
    const classes = Object.keys(ASSET_SPEC_CLASSES);
    expect(classes).toHaveLength(10);
    expect(Object.keys(ASSET_CLASS_FILTERS).sort()).toEqual([...classes].sort());
    for (const code of classes) {
      const fields = ASSET_CLASS_FILTERS[code];
      expect(fields.length).toBeGreaterThan(0);
      const specKeys = new Set(ASSET_SPEC_CLASSES[code].fields.map((f) => f.key));
      for (const def of fields) {
        expect(specKeys.has(def.specKey)).toBe(true);
        expect(def.label.length).toBeGreaterThan(1);
        if (def.type === 'enum') expect((def.options ?? []).length).toBeGreaterThan(1);
      }
    }
  });

  it('declares the plan-named filters per class', () => {
    const keys = (code: string) => ASSET_CLASS_FILTERS[code].map((def) => def.key);
    expect(keys('car')).toEqual(['seats', 'fuelType', 'transmission', 'ac']);
    expect(keys('truck')).toEqual(['tonnage', 'bodyType', 'bodyLengthFt', 'fuelType', 'transmission']);
    expect(keys('jcb')).toEqual(['bucketCapacity', 'maxLiftHeight', 'shiftHours', 'operatorIncluded', 'attachment']);
    expect(keys('bus')).toEqual(['seats', 'fuelType', 'bodyType', 'ac', 'permit']);
    expect(keys('trailer')).toEqual(['capacityTons', 'axles', 'trailerType']);
    expect(keys('equipment')).toEqual(['attachment', 'powerRating', 'operatorIncluded']);
    expect(keys('bike')).toEqual(expect.arrayContaining(['engineCc', 'fuelType', 'transmission', 'helmetIncluded']));
    expect(keys('tempo')).toEqual(expect.arrayContaining(['seats', 'ac']));
    expect(keys('threeWheeler')).toEqual(expect.arrayContaining(['seats', 'bodyType']));
    expect(keys('crane')).toEqual(expect.arrayContaining(['boomLength', 'maxLiftTons', 'operatorIncluded']));
  });

  it('validates values by filter type', () => {
    const car = assetFiltersFor('car');
    const def = (key: string) => car.find((entry) => entry.key === key)!;
    expect(validateSpecFilterValue(def('seats'), '5')).toBe('5');
    expect(validateSpecFilterValue(def('seats'), '0')).toBeUndefined();
    expect(validateSpecFilterValue(def('seats'), '101')).toBeUndefined();
    expect(validateSpecFilterValue(def('seats'), 'abc')).toBeUndefined();
    expect(validateSpecFilterValue(def('fuelType'), 'Petrol')).toBe('Petrol');
    expect(validateSpecFilterValue(def('fuelType'), 'Coal')).toBeUndefined();
    expect(validateSpecFilterValue(def('ac'), '1')).toBe('true');
    expect(validateSpecFilterValue(def('ac'), 'no')).toBe('false');
    expect(validateSpecFilterValue(def('ac'), 'maybe')).toBeUndefined();
    const attachment = assetFiltersFor('equipment').find((entry) => entry.key === 'attachment')!;
    expect(validateSpecFilterValue(attachment, '  Generator  ')).toBe('Generator');
    expect(validateSpecFilterValue(attachment, 'x'.repeat(81))).toBeUndefined();
  });

  it('normalizes, serializes and parses canonical key:value pairs', () => {
    const specs = { tonnage: '7.5', bodyType: 'Open', bogus: '1', bodyLengthFt: '20' };
    expect(normalizeSpecFiltersForClass('truck', specs)).toEqual({
      tonnage: '7.5',
      bodyType: 'Open',
      bodyLengthFt: '20',
    });
    expect(normalizeSpecFiltersForClass('truck', { tonnage: '9999' })).toBeUndefined();
    expect(normalizeSpecFiltersForClass(undefined, { tonnage: '7.5' })).toBeUndefined();

    const serialized = serializeSpecFilters('truck', specs);
    expect(serialized).toBe('tonnage:7.5,bodyType:Open,bodyLengthFt:20');
    expect(parseSpecFiltersParam('truck', serialized)).toEqual({ tonnage: '7.5', bodyType: 'Open', bodyLengthFt: '20' });

    // inner values containing comma/ampersand are URI-encoded inside pairs
    const equipment = serializeSpecFilters('equipment', { attachment: 'Diesel & Gas, Generator' });
    expect(equipment).toContain('attachment:Diesel%20%26%20Gas%2C%20Generator');
    expect(parseSpecFiltersParam('equipment', equipment)).toEqual({ attachment: 'Diesel & Gas, Generator' });

    // invalid/unknown entries are dropped on parse
    expect(parseSpecFiltersParam('car', 'seats:500,fuelType:Petrol,tonnage:7')).toEqual({ fuelType: 'Petrol' });
    expect(parseSpecFiltersParam(undefined, 'seats:5')).toBeUndefined();
    expect(parseSpecFiltersParam('car', 'seats')).toBeUndefined();
  });

  it('builds removable active-filter chips with next spec maps', () => {
    const chips = specFilterChips('car', { seats: '5', ac: 'true', fuelType: 'Petrol' });
    expect(chips.map((chip) => chip.label)).toEqual([
      'Minimum seats: ≥ 5 seats',
      'Fuel type: Petrol',
      'Air conditioned: Yes',
    ]);
    expect(chips[0].nextSpecs).toEqual({ fuelType: 'Petrol', ac: 'true' });
    expect(specFilterChips('car', undefined)).toEqual([]);
    const car = assetFiltersFor('car');
    expect(specFilterShortValue(car.find((d) => d.key === 'ac')!, 'false')).toBe('No');
  });
});
