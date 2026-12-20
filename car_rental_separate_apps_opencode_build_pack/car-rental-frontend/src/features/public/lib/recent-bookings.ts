/**
 * Device-local "recent bookings" memory for the search spotlight (Phase 3).
 * Written when a marketplace booking succeeds; read by the search combobox to
 * offer one-click re-booking. Purely local, never sent to the server.
 */
export interface RecentBooking {
  listingId: string;
  title: string;
  bookingNumber?: string;
  date?: string;
  city?: string;
}

export const RECENT_BOOKINGS_KEY = 'mk-recent-bookings';
const MAX_RECENT_BOOKINGS = 5;

export function readRecentBookings(): RecentBooking[] {
  try {
    const raw = localStorage.getItem(RECENT_BOOKINGS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry) => entry && typeof entry.listingId === 'string' && typeof entry.title === 'string')
      .slice(0, MAX_RECENT_BOOKINGS);
  } catch {
    return [];
  }
}

export function saveRecentBooking(entry: RecentBooking): RecentBooking[] {
  const current = readRecentBookings();
  const key = entry.bookingNumber || entry.listingId;
  const filtered = current.filter((row) => (row.bookingNumber || row.listingId) !== key);
  const next = [
    {
      listingId: entry.listingId,
      title: entry.title,
      bookingNumber: entry.bookingNumber,
      date: entry.date,
      city: entry.city,
    },
    ...filtered,
  ].slice(0, MAX_RECENT_BOOKINGS);
  try {
    localStorage.setItem(RECENT_BOOKINGS_KEY, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
  return next;
}
