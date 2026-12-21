import { createInMemoryModel } from '../rides/ride-test.models';
import { RidePassEntitlementService } from './ride-pass-entitlement.service';
import { buildRidePassUsageId, resolveRidePassPlanConfig } from './ride-pass.rules';

const NOW = new Date('2026-12-21T07:00:00.000Z'); // 12:30 IST Dec 21
const NEXT_MONTH = new Date('2027-01-01T00:00:00.000+05:30'); // 2026-12-31T18:30Z -> IST Jan 1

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
  const service = new RidePassEntitlementService(passes.model, usages.model, audit as any);
  return { passes, usages, audit, service };
}

function seedPass(
  h: ReturnType<typeof setup>,
  overrides: Record<string, any> = {},
): Record<string, any> {
  const row = {
    passId: 'ps_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    planId: 'wheelhouse_pass_monthly',
    planSnapshot: { ...resolveRidePassPlanConfig({}) },
    pricePaise: 9900,
    currency: 'INR',
    status: 'active',
    autoRenew: true,
    periodStart: new Date('2026-12-21T07:00:00.000Z'),
    periodEnd: new Date('2027-01-21T07:00:00.000Z'),
    isActive: true,
    order: {},
    receipts: [],
    version: 0,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
  h.passes.rows.push(row);
  return row;
}

describe('RidePassEntitlementService (Phase 6.1)', () => {
  it('stores usage counters per customer per IST calendar month and resets at month boundaries', async () => {
    const h = setup();
    expect(buildRidePassUsageId('comp_a', 'cust_1', '2026-12')).toMatch(/^cpu_[a-f0-9]{24}$/);

    const first = await h.service.recordUsage({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_1',
      now: NOW,
    });
    expect(first).toMatchObject({
      applied: true,
      replayed: false,
      counterKey: 'feeWaivedRidesUsed',
      usage: {
        istMonthKey: '2026-12',
        feeWaivedRidesUsed: 1,
        freeCancellationsUsed: 0,
        rentalCouponsUsed: 0,
        deliveryInsuranceClaimsUsed: 0,
        persisted: true,
      },
    });
    await h.service.recordUsage({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'free_cancellation',
      referenceId: 'ride_cancel_1',
      now: NOW,
    });
    await h.service.recordUsage({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'rental_coupon',
      referenceId: 'booking_1',
      delta: 1,
      now: NOW,
    });
    await h.service.recordUsage({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'delivery_insurance_claim',
      referenceId: 'delivery_1',
      now: NOW,
    });
    // Another customer in the same company is isolated.
    await h.service.recordUsage({
      companyId: 'comp_a',
      customerId: 'cust_2',
      metric: 'fee_waived_ride',
      referenceId: 'rd_other',
      now: NOW,
    });
    expect(h.usages.rows).toHaveLength(2);
    expect(await h.service.getUsage('comp_a', 'cust_1', { now: NOW })).toMatchObject({
      istMonthKey: '2026-12',
      feeWaivedRidesUsed: 1,
      freeCancellationsUsed: 1,
      rentalCouponsUsed: 1,
      deliveryInsuranceClaimsUsed: 1,
      appliedReferences: [
        'fee_waived_ride:rd_1',
        'free_cancellation:ride_cancel_1',
        'rental_coupon:booking_1',
        'delivery_insurance_claim:delivery_1',
      ],
    });
    expect(await h.service.getUsage('comp_a', 'cust_2', { now: NOW })).toMatchObject({
      feeWaivedRidesUsed: 1,
    });

    // IST month rollover: new counters row for Jan 2027; December row retained.
    const janUsage = await h.service.getUsage('comp_a', 'cust_1', { now: NEXT_MONTH });
    expect(janUsage).toMatchObject({
      istMonthKey: '2027-01',
      feeWaivedRidesUsed: 0,
      freeCancellationsUsed: 0,
      persisted: false,
    });
    const janRecord = await h.service.recordUsage({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_2',
      now: NEXT_MONTH,
    });
    expect(janRecord).toMatchObject({
      applied: true,
      usage: { istMonthKey: '2027-01', feeWaivedRidesUsed: 1 },
    });
    expect(h.usages.rows).toHaveLength(3);
    expect(await h.service.getUsage('comp_a', 'cust_1', { now: NOW })).toMatchObject({
      istMonthKey: '2026-12',
      feeWaivedRidesUsed: 1,
    });
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'rides.pass.usage_recorded' }),
    );
  });

  it('makes usage increments idempotent per reference and validates input', async () => {
    const h = setup();
    const first = await h.service.recordUsage({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_1',
      now: NOW,
    });
    expect(first.applied).toBe(true);
    const replay = await h.service.recordUsage({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_1',
      now: NOW,
    });
    expect(replay).toMatchObject({ applied: false, replayed: true });
    expect(replay.usage.feeWaivedRidesUsed).toBe(1);
    const replayByKey = await h.service.recordUsage({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      idempotencyKey: 'idem-1',
      now: NOW,
    });
    expect(replayByKey.usage.feeWaivedRidesUsed).toBe(2);
    const replayKeyAgain = await h.service.recordUsage({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      idempotencyKey: 'idem-1',
      now: NOW,
    });
    expect(replayKeyAgain).toMatchObject({ applied: false, replayed: true });
    expect(replayKeyAgain.usage.feeWaivedRidesUsed).toBe(2);

    await expect(
      h.service.recordUsage({
        companyId: 'comp_a',
        customerId: 'cust_1',
        metric: 'unknown',
        now: NOW,
      }),
    ).rejects.toThrow();
    await expect(
      h.service.recordUsage({
        companyId: 'comp_a',
        customerId: 'cust_1',
        metric: 'fee_waived_ride',
        delta: 0,
        now: NOW,
      }),
    ).rejects.toThrow();
  });

  it('enforces 40 fee-waived rides and 2 free cancellations per IST month with replay-safe boundary', async () => {
    const h = setup();
    seedPass(h);

    const consumedRefs: string[] = [];
    for (let index = 1; index <= 40; index += 1) {
      const ref = `rd_${index}`;
      consumedRefs.push(ref);
      const result = await h.service.consumeBenefit({
        companyId: 'comp_a',
        customerId: 'cust_1',
        metric: 'fee_waived_ride',
        referenceId: ref,
        now: NOW,
      });
      expect(result.allowed).toBe(true);
      expect(result.applied).toBe(true);
      expect(result.evaluation).toMatchObject({
        used: index,
        limit: 40,
        remaining: 40 - index,
        allowed: true,
      });
    }
    const fortyFirst = await h.service.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_41',
      now: NOW,
    });
    expect(fortyFirst).toMatchObject({
      allowed: false,
      applied: false,
      reasonCode: 'PASS_LIMIT_REACHED',
      evaluation: { used: 40, limit: 40, remaining: 0 },
    });
    // Replaying the 40th ride reference stays allowed/idempotent (no double count).
    const replay = await h.service.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: consumedRefs[39],
      now: NOW,
    });
    expect(replay).toMatchObject({
      allowed: true,
      applied: false,
      replayed: true,
      evaluation: { used: 40, limit: 40, remaining: 0 },
    });
    expect((await h.service.getUsage('comp_a', 'cust_1', { now: NOW })).feeWaivedRidesUsed).toBe(40);

    for (let index = 1; index <= 2; index += 1) {
      const result = await h.service.consumeBenefit({
        companyId: 'comp_a',
        customerId: 'cust_1',
        metric: 'free_cancellation',
        referenceId: `cancel_${index}`,
        now: NOW,
      });
      expect(result.allowed).toBe(true);
    }
    const thirdCancel = await h.service.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'free_cancellation',
      referenceId: 'cancel_3',
      now: NOW,
    });
    expect(thirdCancel).toMatchObject({ allowed: false, reasonCode: 'PASS_LIMIT_REACHED' });
    expect((await h.service.getUsage('comp_a', 'cust_1', { now: NOW })).freeCancellationsUsed).toBe(2);

    // Next IST month gets a fresh 40-ride quota.
    const nextMonth = await h.service.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_jan_1',
      now: NEXT_MONTH,
    });
    expect(nextMonth).toMatchObject({
      allowed: true,
      applied: true,
      evaluation: { istMonthKey: '2027-01', used: 1, remaining: 39 },
    });
  });

  it('requires an active pass, expires due passes, and builds entitlement snapshots honestly', async () => {
    const h = setup();
    // No pass -> not active, default plan limits, consume blocked.
    const none = await h.service.getEntitlementSnapshot('comp_a', 'cust_1', { now: NOW });
    expect(none).toMatchObject({
      active: false,
      status: 'none',
      planId: 'wheelhouse_pass_monthly',
      pricePaise: 9900,
      istMonthKey: '2026-12',
      usage: {
        feeWaivedRidesUsed: 0,
        freeCancellationsUsed: 0,
        rentalCouponsUsed: 0,
        deliveryInsuranceClaimsUsed: 0,
      },
      benefits: {
        feeWaivedRides: { used: 0, limit: 40, remaining: 40, eligible: false },
      },
    });
    const blocked = await h.service.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_1',
      now: NOW,
    });
    expect(blocked).toMatchObject({
      allowed: false,
      applied: false,
      reasonCode: 'RIDE_PASS_NOT_ACTIVE',
    });

    // Active pass -> eligible snapshot + benefit consumption.
    seedPass(h);
    const active = await h.service.getEntitlementSnapshot('comp_a', 'cust_1', { now: NOW });
    expect(active).toMatchObject({
      active: true,
      status: 'active',
      autoRenew: true,
      passId: 'ps_1',
      periodStart: '2026-12-21T07:00:00.000Z',
      periodEnd: '2027-01-21T07:00:00.000Z',
      benefits: {
        feeWaivedRides: { used: 0, limit: 40, remaining: 40, eligible: true },
        freeCancellations: { used: 0, limit: 2, remaining: 2, eligible: true },
        surgeCap: { bps: 12000, active: true },
      },
    });
    const allowed = await h.service.evaluateBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      now: NOW,
    });
    expect(allowed.evaluation).toMatchObject({ allowed: true, used: 0, limit: 40 });

    // Past periodEnd -> expiry persisted and consume blocked.
    h.passes.rows[0].periodEnd = new Date('2026-12-20T07:00:00.000Z');
    const expiredConsume = await h.service.consumeBenefit({
      companyId: 'comp_a',
      customerId: 'cust_1',
      metric: 'fee_waived_ride',
      referenceId: 'rd_after_expiry',
      now: NOW,
    });
    expect(expiredConsume).toMatchObject({
      allowed: false,
      reasonCode: 'RIDE_PASS_NOT_ACTIVE',
    });
    expect(h.passes.rows[0]).toMatchObject({ status: 'expired', isActive: false });
    const expiredSnapshot = await h.service.getEntitlementSnapshot('comp_a', 'cust_1', { now: NOW });
    expect(expiredSnapshot).toMatchObject({
      active: false,
      status: 'expired',
      benefits: { feeWaivedRides: { eligible: false } },
    });
  });

  it('enforces rental coupon > Rs 1,500 and delivery insurance <= Rs 2,000 hooks with replay-safe consumption', async () => {
    const h = setup();
    // No active pass -> both hooks blocked.
    const noPassRental = await h.service.consumeRentalCoupon({
      companyId: 'comp_a',
      customerId: 'cust_1',
      bookingSubtotalPaise: 200000,
      referenceId: 'quote_1',
      now: NOW,
    });
    expect(noPassRental).toMatchObject({ allowed: false, reasonCode: 'RIDE_PASS_NOT_ACTIVE' });
    seedPass(h);

    // Below threshold (Rs 1,500 exactly is not > Rs 1,500).
    const belowMin = await h.service.consumeRentalCoupon({
      companyId: 'comp_a',
      customerId: 'cust_1',
      bookingSubtotalPaise: 150000,
      referenceId: 'quote_below',
      now: NOW,
    });
    expect(belowMin).toMatchObject({
      allowed: false,
      applied: false,
      reasonCode: 'PASS_COUPON_MIN_BOOKING_NOT_MET',
    });

    // Eligible booking consumes once, Rs 100 off.
    const rental = await h.service.consumeRentalCoupon({
      companyId: 'comp_a',
      customerId: 'cust_1',
      bookingSubtotalPaise: 200000,
      referenceId: 'quote_1',
      now: NOW,
    });
    expect(rental).toMatchObject({
      allowed: true,
      applied: true,
      replayed: false,
      evaluation: {
        discountPaise: 10000,
        used: 1,
        limit: 1,
        remaining: 0,
        code: 'WHEELHOUSE_PASS_RENTAL',
      },
      usage: { rentalCouponsUsed: 1 },
    });
    // Replay of the same booking reference stays allowed at the limit.
    const rentalReplay = await h.service.consumeRentalCoupon({
      companyId: 'comp_a',
      customerId: 'cust_1',
      bookingSubtotalPaise: 200000,
      referenceId: 'quote_1',
      now: NOW,
    });
    expect(rentalReplay).toMatchObject({
      allowed: true,
      applied: false,
      replayed: true,
      evaluation: { discountPaise: 10000 },
    });
    expect(h.usages.rows[0].rentalCouponsUsed).toBe(1);
    // A second rental in the same IST month hits the limit.
    const rentalSecond = await h.service.consumeRentalCoupon({
      companyId: 'comp_a',
      customerId: 'cust_1',
      bookingSubtotalPaise: 200000,
      referenceId: 'quote_2',
      now: NOW,
    });
    expect(rentalSecond).toMatchObject({ allowed: false, reasonCode: 'PASS_LIMIT_REACHED' });

    // Delivery insurance hook caps approval at Rs 2,000 and records one claim.
    const insurance = await h.service.consumeDeliveryInsuranceClaim({
      companyId: 'comp_a',
      customerId: 'cust_1',
      claimPaise: 250000,
      referenceId: 'delivery_claim_1',
      now: NOW,
    });
    expect(insurance).toMatchObject({
      allowed: true,
      applied: true,
      replayed: false,
      evaluation: {
        approvedPaise: 200000,
        uncoveredPaise: 50000,
        coverPaise: 200000,
        insuranceActive: false,
        used: 1,
        limit: 1,
        remaining: 0,
      },
      usage: { deliveryInsuranceClaimsUsed: 1 },
    });
    const insuranceReplay = await h.service.consumeDeliveryInsuranceClaim({
      companyId: 'comp_a',
      customerId: 'cust_1',
      claimPaise: 250000,
      referenceId: 'delivery_claim_1',
      now: NOW,
    });
    expect(insuranceReplay).toMatchObject({
      allowed: true,
      applied: false,
      replayed: true,
      evaluation: { approvedPaise: 200000, uncoveredPaise: 50000 },
    });
    const insuranceSecond = await h.service.consumeDeliveryInsuranceClaim({
      companyId: 'comp_a',
      customerId: 'cust_1',
      claimPaise: 100000,
      referenceId: 'delivery_claim_2',
      now: NOW,
    });
    expect(insuranceSecond).toMatchObject({ allowed: false, reasonCode: 'PASS_LIMIT_REACHED' });

    // Surge cap hook: active pass caps > 1.2x, never reports live surge pricing.
    const surge = await h.service.evaluateSurgeCap({
      companyId: 'comp_a',
      customerId: 'cust_1',
      requestedSurgeBps: 15000,
      now: NOW,
    });
    expect(surge.evaluation).toMatchObject({
      passActive: true,
      effectiveSurgeBps: 12000,
      capped: true,
      surgePricingActive: false,
    });
    // Next IST month gets fresh coupons/claims.
    const nextMonthRental = await h.service.consumeRentalCoupon({
      companyId: 'comp_a',
      customerId: 'cust_1',
      bookingSubtotalPaise: 160000,
      referenceId: 'quote_jan_1',
      now: NEXT_MONTH,
    });
    expect(nextMonthRental).toMatchObject({
      allowed: true,
      applied: true,
      evaluation: { istMonthKey: '2027-01', used: 1 },
    });
  });
});
