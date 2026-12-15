/**
 * UI translation layer.
 *
 * `translate()` backs React key lookups. `translatePhrase()` powers the DOM
 * bridge that translates legacy hard-coded UI strings without rewriting every
 * screen. English is the source/fallback language; Hindi is shipped across
 * public, customer, driver and staff surfaces. Unknown strings stay English.
 */
import { HI_PHRASES, HI_WORDS } from './i18n-phrases';

export type MessageKey = string;
type Catalog = Record<string, string>;

export const SUPPORTED_LOCALES = ['en-IN', 'en-US', 'en-GB', 'hi-IN'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const LOCALE_OPTIONS: Array<{ code: SupportedLocale; label: string; nativeLabel: string }> = [
  { code: 'en-IN', label: 'English (India)', nativeLabel: 'English (India)' },
  { code: 'en-US', label: 'English (US)', nativeLabel: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)', nativeLabel: 'English (UK)' },
  { code: 'hi-IN', label: 'Hindi', nativeLabel: 'हिन्दी' },
];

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
    'fx.indicative': 'Indicative FX',
    'fx.displayOnly': 'Display only',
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
    'fx.indicative': 'Indicative FX',
    'fx.displayOnly': 'Display only',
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
    'fx.indicative': 'Indicative FX',
    'fx.displayOnly': 'Display only',
  },
  'hi-IN': {
    'common.loading': 'लोड हो रहा है…',
    'common.retry': 'पुनः प्रयास करें',
    'common.save': 'सहेजें',
    'common.cancel': 'रद्द करें',
    'nav.dashboard': 'डैशबोर्ड',
    'nav.bookings': 'बुकिंग्स',
    'nav.fleet': 'फ्लीट',
    'nav.reports': 'रिपोर्ट',
    'money.perMonth': 'प्रति माह',
    'fx.indicative': 'सांकेतिक FX',
    'fx.displayOnly': 'केवल प्रदर्शन',
  },
};

const normalize = (value: string) => value.replace(/\s+/g, ' ').trim();
const phraseIndex = new Map<string, string>();
for (const [source, target] of Object.entries(HI_PHRASES)) {
  phraseIndex.set(normalize(source).toLowerCase(), target);
}
const wordIndex = new Map<string, string>();
for (const [source, target] of Object.entries(HI_WORDS)) {
  const key = source.toLowerCase();
  if (!wordIndex.has(key)) wordIndex.set(key, target);
}

const SKIP_WORDS = new Set([
  'wheelhouse',
  'saas',
  'caas',
  'whatsapp',
  'gst',
  'gstin',
  'qr',
  'pdf',
  'csv',
  'api',
  'ai',
  'sms',
  'url',
  'id',
  'inr',
  'usd',
  'eur',
  'gbp',
  'aed',
  'sgd',
  'aud',
  'cad',
  'km',
  'gps',
  'sla',
  'uat',
  'dlt',
  'crm',
  'pwa',
  'fx',
  'otp',
  'kyc',
  'pan',
  'aadhaar',
]);

export function supportedLocale(locale?: string): SupportedLocale {
  return locale && (SUPPORTED_LOCALES as readonly string[]).includes(locale)
    ? (locale as SupportedLocale)
    : 'en-IN';
}

export function translate(
  key: MessageKey,
  locale: string,
  vars?: Record<string, string | number>,
): string {
  const lang = supportedLocale(locale);
  const value = catalogs[lang]?.[key] ?? catalogs['en-IN']?.[key] ?? key;
  if (!vars) return value;
  return value.replace(/\{\{(\w+)\}\}/g, (_, name) =>
    vars[name] === undefined ? `{{${name}}}` : String(vars[name]),
  );
}

function translateWordsSource(source: string): string | null {
  const tokens = source.split(/(\s+|[.,:;!?()[\]{}&/|+\-—–→←·•])/g);
  let words = 0;
  let hits = 0;
  const translated = tokens.map((token) => {
    if (!token || /^\s+$/.test(token) || /^[.,:;!?()[\]{}&/|+\-—–→←·•]+$/.test(token)) {
      return token;
    }
    const match = token.match(/^([A-Za-z][A-Za-z0-9'’]*)(.*)$/);
    if (!match) return token;
    words += 1;
    const raw = match[1];
    const key = raw.toLowerCase();
    if (SKIP_WORDS.has(key) || /^[A-Z]{2,5}$/.test(raw)) return token;
    const target = wordIndex.get(key);
    if (target) {
      hits += 1;
      return `${target}${match[2]}`;
    }
    return token;
  });
  if (words === 0) return null;
  if (words === 1) return hits === 1 ? translated.join('') : null;
  if (hits >= 2 && hits / words >= 0.6) return translated.join('');
  return null;
}

/** Translate one rendered English phrase. Preserves surrounding whitespace. */
export function translatePhrase(text: string, locale: string): string {
  if (!text || supportedLocale(locale) !== 'hi-IN') return text;
  const leading = text.match(/^\s*/)?.[0] ?? '';
  const trailing = text.match(/\s*$/)?.[0] ?? '';
  const core = normalize(text);
  if (!core) return text;
  const direct = phraseIndex.get(core.toLowerCase());
  if (direct) return `${leading}${direct}${trailing}`;

  // Some UI strings are wrapped in arrows or punctuation by icons/separators.
  const wrapped = core.match(/^([←→•·\-–—:;,.!?()[\]{}"']+)?\s*(.+?)\s*([←→•·\-–—:;,.!?()[\]{}"']+)?$/);
  if (wrapped?.[2]) {
    const inner = phraseIndex.get(normalize(wrapped[2]).toLowerCase());
    if (inner) {
      return `${leading}${wrapped[1] || ''}${inner}${wrapped[3] || ''}${trailing}`;
    }
  }

  const words = translateWordsSource(core);
  return words ? `${leading}${words}${trailing}` : text;
}

/** Locale-aware possessive/plural helper for React code that opts into keys. */
export function localizedList(items: string[], locale: string): string {
  if (supportedLocale(locale) === 'hi-IN') return items.join(' · ');
  return items.join(', ');
}
