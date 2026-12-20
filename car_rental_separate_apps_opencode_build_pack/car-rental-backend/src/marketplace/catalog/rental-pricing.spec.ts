import {
  RENTAL_MONTH_DAYS,
  RENTAL_WEEK_DAYS,
  computeRentalPricing,
  effectiveDailyRate,
  matchesDurationFilter,
  rentalModesFor,
} from './rental-pricing';

describe('rental pricing engine (Phase 2)', () => {
  it('bills 8 days as 1 week + 1 day when weekly is cheaper than 7 days', () => {
    const result = computeRentalPricing({
      ratePlan: { hourlyRate: 350, dailyRate: 2500, weeklyRate: 14000 },
      hours: 8 * 24,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.days).toBe(8);
    expect(result.rentalBase).toBe(16500);
    expect(result.breakdown).toEqual([
      expect.objectContaining({ mode: 'week', quantity: 1, unitAmount: 14000, amount: 14000 }),
      expect.objectContaining({ mode: 'day', quantity: 1, unitAmount: 2500, amount: 2500 }),
    ]);
    expect(result.rentalBase).toBeLessThan(8 * 2500);
  });

  it('bills 40 days as 1 month + 1 week + 3 days (30 + 7 + 3) and 39 days as month + week + 2 days', () => {
    const ratePlan = { dailyRate: 2500, weeklyRate: 14000, monthlyRate: 45000 };
    const forty = computeRentalPricing({ ratePlan, hours: 40 * 24 });
    expect(forty.ok).toBe(true);
    if (!forty.ok) return;
    expect(forty.breakdown.map((b) => [b.mode, b.quantity])).toEqual([
      ['month', 1],
      ['week', 1],
      ['day', 3],
    ]);
    expect(forty.rentalBase).toBe(45000 + 14000 + 3 * 2500);
    expect(RENTAL_MONTH_DAYS + RENTAL_WEEK_DAYS + 3).toBe(40);

    const thirtyNine = computeRentalPricing({ ratePlan, hours: 39 * 24 });
    expect(thirtyNine.ok).toBe(true);
    if (!thirtyNine.ok) return;
    expect(thirtyNine.breakdown.map((b) => [b.mode, b.quantity])).toEqual([
      ['month', 1],
      ['week', 1],
      ['day', 2],
    ]);
    expect(thirtyNine.rentalBase).toBe(45000 + 14000 + 2 * 2500);
  });

  it('prefers a single month over 30 daily charges when monthly is cheaper', () => {
    const result = computeRentalPricing({
      ratePlan: { dailyRate: 2500, weeklyRate: 14000, monthlyRate: 45000 },
      hours: 30 * 24,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.breakdown).toEqual([
      expect.objectContaining({ mode: 'month', quantity: 1, unitAmount: 45000, amount: 45000 }),
    ]);
    expect(result.rentalBase).toBe(45000);
  });

  it('bills whole days when weekly is not cheaper than 7 days', () => {
    const result = computeRentalPricing({
      ratePlan: { dailyRate: 3000, weeklyRate: 24000 },
      hours: 2 * 24,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.breakdown).toEqual([
      expect.objectContaining({ mode: 'day', quantity: 2, unitAmount: 3000, amount: 6000, label: 'Rental - ₹3000/day × 2 days' }),
    ]);
    expect(result.rentalBase).toBe(6000);
  });

  it('uses hourly billing only when no daily rate exists (or when hourly is cheaper for short rentals)', () => {
    const hourlyOnly = computeRentalPricing({ ratePlan: { hourlyRate: 300 }, hours: 3 });
    expect(hourlyOnly.ok).toBe(true);
    if (!hourlyOnly.ok) return;
    expect(hourlyOnly.breakdown).toEqual([
      expect.objectContaining({ mode: 'hour', quantity: 3, unitAmount: 300, amount: 900, label: 'Rental - ₹300/hour × 3 hours' }),
    ]);
    expect(hourlyOnly.rentalBase).toBe(900);

    // With a daily rate: 4h hourly (1200) beats 1 day (2500); 10h (3000) loses to 1 day.
    const short = computeRentalPricing({ ratePlan: { hourlyRate: 300, dailyRate: 2500 }, hours: 4 });
    expect(short.ok && short.breakdown[0].mode).toBe('hour');
    expect(short.ok && short.rentalBase).toBe(1200);
    const long = computeRentalPricing({ ratePlan: { hourlyRate: 300, dailyRate: 2500 }, hours: 10 });
    expect(long.ok && long.breakdown[0].mode).toBe('day');
    expect(long.ok && long.rentalBase).toBe(2500);
  });

  it('rounds up to a larger bucket for listings that only have weekly/monthly rates', () => {
    const weeklyOnly = computeRentalPricing({ ratePlan: { weeklyRate: 14000 }, hours: 8 * 24 });
    expect(weeklyOnly.ok).toBe(true);
    if (!weeklyOnly.ok) return;
    expect(weeklyOnly.breakdown).toEqual([
      expect.objectContaining({ mode: 'week', quantity: 2, unitAmount: 14000, amount: 28000 }),
    ]);

    const monthlyOnly = computeRentalPricing({ ratePlan: { monthlyRate: 45000 }, hours: 10 * 24 });
    expect(monthlyOnly.ok).toBe(true);
    if (!monthlyOnly.ok) return;
    expect(monthlyOnly.breakdown).toEqual([
      expect.objectContaining({ mode: 'month', quantity: 1, unitAmount: 45000, amount: 45000 }),
    ]);
  });

  it('falls back to a flat per-trip rate only when no time-based rate exists', () => {
    const tripOnly = computeRentalPricing({ ratePlan: { tripRate: 5000 }, hours: 2 * 24 });
    expect(tripOnly.ok).toBe(true);
    if (!tripOnly.ok) return;
    expect(tripOnly.breakdown).toEqual([
      expect.objectContaining({ mode: 'trip', quantity: 1, unitAmount: 5000, amount: 5000, label: 'Rental - per trip' }),
    ]);
    const withDaily = computeRentalPricing({ ratePlan: { dailyRate: 3000, tripRate: 2000 }, hours: 2 * 24 });
    expect(withDaily.ok && withDaily.breakdown[0].mode).toBe('day');
    expect(withDaily.ok && withDaily.rentalBase).toBe(6000);
  });

  it('enforces min/max duration with clear messages', () => {
    const belowMin = computeRentalPricing({ ratePlan: { dailyRate: 2500 }, minDuration: 3, hours: 2 * 24 });
    expect(belowMin).toEqual({ ok: false, error: 'Minimum rental duration is 3 days' });

    const atMin = computeRentalPricing({ ratePlan: { dailyRate: 2500 }, minDuration: 3, hours: 3 * 24 });
    expect(atMin.ok).toBe(true);

    const aboveMax = computeRentalPricing({ ratePlan: { dailyRate: 2500 }, maxDuration: 10, hours: 11 * 24 });
    expect(aboveMax).toEqual({ ok: false, error: 'Maximum rental duration is 10 days' });

    const atMax = computeRentalPricing({ ratePlan: { dailyRate: 2500 }, maxDuration: 10, hours: 10 * 24 });
    expect(atMax.ok).toBe(true);

    // Hourly minimum: below the hourly minimum rejects when no daily fallback exists.
    const shortHourly = computeRentalPricing({ ratePlan: { hourlyRate: 400 }, minHours: 4, hours: 2 });
    expect(shortHourly).toEqual({ ok: false, error: 'Minimum hourly booking is 4 hours' });
    const okHourly = computeRentalPricing({ ratePlan: { hourlyRate: 400 }, minHours: 4, hours: 4.5 });
    expect(okHourly.ok).toBe(true);
    if (okHourly.ok) {
      expect(okHourly.breakdown[0]).toEqual(expect.objectContaining({ mode: 'hour', quantity: 5, amount: 2000 }));
    }

    // A daily rate can rescue an hourly request that is below minHours.
    const fallbackDaily = computeRentalPricing({ ratePlan: { hourlyRate: 400, dailyRate: 2500 }, minHours: 4, hours: 2 });
    expect(fallbackDaily.ok && fallbackDaily.breakdown[0].mode).toBe('day');
    expect(fallbackDaily.ok && fallbackDaily.rentalBase).toBe(2500);
  });

  it('rejects listings without any rate or invalid windows', () => {
    expect(computeRentalPricing({ ratePlan: {}, hours: 24 })).toEqual({
      ok: false,
      error: 'This listing has no rate configured',
    });
    expect(computeRentalPricing({ ratePlan: { dailyRate: 1000 }, hours: 0 })).toEqual({
      ok: false,
      error: 'from/to must be a valid range',
    });
  });

  it('computes the effective daily price from the cheapest available rate', () => {
    expect(effectiveDailyRate({ dailyRate: 2500, weeklyRate: 14000, monthlyRate: 45000 })).toBe(1500);
    expect(effectiveDailyRate({ dailyRate: 2500, weeklyRate: 14000 })).toBe(2000);
    expect(effectiveDailyRate({ dailyRate: 2500 })).toBe(2500);
    expect(effectiveDailyRate({ hourlyRate: 350 })).toBe(8400);
    expect(effectiveDailyRate({ hourlyRate: 350, dailyRate: 2500 })).toBe(2500);
    expect(effectiveDailyRate({ tripRate: 5000 })).toBe(5000);
    expect(effectiveDailyRate({})).toBeUndefined();
    expect(effectiveDailyRate(null)).toBeUndefined();
  });

  it('reports rental modes and matches the duration filter', () => {
    const ratePlan = { hourlyRate: 350, dailyRate: 2500, weeklyRate: 14000 };
    expect(rentalModesFor(ratePlan)).toEqual(['hourly', 'daily', 'weekly']);
    expect(rentalModesFor({ dailyRate: 2500 })).toEqual(['daily']);
    expect(rentalModesFor({})).toEqual([]);
    expect(matchesDurationFilter(ratePlan, 'hourly')).toBe(true);
    expect(matchesDurationFilter(ratePlan, 'weekly')).toBe(true);
    expect(matchesDurationFilter(ratePlan, 'monthly')).toBe(false);
    expect(matchesDurationFilter(ratePlan, 'daily')).toBe(true);
    // Unknown/empty duration behaves as "any".
    expect(matchesDurationFilter(ratePlan, '')).toBe(true);
    expect(matchesDurationFilter(ratePlan, 'any')).toBe(true);
  });
});
