import { PricingService } from './pricing.service';

describe('PricingService', () => {
  const svc = new PricingService();

  it('keeps the legacy car package calculation', () => {
    const r = svc.calculate({
      packageBasePrice: 3000,
      includedKm: 100,
      includedHours: 8,
      extraKmRate: 15,
      extraHourRate: 200,
      estimatedKm: 140,
      estimatedHours: 10,
      taxRate: 0.05,
    });
    expect(r.lineItems[0]).toEqual({ label: 'Base fare', amount: 3000 });
    expect(r.subtotal).toBe(3000 + 40 * 15 + 2 * 200);
    expect(r.tax).toBeCloseTo(Math.round((r.subtotal - r.discount) * 0.05 * 100) / 100, 2);
  });

  it('bills per day with a minimum number of days', () => {
    const r = svc.calculate({
      packageBasePrice: 4500,
      includedKm: 0,
      includedHours: 0,
      extraKmRate: 0,
      extraHourRate: 0,
      estimatedKm: 0,
      estimatedHours: 0,
      rateUnit: 'day',
      units: 1,
      minUnits: 3,
      taxRate: 0,
    });
    expect(r.lineItems[0].amount).toBe(13500);
    expect(r.lineItems[0].label).toContain('3 days');
  });

  it('bills per ton and adds mobilisation for equipment', () => {
    const r = svc.calculate({
      packageBasePrice: 1200,
      includedKm: 0,
      includedHours: 0,
      extraKmRate: 0,
      extraHourRate: 0,
      estimatedKm: 0,
      estimatedHours: 0,
      rateUnit: 'ton',
      units: 10,
      mobilisationFee: 2500,
      taxRate: 0.18,
    });
    expect(r.lineItems.find((l) => l.label.includes('10 tons'))?.amount).toBe(12000);
    expect(r.lineItems.find((l) => l.label.includes('Mobilisation'))?.amount).toBe(2500);
    expect(r.subtotal).toBe(14500);
  });

  it('extracts GST instead of adding it for a tax-inclusive rate card', () => {
    const r = svc.calculate({
      packageBasePrice: 1180,
      includedKm: 0,
      includedHours: 0,
      extraKmRate: 0,
      extraHourRate: 0,
      estimatedKm: 0,
      estimatedHours: 0,
      taxRate: 0.18,
      taxInclusive: true,
    });
    expect(r.total).toBe(1180);
    expect(r.tax).toBe(180);
    expect(r.taxInclusive).toBe(true);
  });

  it('never trusts negative client inputs', () => {
    const r = svc.calculate({
      packageBasePrice: -100,
      includedKm: 0,
      includedHours: 0,
      extraKmRate: -5,
      extraHourRate: -5,
      estimatedKm: -10,
      estimatedHours: -10,
      taxRate: -1,
      rateUnit: 'hour',
      units: 2,
      minUnits: 0,
    });
    expect(r.subtotal).toBe(0);
    expect(r.total).toBe(0);
  });
});
