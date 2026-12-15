import { normalizeDisplayCurrency, fallbackRates } from './fx.constants';
import { buildRateTable, convertWithTable } from './fx.util';

describe('display-only FX utilities', () => {
  const rows = [
    { quoteCurrency: 'USD', ratePerInr: 0.012, effectiveDate: '2026-12-15T00:00:00.000Z', source: 'manual' },
    { quoteCurrency: 'GBP', ratePerInr: 0.009, effectiveDate: '2026-12-15T00:00:00.000Z', source: 'manual' },
  ];

  it('normalises supported currencies and rejects unknown codes', () => {
    expect(normalizeDisplayCurrency('usd')).toBe('USD');
    expect(normalizeDisplayCurrency('inr')).toBe('INR');
    expect(normalizeDisplayCurrency('XYZ')).toBeNull();
    expect(fallbackRates().INR).toBe(1);
    expect(fallbackRates().USD).toBeGreaterThan(0);
  });

  it('builds an indicative base/quote table with fallbacks for unpublished currencies', () => {
    const table = buildRateTable('INR', rows, '2026-12-15T00:00:00.000Z');
    expect(table.base).toBe('INR');
    expect(table.indicative).toBe(true);
    expect(table.rates.INR).toBe(1);
    expect(table.rates.USD).toBeCloseTo(0.012, 8);
    expect(table.rates.GBP).toBeCloseTo(0.009, 8);
    expect(table.rates.EUR).toBeGreaterThan(0);
    expect(table.sources.USD).toBe('manual');
    expect(table.sources.EUR).toBe('fallback');
    expect(table.fallbackCurrencies).toContain('EUR');
    expect(table.disclaimer).toMatch(/settlement currency/i);
  });

  it('converts INR amounts and respects a non-INR base table', () => {
    const inr = buildRateTable('INR', rows);
    const usd = convertWithTable(1000, 'INR', 'USD', inr);
    expect(usd.converted).toBe(12);
    expect(usd.rate).toBeCloseTo(0.012, 8);
    expect(usd.source).toBe('manual');
    expect(usd.indicative).toBe(true);

    const usdTable = buildRateTable('USD', rows);
    const inrFromUsd = convertWithTable(100, 'USD', 'INR', usdTable);
    expect(inrFromUsd.converted).toBeGreaterThan(8000);
    expect(inrFromUsd.converted).toBeLessThan(8500);

    const identity = convertWithTable(50, 'USD', 'USD', usdTable);
    expect(identity.converted).toBe(50);
    expect(identity.source).toBe('identity');
  });

  it('rounds converted display values to two decimals and handles bad amounts', () => {
    const table = buildRateTable('INR', rows);
    const result = convertWithTable(10.005, 'INR', 'USD', table);
    expect(result.converted).toBe(0.12);
    expect(convertWithTable(Number.NaN, 'INR', 'USD', table).converted).toBe(0);
  });
});
