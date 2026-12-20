import { computeRidePricing, normalizeRideStop } from './ride-pricing';

describe('one-way ride fare math (Phase 4)', () => {
  it('totals base price plus every stop cost per seat', () => {
    const pricing = computeRidePricing({
      basePrice: 800,
      stops: [{ place: 'Suryapet', cost: 100 }, { place: 'Guntur', cost: 50 }],
    });
    expect(pricing.basePrice).toBe(800);
    expect(pricing.stopCosts).toEqual([100, 50]);
    expect(pricing.stopsTotal).toBe(150);
    expect(pricing.totalPerSeat).toBe(950);
  });

  it('re-totals when a stop cost is edited', () => {
    const before = computeRidePricing({ basePrice: 800, stops: [{ place: 'A', cost: 100 }, { place: 'B', cost: 50 }] });
    const after = computeRidePricing({ basePrice: 800, stops: [{ place: 'A', cost: 200 }, { place: 'B', cost: 25 }] });
    expect(before.totalPerSeat).toBe(950);
    expect(after.stopsTotal).toBe(225);
    expect(after.totalPerSeat).toBe(1025);
  });

  it('prices extras separately and never folds them into the per-seat fare', () => {
    const pricing = computeRidePricing({
      basePrice: 500,
      extras: [{ name: 'Water bottle', price: 30 }, { name: 'Luggage', price: 70 }],
    });
    expect(pricing.totalPerSeat).toBe(500);
    expect(pricing.extrasTotal).toBe(100);
  });

  it('sanitises negative, zero and missing values', () => {
    const pricing = computeRidePricing({
      basePrice: 0,
      stops: [{ place: 'A', cost: -20 }, { place: 'B' }, { place: 'C', cost: 40.555 }],
    });
    expect(pricing.stopCosts).toEqual([0, 0, 40.56]);
    expect(pricing.stopsTotal).toBe(40.56);
    expect(pricing.totalPerSeat).toBe(40.56);
  });

  it('normalises stop rows for storage', () => {
    expect(normalizeRideStop({ place: '  Suryapet  ', arriveAt: ' 11:00 ', cost: 120, breakMinutes: 15.9, note: ' Tea break ' })).toEqual({
      place: 'Suryapet',
      arriveAt: '11:00',
      cost: 120,
      breakMinutes: 15,
      note: 'Tea break',
    });
    const minimal = normalizeRideStop({ place: 'Guntur', cost: 0, breakMinutes: 0, arriveAt: '', note: '' });
    expect(minimal).toEqual({ place: 'Guntur', cost: 0 });
  });
});
