import { BadRequestException, NotFoundException } from '@nestjs/common';
import { MarketplaceBookingService, marketplaceTripForAssetClass } from './marketplace-booking.service';

function chain(result: any) {
  const q: any = {
    sort: () => q,
    limit: () => q,
    select: () => q,
    lean: async () => result,
  };
  return q;
}

const portalCustomer = {
  _id: 'cust-tenant',
  userId: 'user-1',
  name: 'Srikanth Rao',
  phone: '+91 98765 49999',
  email: 'srikanth@gmail.com',
};

const seller = {
  sellerId: 'SEL-1',
  ownerCompanyId: 'comp_tenant',
  displayName: 'Demo Fleet Co',
  status: 'approved',
  marketplaceEnabled: true,
};

const booking = {
  _id: 'bk-1',
  bookingNumber: 'BK-PORTAL-1',
  companyId: 'comp_tenant',
  customerId: 'cust-tenant',
  sellerId: 'SEL-1',
  marketplace: true,
  marketplaceListingId: 'LST-1',
  status: 'Pending',
  assetClass: 'bus',
};

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(MarketplaceBookingService.prototype);
  svc.sellers = { findOne: jest.fn(() => chain(seller)) };
  svc.customers = { findOne: jest.fn(() => chain(portalCustomer)) };
  svc.branches = { findOne: jest.fn(() => chain({ _id: 'br1', companyId: 'comp_tenant', active: true })) };
  svc.listings = {
    findOne: jest.fn(() =>
      chain({
        _id: 'l1',
        listingId: 'LST-1',
        title: 'Demo bus - Demo Fleet Co',
        assetClass: 'bus',
        status: 'live',
        ownerCompanyId: 'comp_tenant',
        branchId: 'br1',
        expected: true,
        sellerId: 'SEL-1',
        instantBook: false,
      }),
    ),
  };
  svc.rides = { findOne: jest.fn(() => chain(null)) };
  svc.quotes = { findById: jest.fn(() => chain(null)) };
  svc.drivers = { findById: jest.fn(() => chain(null)) };
  svc.bookings = {
    findOne: jest.fn(() => chain(booking)),
    find: jest.fn(() => chain(overrides.rows ?? [])),
    findById: jest.fn(() => chain(booking)),
    updateOne: jest.fn(async () => undefined),
    ...overrides.bookings,
  };
  svc.catalog = {
    verifyQuote: jest.fn(() => ({
      listingId: 'LST-1',
      sellerId: 'SEL-1',
      from: '2028-02-01T04:00:00.000Z',
      to: '2028-02-02T04:00:00.000Z',
      lineItems: [],
      subtotal: 5000,
      tax: 900,
      total: 5900,
      deposit: 0,
    })),
    commissionSnapshot: jest.fn(),
    ...overrides.catalog,
  };
  svc.ledger = { postBookingEntries: jest.fn(async () => undefined) };
  svc.audit = { write: jest.fn(async () => undefined) };
  svc.events = { publish: jest.fn() };
  svc.bookingsService = { transition: jest.fn(async () => undefined) };
  svc.messaging = null;
  svc.assertAvailable = jest.fn(async () => undefined);
  svc.resolveBranch = jest.fn(async () => ({ _id: 'br1', companyId: 'comp_tenant', active: true }));
  svc.findOrCreateCustomer = jest.fn(async () => portalCustomer);
  svc.persistBooking = jest.fn(async (...args: any[]) => ({ ok: true, args }));
  return { svc };
}

describe('portal marketplace booking ownership + cross-workspace linking', () => {
  it('books under the portal user even when the seller belongs to another company', async () => {
    const { svc } = service();
    svc.sellers.findOne = jest.fn(() => chain({ ...seller, ownerCompanyId: 'comp_independent' }));
    svc.listings.findOne = jest.fn(() =>
      chain({
        _id: 'l1',
        listingId: 'LST-1',
        title: 'Demo bus - Demo Independent',
        assetClass: 'bus',
        status: 'live',
        ownerCompanyId: 'comp_independent',
        branchId: 'br1',
        sellerId: 'SEL-1',
        instantBook: false,
      }),
    );
    const payload = { sub: 'user-1', companyId: 'comp_tenant', customerId: 'cust-tenant' };
    const result: any = await svc.createForCustomer(payload, {
      quoteToken: 'qt-1',
      consent: true,
      notes: 'Family trip',
      customer: { name: 'Srikanth Rao', phone: '9876549999', email: 'srikanth@gmail.com' },
      tripDetails: { consignor: 'Shipper', consignee: 'Receiver', loadType: 'FMCG' },
    });
    expect(result.ok).toBe(true);
    expect(svc.resolveBranch).toHaveBeenCalledWith('comp_independent', 'br1');
    expect(svc.findOrCreateCustomer).toHaveBeenCalledWith(
      'comp_independent',
      'br1',
      expect.objectContaining({ phone: '9876549999' }),
    );
    // Trailing persistBooking args carry portal linkage + class trip details.
    expect(svc.persistBooking.mock.calls[0].slice(-2)).toEqual([
      'user-1',
      { consignor: 'Shipper', consignee: 'Receiver', loadType: 'FMCG' },
    ]);
  });

  it('rejects portal booking when the authenticated customer has no CRM profile', async () => {
    const { svc } = service();
    svc.customers.findOne = jest.fn(() => chain(null));
    await expect(
      svc.createForCustomer({ sub: 'user-1', companyId: 'comp_tenant' }, { quoteToken: 'qt-1', consent: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('returns bookings linked by customerId OR marketplaceCustomerUserId', async () => {
    const { svc } = service();
    const payload = { sub: 'user-1', companyId: 'comp_tenant' };
    await svc.myCustomerBookings(payload);
    expect(svc.bookings.find).toHaveBeenCalledWith({
      $or: [{ customerId: 'cust-tenant' }, { marketplaceCustomerUserId: 'user-1' }],
      marketplace: true,
    });

    const detail = await svc.myCustomerBookingDetail(payload, 'BK-PORTAL-1');
    expect(detail.bookingNumber).toBe('BK-PORTAL-1');
    expect(svc.bookings.findOne).toHaveBeenCalledWith({
      $and: [
        { $or: [{ bookingNumber: 'BK-PORTAL-1' }] },
        { $or: [{ customerId: 'cust-tenant' }, { marketplaceCustomerUserId: 'user-1' }] },
        { marketplace: true },
      ],
    });
  });

  it('keeps portal detail not found when the customer profile is absent', async () => {
    const { svc } = service();
    svc.customers.findOne = jest.fn(() => chain(null));
    await expect(
      svc.myCustomerBookingDetail({ sub: 'user-1', companyId: 'comp_tenant' }, 'BK-PORTAL-1'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('links authenticated ride bookings to the portal user and resolves the customer from token', async () => {
    const { svc } = service();
    svc.rides.findOne = jest.fn(() =>
      chain({
        _id: 'ride-1',
        rideId: 'ride-1',
        sellerId: 'SEL-1',
        ownerCompanyId: 'comp_tenant',
        route: { start: 'Hyderabad', end: 'Vijayawada' },
        departureAt: new Date(Date.now() + 86_400_000),
        seats: 12,
        seatsBooked: 0,
        basePrice: 800,
        stops: [],
        extras: [],
        assetClass: 'tempo',
      }),
    );
    svc.rides.findOneAndUpdate = jest.fn(() => chain({ ...svc.rides.findOne(), seatsBooked: 1 }));
    svc.persistBooking = jest.fn(async (...args: any[]) => ({ booking: { bookingNumber: 'BK-RIDE-1' }, args }));
    const payload = { sub: 'user-1', companyId: 'comp_tenant' };
    const res: any = await svc.createRideBookingForCustomer(payload, 'ride-1', {
      seats: 1,
      extras: [],
      consent: true,
    });
    expect(res.booking.bookingNumber).toBe('BK-RIDE-1');
    expect(svc.persistBooking.mock.calls[0].slice(-3)).toEqual(['user-1', 'user-1', undefined]);
    expect(svc.findOrCreateCustomer).toHaveBeenCalledWith(
      'comp_tenant',
      'br1',
      expect.objectContaining({ name: 'Srikanth Rao', phone: '+91 98765 49999' }),
    );
  });

  it('fills class-specific trip defaults so truck, bus and equipment marketplace bookings pass template validation', () => {
    const base = { pickup: 'Hyderabad', drop: 'Pune' };
    const customer = { name: 'Asha Rao', phone: '+91 98765 43210' };
    expect(marketplaceTripForAssetClass('truck', base, customer)).toEqual(
      expect.objectContaining({
        consignor: 'Asha Rao',
        consignee: 'Asha Rao',
        loadType: expect.stringMatching(/general goods/i),
      }),
    );
    expect(marketplaceTripForAssetClass('bus', base, customer).manifest).toEqual([
      { name: 'Asha Rao', phone: '+91 98765 43210' },
    ]);
    expect(marketplaceTripForAssetClass('jcb', base, customer).site).toBe('Pune');
    expect(marketplaceTripForAssetClass('crane', base, customer).site).toBe('Pune');
    expect(marketplaceTripForAssetClass('equipment', base, customer).site).toBe('Pune');
    expect(marketplaceTripForAssetClass('car', base, customer)).toEqual(base);
  });

  it('honours class-specific trip details supplied by the customer and ignores unrelated fields', () => {
    const base = { pickup: 'Hyderabad', drop: 'Pune' };
    const customer = { name: 'Asha Rao', phone: '+91 98765 43210' };
    const truck = marketplaceTripForAssetClass('truck', base, customer, {
      consignor: 'Shipper Co',
      consignee: 'Receiver Ltd',
      loadType: 'FMCG',
      pickup: 'Tampered pickup',
    });
    expect(truck).toEqual(
      expect.objectContaining({
        pickup: 'Hyderabad',
        consignor: 'Shipper Co',
        consignee: 'Receiver Ltd',
        loadType: 'FMCG',
      }),
    );
    const bus = marketplaceTripForAssetClass('bus', base, customer, {
      manifest: ['Asha Rao', { name: 'Ravi Kumar', phone: '9876500000' }, '   '],
    });
    expect(bus.manifest).toEqual([
      { name: 'Asha Rao' },
      { name: 'Ravi Kumar', phone: '9876500000' },
    ]);
    const jcb = marketplaceTripForAssetClass('jcb', base, customer, { site: 'Gachibowli site' });
    expect(jcb.site).toBe('Gachibowli site');
  });

  it('tenant admin booking detail is company-scoped and returns admin viewer', async () => {
    const { svc } = service();
    const detail = await svc.sellerBookingDetail(
      { sub: 'admin-1', companyId: 'comp_tenant', role: 'TENANT_ADMIN' } as any,
      'BK-PORTAL-1',
    );
    expect(detail.viewer).toBe('admin');
    expect(svc.bookings.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ marketplace: true, companyId: 'comp_tenant' }),
    );
    const outOfCompany = service();
    outOfCompany.svc.bookings.findOne = jest.fn(() => chain(null));
    await expect(
      outOfCompany.svc.sellerBookingDetail(
        { sub: 'admin-1', companyId: 'comp_tenant', role: 'TENANT_ADMIN' } as any,
        'BK-OTHER',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
