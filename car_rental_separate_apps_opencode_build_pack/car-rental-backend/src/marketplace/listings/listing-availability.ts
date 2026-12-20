/** Pure availability helpers for marketplace listings (unit-tested). */

export function dateKey(d: Date | string): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

export function rangesOverlap(aFrom: Date, aTo: Date, bFrom: Date, bTo: Date): boolean {
  return aFrom.getTime() < bTo.getTime() && bFrom.getTime() < aTo.getTime();
}

/** Blocked calendar date keys inside an inclusive [from, to] window. */
export function blockedDatesBetween(blockedDates: string[], from: string, to: string): string[] {
  return [...new Set(blockedDates)].filter((key) => key >= from && key <= to).sort();
}

export interface ListingAvailabilityResult {
  available: boolean;
  blocked: string[];
  busy: { from: string; to: string; ref?: string }[];
}

/** Turnaround buffer between bookings (cleaning/travel) in minutes; Chunk 1.6. */
export const DEFAULT_BOOKING_BUFFER_MINUTES = 60;
export const MAX_BOOKING_BUFFER_MINUTES = 240;

export function bookingBufferMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number.parseInt(String(env.MARKETPLACE_BOOKING_BUFFER_MINUTES ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_BOOKING_BUFFER_MINUTES;
  return Math.min(MAX_BOOKING_BUFFER_MINUTES, parsed);
}

/**
 * A requested window is unavailable when any calendar day is blocked or an
 * existing busy interval overlaps it. Booking intervals are half-open
 * [from, to) so a pickup exactly when another returns is allowed.
 *
 * `bufferMinutes` expands each existing busy interval by the turnaround
 * buffer on both sides, so a new booking cannot start within the buffer after
 * a previous return (or end within the buffer before the next pickup).
 */
export function isRangeAvailable(input: {
  blockedDates: string[];
  busy: { from: Date; to: Date; ref?: string }[];
  from: Date;
  to: Date;
  bufferMinutes?: number;
}): ListingAvailabilityResult {
  const fromKey = dateKey(input.from);
  const toKey = dateKey(input.to);
  const blocked = blockedDatesBetween(input.blockedDates || [], fromKey, toKey);
  const requestedBuffer = Number(input.bufferMinutes ?? 0);
  const bufferMs =
    (Number.isFinite(requestedBuffer) && requestedBuffer > 0
      ? Math.min(MAX_BOOKING_BUFFER_MINUTES, requestedBuffer)
      : 0) * 60_000;
  const busy = (input.busy || [])
    .filter((b) =>
      rangesOverlap(
        input.from,
        input.to,
        new Date(b.from.getTime() - bufferMs),
        new Date(b.to.getTime() + bufferMs),
      ),
    )
    .map((b) => ({ from: b.from.toISOString(), to: b.to.toISOString(), ref: b.ref }));
  return { available: blocked.length === 0 && busy.length === 0, blocked, busy };
}
