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

  it('sanitises structured tour itinerary days and derives a readable summary', () => {
    const details = sanitizeDedicatedTripDetails({
      itineraryDays: [
        { day: 9, title: '  Hyderabad city tour ', location: ' Charminar ', description: 'Heritage walk and lunch ' },
        { title: '   ' },
        { title: 'Warangal forts', description: 'x'.repeat(900) },
        'not-a-day',
      ],
    });
    expect(details.itineraryDays).toEqual([
      { day: 1, title: 'Hyderabad city tour', location: 'Charminar', description: 'Heritage walk and lunch' },
      { day: 2, title: 'Warangal forts', description: 'x'.repeat(600) },
    ]);
    expect(details.itinerary).toBe(
      `Day 1: Hyderabad city tour (Charminar) — Heritage walk and lunch\nDay 2: Warangal forts — ${'x'.repeat(600)}`,
    );

    const explicit = sanitizeDedicatedTripDetails({
      itinerary: 'Custom summary kept',
      itineraryDays: [{ title: 'Day one' }],
    });
    expect(explicit.itinerary).toBe('Custom summary kept');
    expect(explicit.itineraryDays).toEqual([{ day: 1, title: 'Day one' }]);

    const many = sanitizeDedicatedTripDetails({
      itineraryDays: Array.from({ length: 40 }, (_, index) => ({ title: `Day ${index + 1}` })),
    });
    expect(many.itineraryDays).toHaveLength(30);
    expect(sanitizeDedicatedTripDetails({ itineraryDays: 'nope' }).itineraryDays).toBeUndefined();
  });
});
