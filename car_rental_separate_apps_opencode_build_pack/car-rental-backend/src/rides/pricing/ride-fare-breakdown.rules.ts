/**
 * Tuned Kwiqdo transparent customer fare-breakdown builder (pure, no I/O).
 *
 * Produces the structured `fareBreakdown` object attached to fare estimates,
 * active/completed ride views and receipts:
 *  - base fare + per-km distance slab breakdown + other driver fare lines;
 *  - instant ride discount applied + monthly cap used/remaining (Rs 149 no
 *    Pass / Rs 349 with Pass);
 *  - Rs 3 platform fee (or waived for active Pass) with explicit disclosure;
 *  - commission slab disclosure when provided by the finance path;
 *  - payment channel (online vs cash/UPI-direct) + 30% infra reserve split.
 *
 * All amounts are non-negative integer paise. Top-level fare fields are kept
 * for backward compatibility with existing receipts/views.
 */

import {
  KWIQDO_INFRA_RESERVE_BPS,
  KWIQDO_RULES_DISCLOSURE,
  computeKwiqdoReserveSplit,
  kwiqdoCommissionSlabsForVehicle,
  kwiqdoMilestonesForVehicle,
  kwiqdoMonthlyDiscountCapPaise,
  kwiqdoPlatformFeePaiseForVehicle,
  resolveKwiqdoPaymentChannel,
  resolveKwiqdoVehicleCategoryOrDefault,
  type KwiqdoCommissionSlab,
} from './ride-kwiqdo.rules';

export interface BuildKwiqdoFareBreakdownInput {
  fare?: Record<string, any> | null;
  vehicleClass?: unknown;
  distanceKm?: unknown;
  durationMin?: unknown;
  applied?: Record<string, any> | null;
  rateCard?: Record<string, any> | null;
  passActive?: boolean;
  platformFeeWaived?: boolean;
  discountAppliedPaise?: unknown;
  discountRuleLabel?: unknown;
  discountMonthlyCapPaise?: unknown;
  discountMonthlyUsedPaise?: unknown;
  discountMonthlyRemainingPaise?: unknown;
  paymentMode?: unknown;
  totalChargePaise?: unknown;
  commission?: {
    slabNumber?: number;
    rateBps?: number;
    ratePercent?: number;
    commissionBasePaise?: number;
    commissionPaise?: number;
    riderFareNetPaise?: number;
  } | null;
}

function paise(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.trunc(num) : 0;
}

function num(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function buildKwiqdoFareBreakdown(input: BuildKwiqdoFareBreakdownInput): Record<string, any> {
  const fare = input?.fare && typeof input.fare === 'object' ? input.fare : {};
  const applied = input?.applied && typeof input.applied === 'object' ? input.applied : {};
  const rateCard = input?.rateCard && typeof input.rateCard === 'object' ? input.rateCard : {};
  const category = resolveKwiqdoVehicleCategoryOrDefault(input?.vehicleClass);
  const passActive = input?.passActive === true;

  const defaultPlatformFee = kwiqdoPlatformFeePaiseForVehicle(category);
  const platformFeePaise = paise(fare.platformFeePaise ?? rateCard.platformFeePaise ?? defaultPlatformFee) || defaultPlatformFee;
  const platformFeeChargePaise = paise(
    fare.platformFeeChargePaise ?? (passActive || input?.platformFeeWaived === true ? 0 : platformFeePaise),
  );
  const platformFeeWaived = platformFeeChargePaise === 0 && platformFeePaise > 0;

  const baseFarePaise = paise(fare.baseFarePaise);
  const distanceFarePaise = paise(fare.distanceFarePaise);
  const timeFarePaise = paise(fare.timeFarePaise);
  const nightFarePaise = paise(fare.nightFarePaise);
  const waitingFarePaise = paise(fare.waitingFarePaise);
  const pickupCompensationPaise = paise(fare.pickupCompensationPaise);
  const extraStopFarePaise = paise(fare.extraStopFarePaise);
  const fareSubtotalPaise = paise(fare.fareSubtotalPaise ?? baseFarePaise + distanceFarePaise + timeFarePaise + nightFarePaise + waitingFarePaise + pickupCompensationPaise + extraStopFarePaise);
  const taxPaise = paise(fare.taxPaise);
  const passThroughPaise = paise(fare.passThroughPaise);
  const totalChargePaise = paise(
    input?.totalChargePaise ?? fare.totalChargePaise ?? fareSubtotalPaise + platformFeeChargePaise + taxPaise + passThroughPaise,
  );

  const distanceKm = num(input?.distanceKm ?? applied.roadKm);
  const includedKm = num(applied.includedKm ?? rateCard.includedKm ?? 0) ?? 0;
  const chargeableKm = num(applied.chargeableKm) ?? (distanceKm !== undefined ? Math.max(0, round2(distanceKm - includedKm)) : undefined);
  const perKmPaise = num(rateCard.perKmPaise) ?? (chargeableKm && chargeableKm > 0 ? Math.round(distanceFarePaise / chargeableKm) : 0);
  const durationMin = num(input?.durationMin ?? applied.durationMin);
  const perMinPaise = num(rateCard.perMinPaise);

  const discountAppliedPaise = Math.max(0, paise(input?.discountAppliedPaise));
  const monthlyCapPaise = Math.max(
    0,
    paise(
      input?.discountMonthlyCapPaise ??
        (passActive
          ? kwiqdoMonthlyDiscountCapPaise(true)
          : kwiqdoMonthlyDiscountCapPaise(false)),
    ),
  );
  const monthlyUsedPaise = Math.max(0, paise(input?.discountMonthlyUsedPaise));
  const monthlyRemainingPaise = Math.max(
    0,
    input?.discountMonthlyRemainingPaise !== undefined && input?.discountMonthlyRemainingPaise !== null
      ? paise(input.discountMonthlyRemainingPaise)
      : Math.max(0, monthlyCapPaise - monthlyUsedPaise),
  );
  const payableTotalPaise = Math.max(0, totalChargePaise - discountAppliedPaise);

  const paymentChannel = resolveKwiqdoPaymentChannel(input?.paymentMode);
  const reserve = computeKwiqdoReserveSplit({
    totalPaise: totalChargePaise,
    reserveBps: KWIQDO_INFRA_RESERVE_BPS,
  });

  const slabs: readonly KwiqdoCommissionSlab[] = kwiqdoCommissionSlabsForVehicle(category);
  const milestones = kwiqdoMilestonesForVehicle(category);
  const commission = input?.commission && typeof input.commission === 'object' ? input.commission : null;
  const commissionRateBps = commission ? paise(commission.rateBps) : undefined;

  const distanceSlab = {
    roadKm: distanceKm !== undefined ? round2(distanceKm) : null,
    includedKm: round2(includedKm),
    chargeableKm: chargeableKm !== undefined ? round2(chargeableKm) : null,
    perKmPaise,
    perKmRupees: perKmPaise / 100,
    amountPaise: distanceFarePaise,
    label:
      chargeableKm !== undefined
        ? `First ${round2(includedKm)} km included, next ${round2(chargeableKm)} km @ Rs ${perKmPaise / 100}/km`
        : `Distance @ Rs ${perKmPaise / 100}/km`,
    slabs: [
      {
        fromKm: 0,
        toKm: round2(includedKm),
        perKmPaise: 0,
        billable: false,
        label: `${round2(includedKm)} km included`,
        amountPaise: 0,
      },
      {
        fromKm: round2(includedKm),
        toKm: distanceKm !== undefined ? round2(distanceKm) : null,
        perKmPaise,
        billable: true,
        label: `Rs ${perKmPaise / 100}/km`,
        amountPaise: distanceFarePaise,
      },
    ],
  };

  const platformFee = {
    feePaise: platformFeePaise,
    chargePaise: platformFeeChargePaise,
    waived: platformFeeWaived,
    label: platformFeeWaived
      ? 'Platform fee: Waived (Pass)'
      : `Platform fee: Rs ${platformFeePaise / 100}`,
  };

  const discount = {
    appliedPaise: discountAppliedPaise,
    ruleLabel: input?.discountRuleLabel ? String(input.discountRuleLabel) : undefined,
    passActive,
    monthlyCapPaise,
    monthlyUsedPaise,
    monthlyRemainingPaise,
    capLabel: passActive ? 'Rs 349 monthly cap (Pass)' : 'Rs 149 monthly cap (No Pass)',
  };

  const commissionDisclosure = {
    vehicleCategory: category,
    ...(commission
      ? {
          slabNumber: commission.slabNumber,
          rateBps: commissionRateBps,
          ratePercent: commission.ratePercent ?? (commissionRateBps !== undefined ? commissionRateBps / 100 : undefined),
          commissionBasePaise: paise(commission.commissionBasePaise),
          commissionPaise: paise(commission.commissionPaise),
          riderFareNetPaise: paise(commission.riderFareNetPaise),
        }
      : {}),
    slabs: slabs.map((slab) => ({
      slab: slab.slab,
      fromRide: slab.fromRide,
      toRide: slab.toRide,
      rateBps: slab.rateBps,
      ratePercent: slab.ratePercent,
      label: `${slab.fromRide}-${slab.toRide ?? '+'} rides @ ${slab.ratePercent}%`,
    })),
    qualifyingFareFloorPaise: milestones.minRideFarePaise,
    commissionBaseRule: 'Commission applies only to the driver fare subtotal, never platform fee, tax or tolls.',
  };

  let currentSlab: number | null = null;
  if (commission && Number.isFinite(Number(commission.slabNumber))) {
    currentSlab = Number(commission.slabNumber);
  }

  return {
    currency: 'INR',
    // Backward-compatible flat fare fields
    baseFarePaise,
    distanceFarePaise,
    timeFarePaise,
    nightFarePaise,
    waitingFarePaise,
    pickupCompensationPaise,
    extraStopFarePaise,
    fareSubtotalPaise,
    platformFeePaise,
    platformFeeChargePaise,
    platformFeeWaived,
    taxPaise,
    passThroughPaise,
    totalChargePaise,
    // Structured tuned breakdown
    vehicleCategory: category,
    baseFare: {
      amountPaise: baseFarePaise,
      label: baseFarePaise > 0 ? 'Base fare (includes minimum-fare top-up if any)' : 'Base fare',
    },
    distance: distanceSlab,
    distanceSlabs: distanceSlab.slabs,
    time: {
      durationMin,
      perMinPaise,
      amountPaise: timeFarePaise,
    },
    night: { amountPaise: nightFarePaise },
    waiting: { amountPaise: waitingFarePaise },
    pickupCompensation: { amountPaise: pickupCompensationPaise },
    extraStop: { amountPaise: extraStopFarePaise },
    fareSubtotal: { amountPaise: fareSubtotalPaise },
    discount,
    platformFee,
    tax: { amountPaise: taxPaise },
    passThrough: { amountPaise: passThroughPaise },
    total: { amountPaise: totalChargePaise },
    payableTotalPaise,
    commission: { ...commissionDisclosure, currentSlab },
    payment: {
      channel: paymentChannel,
      targetOnlinePct: 40,
      targetCashUpiDirectPct: 60,
    },
    infraReserve: {
      reserveBps: reserve.reserveBps,
      reservePct: reserve.reserveBps / 100,
      reservePaise: reserve.reservePaise,
      distributablePaise: reserve.distributablePaise,
      basisPaise: totalChargePaise,
    },
    disclosure: { ...KWIQDO_RULES_DISCLOSURE },
    currencyLabel: 'INR',
  };
}
