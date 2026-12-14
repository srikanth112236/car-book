/**
 * Minimal i18n scaffold (S14).
 *
 * The product ships en-IN today. Catalogs are keyed by locale; unknown keys
 * fall back to en-IN and then to the key itself so a missing translation can
 * never blank the UI. Components can adopt `useI18n()` incrementally.
 */
export type MessageKey = string;

type Catalog = Record<string, string>;

export const catalogs: Record<string, Catalog> = {
  'en-IN': {
    'common.loading': 'Loading…',
    'common.retry': 'Retry',
    'common.save': 'Save',
    'common.cancel': 'Cancel',
    'nav.dashboard': 'Dashboard',
    'nav.bookings': 'Bookings',
    'nav.fleet': 'Fleet',
    'nav.reports': 'Reports',
    'money.perMonth': 'per month',
  },
  'en-US': {
    'common.loading': 'Loading…',
    'common.retry': 'Retry',
    'common.save': 'Save',
    'common.cancel': 'Cancel',
    'nav.dashboard': 'Dashboard',
    'nav.bookings': 'Bookings',
    'nav.fleet': 'Fleet',
    'nav.reports': 'Reports',
    'money.perMonth': 'per month',
  },
  'en-GB': {
    'common.loading': 'Loading…',
    'common.retry': 'Retry',
    'common.save': 'Save',
    'common.cancel': 'Cancel',
    'nav.dashboard': 'Dashboard',
    'nav.bookings': 'Bookings',
    'nav.fleet': 'Fleet',
    'nav.reports': 'Reports',
    'money.perMonth': 'per month',
  },
  'hi-IN': {
    'common.loading': 'लोड हो रहा है…',
    'common.retry': 'फिर कोशिश करें',
    'common.save': 'सहेजें',
    'common.cancel': 'रद्द करें',
    'nav.dashboard': 'डैशबोर्ड',
    'nav.bookings': 'बुकिंग',
    'nav.fleet': 'फ्लीट',
    'nav.reports': 'रिपोर्ट',
    'money.perMonth': 'प्रति माह',
  },
};

export function translate(
  key: MessageKey,
  locale: string,
  vars?: Record<string, string | number>,
): string {
  const value = catalogs[locale]?.[key] ?? catalogs['en-IN']?.[key] ?? key;
  if (!vars) return value;
  return value.replace(/\{\{(\w+)\}\}/g, (_, name) =>
    vars[name] === undefined ? `{{${name}}}` : String(vars[name]),
  );
}

export function supportedLocale(locale?: string): string {
  return locale && catalogs[locale] ? locale : 'en-IN';
}
