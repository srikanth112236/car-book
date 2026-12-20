import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MarketplaceSavedSearchesService } from './marketplace-saved-searches.service';

function chain(result: any) {
  const q: any = { sort: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

const customer = { _id: 'cust1', name: 'Asha Rao', email: 'asha@example.com', phone: '+91 98765 43210' };
const payload = { companyId: 'comp_1', sub: 'user-c1', email: 'asha@example.com' };

function sampleSearch(overrides: Record<string, any> = {}) {
  return {
    _id: 's1',
    companyId: 'comp_1',
    customerId: 'cust1',
    name: 'Bikes in Hyderabad',
    filters: { assetClass: 'bike', city: 'Hyderabad' },
    query: '?assetClass=bike&city=Hyderabad',
    alertsEnabled: true,
    createdAt: new Date('2026-12-18T09:00:00.000Z'),
    updatedAt: new Date('2026-12-18T09:00:00.000Z'),
    ...overrides,
  };
}

function makeService(overrides: Record<string, any> = {}) {
  const searches = {
    find: jest.fn(() => chain(overrides.searchRows ?? [sampleSearch()])),
    findOne: jest.fn(() => chain(overrides.searchRow === undefined ? null : overrides.searchRow)),
    create: jest.fn(async (doc: any) => ({ _id: 'new-search', ...doc })),
    updateOne: jest.fn(async () => ({ modifiedCount: 1 })),
    deleteOne: jest.fn(async () => ({ deletedCount: 1 })),
    countDocuments: jest.fn(async () => overrides.searchCount ?? 1),
  };
  const alerts = {
    findOne: jest.fn(() => chain(overrides.existingAlert ?? null)),
    create: jest.fn(async (doc: any) => ({ _id: 'alert1', ...doc })),
    deleteMany: jest.fn(async () => ({ deletedCount: 1 })),
  };
  const customers = {
    findOne: jest.fn(() => chain(overrides.customer === null ? null : overrides.customer ?? customer)),
  };
  const catalog: any = {
    countMatches: jest.fn(async () => overrides.matchCount ?? 4),
    doesListingMatch: jest.fn(async (_id: string, _filters: any) => overrides.doesMatch !== false),
  };
  const events = { publish: jest.fn() };
  const svc = new MarketplaceSavedSearchesService(
    searches as any,
    alerts as any,
    customers as any,
    catalog as any,
    events as any,
  );
  return { svc, searches, alerts, customers, catalog, events };
}

const listing = {
  _id: 'listing-doc-1',
  listingId: 'lst_alert_1',
  title: 'E2E Alert Bike',
  status: 'live',
  sellerId: 'SEL-1',
  location: { city: 'Hyderabad', area: 'Hitech City' },
};

describe('marketplace saved searches + alerts (Phase 7)', () => {
  it('lists a customer saved searches with live match counts', async () => {
    const { svc, searches, catalog, alerts } = makeService({ searchRows: [sampleSearch()], matchCount: 6 });
    const rows = await svc.list(payload);
    expect(searches.find).toHaveBeenCalledWith({ companyId: 'comp_1', customerId: 'cust1' });
    expect(catalog.countMatches).toHaveBeenCalledWith({ assetClass: 'bike', city: 'Hyderabad' });
    expect(rows).toEqual([
      expect.objectContaining({
        _id: 's1',
        name: 'Bikes in Hyderabad',
        alertsEnabled: true,
        matchCount: 6,
        query: '?assetClass=bike&city=Hyderabad',
      }),
    ]);
    expect(alerts.findOne).not.toHaveBeenCalled();
  });

  it('sanitizes filters, derives a name, stores the query and dedupes identical searches', async () => {
    const { svc, searches, catalog, events } = makeService({ matchCount: 3 });
    const created = await svc.create(payload, {
      filters: {
        assetClass: 'bike',
        city: '  Hyderabad  ',
        minPrice: 500,
        maxPrice: '2500',
        instantBook: '1',
        withDriver: false,
        unknownKey: 'drop me',
        q: '   ',
      },
      query: '?assetClass=bike&city=Hyderabad',
      alertsEnabled: true,
    });
    expect(searches.create).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_1',
        customerId: 'cust1',
        name: 'Bike / scooter in Hyderabad instant book self-drive ₹500–2500/day',
        query: '?assetClass=bike&city=Hyderabad',
        alertsEnabled: true,
        filters: { assetClass: 'bike', city: 'Hyderabad', minPrice: 500, maxPrice: '2500', instantBook: '1', withDriver: false },
      }),
    );
    expect(created.matchCount).toBe(3);
    expect(catalog.countMatches).toHaveBeenCalledWith(expect.objectContaining({ assetClass: 'bike' }));
    expect(events.publish).not.toHaveBeenCalled();

    // Saving the same query again updates the existing row instead of duplicating.
    const dup = makeService({ searchRow: sampleSearch() });
    const updated = await dup.svc.create(payload, {
      name: 'Hyderabad bikes',
      filters: { assetClass: 'bike', city: 'Hyderabad' },
      query: '?assetClass=bike&city=Hyderabad',
    });
    expect(dup.searches.create).not.toHaveBeenCalled();
    expect(dup.searches.updateOne).toHaveBeenCalledWith(
      { _id: 's1' },
      { $set: { name: 'Hyderabad bikes', filters: { assetClass: 'bike', city: 'Hyderabad' }, alertsEnabled: true } },
    );
    expect(updated.name).toBe('Hyderabad bikes');

    // Query without a leading ? gets normalised; unsafe query text is rejected.
    const auto = makeService();
    await auto.svc.create(payload, { filters: { assetClass: 'bike' }, query: 'assetClass=bike' });
    expect(auto.searches.create).toHaveBeenCalledWith(expect.objectContaining({ query: '?assetClass=bike' }));
    await expect(
      auto.svc.create(payload, { filters: { assetClass: 'bike' }, query: '?q=<script>' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const full = makeService({ searchCount: 25 });
    await expect(full.svc.create(payload, { filters: { city: 'Pune' } })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('persists local-delivery search filters + query and derives a readable delivery name (Chunk 1.2)', async () => {
    const { svc, searches } = makeService({ matchCount: 0 });
    const filters = {
      mode: 'delivery',
      lat: 12.9716,
      lng: 77.5946,
      radiusKm: 10,
      weightKg: 2,
      volumeCbm: 0.05,
      pickupPincode: '560001',
      dropPincode: '560034',
      itemType: 'small_parcel',
      sameDay: '1',
      loadingHelp: true,
      declaredValue: 2500,
      bogusKey: 'drop me',
    };
    const created = await svc.create(payload, { filters });
    expect(searches.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Local delivery 560001 → 560034 ≤10 km 2 kg small parcel',
        filters: {
          mode: 'delivery',
          lat: 12.9716,
          lng: 77.5946,
          radiusKm: 10,
          weightKg: 2,
          volumeCbm: 0.05,
          pickupPincode: '560001',
          dropPincode: '560034',
          itemType: 'small_parcel',
          sameDay: '1',
          loadingHelp: true,
          declaredValue: 2500,
        },
        query:
          '?mode=delivery&lat=12.9716&lng=77.5946&radiusKm=10&weightKg=2&volumeCbm=0.05&pickupPincode=560001&dropPincode=560034&itemType=small_parcel&sameDay=1&loadingHelp=true&declaredValue=2500',
      }),
    );
    expect(created.filters.pickupPincode).toBe('560001');
    expect(created.filters.origin).toBeUndefined();
  });

  it('never alerts saved delivery searches with vehicle listings until Track 2 delivery supply exists', async () => {
    const deliverySearch = sampleSearch({
      _id: 'sd1',
      name: 'Local delivery 560001 → 560034',
      filters: { mode: 'delivery', pickupPincode: '560001', dropPincode: '560034' },
      query: '?mode=delivery&pickupPincode=560001&dropPincode=560034',
    });
    const vehicleSearch = sampleSearch({ _id: 'sv1' });
    const { svc, catalog, alerts } = makeService({ searchRows: [deliverySearch, vehicleSearch], doesMatch: true });
    catalog.doesListingMatch = jest.fn(async (_id: string, filters: any) => filters.mode !== 'delivery');
    const result = await svc.notifyForLiveListing(listing);
    expect(result).toEqual({ alerted: 1 });
    expect(catalog.doesListingMatch).toHaveBeenCalledTimes(1);
    expect(catalog.doesListingMatch).toHaveBeenCalledWith('listing-doc-1', vehicleSearch.filters);
    expect(alerts.create).toHaveBeenCalledTimes(1);
  });

  it('renames, toggles alerts, edits filters and removes saved searches for their owner only', async () => {
    const { svc, searches, alerts } = makeService({ searchRow: sampleSearch() });
    const renamed = await svc.update(payload, '507f1f77bcf86cd799439011', { name: 'Weekend bikes', alertsEnabled: false });
    expect(searches.findOne).toHaveBeenCalledWith({
      _id: '507f1f77bcf86cd799439011',
      companyId: 'comp_1',
      customerId: 'cust1',
    });
    expect(searches.updateOne).toHaveBeenCalledWith(
      { _id: 's1' },
      { $set: { name: 'Weekend bikes', alertsEnabled: false } },
    );
    expect(renamed.name).toBe('Weekend bikes');
    expect(renamed.alertsEnabled).toBe(false);

    const refiltered = await svc.update(payload, '507f1f77bcf86cd799439011', {
      filters: { assetClass: 'car', city: 'Pune', bogus: 1 },
      query: '?mode=vehicle&assetClass=car&city=Pune',
    });
    expect(searches.updateOne).toHaveBeenLastCalledWith(
      { _id: 's1' },
      { $set: { filters: { assetClass: 'car', city: 'Pune' }, query: '?mode=vehicle&assetClass=car&city=Pune' } },
    );
    expect(refiltered.filters).toEqual({ assetClass: 'car', city: 'Pune' });

    await expect(svc.update(payload, 'bad-id', { name: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    const missing = makeService({ searchRow: null });
    await expect(missing.svc.update(payload, '507f1f77bcf86cd799439011', { name: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const emptyName = makeService({ searchRow: sampleSearch() });
    await expect(emptyName.svc.update(payload, '507f1f77bcf86cd799439011', { name: '   ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );

    const removed = await svc.remove(payload, '507f1f77bcf86cd799439011');
    expect(searches.deleteOne).toHaveBeenCalledWith({
      _id: '507f1f77bcf86cd799439011',
      companyId: 'comp_1',
      customerId: 'cust1',
    });
    expect(alerts.deleteMany).toHaveBeenCalledWith({ searchId: '507f1f77bcf86cd799439011' });
    expect(removed).toEqual({ success: true });
    const notMine = makeService({ searchRow: null });
    notMine.searches.deleteOne = jest.fn(async () => ({ deletedCount: 0 }));
    await expect(notMine.svc.remove(payload, '507f1f77bcf86cd799439011')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('alerts matching active saved searches once per listing with a customer deep link', async () => {
    const matching = sampleSearch();
    const nonMatching = sampleSearch({ _id: 's2', name: 'Cars in Pune', filters: { assetClass: 'car', city: 'Pune' } });
    const { svc, searches, alerts, catalog, events } = makeService({
      searchRows: [matching, nonMatching],
      doesMatch: true,
    });
    catalog.doesListingMatch = jest.fn(async (_id: string, filters: any) => filters.assetClass === 'bike');

    const result = await svc.notifyForLiveListing(listing);
    expect(searches.find).toHaveBeenCalledWith({ alertsEnabled: true });
    expect(catalog.doesListingMatch).toHaveBeenCalledWith('listing-doc-1', matching.filters);
    expect(catalog.doesListingMatch).toHaveBeenCalledWith('listing-doc-1', nonMatching.filters);
    expect(alerts.create).toHaveBeenCalledTimes(1);
    expect(alerts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        searchId: 's1',
        companyId: 'comp_1',
        customerId: 'cust1',
        listingId: 'listing-doc-1',
        listingCode: 'lst_alert_1',
        listingTitle: 'E2E Alert Bike',
        alertedAt: expect.any(Date),
      }),
    );
    expect(searches.updateOne).toHaveBeenCalledWith(
      { _id: 's1' },
      { $set: { lastAlertedAt: expect.any(Date) } },
    );
    expect(events.publish).toHaveBeenCalledTimes(1);
    expect(events.publish).toHaveBeenCalledWith(
      'marketplace.search.matched',
      'comp_1',
      expect.objectContaining({
        customerId: 'cust1',
        searchId: 's1',
        searchName: 'Bikes in Hyderabad',
        listingId: 'listing-doc-1',
        listingTitle: 'E2E Alert Bike',
        city: 'Hyderabad',
        summary: 'New match for "Bikes in Hyderabad": E2E Alert Bike is now available in Hyderabad.',
        customerDeepLink: '/customer/marketplace/saved-searches',
      }),
    );
    expect(result).toEqual({ alerted: 1 });

    // A listing that was already alerted (e.g. reinstated) never re-notifies.
    const again = makeService({ existingAlert: { searchId: 's1', listingId: 'listing-doc-1' } });
    const dup = await again.svc.notifyForLiveListing(listing);
    expect(dup).toEqual({ alerted: 0 });
    expect(again.alerts.create).not.toHaveBeenCalled();
    expect(again.events.publish).not.toHaveBeenCalled();

    // Non-live listings are ignored entirely.
    const notLive = await svc.notifyForLiveListing({ ...listing, status: 'pending_review' });
    expect(notLive).toEqual({ alerted: 0 });
  });
});
