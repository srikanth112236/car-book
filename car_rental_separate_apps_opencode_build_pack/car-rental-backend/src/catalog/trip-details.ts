/**
 * Dedicated-flow trip details for wedding/events, tours, corporate billing and
 * staff routes. Kept inside the existing `trip` object so quotes, bookings,
 * recurring templates and invoices keep a single flexible contract.
 */
const STRING_FIELDS: Array<[string, number]> = [
  ['eventVenue', 200],
  ['itinerary', 2000],
  ['poNumber', 80],
  ['costCentre', 120],
  ['routeName', 160],
];

export const DEDICATED_TRIP_DETAIL_KEYS = ['eventVenue', 'guestCount', 'itinerary', 'poNumber', 'costCentre', 'routeName'] as const;

export function sanitizeDedicatedTripDetails(trip: Record<string, any> | undefined | null): Record<string, any> {
  const out: Record<string, any> = {};
  if (!trip || typeof trip !== 'object' || Array.isArray(trip)) return out;
  for (const [key, max] of STRING_FIELDS) {
    const raw = trip[key];
    if (typeof raw === 'string' && raw.trim()) out[key] = raw.trim().slice(0, max);
    else if (typeof raw === 'number' && Number.isFinite(raw)) out[key] = String(raw).slice(0, max);
  }
  const guests = trip.guestCount;
  if (guests !== undefined && guests !== null && guests !== '') {
    const numeric = Number(guests);
    if (Number.isFinite(numeric) && numeric >= 0 && numeric <= 100_000) out.guestCount = Math.floor(numeric);
  }
  return out;
}

/** Keep valid dedicated flow details while preserving the rest of the trip. */
export function mergeDedicatedTripDetails(
  trip: Record<string, any> | undefined | null,
  details?: Record<string, any>,
): Record<string, any> {
  const base = trip && typeof trip === 'object' && !Array.isArray(trip) ? { ...trip } : {};
  const sanitized = details ?? sanitizeDedicatedTripDetails(base);
  return { ...base, ...sanitized };
}
