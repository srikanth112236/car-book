/**
 * Marketplace rental pricing engine (Phase 2).
 *
 * Chooses the cheapest valid combination of monthly / weekly / daily / hourly
 * buckets for a rental window instead of always billing whole days. Examples:
 *   8 days  (daily 2500, weekly 14000)                  -> 1 week + 1 day
 *   30 days (daily 2500, weekly 14000, monthly 45000)   -> 1 month
 *   3 hours (hourly 300, no daily)                      -> 3 hours
 *
 * Also computes the effective daily price used by listing cards, the price
 * filter/sort and facets, and reports which rate modes a listing offers.
 */
export type RentalRateMode = 'month' | 'week' | 'day' | 'hour' | 'trip';
export type RentalDurationFilter = 'hourly' | 'daily' | 'weekly' | 'monthly';

export const RENTAL_WEEK_DAYS = 7;
export const RENTAL_MONTH_DAYS = 30;
export const RENTAL_DURATION_FILTERS: RentalDurationFilter[] = ['hourly', 'daily', 'weekly', 'monthly'];

export interface RentalRateBreakdownItem {
  mode: RentalRateMode;
  quantity: number;
  unitAmount: number;
  amount: number;
  label: string;
}

export interface RentalPricingInput {
  ratePlan?: Record<string, any> | null;
  minDuration?: number | null;
  maxDuration?: number | null;
  minHours?: number | null;
  /** Rental length in hours (must be > 0). */
  hours: number;
}

export type RentalPricingResult =
  | {
      ok: true;
      days: number;
      hours: number;
      breakdown: RentalRateBreakdownItem[];
      rentalBase: number;
    }
  | { ok: false; error: string };

const MODE_WORD: Record<RentalRateMode, [string, string]> = {
  month: ['month', 'months'],
  week: ['week', 'weeks'],
  day: ['day', 'days'],
  hour: ['hour', 'hours'],
  trip: ['trip', 'trips'],
};

const BREAKDOWN_ORDER: RentalRateMode[] = ['month', 'week', 'day', 'hour', 'trip'];

function positive(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function breakdownItem(mode: RentalRateMode, quantity: number, unitAmount: number): RentalRateBreakdownItem {
  const [single, plural] = MODE_WORD[mode];
  const amount = round2(quantity * unitAmount);
  const label =
    mode === 'trip'
      ? 'Rental - per trip'
      : `Rental - ₹${unitAmount}/${single} × ${quantity} ${quantity === 1 ? single : plural}`;
  return { mode, quantity, unitAmount, amount, label };
}

interface BucketCandidate {
  cost: number;
  counts: Partial<Record<RentalRateMode, number>>;
  items: number;
  order: number;
}

function calendarCandidates(days: number, daily: number, weekly: number, monthly: number): BucketCandidate[] {
  const buckets: Array<{ mode: RentalRateMode; size: number; rate: number }> = [];
  if (monthly > 0) buckets.push({ mode: 'month', size: RENTAL_MONTH_DAYS, rate: monthly });
  if (weekly > 0) buckets.push({ mode: 'week', size: RENTAL_WEEK_DAYS, rate: weekly });
  if (daily > 0) buckets.push({ mode: 'day', size: 1, rate: daily });
  if (buckets.length === 0) return [];

  // Exact cheapest combination via DP over whole days (max window is 90 days).
  const dp: Array<BucketCandidate | null> = Array.from({ length: days + 1 }, () => null);
  dp[0] = { cost: 0, counts: {}, items: 0, order: 0 };
  for (let d = 1; d <= days; d += 1) {
    let best: BucketCandidate | null = null;
    for (const bucket of buckets) {
      if (d < bucket.size) continue;
      const prev = dp[d - bucket.size];
      if (!prev) continue;
      const cost = round2(prev.cost + bucket.rate);
      const items = prev.items + 1;
      if (!best || cost < best.cost - 1e-9 || (Math.abs(cost - best.cost) < 1e-9 && items < best.items)) {
        best = {
          cost,
          counts: { ...prev.counts, [bucket.mode]: (prev.counts[bucket.mode] ?? 0) + 1 },
          items,
          order: 0,
        };
      }
    }
    dp[d] = best;
  }

  const candidates: BucketCandidate[] = [];
  if (dp[days]) candidates.push(dp[days]);

  // Overage candidates: round up to a single larger bucket (e.g. a weekly-only
  // listing covering an 8-day rental bills 2 weeks; a monthly-only 10-day
  // rental bills 1 month). They only win when they are cheaper than DP/exact.
  if (weekly > 0) {
    const q = Math.ceil(days / RENTAL_WEEK_DAYS);
    candidates.push({ cost: round2(q * weekly), counts: { week: q }, items: q, order: 0 });
  }
  if (monthly > 0) {
    const q = Math.ceil(days / RENTAL_MONTH_DAYS);
    candidates.push({ cost: round2(q * monthly), counts: { month: q }, items: q, order: 0 });
  }
  return candidates;
}

function breakdownFromCounts(counts: Partial<Record<RentalRateMode, number>>, rates: Partial<Record<RentalRateMode, number>>) {
  const items: RentalRateBreakdownItem[] = [];
  for (const mode of BREAKDOWN_ORDER) {
    const qty = counts[mode];
    const rate = rates[mode];
    if (qty && rate) items.push(breakdownItem(mode, qty, rate));
  }
  return items;
}

/** Cheapest valid pricing for a rental window, or a clear validation error. */
export function computeRentalPricing(input: RentalPricingInput): RentalPricingResult {
  const hours = Number(input.hours);
  if (!Number.isFinite(hours) || hours <= 0) {
    return { ok: false, error: 'from/to must be a valid range' };
  }
  const days = Math.max(1, Math.ceil(hours / 24));
  const rp = input.ratePlan ?? {};
  const hourly = positive(rp.hourlyRate);
  const daily = positive(rp.dailyRate);
  const weekly = positive(rp.weeklyRate);
  const monthly = positive(rp.monthlyRate);
  const trip = positive(rp.tripRate);
  if (!hourly && !daily && !weekly && !monthly && !trip) {
    return { ok: false, error: 'This listing has no rate configured' };
  }

  const minDays = Math.max(1, Math.floor(Number(input.minDuration) || 1));
  const maxDays = positive(input.maxDuration) ? Math.floor(Number(input.maxDuration)) : 0;
  const minHoursBilled = Math.max(1, Math.floor(Number(input.minHours) || 1));
  const subDay = hours < 24;

  if (maxDays > 0 && days > maxDays) {
    return { ok: false, error: `Maximum rental duration is ${maxDays} day${maxDays === 1 ? '' : 's'}` };
  }

  // Hourly bookings under a day follow the hourly minimum (minHours). A sub-day
  // request that is below minHours can still be satisfied by a daily/weekly
  // bucket when the listing's minimum stay allows it; otherwise it is rejected
  // with the hourly minimum message below when no candidate is valid.
  const hourlyUsable = hourly > 0 && hours >= minHoursBilled;
  if (subDay) {
    if (!hourlyUsable && days < minDays) {
      return { ok: false, error: `Minimum rental duration is ${minDays} day${minDays === 1 ? '' : 's'}` };
    }
  } else if (days < minDays) {
    return { ok: false, error: `Minimum rental duration is ${minDays} day${minDays === 1 ? '' : 's'}` };
  }

  const rates: Partial<Record<RentalRateMode, number>> = {
    ...(monthly ? { month: monthly } : {}),
    ...(weekly ? { week: weekly } : {}),
    ...(daily ? { day: daily } : {}),
    ...(hourly ? { hour: hourly } : {}),
    ...(trip ? { trip } : {}),
  };

  const timeCandidates: Array<{ cost: number; items: RentalRateBreakdownItem[]; order: number }> = [];

  // Calendar buckets: honest days for multi-day windows; one-day minimum for
  // sub-day windows when no hourly rate is configured/usable.
  const calendarPool = calendarCandidates(days, daily, weekly, monthly);
  for (const candidate of calendarPool) {
    timeCandidates.push({
      cost: candidate.cost,
      items: breakdownFromCounts(candidate.counts, rates),
      order: 0,
    });
  }

  // All-hourly candidate is valid for any window; for sub-day rentals it is
  // usually cheapest, for multi-day rentals it only wins if genuinely cheaper.
  if (hourly > 0 && !(subDay && hours < minHoursBilled)) {
    const billedHours = Math.max(Math.ceil(hours), subDay ? minHoursBilled : 1);
    timeCandidates.push({
      cost: round2(billedHours * hourly),
      items: [breakdownItem('hour', billedHours, hourly)],
      order: 1,
    });
  }

  if (timeCandidates.length === 0) {
    // Only a flat per-trip rate exists and no time-based bucket applies.
    if (trip > 0) {
      const items = [breakdownItem('trip', 1, trip)];
      return { ok: true, days, hours, breakdown: items, rentalBase: items[0].amount };
    }
    if (subDay && hourly > 0 && hours < minHoursBilled) {
      return {
        ok: false,
        error: `Minimum hourly booking is ${minHoursBilled} hour${minHoursBilled === 1 ? '' : 's'}`,
      };
    }
    return { ok: false, error: 'This listing has no rate for that rental length' };
  }

  timeCandidates.sort((a, b) => a.cost - b.cost || a.items.length - b.items.length || a.order - b.order);
  const best = timeCandidates[0];
  return { ok: true, days, hours, breakdown: best.items, rentalBase: round2(best.cost) };
}

/**
 * Cheapest daily-equivalent price: the lowest of daily rate, weekly/7,
 * monthly/30 and hourly×24 (falls back to the flat trip rate). Used for the
 * marketplace price filter, sort and facets so weekly/monthly deals surface.
 */
export function effectiveDailyRate(ratePlan?: Record<string, any> | null): number | undefined {
  const rp = ratePlan ?? {};
  const daily = positive(rp.dailyRate);
  const weekly = positive(rp.weeklyRate);
  const monthly = positive(rp.monthlyRate);
  const hourly = positive(rp.hourlyRate);
  const trip = positive(rp.tripRate);
  const candidates = [
    daily,
    weekly ? weekly / RENTAL_WEEK_DAYS : 0,
    monthly ? monthly / RENTAL_MONTH_DAYS : 0,
    hourly ? hourly * 24 : 0,
  ].filter((n) => n > 0);
  if (candidates.length > 0) return round2(Math.min(...candidates));
  return trip > 0 ? round2(trip) : undefined;
}

/** Rate modes offered by a listing, in display order. */
export function rentalModesFor(ratePlan?: Record<string, any> | null): RentalDurationFilter[] {
  const rp = ratePlan ?? {};
  const modes: RentalDurationFilter[] = [];
  if (positive(rp.hourlyRate)) modes.push('hourly');
  if (positive(rp.dailyRate)) modes.push('daily');
  if (positive(rp.weeklyRate)) modes.push('weekly');
  if (positive(rp.monthlyRate)) modes.push('monthly');
  return modes;
}

/** True when the listing has a positive rate for the requested duration mode. */
export function matchesDurationFilter(ratePlan: Record<string, any> | null | undefined, duration: string): boolean {
  const key: Record<string, string> = {
    hourly: 'hourlyRate',
    daily: 'dailyRate',
    weekly: 'weeklyRate',
    monthly: 'monthlyRate',
  };
  const field = key[String(duration || '').toLowerCase()];
  if (!field) return true;
  return positive(ratePlan?.[field]) > 0;
}
