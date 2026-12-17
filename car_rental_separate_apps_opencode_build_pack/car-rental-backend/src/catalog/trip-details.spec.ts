import { mergeDedicatedTripDetails, sanitizeDedicatedTripDetails } from './trip-details';

describe('dedicated trip details (P4)', () => {
  it('normalises and bounds dedicated fields for event, tour, corporate and staff-route trips', () => {
    const details = sanitizeDedicatedTripDetails({
      eventVenue: '  HITEX Exhibition Centre  ',
      guestCount: '150.9',
      itinerary: 'Day 1 Hyderabad\nDay 2 Warangal',
      poNumber: 'PO-2026-0042',
      costCentre: 'ENG-OPS',
      routeName: 'Miyapur – Hitech City morning',
      unknownField: 'ignored',
    });
    expect(details).toEqual({
      eventVenue: 'HITEX Exhibition Centre',
      guestCount: 150,
      itinerary: 'Day 1 Hyderabad\nDay 2 Warangal',
      poNumber: 'PO-2026-0042',
      costCentre: 'ENG-OPS',
      routeName: 'Miyapur – Hitech City morning',
    });
    expect(details.unknownField).toBeUndefined();
  });

  it('drops empty, invalid or abusive values', () => {
    const details = sanitizeDedicatedTripDetails({
      eventVenue: '   ',
      guestCount: 'many',
      itinerary: 'x'.repeat(2500),
      poNumber: 12345,
      costCentre: null,
      routeName: ['not', 'a', 'string'],
    });
    expect(details.eventVenue).toBeUndefined();
    expect(details.guestCount).toBeUndefined();
    expect(details.itinerary).toHaveLength(2000);
    expect(details.poNumber).toBe('12345');
    expect(details.costCentre).toBeUndefined();
    expect(details.routeName).toBeUndefined();
    expect(sanitizeDedicatedTripDetails(undefined)).toEqual({});
    expect(sanitizeDedicatedTripDetails({ guestCount: -5 })).toEqual({});
    expect(sanitizeDedicatedTripDetails({ guestCount: 999999 })).toEqual({});
  });

  it('merges sanitised details into an existing quote/booking trip without touching core fields', () => {
    const trip = { pickup: 'A', drop: 'B', eventVenue: 'Old Hall', guestCount: 40, notes: 'keep me' };
    const merged = mergeDedicatedTripDetails(trip, sanitizeDedicatedTripDetails({ eventVenue: 'New Hall', guestCount: '80' }));
    expect(merged).toEqual({ pickup: 'A', drop: 'B', notes: 'keep me', eventVenue: 'New Hall', guestCount: 80 });
    // re-sanitising an existing trip keeps valid fields intact
    expect(mergeDedicatedTripDetails({ pickup: 'A', routeName: 'Route 1', routeStops: ['X'] })).toEqual({
      pickup: 'A', routeName: 'Route 1', routeStops: ['X'],
    });
  });
});
