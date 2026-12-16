import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { BookingSchema } from './booking.schema';

describe('Booking schema write discipline', () => {
  it('declares billed damage metadata and enforces strict schema writes', () => {
    expect(BookingSchema.path('damageCharges')).toBeTruthy();
    expect(BookingSchema.path('damageWaiver')).toBeTruthy();
    expect(BookingSchema.get('strict')).toBe('throw');

    const BookingModel = mongoose.model('BookingSchemaStrictProbe', BookingSchema);
    const doc: any = new BookingModel({
      bookingNumber: 'BK-STRICT-1',
      companyId: 'c1',
      bookingType: 'one-way',
      trip: {},
      pricingSnapshot: {},
    });
    expect(() => doc.set('notARealField', 'boom')).toThrow(/notARealField/);
    expect(() => {
      doc.damageCharges = { status: 'billed', amount: 500 };
    }).not.toThrow();
  });

  it('every booking document field written by lifecycle services exists on the schema', () => {
    const files = [
      'src/bookings/bookings.service.ts',
      'src/bookings/booking-state.service.ts',
      'src/inspections/inspections.service.ts',
      'src/portal/portal.service.ts',
    ];
    const missing: string[] = [];
    for (const relative of files) {
      const source = fs.readFileSync(path.join(process.cwd(), relative), 'utf8');
      const assigned = new Set<string>();
      for (const match of source.matchAll(
        /\b(?:b|booking|updated|existingBooking|doc)\s*\.\s*([a-zA-Z0-9_]+)\s*=(?!=)/g,
      )) {
        assigned.add(match[1]);
      }
      for (const field of assigned) {
        if (!BookingSchema.path(field)) missing.push(`${relative}:${field}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
