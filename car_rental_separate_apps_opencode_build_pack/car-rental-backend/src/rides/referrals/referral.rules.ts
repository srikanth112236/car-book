import { createHash, randomInt } from 'crypto';
import {
  REFERRAL_VEHICLE_TIER_REWARDS_PAISE,
  REWARDS_V3_MIN_TRIP_FARE_PAISE,
} from '../../delivery/rewards/reward-v3.rules';

/**
 * Pure referral + joining-bonus rules (P1.2).
 *
 * - Captain referee qualifies after N completed trips within X days of
 *   applying the referrer's code; customer referee qualifies after the first
 *   completed paid ride.
 * - On qualification exactly one reward pair is credited: the referrer reward
 *   (captain: ledger incentive credit; customer: ride-discount credit balance
 *   drawn in the v3 discount engine) and the referee joining bonus (same
 *   channels by referee type).
 * - Anti-fraud: self-referral, duplicate referee, duplicate device/phone
 *   hashes and a per-referrer monthly cap are all enforced server-side.
 *   Raw device fingerprints / phone numbers are never stored — only SHA-256
 *   hashes.
 */

export const RIDE_REFERRAL_OWNER_TYPES = ['captain', 'customer'] as const;
export type RideReferralOwnerType = (typeof RIDE_REFERRAL_OWNER_TYPES)[number];

export const RIDE_REFERRAL_EVENT_STATUSES = ['pending', 'qualified', 'paused', 'rewarded', 'rejected'] as const;
export type RideReferralEventStatus = (typeof RIDE_REFERRAL_EVENT_STATUSES)[number];

export const RIDE_REFERRAL_ENV = {
  captainQualifyTrips: 'RIDE_REFERRAL_CAPTAIN_TRIPS',
  captainQualifyWindowDays: 'RIDE_REFERRAL_CAPTAIN_WINDOW_DAYS',
  captainRewardPaise: 'RIDE_REFERRAL_CAPTAIN_REWARD_PAISE',
  captainBikeRewardPaise: 'RIDE_REFERRAL_BIKE_REWARD_PAISE',
  captainAutoRewardPaise: 'RIDE_REFERRAL_AUTO_REWARD_PAISE',
  captainCabRewardPaise: 'RIDE_REFERRAL_CAB_REWARD_PAISE',
  customerRewardPaise: 'RIDE_REFERRAL_CUSTOMER_REWARD_PAISE',
  joiningBonusPaise: 'RIDE_REFERRAL_JOINING_BONUS_PAISE',
  maxPerMonth: 'RIDE_REFERRAL_MAX_PER_MONTH',
  passengerMinFarePaise: 'REFERRAL_PASSENGER_MIN_FARE_PAISE',
  parcelMinValuePaise: 'REFERRAL_PARCEL_MIN_VALUE_PAISE',
  monthlyBudgetPctOfNetProfit: 'REFERRAL_MONTHLY_BUDGET_PCT_OF_NET_PROFIT',
  monthlyBudgetCapPaise: 'REFERRAL_MONTHLY_BUDGET_CAP_PAISE',
  projectedMonthlyNetProfitPaise: 'REFERRAL_PROJECTED_MONTHLY_NET_PROFIT_PAISE',
  minTripDistanceKm: 'REFERRAL_MIN_TRIP_DISTANCE_KM',
} as const;

export const RIDE_REFERRAL_DEFAULTS = {
  captainQualifyTrips: 3,
  captainQualifyWindowDays: 30,
  captainRewardPaise: 20_000, // Rs 200 referrer reward for a qualified captain
  captainBikeRewardPaise: REFERRAL_VEHICLE_TIER_REWARDS_PAISE.bike,
  captainAutoRewardPaise: REFERRAL_VEHICLE_TIER_REWARDS_PAISE.auto,
  captainCabRewardPaise: REFERRAL_VEHICLE_TIER_REWARDS_PAISE.cab,
  customerRewardPaise: 10_000, // Rs 100 referrer reward for a qualified customer
  joiningBonusPaise: 10_000, // Rs 100 joining bonus for the referee
  maxPerMonth: 5,
  passengerMinFarePaise: REWARDS_V3_MIN_TRIP_FARE_PAISE, // Rs 60 minimum passenger ride fare
  parcelMinValuePaise: 10_000, // Rs 100 minimum parcel booking value
  monthlyBudgetPctOfNetProfit: 10,
  monthlyBudgetCapPaise: 0, // 0 = derive from projected net profit pct
  projectedMonthlyNetProfitPaise: 10_000_000,
  minTripDistanceKm: 0.25,
} as const;

export interface RideReferralConfig {
  captainQualifyTrips: number;
  captainQualifyWindowDays: number;
  captainRewardPaise: number;
  captainBikeRewardPaise: number;
  captainAutoRewardPaise: number;
  captainCabRewardPaise: number;
  customerRewardPaise: number;
  joiningBonusPaise: number;
  maxPerMonth: number;
  passengerMinFarePaise: number;
  parcelMinValuePaise: number;
  monthlyBudgetPctOfNetProfit: number;
  monthlyBudgetCapPaise: number;
  projectedMonthlyNetProfitPaise: number;
  minTripDistanceKm: number;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envInt(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  bounds: { min: number; max: number },
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return clampInt(parsed, bounds.min, bounds.max);
}

export function resolveRideReferralConfig(env: NodeJS.ProcessEnv = process.env): RideReferralConfig {
  return {
    captainQualifyTrips: envInt(env, RIDE_REFERRAL_ENV.captainQualifyTrips, RIDE_REFERRAL_DEFAULTS.captainQualifyTrips, { min: 1, max: 200 }),
    captainQualifyWindowDays: envInt(env, RIDE_REFERRAL_ENV.captainQualifyWindowDays, RIDE_REFERRAL_DEFAULTS.captainQualifyWindowDays, { min: 1, max: 90 }),
    captainRewardPaise: envInt(env, RIDE_REFERRAL_ENV.captainRewardPaise, RIDE_REFERRAL_DEFAULTS.captainRewardPaise, { min: 0, max: 1_000_000 }),
    captainBikeRewardPaise: envInt(env, RIDE_REFERRAL_ENV.captainBikeRewardPaise, RIDE_REFERRAL_DEFAULTS.captainBikeRewardPaise, { min: 0, max: 1_000_000 }),
    captainAutoRewardPaise: envInt(env, RIDE_REFERRAL_ENV.captainAutoRewardPaise, RIDE_REFERRAL_DEFAULTS.captainAutoRewardPaise, { min: 0, max: 1_000_000 }),
    captainCabRewardPaise: envInt(env, RIDE_REFERRAL_ENV.captainCabRewardPaise, RIDE_REFERRAL_DEFAULTS.captainCabRewardPaise, { min: 0, max: 1_000_000 }),
    customerRewardPaise: envInt(env, RIDE_REFERRAL_ENV.customerRewardPaise, RIDE_REFERRAL_DEFAULTS.customerRewardPaise, { min: 0, max: 1_000_000 }),
    joiningBonusPaise: envInt(env, RIDE_REFERRAL_ENV.joiningBonusPaise, RIDE_REFERRAL_DEFAULTS.joiningBonusPaise, { min: 0, max: 1_000_000 }),
    maxPerMonth: envInt(env, RIDE_REFERRAL_ENV.maxPerMonth, RIDE_REFERRAL_DEFAULTS.maxPerMonth, { min: 1, max: 100 }),
    passengerMinFarePaise: envInt(env, RIDE_REFERRAL_ENV.passengerMinFarePaise, RIDE_REFERRAL_DEFAULTS.passengerMinFarePaise, { min: 0, max: 1_000_000 }),
    parcelMinValuePaise: envInt(env, RIDE_REFERRAL_ENV.parcelMinValuePaise, RIDE_REFERRAL_DEFAULTS.parcelMinValuePaise, { min: 0, max: 1_000_000 }),
    monthlyBudgetPctOfNetProfit: envInt(env, RIDE_REFERRAL_ENV.monthlyBudgetPctOfNetProfit, RIDE_REFERRAL_DEFAULTS.monthlyBudgetPctOfNetProfit, { min: 0, max: 100 }),
    monthlyBudgetCapPaise: envInt(env, RIDE_REFERRAL_ENV.monthlyBudgetCapPaise, RIDE_REFERRAL_DEFAULTS.monthlyBudgetCapPaise, { min: 0, max: 10_000_000_000 }),
    projectedMonthlyNetProfitPaise: envInt(env, RIDE_REFERRAL_ENV.projectedMonthlyNetProfitPaise, RIDE_REFERRAL_DEFAULTS.projectedMonthlyNetProfitPaise, { min: 0, max: 10_000_000_000 }),
    minTripDistanceKm: (() => {
      const raw = env?.[RIDE_REFERRAL_ENV.minTripDistanceKm];
      if (raw === undefined || raw === null || String(raw).trim() === '') {
        return RIDE_REFERRAL_DEFAULTS.minTripDistanceKm;
      }
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) return RIDE_REFERRAL_DEFAULTS.minTripDistanceKm;
      return Math.min(50, Math.max(0, parsed));
    })(),
  };
}

export function referralCaptainRewardTiers(
  config: Pick<
    RideReferralConfig,
    'captainBikeRewardPaise' | 'captainAutoRewardPaise' | 'captainCabRewardPaise'
  >,
) {
  return {
    bike: config.captainBikeRewardPaise,
    auto: config.captainAutoRewardPaise,
    cab: config.captainCabRewardPaise,
  };
}

export function captainQualificationRule(config: RideReferralConfig): string {
  return `captain_${config.captainQualifyTrips}_trips_in_${config.captainQualifyWindowDays}_days`;
}

export function customerQualificationRule(): string {
  return 'customer_first_completed_paid_ride';
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Human-typable 8-character referral code (no ambiguous 0/O/1/I/L). */
export function generateRideReferralCode(): string {
  let code = '';
  for (let i = 0; i < 8; i += 1) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

export function normalizeRideReferralCode(value: unknown): string {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .slice(0, 32);
}

export function isValidRideReferralCode(value: string): boolean {
  return /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$/.test(value);
}

export function hashRideReferralFingerprint(value: unknown): string | undefined {
  const text = String(value ?? '').trim();
  if (!text) return undefined;
  return createHash('sha256').update(text).digest('hex');
}

export function hashRideReferralPhone(value: unknown): string | undefined {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length < 10) return undefined;
  const normalized = digits.length > 10 ? digits.slice(-10) : digits;
  return createHash('sha256').update(`phone:${normalized}`).digest('hex');
}

export function rideReferralDeepLink(ownerType: RideReferralOwnerType, code: string): string {
  const base = ownerType === 'captain' ? 'wheelhouse-captain://invite' : 'wheelhouse://invite';
  return `${base}?code=${encodeURIComponent(code)}`;
}

export function rideReferralShareMessage(input: {
  ownerType: RideReferralOwnerType;
  code: string;
  config: RideReferralConfig;
}): string {
  const link = rideReferralDeepLink(input.ownerType, input.code);
  if (input.ownerType === 'captain') {
    return `Join Kwiqdo Pilot with my referral code ${input.code} and earn a ₹${Math.round(input.config.joiningBonusPaise / 100)} joining bonus after your first ${input.config.captainQualifyTrips} trips in ${input.config.captainQualifyWindowDays} days: ${link}`;
  }
  return `Ride with Kwiqdo using my referral code ${input.code} and earn a ₹${Math.round(input.config.joiningBonusPaise / 100)} ride bonus after your first paid ride: ${link}`;
}

export interface RideReferralCreditEventLike {
  referrerType?: string | null;
  referrerId?: string | null;
  refereeType?: string | null;
  refereeId?: string | null;
  referrerRewardPaise?: number | null;
  refereeRewardPaise?: number | null;
  referrerRewardedAt?: unknown;
  refereeRewardedAt?: unknown;
}

/**
 * Customer ride-discount credit balance from referral rewards:
 * credited referrer+referee rewards minus amounts already drawn by the
 * discount engine (non-reversed entries). Never negative.
 */
export function computeCustomerReferralCreditBalance(input: {
  customerId: string;
  events: RideReferralCreditEventLike[];
  drawnPaise: number;
}): number {
  const customerId = String(input.customerId ?? '').trim();
  if (!customerId) return 0;
  let credited = 0;
  for (const event of input.events ?? []) {
    if (
      String(event.referrerType ?? '').trim().toLowerCase() === 'customer' &&
      String(event.referrerId ?? '').trim() === customerId &&
      event.referrerRewardedAt
    ) {
      credited += Math.max(0, Math.trunc(Number(event.referrerRewardPaise) || 0));
    }
    if (
      String(event.refereeType ?? '').trim().toLowerCase() === 'customer' &&
      String(event.refereeId ?? '').trim() === customerId &&
      event.refereeRewardedAt
    ) {
      credited += Math.max(0, Math.trunc(Number(event.refereeRewardPaise) || 0));
    }
  }
  const drawn = Math.max(0, Math.trunc(Number(input.drawnPaise) || 0));
  return Math.max(0, credited - drawn);
}
