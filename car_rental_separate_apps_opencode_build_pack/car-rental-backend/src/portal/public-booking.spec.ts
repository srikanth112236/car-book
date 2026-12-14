import { ForbiddenException } from '@nestjs/common';
import { PublicBookingService } from './public-booking.service';

function service(): any {
  return new (PublicBookingService as any)(...Array(9).fill({}));
}

describe('PublicBookingService guest token', () => {
  beforeAll(() => {
    process.env.PUBLIC_BOOKING_SECRET = 'test-public-booking-secret';
  });

  it('round-trips a signed guest token', () => {
    const svc = service();
    const payload = { bookingId: 'b1', companyId: 'c1', exp: Date.now() + 60_000 };
    const token = svc.sign(payload);
    expect(svc.verify(token)).toMatchObject(payload);
  });

  it('rejects a tampered token', () => {
    const svc = service();
    const token = svc.sign({ bookingId: 'b1', companyId: 'c1', exp: Date.now() + 60_000 });
    expect(() => svc.verify(`${token}x`)).toThrow(ForbiddenException);
  });

  it('rejects an expired token', () => {
    const svc = service();
    const token = svc.sign({ bookingId: 'b1', companyId: 'c1', exp: Date.now() - 1 });
    expect(() => svc.verify(token)).toThrow(ForbiddenException);
  });
});
