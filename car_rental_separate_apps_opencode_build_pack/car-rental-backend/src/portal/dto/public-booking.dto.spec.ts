import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreatePublicBookingDto, CreateGuestSupportTicketDto } from './public-booking.dto';

const validPayload = {
  companyId: 'comp_demo_seed01',
  branchId: 'branch-1',
  vehicleId: '507f1f77bcf86cd799439011',
  packageId: '507f1f77bcf86cd799439012',
  customer: { name: 'E2E Guest', phone: '+91 98765 43210', email: 'guest@example.com' },
  trip: { pickup: 'Koramangala', drop: 'Airport' },
  scheduledAt: '2026-12-20T09:00:00.000Z',
  estimatedHours: 6,
  withDriver: false,
  bookingType: 'self-drive',
  consent: true,
  marketingConsent: false,
  handoverMode: 'doorstep',
  deliveryAddress: '12 Residency Road',
  damageWaiverTier: 'plus',
  damageWaiverAccepted: true,
  discountCode: 'SAVE15',
};

async function errorsFor(payload: unknown, type: any = CreatePublicBookingDto) {
  return validate(plainToInstance(type, payload), { whitelist: true, forbidNonWhitelisted: true });
}

describe('PublicBooking DTOs', () => {
  it('accepts the payload the public booking page sends', async () => {
    expect(await errorsFor(validPayload)).toHaveLength(0);
  });

  it('rejects a missing customer, trip or consent', async () => {
    const errors = await errorsFor({ vehicleId: '507f1f77bcf86cd799439011' });
    const properties = errors.map((error) => error.property);
    expect(properties).toEqual(expect.arrayContaining(['customer', 'trip', 'consent']));
  });

  it('rejects unknown top-level fields', async () => {
    const errors = await errorsFor({ ...validPayload, injected: 'nope' });
    expect(errors.map((error) => error.property)).toContain('injected');
  });

  it('rejects invalid enums, nested values and long strings', async () => {
    const errors = await errorsFor({
      ...validPayload,
      handoverMode: 'teleport',
      discountCode: 'x'.repeat(61),
      customer: { name: '', phone: '1' },
    });
    const properties = errors.map((error) => error.property);
    expect(properties).toEqual(expect.arrayContaining(['handoverMode', 'discountCode', 'customer']));
  });

  it('requires a token and subject/description for guest support', async () => {
    const errors = await errorsFor({ category: 'Guest booking' }, CreateGuestSupportTicketDto);
    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['token', 'subject', 'description']),
    );
  });
});
