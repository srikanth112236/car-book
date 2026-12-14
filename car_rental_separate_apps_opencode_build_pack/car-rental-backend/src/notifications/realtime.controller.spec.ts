import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RealtimeController } from './realtime.controller';

function controller(booking: any) {
  const bookings: any = {
    findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(booking) }),
    db: { collection: jest.fn() },
  };
  const events = { publish: jest.fn().mockReturnValue({ id: 'evt1' }) };
  return { svc: new RealtimeController(bookings, events as any), bookings, events };
}

const booking = {
  _id: 'b1',
  companyId: 'comp1',
  branchId: 'br1',
  bookingNumber: 'BK-1',
  customerId: 'cust1',
  driverId: 'drv1',
  vehicleId: 'veh1',
};

const baseUser = {
  sub: 'u1',
  companyId: 'comp1',
  email: 'a@x.com',
  role: 'CUSTOMER',
  branchIds: [],
  allBranches: false,
  permissions: ['customer.portal'],
} as any;

describe('RealtimeController handover bridge', () => {
  it('allows the booking customer to publish', async () => {
    const { svc, events } = controller(booking);
    const result = await svc.handover(
      { ...baseUser, role: 'CUSTOMER', customerId: 'cust1' },
      { bookingId: 'b1', type: 'PICKUP_SAVED', payload: { odometer: 10 } },
    );
    expect(result.success).toBe(true);
    expect(events.publish).toHaveBeenCalledWith(
      'booking.handover_updated',
      'comp1',
      expect.objectContaining({ customerId: 'cust1', driverId: 'drv1', type: 'PICKUP_SAVED' }),
    );
  });

  it('blocks a customer publishing for another booking', async () => {
    const { svc } = controller(booking);
    await expect(
      svc.handover(
        { ...baseUser, role: 'CUSTOMER', customerId: 'other' },
        { bookingId: 'b1', type: 'PICKUP_SAVED' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows the assigned driver and blocks another driver', async () => {
    const { svc } = controller(booking);
    await expect(
      svc.handover(
        { ...baseUser, role: 'DRIVER', driverId: 'drv1' },
        { bookingId: 'b1', type: 'QR_SCANNED' },
      ),
    ).resolves.toMatchObject({ success: true });
    await expect(
      svc.handover(
        { ...baseUser, role: 'DRIVER', driverId: 'other' },
        { bookingId: 'b1', type: 'QR_SCANNED' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks staff outside the branch and unknown event types', async () => {
    const { svc } = controller(booking);
    await expect(
      svc.handover(
        {
          ...baseUser,
          role: 'STAFF',
          permissions: ['bookings.view'],
          allBranches: false,
          branchIds: ['br2'],
        },
        { bookingId: 'b1', type: 'KYC_SUBMITTED' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      svc.handover(
        { ...baseUser, role: 'STAFF', permissions: ['bookings.view'], allBranches: true },
        { bookingId: 'b1', type: 'NOT_A_HANDOVER_EVENT' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
