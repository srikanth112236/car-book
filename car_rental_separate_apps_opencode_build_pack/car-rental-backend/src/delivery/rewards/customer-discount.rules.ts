/**
 * Customer instant ride-discount rules (v3).
 *
 * Locked defaults (Phase 4 alignment):
 *  - No Pass: 5% off on completed rides 1, 3, 5 of the IST month.
 *    Caps: Rs 30/ride and Rs 149/month.
 *  - With Rs 99 Pass: 10% off every ride. Caps: Rs 50/ride and Rs 349/month.
 *  - Qualifying rides must have fare >= Rs 60 (6,000 paise).
 *  - Platform-funded, applied to fare before tax/fees; commission is calculated
 *    on the original gross fare.
 *
 * Pure module (no I/O). Phase 1 uses it for program defaults/config + admin
 * simulator; Phase 2 wires the reservation/redemption service.
 */

import {
  REWARDS_V3_DISCOUNT_NO_PASS_MONTHLY_CAP_PAISE,
  REWARDS_V3_DISCOUNT_PASS_MONTHLY_CAP_PAISE,
  REWARDS_V3_MIN_TRIP_FARE_PAISE,
} from './reward-v3.rules';
import {
  kwiqdoQualifyingFareFloorPaise,
  resolveKwiqdoPassDiscountBps,
  resolveKwiqdoVehicleCategory,
} from '../../rides/pricing/ride-kwiqdo.rules';

export type CustomerDiscountFunding = 'platform';
export type CustomerDiscountBase = 'fare_before_tax';

export interface CustomerDiscountConfig {
  noPassBps: number;
  passBps: number;
  noPassRideOrdinals: number[];
  passAllRides: boolean;
  noPassPerRideCapPaise: number;
  noPassMonthlyCapPaise: number;
  passPerRideCapPaise: number;
  passMonthlyCapPaise: number;
  /** Minimum fare (paise) for a completed ride to count/appear eligible. */
  minTripFarePaise: number;
  funding: CustomerDiscountFunding;
  base: CustomerDiscountBase;
}

export const DEFAULT_CUSTOMER_DISCOUNT_NO_PASS_BPS = 500; // 5%
export const DEFAULT_CUSTOMER_DISCOUNT_PASS_BPS = 1000; // 10%
export const DEFAULT_CUSTOMER_DISCOUNT_NO_PASS_ORDINALS = [1, 3, 5] as const;
export const DEFAULT_CUSTOMER_DISCOUNT_NO_PASS_PER_RIDE_CAP_PAISE = 3_000; // Rs 30
export const DEFAULT_CUSTOMER_DISCOUNT_NO_PASS_MONTHLY_CAP_PAISE =
  REWARDS_V3_DISCOUNT_NO_PASS_MONTHLY_CAP_PAISE; // Rs 149
export const DEFAULT_CUSTOMER_DISCOUNT_PASS_PER_RIDE_CAP_PAISE = 5_000; // Rs 50
export const DEFAULT_CUSTOMER_DISCOUNT_PASS_MONTHLY_CAP_PAISE =
  REWARDS_V3_DISCOUNT_PASS_MONTHLY_CAP_PAISE; // Rs 349
export const DEFAULT_CUSTOMER_DISCOUNT_MIN_TRIP_FARE_PAISE = REWARDS_V3_MIN_TRIP_FARE_PAISE;

export const DEFAULT_CUSTOMER_DISCOUNT_CONFIG: CustomerDiscountConfig = {
  noPassBps: DEFAULT_CUSTOMER_DISCOUNT_NO_PASS_BPS,
  passBps: DEFAULT_CUSTOMER_DISCOUNT_PASS_BPS,
  noPassRideOrdinals: [...DEFAULT_CUSTOMER_DISCOUNT_NO_PASS_ORDINALS],
  passAllRides: true,
  noPassPerRideCapPaise: DEFAULT_CUSTOMER_DISCOUNT_NO_PASS_PER_RIDE_CAP_PAISE,
  noPassMonthlyCapPaise: DEFAULT_CUSTOMER_DISCOUNT_NO_PASS_MONTHLY_CAP_PAISE,
  passPerRideCapPaise: DEFAULT_CUSTOMER_DISCOUNT_PASS_PER_RIDE_CAP_PAISE,
  passMonthlyCapPaise: DEFAULT_CUSTOMER_DISCOUNT_PASS_MONTHLY_CAP_PAISE,
  minTripFarePaise: DEFAULT_CUSTOMER_DISCOUNT_MIN_TRIP_FARE_PAISE,
  funding: 'platform',
  base: 'fare_before_tax',
};

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

export function normalizeCustomerDiscountOrdinals(
  value: unknown,
  fallback: readonly number[] = DEFAULT_CUSTOMER_DISCOUNT_NO_PASS_ORDINALS,
): number[] {
  const source = Array.isArray(value) ? value : [];
  const cleaned = source
    .map((entry) => Number(entry))
    .filter((entry) => Number.isFinite(entry) && Number.isInteger(entry) && entry >= 1 && entry <= 100)
    .map((entry) => Math.trunc(entry));
  const unique = [...new Set(cleaned)].sort((a, b) => a - b);
  if (unique.length > 0) return unique;
  return [...fallback];
}

export function normalizeCustomerDiscountConfig(
  input?: Partial<CustomerDiscountConfig> | Record<string, any> | null,
): CustomerDiscountConfig {
  const src = input ?? {};
  return {
    noPassBps: clampInt(
      src.noPassBps,
      DEFAULT_CUSTOMER_DISCOUNT_CONFIG.noPassBps,
      0,
      10_000,
    ),
    passBps: clampInt(src.passBps, DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passBps, 0, 10_000),
    noPassRideOrdinals: normalizeCustomerDiscountOrdinals(src.noPassRideOrdinals),
    passAllRides:
      src.passAllRides === undefined || src.passAllRides === null
        ? DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passAllRides
        : Boolean(src.passAllRides),
    noPassPerRideCapPaise: clampInt(
      src.noPassPerRideCapPaise,
      DEFAULT_CUSTOMER_DISCOUNT_CONFIG.noPassPerRideCapPaise,
      0,
      1_000_000_000,
    ),
    noPassMonthlyCapPaise: clampInt(
      src.noPassMonthlyCapPaise,
      DEFAULT_CUSTOMER_DISCOUNT_CONFIG.noPassMonthlyCapPaise,
      0,
      1_000_000_000,
    ),
    passPerRideCapPaise: clampInt(
      src.passPerRideCapPaise,
      DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passPerRideCapPaise,
      0,
      1_000_000_000,
    ),
    passMonthlyCapPaise: clampInt(
      src.passMonthlyCapPaise,
      DEFAULT_CUSTOMER_DISCOUNT_CONFIG.passMonthlyCapPaise,
      0,
      1_000_000_000,
    ),
    minTripFarePaise: clampInt(
      src.minTripFarePaise,
      DEFAULT_CUSTOMER_DISCOUNT_CONFIG.minTripFarePaise,
      0,
      1_000_000_000,
    ),
    funding: 'platform',
    base: 'fare_before_tax',
  };
}

/** Read the discount config from a persisted program doc (or defaults). */
export function customerDiscountConfigFromProgram(
  program: Record<string, any> | null | undefined,
): CustomerDiscountConfig {
  return normalizeCustomerDiscountConfig({
    noPassBps: program?.customerDiscountNoPassBps,
    passBps: program?.customerDiscountPassBps,
    noPassRideOrdinals: program?.customerDiscountNoPassRideOrdinals,
    passAllRides: program?.customerDiscountPassAllRides,
    noPassPerRideCapPaise: program?.customerDiscountNoPassPerRideCapPaise,
    noPassMonthlyCapPaise: program?.customerDiscountNoPassMonthlyCapPaise,
    passPerRideCapPaise: program?.customerDiscountPassPerRideCapPaise,
    passMonthlyCapPaise: program?.customerDiscountPassMonthlyCapPaise,
    minTripFarePaise: program?.customerDiscountMinTripFarePaise,
    funding: program?.customerDiscountFunding,
    base: program?.customerDiscountBase,
  });
}

function formatDiscountRupees(paise: number): string {
  const rupees = Math.round(Math.max(0, paise) / 100);
  return `₹${rupees.toLocaleString('en-IN')}`;
}

function formatDiscountPercent(bps: number): string {
  const pct = Math.round((bps / 100) * 100) / 100;
  return `${pct}%`;
}

export function customerDiscountRuleLabel(input: {
  config?: Partial<CustomerDiscountConfig> | Record<string, any> | null;
  passActive?: boolean;
}): string {
  const config = normalizeCustomerDiscountConfig(input?.config);
  if (input?.passActive === true) {
    return `${formatDiscountPercent(config.passBps)} off every ride (up to ${formatDiscountRupees(config.passPerRideCapPaise)}/ride, ${formatDiscountRupees(config.passMonthlyCapPaise)}/month)`;
  }
  return `${formatDiscountPercent(config.noPassBps)} off on rides ${config.noPassRideOrdinals.join(', ')} (up to ${formatDiscountRupees(config.noPassPerRideCapPaise)}/ride, ${formatDiscountRupees(config.noPassMonthlyCapPaise)}/month)`;
}

export interface CustomerDiscountResolution {
  passActive: boolean;
  rideOrdinal: number;
  farePaise: number;
  eligible: boolean;
  rateBps: number;
  perRideCapPaise: number;
  monthlyCapPaise: number;
  monthlyUsedPaise: number;
  monthlyReservedPaise: number;
  /** Remaining monthly cap before this ride's discount. */
  monthlyRemainingPaise: number;
  appliedPaise: number;
  /** Remaining monthly cap after applying this ride's discount. */
  monthlyRemainingAfterPaise: number;
  ruleLabel: string;
  funding: CustomerDiscountFunding;
  base: CustomerDiscountBase;
}

export function resolveCustomerDiscount(input: {
  config?: Partial<CustomerDiscountConfig> | Record<string, any> | null;
  passActive?: boolean;
  rideOrdinal?: number;
  farePaise?: number;
  monthlyUsedPaise?: number;
  monthlyReservedPaise?: number;
  /** Optional vehicle class/category for tuned per-vehicle qualifying fare floors. */
  vehicleClass?: unknown;
}): CustomerDiscountResolution {
  const config = normalizeCustomerDiscountConfig(input?.config);
  const passActive = input?.passActive === true;
  const rideOrdinal = Math.max(0, Math.floor(Number(input?.rideOrdinal) || 0));
  const farePaise = Math.max(0, Math.floor(Number(input?.farePaise) || 0));
  const monthlyUsedPaise = Math.max(0, Math.floor(Number(input?.monthlyUsedPaise) || 0));
  const monthlyReservedPaise = Math.max(0, Math.floor(Number(input?.monthlyReservedPaise) || 0));
  // Tuned Kwiqdo: vehicle-specific qualifying ride floor (bike Rs 40 / auto
  // Rs 60 / cab Rs 200) when a vehicle class is supplied; legacy rows keep the
  // configured default floor.
  const minTripFarePaise =
    input?.vehicleClass !== undefined &&
    input?.vehicleClass !== null &&
    resolveKwiqdoVehicleCategory(input.vehicleClass)
      ? kwiqdoQualifyingFareFloorPaise(input.vehicleClass)
      : Math.max(0, config.minTripFarePaise);

  const rateBps = passActive
    ? resolveKwiqdoPassDiscountBps(`${rideOrdinal}:${farePaise}`)
    : config.noPassBps;
  const perRideCapPaise = passActive
    ? config.passPerRideCapPaise
    : config.noPassPerRideCapPaise;
  const monthlyCapPaise = passActive
    ? config.passMonthlyCapPaise
    : config.noPassMonthlyCapPaise;
  const monthlyRemainingPaise = Math.max(
    0,
    monthlyCapPaise - monthlyUsedPaise - monthlyReservedPaise,
  );

  const ordinalEligible = passActive
    ? config.passAllRides || config.noPassRideOrdinals.includes(rideOrdinal)
    : config.noPassRideOrdinals.includes(rideOrdinal);
  const eligible =
    rideOrdinal >= 1 &&
    farePaise >= minTripFarePaise &&
    farePaise > 0 &&
    rateBps > 0 &&
    perRideCapPaise > 0 &&
    monthlyCapPaise > 0 &&
    monthlyRemainingPaise > 0 &&
    ordinalEligible;
  const rawPaise = Math.floor((farePaise * rateBps) / 10_000);
  const appliedPaise = eligible ? Math.min(rawPaise, perRideCapPaise, monthlyRemainingPaise) : 0;

  return {
    passActive,
    rideOrdinal,
    farePaise,
    eligible: eligible && appliedPaise > 0,
    rateBps,
    perRideCapPaise,
    monthlyCapPaise,
    monthlyUsedPaise,
    monthlyReservedPaise,
    monthlyRemainingPaise,
    appliedPaise,
    monthlyRemainingAfterPaise: Math.max(0, monthlyRemainingPaise - appliedPaise),
    ruleLabel: customerDiscountRuleLabel({ config, passActive }),
    funding: config.funding,
    base: config.base,
  };
}
