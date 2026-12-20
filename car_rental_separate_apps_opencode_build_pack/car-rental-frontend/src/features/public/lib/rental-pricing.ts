import { mkMoney } from '@/lib/marketplace-money';
import type { MarketplaceRatePlan } from '../types/marketplace';

/**
 * Frontend mirror of the backend rental pricing rules (Phase 2). Used to show
 * every rate a listing offers and highlight the cheapest daily-equivalent one
 * on cards, detail pages and filters.
 */
export type RentalRateMode = 'hourly' | 'daily' | 'weekly' | 'monthly' | 'trip';

export interface RateOption {
  mode: RentalRateMode;
  /** e.g. "₹14,000/week" */
  label: string;
  amount: number;
  /** Normalised daily-equivalent value used to pick the cheapest option. */
  perDay: number;
  cheapest: boolean;
}

export const RENTAL_WEEK_DAYS = 7;
export const RENTAL_MONTH_DAYS = 30;

export const RENTAL_DURATION_LABELS: Record<string, string> = {
  hourly: 'Hourly',
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
};

const inr = (n: number) => mkMoney(n);

function positive(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** All positive rates for a listing, ordered hourly → daily → weekly → monthly → trip. */
export function rateOptions(ratePlan?: MarketplaceRatePlan | null): RateOption[] {
  const rp = ratePlan ?? {};
  const raw: Array<{ mode: RentalRateMode; amount: number; perDay: number; suffix: string }> = [];
  const hourly = positive(rp.hourlyRate);
  const daily = positive(rp.dailyRate);
  const weekly = positive(rp.weeklyRate);
  const monthly = positive(rp.monthlyRate);
  const trip = positive(rp.tripRate);
  if (hourly) raw.push({ mode: 'hourly', amount: hourly, perDay: hourly * 24, suffix: 'hour' });
  if (daily) raw.push({ mode: 'daily', amount: daily, perDay: daily, suffix: 'day' });
  if (weekly) raw.push({ mode: 'weekly', amount: weekly, perDay: weekly / RENTAL_WEEK_DAYS, suffix: 'week' });
  if (monthly) raw.push({ mode: 'monthly', amount: monthly, perDay: monthly / RENTAL_MONTH_DAYS, suffix: 'month' });
  if (trip) raw.push({ mode: 'trip', amount: trip, perDay: trip, suffix: 'trip' });

  const timeBased = raw.filter((r) => r.mode !== 'trip');
  const pool = timeBased.length > 0 ? timeBased : raw;
  const minPerDay = pool.length > 0 ? Math.min(...pool.map((r) => r.perDay)) : Infinity;

  return raw.map((r) => ({
    mode: r.mode,
    label: r.mode === 'trip' ? `${inr(r.amount)}/trip` : `${inr(r.amount)}/${r.suffix}`,
    amount: r.amount,
    perDay: r.perDay,
    // Highlight the cheapest time-based option; a trip-only listing highlights trip.
    cheapest: pool.length > 0 && r.mode !== 'trip' && Math.abs(r.perDay - minPerDay) < 0.005,
  }));
}

/** Cheapest daily-equivalent price (mirrors the backend helper). */
export function effectiveDailyPrice(ratePlan?: MarketplaceRatePlan | null): number | undefined {
  const rp = ratePlan ?? {};
  const candidates = [
    positive(rp.dailyRate),
    positive(rp.weeklyRate) / RENTAL_WEEK_DAYS,
    positive(rp.monthlyRate) / RENTAL_MONTH_DAYS,
    positive(rp.hourlyRate) * 24,
  ].filter((n) => n > 0);
  if (candidates.length > 0) return Math.round(Math.min(...candidates) * 100) / 100;
  const trip = positive(rp.tripRate);
  return trip > 0 ? trip : undefined;
}

/** Modes offered by a listing (used for duration compatibility checks). */
export function rentalModes(ratePlan?: MarketplaceRatePlan | null): string[] {
  const rp = ratePlan ?? {};
  const out: string[] = [];
  if (positive(rp.hourlyRate)) out.push('hourly');
  if (positive(rp.dailyRate)) out.push('daily');
  if (positive(rp.weeklyRate)) out.push('weekly');
  if (positive(rp.monthlyRate)) out.push('monthly');
  return out;
}
