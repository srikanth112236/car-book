import { BadRequestException } from '@nestjs/common';
import {
  billingPeriodBounds,
  billingPeriodForBooking,
  buildCorporateInvoiceDraft,
  corporateInvoiceDueDate,
  isBillableCorporateBooking,
  isCorporateBooking,
  resolveBillingPeriod,
} from './corporate-billing';

const booking = (overrides: Record<string, any> = {}) => ({
  _id: 'b1',
  bookingNumber: 'BK-001001',
  customerId: 'cust-1',
  branchId: 'br-1',
  rentalModel: 'corporate',
  tripType: 'corporate-daily',
  status: 'Confirmed',
  scheduledAt: '2026-12-18T09:00:00.000Z',
  trip: { pickup: 'Hitec City', drop: 'Gachibowli' },
  pricingSnapshot: { subtotal: 5000, discount: 500, tax: 810, total: 5310 },
  ...overrides,
});

describe('corporate monthly billing helpers (Phase 9)', () => {
  it('recognises corporate bookings and skips cancelled/draft rows', () => {
    expect(isCorporateBooking(booking())).toBe(true);
    expect(isCorporateBooking(booking({ rentalModel: '', tripType: 'Monthly Billing' }))).toBe(true);
    expect(isCorporateBooking(booking({ rentalModel: '', tripType: 'employee-shuttle' }))).toBe(true);
    expect(isCorporateBooking(booking({ rentalModel: 'monthlySubscription', tripType: 'monthly' }))).toBe(false);
    expect(isCorporateBooking(booking({ rentalModel: 'selfDrive', tripType: 'daily' }))).toBe(false);
    expect(isBillableCorporateBooking(booking({ status: 'Confirmed' }))).toBe(true);
    expect(isBillableCorporateBooking(booking({ status: 'Completed' }))).toBe(true);
    expect(isBillableCorporateBooking(booking({ status: 'Draft' }))).toBe(false);
    expect(isBillableCorporateBooking(booking({ status: 'Cancelled' }))).toBe(false);
    expect(isBillableCorporateBooking(booking({ status: 'No Show' }))).toBe(false);
    expect(isBillableCorporateBooking(booking({ status: 'Refunded' }))).toBe(false);
  });

  it('resolves billing periods in UTC and validates the YYYY-MM format', () => {
    expect(billingPeriodForBooking(booking())).toBe('2026-12');
    expect(billingPeriodForBooking(booking({ scheduledAt: undefined, createdAt: '2026-11-03T10:00:00.000Z' }))).toBe('2026-11');
    expect(billingPeriodForBooking({})).toBeNull();
    expect(resolveBillingPeriod('2026-12')).toBe('2026-12');
    expect(resolveBillingPeriod(undefined, new Date('2026-12-17T00:00:00.000Z'))).toBe('2026-12');
    expect(() => resolveBillingPeriod('2026-13')).toThrow(BadRequestException);
    expect(() => resolveBillingPeriod('December')).toThrow(/YYYY-MM/);
    const { start, end } = billingPeriodBounds('2026-12');
    expect(start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(corporateInvoiceDueDate('2026-12', new Date('2026-12-17T00:00:00.000Z')).toISOString()).toBe(
      '2027-01-16T00:00:00.000Z',
    );
    // A late-issued invoice always gets at least 7 days.
    expect(corporateInvoiceDueDate('2026-12', new Date('2027-01-10T00:00:00.000Z')).toISOString()).toBe(
      '2027-01-17T00:00:00.000Z',
    );
  });

  it('builds consolidated invoice lines, totals and GST split', () => {
    const draft = buildCorporateInvoiceDraft(
      [
        booking(),
        booking({
          _id: 'b2',
          bookingNumber: 'BK-001002',
          scheduledAt: '2026-12-19T09:00:00.000Z',
          trip: { pickup: 'Airport', drop: 'Hotel' },
          pricingSnapshot: { subtotal: 3000, discount: 0, tax: 540, total: 3540 },
        }),
      ],
      { _id: 'cust-1', name: 'Acme Corp', corporateGst: { gstin: '36AAACA1234A1Z5' } },
      '2026-12',
      { gstin: '36BRANCHGSTIN', stateCode: '36' },
    );
    expect(draft.bookingIds).toEqual(['b1', 'b2']);
    expect(draft.lineItems).toEqual([
      expect.objectContaining({
        label: 'BK-001001 · 2026-12-18 · Hitec City → Gachibowli',
        amount: 5000,
        discount: 500,
        tax: 810,
        total: 5310,
        kind: 'corporate_booking',
        bookingId: 'b1',
      }),
      expect.objectContaining({
        label: 'BK-001002 · 2026-12-19 · Airport → Hotel',
        amount: 3000,
        tax: 540,
        total: 3540,
      }),
    ]);
    expect(draft).toEqual(
      expect.objectContaining({
        subtotal: 8000,
        discount: 500,
        taxableValue: 7500,
        tax: 1350,
        cgst: 675,
        sgst: 675,
        igst: 0,
        total: 8850,
        isInterstate: false,
        gstin: '36AAACA1234A1Z5',
        placeOfSupply: '36',
        sacCode: '9966',
      }),
    );

    const interstate = buildCorporateInvoiceDraft(
      [booking({ pricingSnapshot: { subtotal: 1000, discount: 0, tax: 180, total: 1180, isInterstate: true, placeOfSupplyStateCode: '27' } })],
      { name: 'No GST' },
      '2026-12',
      { gstin: '36BRANCHGSTIN', stateCode: '36' },
    );
    expect(interstate).toEqual(
      expect.objectContaining({
        cgst: 0,
        sgst: 0,
        igst: 180,
        isInterstate: true,
        gstin: '36BRANCHGSTIN',
        placeOfSupply: '27',
      }),
    );
  });
});
