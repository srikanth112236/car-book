import * as crypto from 'crypto';
import { BookingsService } from './bookings.service';

function chainEntry(prevHash: string, payload: string) {
  const payloadDigest = crypto.createHash('sha256').update(payload).digest('hex');
  const hash = crypto.createHash('sha256').update(`${prevHash}|${payloadDigest}`).digest('hex');
  return { prevHash, payloadDigest, hash };
}

describe('booking evidence and delivery redaction', () => {
  it('verifies a valid evidence chain and detects a tampered digest', async () => {
    const first = chainEntry('GENESIS', 'pickup');
    const second = chainEntry(first.hash, 'return');
    const booking: any = {
      _id: 'b1',
      companyId: 'comp1',
      branchId: 'br1',
      bookingNumber: 'BK-1',
      evidenceChain: [first, second],
    };
    const svc: any = Object.create(BookingsService.prototype);
    svc.bookings = {
      findById: jest.fn().mockReturnValue({
        select: () => ({ lean: async () => booking }),
      }),
    };
    const user: any = {
      sub: 'u1',
      companyId: 'comp1',
      branchIds: ['br1'],
      allBranches: true,
      permissions: ['bookings.view'],
    };

    const valid = await svc.evidenceChain(user, 'b1');
    expect(valid.valid).toBe(true);
    expect(valid.entries).toHaveLength(2);

    booking.evidenceChain = [{ ...first }, { ...second, payloadDigest: 'tampered' }];
    const invalid = await svc.evidenceChain(user, 'b1');
    expect(invalid.valid).toBe(false);
  });

  it('redacts delivery and collection OTPs from driver responses', () => {
    const svc: any = Object.create(BookingsService.prototype);
    svc.storage = { signedPrivateUrl: jest.fn() };
    const driver: any = {
      sub: 'd1',
      companyId: 'comp1',
      role: 'DRIVER',
      permissions: ['bookings.view', 'bookings.edit'],
    };
    const staff: any = {
      sub: 's1',
      companyId: 'comp1',
      role: 'OWNER',
      permissions: ['*'],
    };
    const booking: any = {
      _id: 'b1',
      companyId: 'comp1',
      delivery: { mode: 'doorstep', otp: '1234', collectionOtp: '5678', address: '12 Main St' },
    };

    const driverView = svc.sanitizeBookingForUser(driver, booking);
    expect(driverView.delivery.address).toBe('12 Main St');
    expect(driverView.delivery.otp).toBeUndefined();
    expect(driverView.delivery.collectionOtp).toBeUndefined();

    const staffView = svc.sanitizeBookingForUser(staff, booking);
    expect(staffView.delivery.otp).toBe('1234');
    expect(staffView.delivery.collectionOtp).toBe('5678');
  });
});
