/** Timezone helpers: store UTC in DB, convert for display per company timezone. */

const CITY_TIMEZONE_MAP: Record<string, string> = {
  hyderabad: 'Asia/Kolkata',
  mumbai: 'Asia/Kolkata',
  delhi: 'Asia/Kolkata',
  bengaluru: 'Asia/Kolkata',
  bangalore: 'Asia/Kolkata',
  chennai: 'Asia/Kolkata',
  kolkata: 'Asia/Kolkata',
  pune: 'Asia/Kolkata',
  ahmedabad: 'Asia/Kolkata',
  jaipur: 'Asia/Kolkata',
  default: 'Asia/Kolkata',
};

export function timezoneForCity(city?: string): string {
  if (!city) return CITY_TIMEZONE_MAP.default;
  return CITY_TIMEZONE_MAP[city.trim().toLowerCase()] ?? 'Asia/Kolkata';
}

export function utcNow(): Date {
  return new Date();
}

/** Convert a stored UTC date to display string in company timezone. */
export function toCompanyTimezone(date: Date | string | undefined, timezone = 'Asia/Kolkata'): string {
  if (!date) return '';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: timezone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(date));
  } catch {
    return new Date(date).toISOString();
  }
}

/** Ensure a date is stored as UTC (Date objects are UTC by nature in Mongo). */
export function asUtc(date: Date | string | undefined): Date | undefined {
  if (!date) return undefined;
  return new Date(date);
}
