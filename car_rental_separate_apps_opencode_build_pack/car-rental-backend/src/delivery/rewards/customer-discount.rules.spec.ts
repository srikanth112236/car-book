import {
  DEFAULT_CUSTOMER_DISCOUNT_CONFIG,
  customerDiscountConfigFromProgram,
  customerDiscountRuleLabel,
  normalizeCustomerDiscountConfig,
  normalizeCustomerDiscountOrdinals,
  resolveCustomerDiscount,
} from './customer-discount.rules';

describe('customer-discount.rules (v3 locked rules)', () => {
  it('exposes locked defaults', () => {
    expect(DEFAULT_CUSTOMER_DISCOUNT_CONFIG).toEqual({
      noPassBps: 500,
      passBps: 1000,
      noPassRideOrdinals: [1, 3, 5],
      passAllRides: true,
      noPassPerRideCapPaise: 3000,
      noPassMonthlyCapPaise: 14900,
      passPerRideCapPaise: 5000,
      passMonthlyCapPaise: 34900,
      minTripFarePaise: 6000,
      funding: 'platform',
      base: 'fare_before_tax',
    });
  });

  it('requires the Rs 60 minimum trip fare', () => {
    const below = resolveCustomerDiscount({ passActive: false, rideOrdinal: 1, farePaise: 5_999 });
    expect(below).toMatchObject({ eligible: false, appliedPaise: 0 });
    const atFloor = resolveCustomerDiscount({ passActive: true, rideOrdinal: 1, farePaise: 6_000 });
    expect(atFloor).toMatchObject({ eligible: true, appliedPaise: 600 });
  });

  it('applies no-pass 5% only on rides 1, 3, 5 with ₹30 per-ride cap', () => {
    const first = resolveCustomerDiscount({ passActive: false, rideOrdinal: 1, farePaise: 15_000 });
    expect(first).toMatchObject({
      eligible: true,
      rateBps: 500,
      appliedPaise: 750,
      perRideCapPaise: 3000,
      monthlyCapPaise: 14900,
      monthlyRemainingPaise: 14900,
      monthlyRemainingAfterPaise: 14150,
    });

    const second = resolveCustomerDiscount({ passActive: false, rideOrdinal: 2, farePaise: 15_000 });
    expect(second).toMatchObject({ eligible: false, appliedPaise: 0 });

    expect(
      resolveCustomerDiscount({ passActive: false, rideOrdinal: 3, farePaise: 15_000 }).appliedPaise,
    ).toBe(750);
    expect(
      resolveCustomerDiscount({ passActive: false, rideOrdinal: 4, farePaise: 15_000 }).appliedPaise,
    ).toBe(0);
    expect(
      resolveCustomerDiscount({ passActive: false, rideOrdinal: 5, farePaise: 15_000 }).appliedPaise,
    ).toBe(750);
    expect(
      resolveCustomerDiscount({ passActive: false, rideOrdinal: 6, farePaise: 15_000 }).appliedPaise,
    ).toBe(0);

    // 5% of ₹1,000 = ₹50 but capped at ₹30.
    const capped = resolveCustomerDiscount({
      passActive: false,
      rideOrdinal: 1,
      farePaise: 100_000,
    });
    expect(capped.appliedPaise).toBe(3000);
  });

  it('applies pass 10% on every ride with ₹50 per-ride cap and ₹399 monthly cap', () => {
    const first = resolveCustomerDiscount({ passActive: true, rideOrdinal: 1, farePaise: 15_000 });
    expect(first).toMatchObject({
      eligible: true,
      rateBps: 1000,
      appliedPaise: 1500,
      perRideCapPaise: 5000,
      monthlyCapPaise: 34900,
    });
    expect(
      resolveCustomerDiscount({ passActive: true, rideOrdinal: 2, farePaise: 15_000 }).appliedPaise,
    ).toBe(1500);
    expect(
      resolveCustomerDiscount({ passActive: true, rideOrdinal: 25, farePaise: 15_000 }).appliedPaise,
    ).toBe(1500);

    // 10% of ₹1,000 = ₹100 but capped at ₹50.
    expect(
      resolveCustomerDiscount({ passActive: true, rideOrdinal: 1, farePaise: 100_000 }).appliedPaise,
    ).toBe(5000);

    // Monthly cap remaining is enforced across used + reserved amounts.
    const nearCap = resolveCustomerDiscount({
      passActive: true,
      rideOrdinal: 4,
      farePaise: 15_000,
      monthlyUsedPaise: 32_000,
      monthlyReservedPaise: 1_500,
    });
    expect(nearCap).toMatchObject({
      monthlyRemainingPaise: 1400,
      appliedPaise: 1400,
      monthlyRemainingAfterPaise: 0,
    });

    const exhausted = resolveCustomerDiscount({
      passActive: true,
      rideOrdinal: 5,
      farePaise: 15_000,
      monthlyUsedPaise: 34_900,
    });
    expect(exhausted).toMatchObject({ eligible: false, appliedPaise: 0 });
  });

  it('applies vehicle-specific qualifying fare floors when a vehicle class is supplied', () => {
    expect(
      resolveCustomerDiscount({
        passActive: false,
        rideOrdinal: 1,
        farePaise: 15_000,
        vehicleClass: 'CAB_MINI',
      }),
    ).toMatchObject({ eligible: false, appliedPaise: 0 });
    expect(
      resolveCustomerDiscount({
        passActive: true,
        rideOrdinal: 1,
        farePaise: 20_000,
        vehicleClass: 'CAB_MINI',
      }),
    ).toMatchObject({ eligible: true, appliedPaise: 2000 });
    expect(
      resolveCustomerDiscount({
        passActive: true,
        rideOrdinal: 1,
        farePaise: 7_000,
        vehicleClass: 'AUTO',
      }),
    ).toMatchObject({ eligible: false, appliedPaise: 0 });
    expect(
      resolveCustomerDiscount({
        passActive: true,
        rideOrdinal: 1,
        farePaise: 8_000,
        vehicleClass: 'AUTO',
      }),
    ).toMatchObject({ eligible: true, appliedPaise: 800 });
    expect(
      resolveCustomerDiscount({
        passActive: false,
        rideOrdinal: 1,
        farePaise: 6_000,
        vehicleClass: 'SCOOTY',
      }),
    ).toMatchObject({ eligible: true, appliedPaise: 300 });
  });

  it('normalizes config/ordinals and builds readable rule labels', () => {
    expect(normalizeCustomerDiscountOrdinals([5, 1, 3, 3, 0, 101])).toEqual([1, 3, 5]);
    expect(normalizeCustomerDiscountOrdinals([])).toEqual([1, 3, 5]);
    expect(
      normalizeCustomerDiscountConfig({
        noPassBps: 12000,
        passBps: -10,
        noPassRideOrdinals: [1, 3],
        passAllRides: false,
        noPassPerRideCapPaise: -1,
        funding: 'captain' as any,
        base: 'other' as any,
      }),
    ).toMatchObject({
      noPassBps: 10000,
      passBps: 0,
      noPassRideOrdinals: [1, 3],
      passAllRides: false,
      noPassPerRideCapPaise: 0,
      funding: 'platform',
      base: 'fare_before_tax',
    });

    expect(
      customerDiscountConfigFromProgram({
        customerDiscountNoPassBps: 500,
        customerDiscountPassBps: 1000,
        customerDiscountNoPassRideOrdinals: [1, 3, 5],
        customerDiscountPassAllRides: true,
        customerDiscountNoPassPerRideCapPaise: 3000,
        customerDiscountNoPassMonthlyCapPaise: 14900,
        customerDiscountPassPerRideCapPaise: 5000,
        customerDiscountPassMonthlyCapPaise: 34900,
      }),
    ).toEqual(DEFAULT_CUSTOMER_DISCOUNT_CONFIG);

    expect(customerDiscountRuleLabel({ passActive: false })).toBe(
      '5% off on rides 1, 3, 5 (up to ₹30/ride, ₹149/month)',
    );
    expect(customerDiscountRuleLabel({ passActive: true })).toBe(
      '10% off every ride (up to ₹50/ride, ₹349/month)',
    );
  });
});
