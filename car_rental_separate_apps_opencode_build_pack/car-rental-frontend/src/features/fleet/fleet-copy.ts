/**
 * Plain-English vocabulary for fleet screens. The database stores short status
 * codes; owners should never have to read them.
 */

export type Tone = 'ok' | 'warn' | 'danger' | 'neutral' | 'info' | 'brand';

export const VEHICLE_STATUS_INFO: Record<string, { label: string; meaning: string; tone: Tone }> = {
  Available: { label: 'Ready to rent', meaning: 'Free right now and can be booked.', tone: 'ok' },
  Reserved: { label: 'Held', meaning: 'Held for a booking that has not started yet.', tone: 'info' },
  Assigned: { label: 'Assigned', meaning: 'Linked to a booking and waiting to start.', tone: 'info' },
  'On Trip': { label: 'On a trip', meaning: 'Currently out with a customer.', tone: 'brand' },
  Maintenance: { label: 'In the workshop', meaning: 'Being serviced or repaired.', tone: 'warn' },
  Inactive: { label: 'Not in use', meaning: 'Temporarily kept out of rentals.', tone: 'neutral' },
  Retired: { label: 'Retired', meaning: 'Removed from your active fleet.', tone: 'neutral' },
};

export function vehicleStatusInfo(status?: string) {
  if (!status) return { label: 'Unknown', meaning: 'Status has not been set.', tone: 'neutral' as Tone };
  return (
    VEHICLE_STATUS_INFO[status] ?? {
      label: humanWords(status),
      meaning: 'Status recorded on this vehicle.',
      tone: 'neutral' as Tone,
    }
  );
}

/** Vehicle type names used across fleet and compliance screens. */
const ASSET_CLASS_WORDS: Record<string, string> = {
  car: 'Car',
  bike: 'Bike',
  threewheeler: 'Three-wheeler',
  tempo: 'Tempo',
  bus: 'Bus',
  truck: 'Truck',
  trailer: 'Trailer',
  jcb: 'JCB',
  crane: 'Crane',
  equipment: 'Equipment',
};

export function assetClassLabel(value?: string) {
  if (!value) return 'Vehicle';
  return ASSET_CLASS_WORDS[String(value).toLowerCase()] ?? humanWords(value);
}

/** km / hours meters explained for owners. */
export const METER_INFO: Record<string, string> = {
  km: 'Distance (kilometres)',
  hours: 'Engine hours',
};

export function meterLabel(value?: string) {
  if (!value) return 'Distance';
  return METER_INFO[value] ?? humanWords(value);
}

/** Booking styles used by asset classes. */
export function bookingTemplateLabel(value?: string) {
  const map: Record<string, string> = {
    hourly: 'By the hour',
    daily: 'By the day',
    weekly: 'By the week',
    monthly: 'By the month',
    contract: 'Long-term contract',
    trip: 'Per trip',
  };
  if (!value) return 'By the day';
  return map[String(value).toLowerCase()] ?? humanWords(value);
}

/** Charge units used by rate cards. */
export function rateUnitLabel(value?: string) {
  const map: Record<string, string> = {
    km: 'per kilometre',
    hour: 'per hour',
    hours: 'per hour',
    day: 'per day',
    week: 'per week',
    month: 'per month',
    trip: 'per trip',
    fixed: 'fixed price',
  };
  if (!value) return 'per day';
  return map[String(value).toLowerCase()] ?? humanWords(value);
}

/** Turn any code such as "in_progress" into "In progress". */
export function humanWords(value?: string) {
  if (!value) return '—';
  const words = String(value).replace(/[._-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Amount with Indian grouping and a rupee sign. */
export function money(value?: number | string | null) {
  return `₹${Number(value ?? 0).toLocaleString('en-IN')}`;
}
