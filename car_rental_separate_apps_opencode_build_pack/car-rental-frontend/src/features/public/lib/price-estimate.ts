/** Shared frontend price-unit/all-in helpers mirroring the backend estimator (Chunk 1.5). */
export type PriceUnit = 'hour' | 'day' | 'week' | 'month' | 'trip';

export const PRICE_UNITS: readonly PriceUnit[] = ['hour', 'day', 'week', 'month', 'trip'];
export const DEFAULT_PRICE_UNIT: PriceUnit = 'day';

/** Display suffix used in chips/labels: /hr, /day, /wk, /mo, /trip. */
export const PRICE_UNIT_SUFFIX: Record<PriceUnit, string> = {
  hour: 'hr',
  day: 'day',
  week: 'wk',
  month: 'mo',
  trip: 'trip',
};

export const PRICE_UNIT_LABELS: Record<PriceUnit, string> = {
  hour: 'Hourly',
  day: 'Daily',
  week: 'Weekly',
  month: 'Monthly',
  trip: 'Per trip',
};

export const PRICE_UNIT_STEPS: Record<PriceUnit, number> = {
  hour: 10,
  day: 100,
  week: 500,
  month: 1000,
  trip: 100,
};

export interface PriceBasisMeta {
  unit: PriceUnit;
  allIn: boolean;
  step: number;
  currency?: string;
  estimated?: boolean;
  policy?: { gstPct: number; fuelPct: number; bataPerDay: number };
  assumptions?: string[];
}

export const DEFAULT_PRICE_POLICY = { gstPct: 18, fuelPct: 10, bataPerDay: 500 } as const;

export function isPriceUnit(value: unknown): value is PriceUnit {
  return typeof value === 'string' && (PRICE_UNITS as readonly string[]).includes(value);
}

export function parsePriceUnit(raw: unknown): PriceUnit | undefined {
  const value = String(raw ?? '').trim().toLowerCase();
  return isPriceUnit(value) ? value : undefined;
}

export function priceUnitSuffix(unit?: string | null): string {
  return PRICE_UNIT_SUFFIX[parsePriceUnit(unit) ?? DEFAULT_PRICE_UNIT];
}

export function priceUnitStep(unit?: string | null): number {
  return PRICE_UNIT_STEPS[parsePriceUnit(unit) ?? DEFAULT_PRICE_UNIT];
}

export function priceUnitLabel(unit?: string | null): string {
  return PRICE_UNIT_LABELS[parsePriceUnit(unit) ?? DEFAULT_PRICE_UNIT];
}

/** Short suffix for chips ("/hr", "/day", ...). */
export function formatPriceUnit(unit?: string | null): string {
  return `/${priceUnitSuffix(unit)}`;
}

export function priceRangeLabel(min: number | undefined, max: number | undefined, unit?: string | null, allIn?: boolean): string {
  const suffix = formatPriceUnit(unit);
  const range = `₹${min ?? 0}–${max !== undefined ? `₹${max}` : '∞'}${suffix}`;
  return allIn ? `${range} all-in` : range;
}
