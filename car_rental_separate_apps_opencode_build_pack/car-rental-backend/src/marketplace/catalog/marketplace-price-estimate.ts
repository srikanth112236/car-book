import { BadRequestException } from '@nestjs/common';
import { effectiveDailyRate } from './rental-pricing';

/**
 * Transparent all-in price estimate engine (Chunk 1.5).
 *
 * Listings quote a base rate; customers asked to see an honest estimated
 * "all-in" number (base + estimated fuel + driver bata when with-driver + GST)
 * and to switch the displayed unit (/hr, /day, /wk, /mo, /trip). Every number
 * is itemised and labelled as an estimate with explicit policy assumptions -
 * the signed booking quote remains the final payable amount.
 */
export type MarketplacePriceUnit = 'hour' | 'day' | 'week' | 'month' | 'trip';
export const MARKETPLACE_PRICE_UNITS: readonly MarketplacePriceUnit[] = ['hour', 'day', 'week', 'month', 'trip'];

export interface MarketplacePricePolicy {
  gstPct: number;
  fuelPct: number;
  bataPerDay: number;
}

export const DEFAULT_MARKETPLACE_PRICE_POLICY: MarketplacePricePolicy = {
  gstPct: 18,
  fuelPct: 10,
  bataPerDay: 500,
};

/** Slider/histogram step per display unit. */
export const MARKETPLACE_PRICE_UNIT_STEPS: Record<MarketplacePriceUnit, number> = {
  hour: 10,
  day: 100,
  week: 500,
  month: 1000,
  trip: 100,
};

/** Rental days represented by one unit (hour assumes an 8-hour rental day). */
export const MARKETPLACE_PRICE_UNIT_DAYS: Record<MarketplacePriceUnit, number> = {
  hour: 1 / 8,
  day: 1,
  week: 7,
  month: 30,
  trip: 1,
};

export interface MarketplacePriceOptions {
  unit: MarketplacePriceUnit;
  allIn: boolean;
  policy: MarketplacePricePolicy;
  step: number;
}

export interface MarketplacePriceEstimate {
  unit: MarketplacePriceUnit;
  currency: 'INR';
  /** Base rental for one unit (offered rate, or derived from effective daily rate). */
  baseRate: number;
  baseSource: 'rate' | 'derived';
  withDriver: boolean;
  fuelEstimate: number;
  driverBata: number;
  gstPct: number;
  gstAmount: number;
  /** base + fuel + driver bata (before GST). */
  subtotal: number;
  /** subtotal + GST (all-in estimate for one unit). */
  total: number;
  /** Whether the displayed/applied price is the all-in total. */
  allIn: boolean;
  /** Price used for display/filtering/sorting: baseRate when allIn=false, total otherwise. */
  appliedTotal: number;
  estimated: true;
  assumptions: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const roundUnitStep = (n: number, step: number) => Math.round(n / step) * step;

function positive(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function envNumber(value: string | undefined, fallback: number): number {
  if (value === undefined || String(value).trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function marketplacePricePolicy(env: NodeJS.ProcessEnv = process.env): MarketplacePricePolicy {
  return {
    gstPct: envNumber(env.MARKETPLACE_GST_PCT, DEFAULT_MARKETPLACE_PRICE_POLICY.gstPct),
    fuelPct: envNumber(env.MARKETPLACE_FUEL_ESTIMATE_PCT, DEFAULT_MARKETPLACE_PRICE_POLICY.fuelPct),
    bataPerDay: envNumber(env.MARKETPLACE_DRIVER_BATA_PER_DAY, DEFAULT_MARKETPLACE_PRICE_POLICY.bataPerDay),
  };
}

export function isMarketplacePriceUnit(value: unknown): value is MarketplacePriceUnit {
  return typeof value === 'string' && (MARKETPLACE_PRICE_UNITS as readonly string[]).includes(value);
}

export function parsePriceOptions(query: Record<string, any> = {}, env: NodeJS.ProcessEnv = process.env): MarketplacePriceOptions {
  let unit: MarketplacePriceUnit = 'day';
  if (query.priceUnit !== undefined && query.priceUnit !== null && String(query.priceUnit).trim() !== '') {
    const raw = String(query.priceUnit).trim().toLowerCase();
    if (!isMarketplacePriceUnit(raw)) {
      throw new BadRequestException(`priceUnit must be one of: ${MARKETPLACE_PRICE_UNITS.join(', ')}`);
    }
    unit = raw;
  }
  let allIn = false;
  const rawAllIn = query.allIn;
  if (rawAllIn !== undefined && rawAllIn !== null && String(rawAllIn).trim() !== '') {
    const value = String(rawAllIn).trim().toLowerCase();
    if (['1', 'true', 'yes'].includes(value)) allIn = true;
    else if (['0', 'false', 'no'].includes(value)) allIn = false;
    else throw new BadRequestException('allIn must be true or false');
  }
  return { unit, allIn, policy: marketplacePricePolicy(env), step: MARKETPLACE_PRICE_UNIT_STEPS[unit] };
}

export function priceAssumptions(policy: MarketplacePricePolicy, unit: MarketplacePriceUnit = 'day'): string[] {
  const days = MARKETPLACE_PRICE_UNIT_DAYS[unit];
  const bata = round2(policy.bataPerDay * days);
  return [
    `Estimate only - final payable amount is confirmed by the signed booking quote.`,
    `GST ${policy.gstPct}% applied on base + estimated fuel + driver bata.`,
    `Estimated fuel ${policy.fuelPct}% of base rate.`,
    `Driver bata is added only for with-driver listings (INR ${bata} per ${unit}; hour assumes an 8-hour rental day).`,
  ];
}

/** Resolve the base price for one display unit (offered rate, else derived from effective daily). */
export function resolveUnitBase(
  ratePlan: Record<string, any> | null | undefined,
  effectiveDaily: number | undefined,
  unit: MarketplacePriceUnit,
): { baseRate: number; baseSource: 'rate' | 'derived' } {
  const rp = ratePlan ?? {};
  const offered: Record<MarketplacePriceUnit, number> = {
    hour: positive(rp.hourlyRate),
    day: positive(rp.dailyRate),
    week: positive(rp.weeklyRate),
    month: positive(rp.monthlyRate),
    trip: positive(rp.tripRate),
  };
  if (offered[unit] > 0) return { baseRate: round2(offered[unit]), baseSource: 'rate' };
  const daily = positive(effectiveDaily) || positive(effectiveDailyRate(rp));
  if (!daily) return { baseRate: 0, baseSource: 'derived' };
  const derived: Record<MarketplacePriceUnit, number> = {
    hour: daily / 24,
    day: daily,
    week: daily * 7,
    month: daily * 30,
    trip: daily,
  };
  return { baseRate: round2(derived[unit]), baseSource: 'derived' };
}

export function estimatePrice(
  ratePlan: Record<string, any> | null | undefined,
  effectiveDaily: number | undefined,
  options: MarketplacePriceOptions,
): MarketplacePriceEstimate {
  const { baseRate, baseSource } = resolveUnitBase(ratePlan, effectiveDaily, options.unit);
  const policy = options.policy;
  const withDriver = Boolean(ratePlan?.withDriver);
  const fuelEstimate = round2((baseRate * policy.fuelPct) / 100);
  const driverBata = withDriver ? round2(policy.bataPerDay * MARKETPLACE_PRICE_UNIT_DAYS[options.unit]) : 0;
  const subtotal = round2(baseRate + fuelEstimate + driverBata);
  const gstAmount = round2((subtotal * policy.gstPct) / 100);
  const total = round2(subtotal + gstAmount);
  return {
    unit: options.unit,
    currency: 'INR',
    baseRate,
    baseSource,
    withDriver,
    fuelEstimate,
    driverBata,
    gstPct: policy.gstPct,
    gstAmount,
    subtotal,
    total,
    allIn: options.allIn,
    appliedTotal: options.allIn ? total : baseRate,
    estimated: true,
    assumptions: priceAssumptions(policy, options.unit),
  };
}

/** Align bounds to the unit slider step. */
export function alignedPriceBounds(values: number[], step: number): { min: number; max: number } {
  const usable = values.filter((n) => Number.isFinite(n) && n > 0);
  if (!usable.length) return { min: 0, max: 0 };
  return {
    min: Math.max(0, Math.floor(Math.min(...usable) / step) * step),
    max: Math.max(step, Math.ceil(Math.max(...usable) / step) * step),
  };
}

/** Histogram bands over aligned bounds for a custom price basis. */
export function buildPriceBands(values: number[], bounds: { min: number; max: number }, bands = 6) {
  const usable = values.filter((n) => Number.isFinite(n) && n >= bounds.min && n <= bounds.max);
  if (!usable.length || bounds.max <= bounds.min) return [] as { min: number; max: number; count: number }[];
  const span = Math.max(1, (bounds.max - bounds.min) / bands);
  return Array.from({ length: bands }, (_, i) => {
    const min = Math.floor(bounds.min + i * span);
    const max = Math.ceil(bounds.min + (i + 1) * span);
    const count = usable.filter((v) => v >= min && (i === bands - 1 ? v <= max : v < max)).length;
    return { min, max, count };
  });
}

export function priceBasisMeta(options: MarketplacePriceOptions) {
  return {
    unit: options.unit,
    allIn: options.allIn,
    step: options.step,
    currency: 'INR' as const,
    estimated: true as const,
    policy: options.policy,
    assumptions: priceAssumptions(options.policy, options.unit),
  };
}

export { round2 as roundPrice, roundUnitStep };
