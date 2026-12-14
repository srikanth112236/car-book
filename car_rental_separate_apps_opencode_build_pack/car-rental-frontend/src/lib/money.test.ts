import { describe, expect, it, afterEach } from 'vitest';
import { formatDateInZone, formatMoney, getMoneyLocale, money, setMoneyLocale } from './money';

describe('money formatting', () => {
  afterEach(() => setMoneyLocale('en-IN', 'INR'));

  it('defaults to INR and en-IN without trailing decimals on whole amounts', () => {
    expect(formatMoney(1234)).toContain('1,234');
    expect(formatMoney(1234)).toContain('₹');
    expect(formatMoney(1234)).not.toContain('.00');
  });

  it('honours the active tenant currency and locale', () => {
    setMoneyLocale('en-US', 'USD');
    expect(getMoneyLocale()).toEqual({ locale: 'en-US', currency: 'USD' });
    expect(formatMoney(1234)).toBe('$1,234');
    expect(money(99.5)).toBe('$99.5');
  });

  it('supports an explicit override and falls back safely', () => {
    expect(formatMoney(10, { currency: 'EUR', locale: 'en-GB' })).toContain('€');
    expect(formatMoney(undefined)).toContain('0');
    expect(formatMoney('not-a-number')).toContain('0');
  });

  it('formats dates in the configured timezone across DST', () => {
    expect(formatDateInZone('2026-01-15T12:00:00Z', 'America/New_York', 'en-US')).toContain('7:00');
    expect(formatDateInZone('2026-07-15T12:00:00Z', 'America/New_York', 'en-US')).toContain('8:00');
    expect(formatDateInZone('2026-07-15T12:00:00Z', 'Asia/Kolkata', 'en-IN')).toMatch(/5:30/);
    expect(formatDateInZone(undefined, 'UTC')).toBe('');
    expect(formatDateInZone('bad-date', 'UTC')).toBe('');
  });
});
