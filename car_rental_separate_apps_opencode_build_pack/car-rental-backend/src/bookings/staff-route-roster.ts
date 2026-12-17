import { normalizeRentalModel, normalizeTripType } from '../catalog/taxonomy';

export const STAFF_ROUTE_TRIP_TYPES = ['staff-route', 'employee-shuttle'] as const;

export interface RecurringSeriesLike {
  _id?: any;
  name?: string;
  status?: string;
  frequency?: string;
  interval?: number;
  count?: number;
  startAt?: Date | string;
  generatedCount?: number;
  template?: Record<string, any>;
  generatedBookingIds?: string[];
}

/** Series that belong on the staff route roster (bus/staff transport or employee shuttle). */
export function isStaffRouteSeries(series: RecurringSeriesLike | null | undefined): boolean {
  if (!series || typeof series !== 'object') return false;
  const template = series.template || {};
  const trip = template.trip || {};
  const model =
    normalizeRentalModel(template.rentalModel ?? template.model) ??
    String(template.rentalModel ?? '');
  const tripType =
    normalizeTripType(template.tripType ?? trip.tripType) ??
    String(template.tripType ?? '');
  return (
    model === 'busStaff' ||
    (STAFF_ROUTE_TRIP_TYPES as readonly string[]).includes(tripType)
  );
}

/** Absolute occurrence date for the Nth generated booking (0-based), matching generate(). */
export function occurrenceForSeries(series: RecurringSeriesLike, index: number): Date {
  const base = new Date(series.startAt as any);
  const interval = Math.max(1, Number(series.interval) || 1);
  const step = Math.max(0, index) * interval;
  const occurrence = new Date(base.getTime());
  if (series.frequency === 'monthly') {
    occurrence.setMonth(occurrence.getMonth() + step);
  } else {
    occurrence.setDate(occurrence.getDate() + step * 7);
  }
  return occurrence;
}

export function nextOccurrenceForSeries(series: RecurringSeriesLike): string | null {
  if (String(series?.status || '') !== 'active') return null;
  const generated = Number(series?.generatedCount || 0);
  const count = Number(series?.count || 0);
  if (generated >= count) return null;
  const next = occurrenceForSeries(series, generated);
  return Number.isNaN(next.getTime()) ? null : next.toISOString();
}

export function seriesStops(series: RecurringSeriesLike | null | undefined): string[] {
  const template = series?.template || {};
  const raw = template.stops ?? template.trip?.stops ?? [];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((stop: any) =>
      typeof stop === 'string'
        ? stop.trim()
        : String(stop?.name ?? stop?.label ?? stop?.stop ?? '').trim(),
    )
    .filter(Boolean);
}

export function seriesManifest(
  series: RecurringSeriesLike | null | undefined,
): Array<{ name: string; phone?: string }> {
  const template = series?.template || {};
  const raw = template.manifest ?? template.trip?.manifest ?? [];
  if (!Array.isArray(raw)) return [];
  return raw
    .map((passenger: any) => {
      if (typeof passenger === 'string') {
        const [name, phone] = passenger.split(',').map((part) => part.trim());
        return { name: name || '', ...(phone ? { phone } : {}) };
      }
      return {
        name: String(passenger?.name ?? '').trim(),
        ...(passenger?.phone ? { phone: String(passenger.phone).trim() } : {}),
      };
    })
    .filter((passenger) => Boolean(passenger.name));
}
