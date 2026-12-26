import { BadRequestException } from '@nestjs/common';
import {
  KWIQDO_COMPANY_SHARE_BPS,
  computePilotWalletCreditFromSplit,
  computeRideBookingSplit,
  isRideBookingPaymentMode,
  normalizeRideBookingPaymentMode,
  resolveRideBookingSplitFromRide,
} from './ride-booking-split.rules';
import { buildRideFinancialSnapshot } from './ride-financial.rules';
import { buildRideReceipt } from './ride-payment-ux.rules';

describe('Kwiqdo 70/30 booking split rules', () => {
  it('splits a No-Pass booking 30% company online / 70% pilot direct with excess to wallet', () => {
    // Rs 100 fare subtotal + Rs 3 platform fee = Rs 103 total charge; 15% commission Rs 15.
    const split = computeRideBookingSplit({
      bookingPaymentMode: 'split_70_30',
      totalFarePaise: 10_300,
      commissionPaise: 1_500,
      platformFeePaise: 300,
    });
    expect(split).toMatchObject({
      currency: 'INR',
      bookingPaymentMode: 'split_70_30',
      companyShareBps: KWIQDO_COMPANY_SHARE_BPS,
      companyShareTargetPaise: 3_090,
      companyShareMinPaise: 1_800,
      companyCollectPaise: 3_090,
      pilotDirectPaise: 7_210,
      pilotWalletCreditPaise: 1_290,
      companyRetainedPaise: 1_800,
      taxPaise: 0,
    });
    // Allocations reconcile to the locked customer total charge.
    expect(split.companyCollectPaise + split.pilotDirectPaise).toBe(10_300);
    expect(split.pilotDirectPaise + split.pilotWalletCreditPaise).toBe(10_000 - 1_500);
    expect(split.pilotWalletCreditPaise).toBe(3_090 - 1_500 - 300);
    expect(computePilotWalletCreditFromSplit(split)).toBe(1_290);
  });

  it('handles Pass-waived platform fee (fee 0) without changing the split identities', () => {
    const split = computeRideBookingSplit({
      bookingPaymentMode: 'split_70_30',
      totalFarePaise: 10_000,
      commissionPaise: 1_500,
      platformFeePaise: 0,
    });
    expect(split.companyCollectPaise).toBe(3_000);
    expect(split.pilotDirectPaise).toBe(7_000);
    expect(split.pilotWalletCreditPaise).toBe(1_500);
    expect(split.pilotDirectPaise + split.pilotWalletCreditPaise).toBe(8_500);
  });

  it('floors the company share at commission + platform fee and clamps at the total fare', () => {
    const floored = computeRideBookingSplit({
      bookingPaymentMode: 'split_70_30',
      totalFarePaise: 10_000,
      commissionPaise: 4_000,
      platformFeePaise: 300,
    });
    expect(floored.companyCollectPaise).toBe(4_300);
    expect(floored.pilotDirectPaise).toBe(5_700);
    expect(floored.pilotWalletCreditPaise).toBe(0);

    const clamped = computeRideBookingSplit({
      bookingPaymentMode: 'split_70_30',
      totalFarePaise: 10_000,
      commissionPaise: 9_900,
      platformFeePaise: 300,
    });
    expect(clamped.companyShareMinPaise).toBe(10_200);
    expect(clamped.companyCollectPaise).toBe(10_000);
    expect(clamped.pilotDirectPaise).toBe(0);
    expect(clamped.pilotWalletCreditPaise).toBe(0);

    const zero = computeRideBookingSplit({
      bookingPaymentMode: 'split_70_30',
      totalFarePaise: 0,
      commissionPaise: 0,
      platformFeePaise: 0,
    });
    expect(zero.companyCollectPaise).toBe(0);
    expect(zero.pilotDirectPaise).toBe(0);
    expect(zero.pilotWalletCreditPaise).toBe(0);
  });

  it('computes online_100: full fare online, zero direct, net earnings credited to wallet', () => {
    const split = computeRideBookingSplit({
      bookingPaymentMode: 'online_100',
      totalFarePaise: 10_300,
      commissionPaise: 1_500,
      platformFeePaise: 300,
    });
    expect(split).toMatchObject({
      bookingPaymentMode: 'online_100',
      companyCollectPaise: 10_300,
      pilotDirectPaise: 0,
      // Net earnings = fare subtotal - commission (platform fee + tax stay with the company).
      pilotWalletCreditPaise: 8_500,
      companyRetainedPaise: 1_800,
      taxPaise: 0,
      companyShareTargetPaise: 3_090,
      companyShareMinPaise: 1_800,
    });
    expect(split.pilotWalletCreditPaise).toBe(
      split.totalFarePaise - split.commissionPaise - split.platformFeePaise - split.taxPaise,
    );
  });

  it('keeps tax with the company (never in the pilot wallet) while pass-through stays pilot earnings', () => {
    // Rs 100 fare + Rs 3 fee + Rs 5 GST/tax = Rs 108 total charge; 15% commission Rs 15.
    const split = computeRideBookingSplit({
      bookingPaymentMode: 'split_70_30',
      totalFarePaise: 10_800,
      commissionPaise: 1_500,
      platformFeePaise: 300,
      taxPaise: 500,
    });
    expect(split).toMatchObject({
      companyShareTargetPaise: 3_240,
      companyCollectPaise: 3_240,
      pilotDirectPaise: 7_560,
      pilotWalletCreditPaise: 940,
      companyRetainedPaise: 2_300,
      taxPaise: 500,
    });
    expect(split.pilotDirectPaise + split.pilotWalletCreditPaise).toBe(8_500);

    const online = computeRideBookingSplit({
      bookingPaymentMode: 'online_100',
      totalFarePaise: 10_800,
      commissionPaise: 1_500,
      platformFeePaise: 300,
      taxPaise: 500,
    });
    expect(online).toMatchObject({
      companyCollectPaise: 10_800,
      pilotDirectPaise: 0,
      pilotWalletCreditPaise: 8_500,
      companyRetainedPaise: 2_300,
    });

    // Tax + fee + commission exceed the online company share => wallet credit floors at 0.
    const floored = computeRideBookingSplit({
      bookingPaymentMode: 'split_70_30',
      totalFarePaise: 1_000,
      commissionPaise: 150,
      platformFeePaise: 300,
      taxPaise: 600,
    });
    expect(floored.companyCollectPaise).toBe(450);
    expect(floored.pilotWalletCreditPaise).toBe(0);
    expect(floored.companyRetainedPaise).toBe(450);
  });

  it('defaults omitted mode to split_70_30 and validates modes/amounts fail-closed', () => {
    expect(normalizeRideBookingPaymentMode(undefined)).toBe('split_70_30');
    expect(normalizeRideBookingPaymentMode(' ONLINE_100 ')).toBe('online_100');
    expect(isRideBookingPaymentMode('split_70_30')).toBe(true);
    expect(isRideBookingPaymentMode('cash')).toBe(false);
    expect(() => normalizeRideBookingPaymentMode('cash')).toThrow(BadRequestException);

    const defaulted = computeRideBookingSplit({
      totalFarePaise: 10_000,
      commissionPaise: 1_500,
      platformFeePaise: 300,
    });
    expect(defaulted.bookingPaymentMode).toBe('split_70_30');

    const badCommission: any = (() => {
      try {
        computeRideBookingSplit({
          bookingPaymentMode: 'split_70_30',
          totalFarePaise: 1_000,
          commissionPaise: 1_001,
          platformFeePaise: 0,
        });
      } catch (error) {
        return error;
      }
      return null;
    })();
    expect(badCommission).toBeInstanceOf(BadRequestException);
    expect(badCommission.getResponse()).toMatchObject({
      code: 'RIDE_BOOKING_SPLIT_INVALID',
      reasonCode: 'COMMISSION_EXCEEDS_FARE',
    });

    expect(() =>
      computeRideBookingSplit({
        bookingPaymentMode: 'split_70_30',
        totalFarePaise: -1,
        commissionPaise: 0,
        platformFeePaise: 0,
      }),
    ).toThrow(BadRequestException);
  });

  it('resolves split from ride fields, skipping legacy rides without bookingPaymentMode', () => {
    expect(
      resolveRideBookingSplitFromRide(
        { bookingPaymentMode: undefined },
        { totalChargePaise: 10_300, commissionPaise: 1_500, platformFeeChargePaise: 300 },
      ),
    ).toBeNull();

    const split = resolveRideBookingSplitFromRide(
      { bookingPaymentMode: 'split_70_30' },
      { totalChargePaise: 10_300, commissionPaise: 1_500, platformFeeChargePaise: 300 },
    );
    expect(split).toMatchObject({
      companyCollectPaise: 3_090,
      pilotDirectPaise: 7_210,
      pilotWalletCreditPaise: 1_290,
    });
  });

  it('persists split fields on the immutable financial snapshot (pending until paid)', () => {
    const baseRide = {
      rideId: 'rd_split_1',
      companyId: 'comp_a',
      customerId: 'cust_1',
      riderId: 'rider_1',
      vehicleClass: 'CAB_MINI',
      paymentMode: 'online',
      paymentStatus: 'pending',
      bookingPaymentMode: 'split_70_30',
      completedAt: new Date('2026-12-23T07:00:00.000Z'),
      fareSnapshot: {
        baseFarePaise: 10_000,
        fareSubtotalPaise: 10_000,
        platformFeePaise: 300,
        platformFeeChargePaise: 300,
        taxPaise: 0,
        passThroughPaise: 0,
        totalChargePaise: 10_300,
      },
    };
    const pending = buildRideFinancialSnapshot({
      ride: baseRide,
      rideNumberToday: 1,
      completedAt: new Date('2026-12-23T07:00:00.000Z'),
      now: new Date('2026-12-23T07:00:00.000Z'),
      companyId: 'comp_a',
      riderId: 'rider_1',
    });
    expect(pending.commissionPaise).toBe(1_500);
    expect(pending).toMatchObject({
      bookingPaymentMode: 'split_70_30',
      companyCollectPaise: 3_090,
      pilotDirectPaise: 7_210,
      pilotWalletCreditPaise: 1_290,
      companyRetainedPaise: 1_800,
      companyShareStatus: 'pending',
    });

    const paid = buildRideFinancialSnapshot({
      ride: { ...baseRide, paymentStatus: 'paid' },
      rideNumberToday: 1,
      completedAt: new Date('2026-12-23T07:00:00.000Z'),
      now: new Date('2026-12-23T07:00:00.000Z'),
      companyId: 'comp_a',
      riderId: 'rider_1',
    });
    expect(paid).toMatchObject({
      companyShareStatus: 'confirmed',
      pilotWalletCreditPaise: 1_290,
    });

    const online = buildRideFinancialSnapshot({
      ride: { ...baseRide, bookingPaymentMode: 'online_100', paymentStatus: 'paid' },
      rideNumberToday: 1,
      completedAt: new Date('2026-12-23T07:00:00.000Z'),
      now: new Date('2026-12-23T07:00:00.000Z'),
      companyId: 'comp_a',
      riderId: 'rider_1',
    });
    expect(online).toMatchObject({
      bookingPaymentMode: 'online_100',
      companyCollectPaise: 10_300,
      pilotDirectPaise: 0,
      pilotWalletCreditPaise: 8_500,
      companyRetainedPaise: 1_800,
      companyShareStatus: 'confirmed',
    });

    const withTax = buildRideFinancialSnapshot({
      ride: {
        ...baseRide,
        paymentStatus: 'paid',
        fareSnapshot: { ...baseRide.fareSnapshot, taxPaise: 500, totalChargePaise: 10_800 },
      },
      rideNumberToday: 1,
      completedAt: new Date('2026-12-23T07:00:00.000Z'),
      now: new Date('2026-12-23T07:00:00.000Z'),
      companyId: 'comp_a',
      riderId: 'rider_1',
    });
    expect(withTax).toMatchObject({
      totalChargePaise: 10_800,
      taxPaise: 500,
      companyCollectPaise: 3_240,
      pilotDirectPaise: 7_560,
      pilotWalletCreditPaise: 940,
      companyRetainedPaise: 2_300,
    });

    const legacy = buildRideFinancialSnapshot({
      ride: { ...baseRide, bookingPaymentMode: undefined },
      rideNumberToday: 1,
      completedAt: new Date('2026-12-23T07:00:00.000Z'),
      now: new Date('2026-12-23T07:00:00.000Z'),
      companyId: 'comp_a',
      riderId: 'rider_1',
    });
    expect(legacy.bookingPaymentMode).toBeUndefined();
    expect(legacy.pilotWalletCreditPaise).toBeUndefined();
  });

  it('includes the split breakdown on customer receipts (and omits it for legacy rides)', () => {
    const receipt = buildRideReceipt({
      companyId: 'comp_a',
      ride: {
        rideId: 'rd_receipt_split',
        status: 'completed',
        paymentMode: 'online',
        paymentStatus: 'paid',
        bookingPaymentMode: 'split_70_30',
        lockedFarePaise: 10_300,
        amountDuePaise: 10_300,
        amountPaidPaise: 3_090,
        customerId: 'cust_1',
        assignment: { riderId: 'rider_1' },
        fareBreakdown: { totalChargePaise: 10_300, platformFeeChargePaise: 300 },
        splitSnapshot: {
          bookingPaymentMode: 'split_70_30',
          totalFarePaise: 10_300,
          commissionPaise: 1_500,
          platformFeePaise: 300,
          companyCollectPaise: 3_090,
          pilotDirectPaise: 7_210,
          pilotWalletCreditPaise: 1_290,
          taxPaise: 0,
        },
      },
      financial: {
        rideId: 'rd_receipt_split',
        bookingPaymentMode: 'split_70_30',
        paymentMode: 'online',
        paymentStatus: 'paid',
        totalChargePaise: 10_300,
        commissionBasePaise: 10_000,
        commissionPaise: 1_500,
        platformFeeChargePaise: 300,
        taxPaise: 0,
        companyCollectPaise: 3_090,
        pilotDirectPaise: 7_210,
        pilotWalletCreditPaise: 1_290,
        companyRetainedPaise: 1_800,
        companyShareStatus: 'confirmed',
        paidAt: new Date('2026-12-23T07:00:00.000Z'),
      },
      now: new Date('2026-12-23T07:05:00.000Z'),
    });
    expect(receipt).toMatchObject({
      bookingPaymentMode: 'split_70_30',
      split: {
        currency: 'INR',
        bookingPaymentMode: 'split_70_30',
        totalFarePaise: 10_300,
        commissionPaise: 1_500,
        platformFeePaise: 300,
        taxPaise: 0,
        companyCollectPaise: 3_090,
        pilotDirectPaise: 7_210,
        pilotWalletCreditPaise: 1_290,
        companyRetainedPaise: 1_800,
        companyShareStatus: 'confirmed',
      },
    });

    const legacyReceipt = buildRideReceipt({
      companyId: 'comp_a',
      ride: {
        rideId: 'rd_receipt_legacy',
        status: 'completed',
        paymentMode: 'online',
        paymentStatus: 'paid',
        lockedFarePaise: 7_400,
        assignment: { riderId: 'rider_1' },
      },
      financial: null,
      now: new Date('2026-12-23T07:05:00.000Z'),
    });
    expect(legacyReceipt.bookingPaymentMode).toBeUndefined();
    expect(legacyReceipt.split).toBeUndefined();
  });
});
