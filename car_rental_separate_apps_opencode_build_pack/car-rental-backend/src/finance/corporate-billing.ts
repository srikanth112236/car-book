import { BadRequestException } from '@nestjs/common';
import { normalizeRentalModel, normalizeTripType } from '../catalog/taxonomy';
import { round2 } from '../common/utils/money.util';

export interface CorporateBillingBooking {
  _id?: any;
  bookingNumber?: string;
  customerId?: string;
  branchId?: string;
  rentalModel?: string;
  tripType?: string;
  status?: string;
  scheduledAt?: Date | string;
  createdAt?: Date | string;
  trip?: Record<string, any>;
  pricingSnapshot?: Record<string, any>;
}

export const CORPORATE_TRIP_TYPES = ['corporate-daily', 'monthly-billing', 'employee-shuttle'] as const;
const NON_BILLABLE_STATUSES = ['Draft', 'Cancelled', 'No Show', 'Refunded'];

/** True for corporate rental-model bookings or corporate-only trip types. */
export function isCorporateBooking(booking: CorporateBillingBooking | null | undefined): boolean {
  if (!booking || typeof booking !== 'object') return false;
  if (normalizeRentalModel(booking.rentalModel) === 'corporate') return true;
  const trip = normalizeTripType(booking.tripType);
  return Boolean(trip && (CORPORATE_TRIP_TYPES as readonly string[]).includes(trip));
}

export function bookingPeriodDate(booking: CorporateBillingBooking | null | undefined): Date | null {
  const raw = booking?.scheduledAt ?? booking?.createdAt;
  if (!raw) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Billing period (`YYYY-MM`, UTC) a booking belongs to. */
export function billingPeriodForBooking(booking: CorporateBillingBooking | null | undefined): string | null {
  const date = bookingPeriodDate(booking);
  if (!date) return null;
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function resolveBillingPeriod(raw?: unknown, now: Date = new Date()): string {
  const value = raw === undefined || raw === null ? '' : String(raw).trim();
  if (!value) {
    return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw new BadRequestException('period must be in YYYY-MM format');
  }
  return value;
}

export function billingPeriodBounds(period: string): { start: Date; end: Date } {
  const normalized = resolveBillingPeriod(period);
  const [year, month] = normalized.split('-').map(Number);
  return {
    start: new Date(Date.UTC(year, month - 1, 1)),
    end: new Date(Date.UTC(year, month, 1)),
  };
}

export function isBillableCorporateBooking(booking: CorporateBillingBooking | null | undefined): boolean {
  if (!isCorporateBooking(booking)) return false;
  return !NON_BILLABLE_STATUSES.includes(String(booking?.status || ''));
}

export function corporateInvoiceDueDate(period: string, issuedAt: Date = new Date()): Date {
  const { end } = billingPeriodBounds(period);
  const due = new Date(end.getTime() + 15 * 86_400_000);
  const minimum = new Date(issuedAt.getTime() + 7 * 86_400_000);
  return due > minimum ? due : minimum;
}

export interface CorporateInvoiceDraft {
  bookingIds: string[];
  lineItems: Array<Record<string, any>>;
  subtotal: number;
  discount: number;
  taxableValue: number;
  tax: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
  isInterstate: boolean;
  gstin?: string;
  placeOfSupply?: string;
  sacCode: string;
}

/** Build consolidated monthly invoice totals from eligible corporate bookings. */
export function buildCorporateInvoiceDraft(
  bookings: readonly CorporateBillingBooking[],
  customer: any,
  period: string,
  settings?: any,
): CorporateInvoiceDraft {
  const lineItems: Array<Record<string, any>> = [];
  let subtotal = 0;
  let discount = 0;
  let tax = 0;
  let total = 0;
  let isInterstate = false;
  let placeOfSupply: string | undefined;
  for (const booking of bookings) {
    const snap = booking.pricingSnapshot || {};
    const lineSubtotal = round2(Number(snap.subtotal ?? snap.total ?? 0));
    const lineDiscount = round2(Number(snap.discount ?? 0));
    const lineTax = round2(Number(snap.tax ?? 0));
    const lineTotal = round2(
      Number(snap.total ?? Math.max(0, lineSubtotal - lineDiscount) + lineTax),
    );
    const date = bookingPeriodDate(booking);
    const route =
      [booking.trip?.pickup, booking.trip?.drop].filter(Boolean).join(' → ') || 'Corporate trip';
    const dateLabel = date ? date.toISOString().slice(0, 10) : '';
    lineItems.push({
      label: `${booking.bookingNumber || 'Booking'}${dateLabel ? ` · ${dateLabel}` : ''} · ${route}`,
      amount: lineSubtotal,
      discount: lineDiscount,
      tax: lineTax,
      total: lineTotal,
      kind: 'corporate_booking',
      bookingId: String(booking._id || ''),
      bookingNumber: String(booking.bookingNumber || ''),
      scheduledAt: date ? date.toISOString() : null,
    });
    subtotal += lineSubtotal;
    discount += lineDiscount;
    tax += lineTax;
    total += lineTotal;
    if (snap.isInterstate === true) isInterstate = true;
    if (!placeOfSupply && snap.placeOfSupplyStateCode) {
      placeOfSupply = String(snap.placeOfSupplyStateCode);
    }
  }
  subtotal = round2(subtotal);
  discount = round2(discount);
  tax = round2(tax);
  total = round2(total);
  const taxableValue = round2(Math.max(0, subtotal - discount));
  const cgst = isInterstate ? 0 : round2(tax / 2);
  const sgst = isInterstate ? 0 : round2(tax / 2);
  const igst = isInterstate ? round2(tax) : 0;
  const corporateGst =
    customer?.corporateGst && typeof customer.corporateGst === 'object'
      ? customer.corporateGst
      : {};
  const gstin = String(
    corporateGst.gstin ||
      corporateGst.gstNumber ||
      corporateGst.number ||
      settings?.gstin ||
      settings?.taxId ||
      '',
  ).trim();
  const supply = placeOfSupply || String(settings?.stateCode || '').trim();
  return {
    bookingIds: bookings.map((booking) => String(booking._id || '')),
    lineItems,
    subtotal,
    discount,
    taxableValue,
    tax,
    cgst,
    sgst,
    igst,
    total,
    isInterstate,
    ...(gstin ? { gstin } : {}),
    ...(supply ? { placeOfSupply: supply } : {}),
    sacCode: '9966',
  };
}
