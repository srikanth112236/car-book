import { BadRequestException } from '@nestjs/common';
import {
  IST_OFFSET_MINUTES,
  RIDE_PLATFORM_FEE_PAISE,
  computeCommissionBasePaise,
  computeCustomerChargePaise,
  type RideCustomerChargeResult,
} from '../contracts/ride-money.rules';

/**
 * Pure Local Rides fare engine - Phase 1.3.
 *
 * All money is integer paise; all inputs are normalized/validated here and
 * every line item is derived server-side from the rate card (never client
 * amounts). Formulas:
 *
 *   chargeableKm        = max(0, roadKm - includedKm)
 *   rawDistanceFare     = round_half_up(chargeableKm * perKmPaise)
 *   timeFare            = round_half_up(durationMin * perMinPaise)
 *   minFareTopUp        = max(0, minFarePaise - (baseFarePaise + rawDistanceFare + timeFare))
 *   baseFareLine        = baseFarePaise + minFareTopUp          // keeps line items summing to subtotal
 *   preNightFare        = baseFareLine + rawDistanceFare + timeFare  // >= minFarePaise
 *   nightFare           = insideNightWindow ? round_half_up_bps(preNightFare * (nightMultiplierBps - 10000) / 10000) : 0
 *   waitingBillableMin  = max(0, waitingMinutes - waitingFreeMinutes)
 *   waitingFare         = round_half_up(waitingBillableMin * waitingPerMinPaise)   // requires verified arrival when waitingMinutes > 0
 *   pickupChargeableKm  = max(0, pickupRoadKm - freePickupKm)
 *   pickupCompensation  = round_half_up(pickupChargeableKm * pickupPerKmPaise)
 *   fareSubtotal        = baseFareLine + distanceFare + timeFare + nightFare + waitingFare
 *                       + pickupCompensation + extraStopFare             (commission base)
 *   platformFeeCharge   = platformFeeWaived ? 0 : platformFeePaise
 *   taxPaise            = round_half_up(fareSubtotal * taxPct / 100)      (excludes platform fee + pass-through)
 *   totalCharge         = fareSubtotal + platformFeeCharge + taxPaise + tollsPassThroughPaise
 *
 * Night windows are evaluated in IST (UTC+05:30, fixed) and are half-open:
 * start inclusive, end exclusive; overnight windows wrap midnight.
 * Pass entitlement currently waives the platform fee only; no fare discount
 * is applied unless/until finance configures one.
 */

export const RIDE_FARE_NIGHT_WINDOW_DEFAULT = { start: '22:00', end: '05:00' } as const;
const HHMM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export interface RideFareNightWindow {
  start: string;
  end: string;
}

export interface RideFareRateCard {
  baseFarePaise: number;
  includedKm?: number;
  perKmPaise: number;
  perMinPaise?: number;
  minFarePaise: number;
  nightWindow?: RideFareNightWindow;
  nightMultiplierBps?: number;
  waitingFreeMinutes?: number;
  waitingPerMinPaise?: number;
  freePickupKm?: number;
  pickupPerKmPaise?: number;
  platformFeePaise?: number;
  taxPct?: number;
}

export interface RideFareInput {
  rateCard: RideFareRateCard;
  /** Road distance (or explicitly labelled approximate km) for the trip. */
  roadKm: number;
  /** In-ride duration in minutes. */
  durationMin: number;
  /** Road distance from driver to pickup for dead-mile compensation. */
  pickupRoadKm?: number;
  /** Geofence-verified waiting minutes at pickup (needs waitingArrivalVerified=true when > 0). */
  waitingMinutes?: number;
  waitingArrivalVerified?: boolean;
  /** Reserved for multi-stop support; non-negative integer paise, added to commission base. */
  extraStopFarePaise?: number;
  /** Tolls/parking pass-through; excluded from commission base and tax base. */
  tollsPassThroughPaise?: number;
  /** Active pass entitlement hook: waives platform fee on this ride. */
  platformFeeWaived?: boolean;
  /** Pickup/ride reference timestamp used for the night window check (IST). */
  at: Date | string;
}

export interface RideFareBreakdownPaise {
  baseFarePaise: number;
  distanceFarePaise: number;
  timeFarePaise: number;
  nightFarePaise: number;
  waitingFarePaise: number;
  pickupCompensationPaise: number;
  extraStopFarePaise: number;
  fareSubtotalPaise: number;
  platformFeePaise: number;
  platformFeeChargePaise: number;
  taxPaise: number;
  passThroughPaise: number;
  totalChargePaise: number;
  currency: 'INR';
}

export interface RideFareApplied {
  roadKm: number;
  includedKm: number;
  chargeableKm: number;
  durationMin: number;
  inNightWindow: boolean;
  nightApplied: boolean;
  nightMultiplierBps: number;
  waitingMinutes: number;
  waitingFreeMinutes: number;
  waitingBillableMinutes: number;
  pickupRoadKm: number;
  freePickupKm: number;
  pickupChargeableKm: number;
  platformFeeWaived: boolean;
  taxPct: number;
}

export interface RideFareCalculation {
  fare: RideFareBreakdownPaise;
  /** Driver fare components that form the commission base (equals fare.fareSubtotalPaise). */
  commissionBasePaise: number;
  applied: RideFareApplied;
}

function bad(message: string): never {
  throw new BadRequestException(message);
}

function safePaise(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) bad(`${label} must be a non-negative integer paise amount`);
  return Object.is(value, -0) ? 0 : value;
}

function nonNegativeNumber(value: unknown, label: string, max = Number.MAX_SAFE_INTEGER): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < 0 || num > max) bad(`${label} must be a number between 0 and ${max}`);
  return num;
}

/** Half-up positive rounding to integer paise with tiny float-error tolerance. */
export function roundHalfUpPaise(value: number): number {
  if (!Number.isFinite(value) || value < 0) bad('paise rounding input must be a finite non-negative number');
  return Math.floor(value + 0.5 + 1e-9);
}

/** Integer basis-points application: round_half_up(amountPaise * bps / 10000). */
export function applyBpsHalfUp(amountPaise: number, bps: number): number {
  const amount = safePaise(amountPaise, 'amountPaise');
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 100_000) bad('bps must be an integer between 0 and 100000');
  return safePaise(Math.floor((amount * bps + 5000) / 10_000), 'resultPaise');
}

function parseHHmm(value: unknown, label: string): number {
  const text = String(value ?? '').trim();
  if (!HHMM_RE.test(text)) bad(`${label} must be HH:mm (24-hour)`);
  const [hh, mm] = text.split(':').map(Number);
  return hh * 60 + mm;
}

/** IST minute-of-day (0..1439, fractional seconds supported). */
export function istMinuteOfDay(date: Date): number {
  const minutes = date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60 + date.getUTCMilliseconds() / 60_000;
  return (minutes + IST_OFFSET_MINUTES) % 1440;
}

export function isNightAtIST(date: Date, window: RideFareNightWindow = RIDE_FARE_NIGHT_WINDOW_DEFAULT): boolean {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) bad('at must be a valid date');
  const start = parseHHmm(window?.start, 'nightWindow.start');
  const end = parseHHmm(window?.end, 'nightWindow.end');
  if (start === end) bad('nightWindow.start and nightWindow.end must differ');
  const minute = istMinuteOfDay(date);
  return start > end ? minute >= start || minute < end : minute >= start && minute < end;
}

function assertRateCard(card: RideFareRateCard): {
  baseFarePaise: number;
  includedKm: number;
  perKmPaise: number;
  perMinPaise: number;
  minFarePaise: number;
  nightWindow: RideFareNightWindow;
  nightMultiplierBps: number;
  waitingFreeMinutes: number;
  waitingPerMinPaise: number;
  freePickupKm: number;
  pickupPerKmPaise: number;
  platformFeePaise: number;
  taxPct: number;
} {
  if (!card || typeof card !== 'object') bad('rateCard is required');
  const baseFarePaise = safePaise(card.baseFarePaise, 'rateCard.baseFarePaise');
  const includedKm = nonNegativeNumber(card.includedKm ?? 0, 'rateCard.includedKm', 1000);
  const perKmPaise = safePaise(card.perKmPaise, 'rateCard.perKmPaise');
  const rawPerMin = card.perMinPaise ?? 0;
  if (!Number.isSafeInteger(Number(rawPerMin)) || Number(rawPerMin) < 0) bad('rateCard.perMinPaise must be a non-negative integer paise amount');
  const perMinPaise = Number(rawPerMin);
  const minFarePaise = safePaise(card.minFarePaise, 'rateCard.minFarePaise');
  const nightWindow = card.nightWindow ?? RIDE_FARE_NIGHT_WINDOW_DEFAULT;
  parseHHmm(nightWindow.start, 'rateCard.nightWindow.start');
  parseHHmm(nightWindow.end, 'rateCard.nightWindow.end');
  const rawNight = card.nightMultiplierBps ?? 10_000;
  if (!Number.isSafeInteger(Number(rawNight)) || Number(rawNight) < 10_000 || Number(rawNight) > 50_000) {
    bad('rateCard.nightMultiplierBps must be an integer between 10000 and 50000');
  }
  const nightMultiplierBps = Number(rawNight);
  const waitingFreeMinutes = nonNegativeNumber(card.waitingFreeMinutes ?? 5, 'rateCard.waitingFreeMinutes', 1440);
  const rawWaitingPerMin = card.waitingPerMinPaise ?? 0;
  if (!Number.isSafeInteger(Number(rawWaitingPerMin)) || Number(rawWaitingPerMin) < 0) {
    bad('rateCard.waitingPerMinPaise must be a non-negative integer paise amount');
  }
  const freePickupKm = nonNegativeNumber(card.freePickupKm ?? 2, 'rateCard.freePickupKm', 1000);
  const rawPickupPerKm = card.pickupPerKmPaise ?? 0;
  if (!Number.isSafeInteger(Number(rawPickupPerKm)) || Number(rawPickupPerKm) < 0) {
    bad('rateCard.pickupPerKmPaise must be a non-negative integer paise amount');
  }
  const rawPlatformFee = card.platformFeePaise ?? RIDE_PLATFORM_FEE_PAISE;
  if (!Number.isSafeInteger(Number(rawPlatformFee)) || Number(rawPlatformFee) < 0) {
    bad('rateCard.platformFeePaise must be a non-negative integer paise amount');
  }
  const taxPct = nonNegativeNumber(card.taxPct ?? 0, 'rateCard.taxPct', 100);
  return {
    baseFarePaise,
    includedKm,
    perKmPaise,
    perMinPaise,
    minFarePaise,
    nightWindow,
    nightMultiplierBps,
    waitingFreeMinutes,
    waitingPerMinPaise: Number(rawWaitingPerMin),
    freePickupKm,
    pickupPerKmPaise: Number(rawPickupPerKm),
    platformFeePaise: Number(rawPlatformFee),
    taxPct,
  };
}

export function calculateRideFare(input: RideFareInput): RideFareCalculation {
  if (!input || typeof input !== 'object') bad('fare input is required');
  const card = assertRateCard(input.rateCard);
  const at = input.at instanceof Date ? input.at : new Date(String(input.at));
  if (!Number.isFinite(at.getTime())) bad('at must be a valid date');

  const roadKm = nonNegativeNumber(input.roadKm, 'roadKm', 10_000);
  const durationMin = nonNegativeNumber(input.durationMin, 'durationMin', 10_000);
  const pickupRoadKm = nonNegativeNumber(input.pickupRoadKm ?? 0, 'pickupRoadKm', 10_000);
  const waitingMinutes = nonNegativeNumber(input.waitingMinutes ?? 0, 'waitingMinutes', 1440);
  if (waitingMinutes > 0 && input.waitingArrivalVerified !== true) {
    throw new BadRequestException({
      code: 'RIDE_WAITING_NOT_VERIFIED',
      message: 'Waiting charge requires verified geofence arrival',
    });
  }
  const extraStopFarePaise = safePaise(input.extraStopFarePaise ?? 0, 'extraStopFarePaise');
  const passThroughPaise = safePaise(input.tollsPassThroughPaise ?? 0, 'tollsPassThroughPaise');

  const chargeableKm = Math.max(0, roadKm - card.includedKm);
  const distanceFarePaise = safePaise(roundHalfUpPaise(chargeableKm * card.perKmPaise), 'distanceFarePaise');
  const timeFarePaise = safePaise(roundHalfUpPaise(durationMin * card.perMinPaise), 'timeFarePaise');

  const preTopUpFare = card.baseFarePaise + distanceFarePaise + timeFarePaise;
  const minFareTopUp = Math.max(0, card.minFarePaise - preTopUpFare);
  const baseFareLinePaise = safePaise(card.baseFarePaise + minFareTopUp, 'baseFarePaise');
  const preNightFare = safePaise(baseFareLinePaise + distanceFarePaise + timeFarePaise, 'preNightFare');
  if (preNightFare < card.minFarePaise) bad('minimum fare invariant violated');

  const inNightWindow = isNightAtIST(at, card.nightWindow);
  const nightPremiumBps = card.nightMultiplierBps - 10_000;
  const nightApplied = inNightWindow && nightPremiumBps > 0;
  const nightFarePaise = nightApplied ? applyBpsHalfUp(preNightFare, nightPremiumBps) : 0;

  const waitingBillableMinutes = Math.max(0, waitingMinutes - card.waitingFreeMinutes);
  const waitingFarePaise = safePaise(roundHalfUpPaise(waitingBillableMinutes * card.waitingPerMinPaise), 'waitingFarePaise');

  const pickupChargeableKm = Math.max(0, pickupRoadKm - card.freePickupKm);
  const pickupCompensationPaise = safePaise(
    roundHalfUpPaise(pickupChargeableKm * card.pickupPerKmPaise),
    'pickupCompensationPaise',
  );

  const fareSubtotalPaise = safePaise(
    computeCommissionBasePaise({
      baseFarePaise: baseFareLinePaise,
      distanceFarePaise,
      timeFarePaise,
      nightFarePaise,
      waitingFarePaise,
      pickupCompensationPaise,
      extraStopFarePaise,
    }),
    'fareSubtotalPaise',
  );

  const taxPaise = safePaise(roundHalfUpPaise((fareSubtotalPaise * card.taxPct) / 100), 'taxPaise');
  const platformFeeWaived = input.platformFeeWaived === true;
  const charge: RideCustomerChargeResult = computeCustomerChargePaise({
    fareSubtotalPaise,
    platformFeePaise: card.platformFeePaise,
    platformFeeWaived,
    taxPaise,
    passThroughPaise,
  });

  const fare: RideFareBreakdownPaise = {
    baseFarePaise: baseFareLinePaise,
    distanceFarePaise,
    timeFarePaise,
    nightFarePaise,
    waitingFarePaise,
    pickupCompensationPaise,
    extraStopFarePaise,
    fareSubtotalPaise,
    platformFeePaise: charge.platformFeePaise,
    platformFeeChargePaise: charge.platformFeeChargePaise,
    taxPaise: charge.taxPaise,
    passThroughPaise: charge.passThroughPaise,
    totalChargePaise: safePaise(charge.totalChargePaise, 'totalChargePaise'),
    currency: 'INR',
  };

  return {
    fare,
    commissionBasePaise: fareSubtotalPaise,
    applied: {
      roadKm,
      includedKm: card.includedKm,
      chargeableKm,
      durationMin,
      inNightWindow,
      nightApplied,
      nightMultiplierBps: card.nightMultiplierBps,
      waitingMinutes,
      waitingFreeMinutes: card.waitingFreeMinutes,
      waitingBillableMinutes,
      pickupRoadKm,
      freePickupKm: card.freePickupKm,
      pickupChargeableKm,
      platformFeeWaived,
      taxPct: card.taxPct,
    },
  };
}
