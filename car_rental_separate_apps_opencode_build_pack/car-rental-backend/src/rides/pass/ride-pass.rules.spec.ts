import { addRidePassOneMonthIst, buildRidePassEntitlementsView, buildRidePassUsageId, deterministicRidePassPaymentId, evaluateRidePassBenefit, evaluateRidePassDeliveryInsuranceClaim, evaluateRidePassRentalCoupon, evaluateRidePassSurgeCap, istMonthKey, normalizeRidePassPlanSnapshot, normalizeRidePassSubscribeInput, resolveRideIstMonthBounds, resolveRidePassPlanConfig, resolveRidePassPublicStatus } from './ride-pass.rules';

describe('ride pass product rules (Phase 6.1)', () => {
  it('resolves locked Rs 99 plan defaults and clamps env overrides', () => {
    const defaults = resolveRidePassPlanConfig({});
    expect(defaults).toMatchObject({
      planId: 'wheelhouse_pass_monthly',
      planName: 'WheelHouse Pass',
      pricePaise: 9900,
      currency: 'INR',
      billingPeriodMonths: 1,
      feeWaivedRidesPerMonth: 40,
      freeCancellationsPerMonth: 2,
      rentalCouponPaise: 10000,
      rentalCouponMinBookingPaise: 150000,
      rentalCouponsPerMonth: 1,
      deliveryInsuranceCoverPaise: 200000,
      deliveryInsuranceClaimsPerMonth: 1,
      surgeCapBps: 12000,
    });

    const clamped = resolveRidePassPlanConfig({
      RIDE_PASS_PLAN_ID: 'bad plan id!',
      RIDE_PASS_PRICE_PAISE: '0',
      RIDE_PASS_FEE_WAIVED_RIDES_PER_MONTH: '999',
      RIDE_PASS_FREE_CANCELLATIONS_PER_MONTH: '-5',
      RIDE_PASS_RENTAL_COUPON_PAISE: '9999999',
      RIDE_PASS_SURGE_CAP_BPS: '99999',
      RIDE_PASS_RENTAL_COUPONS_PER_MONTH: 'not-a-number',
    });
    expect(clamped).toMatchObject({
      planId: 'wheelhouse_pass_monthly',
      pricePaise: 1,
      feeWaivedRidesPerMonth: 500,
      freeCancellationsPerMonth: 0,
      rentalCouponPaise: 100000,
      surgeCapBps: 30000,
      rentalCouponsPerMonth: 1,
    });

    const custom = resolveRidePassPlanConfig({
      RIDE_PASS_PLAN_ID: 'pilot_pass_v2',
      RIDE_PASS_PRICE_PAISE: '14900',
      RIDE_PASS_FEE_WAIVED_RIDES_PER_MONTH: '25',
      RIDE_PASS_FREE_CANCELLATIONS_PER_MONTH: '3',
    });
    expect(custom).toMatchObject({
      planId: 'pilot_pass_v2',
      pricePaise: 14900,
      feeWaivedRidesPerMonth: 25,
      freeCancellationsPerMonth: 3,
    });

    // Persisted snapshot normalization never throws and clamps values.
    expect(
      normalizeRidePassPlanSnapshot(
        { planId: 'snap', pricePaise: -1, feeWaivedRidesPerMonth: '12', surgeCapBps: 50000 },
        {},
      ),
    ).toMatchObject({
      planId: 'snap',
      pricePaise: 1,
      feeWaivedRidesPerMonth: 12,
      surgeCapBps: 30000,
    });
    expect(normalizeRidePassPlanSnapshot(null, { RIDE_PASS_PRICE_PAISE: '12300' })).toMatchObject({
      pricePaise: 12300,
    });
  });

  it('computes IST calendar month keys and half-open bounds across UTC/day/month boundaries', () => {
    expect(istMonthKey(new Date('2026-12-21T07:00:00.000Z'))).toBe('2026-12');
    // 18:29 UTC = 23:59 IST Dec 21; 18:30 UTC = 00:00 IST Dec 22.
    expect(istMonthKey(new Date('2026-12-21T18:29:59.000Z'))).toBe('2026-12');
    expect(istMonthKey(new Date('2026-12-21T18:30:00.000Z'))).toBe('2026-12');
    // 18:30 UTC Dec 31 = 00:00 IST Jan 1.
    expect(istMonthKey(new Date('2026-12-31T18:30:00.000Z'))).toBe('2027-01');
    expect(istMonthKey(new Date('2026-12-31T18:29:59.000Z'))).toBe('2026-12');

    const dec = resolveRideIstMonthBounds(new Date('2026-12-21T07:00:00.000Z'));
    expect(dec.monthKey).toBe('2026-12');
    expect(dec.start.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(dec.end.toISOString()).toBe('2026-12-31T18:30:00.000Z');
    const jan = resolveRideIstMonthBounds(new Date('2027-01-01T00:00:00.000+05:30'));
    expect(jan.monthKey).toBe('2027-01');
    expect(jan.start.toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(jan.end.toISOString()).toBe('2027-01-31T18:30:00.000Z');
  });

  it('adds one IST calendar month with day clamping and preserved wall-clock time', () => {
    expect(addRidePassOneMonthIst(new Date('2026-12-21T07:00:00.000Z')).toISOString()).toBe(
      '2027-01-21T07:00:00.000Z',
    );
    // Jan 31 15:30 IST -> Feb 28 15:30 IST (non-leap year).
    expect(addRidePassOneMonthIst(new Date('2027-01-31T10:00:00.000Z')).toISOString()).toBe(
      '2027-02-28T10:00:00.000Z',
    );
    // Leap year: Jan 31 2028 -> Feb 29 2028.
    expect(addRidePassOneMonthIst(new Date('2028-01-31T10:00:00.000Z')).toISOString()).toBe(
      '2028-02-29T10:00:00.000Z',
    );
    // Dec 31 -> Jan 31 next year.
    expect(addRidePassOneMonthIst(new Date('2026-12-31T10:00:00.000Z')).toISOString()).toBe(
      '2027-01-31T10:00:00.000Z',
    );
    expect(() => addRidePassOneMonthIst('not-a-date')).toThrow();
  });

  it('maps internal pass states to public statuses with read-time expiry', () => {
    const now = new Date('2026-12-21T07:00:00.000Z');
    expect(resolveRidePassPublicStatus(null, now)).toEqual({ active: false, status: 'none' });
    expect(
      resolveRidePassPublicStatus(
        { status: 'pending_payment', periodEnd: '2027-01-21T07:00:00.000Z' },
        now,
      ),
    ).toEqual({ active: false, status: 'none' });
    expect(
      resolveRidePassPublicStatus(
        { status: 'active', periodEnd: '2027-01-21T07:00:00.000Z' },
        now,
      ),
    ).toEqual({ active: true, status: 'active' });
    expect(
      resolveRidePassPublicStatus(
        { status: 'active', periodEnd: '2026-12-21T07:00:00.000Z' },
        now,
      ),
    ).toEqual({ active: false, status: 'expired' });
    expect(
      resolveRidePassPublicStatus(
        { status: 'cancelled_at_period_end', periodEnd: '2027-01-21T07:00:00.000Z' },
        now,
      ),
    ).toEqual({ active: true, status: 'cancelled_at_period_end' });
    expect(
      resolveRidePassPublicStatus(
        { status: 'cancelled_at_period_end', periodEnd: '2026-12-20T07:00:00.000Z' },
        now,
      ),
    ).toEqual({ active: false, status: 'expired' });
    expect(
      resolveRidePassPublicStatus(
        { status: 'refunded', periodEnd: '2027-01-21T07:00:00.000Z' },
        now,
      ),
    ).toEqual({ active: false, status: 'none' });
  });

  it('builds entitlements view and evaluates monthly benefit limits (40th/41st boundary, 2 cancellations)', () => {
    const plan = resolveRidePassPlanConfig({});
    const now = new Date('2026-12-21T07:00:00.000Z');
    const pass = {
      passId: 'ps_1',
      status: 'active',
      autoRenew: true,
      periodStart: '2026-12-21T07:00:00.000Z',
      periodEnd: '2027-01-21T07:00:00.000Z',
    };
    const view = buildRidePassEntitlementsView({
      pass,
      plan,
      usage: { feeWaivedRidesUsed: 39, freeCancellationsUsed: 1 },
      now,
    });
    expect(view).toMatchObject({
      planId: 'wheelhouse_pass_monthly',
      pricePaise: 9900,
      active: true,
      status: 'active',
      autoRenew: true,
      passId: 'ps_1',
      istMonthKey: '2026-12',
      istMonthStart: '2026-11-30T18:30:00.000Z',
      istMonthEnd: '2026-12-31T18:30:00.000Z',
      benefits: {
        feeWaivedRides: { used: 39, limit: 40, remaining: 1, eligible: true },
        freeCancellations: { used: 1, limit: 2, remaining: 1, eligible: true },
        rentalCoupon: {
          used: 0,
          limit: 1,
          remaining: 1,
          eligible: true,
          discountPaise: 10000,
          minBookingPaise: 150000,
        },
        deliveryInsurance: {
          used: 0,
          limit: 1,
          remaining: 1,
          eligible: true,
          coverPaise: 200000,
        },
        surgeCap: { bps: 12000, active: true },
      },
    });

    expect(
      evaluateRidePassBenefit({
        plan,
        pass,
        usage: { feeWaivedRidesUsed: 39 },
        metric: 'fee_waived_ride',
        now,
      }),
    ).toMatchObject({ allowed: true, used: 39, limit: 40, remaining: 1 });
    expect(
      evaluateRidePassBenefit({
        plan,
        pass,
        usage: { feeWaivedRidesUsed: 40 },
        metric: 'fee_waived_ride',
        now,
      }),
    ).toMatchObject({
      allowed: false,
      reasonCode: 'PASS_LIMIT_REACHED',
      used: 40,
      limit: 40,
      remaining: 0,
    });
    expect(
      evaluateRidePassBenefit({
        plan,
        pass,
        usage: { freeCancellationsUsed: 2 },
        metric: 'free_cancellation',
        now,
      }),
    ).toMatchObject({ allowed: false, reasonCode: 'PASS_LIMIT_REACHED' });
    expect(
      evaluateRidePassBenefit({
        plan,
        pass: { ...pass, periodEnd: '2026-12-20T07:00:00.000Z' },
        usage: {},
        metric: 'fee_waived_ride',
        now,
      }),
    ).toMatchObject({ allowed: false, reasonCode: 'RIDE_PASS_NOT_ACTIVE', status: 'expired' });
    expect(() =>
      evaluateRidePassBenefit({ plan, pass, usage: {}, metric: 'unknown', now }),
    ).toThrow();
  });

  it('derives deterministic usage ids / payment ids and normalizes subscribe input', () => {
    const a = buildRidePassUsageId('comp_a', 'cust_1', '2026-12');
    expect(a).toMatch(/^cpu_[a-f0-9]{24}$/);
    expect(buildRidePassUsageId('comp_a', 'cust_1', '2026-12')).toBe(a);
    expect(buildRidePassUsageId('comp_a', 'cust_1', '2027-01')).not.toBe(a);
    expect(buildRidePassUsageId('comp_a', 'cust_2', '2026-12')).not.toBe(a);

    const payment = deterministicRidePassPaymentId({
      companyId: 'comp_a',
      customerId: 'cust_1',
      passId: 'ps_1',
      planId: 'wheelhouse_pass_monthly',
      amountPaise: 9900,
      periodStart: '2026-12-21T07:00:00.000Z',
    });
    expect(payment).toMatch(/^rpp_[a-f0-9]{20}$/);
    expect(
      deterministicRidePassPaymentId({
        companyId: 'comp_a',
        customerId: 'cust_1',
        passId: 'ps_1',
        planId: 'wheelhouse_pass_monthly',
        amountPaise: 9900,
        periodStart: '2026-12-21T07:00:00.000Z',
      }),
    ).toBe(payment);

    expect(normalizeRidePassSubscribeInput(undefined)).toEqual({ autoRenew: true });
    expect(normalizeRidePassSubscribeInput({ autoRenew: false, paymentOrderId: ' rpp_1 ' })).toEqual({
      autoRenew: false,
      paymentOrderId: 'rpp_1',
    });
    expect(() => normalizeRidePassSubscribeInput({ autoRenew: 'yes' })).toThrow();
  });

  it('evaluates rental coupon (> Rs 1,500), delivery insurance cover (<= Rs 2,000) and surge-cap hooks', () => {
    const plan = resolveRidePassPlanConfig({});
    const now = new Date('2026-12-21T07:00:00.000Z');
    const pass = {
      passId: 'ps_1',
      status: 'active',
      autoRenew: true,
      periodStart: '2026-12-21T07:00:00.000Z',
      periodEnd: '2027-01-21T07:00:00.000Z',
    };

    // Rental coupon: strictly greater than Rs 1,500 (150000 paise).
    expect(
      evaluateRidePassRentalCoupon({ plan, pass, usage: {}, bookingSubtotalPaise: 150000, now }),
    ).toMatchObject({
      allowed: false,
      reasonCode: 'PASS_COUPON_MIN_BOOKING_NOT_MET',
      discountPaise: 0,
      code: 'WHEELHOUSE_PASS_RENTAL',
      minBookingPaise: 150000,
    });
    expect(
      evaluateRidePassRentalCoupon({ plan, pass, usage: {}, bookingSubtotalPaise: 150100, now }),
    ).toMatchObject({
      allowed: true,
      discountPaise: 10000,
      code: 'WHEELHOUSE_PASS_RENTAL',
      used: 0,
      limit: 1,
      remaining: 1,
      istMonthKey: '2026-12',
    });
    expect(
      evaluateRidePassRentalCoupon({ plan, pass, usage: { rentalCouponsUsed: 1 }, bookingSubtotalPaise: 200000, now }),
    ).toMatchObject({ allowed: false, reasonCode: 'PASS_LIMIT_REACHED', discountPaise: 0 });
    expect(
      evaluateRidePassRentalCoupon({ plan, pass: null, usage: {}, bookingSubtotalPaise: 200000, now }),
    ).toMatchObject({ allowed: false, reasonCode: 'RIDE_PASS_NOT_ACTIVE' });
    expect(
      evaluateRidePassRentalCoupon({
        plan: { ...plan, rentalCouponPaise: 0 },
        pass,
        usage: {},
        bookingSubtotalPaise: 200000,
        now,
      }),
    ).toMatchObject({ allowed: false, reasonCode: 'PASS_COUPON_NOT_CONFIGURED' });

    // Delivery insurance hook: capped at Rs 2,000 cover, never claims live insurance.
    expect(
      evaluateRidePassDeliveryInsuranceClaim({ plan, pass, usage: {}, claimPaise: 250000, now }),
    ).toMatchObject({
      allowed: true,
      claimPaise: 250000,
      approvedPaise: 200000,
      uncoveredPaise: 50000,
      coverPaise: 200000,
      insuranceActive: false,
      used: 0,
      limit: 1,
    });
    expect(
      evaluateRidePassDeliveryInsuranceClaim({ plan, pass, usage: {}, claimPaise: 120000, now }),
    ).toMatchObject({ allowed: true, approvedPaise: 120000, uncoveredPaise: 0 });
    expect(
      evaluateRidePassDeliveryInsuranceClaim({
        plan,
        pass,
        usage: { deliveryInsuranceClaimsUsed: 1 },
        claimPaise: 100000,
        now,
      }),
    ).toMatchObject({ allowed: false, reasonCode: 'PASS_LIMIT_REACHED', approvedPaise: 0 });
    expect(
      evaluateRidePassDeliveryInsuranceClaim({ plan, pass: null, usage: {}, claimPaise: 100000, now }),
    ).toMatchObject({ allowed: false, reasonCode: 'RIDE_PASS_NOT_ACTIVE' });
    expect(() =>
      evaluateRidePassDeliveryInsuranceClaim({ plan, pass, usage: {}, claimPaise: 0, now }),
    ).toThrow();

    // Surge cap hook: active pass caps at 1.2x; inactive until a surge engine exists.
    expect(
      evaluateRidePassSurgeCap({ plan, pass, requestedSurgeBps: 15000, now }),
    ).toMatchObject({
      passActive: true,
      capBps: 12000,
      requestedSurgeBps: 15000,
      effectiveSurgeBps: 12000,
      capped: true,
      surgePricingActive: false,
    });
    expect(
      evaluateRidePassSurgeCap({ plan, pass, requestedSurgeBps: 11000, now }),
    ).toMatchObject({ capped: false, effectiveSurgeBps: 11000, surgePricingActive: false });
    expect(
      evaluateRidePassSurgeCap({ plan, pass: null, requestedSurgeBps: 15000, now }),
    ).toMatchObject({
      passActive: false,
      effectiveSurgeBps: 15000,
      capped: false,
      surgePricingActive: false,
    });
    expect(() =>
      evaluateRidePassSurgeCap({ plan, pass, requestedSurgeBps: -1, now }),
    ).toThrow();
  });
});
