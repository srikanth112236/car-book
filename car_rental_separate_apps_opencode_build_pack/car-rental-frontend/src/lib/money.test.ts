import { describe, expect, it, afterEach } from 'vitest';
import {
  convertCurrencyText,
  convertDisplayAmount,
  formatDateInZone,
  formatMoney,
  formatMoneyIn,
  getMoneyLocale,
  money,
  setMoneyDisplay,
  setMoneyLocale,
} from './money';

describe('money formatting', () => {
  afterEach(() => {
    setMoneyLocale('en-IN', 'INR');
    setMoneyDisplay({ displayCurrency: 'INR', rate: 1, rateSource: 'identity' });
  });

  it('defaults to INR and en-IN without trailing decimals on whole amounts', () => {
    expect(formatMoney(1234)).toContain('1,234');
    expect(formatMoney(1234)).toContain('₹');
    expect(formatMoney(1234)).not.toContain('.00');
  });

  it('honours the active tenant currency and locale', () => {
    setMoneyLocale('en-US', 'USD');
    expect(getMoneyLocale()).toMatchObject({
      locale: 'en-US',
      currency: 'USD',
      settlementCurrency: 'USD',
      displayCurrency: 'USD',
      indicative: false,
    });
    expect(formatMoney(1234)).toBe('$1,234');
    expect(money(99.5)).toBe('$99.5');
  });

  it('applies a display-only FX rate without changing the settlement currency', () => {
    setMoneyLocale('en-IN', 'INR');
    setMoneyDisplay({
      displayCurrency: 'USD',
      rate: 0.012,
      rateAsOf: '2026-12-15T00:00:00.000Z',
      rateSource: 'manual',
      indicative: true,
    });
    expect(getMoneyLocale()).toMatchObject({
      settlementCurrency: 'INR',
      displayCurrency: 'USD',
      rate: 0.012,
      indicative: true,
    });
    expect(formatMoney(1000)).toBe('$12');
    expect(convertDisplayAmount(1000, 0.012)).toBe(12);
    expect(formatMoneyIn(1000, 'USD')).toBe('$1,000');
    expect(convertCurrencyText('Paid ₹1,800 + ₹200', { locale: 'en-IN' })).toContain('$21.6');
    expect(convertCurrencyText('₹3.44L MRR', { locale: 'en-IN' })).toBe('₹3.44L MRR');
    expect(convertCurrencyText('Amount (₹)', { locale: 'en-IN' })).toBe('Amount (₹)');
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
