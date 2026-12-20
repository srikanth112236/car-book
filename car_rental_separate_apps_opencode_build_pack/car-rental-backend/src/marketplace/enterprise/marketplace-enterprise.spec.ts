import { MarketplaceEnterpriseService } from './marketplace-enterprise.service';

function chain(result: any) {
  const q: any = { select: () => q, sort: () => q, limit: () => q, lean: async () => result };
  return q;
}

const tenantUser = { sub: 'u-admin', companyId: 'comp_1', permissions: ['*'], role: 'TENANT_ADMIN' } as any;
const platformUser = { sub: 'u-super', companyId: 'platform_global', isPlatformSuperAdmin: true, permissions: ['*'], role: 'SUPERADMIN' } as any;

const sellerRows = [
  { sellerId: 'sel1', displayName: 'Demo Fleet Co' },
  { sellerId: 'sel2', displayName: 'Pune "Cars", Co' },
];
const customerRows = [
  { _id: 'c1', name: 'Asha Rao' },
  { _id: 'c2', name: 'Vikram, Shah' },
];
const bookingRows = [
  {
    bookingNumber: 'BK-1',
    status: 'Confirmed',
    assetClass: 'car',
    sellerId: 'sel1',
    customerId: 'c1',
    companyId: 'comp_1',
    pricingSnapshot: { total: 5000 },
    commissionSnapshot: { commissionAmount: 500 },
    scheduledAt: new Date('2027-01-10T04:00:00.000Z'),
    createdAt: new Date('2026-11-05T10:00:00.000Z'),
  },
  {
    bookingNumber: 'BK-2',
    status: 'Completed',
    assetClass: 'bike',
    sellerId: 'sel1',
    customerId: 'c2',
    companyId: 'comp_1',
    pricingSnapshot: { total: 3000 },
    commissionSnapshot: { commissionAmount: 300 },
    scheduledAt: new Date('2027-01-12T04:00:00.000Z'),
    createdAt: new Date('2026-11-20T10:00:00.000Z'),
  },
  {
    bookingNumber: 'BK-3',
    status: 'Cancelled',
    assetClass: 'car',
    sellerId: 'sel2',
    customerId: 'c1',
    companyId: 'comp_1',
    pricingSnapshot: { total: 4000 },
    commissionSnapshot: { commissionAmount: 400 },
    scheduledAt: new Date('2027-02-01T04:00:00.000Z'),
    createdAt: new Date('2026-12-02T10:00:00.000Z'),
  },
];

function makeService(overrides: Record<string, any> = {}) {
  const bookings = {
    find: jest.fn(() => chain(overrides.rows ?? bookingRows)),
  };
  const customers = { find: jest.fn(() => chain(overrides.customers ?? customerRows)) };
  const sellers = { find: jest.fn(() => chain(overrides.sellers ?? sellerRows)) };
  const listings = {
    countDocuments: jest.fn(async (filter: any) => (filter.status === 'live' ? 4 : 1)),
  };
  const audit = { write: jest.fn(async () => undefined) };
  const svc = new MarketplaceEnterpriseService(
    bookings as any,
    customers as any,
    sellers as any,
    listings as any,
    audit as any,
  );
  return { svc, bookings, customers, sellers, listings, audit };
}

describe('marketplace enterprise reporting + export (Phase 9)', () => {
  it('computes tenant-scoped GMV, commission, status mix, class mix, top sellers and monthly trend', async () => {
    const { svc, bookings, customers } = makeService();
    const overview = await svc.overview(tenantUser);
    expect(bookings.find).toHaveBeenCalledWith({ marketplace: true, companyId: 'comp_1' });
    expect(overview.scope).toEqual({ type: 'tenant', companyId: 'comp_1' });
    expect(overview.currency).toBe('INR');
    expect(overview.totals).toEqual({
      bookings: 3,
      confirmedBookings: 2,
      liveListings: 4,
      activeSellers: 2,
      pendingReview: 1,
      gmv: 8000,
      completedGmv: 3000,
      commissionEarned: 800,
      avgBookingValue: 4000,
      cancellationRatePct: 33.3,
    });
    expect(overview.statusBreakdown).toEqual({ Confirmed: 1, Completed: 1, Cancelled: 1 });
    expect(overview.byAssetClass).toEqual([
      { assetClass: 'car', label: 'Car', bookings: 2, gmv: 5000 },
      { assetClass: 'bike', label: 'Bike / scooter', bookings: 1, gmv: 3000 },
    ]);
    expect(overview.topSellers[0]).toEqual({
      sellerId: 'sel1',
      displayName: 'Demo Fleet Co',
      bookings: 2,
      gmv: 8000,
      commission: 800,
    });
    expect(overview.monthly).toEqual([
      { month: '2026-11', total: 8000, count: 2 },
      { month: '2026-12', total: 0, count: 1 },
    ]);
    expect(customers.find).not.toHaveBeenCalled();
  });

  it('scopes platform overview to all tenants or an explicit companyId', async () => {
    const all = await makeService().svc.overview(platformUser);
    expect(all.scope).toEqual({ type: 'platform', companyId: null });
    const filtered = await makeService().svc.overview(platformUser, 'comp_2');
    expect(filtered.scope).toEqual({ type: 'platform', companyId: 'comp_2' });
  });

  it('exports CSV with safe escaping, zeroed cancelled totals and an audit entry', async () => {
    const { svc, bookings, audit } = makeService();
    const csv = await svc.bookingsCsv(tenantUser);
    expect(bookings.find).toHaveBeenCalledWith({ marketplace: true, companyId: 'comp_1' });
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe(
      'Booking Number,Status,Asset Class,Seller,Customer,Scheduled At,Total (INR),Commission (INR),Created At',
    );
    expect(lines[1]).toContain('BK-1,Confirmed,Car,Demo Fleet Co,Asha Rao,2027-01-10T04:00:00.000Z,5000,500');
    expect(lines[2]).toContain('"Vikram, Shah"');
    expect(lines[3]).toContain('BK-3,Cancelled,Car,"Pune ""Cars"", Co",Asha Rao');
    expect(lines[3]).toContain(',0,0,');
    expect(audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_1',
        actorId: 'u-admin',
        action: 'marketplace.enterprise.export',
        after: { rows: 3, format: 'csv' },
      }),
    );
  });

  it('exports platform CSV across tenants when no company filter is provided', async () => {
    const { svc, bookings, audit } = makeService();
    const csv = await svc.bookingsCsv(platformUser);
    expect(bookings.find).toHaveBeenCalledWith({ marketplace: true });
    expect(csv.trim().split('\r\n')).toHaveLength(4);
    expect(audit.write).toHaveBeenCalledWith(expect.objectContaining({ entityId: 'platform' }));
  });
});
