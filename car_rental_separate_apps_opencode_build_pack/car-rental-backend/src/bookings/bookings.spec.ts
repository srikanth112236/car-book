import { PricingService } from './pricing.service';
import { canTransition } from './schemas/booking.schema';

describe('PricingService', () => {
  const svc = new PricingService();
  it('computes base + extras + tax', () => {
    const r = svc.calculate({
      packageBasePrice: 1000,
      includedKm: 100,
      includedHours: 8,
      extraKmRate: 20,
      extraHourRate: 200,
      estimatedKm: 120,
      estimatedHours: 10,
      driverCharge: 300,
      toll: 100,
      discount: 200,
      taxRate: 0.18,
    });
    // base 1000 + extraKm 400 + extraHr 400 + driver 300 + toll 100 = 2200 - 200 = 2000 *1.18 = 2360
    expect(r.subtotal).toBe(2200);
    expect(r.total).toBe(2360);
  });

  it('discount capped at subtotal', () => {
    const r = svc.calculate({
      packageBasePrice: 500,
      includedKm: 0, includedHours: 0,
      extraKmRate: 0, extraHourRate: 0,
      estimatedKm: 0, estimatedHours: 0,
      discount: 9999, taxRate: 0,
    });
    expect(r.total).toBe(0);
  });
});

describe('Booking state machine', () => {
  it('allows Draft->Pending->Confirmed', () => {
    expect(canTransition('Draft', 'Pending')).toBe(true);
    expect(canTransition('Pending', 'Confirmed')).toBe(true);
  });
  it('rejects invalid jumps', () => {
    expect(canTransition('Draft', 'Completed')).toBe(false);
    expect(canTransition('Confirmed', 'Completed')).toBe(false);
  });
});
