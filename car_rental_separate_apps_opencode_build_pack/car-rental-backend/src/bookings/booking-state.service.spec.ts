import { BadRequestException, ConflictException } from '@nestjs/common';
import { BookingStateService } from './booking-state.service';

function query(rows: any[]) {
  return {
    limit: jest.fn().mockResolvedValue(rows),
    lean: jest.fn().mockResolvedValue(rows),
    select: jest.fn().mockReturnThis(),
    sort: jest.fn().mockReturnThis(),
  };
}

function service(overrides: Record<string, any> = {}) {
  const svc: any = Object.create(BookingStateService.prototype);
  const collection = {
    deleteMany: jest.fn().mockResolvedValue({ deletedCount: 1 }),
    updateMany: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    findOne: jest.fn().mockResolvedValue(null),
    countDocuments: jest.fn().mockResolvedValue(0),
  };
  const collectionFactory = jest.fn().mockReturnValue(collection);
  svc.bookings = {
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    countDocuments: jest.fn().mockResolvedValue(0),
    find: jest.fn().mockReturnValue(query([])),
    db: { collection: collectionFactory, db: { collection: collectionFactory } },
  };
  svc.vehicles = { updateOne: jest.fn() };
  svc.drivers = { updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }) };
  svc.payments = {
    aggregate: jest.fn().mockResolvedValue([{ total: 0 }]),
    countDocuments: jest.fn().mockResolvedValue(0),
  };
  svc.companySettings = { findOne: jest.fn().mockReturnValue({ select: () => ({ lean: async () => null }) }) };
  svc.waitlist = { findOneAndUpdate: jest.fn().mockResolvedValue(null) };
  svc.allocationsModel = { findOne: jest.fn().mockReturnValue({ lean: async () => null }), updateOne: jest.fn() };
  svc.allocations = {
    release: jest.fn().mockResolvedValue(undefined),
    refreshVehicleStatus: jest.fn().mockResolvedValue(undefined),
    updateBookingStatus: jest.fn().mockResolvedValue(undefined),
    reserve: jest.fn().mockResolvedValue(undefined),
    reconcile: jest.fn().mockResolvedValue({ vehiclesChecked: 0 }),
  };
  svc.events = { publish: jest.fn() };
  svc.auditLog = { write: jest.fn().mockResolvedValue(undefined) };
  svc.branchConfig = { resolve: jest.fn().mockResolvedValue({ effective: {} }) };
  svc.logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
  Object.assign(svc, overrides);
  return { svc, collection };
}

const baseBooking = {
  _id: 'bk1',
  companyId: 'comp1',
  branchId: 'br1',
  bookingNumber: 'BK-1',
  status: 'Confirmed',
  statusVersion: 1,
  pricingSnapshot: { total: 1000 },
  paymentSummary: { paid: 0, balance: 1000 },
  scheduledAt: new Date(Date.now() + 3600_000),
  estimatedHours: 4,
  vehicleId: 'veh1',
  driverId: 'drv1',
};

describe('BookingStateService', () => {
  it('rejects an invalid transition before writing', async () => {
    const { svc } = service();
    await expect(
      svc.transition({ ...baseBooking, status: 'Completed' }, 'Ride Started'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a stale statusVersion with a conflict', async () => {
    const { svc } = service();
    svc.bookings.findOneAndUpdate.mockResolvedValue(null);
    await expect(
      svc.transition({ ...baseBooking }, 'Driver Assigned'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(svc.allocations.updateBookingStatus).not.toHaveBeenCalled();
  });

  it('writes status and version atomically and updates allocation metadata', async () => {
    const { svc } = service();
    const updated = { ...baseBooking, status: 'Driver Assigned', statusVersion: 2 };
    svc.bookings.findOneAndUpdate.mockResolvedValue(updated);
    const result = await svc.transition({ ...baseBooking }, 'Driver Assigned', {
      actorId: 'u1',
      source: 'test',
    });
    expect(result.status).toBe('Driver Assigned');
    expect(svc.bookings.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'bk1', companyId: 'comp1', statusVersion: 1 }),
      { $set: expect.objectContaining({ status: 'Driver Assigned', statusVersion: 2 }) },
      { new: true },
    );
    expect(svc.allocations.updateBookingStatus).toHaveBeenCalledWith('comp1', 'bk1', 'Driver Assigned');
    expect(svc.events.publish).toHaveBeenCalledWith(
      'booking.status_changed',
      'comp1',
      expect.objectContaining({ status: 'Driver Assigned' }),
    );
  });

  it('requires a staff-approved return before completion', async () => {
    const { svc } = service();
    await expect(
      svc.assertCompletionGates({
        ...baseBooking,
        status: 'Ride In Progress',
        returnHandover: { status: 'submitted', inspectionId: 'insp1' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('blocks Ride Started until a doorstep delivery is confirmed', async () => {
    const { svc } = service();
    await expect(
      svc.transition(
        {
          ...baseBooking,
          delivery: { mode: 'doorstep', status: 'en_route' },
        },
        'Ride Started',
      ),
    ).rejects.toThrow(/delivered before the ride/i);
    expect(svc.bookings.findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('blocks completion until the doorstep vehicle is collected', async () => {
    const { svc } = service();
    await expect(
      svc.transition(
        {
          ...baseBooking,
          status: 'Ride In Progress',
          delivery: { mode: 'doorstep', status: 'delivered' },
          returnHandover: { status: 'approved', inspectionId: 'insp1' },
        },
        'Completed',
      ),
    ).rejects.toThrow(/collected before completion/i);
  });

  it('releases slots, allocations, driver and stamps assetsReleasedAt', async () => {
    const { svc, collection } = service();
    const booking = { ...baseBooking, status: 'Completed' };
    await svc.release(booking, 'test');
    expect(collection.deleteMany).toHaveBeenCalledWith({ bookingId: 'bk1' }, {});
    expect(svc.allocations.release).toHaveBeenCalledWith('booking', 'bk1');
    expect(svc.drivers.updateOne).toHaveBeenCalled();
    expect(svc.bookings.updateOne).toHaveBeenCalledWith(
      { _id: 'bk1', companyId: 'comp1' },
      { $set: expect.objectContaining({ assetsReleasedAt: expect.any(Date) }) },
    );
    expect(svc.events.publish).toHaveBeenCalledWith(
      'booking.assets_released',
      'comp1',
      expect.objectContaining({ bookingId: 'bk1' }),
    );
  });

  it('sweeps abandoned guest bookings only when nothing was paid', async () => {
    const { svc } = service();
    const pending = { ...baseBooking, status: 'Pending', publicBooking: true };
    svc.bookings.find.mockReturnValue(query([pending]));
    svc.payments.countDocuments.mockResolvedValue(0);
    svc.transition = jest.fn().mockResolvedValue({ ...pending, status: 'Cancelled' });
    const changed = await svc.sweepAbandonedBookings(30);
    expect(changed).toBe(1);
    expect(svc.transition).toHaveBeenCalledWith(
      pending,
      'Cancelled',
      expect.objectContaining({ source: 'abandoned_guest_sweep' }),
    );
  });

  it('does not cancel an abandoned booking that already has a paid payment', async () => {
    const { svc } = service();
    svc.bookings.find.mockReturnValue(query([{ ...baseBooking, status: 'Pending', publicBooking: true }]));
    svc.payments.countDocuments.mockResolvedValue(1);
    svc.transition = jest.fn();
    const changed = await svc.sweepAbandonedBookings(30);
    expect(changed).toBe(0);
    expect(svc.transition).not.toHaveBeenCalled();
  });

  it('expands no-show to Driver Accepted and Driver Arrived', async () => {
    const { svc } = service();
    const rows = [
      { ...baseBooking, status: 'Driver Accepted' },
      { ...baseBooking, status: 'Driver Arrived' },
    ];
    svc.bookings.find.mockReturnValue(query(rows));
    svc.transition = jest.fn().mockResolvedValue({});
    const changed = await svc.markNoShows(120);
    expect(changed).toBe(2);
    expect(svc.bookings.find).toHaveBeenCalledWith(
      expect.objectContaining({
        status: {
          $in: ['Pending', 'Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived'],
        },
      }),
    );
  });

  it('reconciler releases terminal bookings that were never stamped', async () => {
    const { svc } = service();
    svc.bookings.find
      .mockReturnValueOnce(query([{ ...baseBooking, status: 'Completed' }]))
      .mockReturnValueOnce(query([]));
    svc.drivers.find = jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });
    svc.release = jest.fn().mockResolvedValue({ released: true });
    const result = await svc.reconcileCompany('comp1');
    expect(result.terminalReleased).toBe(1);
    expect(svc.release).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'bk1' }),
      'reconciler',
    );
  });
});
