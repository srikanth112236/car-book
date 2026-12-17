import {
  isStaffRouteSeries,
  nextOccurrenceForSeries,
  occurrenceForSeries,
  seriesManifest,
  seriesStops,
} from './staff-route-roster';

const series = (overrides: Record<string, any> = {}) => ({
  _id: 's1',
  name: 'Morning Shift Staff Bus',
  status: 'active',
  frequency: 'weekly',
  interval: 1,
  count: 3,
  startAt: '2026-12-21T02:30:00.000Z',
  generatedCount: 0,
  generatedBookingIds: [],
  template: {
    bookingType: 'one-way',
    assetClass: 'bus',
    rentalModel: 'busStaff',
    tripType: 'staff-route',
    manifest: [{ name: 'Asha', phone: '9876500001' }, { name: 'Ravi' }],
    stops: [{ name: 'Kukatpally' }, { name: 'Madhapur' }],
    trip: {
      pickup: 'Miyapur',
      drop: 'Hitech City',
      routeName: 'Morning shift · Miyapur → Hitech City',
    },
  },
  ...overrides,
});

describe('staff route roster helpers (Phase 10)', () => {
  it('identifies staff-route recurring series', () => {
    expect(isStaffRouteSeries(series())).toBe(true);
    expect(isStaffRouteSeries(series({ template: { rentalModel: 'busStaff', tripType: 'tour' } }))).toBe(true);
    expect(
      isStaffRouteSeries(
        series({ template: { rentalModel: 'corporate', tripType: 'employee-shuttle' } }),
      ),
    ).toBe(true);
    expect(
      isStaffRouteSeries(series({ template: { rentalModel: 'corporate', tripType: 'corporate-daily' } })),
    ).toBe(false);
    expect(
      isStaffRouteSeries(series({ template: { rentalModel: 'selfDrive', tripType: 'daily' } })),
    ).toBe(false);
    expect(isStaffRouteSeries(null)).toBe(false);
  });

  it('computes weekly and monthly occurrences and the next run', () => {
    const s = series();
    expect(occurrenceForSeries(s, 0).toISOString()).toBe('2026-12-21T02:30:00.000Z');
    expect(occurrenceForSeries(s, 2).toISOString()).toBe('2027-01-04T02:30:00.000Z');
    expect(occurrenceForSeries(series({ interval: 2 }), 1).toISOString()).toBe('2027-01-04T02:30:00.000Z');
    expect(occurrenceForSeries(series({ frequency: 'monthly', startAt: '2026-12-21T02:30:00.000Z' }), 1).toISOString()).toBe(
      '2027-01-21T02:30:00.000Z',
    );
    expect(nextOccurrenceForSeries(s)).toBe('2026-12-21T02:30:00.000Z');
    expect(nextOccurrenceForSeries(series({ generatedCount: 1 }))).toBe('2026-12-28T02:30:00.000Z');
    expect(nextOccurrenceForSeries(series({ generatedCount: 3 }))).toBeNull();
    expect(nextOccurrenceForSeries(series({ status: 'paused' }))).toBeNull();
    expect(nextOccurrenceForSeries(series({ status: 'cancelled' }))).toBeNull();
  });

  it('extracts route stops and passenger manifests from templates', () => {
    const s = series();
    expect(seriesStops(s)).toEqual(['Kukatpally', 'Madhapur']);
    expect(seriesManifest(s)).toEqual([
      { name: 'Asha', phone: '9876500001' },
      { name: 'Ravi' },
    ]);
    expect(
      seriesStops(series({ template: { trip: { stops: ['Stop A', { label: 'Stop B' }] } } })),
    ).toEqual(['Stop A', 'Stop B']);
    expect(
      seriesManifest(series({ template: { manifest: ['Asha, 999', { name: ' Ravi ', phone: '888' }] } })),
    ).toEqual([
      { name: 'Asha', phone: '999' },
      { name: 'Ravi', phone: '888' },
    ]);
    expect(seriesStops(series({ template: {} }))).toEqual([]);
    expect(seriesManifest(series({ template: {} }))).toEqual([]);
  });
});
