import { createHash } from 'node:crypto';
import { REWARDS_V3_MIN_TRIP_FARE_PAISE } from '../../delivery/rewards/reward-v3.rules';

/**
 * Pure anti-fraud rules for vehicle-type referrals (Phase 8).
 *
 * Zero upfront payout: captain referees unlock after 3 distinct qualifying
 * paid trips (ride >= Rs 60; parcel >= Rs 100) within 30 days. Enforces
 * destination distinctness, graph/hash blocks, per-referrer monthly cap (5)
 * and a monthly platform budget cap (default 10% of projected net profit).
 */

export const REFERRAL_FRAUD_DEFAULTS = {
  passengerMinFarePaise: REWARDS_V3_MIN_TRIP_FARE_PAISE,
  parcelMinValuePaise: 10_000,
  qualifyingTrips: 3,
  windowDays: 30,
  maxPaidReferralsPerMonth: 5,
  monthlyBudgetPctOfNetProfit: 10,
  monthlyBudgetCapPaise: 0, // 0 = derive from monthlyBudgetPctOfNetProfit
  projectedMonthlyNetProfitPaise: 10_000_000,
  minTripDistanceKm: 0.25,
} as const;

export interface ReferralFraudConfig {
  passengerMinFarePaise: number;
  parcelMinValuePaise: number;
  qualifyingTrips: number;
  windowDays: number;
  maxPaidReferralsPerMonth: number;
  monthlyBudgetPctOfNetProfit: number;
  monthlyBudgetCapPaise: number;
  projectedMonthlyNetProfitPaise: number;
  minTripDistanceKm: number;
}

function envNumber(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function resolveReferralFraudConfig(
  env: NodeJS.ProcessEnv = process.env,
): ReferralFraudConfig {
  return {
    passengerMinFarePaise: Math.round(
      envNumber(env, 'REFERRAL_PASSENGER_MIN_FARE_PAISE', REFERRAL_FRAUD_DEFAULTS.passengerMinFarePaise, 0, 1_000_000),
    ),
    parcelMinValuePaise: Math.round(
      envNumber(env, 'REFERRAL_PARCEL_MIN_VALUE_PAISE', REFERRAL_FRAUD_DEFAULTS.parcelMinValuePaise, 0, 1_000_000),
    ),
    qualifyingTrips: Math.trunc(
      envNumber(env, 'RIDE_REFERRAL_CAPTAIN_TRIPS', REFERRAL_FRAUD_DEFAULTS.qualifyingTrips, 1, 200),
    ),
    windowDays: Math.trunc(
      envNumber(env, 'RIDE_REFERRAL_CAPTAIN_WINDOW_DAYS', REFERRAL_FRAUD_DEFAULTS.windowDays, 1, 90),
    ),
    maxPaidReferralsPerMonth: Math.trunc(
      envNumber(env, 'RIDE_REFERRAL_MAX_PER_MONTH', REFERRAL_FRAUD_DEFAULTS.maxPaidReferralsPerMonth, 1, 100),
    ),
    monthlyBudgetPctOfNetProfit: envNumber(
      env,
      'REFERRAL_MONTHLY_BUDGET_PCT_OF_NET_PROFIT',
      REFERRAL_FRAUD_DEFAULTS.monthlyBudgetPctOfNetProfit,
      0,
      100,
    ),
    monthlyBudgetCapPaise: Math.round(
      envNumber(
        env,
        'REFERRAL_MONTHLY_BUDGET_CAP_PAISE',
        REFERRAL_FRAUD_DEFAULTS.monthlyBudgetCapPaise,
        0,
        10_000_000_000,
      ),
    ),
    projectedMonthlyNetProfitPaise: Math.round(
      envNumber(
        env,
        'REFERRAL_PROJECTED_MONTHLY_NET_PROFIT_PAISE',
        REFERRAL_FRAUD_DEFAULTS.projectedMonthlyNetProfitPaise,
        0,
        10_000_000_000,
      ),
    ),
    minTripDistanceKm: envNumber(
      env,
      'REFERRAL_MIN_TRIP_DISTANCE_KM',
      REFERRAL_FRAUD_DEFAULTS.minTripDistanceKm,
      0,
      50,
    ),
  };
}

export interface ReferralTripLike {
  kind?: 'ride' | 'parcel' | string;
  rideId?: string;
  jobId?: string;
  valuePaise?: number;
  paymentStatus?: string;
  status?: string;
  isTest?: boolean;
  distanceKm?: number;
  dropGeoHash?: string;
  dropPincodeHash?: string;
  dropAddressHash?: string;
  dropPincode?: string;
  drop?: { pincode?: string; geoHash?: string; addressHash?: string; lat?: number; lng?: number };
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function firstPositiveNumber(...values: unknown[]): number {
  for (const raw of values) {
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) return Math.round(num);
  }
  return 0;
}

export function resolveReferralRideFarePaise(ride: any): number {
  return firstPositiveNumber(
    ride?.fareSnapshot?.totalChargePaise,
    ride?.fareSnapshot?.fareSubtotalPaise,
    ride?.amountPaidPaise,
    ride?.amountDuePaise,
    ride?.totalChargePaise,
    ride?.farePaise,
  );
}

export function resolveReferralParcelValuePaise(job: any): number {
  const pricing =
    job?.pricingSnapshot && typeof job.pricingSnapshot === 'object' ? job.pricingSnapshot : {};
  const direct = firstPositiveNumber(pricing.total, pricing.subtotal, pricing.fare);
  if (direct > 0) return Math.round(direct * 100);
  return firstPositiveNumber(
    job?.totalChargePaise,
    job?.parcelValuePaise,
    job?.valuePaise,
    job?.amountPaidPaise,
  );
}

/** Maps a ride row to the pure referral trip shape (drop cluster included). */
export function referralTripFromRide(ride: any): ReferralTripLike {
  const drop = ride?.drop && typeof ride.drop === 'object' ? ride.drop : {};
  const valuePaise = resolveReferralRideFarePaise(ride);
  return {
    kind: 'ride',
    rideId: clean(ride?.rideId),
    status: clean(ride?.status),
    paymentStatus: clean(
      ride?.paymentStatus ?? ride?.payment?.status ?? ride?.financial?.paymentStatus,
    ),
    isTest: ride?.isTest === true,
    valuePaise,
    distanceKm: Number.isFinite(Number(ride?.distanceKm)) ? Number(ride.distanceKm) : undefined,
    dropPincode: clean(drop.pincode ?? drop.postalCode) || undefined,
    dropGeoHash: clean(drop.geoHash ?? drop.geohash ?? ride?.dropGeoHash) || undefined,
    dropAddressHash: clean(drop.addressHash ?? ride?.dropAddressHash) || undefined,
    drop: {
      ...(Number.isFinite(Number(drop.lat)) && Number.isFinite(Number(drop.lng))
        ? { lat: Number(drop.lat), lng: Number(drop.lng) }
        : {}),
      ...(clean(drop.pincode) ? { pincode: clean(drop.pincode) } : {}),
      ...(clean(drop.geoHash) ? { geoHash: clean(drop.geoHash) } : {}),
    },
  };
}

/** Maps a delivered parcel/delivery job to the pure referral trip shape. */
export function referralTripFromDeliveryJob(job: any): ReferralTripLike {
  const drop = job?.drop ?? job?.dropoff ?? job?.destination ?? {};
  return {
    kind: 'parcel',
    jobId: clean(job?.jobId),
    status: clean(job?.status) || 'delivered',
    paymentStatus: clean(job?.paymentStatus ?? job?.payment?.status) || 'paid',
    valuePaise: resolveReferralParcelValuePaise(job),
    distanceKm: Number.isFinite(Number(job?.distanceKm)) ? Number(job.distanceKm) : undefined,
    dropPincode: clean(drop?.pincode ?? job?.dropPincode) || undefined,
    dropGeoHash: clean(drop?.geoHash ?? job?.dropGeoHash) || undefined,
    dropAddressHash: clean(drop?.addressHash ?? job?.dropAddressHash) || undefined,
    drop: {
      ...(Number.isFinite(Number(drop?.lat)) && Number.isFinite(Number(drop?.lng))
        ? { lat: Number(drop.lat), lng: Number(drop.lng) }
        : {}),
      ...(clean(drop?.pincode) ? { pincode: clean(drop.pincode) } : {}),
      ...(clean(drop?.geoHash) ? { geoHash: clean(drop.geoHash) } : {}),
    },
  };
}

/** Qualifying paid trip for referral unlock (ride >= Rs 60, parcel >= Rs 100). */
export function isQualifyingReferralTrip(
  trip: ReferralTripLike,
  config: Pick<
    ReferralFraudConfig,
    'passengerMinFarePaise' | 'parcelMinValuePaise' | 'minTripDistanceKm'
  > = REFERRAL_FRAUD_DEFAULTS,
): boolean {
  if (!trip || typeof trip !== 'object') return false;
  if (trip.isTest === true) return false;
  const kind = clean(trip.kind ?? (trip.jobId ? 'parcel' : 'ride')).toLowerCase();
  const status = clean(trip.status).toLowerCase();
  if (status && !['completed', 'delivered'].includes(status)) return false;
  if (['cancelled', 'cancelled_by_driver', 'cancelled_by_customer', 'failed', 'refunded', 'rejected', 'disputed'].includes(status)) {
    return false;
  }
  const paymentStatus = clean(trip.paymentStatus).toLowerCase();
  if (['failed', 'refunded', 'chargeback', 'pending', 'unpaid', 'reversed'].includes(paymentStatus)) return false;
  const value = Number(trip.valuePaise);
  if (!Number.isFinite(value) || value <= 0) return false;
  const threshold =
    kind === 'parcel'
      ? Math.max(0, Number(config.parcelMinValuePaise) || 0)
      : Math.max(0, Number(config.passengerMinFarePaise) || 0);
  if (value < threshold) return false;
  if (Number.isFinite(Number(trip.distanceKm))) {
    const distance = Number(trip.distanceKm);
    if (distance >= 0 && distance < Math.max(0, Number(config.minTripDistanceKm) || 0)) return false;
  }
  return true;
}

export function referralDestinationKey(trip: ReferralTripLike): string {
  const drop = trip?.drop && typeof trip.drop === 'object' ? trip.drop : {};
  const direct =
    clean(trip?.dropGeoHash) ||
    clean(trip?.dropPincodeHash) ||
    clean(trip?.dropAddressHash) ||
    clean(trip?.dropPincode) ||
    clean(drop.geoHash) ||
    clean(drop.addressHash) ||
    clean(drop.pincode);
  if (direct) return direct;
  const lat = Number(drop.lat);
  const lng = Number(drop.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    return `${lat.toFixed(3)},${lng.toFixed(3)}`;
  }
  return clean(trip?.rideId) || clean(trip?.jobId);
}

export interface ReferralQualificationResult {
  qualifyingTrips: number;
  distinctDestinations: number;
  acceptedTripIds: string[];
  rejectedDuplicateDestinations: string[];
}

/**
 * Count distinct qualifying trips/destinations. Repeated back-and-forth trips
 * to the exact same destination cluster count only once.
 */
export function evaluateReferralDistinctDestinations(
  trips: ReferralTripLike[],
  config: Pick<
    ReferralFraudConfig,
    'passengerMinFarePaise' | 'parcelMinValuePaise' | 'minTripDistanceKm'
  > = REFERRAL_FRAUD_DEFAULTS,
): ReferralQualificationResult {
  const seen = new Set<string>();
  const acceptedTripIds: string[] = [];
  const rejectedDuplicateDestinations: string[] = [];
  for (const trip of Array.isArray(trips) ? trips : []) {
    if (!isQualifyingReferralTrip(trip, config)) continue;
    const key = referralDestinationKey(trip);
    const tripId = clean(trip?.rideId) || clean(trip?.jobId) || key;
    if (!key) continue;
    if (seen.has(key)) {
      rejectedDuplicateDestinations.push(tripId);
      continue;
    }
    seen.add(key);
    acceptedTripIds.push(tripId);
  }
  return {
    qualifyingTrips: acceptedTripIds.length,
    distinctDestinations: seen.size,
    acceptedTripIds,
    rejectedDuplicateDestinations,
  };
}

export function computeMonthlyReferralBudgetCapPaise(
  config: Pick<
    ReferralFraudConfig,
    'monthlyBudgetPctOfNetProfit' | 'projectedMonthlyNetProfitPaise'
  > &
    Partial<Pick<ReferralFraudConfig, 'monthlyBudgetCapPaise'>> = REFERRAL_FRAUD_DEFAULTS,
): number {
  const profit = Math.max(0, Number(config.projectedMonthlyNetProfitPaise) || 0);
  const pct = Math.min(100, Math.max(0, Number(config.monthlyBudgetPctOfNetProfit) || 0));
  const pctCap = Math.max(0, Math.round((profit * pct) / 100));
  const absoluteCap = Math.max(0, Math.round(Number((config as any).monthlyBudgetCapPaise) || 0));
  if (absoluteCap > 0) return pctCap > 0 ? Math.min(pctCap, absoluteCap) : absoluteCap;
  return pctCap;
}

export const computeReferralBudgetCap = computeMonthlyReferralBudgetCapPaise;

export interface ReferralQualificationSummary extends ReferralQualificationResult {
  requiredTrips: number;
  progress: number;
  qualified: boolean;
}

/**
 * Combined referral qualification + distinct-destination rule. Progress is
 * capped at the required trip count so repeated same-destination trips never
 * advance qualification.
 */
export function evaluateReferralQualification(input: {
  trips: ReferralTripLike[];
  requiredTrips?: number;
  config?: Pick<
    ReferralFraudConfig,
    'passengerMinFarePaise' | 'parcelMinValuePaise' | 'minTripDistanceKm'
  >;
}): ReferralQualificationSummary {
  const requiredTrips = Math.max(1, Math.trunc(Number(input?.requiredTrips) || REFERRAL_FRAUD_DEFAULTS.qualifyingTrips));
  const result = evaluateReferralDistinctDestinations(input?.trips ?? [], input?.config);
  const progress = Math.min(result.qualifyingTrips, requiredTrips);
  return {
    ...result,
    requiredTrips,
    progress,
    qualified: result.qualifyingTrips >= requiredTrips,
  };
}

export const evaluateDistinctDestinations = evaluateReferralDistinctDestinations;

export interface ReferralBudgetDecision {
  allowed: boolean;
  capPaise: number;
  paidOutPaise: number;
  pendingRewardPaise: number;
  remainingPaise: number;
  reasonCode?: 'REFERRAL_BUDGET_CAP_REACHED';
}

export function evaluateReferralBudget(input: {
  monthlyPaidOutPaise: number;
  pendingRewardPaise: number;
  capPaise: number;
}): ReferralBudgetDecision {
  const capPaise = Math.max(0, Math.round(Number(input?.capPaise) || 0));
  const paidOutPaise = Math.max(0, Math.round(Number(input?.monthlyPaidOutPaise) || 0));
  const pendingRewardPaise = Math.max(0, Math.round(Number(input?.pendingRewardPaise) || 0));
  const remainingPaise = Math.max(0, capPaise - paidOutPaise);
  const allowed = capPaise > 0 && paidOutPaise + pendingRewardPaise <= capPaise;
  return {
    allowed,
    capPaise,
    paidOutPaise,
    pendingRewardPaise,
    remainingPaise,
    ...(allowed ? {} : { reasonCode: 'REFERRAL_BUDGET_CAP_REACHED' as const }),
  };
}

export function hashReferralAccount(value: unknown): string | undefined {
  const text = clean(value);
  if (!text) return undefined;
  return createHash('sha256').update(`payout_account:${text}`).digest('hex');
}

export function hashReferralAddressCluster(value: unknown): string | undefined {
  const text = clean(value).toLowerCase().replace(/\s+/g, ' ');
  if (!text) return undefined;
  return createHash('sha256').update(`address_cluster:${text}`).digest('hex');
}

/** Stable address-cluster hash for a pickup/drop point (pincode > geohash > rounded geo). */
export function referralClusterHashForPoint(point: any): string | undefined {
  if (!point || typeof point !== 'object') return undefined;
  const pincode = clean(point.pincode ?? point.postalCode).toLowerCase();
  if (pincode) return hashReferralAddressCluster(`pincode:${pincode}`);
  const geoHash = clean(point.geoHash ?? point.geohash ?? point.geo).toLowerCase();
  if (geoHash) return hashReferralAddressCluster(`geohash:${geoHash}`);
  const lat = Number(point.lat ?? point.latitude);
  const lng = Number(point.lng ?? point.longitude);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    return hashReferralAddressCluster(`geo:${lat.toFixed(3)},${lng.toFixed(3)}`);
  }
  const address = clean(point.address ?? point.addressHash ?? point.label);
  if (address) return hashReferralAddressCluster(address);
  return undefined;
}

export interface ReferralGraphEventLike {
  refereeId?: string;
  deviceFingerprintHash?: string;
  phoneHash?: string;
  accountHash?: string;
  addressClusterHash?: string;
}

export interface ReferralGraphBlockResult {
  blocked: boolean;
  reasonCode?: string;
  message?: string;
}

/** Pure graph check over existing referral events (hashes only). */
export function evaluateReferralGraphBlocks(input: {
  referrerType: string;
  referrerId: string;
  refereeType: string;
  refereeId: string;
  deviceFingerprintHash?: string;
  phoneHash?: string;
  secondaryPhoneHash?: string;
  accountHash?: string;
  addressClusterHash?: string;
  existingEvents?: ReferralGraphEventLike[];
}): ReferralGraphBlockResult {
  if (input.referrerType === input.refereeType && input.referrerId === input.refereeId) {
    return { blocked: true, reasonCode: 'SELF_REFERRAL_BLOCKED', message: 'You cannot refer yourself' };
  }
  const others = (Array.isArray(input.existingEvents) ? input.existingEvents : []).filter(
    (event) => clean(event?.refereeId) !== clean(input.refereeId),
  );
  const matches = (field: keyof ReferralGraphEventLike, value?: string): boolean =>
    Boolean(value) && others.some((event) => clean(event?.[field]) === value);
  if (matches('deviceFingerprintHash', input.deviceFingerprintHash)) {
    return {
      blocked: true,
      reasonCode: 'DUPLICATE_DEVICE_BLOCKED',
      message: 'This device has already used a referral code',
    };
  }
  if (matches('phoneHash', input.phoneHash) || matches('phoneHash', input.secondaryPhoneHash)) {
    return {
      blocked: true,
      reasonCode: 'DUPLICATE_PHONE_BLOCKED',
      message: 'This phone number has already used a referral code',
    };
  }
  if (matches('accountHash', input.accountHash)) {
    return {
      blocked: true,
      reasonCode: 'SAME_PAYOUT_ACCOUNT_BLOCKED',
      message: 'This payout account/UPI has already used a referral code',
    };
  }
  if (matches('addressClusterHash', input.addressClusterHash)) {
    return {
      blocked: true,
      reasonCode: 'ADDRESS_CLUSTER_BLOCKED',
      message: 'This address cluster has already used a referral code',
    };
  }
  return { blocked: false };
}

export const evaluateReferralGraph = evaluateReferralGraphBlocks;
