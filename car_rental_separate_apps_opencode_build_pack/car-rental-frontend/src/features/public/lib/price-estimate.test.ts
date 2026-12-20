import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRICE_POLICY,
  DEFAULT_PRICE_UNIT,
  PRICE_UNITS,
  PRICE_UNIT_LABELS,
  PRICE_UNIT_STEPS,
  PRICE_UNIT_SUFFIX,
  formatPriceUnit,
  isPriceUnit,
  parsePriceUnit,
  priceRangeLabel,
  priceUnitLabel,
  priceUnitStep,
  priceUnitSuffix,
} from './price-estimate';

describe('price unit / all-in helpers (Chunk 1.5)', () => {
  it('defines the five display units with plan labels and steps', () => {
    expect(PRICE_UNITS).toEqual(['hour', 'day', 'week', 'month', 'trip']);
    expect(DEFAULT_PRICE_UNIT).toBe('day');
    expect(PRICE_UNIT_SUFFIX).toEqual({ hour: 'hr', day: 'day', week: 'wk', month: 'mo', trip: 'trip' });
    expect(PRICE_UNIT_LABELS).toEqual({ hour: 'Hourly', day: 'Daily', week: 'Weekly', month: 'Monthly', trip: 'Per trip' });
    expect(PRICE_UNIT_STEPS).toEqual({ hour: 10, day: 100, week: 500, month: 1000, trip: 100 });
    expect(DEFAULT_PRICE_POLICY).toEqual({ gstPct: 18, fuelPct: 10, bataPerDay: 500 });
  });

  it('parses valid units and rejects invalid ones', () => {
    for (const unit of PRICE_UNITS) expect(parsePriceUnit(unit)).toBe(unit);
    expect(parsePriceUnit('HOUR')).toBe('hour');
    expect(parsePriceUnit('decade')).toBeUndefined();
    expect(parsePriceUnit(undefined)).toBeUndefined();
    expect(isPriceUnit('day')).toBe(true);
    expect(isPriceUnit('week')).toBe(true);
    expect(isPriceUnit('')).toBe(false);
    expect(isPriceUnit(null)).toBe(false);
  });

  it('formats suffixes, labels and range chips per unit', () => {
    expect(priceUnitSuffix('hour')).toBe('hr');
    expect(priceUnitSuffix('week')).toBe('wk');
    expect(priceUnitSuffix('month')).toBe('mo');
    expect(priceUnitSuffix(undefined)).toBe('day');
    expect(priceUnitSuffix('bogus')).toBe('day');
    expect(priceUnitStep('week')).toBe(500);
    expect(priceUnitLabel('month')).toBe('Monthly');
    expect(formatPriceUnit('hour')).toBe('/hr');
    expect(formatPriceUnit('day')).toBe('/day');
    expect(formatPriceUnit('trip')).toBe('/trip');
    expect(priceRangeLabel(2500, 6500, 'hour', false)).toBe('₹2500–₹6500/hr');
    expect(priceRangeLabel(2500, 6500, 'day', true)).toBe('₹2500–₹6500/day all-in');
    expect(priceRangeLabel(1000, undefined, 'week')).toBe('₹1000–∞/wk');
  });
});
