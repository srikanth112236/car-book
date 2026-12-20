import { MarketplaceCatalogService } from './marketplace-catalog.service';

function chain(result: any) {
  const q: any = { sort: () => q, skip: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

const approvedSeller = { sellerId: 'SEL-1', ownerCompanyId: 'comp_tenant', status: 'approved', marketplaceEnabled: true, rating: 4.6 };

function liveListing(overrides: Record<string, any> = {}) {
  return {
    _id: 'l1',
    listingId: 'LST-1',
    sellerId: 'SEL-1',
    ownerCompanyId: 'comp_tenant',
    status: 'live',
    title: 'Innova Crysta',
    assetClass: 'car',
    location: { city: 'Hyderabad' },
    ratePlan: { dailyRate: 3000 },
    depositAmount: 5000,
    minDuration: 1,
    minHours: 1,
    blockedDates: [],
    documents: [],
    ...overrides,
  };
}

function catalogService(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(MarketplaceCatalogService.prototype);
  svc.sellers = {
    findOne: jest.fn(() => chain(approvedSeller)),
    find: jest.fn(() => chain([{ sellerId: 'SEL-1' }])),
    ...overrides.sellers,
  };
  svc.listings = {
    findById: jest.fn(() => chain(liveListing())),
    find: jest.fn(() => chain([])),
    countDocuments: jest.fn(async () => 0),
    ...overrides.listings,
  };
  svc.rules = { findOne: jest.fn(() => chain(null)), ...overrides.rules };
  svc.bookings = { find: jest.fn(() => chain([])), ...overrides.bookings };
  return svc;
}

const iso = (start: string, hours: number) => ({
  from: new Date(start).toISOString(),
  to: new Date(new Date(start).getTime() + hours * 3_600_000).toISOString(),
});

describe('marketplace pricing service (Phase 2)', () => {
  beforeAll(() => {
    process.env.MARKETPLACE_QUOTE_SECRET = 'test-marketplace-quote-secret';
  });

  it('quotes 8 days as 1 week + 1 day and signs the breakdown into the token', async () => {
    const listing = liveListing({ ratePlan: { hourlyRate: 350, dailyRate: 2500, weeklyRate: 14000 } });
    const svc = catalogService({ listings: { findById: jest.fn(() => chain(listing)) } });
    const quote = await svc.quote({ listingId: 'l1', ...iso('2027-02-01T09:00:00Z', 8 * 24) });
    expect(quote.days).toBe(8);
    expect(quote.lineItems).toEqual([
      expect.objectContaining({ amount: 14000, label: 'Rental - ₹14000/week × 1 week' }),
      expect.objectContaining({ amount: 2500, label: 'Rental - ₹2500/day × 1 day' }),
    ]);
    expect(quote.rateBreakdown.map((b: any) => [b.mode, b.quantity, b.amount])).toEqual([
      ['week', 1, 14000],
      ['day', 1, 2500],
    ]);
    expect(quote.subtotal).toBe(16500);
    expect(quote.subtotal).toBeLessThan(8 * 2500);
    const payload = svc.verifyQuote(quote.quoteToken);
    expect(payload.rateBreakdown).toEqual(quote.rateBreakdown);
  });

  it('quotes 40 days as 1 month + 1 week + 3 days', async () => {
    const listing = liveListing({ ratePlan: { dailyRate: 2500, weeklyRate: 14000, monthlyRate: 45000 } });
    const svc = catalogService({ listings: { findById: jest.fn(() => chain(listing)) } });
    const quote = await svc.quote({ listingId: 'l1', ...iso('2027-02-01T09:00:00Z', 40 * 24) });
    expect(quote.rateBreakdown.map((b: any) => [b.mode, b.quantity])).toEqual([
      ['month', 1],
      ['week', 1],
      ['day', 3],
    ]);
    expect(quote.subtotal).toBe(45000 + 14000 + 7500);
  });

  it('quotes hourly rentals with hours and falls back to a day when hourly is absent', async () => {
    const hourly = liveListing({ ratePlan: { hourlyRate: 300 } });
    const hourlySvc = catalogService({ listings: { findById: jest.fn(() => chain(hourly)) } });
    const q = await hourlySvc.quote({ listingId: 'l1', ...iso('2027-02-01T10:00:00Z', 3) });
    expect(q.hours).toBe(3);
    expect(q.days).toBe(1);
    expect(q.lineItems).toEqual([expect.objectContaining({ amount: 900, label: 'Rental - ₹300/hour × 3 hours' })]);
    expect(q.rateBreakdown[0]).toEqual(expect.objectContaining({ mode: 'hour', quantity: 3, unitAmount: 300 }));

    const dailyOnly = catalogService({ listings: { findById: jest.fn(() => chain(liveListing({ ratePlan: { dailyRate: 2500 } }))) } });
    const day = await dailyOnly.quote({ listingId: 'l1', ...iso('2027-02-01T10:00:00Z', 3) });
    expect(day.lineItems[0]).toEqual(expect.objectContaining({ label: 'Rental - ₹2500/day × 1 day', amount: 2500 }));
  });

  it('adds the chauffeur fee on top of the combined rental base', async () => {
    const listing = liveListing({ ratePlan: { dailyRate: 2500, weeklyRate: 14000, withDriver: true } });
    const svc = catalogService({ listings: { findById: jest.fn(() => chain(listing)) } });
    const quote = await svc.quote({ listingId: 'l1', withDriver: true, ...iso('2027-02-01T09:00:00Z', 8 * 24) });
    expect(quote.lineItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: 'Chauffeur fee', amount: Math.round(16500 * 0.15 * 100) / 100 }),
      ]),
    );
    expect(quote.subtotal).toBe(16500 + 2475);
  });

  it('rejects bookings below minDuration, below minHours or above maxDuration with clear messages', async () => {
    const minDays = liveListing({ minDuration: 3, ratePlan: { dailyRate: 2500 } });
    const minDaysSvc = catalogService({ listings: { findById: jest.fn(() => chain(minDays)) } });
    await expect(minDaysSvc.quote({ listingId: 'l1', ...iso('2027-02-01T09:00:00Z', 2 * 24) })).rejects.toThrow(
      'Minimum rental duration is 3 days',
    );

    const minHours = liveListing({ minHours: 4, ratePlan: { hourlyRate: 400 } });
    const minHoursSvc = catalogService({ listings: { findById: jest.fn(() => chain(minHours)) } });
    await expect(minHoursSvc.quote({ listingId: 'l1', ...iso('2027-02-01T10:00:00Z', 2) })).rejects.toThrow(
      'Minimum hourly booking is 4 hours',
    );

    const maxDays = liveListing({ maxDuration: 5, ratePlan: { dailyRate: 2500 } });
    const maxDaysSvc = catalogService({ listings: { findById: jest.fn(() => chain(maxDays)) } });
    await expect(maxDaysSvc.quote({ listingId: 'l1', ...iso('2027-02-01T09:00:00Z', 6 * 24) })).rejects.toThrow(
      'Maximum rental duration is 5 days',
    );
  });

  it('filters by effective daily price and duration, and sorts by effective price', async () => {
    const listing = liveListing({ ratePlan: { hourlyRate: 350, dailyRate: 2500, weeklyRate: 14000 } });
    const sortCalls: any[] = [];
    const listingQuery: any = {
      sort: jest.fn((arg: any) => {
        sortCalls.push(arg);
        return listingQuery;
      }),
      skip: () => listingQuery,
      limit: () => listingQuery,
      select: () => listingQuery,
      lean: async () => [listing],
    };
    const find = jest.fn((_filter: any) => listingQuery);
    const svc = catalogService({
      listings: { find, countDocuments: jest.fn(async () => 1) },
    });

    const result = await svc.list({
      companyId: 'comp_tenant',
      minPrice: 1000,
      maxPrice: 5000,
      duration: 'weekly',
      sort: 'price_asc',
    } as any);
    const [filter] = find.mock.calls[0];
    expect(filter.effectiveDailyRate).toEqual({ $gte: 1000, $lte: 5000 });
    expect(filter['ratePlan.weeklyRate']).toEqual({ $gt: 0 });
    expect(sortCalls[0]).toEqual({ effectiveDailyRate: 1 });

    // Effective price + rental modes are projected on public rows.
    expect(result.rows[0].effectiveDailyRate).toBe(2000);
    expect(result.rows[0].rentalModes).toEqual(['hourly', 'daily', 'weekly']);
    expect(result.rows[0].ratePlan.weeklyRate).toBe(14000);

    // Price descending sorts by the same effective field.
    await svc.list({ companyId: 'comp_tenant', sort: 'price_desc' } as any);
    expect(sortCalls[1]).toEqual({ effectiveDailyRate: -1 });
  });

  it('uses effective price for facets and returns rental length counts', async () => {
    const svc = catalogService();
    svc.listings.aggregate = jest.fn(async () => [
      { _id: 'car', count: 2, minPrice: 2000, maxPrice: 2500 },
      { _id: 'bus', count: 1, minPrice: 9000, maxPrice: 9000 },
    ]);
    svc.listings.distinct = jest.fn(async () => ['Hyderabad']);
    svc.listings.find = jest.fn(() => chain([{ ratePlan: { dailyRate: 2500, weeklyRate: 14000 } }]));
    svc.listings.countDocuments = jest
      .fn()
      // flag counts (oneWay, instantBook), then duration counts (hourly, daily, weekly, monthly)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(3)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(0);

    const facets = await svc.facets({ companyId: 'comp_tenant' });
    expect(facets.price).toEqual({ min: 2000, max: 9000 });
    expect(facets.flags).toEqual({ oneWay: 1, instantBook: 2 });
    expect(facets.durations).toEqual({ hourly: 2, daily: 3, weekly: 1, monthly: 0 });
    const [aggPipeline] = svc.listings.aggregate.mock.calls[0];
    expect(aggPipeline[1].$group.minPrice).toEqual({ $min: '$effectiveDailyRate' });
    const priceBandFind = svc.listings.find.mock.calls[0][0];
    expect(priceBandFind.effectiveDailyRate).toBeUndefined();
  });
});
