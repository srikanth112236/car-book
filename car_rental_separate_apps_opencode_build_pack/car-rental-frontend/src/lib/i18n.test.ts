import { describe, expect, it } from 'vitest';
import { catalogs, supportedLocale, translate, translatePhrase } from './i18n';

describe('i18n', () => {
  it('translates known keys per locale', () => {
    expect(translate('common.save', 'hi-IN')).toBe('सहेजें');
    expect(translate('nav.bookings', 'en-US')).toBe('Bookings');
  });

  it('falls back to en-IN and then the key', () => {
    expect(translate('nav.fleet', 'fr-FR')).toBe('Fleet');
    expect(translate('missing.key', 'en-IN')).toBe('missing.key');
  });

  it('interpolates variables', () => {
    expect(translate('greeting', 'en-IN', { name: 'Asha' })).toBe('greeting');
    catalogs['en-IN'].greeting = 'Hello {{name}}';
    expect(translate('greeting', 'en-IN', { name: 'Asha' })).toBe('Hello Asha');
    delete catalogs['en-IN'].greeting;
  });

  it('translates exact legacy UI phrases and preserves whitespace', () => {
    expect(translatePhrase('Dashboard', 'hi-IN')).toBe('डैशबोर्ड');
    expect(translatePhrase('  Bookings  ', 'hi-IN')).toBe('  बुकिंग्स  ');
    expect(translatePhrase('Relay Dispatch', 'hi-IN')).toBe('रिले डिस्पैच');
    expect(translatePhrase('Dashboard', 'en-US')).toBe('Dashboard');
  });

  it('uses a conservative word fallback for assembled strings', () => {
    expect(translatePhrase('5 bookings', 'hi-IN')).toContain('बुकिंग्स');
    expect(translatePhrase('Total revenue for month', 'hi-IN')).toContain('कुल');
    expect(translatePhrase('Customer name', 'hi-IN')).toBe('ग्राहक का नाम');
    // Unknown proper nouns are left untouched.
    expect(translatePhrase('WheelHouse Mobility', 'hi-IN')).toBe('WheelHouse Mobility');
  });

  it('normalises unsupported locales', () => {
    expect(supportedLocale('hi-IN')).toBe('hi-IN');
    expect(supportedLocale('de-DE')).toBe('en-IN');
    expect(supportedLocale(undefined)).toBe('en-IN');
  });
});
