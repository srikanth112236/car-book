import { BadRequestException } from '@nestjs/common';
import { computeCommissionBasePaise, computeCustomerChargePaise, computeRideCommission } from '../contracts/ride-money.rules';
import { RIDE_RATE_CARD_TIER_PRESETS } from '../ratecards/ride-ratecard-presets';
import {
  applyBpsHalfUp,
  calculateRideFare,
  isNightAtIST,
  roundHalfUpPaise,
  type RideFareRateCard,
} from './ride-fare.rules';

const CARD: RideFareRateCard = {
  baseFarePaise: 2000,
  includedKm: 2,
  perKmPaise: 900,
  perMinPaise: 100,
  minFarePaise: 2500,
  nightWindow: { start: '22:00', end: '05:00' },
  nightMultiplierBps: 12500,
  waitingFreeMinutes: 5,
  waitingPerMinPaise: 150,
  freePickupKm: 2,
  pickupPerKmPaise: 300,
  platformFeePaise: 300,
  taxPct: 0,
};

const NOON_IST = '2026-12-20T06:30:00.000Z'; // 12:00 IST

describe('local rides pure fare engine (Phase 1.3)', () => {
  it('computes a transparent daytime breakdown with defaults and integer paise', () => {
    const result = calculateRideFare({ rateCard: CARD, roadKm: 6, durationMin: 10, at: NOON_IST });
    expect(result.fare).toEqual({
      baseFarePaise: 2000,
      distanceFarePaise: 3600,
      timeFarePaise: 1000,
      nightFarePaise: 0,
      waitingFarePaise: 0,
      pickupCompensationPaise: 0,
      extraStopFarePaise: 0,
      fareSubtotalPaise: 6600,
      platformFeePaise: 300,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      passThroughPaise: 0,
      totalChargePaise: 6900,
      currency: 'INR',
    });
    expect(result.commissionBasePaise).toBe(6600);
    expect(result.applied).toEqual({
      roadKm: 6,
      includedKm: 2,
      chargeableKm: 4,
      durationMin: 10,
      inNightWindow: false,
      nightApplied: false,
      nightMultiplierBps: 12500,
      waitingMinutes: 0,
      waitingFreeMinutes: 5,
      waitingBillableMinutes: 0,
      pickupRoadKm: 0,
      freePickupKm: 2,
      pickupChargeableKm: 0,
      platformFeeWaived: false,
      taxPct: 0,
    });
    for (const [key, value] of Object.entries(result.fare)) {
      if (key === 'currency') continue;
      expect(Number.isInteger(value)).toBe(true);
      expect(value as number).toBeGreaterThanOrEqual(0);
    }
  });

  it('applies minimum-fare top-up inside base line so line items sum to subtotal', () => {
    const card: RideFareRateCard = {
      baseFarePaise: 1000,
      includedKm: 2,
      perKmPaise: 100,
      perMinPaise: 0,
      minFarePaise: 2500,
      platformFeePaise: 300,
    };
    const result = calculateRideFare({ rateCard: card, roadKm: 1, durationMin: 0, at: NOON_IST });
    expect(result.fare.baseFarePaise).toBe(2500); // 1000 base + 1500 top-up
    expect(result.fare.distanceFarePaise).toBe(0);
    expect(result.fare.fareSubtotalPaise).toBe(2500);
    expect(result.fare.totalChargePaise).toBe(2800);
    expect(result.applied.chargeableKm).toBe(0);
  });

  it('applies night multiplier only inside the IST night window (half-open, overnight wrap)', () => {
    const card: RideFareRateCard = {
      baseFarePaise: 2000,
      includedKm: 2,
      perKmPaise: 1000,
      perMinPaise: 0,
      minFarePaise: 2000,
      nightWindow: { start: '22:00', end: '05:00' },
      nightMultiplierBps: 12500,
      platformFeePaise: 0,
    };
    const nightResult = calculateRideFare({ rateCard: card, roadKm: 5, durationMin: 0, at: '2026-12-20T16:30:00.000Z' }); // 22:00 IST
    expect(nightResult.fare.distanceFarePaise).toBe(3000);
    expect(nightResult.fare.nightFarePaise).toBe(1250); // 25% of 5000
    expect(nightResult.fare.fareSubtotalPaise).toBe(6250);
    expect(nightResult.applied).toMatchObject({ inNightWindow: true, nightApplied: true });

    const justBefore = calculateRideFare({ rateCard: card, roadKm: 5, durationMin: 0, at: '2026-12-20T16:29:59.000Z' }); // 21:59:59 IST
    expect(justBefore.fare.nightFarePaise).toBe(0);
    expect(justBefore.fare.fareSubtotalPaise).toBe(5000);

    const atEndExclusive = calculateRideFare({ rateCard: card, roadKm: 5, durationMin: 0, at: '2026-12-19T23:30:00.000Z' }); // 05:00 IST
    expect(atEndExclusive.fare.nightFarePaise).toBe(0);
    const beforeEnd = calculateRideFare({ rateCard: card, roadKm: 5, durationMin: 0, at: '2026-12-19T23:29:59.000Z' }); // 04:59:59 IST
    expect(beforeEnd.fare.nightFarePaise).toBe(1250);

    expect(isNightAtIST(new Date('2026-12-20T04:00:00.000Z'), { start: '09:00', end: '10:00' })).toBe(true); // 09:30 IST
    expect(isNightAtIST(new Date('2026-12-20T04:30:00.000Z'), { start: '09:00', end: '10:00' })).toBe(false); // 10:00 IST
  });

  it('adds verified waiting after grace, dead-mile pickup compensation and extra stops to commission base', () => {
    const result = calculateRideFare({
      rateCard: CARD,
      roadKm: 2,
      durationMin: 0,
      waitingMinutes: 8,
      waitingArrivalVerified: true,
      pickupRoadKm: 4.5,
      extraStopFarePaise: 500,
      at: NOON_IST,
    });
    expect(result.fare.waitingFarePaise).toBe(450); // (8-5) * 150
    expect(result.fare.pickupCompensationPaise).toBe(750); // (4.5-2) * 300
    expect(result.fare.extraStopFarePaise).toBe(500);
    expect(result.fare.baseFarePaise).toBe(2500); // min-fare top-up from 2000
    expect(result.fare.fareSubtotalPaise).toBe(4200);
    expect(result.commissionBasePaise).toBe(4200);
    expect(result.applied).toMatchObject({ waitingBillableMinutes: 3, pickupChargeableKm: 2.5 });

    const withinGrace = calculateRideFare({
      rateCard: CARD,
      roadKm: 2,
      durationMin: 0,
      waitingMinutes: 5,
      waitingArrivalVerified: true,
      at: NOON_IST,
    });
    expect(withinGrace.fare.waitingFarePaise).toBe(0);

    expect(() =>
      calculateRideFare({ rateCard: CARD, roadKm: 2, durationMin: 0, waitingMinutes: 1, at: NOON_IST }),
    ).toThrow(BadRequestException);
    try {
      calculateRideFare({ rateCard: CARD, roadKm: 2, durationMin: 0, waitingMinutes: 1, at: NOON_IST });
    } catch (error) {
      expect((error as BadRequestException).getResponse()).toMatchObject({ code: 'RIDE_WAITING_NOT_VERIFIED' });
    }
  });

  it('applies pass platform-fee waiver, taxes the fare subtotal and keeps toll pass-through outside the tax base', () => {
    const card: RideFareRateCard = { ...CARD, baseFarePaise: 2000, includedKm: 2, perKmPaise: 900, perMinPaise: 0, minFarePaise: 2000, taxPct: 5 };
    const taxed = calculateRideFare({
      rateCard: card,
      roadKm: 5,
      durationMin: 0,
      tollsPassThroughPaise: 4000,
      at: NOON_IST,
    });
    expect(taxed.fare.fareSubtotalPaise).toBe(4700);
    expect(taxed.fare.taxPaise).toBe(235); // 5% of 4700, excludes platform fee + tolls
    expect(taxed.fare.platformFeeChargePaise).toBe(300);
    expect(taxed.fare.passThroughPaise).toBe(4000);
    expect(taxed.fare.totalChargePaise).toBe(9235);

    const waived = calculateRideFare({
      rateCard: card,
      roadKm: 5,
      durationMin: 0,
      tollsPassThroughPaise: 4000,
      platformFeeWaived: true,
      at: NOON_IST,
    });
    expect(waived.fare.platformFeePaise).toBe(300);
    expect(waived.fare.platformFeeChargePaise).toBe(0);
    expect(waived.fare.totalChargePaise).toBe(8935);
    expect(waived.fare.fareSubtotalPaise).toBe(taxed.fare.fareSubtotalPaise);
    expect(waived.commissionBasePaise).toBe(taxed.commissionBasePaise);
  });

  it('integrates Tier-1 BIKE preset end-to-end with commission calculation', () => {
    const result = calculateRideFare({
      rateCard: RIDE_RATE_CARD_TIER_PRESETS.tier_1.BIKE,
      roadKm: 5,
      durationMin: 12,
      pickupRoadKm: 3.5,
      waitingMinutes: 7,
      waitingArrivalVerified: true,
      at: '2026-12-20T17:30:00.000Z', // 23:00 IST
    });
    expect(result.fare).toMatchObject({
      baseFarePaise: 2000,
      distanceFarePaise: 2700,
      timeFarePaise: 1200,
      nightFarePaise: 1475,
      waitingFarePaise: 200,
      pickupCompensationPaise: 450,
      fareSubtotalPaise: 8025,
      platformFeeChargePaise: 300,
      taxPaise: 0,
      totalChargePaise: 8325,
    });
    const commission = computeRideCommission({ rideNumberToday: 1, commissionBasePaise: result.commissionBasePaise });
    expect(commission.commissionPaise).toBe(1204);
    expect(commission.riderFareNetPaise).toBe(6821);
  });

  it('rounds half-up to integer paise and rejects every invalid input', () => {
    expect(roundHalfUpPaise(10.5)).toBe(11);
    expect(roundHalfUpPaise(10.4999)).toBe(10);
    expect(roundHalfUpPaise(0)).toBe(0);
    expect(applyBpsHalfUp(5900, 2500)).toBe(1475);
    expect(applyBpsHalfUp(333, 1500)).toBe(50);
    expect(() => roundHalfUpPaise(-1)).toThrow(BadRequestException);
    expect(() => applyBpsHalfUp(100, 100001)).toThrow(BadRequestException);

    const roundingCard: RideFareRateCard = {
      baseFarePaise: 0,
      includedKm: 0,
      perKmPaise: 333,
      perMinPaise: 101,
      minFarePaise: 0,
      platformFeePaise: 0,
    };
    const rounded = calculateRideFare({ rateCard: roundingCard, roadKm: 2.5, durationMin: 1.5, at: NOON_IST });
    expect(rounded.fare.distanceFarePaise).toBe(833); // 832.5 -> 833
    expect(rounded.fare.timeFarePaise).toBe(152); // 151.5 -> 152

    const invalidCards: Array<Partial<RideFareRateCard> & Record<string, any>> = [
      { baseFarePaise: 10.5, perKmPaise: 1, minFarePaise: 0 },
      { baseFarePaise: -1, perKmPaise: 1, minFarePaise: 0 },
      { baseFarePaise: 100, perKmPaise: -1, minFarePaise: 0 },
      { baseFarePaise: 100, perKmPaise: 1, minFarePaise: 0, perMinPaise: 1.5 },
      { baseFarePaise: 100, perKmPaise: 1, minFarePaise: 0, nightMultiplierBps: 9999 },
      { baseFarePaise: 100, perKmPaise: 1, minFarePaise: 0, nightWindow: { start: '24:00', end: '05:00' } },
      { baseFarePaise: 100, perKmPaise: 1, minFarePaise: 0, nightWindow: { start: '22:00', end: '22:00' } },
      { baseFarePaise: 100, perKmPaise: 1, minFarePaise: 0, taxPct: 101 },
      { baseFarePaise: 100, perKmPaise: 1, minFarePaise: 0, platformFeePaise: 1.5 },
    ];
    for (const card of invalidCards) {
      expect(() => calculateRideFare({ rateCard: card as RideFareRateCard, roadKm: 1, durationMin: 0, at: NOON_IST })).toThrow(
        BadRequestException,
      );
    }
    const invalidInputs: Array<Record<string, any>> = [
      { roadKm: -1 },
      { roadKm: Number.NaN },
      { durationMin: -1 },
      { pickupRoadKm: -1 },
      { tollsPassThroughPaise: -1 },
      { tollsPassThroughPaise: 10.5 },
      { extraStopFarePaise: -1 },
      { waitingMinutes: -1, waitingArrivalVerified: true },
      { at: 'not-a-date' },
    ];
    for (const overrides of invalidInputs) {
      expect(() =>
        calculateRideFare({ rateCard: CARD, roadKm: 2, durationMin: 1, at: NOON_IST, ...overrides } as any),
      ).toThrow(BadRequestException);
    }
  });

  it('holds invariants across 500 seeded randomized fare scenarios', () => {
    let state = 0x12345678;
    const rand = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000;
    };
    const intBetween = (min: number, max: number) => min + Math.floor(rand() * (max - min + 1));

    for (let i = 0; i < 500; i += 1) {
      const card: RideFareRateCard = {
        baseFarePaise: intBetween(0, 20_000),
        includedKm: intBetween(0, 5),
        perKmPaise: intBetween(0, 5000),
        perMinPaise: intBetween(0, 500),
        minFarePaise: intBetween(0, 50_000),
        nightWindow: { start: '22:00', end: '05:00' },
        nightMultiplierBps: 10_000 + intBetween(0, 10) * 500,
        waitingFreeMinutes: intBetween(0, 10),
        waitingPerMinPaise: intBetween(0, 500),
        freePickupKm: intBetween(0, 5),
        pickupPerKmPaise: intBetween(0, 1000),
        platformFeePaise: intBetween(0, 1000),
        taxPct: intBetween(0, 18),
      };
      const waitingMinutes = intBetween(0, 20);
      const at = new Date(Date.UTC(2026, 11, intBetween(1, 28), intBetween(0, 23), intBetween(0, 59)));
      const result = calculateRideFare({
        rateCard: card,
        roadKm: intBetween(0, 80) + intBetween(0, 9) / 10,
        durationMin: intBetween(0, 180) + intBetween(0, 9) / 10,
        pickupRoadKm: intBetween(0, 20) + intBetween(0, 9) / 10,
        waitingMinutes,
        waitingArrivalVerified: waitingMinutes === 0 ? false : true,
        extraStopFarePaise: intBetween(0, 2000),
        tollsPassThroughPaise: intBetween(0, 5000),
        platformFeeWaived: rand() < 0.3,
        at,
      });
      const { fare } = result;
      for (const [key, value] of Object.entries(fare)) {
        if (key === 'currency') continue;
        expect(Number.isInteger(value)).toBe(true);
        expect(value as number).toBeGreaterThanOrEqual(0);
      }
      expect(fare.currency).toBe('INR');
      expect(fare.fareSubtotalPaise).toBe(
        computeCommissionBasePaise({
          baseFarePaise: fare.baseFarePaise,
          distanceFarePaise: fare.distanceFarePaise,
          timeFarePaise: fare.timeFarePaise,
          nightFarePaise: fare.nightFarePaise,
          waitingFarePaise: fare.waitingFarePaise,
          pickupCompensationPaise: fare.pickupCompensationPaise,
          extraStopFarePaise: fare.extraStopFarePaise,
        }),
      );
      expect(result.commissionBasePaise).toBe(fare.fareSubtotalPaise);
      expect(fare.fareSubtotalPaise).toBeGreaterThanOrEqual(card.minFarePaise as number);
      expect(fare.platformFeeChargePaise).toBe(result.applied.platformFeeWaived ? 0 : fare.platformFeePaise);
      expect(fare.totalChargePaise).toBe(
        fare.fareSubtotalPaise + fare.platformFeeChargePaise + fare.taxPaise + fare.passThroughPaise,
      );
      expect(
        computeCustomerChargePaise({
          fareSubtotalPaise: fare.fareSubtotalPaise,
          platformFeePaise: fare.platformFeePaise,
          platformFeeWaived: result.applied.platformFeeWaived,
          taxPaise: fare.taxPaise,
          passThroughPaise: fare.passThroughPaise,
        }).totalChargePaise,
      ).toBe(fare.totalChargePaise);
      if (!result.applied.inNightWindow || card.nightMultiplierBps === 10000) {
        expect(fare.nightFarePaise).toBe(0);
      }
    }
  });
});
