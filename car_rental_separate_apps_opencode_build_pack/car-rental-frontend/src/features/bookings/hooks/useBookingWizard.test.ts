import { describe, expect, it } from 'vitest';
import { EMPTY_WIZARD, buildTrip } from './useBookingWizard';

describe('booking wizard dedicated trip details (P4)', () => {
  it('omits dedicated fields until they are filled in', () => {
    const trip = buildTrip({ ...EMPTY_WIZARD, pickup: 'Hitech City', drop: 'Secunderabad' });
    expect(trip).toEqual({ pickup: 'Hitech City', drop: 'Secunderabad' });
  });

  it('includes wedding, tour, corporate and staff-route details in the trip payload', () => {
    const trip = buildTrip({
      ...EMPTY_WIZARD,
      pickup: 'Hitech City',
      drop: 'HITEX',
      returnAt: '2026-12-20T10:00:00.000Z',
      passengers: '2',
      eventVenue: ' HITEX Exhibition Centre ',
      guestCount: '150',
      itinerary: 'Day 1 Hyderabad\nDay 2 Warangal',
      poNumber: 'PO-2026-0042',
      costCentre: 'ENG-OPS',
      routeName: 'Miyapur – Hitech City morning',
      rentalModel: 'corporate',
      tripType: 'corporate-daily',
    });
    expect(trip).toEqual(expect.objectContaining({
      pickup: 'Hitech City',
      drop: 'HITEX',
      passengers: 2,
      returnAt: '2026-12-20T10:00:00.000Z',
      eventVenue: 'HITEX Exhibition Centre',
      guestCount: 150,
      itinerary: 'Day 1 Hyderabad\nDay 2 Warangal',
      poNumber: 'PO-2026-0042',
      costCentre: 'ENG-OPS',
      routeName: 'Miyapur – Hitech City morning',
    }));
  });
});
