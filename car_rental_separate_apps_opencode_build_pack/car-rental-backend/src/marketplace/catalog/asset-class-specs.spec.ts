import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ASSET_CLASS_CODES } from '../../catalog/taxonomy';
import {
  ASSET_CLASS_SPECS,
  assetClassSpecCatalog,
  specFieldsFor,
  validateAssetClassSpecs,
} from './asset-class-specs';
import { CreateListingDto } from '../dto/marketplace-listing.dto';

/** One representative valid payload per asset class (shared by seed + tests). */
export const SAMPLE_CLASS_SPECS: Record<string, Record<string, any>> = {
  car: { seats: 5, fuelType: 'Petrol', transmission: 'Automatic' },
  bike: { engineCc: 150, fuelType: 'Petrol', transmission: 'Manual', helmetIncluded: true },
  threeWheeler: { seats: 3, fuelType: 'CNG', bodyType: 'Passenger' },
  tempo: { seats: 12, fuelType: 'Diesel', transmission: 'Manual', ac: true },
  bus: { seats: 40, fuelType: 'Diesel', bodyType: 'Tourist', ac: true },
  truck: { tonnage: 7.5, bodyType: 'Open', fuelType: 'Diesel', transmission: 'Manual' },
  trailer: { capacityTons: 20, trailerType: 'Flatbed', axles: 3 },
  jcb: { bucketCapacity: 0.9, maxLiftHeight: 4.2, operatorIncluded: true, attachment: 'Backhoe loader' },
  crane: { boomLength: 24, maxLiftTons: 20, craneType: 'Mobile', operatorIncluded: true },
  equipment: { attachment: 'Diesel generator 5 kVA', powerRating: '5 kVA', operatorIncluded: false },
};

describe('asset class spec schema (Phase 1)', () => {
  it('defines fields, required fields and rate modes for all ten asset classes', () => {
    expect(Object.keys(ASSET_CLASS_SPECS).sort()).toEqual([...ASSET_CLASS_CODES].sort());
    expect(ASSET_CLASS_CODES).toHaveLength(10);
    const catalog = assetClassSpecCatalog();
    expect(catalog.assetClasses).toHaveLength(10);
    for (const code of ASSET_CLASS_CODES) {
      const def = ASSET_CLASS_SPECS[code];
      expect(def.fields.length).toBeGreaterThan(0);
      expect(def.rateModes.length).toBeGreaterThan(0);
      for (const required of def.requiredFields) {
        expect(def.fields.some((field) => field.key === required)).toBe(true);
      }
      const entry = catalog.assetClasses.find((row) => row.assetClass === code)!;
      expect(entry.label).toBe(def.label);
      expect(entry.fields.map((f) => f.key)).toEqual(def.fields.map((f) => f.key));
      expect(entry.rateModes).toEqual(def.rateModes);
    }
  });

  it('accepts a valid sample for each asset class', () => {
    for (const code of ASSET_CLASS_CODES) {
      const result = validateAssetClassSpecs(code, SAMPLE_CLASS_SPECS[code]);
      expect(result.valid).toBe(true);
      expect(result.errors).toEqual([]);
      expect(result.value).toEqual(SAMPLE_CLASS_SPECS[code]);
    }
  });

  it('rejects fields that belong to another asset class', () => {
    const carWithTonnage = validateAssetClassSpecs('car', { tonnage: 7.5 });
    expect(carWithTonnage.valid).toBe(false);
    expect(carWithTonnage.errors[0]).toMatch(/tonnage.*not a valid Car spec field/i);

    const truckWithSeats = validateAssetClassSpecs('truck', { seats: 5 });
    expect(truckWithSeats.valid).toBe(false);
    expect(truckWithSeats.errors[0]).toMatch(/seats.*not a valid Truck/i);

    const jcbWithEngine = validateAssetClassSpecs('jcb', { engineCc: 150 });
    expect(jcbWithEngine.valid).toBe(false);

    const busWithBucket = validateAssetClassSpecs('bus', { bucketCapacity: 0.9 });
    expect(busWithBucket.valid).toBe(false);
  });

  it('rejects wrong types, out-of-range numbers and enum values', () => {
    expect(validateAssetClassSpecs('car', { seats: '5' }).errors[0]).toMatch(/Seats must be a number/);
    expect(validateAssetClassSpecs('car', { seats: 500 }).errors[0]).toMatch(/at most 100/);
    expect(validateAssetClassSpecs('truck', { tonnage: 0.1 }).errors[0]).toMatch(/at least 0.5/);
    expect(validateAssetClassSpecs('car', { fuelType: 'Coal' }).errors[0]).toMatch(/Fuel type must be one of/);
    expect(validateAssetClassSpecs('jcb', { operatorIncluded: 'yes' }).errors[0]).toMatch(/true or false/);
    expect(validateAssetClassSpecs('equipment', { attachment: 'x'.repeat(81) }).errors[0]).toMatch(/80 characters/);
    expect(validateAssetClassSpecs('equipment', { attachment: 42 }).errors[0]).toMatch(/must be text/);
    expect(validateAssetClassSpecs('car', ['seats']).errors[0]).toBe('specs must be an object');
    expect(validateAssetClassSpecs('spaceship', {}).valid).toBe(false);
  });

  it('treats missing specs as valid and trims / skips empty optional values', () => {
    expect(validateAssetClassSpecs('car', undefined)).toEqual({ valid: true, errors: [], value: {} });
    expect(validateAssetClassSpecs('car', null)).toEqual({ valid: true, errors: [], value: {} });
    const result = validateAssetClassSpecs('jcb', {
      bucketCapacity: 0.9,
      attachment: '  Breaker  ',
      maxLiftHeight: undefined,
    });
    expect(result.valid).toBe(true);
    expect(result.value).toEqual({ bucketCapacity: 0.9, attachment: 'Breaker' });
  });

  it('lists the expected class-specific fields (truck tonnage, JCB bucket/lift/operator)', () => {
    const truckKeys = specFieldsFor('truck').map((f) => f.key);
    expect(truckKeys).toEqual(['tonnage', 'bodyType', 'bodyLengthFt', 'fuelType', 'transmission']);
    expect(truckKeys).not.toContain('seats');

    const jcbKeys = specFieldsFor('jcb').map((f) => f.key);
    expect(jcbKeys).toEqual(expect.arrayContaining(['bucketCapacity', 'maxLiftHeight', 'operatorIncluded']));
    expect(jcbKeys).not.toContain('seats');

    const carKeys = specFieldsFor('car').map((f) => f.key);
    expect(carKeys).toEqual(['seats', 'fuelType', 'transmission', 'ac']);
    expect(specFieldsFor('unknown')).toEqual([]);
  });

  it('validates the listing DTO per asset class through the class-validator constraint', async () => {
    const base = {
      title: 'Spec test listing',
      location: { city: 'Hyderabad' },
      ratePlan: { dailyRate: 2500 },
    };
    for (const code of ASSET_CLASS_CODES) {
      const dto = plainToInstance(CreateListingDto, {
        ...base,
        assetClass: code,
        specs: SAMPLE_CLASS_SPECS[code],
      });
      const errors = await validate(dto);
      expect(errors).toEqual([]);

      const bad = plainToInstance(CreateListingDto, {
        ...base,
        assetClass: code,
        specs: code === 'car' ? { tonnage: 9 } : { seats: 4, engineCc: 150 },
      });
      const badErrors = await validate(bad);
      expect(badErrors.length).toBeGreaterThan(0);
    }
  });
});
