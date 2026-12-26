import type { RideVehicleClass } from './ride-domain';
import {
  kwiqdoCommissionSlabForRideNumber,
  resolveKwiqdoVehicleCategory,
} from '../pricing/ride-kwiqdo.rules';

/**
 * Local Rides money rules - Phase 0 lock (pure functions, no I/O).
 *
 * LOCKED CONVENTIONS
 * 1. All money in the rides domain is integer paise (`...Paise` fields). No
 *    float arithmetic, no rupee decimals stored. Convert at API/UI boundary
 *    using toPaise/toRupees.
 * 2. Commission is charged on the driver fare subtotal (`commission base`):
 *    base fare + distance fare + time fare + night fare + waiting fare +
 *    pickup compensation + extra-stop fare. Excluded: customer platform fee,
 *    GST/taxes, tolls/parking pass-through, pass discounts.
 * 3. Commission slabs are marginal per completed ride per driver per IST
 *    calendar day (Rewards v3): rides 1-10 = 15%, 11-15 = 12%, 16+ = 10%
 *    (rate locked at completion, never recalculated).
 * 4. Customer platform fee is additive (Rs 3 = 300 paise), never deducted from
 *    the driver's fare entitlement. Driver net = commission base - commission.
 *    Cash rides put the fee in the rider's hands, so rider dues =
 *    commission + platform fee.
 */

export const PAISE_PER_RUPEE = 100;

export function toPaise(rupees: number): number {
  if (typeof rupees !== 'number' || !Number.isFinite(rupees)) {
    throw new RangeError('rupees amount must be a finite number');
  }
  const paise = Math.round((rupees + Number.EPSILON) * PAISE_PER_RUPEE);
  if (!Number.isSafeInteger(paise)) throw new RangeError('rupees amount is out of safe paise range');
  return paise;
}

export function assertPaise(value: number, field = 'amountPaise'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative integer paise amount`);
  }
  return value;
}

export function toRupees(paise: number): number {
  return assertPaise(paise) / PAISE_PER_RUPEE;
}

/** India Standard Time is UTC+05:30 year-round (no DST). */
export const IST_OFFSET_MINUTES = 330;

/** IST calendar day key `YYYY-MM-DD` used for commission slab counters. */
export function istDayKey(date: Date): string {
  const parsed = date instanceof Date ? date : new Date(String(date));
  if (!Number.isFinite(parsed.getTime())) throw new RangeError('date must be valid');
  const ist = new Date(parsed.getTime() + IST_OFFSET_MINUTES * 60_000);
  const yyyy = ist.getUTCFullYear();
  const mm = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

// ---------------------------------------------------------------------------
// Commission slabs
// ---------------------------------------------------------------------------

export interface RideCommissionSlab {
  slab: number;
  fromRide: number;
  /** Inclusive upper bound; null means open-ended (16+). */
  toRide: number | null;
  rateBps: number;
}

export const RIDE_COMMISSION_SLABS: readonly RideCommissionSlab[] = [
  { slab: 1, fromRide: 1, toRide: 10, rateBps: 1500 }, // 15%
  { slab: 2, fromRide: 11, toRide: 15, rateBps: 1200 }, // 12%
  { slab: 3, fromRide: 16, toRide: null, rateBps: 1000 }, // 10%
] as const;

/**
 * Resolve the daily marginal commission slab for a ride position.
 *
 * Tuned Kwiqdo rules: when a recognized vehicle class/category is supplied the
 * vehicle-specific schedule applies (Bike 1-10/11-16/17+, Auto 1-7/8-11/12+,
 * Cab 1-4/5-8/9+). Legacy callers without a vehicle class keep the flat v3
 * schedule (1-10/11-15/16+) for backward compatibility.
 */
export function commissionSlabForRideNumber(
  rideNumberToday: number,
  vehicleClass?: unknown,
): RideCommissionSlab {
  if (!Number.isSafeInteger(rideNumberToday) || rideNumberToday < 1) {
    throw new RangeError('rideNumberToday must be an integer >= 1');
  }
  if (
    vehicleClass !== undefined &&
    vehicleClass !== null &&
    String(vehicleClass).trim() !== '' &&
    resolveKwiqdoVehicleCategory(vehicleClass)
  ) {
    const slab = kwiqdoCommissionSlabForRideNumber(vehicleClass, rideNumberToday);
    return {
      slab: slab.slab,
      fromRide: slab.fromRide,
      toRide: slab.toRide,
      rateBps: slab.rateBps,
    };
  }
  const slab = RIDE_COMMISSION_SLABS.find(
    (entry) => rideNumberToday >= entry.fromRide && (entry.toRide === null || rideNumberToday <= entry.toRide),
  );
  if (!slab) throw new RangeError(`No commission slab for ride number ${rideNumberToday}`);
  return slab;
}

export function commissionRateBpsForRideNumber(
  rideNumberToday: number,
  vehicleClass?: unknown,
): number {
  return commissionSlabForRideNumber(rideNumberToday, vehicleClass).rateBps;
}

/** Half-up integer rounding of base * rateBps / 10000 (positive inputs). */
export function computeCommissionPaise(commissionBasePaise: number, rateBps: number): number {
  assertPaise(commissionBasePaise, 'commissionBasePaise');
  if (!Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > 10_000) {
    throw new RangeError('rateBps must be an integer between 0 and 10000');
  }
  return Math.floor((commissionBasePaise * rateBps + 5000) / 10_000);
}

export interface RideFareComponentsPaise {
  baseFarePaise?: number;
  distanceFarePaise?: number;
  timeFarePaise?: number;
  nightFarePaise?: number;
  waitingFarePaise?: number;
  pickupCompensationPaise?: number;
  extraStopFarePaise?: number;
}

/** Sum of driver fare components that form the commission base. */
export function computeCommissionBasePaise(components: RideFareComponentsPaise): number {
  const fields: Array<[keyof RideFareComponentsPaise, string]> = [
    ['baseFarePaise', 'baseFarePaise'],
    ['distanceFarePaise', 'distanceFarePaise'],
    ['timeFarePaise', 'timeFarePaise'],
    ['nightFarePaise', 'nightFarePaise'],
    ['waitingFarePaise', 'waitingFarePaise'],
    ['pickupCompensationPaise', 'pickupCompensationPaise'],
    ['extraStopFarePaise', 'extraStopFarePaise'],
  ];
  let total = 0;
  for (const [field, label] of fields) {
    const raw = components?.[field];
    if (raw === undefined || raw === null) continue;
    total += assertPaise(raw, label);
  }
  return total;
}

export interface RideCommissionResult {
  rideNumberToday: number;
  slabNumber: number;
  rateBps: number;
  ratePercent: number;
  commissionBasePaise: number;
  commissionPaise: number;
  riderFareNetPaise: number;
}

/**
 * Positions in the per-driver per-IST-day sequence are rideNumberToday=1..N.
 * Pass a position assigned atomically at completion; do not recompute past rides.
 */
export function computeRideCommission(input: {
  rideNumberToday: number;
  commissionBasePaise: number;
  /** Optional vehicle class/category enabling tuned vehicle-specific slabs. */
  vehicleClass?: unknown;
}): RideCommissionResult {
  const slab = commissionSlabForRideNumber(input.rideNumberToday, input.vehicleClass);
  const base = assertPaise(input.commissionBasePaise, 'commissionBasePaise');
  const commissionPaise = computeCommissionPaise(base, slab.rateBps);
  return {
    rideNumberToday: input.rideNumberToday,
    slabNumber: slab.slab,
    rateBps: slab.rateBps,
    ratePercent: slab.rateBps / 100,
    commissionBasePaise: base,
    commissionPaise,
    riderFareNetPaise: base - commissionPaise,
  };
}

export const RIDE_PLATFORM_FEE_PAISE = 300; // Rs 3 per ride (customer charge)

export interface RideCustomerChargeInput {
  /** Commission base (driver fare subtotal) payable by the customer. */
  fareSubtotalPaise: number;
  /** Customer platform fee before waiver; defaults to Rs 3. */
  platformFeePaise?: number;
  /** True when an active pass waives the platform fee for this ride. */
  platformFeeWaived?: boolean;
  /** GST/tax computed per finance-approved rules; excluded from commission base. */
  taxPaise?: number;
  /** Tolls/parking pass-through; excluded from commission base. */
  passThroughPaise?: number;
}

export interface RideCustomerChargeResult {
  fareSubtotalPaise: number;
  platformFeePaise: number;
  platformFeeChargePaise: number;
  taxPaise: number;
  passThroughPaise: number;
  totalChargePaise: number;
}

/**
 * Customer charge = fare subtotal + platform fee (0 when waived) + tax +
 * pass-through. Platform fee is additive and never taken out of driver fare.
 */
export function computeCustomerChargePaise(input: RideCustomerChargeInput): RideCustomerChargeResult {
  const fareSubtotalPaise = assertPaise(input.fareSubtotalPaise, 'fareSubtotalPaise');
  const platformFeePaise = assertPaise(input.platformFeePaise ?? RIDE_PLATFORM_FEE_PAISE, 'platformFeePaise');
  const taxPaise = assertPaise(input.taxPaise ?? 0, 'taxPaise');
  const passThroughPaise = assertPaise(input.passThroughPaise ?? 0, 'passThroughPaise');
  const platformFeeChargePaise = input.platformFeeWaived ? 0 : platformFeePaise;
  return {
    fareSubtotalPaise,
    platformFeePaise,
    platformFeeChargePaise,
    taxPaise,
    passThroughPaise,
    totalChargePaise: fareSubtotalPaise + platformFeeChargePaise + taxPaise + passThroughPaise,
  };
}

// ---------------------------------------------------------------------------
// Dues caps, online-payment rule, pass defaults
// ---------------------------------------------------------------------------

export interface RideDuesCapPaise {
  softPaise: number;
  hardPaise: number;
}

/** Dues magnitude caps (positive paise) by vehicle class. Configurable per zone later. */
export const RIDE_DUES_CAPS_PAISE: Record<RideVehicleClass, RideDuesCapPaise> = {
  SCOOTY: { softPaise: 10_000, hardPaise: 15_000 }, // -Rs 100 / -Rs 150
  BIKE_LITE: { softPaise: 10_000, hardPaise: 15_000 },
  BIKE: { softPaise: 10_000, hardPaise: 15_000 },
  E_AUTO: { softPaise: 10_000, hardPaise: 15_000 },
  AUTO: { softPaise: 10_000, hardPaise: 15_000 },
  CAB_ECONOMY: { softPaise: 25_000, hardPaise: 35_000 }, // -Rs 250 / -Rs 350
  CAB_MINI: { softPaise: 25_000, hardPaise: 35_000 },
  CAB_PRIME: { softPaise: 25_000, hardPaise: 35_000 },
  CAB_SUV: { softPaise: 25_000, hardPaise: 35_000 },
};

export function duesCapsForVehicleClass(vehicleClass: RideVehicleClass): RideDuesCapPaise {
  const caps = RIDE_DUES_CAPS_PAISE[vehicleClass];
  if (!caps) throw new RangeError(`Unknown vehicle class: ${String(vehicleClass)}`);
  return caps;
}

/** 40% rolling online-payment rule defaults (spec Section 2.B). */
export const RIDE_ONLINE_POLICY = {
  minOnlineSharePct: 40,
  recoveryHysteresisPct: 45,
  rollingWindowRides: 10,
  minSampleRides: 10,
} as const;

export type RidePaymentPolicy = 'standard' | 'online_only';

export interface OnlinePolicyEvaluation {
  paymentPolicy: RidePaymentPolicy;
  onlineSharePct: number;
  enforced: boolean;
  reason?: string;
}

/**
 * Rolling online share rule. Caller passes counts over the rolling window
 * (online includes company QR). Uses hysteresis: enter ONLINE_ONLY below 40%,
 * recover to standard at >= 45%, evaluated only once the minimum sample exists.
 */
export function evaluateOnlinePaymentPolicy(input: {
  completedRideCount: number;
  onlineRideCount: number;
  currentlyOnlineOnly: boolean;
  windowRides?: number;
  minSampleRides?: number;
  minOnlineSharePct?: number;
  recoveryHysteresisPct?: number;
}): OnlinePolicyEvaluation {
  const windowRides = input.windowRides ?? RIDE_ONLINE_POLICY.rollingWindowRides;
  const minSample = input.minSampleRides ?? RIDE_ONLINE_POLICY.minSampleRides;
  const minShare = input.minOnlineSharePct ?? RIDE_ONLINE_POLICY.minOnlineSharePct;
  const recovery = input.recoveryHysteresisPct ?? RIDE_ONLINE_POLICY.recoveryHysteresisPct;
  if (!Number.isSafeInteger(windowRides) || windowRides < 1) throw new RangeError('windowRides must be >= 1');
  if (!Number.isSafeInteger(minSample) || minSample < 0) throw new RangeError('minSampleRides must be >= 0');
  if (!Number.isSafeInteger(input.completedRideCount) || input.completedRideCount < 0) {
    throw new RangeError('completedRideCount must be a non-negative integer');
  }
  if (!Number.isSafeInteger(input.onlineRideCount) || input.onlineRideCount < 0) {
    throw new RangeError('onlineRideCount must be a non-negative integer');
  }
  if (input.onlineRideCount > input.completedRideCount) {
    throw new RangeError('onlineRideCount cannot exceed completedRideCount');
  }
  const countedCompleted = Math.min(input.completedRideCount, windowRides);
  const share = countedCompleted > 0 ? Math.round((input.onlineRideCount / countedCompleted) * 100) : 0;
  if (input.completedRideCount < minSample) {
    return {
      paymentPolicy: input.currentlyOnlineOnly ? 'online_only' : 'standard',
      onlineSharePct: share,
      enforced: false,
      reason: input.currentlyOnlineOnly ? 'online_only_until_minimum_sample' : 'minimum_sample_not_reached',
    };
  }
  if (input.currentlyOnlineOnly) {
    if (share >= recovery) {
      return { paymentPolicy: 'standard', onlineSharePct: share, enforced: true, reason: 'recovered' };
    }
    return { paymentPolicy: 'online_only', onlineSharePct: share, enforced: true, reason: 'below_recovery_threshold' };
  }
  if (share < minShare) {
    return { paymentPolicy: 'online_only', onlineSharePct: share, enforced: true, reason: 'below_minimum_online_share' };
  }
  return { paymentPolicy: 'standard', onlineSharePct: share, enforced: true, reason: 'compliant' };
}

export interface CashEligibilityEvaluation {
  allowed: boolean;
  softWarning: boolean;
  projectedDuesPaise: number;
  caps: RideDuesCapPaise;
  reason?: string;
}

/**
 * Cash mode guard: `currentDuesPaise` is the magnitude of outstanding dues
 * (positive number). The next cash ride would add commission + platform fee.
 * Block cash before hard cap; warn at/above soft cap.
 */
export function evaluateCashEligibility(input: {
  currentDuesPaise: number;
  vehicleClass: RideVehicleClass;
  commissionPaise: number;
  platformFeePaise?: number;
}): CashEligibilityEvaluation {
  const currentDues = assertPaise(input.currentDuesPaise, 'currentDuesPaise');
  const commission = assertPaise(input.commissionPaise, 'commissionPaise');
  const fee = assertPaise(input.platformFeePaise ?? RIDE_PLATFORM_FEE_PAISE, 'platformFeePaise');
  const caps = duesCapsForVehicleClass(input.vehicleClass);
  const projectedDuesPaise = currentDues + commission + fee;
  if (projectedDuesPaise > caps.hardPaise) {
    return { allowed: false, softWarning: true, projectedDuesPaise, caps, reason: 'hard_cap_exceeded' };
  }
  return {
    allowed: true,
    softWarning: projectedDuesPaise >= caps.softPaise,
    projectedDuesPaise,
    caps,
  };
}

/** Kwiqdo Pass (customer) locked defaults. */
export const RIDE_PASS_DEFAULTS = {
  pricePaise: 9_900, // Rs 99 / month
  feeWaivedRidesPerMonth: 40,
  freeCancellationsPerMonth: 2,
  rentalCouponPaise: 10_000, // Rs 100
  rentalCouponMinBookingPaise: 150_000, // > Rs 1,500
  deliveryInsuranceCoverPaise: 200_000, // Rs 2,000
  surgeCapBps: 12_000, // up to 1.2x
} as const;

/** Instant payout policy defaults (Phase 5). */
export const RIDE_PAYOUT_POLICY_DEFAULTS = {
  freeInstantPayoutsPerDay: 1,
  freeInstantMinAmountPaise: 30_000, // Rs 300 net withdrawable threshold
  extraInstantFeePaise: 500, // Rs 5 flat on extra same-day instant withdrawals
  minOnlineSharePctForFreeInstant: RIDE_ONLINE_POLICY.minOnlineSharePct,
} as const;
