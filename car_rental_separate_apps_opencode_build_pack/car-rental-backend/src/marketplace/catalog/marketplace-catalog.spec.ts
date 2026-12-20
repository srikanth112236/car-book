import { MarketplaceCatalogService } from './marketplace-catalog.service';
import { MarketplaceBookingService } from '../bookings/marketplace-booking.service';

function chain(result: any) {
  const q: any = { sort: () => q, skip: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

const approvedSeller = { sellerId: 'SEL-1', ownerCompanyId: 'comp_tenant', status: 'approved', marketplaceEnabled: true, rating: 4.6 };
const liveListing = {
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
  blockedDates: [],
  documents: [],
};

function catalogService(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(MarketplaceCatalogService.prototype);
  svc.sellers = { findOne: jest.fn(() => chain(approvedSeller)), find: jest.fn(() => chain([])), ...overrides.sellers };
  svc.listings = { findById: jest.fn(() => chain(liveListing)), find: jest.fn(() => chain([])), countDocuments: jest.fn(async () => 0), ...overrides.listings };
  svc.rules = { findOne: jest.fn(() => chain(null)), ...overrides.rules };
  svc.bookings = { find: jest.fn(() => chain([])), ...overrides.bookings };
  return svc;
}

function bookingService(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(MarketplaceBookingService.prototype);
  svc.sellers = { findOne: jest.fn(() => chain(approvedSeller)), find: jest.fn(() => chain([approvedSeller])), ...overrides.sellers };
  svc.listings = { findOne: jest.fn(() => chain(liveListing)), ...overrides.listings };
  svc.bookings = {
    find: jest.fn(() => chain([])),
    updateOne: jest.fn(async () => undefined),
    findOne: jest.fn(() => chain(null)),
    findById: jest.fn(() => chain({ status: 'Confirmed' })),
    ...overrides.bookings,
  };
  svc.quotes = { create: jest.fn(async (doc: any) => ({ _id: 'quote1', ...doc })), deleteOne: jest.fn(async () => undefined), ...overrides.quotes };
  svc.customers = { findOne: jest.fn(() => chain({ _id: 'cust1' })), ...overrides.customers };
  svc.branches = { findOne: jest.fn(() => chain({ _id: 'br1', companyId: 'comp_tenant' })), ...overrides.branches };
  svc.bookingsService = { createBooking: jest.fn(async () => ({ _id: 'bk1', bookingNumber: 'BK-1', status: 'Pending', scheduledAt: new Date() })), transition: jest.fn(async () => undefined), ...overrides.bookingsService };
  svc.crm = { createCustomer: jest.fn(async () => ({ _id: 'cust1' })), ...overrides.crm };
  svc.catalog = overrides.catalog ?? {
    verifyQuote: jest.fn(() => ({
      companyId: 'comp_tenant',
      listingId: 'LST-1',
      sellerId: 'SEL-1',
      from: '2026-12-20T00:00:00.000Z',
      to: '2026-12-22T00:00:00.000Z',
      days: 2,
      lineItems: [{ label: 'Rental', amount: 6000 }],
      subtotal: 6000,
      tax: 1080,
      total: 7080,
      deposit: 5000,
      commissionSnapshot: { type: 'percent', value: 10, baseAmount: 6000, commissionAmount: 600 },
      exp: Date.now() + 60_000,
    })),
  };
  svc.audit = { write: jest.fn(async () => undefined) };
  return svc;
}

describe('marketplace quote (D4)', () => {
  beforeAll(() => {
    process.env.MARKETPLACE_QUOTE_SECRET = 'test-marketplace-quote-secret';
  });

  it('prices days x daily rate, adds 18% GST and snapshots the default commission', async () => {
    const svc = catalogService();
    const quote = await svc.quote({ listingId: 'l1', from: '2026-12-20T00:00:00Z', to: '2026-12-22T00:00:00Z' });
    expect(quote.days).toBe(2);
    expect(quote.lineItems[0].amount).toBe(6000);
    expect(quote.subtotal).toBe(6000);
    expect(quote.tax).toBe(1080);
    expect(quote.total).toBe(7080);
    expect(quote.deposit).toBe(5000);

    const payload = svc.verifyQuote(quote.quoteToken);
    expect(payload.commissionSnapshot).toEqual(
      expect.objectContaining({ type: 'percent', value: 10, source: 'platform_default', baseAmount: 6000, commissionAmount: 600 }),
    );
    expect(payload.listingId).toBe('LST-1');
    expect(payload.sellerId).toBe('SEL-1');
  });

  it('uses an explicit commission rule when configured', async () => {
    const svc = catalogService({
      rules: { findOne: jest.fn(() => chain({ ruleId: 'R1', type: 'flat', value: 750 })) },
    });
    const quote = await svc.quote({ listingId: 'l1', from: '2026-12-20T00:00:00Z', to: '2026-12-22T00:00:00Z' });
    const payload = svc.verifyQuote(quote.quoteToken);
    expect(payload.commissionSnapshot).toEqual(expect.objectContaining({ ruleId: 'R1', type: 'flat', commissionAmount: 750 }));
  });

  it('rejects unavailable dates and non-live listings', async () => {
    const blocked = catalogService({ listings: { findById: jest.fn(() => chain({ ...liveListing, blockedDates: ['2026-12-21'] })) } });
    await expect(blocked.quote({ listingId: 'l1', from: '2026-12-20T00:00:00Z', to: '2026-12-22T00:00:00Z' })).rejects.toThrow('not available');

    const draft = catalogService({ listings: { findById: jest.fn(() => chain({ ...liveListing, status: 'draft' })) } });
    await expect(draft.quote({ listingId: 'l1', from: '2026-12-20T00:00:00Z', to: '2026-12-22T00:00:00Z' })).rejects.toThrow('Listing not found');
  });

  it('hides a live listing when its seller is suspended (G2)', async () => {
    const svc = catalogService({
      sellers: { findOne: jest.fn(() => chain({ ...approvedSeller, status: 'suspended' })), find: jest.fn(() => chain([])) },
    });
    await expect(svc.quote({ listingId: 'l1', from: '2026-12-20T00:00:00Z', to: '2026-12-22T00:00:00Z' })).rejects.toThrow('Listing not found');
    await expect(svc.detail('l1')).rejects.toThrow('Listing not found');
  });

  it('computes facets and grouped suggestions from visible listings (P1)', async () => {
    const svc = catalogService({ sellers: { find: jest.fn(() => chain([{ sellerId: 'S1' }])) } });
    svc.listings.aggregate = jest.fn(async () => [
      { _id: 'car', count: 3, minPrice: 1500, maxPrice: 4000 },
      { _id: 'bus', count: 1, minPrice: 9000, maxPrice: 9000 },
    ]);
    svc.listings.distinct = jest.fn(async () => ['Hyderabad', 'Pune']);
    const facets = await svc.facets('comp_tenant');
    expect(facets.total).toBe(4);
    expect(facets.assetClasses).toEqual([{ code: 'car', count: 3 }, { code: 'bus', count: 1 }]);
    expect(facets.price).toEqual({ min: 1500, max: 9000 });
    expect(facets.cities).toContain('Hyderabad');

    svc.listings.find = jest.fn(() => chain([{ _id: 'l1', title: 'Innova Crysta', assetClass: 'car', location: { city: 'Hyderabad' } }]));
    const suggest = await svc.suggest('inn', 'comp_tenant');
    expect(suggest.vehicles[0]).toEqual(expect.objectContaining({ title: 'Innova Crysta' }));
    expect(suggest.places.length).toBeGreaterThan(0);

    // Short queries return no suggestions at all.
    await expect(svc.suggest('i')).resolves.toEqual({ vehicles: [], categories: [], places: [] });
  });

  it('returns structured country/state/city/localities/outskirts suggestions and location catalog', async () => {
    const svc = catalogService({
      sellers: { find: jest.fn(() => chain([{ sellerId: 'S1' }])) },
      listings: {
        find: jest.fn(() => chain([])),
        distinct: jest.fn(async () => ['Hyderabad']),
      },
    });
    const hyd = await svc.suggest('hyd', 'comp_tenant');
    expect(hyd.cities[0]).toEqual(
      expect.objectContaining({ name: 'Hyderabad', state: 'Telangana', country: 'India' }),
    );
    expect(hyd.places).toContain('Hyderabad');

    const local = await svc.suggest('gachibowli', 'comp_tenant');
    expect(local.localities[0]).toEqual(expect.objectContaining({ name: 'Gachibowli', city: 'Hyderabad' }));

    const outskirt = await svc.suggest('shamshabad', 'comp_tenant');
    expect(outskirt.outskirts[0]).toEqual(expect.objectContaining({ name: 'Shamshabad', city: 'Hyderabad' }));

    const state = await svc.suggest('telang', 'comp_tenant');
    expect(state.states[0]).toEqual(expect.objectContaining({ name: 'Telangana' }));
    expect(state.cities.some((city: any) => city.name === 'Hyderabad')).toBe(true);

    const catalog = await svc.locations({ country: 'India', state: 'Telangana' });
    expect(catalog.states.map((s: any) => s.code)).toEqual(['TG']);
    const city = catalog.cities.find((c: any) => c.name === 'Hyderabad');
    expect(city.state).toBe('Telangana');
    expect(city.localities).toEqual(expect.arrayContaining(['Hitech City', 'Gachibowli']));
    expect(city.outskirts).toEqual(expect.arrayContaining(['Shamshabad']));
    expect(catalog.meta.totalCities).toBeGreaterThanOrEqual(150);
    expect(catalog.popularPincodes).toEqual(expect.arrayContaining([expect.objectContaining({ pincode: '500081' })]));
  });

  it('returns pincode suggestions and catalog search across urban and rural PINs', async () => {
    const svc = catalogService({
      sellers: { find: jest.fn(() => chain([{ sellerId: 'S1' }])) },
      listings: {
        find: jest.fn(() => chain([])),
        distinct: jest.fn(async () => ['Hyderabad']),
      },
    });
    const byPin = await svc.suggest('500081', 'comp_tenant');
    expect(byPin.pincodes[0]).toEqual(
      expect.objectContaining({
        pincode: '500081',
        city: 'Hyderabad',
        state: 'Telangana',
        areaType: 'urban',
      }),
    );
    const byPlace = await svc.suggest('Cyberabad', 'comp_tenant');
    expect(byPlace.pincodes.some((row: any) => row.pincode === '500081')).toBe(true);
    const rural = await svc.suggest('504273', 'comp_tenant');
    expect(rural.pincodes[0]).toEqual(expect.objectContaining({ pincode: '504273', areaType: 'rural' }));

    const listed = await svc.pincodes({ state: 'Telangana', areaType: 'rural', limit: 20 });
    expect(listed.rows.length).toBeGreaterThan(0);
    expect(listed.rows.every((row: any) => row.stateCode === 'TG' && row.areaType === 'rural')).toBe(true);
    expect(listed.meta.totalPincodes).toBeGreaterThanOrEqual(19000);
  });

  it('builds operator segments with server-side counts and previews (P8.7)', async () => {
    const sellers = [
      { sellerId: 'S1', type: 'tenant' },
      { sellerId: 'S2', type: 'tenant' },
      { sellerId: 'S3', type: 'sub_vendor' },
      { sellerId: 'S4', type: 'independent' },
    ];
    const svc = catalogService({
      sellers: { find: jest.fn(() => chain(sellers)) },
      listings: {
        aggregate: jest.fn(async () => [
          { _id: 'S1', count: 2 },
          { _id: 'S2', count: 1 },
          { _id: 'S3', count: 4 },
          { _id: 'S4', count: 2 },
        ]),
        find: jest.fn((filter: any) =>
          chain((filter.sellerId?.$in ?? ['S1']).map((sid: string, i: number) => ({ ...liveListing, _id: `l-${sid}-${i}`, listingId: `LST-${sid}-${i}`, sellerId: sid }))),
        ),
        countDocuments: jest.fn(async () => 0),
      },
    });
    const segments = await svc.segments('comp_tenant');
    expect(segments.map((s: any) => [s.type, s.title, s.count])).toEqual([
      ['sub_vendor', 'Partner fleets', 4],
      ['tenant', 'Rental companies', 3],
      ['independent', 'Owner-operators', 2],
    ]);
    expect(segments[0].listings).toHaveLength(1);
    expect(segments[0].listings[0].instantBook).toBe(false);
    const aggMatch = svc.listings.aggregate.mock.calls[0][0][0].$match;
    expect(aggMatch).toEqual({ status: 'live', sellerId: { $in: ['S1', 'S2', 'S3', 'S4'] } });
    expect(svc.listings.find.mock.calls[0][0].sellerId.$in).toEqual(['S1', 'S2']);
    expect(svc.listings.find.mock.calls[1][0].sellerId.$in).toEqual(['S3']);
    expect(svc.listings.find.mock.calls[2][0].sellerId.$in).toEqual(['S4']);
  });

  it('applies the other filters to category counts but ignores the selected category (P8.2)', async () => {
    const svc = catalogService({ sellers: { find: jest.fn(() => chain([{ sellerId: 'S1' }])) } });
    svc.listings.aggregate = jest.fn(async () => []);
    svc.listings.distinct = jest.fn(async () => []);
    svc.listings.find = jest.fn(() => chain([]));
    svc.listings.countDocuments = jest.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    const facets = await svc.facets({ companyId: 'comp_tenant', city: 'Hyderabad', assetClass: 'car', instantBook: '1' });
    const match = svc.listings.aggregate.mock.calls[0][0][0].$match;
    expect(match['location.city']).toEqual({ $regex: 'Hyderabad', $options: 'i' });
    expect(match.instantBook).toBe(true);
    expect(match.assetClass).toBeUndefined();
    expect(facets.flags).toEqual({ oneWay: 2, instantBook: 3 });
    // Flag counts ignore the flag being counted so its chip keeps a stable count.
    const oneWayQuery = svc.listings.countDocuments.mock.calls[0][0];
    const instantQuery = svc.listings.countDocuments.mock.calls[1][0];
    expect(oneWayQuery.oneWay).toBeUndefined();
    expect(oneWayQuery.instantBook).toBeUndefined();
    expect(oneWayQuery['oneWay.enabled']).toBe(true);
    expect(instantQuery.instantBook).toBe(true);
  });

  it('adds the one-way fee only when the listing allows it (P3)', async () => {
    const enabled = catalogService({
      listings: { findById: jest.fn(() => chain({ ...liveListing, oneWay: { enabled: true, flatFee: 800 } })) },
    });
    const quote = await enabled.quote({ listingId: 'l1', from: '2026-12-20T00:00:00Z', to: '2026-12-22T00:00:00Z', oneWay: true, dropOff: 'Pune' });
    expect(quote.lineItems).toEqual(
      expect.arrayContaining([expect.objectContaining({ label: 'One-way drop-off fee', amount: 800 })]),
    );
    expect(quote.subtotal).toBe(6800);
    const payload = enabled.verifyQuote(quote.quoteToken);
    expect(payload.oneWay).toBe(true);
    expect(payload.dropOff).toBe('Pune');

    const disabled = catalogService();
    await expect(
      disabled.quote({ listingId: 'l1', from: '2026-12-20T00:00:00Z', to: '2026-12-22T00:00:00Z', oneWay: true }),
    ).rejects.toThrow('does not allow one-way');
  });

  it('rejects tampered and expired quote tokens', async () => {    const svc = catalogService();
    const quote = await svc.quote({ listingId: 'l1', from: '2026-12-20T00:00:00Z', to: '2026-12-22T00:00:00Z' });
    const [body, sig] = quote.quoteToken.split('.');
    const tampered = Buffer.from(JSON.stringify({ ...svc.verifyQuote(quote.quoteToken), total: 1 })).toString('base64url');
    expect(() => svc.verifyQuote(`${tampered}.${sig}`)).toThrow('Invalid quote token');
    const expired = svc.signQuote({ ...svc.verifyQuote(quote.quoteToken), exp: Date.now() - 1000 });
    expect(() => svc.verifyQuote(expired)).toThrow('expired');
    expect(body).toBeTruthy();
  });
});

describe('marketplace booking (D5/D6)', () => {
  it('requires privacy consent', async () => {
    const svc = bookingService();
    await expect(
      svc.create({ quoteToken: 'x', consent: false, customer: { name: 'A', phone: '9876543210' } }),
    ).rejects.toThrow('consent');
  });

  it('creates the quote + booking and stamps the marketplace linkage', async () => {
    const svc = bookingService();
    const result = await svc.create({ quoteToken: 'x', consent: true, customer: { name: 'A', phone: '9876543210' } });

    expect(svc.quotes.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'Accepted', total: 7080 }));
    expect(svc.bookingsService.createBooking).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'comp_tenant' }),
      expect.objectContaining({ quoteId: 'quote1', customerId: 'cust1', branchId: 'br1' }),
    );
    expect(svc.bookings.updateOne).toHaveBeenCalledWith(
      { _id: 'bk1' },
      {
        $set: expect.objectContaining({
          marketplace: true,
          marketplaceListingId: 'LST-1',
          sellerId: 'SEL-1',
          commissionSnapshot: expect.objectContaining({ commissionAmount: 600 }),
        }),
      },
    );
    expect(result.booking.bookingNumber).toBe('BK-1');
  });

  it('auto-confirms instant-book listings and notifies as confirmed (P7.3)', async () => {
    const svc = bookingService({
      listings: { findOne: jest.fn(() => chain({ ...liveListing, instantBook: true })) },
    });
    svc.events = { publish: jest.fn() };
    const result = await svc.create({ quoteToken: 'x', consent: true, customer: { name: 'A', phone: '9876543210' } });

    expect(svc.bookingsService.transition).toHaveBeenCalledWith(
      expect.anything(),
      'bk1',
      'Confirmed',
      expect.stringMatching(/Instant book/),
    );
    expect(result.booking.status).toBe('Confirmed');
    expect(result.booking.instantBook).toBe(true);
    expect(result.message).toMatch(/Instant book confirmed/);
    expect(svc.bookings.updateOne).toHaveBeenCalledWith(
      { _id: 'bk1' },
      { $set: expect.objectContaining({ instantBook: true, marketplace: true }) },
    );
    expect(svc.events.publish).toHaveBeenCalledWith(
      'marketplace.booking.confirmed',
      'comp_tenant',
      expect.objectContaining({ instantBook: true, status: 'Confirmed', message: 'Instant book confirmed' }),
    );
    expect(svc.events.publish).not.toHaveBeenCalledWith('marketplace.booking.created', expect.anything(), expect.anything());
    expect(svc.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'marketplace.booking.instant-confirm' }),
    );
  });

  it('falls back to a pending request if instant auto-confirm is not allowed', async () => {
    const svc = bookingService({
      listings: { findOne: jest.fn(() => chain({ ...liveListing, instantBook: true })) },
      bookingsService: {
        createBooking: jest.fn(async () => ({ _id: 'bk1', bookingNumber: 'BK-1', status: 'Pending', scheduledAt: new Date() })),
        transition: jest.fn(async () => {
          throw new Error('not allowed');
        }),
      },
    });
    svc.events = { publish: jest.fn() };
    const result = await svc.create({ quoteToken: 'x', consent: true, customer: { name: 'A', phone: '9876543210' } });

    expect(result.booking.status).toBe('Pending');
    expect(result.message).toMatch(/Booking request created/);
    expect(svc.events.publish).toHaveBeenCalledWith(
      'marketplace.booking.created',
      'comp_tenant',
      expect.objectContaining({ instantBook: true, status: 'Pending' }),
    );
  });

  it('keeps non-instant listings as pending requests', async () => {
    const svc = bookingService();
    svc.events = { publish: jest.fn() };
    const result = await svc.create({ quoteToken: 'x', consent: true, customer: { name: 'A', phone: '9876543210' } });
    expect(result.booking.status).toBe('Pending');
    expect(result.booking.instantBook).toBe(false);
    expect(svc.bookingsService.transition).not.toHaveBeenCalled();
    expect(svc.events.publish).toHaveBeenCalledWith(
      'marketplace.booking.created',
      'comp_tenant',
      expect.objectContaining({ instantBook: false, status: 'Pending' }),
    );
  });

  it('refuses a listing that is no longer live and cleans up nothing on success', async () => {
    const svc = bookingService({ listings: { findOne: jest.fn(() => chain({ ...liveListing, status: 'paused' })) } });
    await expect(svc.create({ quoteToken: 'x', consent: true, customer: { name: 'A', phone: '9876543210' } })).rejects.toThrow('Listing not found');
    expect(svc.bookingsService.createBooking).not.toHaveBeenCalled();
  });

  it('rejects overlapping dates using existing marketplace bookings', async () => {
    const svc = bookingService({
      bookings: {
        find: jest.fn(() =>
          chain([
            { scheduledAt: new Date('2026-12-21T00:00:00Z'), estimatedHours: 24, bookingNumber: 'BK-OLD' },
          ]),
        ),
      },
    });
    await expect(svc.create({ quoteToken: 'x', consent: true, customer: { name: 'A', phone: '9876543210' } })).rejects.toThrow('no longer available');
  });

  it('only confirms Pending bookings and only inside the seller scope', async () => {
    const confirmed: any = { companyId: 'comp_tenant', branchId: 'br1', sellerId: 'SEL-1', status: 'Confirmed' };
    let svc = bookingService({ bookings: { findOne: jest.fn(() => chain(confirmed)) } });
    await expect(svc.sellerAction({ sub: 'u1', role: 'VENDOR_ADMIN', companyId: 'comp_tenant' } as any, 'bk1', 'confirm')).rejects.toThrow('Cannot confirm');

    const pending: any = { companyId: 'comp_tenant', branchId: 'br1', sellerId: 'SEL-1', status: 'Pending' };
    svc = bookingService({ bookings: { findOne: jest.fn(() => chain(pending)) } });
    await svc.sellerAction({ sub: 'u1', role: 'VENDOR_ADMIN', companyId: 'comp_tenant' } as any, 'bk1', 'confirm');
    expect(svc.bookingsService.transition).toHaveBeenCalledWith(expect.anything(), 'bk1', 'Confirmed', expect.any(String));

    const notMine = bookingService({ bookings: { findOne: jest.fn(() => chain(null)) } });
    await expect(notMine.sellerAction({ sub: 'u1', role: 'VENDOR_ADMIN', companyId: 'comp_tenant' } as any, 'bk9', 'confirm')).rejects.toThrow('Booking not found');
  });
});
