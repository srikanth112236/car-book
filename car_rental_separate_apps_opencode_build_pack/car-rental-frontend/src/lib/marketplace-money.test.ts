import { afterEach, describe, expect, it } from 'vitest';
import { mkDateTime, mkMoney, mkMoneyPlain, marketplaceFxConfig } from './marketplace-money';
import { setMoneyDisplay, setMoneyLocale, setMoneyTimezone } from './money';

describe('marketplace money helpers', () => {
  afterEach(() => {
    setMoneyLocale('en-IN', 'INR');
    setMoneyTimezone('Asia/Kolkata');
    setMoneyDisplay({ displayCurrency: 'INR', rate: 1, rateSource: 'identity' });
  });

  it('keeps compact, no-decimal INR rendering for the default display currency', () => {
    expect(mkMoney(4800)).toBe('₹4,800');
    expect(mkMoneyPlain(4800)).toBe('₹4800');
    expect(marketplaceFxConfig()).toMatchObject({
      indicative: false,
      displayCurrency: 'INR',
      settlementCurrency: 'INR',
      timezone: 'Asia/Kolkata',
    });
  });

  it('converts amounts to the display currency without changing settlement currency', () => {
    setMoneyDisplay({
      displayCurrency: 'USD',
      rate: 0.012,
      rateSource: 'manual',
      indicative: true,
    });
    expect(mkMoney(1000)).toBe('$12');
    expect(mkMoneyPlain(1000)).toBe('$12');
    expect(marketplaceFxConfig()).toMatchObject({
      indicative: true,
      displayCurrency: 'USD',
      settlementCurrency: 'INR',
    });
  });

  it('formats marketplace timestamps in the active tenant timezone and locale', () => {
    setMoneyLocale('en-IN', 'INR');
    setMoneyTimezone('Asia/Kolkata');
    const formatted = mkDateTime('2026-01-15T12:00:00Z', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    expect(formatted).toContain('15 Jan');
    expect(formatted).toMatch(/5:30/);
    expect(mkDateTime(null, undefined, 'Fallback')).toBe('Fallback');
  });
});
