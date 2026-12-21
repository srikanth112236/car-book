import { BadRequestException } from '@nestjs/common';
import { BookingsService } from '../../bookings/bookings.service';
import { FinanceService } from '../../finance/finance.service';
import { createInMemoryModel } from '../rides/ride-test.models';
import { RidePassEntitlementService } from './ride-pass-entitlement.service';
import { RIDE_PASS_RENTAL_COUPON_CODE, resolveRidePassPlanConfig } from './ride-pass.rules';

/**
 * Phase 6.2 rental coupon hook: the reserved WheelHouse Pass coupon code is
 * resolved by the existing booking/finance coupon entry points from the pass
 * entitlement service (server-authoritative, Rs 100 off one rental > Rs 1,500
 * per IST month) and never needs a Discount row.
 */
function setup() {
  const passes = createInMemoryModel({
    name: 'customer_passes',
    unique: [
      { name: 'ux_customer_passes_pass_id', fields: ['passId'] },
      {
        name: 'ux_customer_passes_active_customer',
        fields: ['companyId', 'customerId'],
        partialFilterExpression: { isActive: true },
      },
    ],
  });
  const usages = createInMemoryModel({
    name: 'customer_pass_usages',
    unique: [
      { name: 'ux_customer_pass_usages_usage_id', fields: ['usageId'] },
      {
        name: 'ux_customer_pass_usages_company_customer_month',
        fields: ['companyId', 'customerId', 'istMonthKey'],
      },
    ],
  });
  const audit = { write: jest.fn(async (_entry?: any) => undefined) };
  const passEntitlements = new RidePassEntitlementService(
    passes.model,
    usages.model,
    audit as any,
  );
  const bookings: any = Object.create(BookingsService.prototype);
  bookings.passEntitlements = passEntitlements;
  const finance: any = Object.create(FinanceService.prototype);
  finance.passEntitlements = passEntitlements;
  return { passes, usages, audit, passEntitlements, bookings, finance };
}

function seedActivePass(h: ReturnType<typeof setup>, customerId = 'cust_1') {
  h.passes.rows.push({
    passId: `ps_${customerId}`,
    companyId: 'comp_a',
    customerId,
    planId: 'wheelhouse_pass_monthly',
    planSnapshot: { ...resolveRidePassPlanConfig({}) },
    pricePaise: 9900,
    currency: 'INR',
    status: 'active',
    autoRenew: true,
    periodStart: new Date('2020-01-01T00:00:00.000Z'),
    periodEnd: new Date('2035-01-01T00:00:00.000Z'),
    isActive: true,
    order: {},
    receipts: [],
    version: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

describe('WheelHouse Pass rental coupon hook (Phase 6.2)', () => {
  it('resolves the reserved pass coupon code in booking pricing for eligible rentals only', async () => {
    const h = setup();
    seedActivePass(h);

    const eligible = await h.bookings.resolveCouponDiscount(
      'comp_a',
      RIDE_PASS_RENTAL_COUPON_CODE,
      2000,
      { customerId: 'cust_1' },
    );
    expect(eligible).toMatchObject({
      discount: 100,
      snapshot: {
        code: RIDE_PASS_RENTAL_COUPON_CODE,
        source: 'wheelhouse_pass',
        kind: 'fixed',
        value: 100,
        computedAmount: 100,
        subtotal: 2000,
        passId: 'ps_cust_1',
        planId: 'wheelhouse_pass_monthly',
        istMonthKey: expect.stringMatching(/^\d{4}-\d{2}$/),
      },
    });
    // Lower-case code is normalized.
    const lowercase = await h.bookings.resolveCouponDiscount(
      'comp_a',
      RIDE_PASS_RENTAL_COUPON_CODE.toLowerCase(),
      1501,
      { customerId: 'cust_1' },
    );
    expect(lowercase.discount).toBe(100);

    // Rs 1,500 exactly is not > Rs 1,500.
    await expect(
      h.bookings.resolveCouponDiscount('comp_a', RIDE_PASS_RENTAL_COUPON_CODE, 1500, {
        customerId: 'cust_1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // No customer / no active pass is rejected.
    await expect(
      h.bookings.resolveCouponDiscount('comp_a', RIDE_PASS_RENTAL_COUPON_CODE, 2000, {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      h.bookings.resolveCouponDiscount('comp_a', RIDE_PASS_RENTAL_COUPON_CODE, 2000, {
        customerId: 'cust_other',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('validates the pass coupon through finance.validateCoupon and enforces the once-per-month quota', async () => {
    const h = setup();
    // Without an active pass the coupon is ineligible.
    const noPass = await h.finance.validateCoupon('comp_a', {
      code: RIDE_PASS_RENTAL_COUPON_CODE,
      amount: 2000,
      customerId: 'cust_1',
    });
    expect(noPass).toMatchObject({ eligible: false, discount: 0, total: 2000 });

    seedActivePass(h);
    const ok = await h.finance.validateCoupon('comp_a', {
      code: RIDE_PASS_RENTAL_COUPON_CODE.toLowerCase(),
      amount: 2000,
      customerId: 'cust_1',
    });
    expect(ok).toEqual({
      eligible: true,
      reason: 'OK',
      discount: 100,
      total: 1900,
    });
    const belowMin = await h.finance.validateCoupon('comp_a', {
      code: RIDE_PASS_RENTAL_COUPON_CODE,
      amount: 1500,
      customerId: 'cust_1',
    });
    expect(belowMin).toMatchObject({ eligible: false, discount: 0, total: 1500 });

    // Booking creation consumes once per booking reference; replays stay valid.
    const consumed = await h.passEntitlements.consumeRentalCoupon({
      companyId: 'comp_a',
      customerId: 'cust_1',
      bookingSubtotalPaise: 200000,
      referenceId: 'quote:abc',
    });
    expect(consumed).toMatchObject({ allowed: true, applied: true, evaluation: { discountPaise: 10000 } });
    const replay = await h.passEntitlements.consumeRentalCoupon({
      companyId: 'comp_a',
      customerId: 'cust_1',
      bookingSubtotalPaise: 200000,
      referenceId: 'quote:abc',
    });
    expect(replay).toMatchObject({ allowed: true, applied: false, replayed: true });

    // A new booking in the same month is rejected by both booking pricing and coupon validation.
    await expect(
      h.bookings.resolveCouponDiscount('comp_a', RIDE_PASS_RENTAL_COUPON_CODE, 2000, {
        customerId: 'cust_1',
      }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        message: expect.stringContaining('PASS_LIMIT_REACHED'),
      }),
    });
    const afterUse = await h.finance.validateCoupon('comp_a', {
      code: RIDE_PASS_RENTAL_COUPON_CODE,
      amount: 2000,
      customerId: 'cust_1',
    });
    expect(afterUse).toMatchObject({ eligible: false, discount: 0, total: 2000 });
  });
});
