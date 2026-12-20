import { BadRequestException } from '@nestjs/common';
import {
  RIDE_PAYMENT_MODES,
  RIDE_PAYMENT_STATUSES,
  type RidePaymentMode,
} from '../contracts/ride-domain';
import {
  RIDE_PLATFORM_FEE_PAISE,
  commissionSlabForRideNumber,
  computeCommissionBasePaise,
  computeCommissionPaise,
  computeCustomerChargePaise,
  computeRideCommission,
  istDayKey,
  type RideCommissionResult,
} from '../contracts/ride-money.rules';

/**
 * Pure Local Rides financial-record rules (Phase 3.1).
 *
 * Builds the immutable `ride_financials` snapshot from a completed ride's
 * locked fare snapshot:
 *  - commission base = base + distance + time + night + waiting + pickup
 *    compensation + extra stop (excludes platform fee, tax, pass-through);
 *  - lock-once marginal slab position/rate per driver per IST day;
 *  - customer charge validated against fare + fee (0 when waived) + tax +
 *    pass-through;
 *  - all amounts are non-negative integer paise; inconsistent snapshots fail
 *    closed with `RIDE_FINANCIAL_SNAPSHOT_INVALID`.
 */

export const RIDE_FINANCIAL_SNAPSHOT_INVALID = 'RIDE_FINANCIAL_SNAPSHOT_INVALID';

const FARE_COMPONENT_FIELDS = [
  'baseFarePaise',
  'distanceFarePaise',
  'timeFarePaise',
  'nightFarePaise',
  'waitingFarePaise',
  'pickupCompensationPaise',
  'extraStopFarePaise',
] as const;

function invalid(message: string): BadRequestException {
  return new BadRequestException({ code: RIDE_FINANCIAL_SNAPSHOT_INVALID, message });
}

function requireString(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw invalid(`${label} is required`);
  return text;
}

function optionalString(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  return text || undefined;
}

function paiseOrUndefined(value: unknown, label: string): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw invalid(`${label} must be a non-negative integer paise amount`);
  }
  return num;
}

function parseDate(value: unknown, label: string): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(date.getTime())) throw invalid(`${label} must be a valid date`);
  return date;
}

/** Normalize/validate a payment mode from ride snapshot or override. */
export function resolveRideFinancialPaymentMode(
  ride: any,
  override?: string | null,
): RidePaymentMode {
  const raw =
    override !== undefined && override !== null && String(override).trim() !== ''
      ? String(override).trim().toLowerCase()
      : String(ride?.paymentMode ?? ride?.payment?.mode ?? '').trim().toLowerCase();
  if (!(RIDE_PAYMENT_MODES as readonly string[]).includes(raw)) {
    throw invalid(`paymentMode must be one of ${RIDE_PAYMENT_MODES.join(', ')}`);
  }
  return raw as RidePaymentMode;
}

/** Online share counts `online` and `company_qr` (cash/personal QR excluded). */
export function isOnlineRidePaymentMode(mode: unknown): boolean {
  const value = String(mode ?? '').trim().toLowerCase();
  return value === 'online' || value === 'company_qr';
}

export interface BuildRideFinancialInput {
  ride: Record<string, any>;
  /** Atomic per-driver per-IST-day position (1..N) assigned by the counter. */
  rideNumberToday: number;
  completedAt?: Date | string | null;
  now?: Date;
  companyId?: string;
  riderId?: string;
  vehicleId?: string;
  paymentMode?: string;
  paymentStatus?: string;
  /** Rider compliance slab/abuse override rate (bps), locks commission rate. */
  commissionRateOverrideBps?: number | null;
  commissionOverrideReason?: string;
}

export interface RideFinancialSnapshot {
  rideId: string;
  companyId: string;
  customerId?: string;
  riderId: string;
  vehicleId?: string;
  zoneId?: string;
  vehicleClass?: string;
  currency: 'INR';
  completedAt: Date;
  istDayKey: string;
  rideNumberToday: number;
  slabNumber: number;
  rateBps: number;
  ratePercent: number;
  rateLocked: true;
  slabOverrideApplied: boolean;
  slabOverrideRateBps?: number;
  commissionSlab: {
    number: number;
    slab: number;
    fromRide: number;
    toRide: number | null;
    rateBps: number;
  };
  baseFarePaise: number;
  distanceFarePaise: number;
  timeFarePaise: number;
  nightFarePaise: number;
  waitingFarePaise: number;
  pickupCompensationPaise: number;
  extraStopFarePaise: number;
  fareSubtotalPaise: number;
  commissionBasePaise: number;
  commissionPaise: number;
  riderFareNetPaise: number;
  platformFeePaise: number;
  platformFeeChargePaise: number;
  taxPaise: number;
  passThroughPaise: number;
  totalChargePaise: number;
  passApplied: boolean;
  platformFeeWaived: boolean;
  paymentMode: RidePaymentMode;
  paymentStatus: string;
  amountDuePaise: number;
  amountPaidPaise: number;
  paidAt?: Date;
  paymentReference?: string;
  rateCardId?: string;
  rateCardVersion?: number;
  rateCardSnapshot: Record<string, any>;
  fareSnapshot: Record<string, any>;
  appliedSnapshot: Record<string, any>;
  waitingSnapshot: Record<string, any>;
  commissionResult: RideCommissionResult;
}

/** Resolve/validate the completion timestamp used for `completedAt` + IST day key. */
export function resolveRideFinancialCompletedAt(
  ride: any,
  completedAt?: Date | string | null,
  now?: Date,
): Date {
  return (
    parseDate(completedAt, 'completedAt') ??
    parseDate(ride?.completedAt, 'ride.completedAt') ??
    parseDate(now, 'now') ??
    new Date()
  );
}

export function buildRideFinancialSnapshot(input: BuildRideFinancialInput): RideFinancialSnapshot {
  if (!input || typeof input !== 'object' || !input.ride || typeof input.ride !== 'object') {
    throw invalid('ride snapshot is required');
  }
  const ride = input.ride;
  const rideId = requireString(ride.rideId, 'rideId');
  const companyId = requireString(input.companyId ?? ride.companyId, 'companyId');
  const riderId = requireString(
    input.riderId ?? ride.assignment?.riderId ?? ride.riderId,
    'riderId',
  );
  const completedAt = resolveRideFinancialCompletedAt(ride, input.completedAt, input.now);
  const dayKey = istDayKey(completedAt);
  const paymentMode = resolveRideFinancialPaymentMode(ride, input.paymentMode);
  const rawPaymentStatus = String(
    input.paymentStatus ?? ride.paymentStatus ?? ride.payment?.status ?? 'pending',
  )
    .trim()
    .toLowerCase();
  if (!(RIDE_PAYMENT_STATUSES as readonly string[]).includes(rawPaymentStatus)) {
    throw invalid(`paymentStatus must be one of ${RIDE_PAYMENT_STATUSES.join(', ')}`);
  }

  const fareSnapshot: Record<string, any> =
    ride.fareSnapshot && typeof ride.fareSnapshot === 'object'
      ? ride.fareSnapshot
      : ride.fare && typeof ride.fare === 'object'
        ? ride.fare
        : {};

  const components: Record<string, number> = {};
  let hasAnyComponent = false;
  for (const field of FARE_COMPONENT_FIELDS) {
    const value = paiseOrUndefined(fareSnapshot[field], `fareSnapshot.${field}`);
    if (value !== undefined) hasAnyComponent = true;
    components[field] = value ?? 0;
  }
  const snapshotFareSubtotal = paiseOrUndefined(
    fareSnapshot.fareSubtotalPaise,
    'fareSnapshot.fareSubtotalPaise',
  );
  let commissionBasePaise: number;
  if (hasAnyComponent) {
    commissionBasePaise = computeCommissionBasePaise(components);
    if (snapshotFareSubtotal !== undefined && snapshotFareSubtotal !== commissionBasePaise) {
      throw invalid(
        `fareSnapshot.fareSubtotalPaise (${snapshotFareSubtotal}) must equal the commission base (${commissionBasePaise})`,
      );
    }
  } else if (snapshotFareSubtotal !== undefined) {
    commissionBasePaise = snapshotFareSubtotal;
    components.baseFarePaise = snapshotFareSubtotal;
  } else {
    commissionBasePaise = 0;
  }

  const platformFeePaise =
    paiseOrUndefined(fareSnapshot.platformFeePaise, 'fareSnapshot.platformFeePaise') ??
    RIDE_PLATFORM_FEE_PAISE;
  const snapshotPlatformFeeCharge = paiseOrUndefined(
    fareSnapshot.platformFeeChargePaise,
    'fareSnapshot.platformFeeChargePaise',
  );
  const platformFeeWaived =
    snapshotPlatformFeeCharge !== undefined
      ? snapshotPlatformFeeCharge === 0 && platformFeePaise > 0
      : ride.platformFeeWaived === true;
  const taxPaise = paiseOrUndefined(fareSnapshot.taxPaise, 'fareSnapshot.taxPaise') ?? 0;
  const passThroughPaise =
    paiseOrUndefined(fareSnapshot.passThroughPaise, 'fareSnapshot.passThroughPaise') ?? 0;
  const charge = computeCustomerChargePaise({
    fareSubtotalPaise: commissionBasePaise,
    platformFeePaise,
    platformFeeWaived,
    taxPaise,
    passThroughPaise,
  });
  if (
    snapshotPlatformFeeCharge !== undefined &&
    snapshotPlatformFeeCharge !== charge.platformFeeChargePaise
  ) {
    throw invalid(
      `fareSnapshot.platformFeeChargePaise (${snapshotPlatformFeeCharge}) does not match computed fee charge (${charge.platformFeeChargePaise})`,
    );
  }
  const snapshotTotal = paiseOrUndefined(fareSnapshot.totalChargePaise, 'fareSnapshot.totalChargePaise');
  if (snapshotTotal !== undefined && snapshotTotal !== charge.totalChargePaise) {
    throw invalid(
      `fareSnapshot.totalChargePaise (${snapshotTotal}) does not match computed customer charge (${charge.totalChargePaise})`,
    );
  }

  const amountPaidPaise =
    paiseOrUndefined(ride.amountPaidPaise, 'ride.amountPaidPaise') ?? 0;
  const paidAt = parseDate(ride.paidAt ?? ride.payment?.paidAt, 'ride.paidAt') ?? undefined;
  const paymentReference = optionalString(ride.paymentReference ?? ride.payment?.paymentReference);
  const rateCardVersionRaw = ride.rateCardVersion;
  const rateCardVersion =
    rateCardVersionRaw !== undefined && rateCardVersionRaw !== null && Number.isFinite(Number(rateCardVersionRaw))
      ? Math.trunc(Number(rateCardVersionRaw))
      : undefined;

  const baseCommissionResult = computeRideCommission({
    rideNumberToday: input.rideNumberToday,
    commissionBasePaise,
  });
  const slab = commissionSlabForRideNumber(input.rideNumberToday);
  let overrideRateBps: number | undefined;
  if (input.commissionRateOverrideBps !== undefined && input.commissionRateOverrideBps !== null) {
    const parsed = Number(input.commissionRateOverrideBps);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 10_000) {
      throw invalid('commissionRateOverrideBps must be an integer between 0 and 10000');
    }
    overrideRateBps = parsed;
  }
  const slabOverrideApplied = overrideRateBps !== undefined;
  const effectiveRateBps = overrideRateBps !== undefined ? overrideRateBps : baseCommissionResult.rateBps;
  const commissionPaise = slabOverrideApplied
    ? computeCommissionPaise(commissionBasePaise, effectiveRateBps)
    : baseCommissionResult.commissionPaise;
  const commissionResult: RideCommissionResult = {
    ...baseCommissionResult,
    rateBps: effectiveRateBps,
    ratePercent: effectiveRateBps / 100,
    commissionPaise,
    riderFareNetPaise: commissionBasePaise - commissionPaise,
  };

  return {
    rideId,
    companyId,
    ...(optionalString(ride.customerId) ? { customerId: optionalString(ride.customerId) } : {}),
    riderId,
    ...(optionalString(input.vehicleId ?? ride.assignment?.vehicleId ?? ride.vehicleId)
      ? { vehicleId: optionalString(input.vehicleId ?? ride.assignment?.vehicleId ?? ride.vehicleId) }
      : {}),
    ...(optionalString(ride.zoneId) ? { zoneId: optionalString(ride.zoneId) } : {}),
    ...(optionalString(ride.vehicleClass) ? { vehicleClass: optionalString(ride.vehicleClass) } : {}),
    currency: 'INR',
    completedAt,
    istDayKey: dayKey,
    rideNumberToday: commissionResult.rideNumberToday,
    slabNumber: commissionResult.slabNumber,
    rateBps: commissionResult.rateBps,
    ratePercent: commissionResult.ratePercent,
    rateLocked: true,
    slabOverrideApplied,
    ...(slabOverrideApplied ? { slabOverrideRateBps: effectiveRateBps } : {}),
    commissionSlab: {
      number: slab.slab,
      slab: slab.slab,
      fromRide: slab.fromRide,
      toRide: slab.toRide,
      rateBps: effectiveRateBps,
    },
    baseFarePaise: components.baseFarePaise,
    distanceFarePaise: components.distanceFarePaise,
    timeFarePaise: components.timeFarePaise,
    nightFarePaise: components.nightFarePaise,
    waitingFarePaise: components.waitingFarePaise,
    pickupCompensationPaise: components.pickupCompensationPaise,
    extraStopFarePaise: components.extraStopFarePaise,
    fareSubtotalPaise: commissionBasePaise,
    commissionBasePaise: commissionResult.commissionBasePaise,
    commissionPaise: commissionResult.commissionPaise,
    riderFareNetPaise: commissionResult.riderFareNetPaise,
    platformFeePaise: charge.platformFeePaise,
    platformFeeChargePaise: charge.platformFeeChargePaise,
    taxPaise: charge.taxPaise,
    passThroughPaise: charge.passThroughPaise,
    totalChargePaise: charge.totalChargePaise,
    passApplied: ride.passApplied === true,
    platformFeeWaived,
    paymentMode,
    paymentStatus: rawPaymentStatus,
    amountDuePaise: charge.totalChargePaise,
    amountPaidPaise,
    ...(paidAt ? { paidAt } : {}),
    ...(paymentReference ? { paymentReference } : {}),
    ...(optionalString(ride.rateCardId) ? { rateCardId: optionalString(ride.rateCardId) } : {}),
    ...(rateCardVersion !== undefined ? { rateCardVersion } : {}),
    rateCardSnapshot:
      ride.rateCardSnapshot && typeof ride.rateCardSnapshot === 'object'
        ? { ...ride.rateCardSnapshot }
        : {},
    fareSnapshot: { ...fareSnapshot },
    appliedSnapshot:
      ride.appliedSnapshot && typeof ride.appliedSnapshot === 'object'
        ? { ...ride.appliedSnapshot }
        : {},
    waitingSnapshot:
      ride.waiting && typeof ride.waiting === 'object' ? { ...ride.waiting } : {},
    commissionResult,
  };
}
