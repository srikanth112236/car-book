/**
 * Rewards v3 alignment constants and pure eligibility helpers (Phase 4).
 *
 * Single place for the locked v3 rules that are shared by commission,
 * milestones, instant customer discounts and referrals:
 *  - qualifying trip floor: fare >= Rs 60 (6,000 paise)
 *  - commission slabs: 1-10 = 15%, 11-15 = 12%, 16+ = 10%
 *  - customer discounts: No Pass 5% on rides 1/3/5 (Rs 30/ride, Rs 149/month),
 *    Pass 10% every ride (Rs 50/ride, Rs 349/month)
 *  - ride commission slabs are now vehicle-specific daily marginal slabs
 *    (Bike 1-10/11-16/17+, Auto 1-7/8-11/12+, Cab 1-4/5-8/9+ @ 15/12/10%);
 *    see `rides/pricing/ride-kwiqdo.rules.ts`.
 */

export const REWARDS_V3_MIN_TRIP_FARE_PAISE = 6_000;

import {
  kwiqdoQualifyingFareFloorPaise,
  resolveKwiqdoVehicleCategory,
} from '../../rides/pricing/ride-kwiqdo.rules';

/** Tuned Kwiqdo monthly customer discount caps (IST calendar month). */
export const REWARDS_V3_DISCOUNT_NO_PASS_MONTHLY_CAP_PAISE = 14_900; // Rs 149
export const REWARDS_V3_DISCOUNT_PASS_MONTHLY_CAP_PAISE = 34_900; // Rs 349

export interface RewardsV3CommissionSlab {
  slab: number;
  fromRide: number;
  toRide: number | null;
  rateBps: number;
}

export const REWARDS_V3_COMMISSION_SLABS: readonly RewardsV3CommissionSlab[] = [
  { slab: 1, fromRide: 1, toRide: 10, rateBps: 1500 },
  { slab: 2, fromRide: 11, toRide: 15, rateBps: 1200 },
  { slab: 3, fromRide: 16, toRide: null, rateBps: 1000 },
] as const;

export const REWARDS_V3_MILESTONES = {
  weeklyTrips: 100,
  monthlyTrips: 400,
  quarterlyTrips: 1300,
  halfYearlyTrips: 2500,
  annualTrips: 5000,
} as const;

export type ReferralVehicleTier = 'bike' | 'auto' | 'cab';

export interface ReferralVehicleTierRewardsPaise {
  bike: number;
  auto: number;
  cab: number;
}

export const REFERRAL_VEHICLE_TIER_REWARDS_PAISE: ReferralVehicleTierRewardsPaise = {
  bike: 10_000, // Rs 100
  auto: 15_000, // Rs 150
  cab: 20_000, // Rs 200
};

const VEHICLE_TIER_BY_CLASS: Record<string, ReferralVehicleTier> = {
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

export function normalizeRewardsVehicleClass(value: unknown): string {
  return String(value ?? '').trim().toUpperCase();
}

export function referralVehicleTierForClass(value: unknown): ReferralVehicleTier | null {
  const vehicleClass = normalizeRewardsVehicleClass(value);
  if (!vehicleClass) return null;
  return Object.prototype.hasOwnProperty.call(VEHICLE_TIER_BY_CLASS, vehicleClass)
    ? VEHICLE_TIER_BY_CLASS[vehicleClass]
    : null;
}

export function pickReferralVehicleClass(input: unknown): string | undefined {
  const direct = normalizeRewardsVehicleClass(input);
  if (direct && VEHICLE_TIER_BY_CLASS[direct]) return direct;
  if (Array.isArray(input)) {
    for (const entry of input) {
      const normalized = normalizeRewardsVehicleClass(entry);
      if (normalized && VEHICLE_TIER_BY_CLASS[normalized]) return normalized;
    }
  }
  return direct || undefined;
}

/**
 * Resolve the captain-referee reward by vehicle type. Unknown/missing vehicle
 * type keeps the legacy flat captain reward so existing referral flows remain
 * backward compatible.
 */
export function resolveReferralCaptainRewardPaise(input: {
  vehicleClass?: unknown;
  fallbackPaise: number;
  tierRewards?: Partial<ReferralVehicleTierRewardsPaise> | null;
}): number {
  const fallback = Math.max(0, Math.round(Number(input?.fallbackPaise) || 0));
  const tier = referralVehicleTierForClass(input?.vehicleClass);
  if (!tier) return fallback;
  const tiers: ReferralVehicleTierRewardsPaise = {
    ...REFERRAL_VEHICLE_TIER_REWARDS_PAISE,
    ...(input?.tierRewards ?? {}),
  };
  const reward = Number(tiers[tier]);
  if (Number.isFinite(reward) && reward >= 0) return Math.round(reward);
  return fallback;
}

function firstPositivePaise(...values: unknown[]): number {
  for (const raw of values) {
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) return Math.round(num);
  }
  return 0;
}

/** Delivery pricing snapshots are stored in rupees; convert to integer paise. */
export function resolveRewardsParcelValuePaise(job: any): number {
  const pricing =
    job?.pricingSnapshot && typeof job.pricingSnapshot === 'object' ? job.pricingSnapshot : {};
  const direct =
    Number(pricing.total ?? pricing.subtotal ?? pricing.fare);
  if (Number.isFinite(direct) && direct > 0) return Math.round(direct * 100);
  return firstPositivePaise(
    job?.totalChargePaise,
    job?.parcelValuePaise,
    job?.valuePaise,
    job?.amountPaidPaise,
  );
}

export function isRewardsV3QualifyingParcelJob(
  job: any,
  minValuePaise: number = 10_000,
): boolean {
  if (!job || typeof job !== 'object') return false;
  if (job.isTest === true || job.testMode === true) return false;
  const status = String(job.status ?? '').trim().toLowerCase();
  if (status && !['delivered', 'completed'].includes(status)) return false;
  const paymentStatus = String(job.paymentStatus ?? job.payment?.status ?? '').trim().toLowerCase();
  if (['failed', 'refunded', 'chargeback', 'reversed', 'cancelled'].includes(paymentStatus)) {
    return false;
  }
  return resolveRewardsParcelValuePaise(job) >= Math.max(0, Number(minValuePaise) || 0);
}

/** Fare used by the v3 qualifying-trip gate (integer paise). */
export function resolveRewardsV3RideFarePaise(ride: any): number {
  return firstPositivePaise(
    ride?.fareSnapshot?.totalChargePaise,
    ride?.amountPaidPaise,
    ride?.fareSnapshot?.fareSubtotalPaise,
    ride?.lockedFarePaise,
    ride?.totalChargePaise,
    ride?.farePaise,
  );
}

export function isRewardsV3QualifyingFare(
  farePaise: unknown,
  minTripFarePaise: number = REWARDS_V3_MIN_TRIP_FARE_PAISE,
): boolean {
  const fare = Number(farePaise);
  const min = Math.max(0, Number(minTripFarePaise) || 0);
  return Number.isFinite(fare) && Math.round(fare) >= min && Number.isFinite(min);
}

/**
 * Shared completed, settled, non-test, non-refunded ride with fare >= floor.
 * Missing paymentStatus is tolerated for legacy rows; explicit failure states
 * are excluded.
 */
export function isRewardsV3QualifyingRide(
  ride: any,
  options: { minTripFarePaise?: number } = {},
): boolean {
  if (!ride || typeof ride !== 'object') return false;
  if (String(ride.status ?? '').trim().toLowerCase() !== 'completed') return false;
  if (ride.isTest === true || ride.testMode === true) return false;
  if (ride.reversed === true || ride.refundedAt || ride.chargeback === true) return false;
  const paymentStatus = String(
    ride.paymentStatus ?? ride.payment?.status ?? '',
  ).trim().toLowerCase();
  if (
    paymentStatus &&
    ['failed', 'refunded', 'chargeback', 'pending', 'unpaid', 'reversed'].includes(paymentStatus)
  ) {
    return false;
  }
  const farePaise = resolveRewardsV3RideFarePaise(ride);
  const vehicleClass = ride?.vehicleClass ?? ride?.vehicleType;
  const defaultFloor = resolveKwiqdoVehicleCategory(vehicleClass)
    ? kwiqdoQualifyingFareFloorPaise(vehicleClass)
    : REWARDS_V3_MIN_TRIP_FARE_PAISE;
  return isRewardsV3QualifyingFare(
    farePaise,
    options?.minTripFarePaise ?? defaultFloor,
  );
}
