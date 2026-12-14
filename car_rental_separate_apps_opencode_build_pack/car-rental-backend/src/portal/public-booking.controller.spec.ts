import { ForbiddenException } from '@nestjs/common';
import { PublicBookingController } from './public-booking.controller';

const body: any = {
  vehicleId: '507f1f77bcf86cd799439011',
  customer: { name: 'Guest', phone: '9876543210' },
  trip: { pickup: 'Hub' },
  consent: true,
  'cf-turnstile-response': 'turnstile-token',
};

function make() {
  const publicBooking = { create: jest.fn().mockResolvedValue({ success: true }) };
  const turnstile = { verify: jest.fn().mockResolvedValue(undefined) };
  const controller = new PublicBookingController(publicBooking as any, turnstile as any);
  return { controller, publicBooking, turnstile };
}

describe('PublicBookingController human verification', () => {
  it('verifies the booking token with the request IP before creating', async () => {
    const { controller, publicBooking, turnstile } = make();

    await controller.create(body, { ip: '1.2.3.4' } as any);

    expect(turnstile.verify).toHaveBeenCalledWith('turnstile-token', 'booking', '1.2.3.4');
    expect(publicBooking.create).toHaveBeenCalledWith(body);
  });

  it('does not create a booking when verification fails', async () => {
    const { controller, publicBooking, turnstile } = make();
    turnstile.verify.mockRejectedValue(new ForbiddenException('Human verification failed'));

    await expect(controller.create(body, { ip: '1.2.3.4' } as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(publicBooking.create).not.toHaveBeenCalled();
  });
});
