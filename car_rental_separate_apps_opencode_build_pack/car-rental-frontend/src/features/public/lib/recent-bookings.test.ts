import { beforeEach, describe, expect, it } from 'vitest';
import { RECENT_BOOKINGS_KEY, readRecentBookings, saveRecentBooking } from './recent-bookings';

function stubStorage() {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
  return store;
}

describe('recent bookings spotlight memory (Phase 3)', () => {
  beforeEach(() => {
    stubStorage();
  });

  it('starts empty and de-duplicates by booking number', () => {
    expect(readRecentBookings()).toEqual([]);
    saveRecentBooking({ listingId: 'l1', title: 'Demo car', bookingNumber: 'BK-1', date: '2027-02-01' });
    saveRecentBooking({ listingId: 'l2', title: 'Demo bike', bookingNumber: 'BK-2' });
    saveRecentBooking({ listingId: 'l1', title: 'Demo car', bookingNumber: 'BK-1', date: '2027-02-03' });
    const rows = readRecentBookings();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(expect.objectContaining({ title: 'Demo car', date: '2027-02-03' }));
    expect(rows[1].title).toBe('Demo bike');
  });

  it('keeps at most five entries newest first', () => {
    for (let i = 1; i <= 7; i += 1) {
      saveRecentBooking({ listingId: `l${i}`, title: `Vehicle ${i}`, bookingNumber: `BK-${i}` });
    }
    const rows = readRecentBookings();
    expect(rows.map((r) => r.bookingNumber)).toEqual(['BK-7', 'BK-6', 'BK-5', 'BK-4', 'BK-3']);
  });

  it('ignores malformed storage and invalid entries', () => {
    localStorage.setItem(RECENT_BOOKINGS_KEY, '{not json');
    expect(readRecentBookings()).toEqual([]);
    localStorage.setItem(RECENT_BOOKINGS_KEY, JSON.stringify([{ nope: true }, { listingId: 'l1', title: 'Ok' }]));
    expect(readRecentBookings()).toEqual([{ listingId: 'l1', title: 'Ok' }]);
  });
});
