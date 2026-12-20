import { BadRequestException } from '@nestjs/common';
import { MarketplaceBookingService } from '../bookings/marketplace-booking.service';

function chain(result: any) {
  const q: any = { sort: () => q, skip: () => q, limit: () => q, select: () => q, lean: async () => result };
  return q;
}

const approvedSeller = {
  sellerId: 'SEL-1',
  ownerCompanyId: 'comp_tenant',
  status: 'approved',
  marketplaceEnabled: true,
  rating: 4.6,
};

function sampleRide(overrides: Record<string, any> = {}) {
  return {
    _id: 'ride-doc-1',
    rideId: 'ride_1',
    sellerId: 'SEL-1',
    ownerCompanyId: 'comp_tenant',
    title: 'Hyderabad → Vijayawada express',
    assetClass: 'car',
    route: { start: 'Hyderabad', end: 'Vijayawada' },
    departureAt: new Date('2028-02-15T03:30:00.000Z'),
    seats: 4,
    seatsBooked: 1,
    basePrice: 800,
    stops: [
      { place: 'Suryapet', cost: 100, breakMinutes: 15 },
      { place: 'Guntur', cost: 50, breakMinutes: 10 },
    ],
    extras: [{ name: 'Water bottle', price: 50 }],
    totalPerSeat: 950,
    status: 'published',
    ...overrides,
  };
}

function bookingService(overrides: Record<string, any> = {}) {
  const ride = overrides.ride ?? sampleRide();
  const svc: any = Object.create(MarketplaceBookingService.prototype);
  svc.sellers = { findOne: jest.fn(() => chain(approvedSeller)), find: jest.fn(() => chain([approvedSeller])) };
  svc.rides = {
    findOne: jest.fn(() => chain(ride)),
    findOneAndUpdate: jest.fn(() => chain({ ...ride, seatsBooked: Number(ride.seatsBooked || 0) + 2 })),
    updateOne: jest.fn(async () => undefined),
    ...overrides.rides,
  };
  svc.branches = { findOne: jest.fn(() => chain({ _id: 'br1', companyId: 'comp_tenant' })) };
  svc.customers = { findOne: jest.fn(() => chain({ _id: 'cust1' })) };
  svc.quotes = { create: jest.fn(async (doc: any) => ({ _id: 'quote1', ...doc })), deleteOne: jest.fn(async () => undefined) };
  svc.bookings = {
    updateOne: jest.fn(async () => undefined),
    find: jest.fn(() => chain([])),
    findOne: jest.fn(() => chain(null)),
    ...overrides.bookings,
  };
  svc.bookingsService = {
    createBooking: jest.fn(async () => ({ _id: 'bk1', bookingNumber: 'BK-RIDE-1', status: 'Pending', scheduledAt: ride.departureAt })),
    transition: jest.fn(async () => undefined),
    ...overrides.bookingsService,
  };
  svc.crm = { createCustomer: jest.fn(async () => ({ _id: 'cust1' })) };
  svc.catalog = {
    commissionSnapshot: jest.fn(async (_seller: any, _companyId: string, subtotal: number) => ({
      ruleId: null,
      type: 'percent',
      value: 10,
      source: 'platform_default',
      baseAmount: subtotal,
      commissionAmount: Math.round(subtotal * 0.1 * 100) / 100,
      calculatedAt: new Date().toISOString(),
    })),
  };
  svc.audit = { write: jest.fn(async () => undefined) };
  return svc;
}

const customer = { name: 'Ride Customer', phone: '9876543210' };

describe('one-way ride seat booking (Phase 4)', () => {
  it('books seats with base + stop costs + selected extra, GST and line items, reserving seats atomically', async () => {
    const svc = bookingService();
    const result = await svc.createRideBooking('ride_1', {
      seats: 2,
      customer,
      consent: true,
      extras: ['Water bottle'],
      notes: 'Window seats please',
    });
    expect(result.booking).toEqual(
      expect.objectContaining({ bookingNumber: 'BK-RIDE-1', status: 'Pending', total: 2360 }),
    );
    expect(result).toMatchObject({ rideId: 'ride_1', seats: 2, subtotal: 2000, tax: 360, total: 2360 });
    expect(result.message).toMatch(/Ride seats requested/i);

    const [quoteDoc] = svc.quotes.create.mock.calls[0];
    expect(quoteDoc.lineItems.map((l: any) => l.amount)).toEqual([1600, 200, 100, 100]);
    expect(quoteDoc.subtotal).toBe(2000);
    expect(quoteDoc.tax).toBe(360);
    expect(quoteDoc.total).toBe(2360);

    const [reserveFilter, reserveUpdate] = svc.rides.findOneAndUpdate.mock.calls[0];
    expect(reserveFilter.status).toBe('published');
    expect(reserveFilter.$expr).toBeDefined();
    expect(reserveUpdate).toEqual({ $inc: { seatsBooked: 2 } });
    expect(svc.bookingsService.createBooking).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ scheduledAt: '2028-02-15T03:30:00.000Z', publicBooking: true }),
    );
    const [, bookingUpdate] = svc.bookings.updateOne.mock.calls[0];
    expect(bookingUpdate.$set).toEqual(
      expect.objectContaining({ marketplace: true, marketplaceListingId: 'ride_1', oneWay: true }),
    );
    expect(svc.rides.updateOne).not.toHaveBeenCalled();
  });

  it('rejects missing consent, over-capacity requests, departed rides and unknown extras', async () => {
    const svc = bookingService();
    await expect(svc.createRideBooking('ride_1', { seats: 1, customer, consent: false })).rejects.toThrow(
      'consent is required',
    );
    await expect(svc.createRideBooking('ride_1', { seats: 5, customer, consent: true })).rejects.toThrow(
      'Only 3 seats left on this ride',
    );
    await expect(
      svc.createRideBooking('ride_1', { seats: 1, customer, consent: true, extras: ['Champagne'] }),
    ).rejects.toThrow("Unknown extra 'Champagne'");

    const departed = bookingService({ ride: sampleRide({ departureAt: new Date('2020-01-01T00:00:00Z') }) });
    await expect(departed.createRideBooking('ride_1', { seats: 1, customer, consent: true })).rejects.toThrow(
      'already departed',
    );

    // Race: the guarded atomic update returns null -> seats were taken meanwhile.
    const raced = bookingService({ rides: { findOneAndUpdate: jest.fn(() => chain(null)) } });
    await expect(raced.createRideBooking('ride_1', { seats: 1, customer, consent: true })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rolls back the seat reservation when the booking pipeline fails', async () => {
    const svc = bookingService({
      bookingsService: { createBooking: jest.fn(async () => { throw new Error('booking failed'); }) },
    });
    await expect(svc.createRideBooking('ride_1', { seats: 2, customer, consent: true })).rejects.toThrow('booking failed');
    expect(svc.rides.updateOne).toHaveBeenCalledWith({ _id: 'ride-doc-1' }, { $inc: { seatsBooked: -2 } });
    expect(svc.quotes.deleteOne).toHaveBeenCalled();
  });
});
