import { BadRequestException } from '@nestjs/common';
import {
  RIDE_FINANCIAL_SNAPSHOT_INVALID,
  buildRideFinancialSnapshot,
  isOnlineRidePaymentMode,
  resolveRideFinancialCompletedAt,
  resolveRideFinancialPaymentMode,
} from './ride-financial.rules';

const NOW = new Date('2026-12-20T07:00:00.000Z'); // 12:30 IST

function ride(overrides: Record<string, any> = {}) {
  return {
    rideId: 'rd_1',
    companyId: 'comp_a',
    customerId: 'cust_1',
    zoneId: 'zone_a',
    vehicleClass: 'CAB_MINI',
    paymentMode: 'online',
    paymentStatus: 'paid',
    amountPaidPaise: 7400,
    payment: { paymentReference: 'pay_ref_1', paidAt: NOW.toISOString() },
    rateCardId: 'rc_1',
    rateCardVersion: 2,
    rateCardSnapshot: { rateCardId: 'rc_1', version: 2 },
    appliedSnapshot: { roadKm: 6 },
    waiting: { status: 'stopped', billableMinutes: 2, billablePaise: 200 },
    passApplied: false,
    assignment: { riderId: 'rider_1', vehicleId: 'veh_1' },
    completedAt: NOW,
    fareSnapshot: {
      baseFarePaise: 2000,
      distanceFarePaise: 3600,
      timeFarePaise: 1000,
      nightFarePaise: 0,
      waitingFarePaise: 200,
      pickupCompensationPaise: 300,
      extraStopFarePaise: 0,
      fareSubtotalPaise: 7100,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      totalChargePaise: 7400,
      currency: 'INR',
    },
    ...overrides,
  };
}

function errorResponse(fn: () => any): any {
  try {
    fn();
  } catch (error: any) {
    return error?.getResponse?.() ?? {};
  }
  return null;
}

describe('ride financial rules (Phase 3.1)', () => {
  it('builds the immutable snapshot from the locked fare snapshot with commission base + locked slab rate', () => {
    const snapshot = buildRideFinancialSnapshot({ ride: ride(), rideNumberToday: 1, completedAt: NOW });
    expect(snapshot).toMatchObject({
      rideId: 'rd_1',
      companyId: 'comp_a',
      customerId: 'cust_1',
      riderId: 'rider_1',
      vehicleId: 'veh_1',
      zoneId: 'zone_a',
      vehicleClass: 'CAB_MINI',
      currency: 'INR',
      completedAt: NOW,
      istDayKey: '2026-12-20',
      rideNumberToday: 1,
      slabNumber: 1,
      rateBps: 1500,
      ratePercent: 15,
      rateLocked: true,
      commissionSlab: { number: 1, slab: 1, fromRide: 1, toRide: 4, rateBps: 1500 },
      baseFarePaise: 2000,
      distanceFarePaise: 3600,
      timeFarePaise: 1000,
      nightFarePaise: 0,
      waitingFarePaise: 200,
      pickupCompensationPaise: 300,
      extraStopFarePaise: 0,
      fareSubtotalPaise: 7100,
      commissionBasePaise: 7100,
      commissionPaise: 1065,
      riderFareNetPaise: 6035,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      totalChargePaise: 7400,
      passApplied: false,
      platformFeeWaived: false,
      paymentMode: 'online',
      paymentStatus: 'paid',
      amountDuePaise: 7400,
      amountPaidPaise: 7400,
      paidAt: NOW,
      paymentReference: 'pay_ref_1',
      rateCardId: 'rc_1',
      rateCardVersion: 2,
      rateCardSnapshot: { rateCardId: 'rc_1', version: 2 },
      appliedSnapshot: { roadKm: 6 },
      waitingSnapshot: { status: 'stopped', billableMinutes: 2, billablePaise: 200 },
    });
    expect(snapshot.fareSnapshot.fareSubtotalPaise).toBe(7100);
    expect(snapshot.commissionResult).toMatchObject({
      rideNumberToday: 1,
      slabNumber: 1,
      rateBps: 1500,
      commissionBasePaise: 7100,
      commissionPaise: 1065,
      riderFareNetPaise: 6035,
    });
  });

  it('locks tuned vehicle-specific marginal slab rates (Cab 1-4/5-8/9+)', () => {
    const slabFor = (rideNumberToday: number, overrides: Record<string, any> = {}) =>
      buildRideFinancialSnapshot({ ride: ride(overrides), rideNumberToday, completedAt: NOW });
    expect(slabFor(4)).toMatchObject({ slabNumber: 1, rateBps: 1500, commissionPaise: 1065, riderFareNetPaise: 6035 });
    expect(slabFor(5)).toMatchObject({ slabNumber: 2, rateBps: 1200, commissionPaise: 852, riderFareNetPaise: 6248 });
    expect(slabFor(8)).toMatchObject({ slabNumber: 2, rateBps: 1200, commissionPaise: 852 });
    expect(slabFor(9)).toMatchObject({ slabNumber: 3, rateBps: 1000, commissionPaise: 710, riderFareNetPaise: 6390 });
    // Bike 1-10 / 11-16 / 17+ and Auto 1-7 / 8-11 / 12+ (15% -> 12% -> 10%)
    expect(slabFor(10, { vehicleClass: 'SCOOTY' })).toMatchObject({ slabNumber: 1, rateBps: 1500 });
    expect(slabFor(11, { vehicleClass: 'SCOOTY' })).toMatchObject({ slabNumber: 2, rateBps: 1200 });
    expect(slabFor(17, { vehicleClass: 'BIKE' })).toMatchObject({ slabNumber: 3, rateBps: 1000 });
    expect(slabFor(7, { vehicleClass: 'AUTO' })).toMatchObject({ slabNumber: 1, rateBps: 1500 });
    expect(slabFor(8, { vehicleClass: 'AUTO' })).toMatchObject({ slabNumber: 2, rateBps: 1200 });
    expect(slabFor(12, { vehicleClass: 'AUTO' })).toMatchObject({ slabNumber: 3, rateBps: 1000 });
    expect(() => slabFor(0)).toThrow();
    expect(() => slabFor(1.5)).toThrow();
  });

  it('derives the IST calendar day key around the UTC+05:30 midnight boundary', () => {
    const beforeMidnight = buildRideFinancialSnapshot({
      ride: ride(),
      rideNumberToday: 1,
      completedAt: new Date('2026-12-20T18:29:59.000Z'), // 23:59:59 IST Dec 20
    });
    const afterMidnight = buildRideFinancialSnapshot({
      ride: ride(),
      rideNumberToday: 1,
      completedAt: new Date('2026-12-20T18:30:01.000Z'), // 00:00:01 IST Dec 21
    });
    expect(beforeMidnight.istDayKey).toBe('2026-12-20');
    expect(afterMidnight.istDayKey).toBe('2026-12-21');
    expect(
      resolveRideFinancialCompletedAt({ completedAt: undefined }, '2026-12-20T18:30:00.000Z', NOW).toISOString(),
    ).toBe('2026-12-20T18:30:00.000Z');
    expect(resolveRideFinancialCompletedAt({ completedAt: NOW }, undefined, NOW)).toEqual(NOW);
    expect(() => resolveRideFinancialCompletedAt({}, 'not-a-date', NOW)).toThrow(BadRequestException);
  });

  it('validates waived platform fee, pass-through/tax and rejects inconsistent or invalid snapshots', () => {
    const waived = buildRideFinancialSnapshot({
      ride: ride({
        passApplied: true,
        fareSnapshot: {
          baseFarePaise: 2000,
          distanceFarePaise: 3600,
          timeFarePaise: 1000,
          nightFarePaise: 0,
          waitingFarePaise: 0,
          pickupCompensationPaise: 0,
          extraStopFarePaise: 0,
          fareSubtotalPaise: 6600,
          platformFeePaise: 300,
          platformFeeChargePaise: 0,
          taxPaise: 330,
          passThroughPaise: 50,
          totalChargePaise: 6980,
        },
        amountPaidPaise: 6980,
      }),
      rideNumberToday: 1,
      completedAt: NOW,
    });
    expect(waived).toMatchObject({
      commissionBasePaise: 6600,
      commissionPaise: 990,
      riderFareNetPaise: 5610,
      platformFeePaise: 300,
      platformFeeChargePaise: 0,
      platformFeeWaived: true,
      passApplied: true,
      taxPaise: 330,
      passThroughPaise: 50,
      totalChargePaise: 6980,
    });

    const mismatchSubtotal = errorResponse(() =>
      buildRideFinancialSnapshot({
        ride: ride({
          fareSnapshot: { ...ride().fareSnapshot, fareSubtotalPaise: 9999 },
        }),
        rideNumberToday: 1,
        completedAt: NOW,
      }),
    );
    expect(mismatchSubtotal).toMatchObject({ code: RIDE_FINANCIAL_SNAPSHOT_INVALID });

    const mismatchTotal = errorResponse(() =>
      buildRideFinancialSnapshot({
        ride: ride({ fareSnapshot: { ...ride().fareSnapshot, totalChargePaise: 1 } }),
        rideNumberToday: 1,
        completedAt: NOW,
      }),
    );
    expect(mismatchTotal).toMatchObject({ code: RIDE_FINANCIAL_SNAPSHOT_INVALID });

    const mismatchFee = errorResponse(() =>
      buildRideFinancialSnapshot({
        ride: ride({ fareSnapshot: { ...ride().fareSnapshot, platformFeeChargePaise: 100 } }),
        rideNumberToday: 1,
        completedAt: NOW,
      }),
    );
    expect(mismatchFee).toMatchObject({ code: RIDE_FINANCIAL_SNAPSHOT_INVALID });

    const negative = errorResponse(() =>
      buildRideFinancialSnapshot({
        ride: ride({ fareSnapshot: { ...ride().fareSnapshot, baseFarePaise: -1 } }),
        rideNumberToday: 1,
        completedAt: NOW,
      }),
    );
    expect(negative).toMatchObject({ code: RIDE_FINANCIAL_SNAPSHOT_INVALID });

    const float = errorResponse(() =>
      buildRideFinancialSnapshot({
        ride: ride({ fareSnapshot: { ...ride().fareSnapshot, taxPaise: 1.5 } }),
        rideNumberToday: 1,
        completedAt: NOW,
      }),
    );
    expect(float).toMatchObject({ code: RIDE_FINANCIAL_SNAPSHOT_INVALID });

    expect(
      errorResponse(() => buildRideFinancialSnapshot({ ride: ride({ companyId: '' }), rideNumberToday: 1 })),
    ).toMatchObject({ code: RIDE_FINANCIAL_SNAPSHOT_INVALID });
    expect(
      errorResponse(() =>
        buildRideFinancialSnapshot({
          ride: ride({ assignment: {}, riderId: undefined }),
          rideNumberToday: 1,
          completedAt: NOW,
        }),
      ),
    ).toMatchObject({ code: RIDE_FINANCIAL_SNAPSHOT_INVALID });
    expect(
      errorResponse(() =>
        buildRideFinancialSnapshot({
          ride: ride({ paymentMode: 'bitcoin' }),
          rideNumberToday: 1,
          completedAt: NOW,
        }),
      ),
    ).toMatchObject({ code: RIDE_FINANCIAL_SNAPSHOT_INVALID });
    expect(
      errorResponse(() =>
        buildRideFinancialSnapshot({
          ride: ride({ paymentStatus: 'weird' }),
          rideNumberToday: 1,
          completedAt: NOW,
        }),
      ),
    ).toMatchObject({ code: RIDE_FINANCIAL_SNAPSHOT_INVALID });
    expect(errorResponse(() => buildRideFinancialSnapshot(null as any))).toMatchObject({
      code: RIDE_FINANCIAL_SNAPSHOT_INVALID,
    });
  });

  it('supports fareSubtotal-only snapshots and payment mode helpers', () => {
    const snapshot = buildRideFinancialSnapshot({
      ride: ride({
        paymentMode: 'cash',
        amountPaidPaise: 0,
        fareSnapshot: {
          fareSubtotalPaise: 5000,
          platformFeePaise: 300,
          platformFeeChargePaise: 300,
          totalChargePaise: 5300,
        },
      }),
      rideNumberToday: 3,
      completedAt: NOW,
    });
    expect(snapshot).toMatchObject({
      baseFarePaise: 5000,
      commissionBasePaise: 5000,
      commissionPaise: 750,
      riderFareNetPaise: 4250,
      totalChargePaise: 5300,
      paymentMode: 'cash',
    });
    expect(resolveRideFinancialPaymentMode(ride(), 'company_qr')).toBe('company_qr');
    expect(resolveRideFinancialPaymentMode(ride({ paymentMode: 'cash' }))).toBe('cash');
    expect(isOnlineRidePaymentMode('online')).toBe(true);
    expect(isOnlineRidePaymentMode('company_qr')).toBe(true);
    expect(isOnlineRidePaymentMode('cash')).toBe(false);
  });
});
