import { BadRequestException } from '@nestjs/common';
import {
  DEFAULT_MARKETPLACE_PRICE_POLICY,
  MARKETPLACE_PRICE_UNITS,
  alignedPriceBounds,
  buildPriceBands,
  estimatePrice,
  marketplacePricePolicy,
  parsePriceOptions,
  priceAssumptions,
  priceBasisMeta,
  resolveUnitBase,
} from './marketplace-price-estimate';
import { MarketplaceCatalogService } from './marketplace-catalog.service';

const POLICY = { gstPct: 18, fuelPct: 10, bataPerDay: 500 };

function options(unit: any = 'day', allIn = false) {
  return parsePriceOptions({ priceUnit: unit, allIn: allIn ? '1' : undefined }, {});
}

describe('marketplace all-in price estimate engine (Chunk 1.5)', () => {
  it('reads policy defaults + env overrides safely', () => {
    expect(marketplacePricePolicy({})).toEqual(DEFAULT_MARKETPLACE_PRICE_POLICY);
    expect(
      marketplacePricePolicy({
        MARKETPLACE_GST_PCT: '12',
        MARKETPLACE_FUEL_ESTIMATE_PCT: '0',
        MARKETPLACE_DRIVER_BATA_PER_DAY: '600',
      }),
    ).toEqual({ gstPct: 12, fuelPct: 0, bataPerDay: 600 });
    expect(marketplacePricePolicy({ MARKETPLACE_GST_PCT: '-5', MARKETPLACE_DRIVER_BATA_PER_DAY: 'abc' })).toEqual(
      DEFAULT_MARKETPLACE_PRICE_POLICY,
    );
  });

  it('parses priceUnit/allIn options and rejects invalid values', () => {
    expect(parsePriceOptions({}, {})).toMatchObject({ unit: 'day', allIn: false, step: 100 });
    expect(parsePriceOptions({ priceUnit: 'hour' }, {})).toMatchObject({ unit: 'hour', allIn: false, step: 10 });
    expect(parsePriceOptions({ priceUnit: 'trip', allIn: 'true' }, {})).toMatchObject({ unit: 'trip', allIn: true, step: 100 });
    expect(parsePriceOptions({ allIn: '0' }, {}).allIn).toBe(false);
    expect(() => parsePriceOptions({ priceUnit: 'decade' }, {})).toThrow(BadRequestException);
    expect(() => parsePriceOptions({ allIn: 'maybe' }, {})).toThrow(BadRequestException);
    expect(MARKETPLACE_PRICE_UNITS).toEqual(['hour', 'day', 'week', 'month', 'trip']);
  });

  it('resolves offered unit rate first and derives equivalents from effective daily rate', () => {
    const rp = { hourlyRate: 300, dailyRate: 2500, weeklyRate: 14000 };
    expect(resolveUnitBase(rp, 2000, 'hour')).toEqual({ baseRate: 300, baseSource: 'rate' });
    expect(resolveUnitBase(rp, 2000, 'day')).toEqual({ baseRate: 2500, baseSource: 'rate' });
    expect(resolveUnitBase(rp, 2000, 'week')).toEqual({ baseRate: 14000, baseSource: 'rate' });
    expect(resolveUnitBase(rp, 2000, 'month')).toEqual({ baseRate: 60000, baseSource: 'derived' });
    expect(resolveUnitBase(rp, 2000, 'trip')).toEqual({ baseRate: 2000, baseSource: 'derived' });
    expect(resolveUnitBase({ tripRate: 1800 }, 1800, 'trip')).toEqual({ baseRate: 1800, baseSource: 'rate' });
    expect(resolveUnitBase(null, undefined, 'day')).toEqual({ baseRate: 0, baseSource: 'derived' });
  });

  it('itemises base, fuel estimate, driver bata and GST with no hidden charges', () => {
    const estimate = estimatePrice({ dailyRate: 2500, withDriver: true }, 2500, options('day', true));
    expect(estimate).toMatchObject({
      unit: 'day',
      currency: 'INR',
      baseRate: 2500,
      baseSource: 'rate',
      withDriver: true,
      fuelEstimate: 250,
      driverBata: 500,
      gstPct: 18,
      gstAmount: 585,
      subtotal: 3250,
      total: 3835,
      allIn: true,
      appliedTotal: 3835,
      estimated: true,
    });
    expect(estimate.baseRate + estimate.fuelEstimate + estimate.driverBata).toBe(estimate.subtotal);
    expect(estimate.subtotal + estimate.gstAmount).toBe(estimate.total);
    expect(estimate.assumptions.join(' ')).toMatch(/Estimate only/);
    expect(estimate.assumptions.join(' ')).toMatch(/GST 18%/);

    // Self-drive: no driver bata; allIn=false still exposes itemisation but appliedTotal is base.
    const selfDrive = estimatePrice({ dailyRate: 2000, withDriver: false }, 2000, options('day', false));
    expect(selfDrive).toMatchObject({
      fuelEstimate: 200,
      driverBata: 0,
      subtotal: 2200,
      gstAmount: 396,
      total: 2596,
      appliedTotal: 2000,
    });

    // Unit scaling: hour bata = 1/8 day (62.5), week bata = 7 days (3500), month = 30 days.
    expect(estimatePrice({ hourlyRate: 400, withDriver: true }, 400, options('hour', true)).driverBata).toBe(62.5);
    expect(estimatePrice({ weeklyRate: 14000, withDriver: true }, 2000, options('week', true)).driverBata).toBe(3500);
    expect(estimatePrice({ monthlyRate: 45000, withDriver: true }, 1500, options('month', true)).driverBata).toBe(15000);
    expect(estimatePrice({ tripRate: 1800, withDriver: true }, 1800, options('trip', true)).driverBata).toBe(500);
    // Zero price never produces NaN.
    expect(estimatePrice(undefined, undefined, options('week', true))).toMatchObject({ baseRate: 0, total: 0, appliedTotal: 0 });
  });

  it('aligns bounds, builds six histogram bands and describes the basis meta', () => {
    expect(alignedPriceBounds([], 100)).toEqual({ min: 0, max: 0 });
    expect(alignedPriceBounds([124.5, 1835], 10)).toEqual({ min: 120, max: 1840 });
    expect(alignedPriceBounds([3835, 5000], 500)).toEqual({ min: 3500, max: 5000 });
    const bounds = { min: 1000, max: 4000 };
    const bands = buildPriceBands([1200, 1500, 2100, 3900, 9999], bounds);
    expect(bands).toHaveLength(6);
    expect(bands.reduce((sum, band) => sum + band.count, 0)).toBe(4);
    // Bands are [min, max) except the last band (inclusive), matching the existing histogram convention.
    expect(bands[0]).toEqual({ min: 1000, max: 1500, count: 1 });
    expect(bands[1]).toEqual({ min: 1500, max: 2000, count: 1 });
    const meta = priceBasisMeta(options('hour', true));
    expect(meta).toMatchObject({ unit: 'hour', allIn: true, step: 10, currency: 'INR', estimated: true, policy: POLICY });
    expect(meta.assumptions.length).toBeGreaterThanOrEqual(4);
    expect(priceAssumptions(POLICY, 'week').join(' ')).toContain('3500');
  });
});

function service(rows: any[] = []) {
  const svc: any = Object.create(MarketplaceCatalogService.prototype);
  svc.sellers = {
    find: jest.fn(() => ({ select: () => ({ lean: async () => [{ sellerId: 'SEL-1' }] }) })),
    findOne: jest.fn(() => ({ lean: async () => null })),
  };
  const chain = (result: any) => {
    const q: any = {
      sort: () => q,
      skip: () => q,
      limit: () => q,
      select: () => q,
      lean: async () => result,
    };
    return q;
  };
  svc.listings = {
    find: jest.fn(() => chain(rows)),
    findOne: jest.fn((filter: any) => {
      const id = filter?._id;
      const found = id !== undefined ? rows.filter((row) => row._id === id) : rows;
      return chain(found[0] ?? null);
    }),
    countDocuments: jest.fn(async () => rows.length),
    aggregate: jest.fn(async () => []),
    distinct: jest.fn(async () => []),
  };
  return svc;
}

describe('catalog list/facets all-in price basis integration (Chunk 1.5)', () => {
  const rows = [
    {
      _id: 'l1', listingId: 'L1', title: 'Swift', assetClass: 'car', sellerId: 'SEL-1',
      ratePlan: { dailyRate: 2000, hourlyRate: 250, withDriver: false }, effectiveDailyRate: 2000,
      status: 'live', location: { city: 'Hyderabad' },
    },
    {
      _id: 'l2', listingId: 'L2', title: 'Innova with driver', assetClass: 'car', sellerId: 'SEL-1',
      ratePlan: { dailyRate: 4000, hourlyRate: 500, withDriver: true }, effectiveDailyRate: 4000,
      status: 'live', location: { city: 'Hyderabad' },
    },
  ];

  it('returns priceEstimate fields on default listing responses (no hidden charges)', async () => {
    const svc = service(rows);
    const result = await svc.list({ companyId: 'comp_tenant' });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0].priceEstimate).toMatchObject({
      unit: 'day',
      baseRate: 2000,
      appliedTotal: 2000,
      allIn: false,
      gstPct: 18,
      fuelEstimate: 200,
      driverBata: 0,
    });
    // default day/all-in off keeps legacy filter path (effectiveDailyRate + countDocuments)
    expect(svc.listings.find.mock.calls[0][0].effectiveDailyRate).toBeUndefined();
    expect(svc.listings.countDocuments).toHaveBeenCalledTimes(1);
  });

  it('filters and sorts by computed all-in total for custom basis, with matching API fields', async () => {
    const svc = service(rows);
    // all-in day totals: L1 = (2000+200)*1.18 = 2596; L2 = (4000+400+500)*1.18 = 5782
    const result = await svc.list({
      companyId: 'comp_tenant',
      priceUnit: 'day',
      allIn: '1',
      minPrice: 3000,
      maxPrice: 6000,
      sort: 'price_desc',
    });
    expect(result.total).toBe(1);
    expect(result.rows.map((r: any) => r.listingId)).toEqual(['L2']);
    expect(result.rows[0].priceEstimate).toMatchObject({
      unit: 'day',
      allIn: true,
      baseRate: 4000,
      fuelEstimate: 400,
      driverBata: 500,
      gstAmount: 882,
      total: 5782,
      appliedTotal: 5782,
    });
    // Mongo pre-filter excludes minPrice/maxPrice; JS estimate filter applies them.
    const [mongoFilter] = svc.listings.find.mock.calls[0];
    expect(mongoFilter.effectiveDailyRate).toBeUndefined();

    const hourly = await svc.list({ companyId: 'comp_tenant', priceUnit: 'hour', sort: 'price_asc' });
    expect(hourly.rows.map((r: any) => r.priceEstimate.baseRate)).toEqual([250, 500]);
    expect(hourly.rows[0].priceEstimate.baseSource).toBe('rate');
    expect(hourly.rows[0].priceEstimate.unit).toBe('hour');
  });

  it('facets computes bounds/bands in selected unit + all-in basis while default stays legacy', async () => {
    const svc = service(rows);
    svc.listings.aggregate = jest.fn(async () => [
      { _id: 'car', count: 2, minPrice: 2000, maxPrice: 4000 },
    ]);
    const defaultFacets = await svc.facets({ companyId: 'comp_tenant' });
    expect(defaultFacets.price).toEqual({ min: 2000, max: 4000 });
    expect(defaultFacets.priceBasis).toMatchObject({ unit: 'day', allIn: false, step: 100 });
    expect(defaultFacets.priceBasis.assumptions.join(' ')).toMatch(/Estimate only/);

    const allInFacets = await svc.facets({ companyId: 'comp_tenant', priceUnit: 'day', allIn: '1' });
    // totals 2596 and 5782 -> aligned to 100: min 2500 max 5800
    expect(allInFacets.price).toEqual({ min: 2500, max: 5800 });
    expect(allInFacets.priceBands).toHaveLength(6);
    expect(allInFacets.priceBands.reduce((sum: number, band: any) => sum + band.count, 0)).toBe(2);
    expect(allInFacets.priceBasis).toMatchObject({ unit: 'day', allIn: true, step: 100, policy: POLICY });

    const hourly = await svc.facets({ companyId: 'comp_tenant', priceUnit: 'hour', allIn: '1' });
    // hourly bases 250/500; all-in: 250 -> 250+25+0=275*1.18=324.5; 500 -> 500+50+62.5=612.5*1.18=722.75
    expect(hourly.price).toEqual({ min: 320, max: 730 });
    expect(hourly.priceBasis).toMatchObject({ unit: 'hour', allIn: true, step: 10 });
  });

  it('countMatches / doesListingMatch honor the custom price basis', async () => {
    const svc = service(rows);
    expect(await svc.countMatches({ companyId: 'comp_tenant', priceUnit: 'day', allIn: '1', maxPrice: 3000 })).toBe(1);
    expect(await svc.doesListingMatch('l2', { priceUnit: 'day', allIn: '1', minPrice: 5000 })).toBe(true);
    expect(await svc.doesListingMatch('l1', { priceUnit: 'day', allIn: '1', minPrice: 5000 })).toBe(false);
    await expect(
      svc.list({ companyId: 'comp_tenant', priceUnit: 'day', allIn: '1', minPrice: 5000, maxPrice: 1000 }),
    ).rejects.toThrow(/minPrice cannot exceed maxPrice/);
  });
});
