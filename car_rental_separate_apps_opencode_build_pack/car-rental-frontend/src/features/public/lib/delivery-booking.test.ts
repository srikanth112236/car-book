import { describe, expect, it } from 'vitest';
import {
  DELIVERY_PHONE_RE,
  DELIVERY_PINCODE_RE,
  buildBookRequest,
  buildDeliveryAddress,
  buildDeliveryContact,
  buildDeliveryParcel,
  buildPickupSlotAt,
  buildQuoteRequest,
  buildServiceabilityRequest,
  createInitialDeliveryForm,
  deliveryErrorMessage,
  describeCancellationRule,
  formatDeliveryMoney,
  generateDeliveryIdempotencyKey,
  reasonCodeMessage,
  summarizeTrackingToken,
  validateDeliveryForm,
  vehicleClassLabel,
} from './delivery-booking';

const validForm = () =>
  createInitialDeliveryForm({
    pickupPincode: '560001',
    pickupLocality: 'MG Road',
    pickupLine1: '12 Residency Road',
    dropPincode: '560034',
    dropLocality: 'Koramangala',
    category: 'small_parcel',
    description: 'Books',
    weightKg: '2',
    lengthCm: '20',
    widthCm: '15',
    heightCm: '10',
    declaredValue: '2500',
    fragile: true,
    loadingHelp: true,
    prohibitedAttestation: true,
    contactName: 'Asha Rao',
    contactPhone: '9876543210',
    contactEmail: 'asha@example.com',
    termsAccepted: true,
  });

describe('delivery booking client helpers (Chunk 2.9)', () => {
  it('validates route/parcel fields before serviceability and exact PIN/phone patterns', () => {
    const empty = createInitialDeliveryForm();
    const result = validateDeliveryForm(empty, { stage: 'quote' });
    expect(result.ok).toBe(false);
    expect(result.errors).toMatchObject({
      pickupPincode: 'Enter the pickup pincode.',
      dropPincode: 'Enter the drop pincode.',
      weightKg: 'Enter the parcel weight in kg.',
      lengthCm: 'Enter length in cm.',
      widthCm: 'Enter width in cm.',
      heightCm: 'Enter height in cm.',
      prohibitedAttestation: 'Confirm the parcel is not prohibited.',
    });
    expect(result.errors.contactName).toBeUndefined();
    expect(result.errors.termsAccepted).toBeUndefined();

    const invalid = validateDeliveryForm(
      createInitialDeliveryForm({
        pickupPincode: '012345',
        dropPincode: '12345',
        category: 'small_parcel',
        weightKg: '0',
        lengthCm: '501',
        widthCm: '0',
        heightCm: '501',
        declaredValue: '-5',
        prohibitedAttestation: false,
        scheduleMode: 'schedule',
        pickupTime: '25:99',
      }),
      { stage: 'quote' },
    );
    expect(invalid.ok).toBe(false);
    expect(invalid.errors.pickupPincode).toContain('valid 6-digit pickup PIN');
    expect(invalid.errors.dropPincode).toContain('valid 6-digit drop PIN');
    expect(invalid.errors.weightKg).toContain('between 0.01 and 2000');
    expect(invalid.errors.lengthCm).toContain('between 1 and 500');
    expect(invalid.errors.widthCm).toContain('between 1 and 500');
    expect(invalid.errors.heightCm).toContain('between 1 and 500');
    expect(invalid.errors.declaredValue).toContain('Declared value');
    expect(invalid.errors.prohibitedAttestation).toBe('Confirm the parcel is not prohibited.');
    expect(invalid.errors.pickupTime).toBe('Choose a pickup time for the scheduled slot.');
    expect(DELIVERY_PINCODE_RE.test('560001')).toBe(true);
    expect(DELIVERY_PHONE_RE.test('9876543210')).toBe(true);
    expect(DELIVERY_PHONE_RE.test('5876543210')).toBe(false);

    const tooLong = validateDeliveryForm(
      createInitialDeliveryForm({ ...validForm(), description: 'x'.repeat(301), notes: 'n'.repeat(121) }),
      { stage: 'book' },
    );
    expect(tooLong.errors.description).toContain('300');
    expect(tooLong.errors.notes).toContain('120');
  });

  it('validates booking contact/terms only at the book stage', () => {
    const form = validForm();
    expect(validateDeliveryForm(createInitialDeliveryForm({ ...form, termsAccepted: false }), { stage: 'quote' }).ok).toBe(
      true,
    );
    const missing = validateDeliveryForm(
      createInitialDeliveryForm({
        ...form,
        contactName: 'A',
        contactPhone: '12345',
        contactEmail: 'not-an-email',
        termsAccepted: false,
      }),
      { stage: 'book' },
    );
    expect(missing.ok).toBe(false);
    expect(missing.errors.contactName).toContain('2-120');
    expect(missing.errors.contactPhone).toContain('10-digit');
    expect(missing.errors.contactEmail).toContain('valid email');
    expect(missing.errors.termsAccepted).toBe('Accept the terms to confirm the booking.');
    expect(validateDeliveryForm(form, { stage: 'book' })).toEqual({ ok: true, errors: {} });
  });

  it('builds serviceability/quote/book payloads matching the backend DTO contract', () => {
    const form = validForm();
    const now = new Date('2026-12-19T10:00:00.000Z');
    const request = buildServiceabilityRequest(form, now);
    expect(request).toEqual({
      pickup: { pincode: '560001', locality: 'MG Road', line1: '12 Residency Road' },
      drop: { pincode: '560034', locality: 'Koramangala' },
      parcel: {
        category: 'small_parcel',
        description: 'Books',
        weightKg: 2,
        dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 },
        declaredValue: 2500,
        fragile: true,
        coldChain: false,
        loadingHelp: true,
        prohibitedAttestation: true,
      },
    });
    expect(request.pickupSlotAt).toBeUndefined();

    const scheduled = buildServiceabilityRequest(
      createInitialDeliveryForm({ ...form, scheduleMode: 'schedule', pickupTime: '18:30' }),
      now,
    );
    expect(scheduled.pickupSlotAt).toBe('2026-12-19T18:30:00+05:30');

    const quote = buildQuoteRequest(form, '3W', now);
    expect(quote).toMatchObject({ vehicleClass: '3W', pickup: { pincode: '560001' }, parcel: { weightKg: 2 } });

    const book = buildBookRequest(form, 'signed.quote.token');
    expect(book).toEqual({
      quoteToken: 'signed.quote.token',
      contact: { name: 'Asha Rao', phone: '9876543210', email: 'asha@example.com' },
      termsAccepted: true,
      paymentMode: 'prepaid',
    });
    expect(buildDeliveryContact(createInitialDeliveryForm({ contactName: ' A ', contactPhone: '9876543210' }))).toEqual({
      name: 'A',
      phone: '9876543210',
    });
    expect(buildBookRequest(createInitialDeliveryForm({ ...form, notes: '  Ring bell  ' }), 'tok').notes).toBe(
      'Ring bell',
    );
    expect(buildDeliveryParcel(createInitialDeliveryForm({ ...form, declaredValue: '' })).declaredValue).toBeUndefined();
    expect(buildDeliveryAddress(form, 'drop')).toEqual({ pincode: '560034', locality: 'Koramangala' });
  });

  it('derives the next IST pickup slot from HH:mm without native date inputs', () => {
    const morning = new Date('2026-12-19T03:00:00.000Z'); // 08:30 IST
    expect(buildPickupSlotAt('09:15', morning)).toBe('2026-12-19T09:15:00+05:30');
    expect(buildPickupSlotAt('08:15', morning)).toBe('2026-12-20T08:15:00+05:30'); // already passed -> next day
    const late = new Date('2026-12-31T20:00:00.000Z'); // 01:30 IST on 1 Jan 2027
    expect(buildPickupSlotAt('00:30', late)).toBe('2027-01-02T00:30:00+05:30');
    expect(buildPickupSlotAt('23:59', late)).toBe('2027-01-01T23:59:00+05:30');
    for (const bad of ['', '9:15', '24:00', '12:60', 'noon', undefined as any]) {
      expect(buildPickupSlotAt(bad, morning)).toBeUndefined();
    }
  });

  it('formats money, cancellation rules, vehicle labels and tracking tokens for display', () => {
    expect(formatDeliveryMoney(139.24)).toContain('139.24');
    expect(formatDeliveryMoney(undefined)).toContain('0.00');
    expect(formatDeliveryMoney(Number.NaN)).toContain('0.00');
    expect(describeCancellationRule({ stage: 'before_assign', feeType: 'none' })).toEqual({
      label: 'Before rider assigned',
      detail: 'No fee',
    });
    expect(describeCancellationRule({ stage: 'after_assign_before_pickup', feeType: 'percent_base', feeValue: 20 })).toEqual({
      label: 'After rider assigned, before pickup',
      detail: '20% of base fare',
    });
    expect(describeCancellationRule({ stage: 'after_pickup', feeType: 'not_allowed' }).detail).toContain('return-to-origin');
    expect(describeCancellationRule({ stage: 'after_assign_before_pickup', feeType: 'flat', feeValue: 25 }).detail).toContain(
      '25.00',
    );
    expect(vehicleClassLabel('2W')).toBe('2-Wheeler');
    expect(vehicleClassLabel('3W')).toBe('3-Wheeler');
    expect(vehicleClassLabel('TEMPO')).toBe('Tempo');
    expect(vehicleClassLabel('UNKNOWN')).toBe('UNKNOWN');
    expect(summarizeTrackingToken('abcdef1234567890')).toBe('abcdef…567890');
    expect(summarizeTrackingToken('short')).toBe('short');
  });

  it('generates contract-valid idempotency keys and maps delivery errors to honest messages', () => {
    const a = generateDeliveryIdempotencyKey();
    const b = generateDeliveryIdempotencyKey();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
    expect(a.startsWith('delivery-')).toBe(true);

    expect(reasonCodeMessage('OUTSIDE_SERVICE_RADIUS')).toContain('40 km');
    expect(reasonCodeMessage('DROP_OUTSIDE_SERVICE_ZONE')).toContain('Drop pincode');
    expect(reasonCodeMessage('ROUTING_UNAVAILABLE')).toContain('routing is temporarily unavailable');
    expect(reasonCodeMessage('PROHIBITED_ITEM')).toContain('prohibited');
    expect(reasonCodeMessage('NO_ELIGIBLE_VEHICLE_CLASS')).toContain('No available vehicle class');
    expect(reasonCodeMessage('SOMETHING_NEW')).toContain('SOMETHING_NEW');
    expect(reasonCodeMessage(undefined)).toBe('');

    expect(deliveryErrorMessage({ status: 422, code: 'NOT_SERVICEABLE', reasonCode: 'OUTSIDE_SERVICE_RADIUS' })).toContain(
      '40 km',
    );
    expect(deliveryErrorMessage({ status: 409, code: 'IDEMPOTENCY_IN_PROGRESS' })).toContain('safe to retry');
    expect(deliveryErrorMessage({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' })).toContain('Refresh your quote');
    expect(deliveryErrorMessage({ status: 503, code: 'PROVIDER_NOT_CONFIGURED' })).toContain('no money was charged');
    expect(deliveryErrorMessage({ status: 400, message: 'Quote token expired' })).toContain('quote has expired');
    expect(deliveryErrorMessage({ status: 409, message: 'Quote token has already been used' })).toContain('already used');
    expect(deliveryErrorMessage({ status: 400, message: 'Invalid quote token' })).toContain('invalid');
    expect(deliveryErrorMessage({ status: 429 })).toContain('Too many requests');
    expect(deliveryErrorMessage({ status: 0, message: 'Cannot reach the delivery service.' })).toContain('Cannot reach');
    expect(deliveryErrorMessage({})).toContain('Something went wrong');
  });
});
