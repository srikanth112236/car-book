import { BookingsService } from './bookings.service';

function service(booking: any) {
  const svc: any = Object.create(BookingsService.prototype);
  svc.bookings = { findById: jest.fn().mockResolvedValue(booking) };
  svc.depositTxns = { create: jest.fn().mockResolvedValue({}) };
  svc.auditLog = { write: jest.fn().mockResolvedValue(undefined) };
  return svc;
}

const user: any = {
  sub: 'staff1',
  companyId: 'comp1',
  branchIds: ['br1'],
  allBranches: true,
  permissions: ['*'],
};

describe('deposit ledger', () => {
  it('writes a hold transaction and updates the booking', async () => {
    const booking: any = {
      _id: 'b1',
      companyId: 'comp1',
      branchId: 'br1',
      depositStatus: 'none',
      depositAmount: 0,
      save: jest.fn().mockResolvedValue(undefined),
    };
    const svc = service(booking);
    await svc.setBookingDeposit(user, 'b1', 'hold', 5000, 'security');
    expect(booking.depositStatus).toBe('held');
    expect(booking.depositAmount).toBe(5000);
    expect(svc.depositTxns.create).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: 'b1', type: 'hold', amount: 5000 }),
    );
  });

  it('writes a release transaction', async () => {
    const booking: any = {
      _id: 'b1',
      companyId: 'comp1',
      branchId: 'br1',
      depositStatus: 'held',
      depositAmount: 5000,
      save: jest.fn().mockResolvedValue(undefined),
    };
    const svc = service(booking);
    await svc.setBookingDeposit(user, 'b1', 'release');
    expect(booking.depositStatus).toBe('released');
    expect(svc.depositTxns.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'release', amount: 5000 }),
    );
  });

  it('writes a forfeit transaction', async () => {
    const booking: any = {
      _id: 'b1',
      companyId: 'comp1',
      branchId: 'br1',
      depositStatus: 'held',
      depositAmount: 3000,
      save: jest.fn().mockResolvedValue(undefined),
    };
    const svc = service(booking);
    await svc.setBookingDeposit(user, 'b1', 'forfeit', undefined, 'damage');
    expect(booking.depositStatus).toBe('forfeited');
    expect(svc.depositTxns.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'forfeit', amount: 3000 }),
    );
  });
});
