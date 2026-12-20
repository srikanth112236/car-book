import { BadRequestException } from '@nestjs/common';
import { ASSET_CLASS_CODES } from '../../catalog/taxonomy';
import {
  ASSET_CLASS_FILTERS,
  assetClassFilterCatalog,
  buildSpecFilterClauses,
  normalizeSpecFilterValue,
  parseSpecFilters,
} from './asset-class-filters';
import { ASSET_CLASS_SPECS } from './asset-class-specs';
import { MarketplaceCatalogService } from './marketplace-catalog.service';

function service() {
  const svc: any = Object.create(MarketplaceCatalogService.prototype);
  svc.sellers = { find: jest.fn(() => ({ select: () => ({ lean: async () => [] }) })) };
  return svc;
}

describe('asset-class filter schema (Chunk 1.4)', () => {
  it('defines schema-driven filters for all 10 asset classes backed by spec fields', () => {
    const catalog = assetClassFilterCatalog();
    expect(catalog.assetClasses).toHaveLength(ASSET_CLASS_CODES.length);
    for (const code of ASSET_CLASS_CODES) {
      const filters = ASSET_CLASS_FILTERS[code];
      expect(filters.length).toBeGreaterThan(0);
      const specKeys = new Set(ASSET_CLASS_SPECS[code].fields.map((field) => field.key));
      for (const filter of filters) {
        expect(specKeys.has(filter.specKey)).toBe(true);
        expect(filter.label.length).toBeGreaterThan(1);
        if (filter.type === 'enum') expect((filter.options ?? []).length).toBeGreaterThan(1);
      }
    }
  });

  it('declares the plan-named filters per class (car/truck/JCB/bus/trailer/equipment)', () => {
    const keys = (code: string) => ASSET_CLASS_FILTERS[code as keyof typeof ASSET_CLASS_FILTERS].map((f) => f.key);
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
    const car = ASSET_CLASS_FILTERS.car;
    const seats = car.find((f) => f.key === 'seats')!;
    const fuel = car.find((f) => f.key === 'fuelType')!;
    const ac = car.find((f) => f.key === 'ac')!;
    expect(normalizeSpecFilterValue(seats, '5')).toBe('5');
    expect(() => normalizeSpecFilterValue(seats, '0')).toThrow(BadRequestException);
    expect(() => normalizeSpecFilterValue(seats, '101')).toThrow(/at most 100/);
    expect(() => normalizeSpecFilterValue(seats, 'abc')).toThrow(/must be a number/);
    expect(normalizeSpecFilterValue(fuel, 'Petrol')).toBe('Petrol');
    expect(() => normalizeSpecFilterValue(fuel, 'Coal')).toThrow(/must be one of/);
    expect(normalizeSpecFilterValue(ac, '1')).toBe('true');
    expect(normalizeSpecFilterValue(ac, 'no')).toBe('false');
    expect(() => normalizeSpecFilterValue(ac, 'maybe')).toThrow(/true or false/);
    const attachment = ASSET_CLASS_FILTERS.equipment.find((f) => f.key === 'attachment')!;
    expect(normalizeSpecFilterValue(attachment, ' Generator ')).toBe('Generator');
    expect(() => normalizeSpecFilterValue(attachment, 'x'.repeat(81))).toThrow(/80 characters/);
  });

  it('parses key:value pairs, decodes encoded values and rejects unknown/wrong-class/duplicate/empty filters', () => {
    const parsed = parseSpecFilters('truck', 'tonnage:7.5,bodyType:Open,bodyLengthFt:20');
    expect(parsed.map((entry) => [entry.def.key, entry.value])).toEqual([
      ['tonnage', '7.5'],
      ['bodyType', 'Open'],
      ['bodyLengthFt', '20'],
    ]);
    // inner URI-encoded values are decoded safely
    expect(parseSpecFilters('equipment', 'attachment:Diesel%20%26%20Gas%20Generator')[0].value).toBe('Diesel & Gas Generator');
    expect(parseSpecFilters('car', '')).toEqual([]);

    expect(() => parseSpecFilters(undefined, 'seats:5')).toThrow(/assetClass is required/);
    expect(() => parseSpecFilters('spaceship', 'seats:5')).toThrow(/assetClass is required/);
    expect(() => parseSpecFilters('car', 'tonnage:7.5')).toThrow(/'tonnage' is not a valid car filter/);
    expect(() => parseSpecFilters('truck', 'tonnage:7.5,tonnage:8')).toThrow(/Duplicate/);
    expect(() => parseSpecFilters('car', 'seats')).toThrow(/expected key:value/);
    expect(() => parseSpecFilters('car', 'seats:')).toThrow(/cannot be empty/);
    expect(() => parseSpecFilters('truck', 'bodyType:Rocket')).toThrow(/must be one of/);
  });

  it('builds class-appropriate Mongo clauses including seats/fuel legacy snapshot fallbacks', () => {
    const carClauses = buildSpecFilterClauses('car', 'seats:5,fuelType:Petrol,transmission:Automatic,ac:true');
    expect(carClauses).toEqual([
      { $or: [{ 'specs.seats': { $gte: 5 } }, { 'vehicleSnapshot.seats': { $gte: 5 } }] },
      {
        $or: [
          { 'specs.fuelType': { $regex: '^Petrol$', $options: 'i' } },
          { 'vehicleSnapshot.fuelType': { $regex: '^Petrol$', $options: 'i' } },
        ],
      },
      {
        $or: [
          { 'specs.transmission': { $regex: '^Automatic$', $options: 'i' } },
          { 'vehicleSnapshot.transmission': { $regex: '^Automatic$', $options: 'i' } },
        ],
      },
      { 'specs.ac': true },
    ]);

    expect(buildSpecFilterClauses('truck', 'tonnage:7.5,bodyType:Open,bodyLengthFt:20')).toEqual([
      { 'specs.tonnage': { $gte: 7.5 } },
      { 'specs.bodyType': { $regex: '^Open$', $options: 'i' } },
      { 'specs.bodyLengthFt': { $gte: 20 } },
    ]);
    expect(buildSpecFilterClauses('jcb', 'maxLiftHeight:4,shiftHours:8')).toEqual([
      { 'specs.maxLiftHeight': { $gte: 4 } },
      { 'specs.shiftHours': { $gte: 8 } },
    ]);
    expect(buildSpecFilterClauses('bus', 'permit:true')).toEqual([{ 'specs.permit': true }]);
    expect(buildSpecFilterClauses('trailer', 'capacityTons:20,axles:3')).toEqual([
      { 'specs.capacityTons': { $gte: 20 } },
      { 'specs.axles': { $gte: 3 } },
    ]);
    expect(buildSpecFilterClauses('equipment', 'attachment:Generator,powerRating:5 kVA')[0]).toEqual({
      'specs.attachment': { $regex: 'Generator', $options: 'i' },
    });
  });

  it('integrates specs into buildPublicFilter and fails closed on invalid filters', async () => {
    const svc = service();
    const filter = await svc.buildPublicFilter({ assetClass: 'truck', specs: 'tonnage:7.5,bodyType:Open' }, ['SEL-1']);
    expect(filter.assetClass).toBe('truck');
    expect(filter.$and).toEqual(
      expect.arrayContaining([{ 'specs.tonnage': { $gte: 7.5 } }, { 'specs.bodyType': { $regex: '^Open$', $options: 'i' } }]),
    );

    await expect(svc.buildPublicFilter({ assetClass: 'car', specs: 'tonnage:7.5' }, ['SEL-1'])).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.buildPublicFilter({ specs: 'seats:5' }, ['SEL-1'])).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.buildPublicFilter({ assetClass: 'car', specs: 'seats:500' }, ['SEL-1'])).rejects.toBeInstanceOf(BadRequestException);
    const noSpecs = await svc.buildPublicFilter({ assetClass: 'car' }, ['SEL-1']);
    expect(JSON.stringify(noSpecs)).not.toContain('specs.');
  });

  it('exposes filters alongside asset-spec class definitions', () => {
    const svc = service();
    const catalog = svc.assetSpecs();
    expect(catalog.assetClasses).toHaveLength(10);
    const truck = catalog.assetClasses.find((entry: any) => entry.assetClass === 'truck');
    expect(truck.fields.map((f: any) => f.key)).toEqual(expect.arrayContaining(['bodyLengthFt', 'tonnage']));
    expect(truck.filters.map((f: any) => f.key)).toEqual(['tonnage', 'bodyType', 'bodyLengthFt', 'fuelType', 'transmission']);
  });
});
