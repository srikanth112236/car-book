import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MarketplaceBookingService } from './marketplace-booking.service';

function chain(result: any) {
  const q: any = { sort: () => q, skip: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

const seller = {
  sellerId: 'SEL-1',
  ownerCompanyId: 'comp_tenant',
  displayName: 'Demo Fleet Co',
  type: 'tenant',
  rating: 4.6,
  status: 'approved',
  marketplaceEnabled: true,
  contactName: 'Fleet Desk',
  phone: '+91 90000 11111',
  email: 'desk@demo-fleet.example',
  cancellationPolicy: { freeHours: 48, partialHours: 24, partialPct: 50 },
  vendorUserIds: ['user-vendor-1'],
};
const customer = { _id: 'cust1', name: 'Asha Rao', phone: '+91 98765 43210', email: 'asha@example.com' };
const driver = { name: 'Ravi Kumar', phone: '+91 90000 22222', email: 'ravi@demo-fleet.example' };

function sampleBooking(overrides: Record<string, any> = {}) {
  return {
    _id: 'bk-doc-1',
    bookingNumber: 'BK-LIFE-1',
    companyId: 'comp_tenant',
    branchId: 'br1',
    customerId: 'cust1',
    quoteId: 'quote1',
    sellerId: 'SEL-1',
    marketplace: true,
    marketplaceListingId: 'LST-1',
    status: 'Pending',
    assetClass: 'car',
    scheduledAt: new Date('2028-02-20T09:00:00.000Z'),
    estimatedHours: 24,
    withDriver: true,
    instantBook: false,
    marketplaceMode: 'request',
    marketplaceRequestedAt: new Date('2026-12-18T10:00:00.000Z'),
    marketplaceAcceptBy: new Date('2099-01-01T00:00:00.000Z'),
    marketplaceDeposit: 5000,
    createdAt: new Date('2026-12-18T10:00:00.000Z'),
    oneWay: true,
    dropOffLocation: { label: 'Pune' },
    ...overrides,
  };
}

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(MarketplaceBookingService.prototype);
  const booking = overrides.booking ?? sampleBooking();
  svc.sellers = { findOne: jest.fn(() => chain(seller)), find: jest.fn(() => chain([seller])) };
  svc.customers = { findOne: jest.fn(() => chain(customer)) };
  svc.drivers = { findById: jest.fn(() => chain(driver)) };
  svc.listings = {
    findOne: jest.fn(() => chain({ _id: 'l1', listingId: 'LST-1', title: 'Demo car - Demo Fleet Co', assetClass: 'car', location: { city: 'Hyderabad', area: 'Hitech City' } })),
    find: jest.fn(() => chain([])),
  };
  svc.rides = { findOne: jest.fn(() => chain(null)), find: jest.fn(() => chain([])) };
  svc.quotes = {
    findById: jest.fn(() =>
      chain({
        total: 7080,
        subtotal: 6000,
        tax: 1080,
        lineItems: [{ label: 'Rental - ₹3000/day × 2 days', amount: 6000 }],
        trip: { pickup: 'Hyderabad', drop: 'Pune', startDateTime: '2028-02-20T09:00:00.000Z' },
      }),
    ),
    find: jest.fn(() => chain([])),
    ...overrides.quotes,
  };
  svc.bookings = {
    findOne: jest.fn(() => chain(booking)),
    findById: jest.fn(() => chain({ ...booking, status: overrides.nextStatus ?? booking.status })),
    find: jest.fn(() => chain([])),
    updateOne: jest.fn(async () => undefined),
    ...overrides.bookings,
  };
  svc.bookingsService = {
    transition: jest.fn(async () => undefined),
    ...overrides.bookingsService,
  };
  svc.ledger = { postBookingEntries: jest.fn(async () => undefined) };
  svc.audit = { write: jest.fn(async () => undefined) };
  svc.events = { publish: jest.fn() };
  svc.catalog = {
    verifyQuote: jest.fn(),
    commissionSnapshot: jest.fn(),
  };
  svc.customers.db = { collection: jest.fn() };
  return { svc, booking };
}

describe('marketplace booking lifecycle & detail (Phase 5)', () => {
  it('hides seller and driver contact details until the booking is confirmed', async () => {
    const { svc } = service({ booking: sampleBooking({ status: 'Pending', driverId: 'drv1' }) });
    const detail = await svc.bookingDetailFor(sampleBooking({ status: 'Pending', driverId: 'drv1' }), 'customer');
    expect(detail.contactVisible).toBe(false);
    expect(detail.contact).toBeNull();
    expect(detail.contactNote).toMatch(/revealed once the booking is confirmed/i);
    expect(detail.mode).toBe('request');
    expect(detail.acceptBy).toBeInstanceOf(Date);
    expect(detail.requestExpired).toBe(false);
    expect(detail.timeline.map((s: any) => [s.key, s.state])).toEqual([
      ['requested', 'done'],
      ['confirmed', 'current'],
      ['trip', 'upcoming'],
      ['completed', 'upcoming'],
    ]);
    // The raw payload must never leak the seller/driver phone or email pre-confirmation.
    const raw = JSON.stringify(detail);
    expect(raw).not.toContain(seller.phone);
    expect(raw).not.toContain(seller.email);
    expect(raw).not.toContain(driver.phone);
    expect(raw).not.toContain(driver.email);
    expect(detail.pricing).toEqual({
      lineItems: [{ label: 'Rental - ₹3000/day × 2 days', amount: 6000 }],
      subtotal: 6000,
      tax: 1080,
      total: 7080,
      deposit: 5000,
    });
    expect(detail.cancellation.policy).toEqual({ freeHours: 48, partialHours: 24, partialPct: 50 });
    expect(detail.cancellation.canCancel).toBe(true);
    expect(detail.item).toEqual(expect.objectContaining({ kind: 'listing', title: 'Demo car - Demo Fleet Co' }));
    expect(detail.customer).toEqual({ name: 'Asha Rao', phone: '+91 98765 43210' });
    expect(svc.drivers.findById).toHaveBeenCalledWith('drv1');
  });

  it('reveals operator and driver contact details once confirmed', async () => {
    const confirmed = sampleBooking({
      status: 'Confirmed',
      driverId: 'drv1',
      marketplaceConfirmedAt: new Date('2026-12-18T10:05:00.000Z'),
    });
    const { svc } = service({ booking: confirmed });
    const detail = await svc.bookingDetailFor(confirmed, 'customer');
    expect(detail.contactVisible).toBe(true);
    expect(detail.contact).toEqual({
      seller: { displayName: 'Demo Fleet Co', contactName: 'Fleet Desk', phone: seller.phone, email: seller.email },
      driver: { name: 'Ravi Kumar', phone: driver.phone, email: driver.email },
    });
    expect(detail.contactNote).toBeUndefined();
    expect(detail.timeline[1]).toEqual(expect.objectContaining({ key: 'confirmed', state: 'done' }));
    expect(detail.timeline[2]).toEqual(expect.objectContaining({ key: 'trip', state: 'current' }));
    expect(detail.requestExpired).toBe(false);
  });

  it('marks expired requests and cancelled/rejected timeline entries', async () => {
    const expired = sampleBooking({ status: 'Pending', marketplaceAcceptBy: new Date('2020-01-01T00:00:00.000Z') });
    const { svc } = service({ booking: expired });
    const detail = await svc.bookingDetailFor(expired, 'owner');
    expect(detail.requestExpired).toBe(true);

    const rejected = sampleBooking({
      status: 'Cancelled',
      marketplaceRejectedAt: new Date('2026-12-18T11:00:00.000Z'),
      marketplaceCancelledAt: new Date('2026-12-18T11:00:00.000Z'),
      marketplaceRejectionReason: 'Vehicle in service',
    });
    const rejectedDetail = await svc.bookingDetailFor(rejected, 'customer');
    expect(rejectedDetail.timeline.at(-1)).toEqual(
      expect.objectContaining({ key: 'rejected', label: 'Declined by owner', state: 'cancelled', note: 'Vehicle in service' }),
    );
    expect(rejectedDetail.cancellation.canCancel).toBe(false);
    expect(rejectedDetail.cancellation.reason).toBe('Vehicle in service');
    // Owner view includes the customer email; customer view does not.
    const ownerView = await svc.bookingDetailFor(rejected, 'owner');
    expect(ownerView.customer).toEqual({ name: 'Asha Rao', phone: '+91 98765 43210', email: 'asha@example.com' });
  });

  it('verifies booking number + phone for public lookup before returning details', async () => {
    const booking = sampleBooking({ status: 'Pending' });
    const { svc } = service({ booking });
    await expect(svc.publicLookup({ bookingNumber: 'BK-LIFE-1', phone: '9000000000' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const detail = await svc.publicLookup({ bookingNumber: 'BK-LIFE-1', phone: '+91 98765 43210' });
    expect(detail.bookingNumber).toBe('BK-LIFE-1');
    expect(detail.viewer).toBe('customer');
    expect(detail.contact).toBeNull();
  });

  it('scopes portal detail to the owning customer and seller detail to the seller or admins', async () => {
    const booking = sampleBooking({ status: 'Confirmed' });
    const { svc } = service({ booking });
    const payload = { companyId: 'comp_tenant', sub: 'user-1' };
    const detail = await svc.myCustomerBookingDetail(payload, 'BK-LIFE-1');
    expect(detail.bookingNumber).toBe('BK-LIFE-1');

    // Portal customer with no matching customer profile gets not found.
    svc.customers.findOne = jest.fn(() => chain(null));
    await expect(svc.myCustomerBookingDetail(payload, 'BK-LIFE-1')).rejects.toBeInstanceOf(NotFoundException);

    const { svc: sellerSvc } = service({ booking });
    const vendorDetail = await sellerSvc.sellerBookingDetail(
      { sub: 'user-vendor-1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any,
      'BK-LIFE-1',
    );
    expect(vendorDetail.viewer).toBe('owner');
    expect(vendorDetail.contactVisible).toBe(true);

    const { svc: adminSvc } = service({ booking });
    const adminDetail = await adminSvc.sellerBookingDetail(
      { sub: 'user-super-1', companyId: 'platform_global', role: 'SUPERADMIN', isPlatformSuperAdmin: true } as any,
      'BK-LIFE-1',
    );
    expect(adminDetail.viewer).toBe('admin');
    expect(adminDetail.contactVisible).toBe(true);
  });

  it('accepts a pending request, stamps confirmation and rejects expired requests', async () => {
    const pending = sampleBooking({ status: 'Pending' });
    const { svc } = service({ booking: pending, nextStatus: 'Confirmed' });
    const res = await svc.sellerAction(
      { sub: 'user-vendor-1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any,
      'bk-doc-1',
      'confirm',
    );
    expect(res).toEqual({ success: true, status: 'Confirmed' });
    expect(svc.bookings.updateOne).toHaveBeenCalledWith(
      { _id: 'bk-doc-1' },
      { $set: expect.objectContaining({ marketplaceConfirmedAt: expect.any(Date) }) },
    );
    expect(svc.events.publish).toHaveBeenCalledWith(
      'marketplace.booking.confirmed',
      'comp_tenant',
      expect.objectContaining({
        bookingNumber: 'BK-LIFE-1',
        customerId: 'cust1',
        customerDeepLink: '/customer/marketplace',
        summary: expect.stringMatching(/was confirmed by the owner/i),
      }),
    );

    const expired = sampleBooking({ status: 'Pending', marketplaceAcceptBy: new Date('2020-01-01T00:00:00.000Z') });
    const { svc: expiredSvc } = service({ booking: expired });
    await expect(
      expiredSvc.sellerAction(
        { sub: 'user-vendor-1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any,
        'bk-doc-1',
        'confirm',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      expiredSvc.sellerAction(
        { sub: 'user-vendor-1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any,
        'bk-doc-1',
        'confirm',
      ),
    ).rejects.toThrow('expired');
  });

  it('publishes marketplace.booking.rejected with a reason when the owner declines a request', async () => {
    const pending = sampleBooking({ status: 'Pending' });
    const { svc } = service({ booking: pending, nextStatus: 'Cancelled' });
    await svc.sellerAction(
      { sub: 'user-vendor-1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any,
      'bk-doc-1',
      'decline',
      'Vehicle in service',
    );
    expect(svc.bookings.updateOne).toHaveBeenCalledWith(
      { _id: 'bk-doc-1' },
      {
        $set: expect.objectContaining({
          marketplaceRejectedAt: expect.any(Date),
          marketplaceRejectionReason: 'Vehicle in service',
          marketplaceCancelledAt: expect.any(Date),
        }),
      },
    );
    expect(svc.events.publish).toHaveBeenCalledWith(
      'marketplace.booking.rejected',
      'comp_tenant',
      expect.objectContaining({
        bookingId: 'bk-doc-1',
        customerId: 'cust1',
        sellerId: 'SEL-1',
        reason: 'Vehicle in service',
        summary: expect.stringMatching(/declined by the owner: Vehicle in service/),
        customerDeepLink: '/customer/marketplace',
      }),
    );
  });

  it('blocks VENDOR_STAFF from cancelling a confirmed booking (capability guard parity)', async () => {
    const confirmed = sampleBooking({
      status: 'Confirmed',
      marketplaceConfirmedAt: new Date('2026-12-18T10:05:00.000Z'),
    });
    const { svc } = service({ booking: confirmed });
    await expect(
      svc.sellerAction(
        { sub: 'user-vendor-1', companyId: 'comp_tenant', role: 'VENDOR_STAFF' } as any,
        'bk-doc-1',
        'decline',
        'No longer available',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(svc.bookingsService.transition).not.toHaveBeenCalled();
    // Pending request decline stays part of the accept capability for Vendor Staff.
    const pending = sampleBooking({ status: 'Pending' });
    const { svc: pendingSvc } = service({ booking: pending });
    await pendingSvc.sellerAction(
      { sub: 'user-vendor-1', companyId: 'comp_tenant', role: 'VENDOR_STAFF' } as any,
      'bk-doc-1',
      'decline',
      'Busy',
    );
    expect(pendingSvc.bookingsService.transition).toHaveBeenCalledWith(
      expect.anything(),
      'bk-doc-1',
      'Cancelled',
      'Busy',
    );
  });

  it('completes a started booking after recording the marketplace return handover approval', async () => {
    const booking = sampleBooking({
      status: 'Ride Started',
      marketplaceConfirmedAt: new Date('2026-12-18T10:05:00.000Z'),
      marketplaceStartedAt: new Date('2026-12-18T10:10:00.000Z'),
    });
    const { svc } = service({ booking, nextStatus: 'Completed' });
    const res = await svc.sellerAction(
      { sub: 'user-vendor-1', companyId: 'comp_tenant', role: 'VENDOR_ADMIN' } as any,
      'bk-doc-1',
      'complete',
    );
    expect(res).toEqual({ success: true, status: 'Completed' });
    expect(svc.bookingsService.transition).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      'bk-doc-1',
      'Ride In Progress',
      'Trip in progress',
    );
    expect(svc.bookingsService.transition).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      'bk-doc-1',
      'Completed',
      'Completed by marketplace seller',
    );
    expect(svc.bookings.updateOne).toHaveBeenCalledWith(
      { _id: 'bk-doc-1' },
      {
        $set: expect.objectContaining({
          returnHandover: expect.objectContaining({
            status: 'approved',
            approvedBy: 'user-vendor-1',
            source: 'marketplace-seller',
          }),
        }),
      },
    );
    expect(svc.ledger.postBookingEntries).toHaveBeenCalledWith('bk-doc-1', 'complete', 'user-vendor-1');
    expect(svc.events.publish).toHaveBeenCalledWith(
      'marketplace.booking.completed',
      'comp_tenant',
      expect.objectContaining({
        bookingNumber: 'BK-LIFE-1',
        summary: 'Booking BK-LIFE-1 is completed.',
        customerDeepLink: '/customer/marketplace',
      }),
    );
  });

  it('computes customer booking analytics: totals, status mix, monthly spend, top types and one-way share', async () => {
    const now = new Date();
    const future = new Date(now.getTime() + 10 * 86_400_000).toISOString();
    const past = new Date(now.getTime() - 10 * 86_400_000).toISOString();
    const rows = [
      { _id: 'b1', bookingNumber: 'BK-1', status: 'Confirmed', assetClass: 'car', marketplaceListingId: 'LST-1', quoteId: 'q1', scheduledAt: future, createdAt: new Date('2026-11-05T10:00:00Z'), oneWay: true, instantBook: false },
      { _id: 'b2', bookingNumber: 'BK-2', status: 'Completed', assetClass: 'car', marketplaceListingId: 'LST-1', quoteId: 'q2', scheduledAt: past, createdAt: new Date('2026-11-20T10:00:00Z'), oneWay: false, instantBook: true },
      { _id: 'b3', bookingNumber: 'BK-3', status: 'Completed', assetClass: 'bus', marketplaceListingId: 'LST-2', quoteId: 'q3', scheduledAt: past, createdAt: new Date('2026-12-02T10:00:00Z'), oneWay: true, instantBook: false },
      { _id: 'b4', bookingNumber: 'BK-4', status: 'Cancelled', assetClass: 'bus', marketplaceListingId: 'LST-2', quoteId: 'q4', scheduledAt: future, createdAt: new Date('2026-12-10T10:00:00Z'), oneWay: false, instantBook: false },
    ];
    const quotes = [
      { _id: 'q1', total: 5000 },
      { _id: 'q2', total: 3000 },
      { _id: 'q3', total: 12000 },
      { _id: 'q4', total: 4000 },
    ];
    const bookingsFind = jest.fn(() => chain(rows));
    const { svc } = service({
      bookings: { find: bookingsFind },
      quotes: { find: jest.fn(() => chain(quotes)) },
    });
    svc.listings = {
      findOne: jest.fn(() => chain(null)),
      find: jest.fn(() => chain([{ listingId: 'LST-1', title: 'Demo car', assetClass: 'car' }, { listingId: 'LST-2', title: 'Demo bus', assetClass: 'bus' }])),
    };
    svc.rides = { find: jest.fn(() => chain([])) };

    const analytics = await svc.myCustomerAnalytics({ companyId: 'comp_tenant', sub: 'user-1' });
    expect(analytics.totals).toEqual({
      bookings: 4,
      upcoming: 1,
      completed: 2,
      cancelled: 1,
      totalSpend: 20000, // 5000 + 3000 + 12000 (cancelled excluded)
      completedSpend: 15000,
    });
    expect(analytics.statusBreakdown).toEqual({ Confirmed: 1, Completed: 2, Cancelled: 1 });
    expect(analytics.monthly).toEqual([
      { month: '2026-11', label: expect.any(String), total: 8000, count: 2 },
      { month: '2026-12', label: expect.any(String), total: 12000, count: 2 },
    ]);
    expect(analytics.topVehicleTypes).toEqual([
      { assetClass: 'bus', label: 'Bus / coach', count: 2 },
      { assetClass: 'car', label: 'Car', count: 2 },
    ]);
    expect(analytics.oneWayShare).toEqual({ count: 2, total: 4, pct: 50 });
    expect(analytics.upcoming.map((i: any) => i.bookingNumber)).toEqual(['BK-1']);
    expect(analytics.items[0]).toEqual(
      expect.objectContaining({ bookingNumber: 'BK-1', title: 'Demo car', total: 5000, oneWay: true }),
    );
    expect(analytics.items[3]).toEqual(
      expect.objectContaining({ bookingNumber: 'BK-4', title: 'Demo bus', total: 4000 }),
    );
  });
});
