/**
 * Session-only memory of the latest marketplace booking (Phase 5). It lets the
 * guest tracking page resume a lookup right after booking without storing PII
 * beyond the browser tab session.
 */
export const LAST_BOOKING_KEY = 'mk-last-booking';

export interface LastBooking {
  bookingNumber: string;
  phone: string;
}

export function saveLastBooking(entry: { bookingNumber?: string; phone?: string }): void {
  const bookingNumber = String(entry.bookingNumber || '').trim();
  const phone = String(entry.phone || '').trim();
  if (!bookingNumber || !phone) return;
  try {
    sessionStorage.setItem(LAST_BOOKING_KEY, JSON.stringify({ bookingNumber, phone }));
  } catch {
    /* storage unavailable */
  }
}

export function readLastBooking(): LastBooking | null {
  try {
    const raw = sessionStorage.getItem(LAST_BOOKING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.bookingNumber === 'string' && typeof parsed.phone === 'string') {
      return { bookingNumber: parsed.bookingNumber, phone: parsed.phone };
    }
    return null;
  } catch {
    return null;
  }
}
