import { MarketplaceCatalogService } from './marketplace-catalog.service';

function chain(result: any) {
  const q: any = { sort: () => q, skip: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

function catalogService() {
  const svc: any = Object.create(MarketplaceCatalogService.prototype);
  const find = jest.fn((_filter: any) => chain([]));
  svc.sellers = { find: jest.fn(() => chain([{ sellerId: 'S1' }])), findOne: jest.fn(() => chain(null)) };
  svc.listings = { find, countDocuments: jest.fn(async () => 0) };
  svc.rules = { findOne: jest.fn(() => chain(null)) };
  svc.bookings = { find: jest.fn(() => chain([])) };
  return { svc, find };
}

describe('marketplace trip search filters (Phase 3)', () => {
  it('filters one-way trips by origin city/area and destination drop-off allowance', async () => {
    const { svc, find } = catalogService();
    await svc.list({
      companyId: 'comp_tenant',
      origin: 'Hyderabad',
      destination: 'Pune',
      oneWay: '1',
      passengers: 4,
    } as any);
    const [filter] = find.mock.calls[0];
    expect(filter['oneWay.enabled']).toBe(true);
    expect(filter.$and).toEqual(
      expect.arrayContaining([
        { $or: [{ 'location.city': { $regex: 'Hyderabad', $options: 'i' } }, { 'location.area': { $regex: 'Hyderabad', $options: 'i' } }] },
        {
          $or: [
            { 'oneWay.dropOffBranches': { $exists: false } },
            { 'oneWay.dropOffBranches': { $size: 0 } },
            { 'oneWay.dropOffBranches': { $regex: 'Pune', $options: 'i' } },
          ],
        },
        { $or: [{ 'vehicleSnapshot.seats': { $gte: 4 } }, { 'specs.seats': { $gte: 4 } }] },
      ]),
    );
    // The old snapshot-only seats filter must no longer be used at the top level.
    expect(filter['vehicleSnapshot.seats']).toBeUndefined();
  });

  it('excludes vehicles with fewer seats than the passenger count', async () => {
    const { svc, find } = catalogService();
    await svc.list({ companyId: 'comp_tenant', passengers: 7 } as any);
    const [filter] = find.mock.calls[0];
    expect(filter.$and).toEqual([
      { $or: [{ 'vehicleSnapshot.seats': { $gte: 7 } }, { 'specs.seats': { $gte: 7 } }] },
    ]);

    // `seats` (legacy param) behaves the same as passengers.
    find.mockClear();
    await svc.list({ companyId: 'comp_tenant', seats: 5 } as any);
    expect(find.mock.calls[0][0].$and).toEqual([
      { $or: [{ 'vehicleSnapshot.seats': { $gte: 5 } }, { 'specs.seats': { $gte: 5 } }] },
    ]);
  });

  it('keeps origin, destination and passenger clauses alongside a text query', async () => {
    const { svc, find } = catalogService();
    await svc.list({ companyId: 'comp_tenant', q: 'Innova', origin: 'Hyderabad', oneWay: '1' } as any);
    const [filter] = find.mock.calls[0];
    expect(filter.$or).toEqual(
      expect.arrayContaining([
        { title: { $regex: 'Innova', $options: 'i' } },
        { 'vehicleSnapshot.make': { $regex: 'Innova', $options: 'i' } },
      ]),
    );
    expect(filter.$and).toHaveLength(1);
    expect(filter.$and[0].$or[0]['location.city']).toEqual({ $regex: 'Hyderabad', $options: 'i' });
    expect(filter['oneWay.enabled']).toBe(true);
    expect(filter.effectiveDailyRate).toBeUndefined();
  });

  it('round-trip mode only filters by origin and passengers (no drop-off constraint)', async () => {
    const { svc, find } = catalogService();
    await svc.list({ companyId: 'comp_tenant', origin: 'Hyderabad', passengers: 5 } as any);
    const [filter] = find.mock.calls[0];
    expect(filter.$and).toHaveLength(2);
    expect(JSON.stringify(filter.$and)).not.toContain('dropOffBranches');
    expect(filter['oneWay.enabled']).toBeUndefined();
  });

  it('filters by JSON catalog state/country scope, area and fails closed on unknown scope', async () => {
    const { svc, find } = catalogService();
    await svc.list({ companyId: 'comp_tenant', state: 'Telangana', area: 'Hitech City' } as any);
    let [filter] = find.mock.calls[0];
    expect(filter['location.area']).toEqual({ $regex: 'Hitech City', $options: 'i' });
    const stateClause = filter.$and.find((clause: any) => clause['location.city']?.$in);
    expect(stateClause['location.city'].$in.some((rx: RegExp) => rx.test('Hyderabad'))).toBe(true);
    expect(stateClause['location.city'].$in.some((rx: RegExp) => rx.test('Pune'))).toBe(false);

    find.mockClear();
    await svc.list({ companyId: 'comp_tenant', country: 'India' } as any);
    [filter] = find.mock.calls[0];
    const countryClause = filter.$and.find((clause: any) => clause['location.city']?.$in);
    expect(countryClause['location.city'].$in.some((rx: RegExp) => rx.test('Bengaluru'))).toBe(true);

    find.mockClear();
    await svc.list({ companyId: 'comp_tenant', state: 'Atlantis' } as any);
    [filter] = find.mock.calls[0];
    const unknownClause = filter.$and.find((clause: any) => clause['location.city']?.$in);
    expect(unknownClause['location.city'].$in).toEqual([]);
  });

  it('filters by pincode scope across exact PIN, city/district and place candidates', async () => {
    const { svc, find } = catalogService();
    await svc.list({ companyId: 'comp_tenant', pincode: '500081' } as any);
    let [filter] = find.mock.calls[0];
    const pinClause = filter.$and.find((clause: any) => clause.$or?.some((row: any) => row['location.pincode']));
    expect(pinClause).toBeTruthy();
    expect(pinClause.$or).toEqual(
      expect.arrayContaining([
        { 'location.pincode': '500081' },
        expect.objectContaining({ 'location.city': { $in: expect.any(Array) } }),
      ]),
    );
    const cityRegexes = pinClause.$or.find((row: any) => row['location.city'])['location.city'].$in;
    expect(cityRegexes.some((rx: RegExp) => rx.test('Hyderabad'))).toBe(true);

    find.mockClear();
    await svc.list({ companyId: 'comp_tenant', pincode: '999999' } as any);
    [filter] = find.mock.calls[0];
    expect(filter.$and).toEqual(expect.arrayContaining([{ _id: { $in: [] } }]));
  });
});
