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

export const DEDICATED_TRIP_DETAIL_KEYS = ['eventVenue', 'guestCount', 'itinerary', 'itineraryDays', 'poNumber', 'costCentre', 'routeName'] as const;

const ITINERARY_DAY_LIMIT = 30;

export interface TourItineraryDay {
  day: number;
  title: string;
  location?: string;
  description?: string;
}

/** Bound and sanitise the structured day-by-day tour itinerary. */
export function sanitizeItineraryDays(raw: unknown): TourItineraryDay[] {
  if (!Array.isArray(raw)) return [];
  const days: TourItineraryDay[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const source = item as Record<string, any>;
    const title = typeof source.title === 'string' ? source.title.trim().slice(0, 120) : '';
    if (!title) continue;
    const location = typeof source.location === 'string' ? source.location.trim().slice(0, 120) : '';
    const description = typeof source.description === 'string' ? source.description.trim().slice(0, 600) : '';
    days.push({
      day: days.length + 1,
      title,
      ...(location ? { location } : {}),
      ...(description ? { description } : {}),
    });
    if (days.length >= ITINERARY_DAY_LIMIT) break;
  }
  return days;
}

export function itineraryDaysSummary(days: readonly TourItineraryDay[]): string {
  return days
    .map(
      (entry) =>
        `Day ${entry.day}: ${entry.title}${entry.location ? ` (${entry.location})` : ''}${entry.description ? ` — ${entry.description}` : ''}`,
    )
    .join('\n')
    .slice(0, 2000);
}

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
  const itineraryDays = sanitizeItineraryDays(trip.itineraryDays);
  if (itineraryDays.length) {
    out.itineraryDays = itineraryDays;
    if (!out.itinerary) out.itinerary = itineraryDaysSummary(itineraryDays);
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
