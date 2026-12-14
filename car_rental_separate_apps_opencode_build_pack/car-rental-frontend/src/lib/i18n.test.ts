import { describe, expect, it } from 'vitest';
import { catalogs, supportedLocale, translate } from './i18n';

describe('i18n scaffold', () => {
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

  it('normalises unsupported locales', () => {
    expect(supportedLocale('hi-IN')).toBe('hi-IN');
    expect(supportedLocale('de-DE')).toBe('en-IN');
    expect(supportedLocale(undefined)).toBe('en-IN');
  });
});
