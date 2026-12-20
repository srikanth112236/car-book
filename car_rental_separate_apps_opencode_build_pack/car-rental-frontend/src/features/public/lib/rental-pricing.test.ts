import { describe, expect, it } from 'vitest';
import { effectiveDailyPrice, rateOptions, rentalModes } from './rental-pricing';

describe('rental pricing helpers (Phase 2)', () => {
  it('lists every rate and highlights the cheapest daily-equivalent option', () => {
    const options = rateOptions({ hourlyRate: 350, dailyRate: 2500, weeklyRate: 14000, monthlyRate: 45000 });
    expect(options.map((o) => o.label)).toEqual([
      '₹350/hour',
      '₹2,500/day',
      '₹14,000/week',
      '₹45,000/month',
    ]);
    expect(options.filter((o) => o.cheapest).map((o) => o.mode)).toEqual(['monthly']);
    const monthly = options.find((o) => o.mode === 'monthly')!;
    expect(monthly.perDay).toBe(1500);
    const weekly = options.find((o) => o.mode === 'weekly')!;
    expect(weekly.perDay).toBe(2000);
  });

  it('highlights weekly when monthly is absent and daily when only daily exists', () => {
    const weekly = rateOptions({ dailyRate: 2500, weeklyRate: 14000 });
    expect(weekly.find((o) => o.cheapest)?.mode).toBe('weekly');
    expect(weekly.filter((o) => o.cheapest)).toHaveLength(1);

    const dailyOnly = rateOptions({ dailyRate: 2500 });
    expect(dailyOnly).toEqual([
      expect.objectContaining({ mode: 'daily', label: '₹2,500/day', cheapest: true }),
    ]);
  });

  it('keeps trip rate as a flat option and does not let it steal cheapest from time rates', () => {
    const options = rateOptions({ dailyRate: 3000, tripRate: 2000 });
    expect(options.map((o) => o.mode)).toEqual(['daily', 'trip']);
    expect(options.find((o) => o.cheapest)?.mode).toBe('daily');
    expect(options.find((o) => o.mode === 'trip')?.label).toBe('₹2,000/trip');
    expect(rateOptions({ tripRate: 5000 })[0]).toEqual(expect.objectContaining({ mode: 'trip', label: '₹5,000/trip' }));
  });

  it('computes effective daily price from the cheapest available rate', () => {
    expect(effectiveDailyPrice({ dailyRate: 2500, weeklyRate: 14000, monthlyRate: 45000 })).toBe(1500);
    expect(effectiveDailyPrice({ dailyRate: 2500, weeklyRate: 14000 })).toBe(2000);
    expect(effectiveDailyPrice({ hourlyRate: 350 })).toBe(8400);
    expect(effectiveDailyPrice({ hourlyRate: 350, dailyRate: 2500 })).toBe(2500);
    expect(effectiveDailyPrice({ tripRate: 5000 })).toBe(5000);
    expect(effectiveDailyPrice({})).toBeUndefined();
  });

  it('reports rental modes in display order and ignores zero/negative rates', () => {
    expect(rentalModes({ hourlyRate: 350, dailyRate: 2500, weeklyRate: 14000 })).toEqual(['hourly', 'daily', 'weekly']);
    expect(rentalModes({ dailyRate: 2500, monthlyRate: 0 })).toEqual(['daily']);
    expect(rentalModes({})).toEqual([]);
    expect(rateOptions({ dailyRate: -10, hourlyRate: 0 })).toEqual([]);
  });
});
