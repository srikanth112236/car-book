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

  it('builds a structured day-by-day itinerary and derives the summary when no free-text summary is typed', () => {
    const trip = buildTrip({
      ...EMPTY_WIZARD,
      pickup: 'Hyderabad',
      drop: 'Warangal',
      rentalModel: 'tourPackage',
      tripType: 'tour',
      itineraryDays: [
        { title: '  Hyderabad city tour ', description: ' Charminar and Chowmahalla ' },
        { title: '   ', description: 'ignored' },
        { title: 'Warangal forts', description: '' },
      ],
    });
    expect(trip.itineraryDays).toEqual([
      { day: 1, title: 'Hyderabad city tour', description: 'Charminar and Chowmahalla' },
      { day: 2, title: 'Warangal forts' },
    ]);
    expect(trip.itinerary).toBe(
      'Day 1: Hyderabad city tour — Charminar and Chowmahalla\nDay 2: Warangal forts',
    );
  });

  it('prefers the explicit itinerary summary while keeping structured days', () => {
    const trip = buildTrip({
      ...EMPTY_WIZARD,
      pickup: 'A',
      drop: 'B',
      itinerary: 'Custom summary',
      itineraryDays: [{ title: 'Day one', description: 'Museum' }],
    });
    expect(trip.itinerary).toBe('Custom summary');
    expect(trip.itineraryDays).toEqual([{ day: 1, title: 'Day one', description: 'Museum' }]);
  });
});
