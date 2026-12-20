/**
 * Timestamp-aware rental window helpers (Chunk 1.6).
 *
 * Search state stores date keys (YYYY-MM-DD) + optional times (HH:mm).
 * When times are present we send full IST timestamps (`+05:30`) so the API
 * applies exact overlap + turnaround-buffer checks; legacy date-only links
 * remain date-only strings with unchanged behavior.
 */
export const DEFAULT_BOOKING_BUFFER_MINUTES = 60;
export const MAX_BOOKING_BUFFER_MINUTES = 240;
export const BOOKING_TIMEZONE_OFFSET = '+05:30';

export interface SearchWindowInput {
  fromDate?: string;
  toDate?: string;
  fromTime?: string;
  toTime?: string;
}

export interface SearchWindowResult {
  from?: string;
  to?: string;
  /** Set when both sides are present but the timestamp window is invalid. */
  invalid?: string;
}

export function combineDateAndTime(date?: string, time?: string): string | undefined {
  const d = String(date || '').trim();
  if (!d) return undefined;
  const t = String(time || '').trim();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) return d;
  return `${d}T${t}:00${BOOKING_TIMEZONE_OFFSET}`;
}

export function resolveSearchWindow(state: SearchWindowInput): SearchWindowResult {
  const from = combineDateAndTime(state.fromDate, state.fromTime);
  const to = combineDateAndTime(state.toDate, state.toTime);
  if (!from || !to) return { from, to };
  const hasTime = Boolean(state.fromTime || state.toTime);
  if (!hasTime) return { from, to };
  const fromMs = new Date(from).getTime();
  const toMs = new Date(to).getTime();
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
    return { invalid: 'Pickup or return date/time is invalid.' };
  }
  if (toMs <= fromMs) {
    return { invalid: 'Return must be after pickup time.' };
  }
  return { from, to };
}

export function normalizeBufferMinutes(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_BOOKING_BUFFER_MINUTES;
  return Math.min(MAX_BOOKING_BUFFER_MINUTES, Math.round(n));
}

export function bufferNote(minutes: unknown): string {
  const value = normalizeBufferMinutes(minutes);
  return `A ${value}-min turnaround buffer is automatically applied between bookings (cleaning/travel).`;
}
