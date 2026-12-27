/**
 * Tuned Kwiqdo Fare / Slab / Milestone / Discount rules (Local Rides).
 *
 * Pure, deterministic, no I/O. This module is the single source of truth for
 * the vehicle-specific rules that supersede the legacy flat slab / milestone /
 * discount cap constants:
 *
 *  - Platform fee: Rs 3 (300 paise) per ride; Rs 0 waived for active Pass.
 *  - Monthly customer discount caps (IST calendar month):
 *      no Pass = Rs 149 (14,900 paise), with Pass = Rs 349 (34,900 paise).
 *  - Vehicle categories and daily marginal commission slabs (IST day):
 *      bike: rides 1-10 @ 15%, 11-16 @ 12%, 17+ @ 10%; qualifying fare >= Rs 40
 *      auto: rides 1-7  @ 15%, 8-11  @ 12%, 12+ @ 10%; qualifying fare >= Rs 60
 *      cab : rides 1-4  @ 15%, 5-8   @ 12%, 9+  @ 10%; qualifying fare >= Rs 200
 *  - Reachable vehicle-specific weekly / monthly milestones (rewards v3 tuned).
 *  - Payment mix tracking: online vs cash/UPI-direct (pilot target 40/60),
 *    plus a 30% server/infra reserve split for financial and analytics views.
 */

import type { RewardRuleDefinition } from '../../delivery/rewards/reward-eligibility.rules';

export type KwiqdoVehicleCategory = 'bike' | 'auto' | 'cab';
export const KWIQDO_VEHICLE_CATEGORIES: readonly KwiqdoVehicleCategory[] = [
  'bike',
  'auto',
  'cab',
] as const;

const CATEGORY_BY_CLASS: Record<string, KwiqdoVehicleCategory> = {
  SCOOTY: 'bike',
  BIKE_LITE: 'bike',
  BIKE: 'bike',
  E_AUTO: 'auto',
  AUTO: 'auto',
  CAB_ECONOMY: 'cab',
  CAB_MINI: 'cab',
  CAB_PRIME: 'cab',
  CAB_SUV: 'cab',
};

function normalizeText(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
}

/**
 * Resolve a canonical Kwiqdo vehicle category from a vehicle class
 * (`CAB_MINI`, `SCOOTY`, ...), a category (`bike`, `auto`, `cab`) or a
 * free-form vehicle type label. Returns null when unrecognized.
 */
export function resolveKwiqdoVehicleCategory(value: unknown): KwiqdoVehicleCategory | null {
  const raw = normalizeText(value);
  if (!raw) return null;
  if (raw === 'BIKE' || raw === 'AUTO' || raw === 'CAB') return raw.toLowerCase() as KwiqdoVehicleCategory;
  if (CATEGORY_BY_CLASS[raw]) return CATEGORY_BY_CLASS[raw];
  if (raw.includes('SCOOT') || raw.includes('BIKE') || raw.includes('MOTO')) return 'bike';
  if (raw.includes('AUTO') || raw.includes('RICKSHAW')) return 'auto';
  if (raw.includes('CAB') || raw.includes('CAR') || raw.includes('SEDAN') || raw.includes('SUV') || raw.includes('HATCH')) {
    return 'cab';
  }
  return null;
}

/** Resolve with the cab category as a safe default for legacy rows. */
export function resolveKwiqdoVehicleCategoryOrDefault(value: unknown): KwiqdoVehicleCategory {
  return resolveKwiqdoVehicleCategory(value) ?? 'cab';
}

// ---------------------------------------------------------------------------
// Platform fee and monthly customer discount caps
// ---------------------------------------------------------------------------

/** Default Rs 3 platform fee per ride (customer charge, additive). */
export const KWIQDO_PLATFORM_FEE_PAISE = 300;

/** Tiered platform fee by vehicle category (Bike/Auto Rs 3, Cab Rs 6). */
export const KWIQDO_PLATFORM_FEE_BY_VEHICLE: Record<KwiqdoVehicleCategory, number> = {
  bike: 300, // Rs 3
  auto: 300, // Rs 3
  cab: 600, // Rs 6 (covers online PG cost on higher-ticket cab rides)
};

export function kwiqdoPlatformFeePaiseForVehicle(vehicle: unknown): number {
  const category = resolveKwiqdoVehicleCategoryOrDefault(vehicle);
  return KWIQDO_PLATFORM_FEE_BY_VEHICLE[category];
}

/** Monthly customer discount caps in paise (IST calendar month). */
export const KWIQDO_MONTHLY_DISCOUNT_CAPS_PAISE = {
  noPass: 14_900, // Rs 149
  pass: 34_900, // Rs 349
} as const;

export const KWIQDO_DISCOUNT_PERCENT = {
  noPassBps: 500, // 5% on rides 1, 3, 5
  passMinBps: 500, // 5% minimum per Pass ride
  passMaxBps: 1000, // 10% maximum per Pass ride
  passBps: 700, // 7% midpoint reference (variable 5%–10% per ride)
  noPassRideOrdinals: [1, 3, 5] as const,
  noPassPerRideCapPaise: 3_000, // Rs 30
  passPerRideCapPaise: 5_000, // Rs 50
} as const;

/**
 * Deterministic variable Pass discount rate in [500, 1000] bps (5%–10%,
 * whole-percent steps) derived from a ride seed (e.g. rideOrdinal or quoteId).
 * Feels random per ride while remaining idempotent and server-verifiable.
 */
export function resolveKwiqdoPassDiscountBps(seed: number | string): number {
  const text = String(seed ?? '0');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  }
  const minPct = Math.round(KWIQDO_DISCOUNT_PERCENT.passMinBps / 100);
  const maxPct = Math.round(KWIQDO_DISCOUNT_PERCENT.passMaxBps / 100);
  const span = maxPct - minPct + 1;
  return (minPct + (hash % span)) * 100;
}

export function kwiqdoMonthlyDiscountCapPaise(passActive: boolean): number {
  return passActive
    ? KWIQDO_MONTHLY_DISCOUNT_CAPS_PAISE.pass
    : KWIQDO_MONTHLY_DISCOUNT_CAPS_PAISE.noPass;
}

// ---------------------------------------------------------------------------
// Vehicle-specific qualifying fare floors
// ---------------------------------------------------------------------------

export interface KwiqdoVehicleConfig {
  category: KwiqdoVehicleCategory;
  label: string;
  minFarePaise: number;
  minFareRupees: number;
  monthlyDiscountCapNoPassPaise: number;
  monthlyDiscountCapPassPaise: number;
  platformFeePaise: number;
}

export const KWIQDO_VEHICLE_CONFIG: Record<KwiqdoVehicleCategory, KwiqdoVehicleConfig> = {
  bike: {
    category: 'bike',
    label: 'Bike',
    minFarePaise: 4_000, // Rs 40
    minFareRupees: 40,
    monthlyDiscountCapNoPassPaise: KWIQDO_MONTHLY_DISCOUNT_CAPS_PAISE.noPass,
    monthlyDiscountCapPassPaise: KWIQDO_MONTHLY_DISCOUNT_CAPS_PAISE.pass,
    platformFeePaise: KWIQDO_PLATFORM_FEE_PAISE,
  },
  auto: {
    category: 'auto',
    label: 'Auto',
    minFarePaise: 6_000, // Rs 60
    minFareRupees: 60,
    monthlyDiscountCapNoPassPaise: KWIQDO_MONTHLY_DISCOUNT_CAPS_PAISE.noPass,
    monthlyDiscountCapPassPaise: KWIQDO_MONTHLY_DISCOUNT_CAPS_PAISE.pass,
    platformFeePaise: KWIQDO_PLATFORM_FEE_PAISE,
  },
  cab: {
    category: 'cab',
    label: 'Cab',
    minFarePaise: 20_000, // Rs 200
    minFareRupees: 200,
    monthlyDiscountCapNoPassPaise: KWIQDO_MONTHLY_DISCOUNT_CAPS_PAISE.noPass,
    monthlyDiscountCapPassPaise: KWIQDO_MONTHLY_DISCOUNT_CAPS_PAISE.pass,
    platformFeePaise: KWIQDO_PLATFORM_FEE_BY_VEHICLE.cab,
  },
};

/** Qualifying ride fare floors by vehicle category (paise). */
export const KWIQDO_QUALIFYING_FARE_FLOOR_PAISE: Record<KwiqdoVehicleCategory, number> = {
  bike: KWIQDO_VEHICLE_CONFIG.bike.minFarePaise,
  auto: KWIQDO_VEHICLE_CONFIG.auto.minFarePaise,
  cab: KWIQDO_VEHICLE_CONFIG.cab.minFarePaise,
};

export function kwiqdoQualifyingFareFloorPaise(vehicle: unknown): number {
  const category = resolveKwiqdoVehicleCategoryOrDefault(vehicle);
  return KWIQDO_QUALIFYING_FARE_FLOOR_PAISE[category];
}

export function isKwiqdoQualifyingFare(vehicle: unknown, farePaise: unknown): boolean {
  const fare = Number(farePaise);
  if (!Number.isFinite(fare)) return false;
  return Math.round(fare) >= kwiqdoQualifyingFareFloorPaise(vehicle);
}

// ---------------------------------------------------------------------------
// Vehicle-specific commission slabs (daily marginal, per IST day)
// ---------------------------------------------------------------------------

export interface KwiqdoCommissionSlab {
  slab: number;
  fromRide: number;
  /** Inclusive upper bound; null means open-ended. */
  toRide: number | null;
  rateBps: number;
  ratePercent: number;
}

function slabs(
  entries: Array<{ fromRide: number; toRide: number | null; rateBps: number }>,
): readonly KwiqdoCommissionSlab[] {
  return Object.freeze(
    entries.map((entry, index) =>
      Object.freeze({
        slab: index + 1,
        fromRide: entry.fromRide,
        toRide: entry.toRide,
        rateBps: entry.rateBps,
        ratePercent: entry.rateBps / 100,
      }),
    ),
  );
}

export const KWIQDO_COMMISSION_SLABS_BY_VEHICLE: Record<
  KwiqdoVehicleCategory,
  readonly KwiqdoCommissionSlab[]
> = {
  bike: slabs([
    { fromRide: 1, toRide: 10, rateBps: 1500 }, // 15%
    { fromRide: 11, toRide: 16, rateBps: 1200 }, // 12%
    { fromRide: 17, toRide: null, rateBps: 1000 }, // 10%
  ]),
  auto: slabs([
    { fromRide: 1, toRide: 7, rateBps: 1500 },
    { fromRide: 8, toRide: 11, rateBps: 1200 },
    { fromRide: 12, toRide: null, rateBps: 1000 },
  ]),
  cab: slabs([
    { fromRide: 1, toRide: 4, rateBps: 1500 },
    { fromRide: 5, toRide: 8, rateBps: 1200 },
    { fromRide: 9, toRide: null, rateBps: 1000 },
  ]),
};

export function kwiqdoCommissionSlabsForVehicle(
  vehicle: unknown,
): readonly KwiqdoCommissionSlab[] {
  return KWIQDO_COMMISSION_SLABS_BY_VEHICLE[resolveKwiqdoVehicleCategoryOrDefault(vehicle)];
}

export function kwiqdoCommissionSlabForRideNumber(
  vehicle: unknown,
  rideNumberToday: number,
): KwiqdoCommissionSlab {
  const trip = Number(rideNumberToday);
  if (!Number.isSafeInteger(trip) || trip < 1) {
    throw new RangeError('rideNumberToday must be an integer >= 1');
  }
  const list = kwiqdoCommissionSlabsForVehicle(vehicle);
  const slab = list.find(
    (entry) => trip >= entry.fromRide && (entry.toRide === null || trip <= entry.toRide),
  );
  if (!slab) throw new RangeError(`No commission slab for ride number ${trip}`);
  return slab;
}

export interface KwiqdoCommissionResult {
  vehicleCategory: KwiqdoVehicleCategory;
  rideNumberToday: number;
  slabNumber: number;
  slab: KwiqdoCommissionSlab;
  rateBps: number;
  ratePercent: number;
  commissionBasePaise: number;
  commissionPaise: number;
  riderFareNetPaise: number;
}

export function kwiqdoCommissionPaise(commissionBasePaise: number, rateBps: number): number {
  const base = Number(commissionBasePaise);
  if (!Number.isSafeInteger(base) || base < 0) {
    throw new RangeError('commissionBasePaise must be a non-negative integer paise amount');
  }
  if (!Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > 10_000) {
    throw new RangeError('rateBps must be an integer between 0 and 10000');
  }
  return Math.floor((base * rateBps + 5000) / 10_000);
}

export function computeKwiqdoRideCommission(input: {
  vehicleClass?: unknown;
  vehicleCategory?: unknown;
  rideNumberToday: number;
  commissionBasePaise: number;
  /** Optional whole-day override (e.g. compliance slab override / free day). */
  overrideRateBps?: number | null;
}): KwiqdoCommissionResult {
  const vehicleCategory = resolveKwiqdoVehicleCategoryOrDefault(
    input?.vehicleCategory ?? input?.vehicleClass,
  );
  const slab = kwiqdoCommissionSlabForRideNumber(vehicleCategory, input?.rideNumberToday);
  const base = Number(input?.commissionBasePaise);
  if (!Number.isSafeInteger(base) || base < 0) {
    throw new RangeError('commissionBasePaise must be a non-negative integer paise amount');
  }
  const override =
    input?.overrideRateBps !== undefined && input?.overrideRateBps !== null
      ? Number(input.overrideRateBps)
      : null;
  const rateBps = override !== null && Number.isSafeInteger(override) && override >= 0 ? override : slab.rateBps;
  const commissionPaise = kwiqdoCommissionPaise(base, rateBps);
  return {
    vehicleCategory,
    rideNumberToday: input.rideNumberToday,
    slabNumber: slab.slab,
    slab,
    rateBps,
    ratePercent: rateBps / 100,
    commissionBasePaise: base,
    commissionPaise,
    riderFareNetPaise: base - commissionPaise,
  };
}

// ---------------------------------------------------------------------------
// Platform fee and transparent customer charge
// ---------------------------------------------------------------------------

export interface KwiqdoCustomerChargeInput {
  fareSubtotalPaise: number;
  discountAppliedPaise?: number;
  passActive?: boolean;
  platformFeePaise?: number;
  taxPaise?: number;
  passThroughPaise?: number;
}

export interface KwiqdoCustomerChargeResult {
  fareSubtotalPaise: number;
  discountAppliedPaise: number;
  platformFeePaise: number;
  platformFeeChargePaise: number;
  platformFeeWaived: boolean;
  taxPaise: number;
  passThroughPaise: number;
  totalBeforeDiscountPaise: number;
  totalChargePaise: number;
}

/**
 * Customer charge: fare subtotal - discount + platform fee (Rs 3, waived for
 * active Pass) + tax + pass-through. All amounts non-negative integer paise.
 */
export function computeKwiqdoCustomerCharge(
  input: KwiqdoCustomerChargeInput,
): KwiqdoCustomerChargeResult {
  const nonNeg = (value: unknown, label: string): number => {
    const num = Number(value ?? 0);
    if (!Number.isSafeInteger(num) || num < 0) {
      throw new RangeError(`${label} must be a non-negative integer paise amount`);
    }
    return num;
  };
  const fareSubtotalPaise = nonNeg(input?.fareSubtotalPaise, 'fareSubtotalPaise');
  const discountAppliedPaise = Math.min(
    fareSubtotalPaise,
    nonNeg(input?.discountAppliedPaise ?? 0, 'discountAppliedPaise'),
  );
  const platformFeePaise = nonNeg(
    input?.platformFeePaise ?? KWIQDO_PLATFORM_FEE_PAISE,
    'platformFeePaise',
  );
  const taxPaise = nonNeg(input?.taxPaise ?? 0, 'taxPaise');
  const passThroughPaise = nonNeg(input?.passThroughPaise ?? 0, 'passThroughPaise');
  const platformFeeWaived = input?.passActive === true;
  const platformFeeChargePaise = platformFeeWaived ? 0 : platformFeePaise;
  const totalBeforeDiscountPaise = fareSubtotalPaise + platformFeeChargePaise + taxPaise + passThroughPaise;
  return {
    fareSubtotalPaise,
    discountAppliedPaise,
    platformFeePaise,
    platformFeeChargePaise,
    platformFeeWaived,
    taxPaise,
    passThroughPaise,
    totalBeforeDiscountPaise,
    totalChargePaise: Math.max(0, totalBeforeDiscountPaise - discountAppliedPaise),
  };
}

// ---------------------------------------------------------------------------
// Vehicle-specific reachable milestones
// ---------------------------------------------------------------------------

export interface KwiqdoMilestoneSet {
  category: KwiqdoVehicleCategory;
  label: string;
  minRideFarePaise: number;
  weeklyVolume: { minTrips: number; rewardValuePaise: number };
  weeklyStreak: { days: number; minTripsPerDay: number; rewardValuePaise: number };
  weeklyQuality: { minRating: number; minRatedTrips: number; rewardValuePaise: number };
  monthlyConsistency: { activeDays: number; rewardValuePaise: number };
  monthlyQuality: { minRating: number; minRatedTrips: number; rewardValuePaise: number };
}

export const KWIQDO_MILESTONES_BY_VEHICLE: Record<KwiqdoVehicleCategory, KwiqdoMilestoneSet> = {
  bike: {
    category: 'bike',
    label: 'Bike',
    minRideFarePaise: 4_000,
    weeklyVolume: { minTrips: 85, rewardValuePaise: 12_000 }, // Rs 120/wk
    weeklyStreak: { days: 5, minTripsPerDay: 11, rewardValuePaise: 6_000 }, // Rs 60/wk
    weeklyQuality: { minRating: 4.8, minRatedTrips: 25, rewardValuePaise: 6_000 }, // Rs 60/wk
    monthlyConsistency: { activeDays: 24, rewardValuePaise: 12_000 }, // Rs 120/mo
    monthlyQuality: { minRating: 4.9, minRatedTrips: 90, rewardValuePaise: 12_000 }, // Rs 120/mo
  },
  auto: {
    category: 'auto',
    label: 'Auto',
    minRideFarePaise: 6_000,
    weeklyVolume: { minTrips: 65, rewardValuePaise: 15_000 }, // Rs 150/wk
    weeklyStreak: { days: 5, minTripsPerDay: 9, rewardValuePaise: 7_500 }, // Rs 75/wk
    weeklyQuality: { minRating: 4.8, minRatedTrips: 20, rewardValuePaise: 7_500 }, // Rs 75/wk
    monthlyConsistency: { activeDays: 24, rewardValuePaise: 15_000 }, // Rs 150/mo
    monthlyQuality: { minRating: 4.9, minRatedTrips: 75, rewardValuePaise: 15_000 }, // Rs 150/mo
  },
  cab: {
    category: 'cab',
    label: 'Cab',
    minRideFarePaise: 20_000,
    weeklyVolume: { minTrips: 45, rewardValuePaise: 20_000 }, // Rs 200/wk
    weeklyStreak: { days: 5, minTripsPerDay: 6, rewardValuePaise: 10_000 }, // Rs 100/wk
    weeklyQuality: { minRating: 4.8, minRatedTrips: 15, rewardValuePaise: 10_000 }, // Rs 100/wk
    monthlyConsistency: { activeDays: 24, rewardValuePaise: 20_000 }, // Rs 200/mo
    monthlyQuality: { minRating: 4.9, minRatedTrips: 60, rewardValuePaise: 20_000 }, // Rs 200/mo
  },
};

export function kwiqdoMilestonesForVehicle(vehicle: unknown): KwiqdoMilestoneSet {
  return KWIQDO_MILESTONES_BY_VEHICLE[resolveKwiqdoVehicleCategoryOrDefault(vehicle)];
}

export function kwiqdoMilestoneStreakMinTripsPerDay(vehicle: unknown): number {
  return kwiqdoMilestonesForVehicle(vehicle).weeklyStreak.minTripsPerDay;
}

/** Build the 5 tuned captain milestone rule rows for one vehicle category. */
export function buildKwiqdoMilestoneRules(
  programId: string,
  vehicle: KwiqdoVehicleCategory,
): RewardRuleDefinition[] {
  const set = KWIQDO_MILESTONES_BY_VEHICLE[vehicle];
  const prefix = `KWIQDO_${vehicle.toUpperCase()}`;
  const base = {
    audience: 'captain' as const,
    serviceScope: 'rides' as const,
    active: true,
    minRideFarePaise: set.minRideFarePaise,
    vehicleCategory: vehicle,
    // Anti-gaming gates retained from the legacy milestone program.
    minAcceptanceRateBps: 7_000,
    maxCancelRateBps: 1_000,
  };
  return [
    {
      ruleId: `${programId}_${prefix.toLowerCase()}_weekly_volume`,
      code: `${prefix}_WEEKLY_VOLUME`,
      title: `${set.weeklyVolume.minTrips} ${set.label.toLowerCase()} trips in a week`,
      description: `Complete ${set.weeklyVolume.minTrips} qualifying ${set.label.toLowerCase()} trips (fare >= Rs ${set.minRideFarePaise / 100}) in the IST calendar week to earn Rs ${set.weeklyVolume.rewardValuePaise / 100}.`,
      ...base,
      metric: 'completed_rides',
      periodType: 'week',
      threshold: set.weeklyVolume.minTrips,
      rewardType: 'bonus_paise',
      rewardValuePaise: set.weeklyVolume.rewardValuePaise,
      displayOrder: 1,
    },
    {
      ruleId: `${programId}_${prefix.toLowerCase()}_weekly_streak`,
      code: `${prefix}_WEEKLY_STREAK`,
      title: `5+ days of ${set.weeklyStreak.minTripsPerDay}+ ${set.label.toLowerCase()} trips`,
      description: `Stay consistent: ${set.weeklyStreak.days}+ days with at least ${set.weeklyStreak.minTripsPerDay} qualifying ${set.label.toLowerCase()} trips in the week to earn Rs ${set.weeklyStreak.rewardValuePaise / 100}.`,
      ...base,
      metric: 'streak_days',
      periodType: 'week',
      threshold: set.weeklyStreak.days,
      minTripsPerDay: set.weeklyStreak.minTripsPerDay,
      rewardType: 'bonus_paise',
      rewardValuePaise: set.weeklyStreak.rewardValuePaise,
      displayOrder: 2,
    },
    {
      ruleId: `${programId}_${prefix.toLowerCase()}_weekly_quality`,
      code: `${prefix}_WEEKLY_QUALITY`,
      title: `${set.weeklyQuality.minRating}★ with ${set.weeklyQuality.minRatedTrips} rated ${set.label.toLowerCase()} trips`,
      description: `Maintain a ${set.weeklyQuality.minRating}+ average rating across at least ${set.weeklyQuality.minRatedTrips} rated ${set.label.toLowerCase()} trips this week to earn Rs ${set.weeklyQuality.rewardValuePaise / 100}.`,
      ...base,
      metric: 'rating_avg',
      periodType: 'week',
      threshold: set.weeklyQuality.minRating,
      minSample: set.weeklyQuality.minRatedTrips,
      rewardType: 'bonus_paise',
      rewardValuePaise: set.weeklyQuality.rewardValuePaise,
      displayOrder: 3,
    },
    {
      ruleId: `${programId}_${prefix.toLowerCase()}_monthly_consistency`,
      code: `${prefix}_MONTHLY_CONSISTENCY`,
      title: `${set.monthlyConsistency.activeDays} active days in a month`,
      description: `Complete at least one qualifying ${set.label.toLowerCase()} trip on ${set.monthlyConsistency.activeDays} days this month to earn Rs ${set.monthlyConsistency.rewardValuePaise / 100}.`,
      ...base,
      metric: 'active_days',
      periodType: 'month',
      threshold: set.monthlyConsistency.activeDays,
      rewardType: 'bonus_paise',
      rewardValuePaise: set.monthlyConsistency.rewardValuePaise,
      displayOrder: 4,
    },
    {
      ruleId: `${programId}_${prefix.toLowerCase()}_monthly_quality`,
      code: `${prefix}_MONTHLY_QUALITY`,
      title: `${set.monthlyQuality.minRating}★ with ${set.monthlyQuality.minRatedTrips} rated ${set.label.toLowerCase()} trips`,
      description: `Maintain a ${set.monthlyQuality.minRating}+ average rating across at least ${set.monthlyQuality.minRatedTrips} rated ${set.label.toLowerCase()} trips this month to earn Rs ${set.monthlyQuality.rewardValuePaise / 100}.`,
      ...base,
      metric: 'rating_avg',
      periodType: 'month',
      threshold: set.monthlyQuality.minRating,
      minSample: set.monthlyQuality.minRatedTrips,
      rewardType: 'bonus_paise',
      rewardValuePaise: set.monthlyQuality.rewardValuePaise,
      displayOrder: 5,
    },
  ];
}

// ---------------------------------------------------------------------------
// Payment mix + 30% server/infra reserve tracking
// ---------------------------------------------------------------------------

/** Pilot payment mix target: ~40% online, ~60% cash / UPI-direct. */
export const KWIQDO_PAYMENT_MIX_TARGET = {
  onlinePct: 40,
  cashUpiDirectPct: 60,
} as const;

/** 30% of collected fare/fee reserved for server/infrastructure (3000 bps). */
export const KWIQDO_INFRA_RESERVE_BPS = 3_000;

export type KwiqdoPaymentChannel = 'online' | 'cash_upi_direct';

/**
 * Normalize a ride payment mode into the two tracked pilot channels.
 * `online` and `company_qr` count as online; cash counts as cash/UPI-direct.
 * Explicit channel strings are accepted for analytics imports.
 */
export function resolveKwiqdoPaymentChannel(paymentMode: unknown): KwiqdoPaymentChannel {
  const raw = String(paymentMode ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (
    raw === 'online' ||
    raw === 'company_qr' ||
    raw === 'companyqr' ||
    raw === 'upi_online' ||
    raw === 'prepaid'
  ) {
    return 'online';
  }
  return 'cash_upi_direct';
}

export function computeKwiqdoReserveSplit(input: {
  totalPaise: number;
  reserveBps?: number;
}): {
  totalPaise: number;
  reserveBps: number;
  reservePaise: number;
  distributablePaise: number;
} {
  const totalPaise = Number(input?.totalPaise);
  if (!Number.isSafeInteger(totalPaise) || totalPaise < 0) {
    throw new RangeError('totalPaise must be a non-negative integer paise amount');
  }
  const reserveBps = Math.max(
    0,
    Math.min(10_000, Math.trunc(Number(input?.reserveBps ?? KWIQDO_INFRA_RESERVE_BPS) || 0)),
  );
  const reservePaise = Math.floor((totalPaise * reserveBps + 5000) / 10_000);
  return {
    totalPaise,
    reserveBps,
    reservePaise,
    distributablePaise: Math.max(0, totalPaise - reservePaise),
  };
}

export interface KwiqdoPaymentMixSummary {
  totalRides: number;
  onlineCount: number;
  cashUpiDirectCount: number;
  onlineSharePct: number;
  cashUpiDirectSharePct: number;
  targetOnlinePct: number;
  targetCashUpiDirectPct: number;
  onlineDeltaPct: number;
  targetMet: boolean;
}

export function buildKwiqdoPaymentMixSummary(input: {
  onlineCount?: number;
  cashUpiDirectCount?: number;
}): KwiqdoPaymentMixSummary {
  const onlineCount = Math.max(0, Math.trunc(Number(input?.onlineCount) || 0));
  const cashUpiDirectCount = Math.max(0, Math.trunc(Number(input?.cashUpiDirectCount) || 0));
  const totalRides = onlineCount + cashUpiDirectCount;
  const onlineSharePct = totalRides > 0 ? Math.round((onlineCount * 100) / totalRides) : 0;
  const cashUpiDirectSharePct = totalRides > 0 ? 100 - onlineSharePct : 0;
  const onlineDeltaPct = onlineSharePct - KWIQDO_PAYMENT_MIX_TARGET.onlinePct;
  return {
    totalRides,
    onlineCount,
    cashUpiDirectCount,
    onlineSharePct,
    cashUpiDirectSharePct,
    targetOnlinePct: KWIQDO_PAYMENT_MIX_TARGET.onlinePct,
    targetCashUpiDirectPct: KWIQDO_PAYMENT_MIX_TARGET.cashUpiDirectPct,
    onlineDeltaPct,
    targetMet: Math.abs(onlineDeltaPct) <= 5,
  };
}

export const KWIQDO_RULES_DISCLOSURE = {
  fare: 'Fares are locked by the server. Base fare, distance (per-km) slabs, waiting and pickup compensation are itemized below.',
  commission: 'Captain commission is charged only on the driver fare subtotal using vehicle-specific daily marginal slabs (15% -> 12% -> 10%), never on the platform fee, taxes or tolls.',
  platformFee: 'Platform fee is Rs 3 per ride; it is waived (Rs 0) for active Kwiqdo Pass holders.',
  discount: 'Instant ride discounts are platform-funded: no Pass 5% on rides 1/3/5 (up to Rs 30/ride, Rs 149/month); with Pass 10% every ride (up to Rs 50/ride, Rs 349/month).',
  reserve: '30% of collected ride revenue is tracked as a server/infrastructure reserve for transparent analytics.',
} as const;
