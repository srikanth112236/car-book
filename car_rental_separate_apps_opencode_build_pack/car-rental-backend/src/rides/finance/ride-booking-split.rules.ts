import { BadRequestException } from '@nestjs/common';
import { istDayKey } from '../contracts/ride-money.rules';
import {
  DEFAULT_RIDE_BOOKING_PAYMENT_MODE,
  DEFAULT_RIDE_PAYOUT_SPEED_SLAB,
  RIDE_BOOKING_PAYMENT_MODES,
  RIDE_PAYOUT_DAILY_LIMIT_CODE,
  RIDE_PAYOUT_DAILY_MAX_PER_DAY,
  RIDE_PAYOUT_SPEED_SLABS,
  type RideBookingPaymentMode,
  type RidePayoutSpeedSlab,
} from '../contracts/ride-domain';

export {
  DEFAULT_RIDE_BOOKING_PAYMENT_MODE,
  DEFAULT_RIDE_PAYOUT_SPEED_SLAB,
  RIDE_BOOKING_PAYMENT_MODES,
  RIDE_PAYOUT_DAILY_LIMIT_CODE,
  RIDE_PAYOUT_DAILY_MAX_PER_DAY,
  RIDE_PAYOUT_SPEED_SLABS,
  type RideBookingPaymentMode,
  type RidePayoutSpeedSlab,
};

/**
 * Pure Kwiqdo 70/30 booking-split rules.
 *
 * Two booking payment modes are supported:
 *  - `split_70_30` (default): the pilot collects ~70% of the fare directly
 *    (cash or personal UPI) at drop-off and the company collects the rest
 *    online. `companyCollectPaise` always covers at least commission +
 *    platform fee (fee is 0 on an active Pass), targeting ~30% of fare.
 *  - `online_100`: the customer pays 100% online; the pilot collects nothing
 *    at drop-off and their net earnings (fare - commission) are credited to
 *    the Kwiqdo Wallet.
 *
 * All money is non-negative integer paise. Helpers are pure and fail closed
 * on invalid input; they never touch the database or payment provider.
 */

export const RIDE_BOOKING_SPLIT_INVALID = 'RIDE_BOOKING_SPLIT_INVALID';
/** Company share target of the locked customer total charge (30%). */
export const KWIQDO_COMPANY_SHARE_BPS = 3000;

export const RIDE_BOOKING_SPLIT_DISCLOSURE =
  '70/30 split: pilot collects the direct share (cash / pilot UPI) at drop-off; Kwiqdo collects the company share online covering commission + platform fee, and any excess is credited to the pilot wallet. Online 100%: nothing to collect at drop-off; net earnings go to the Kwiqdo Wallet.';

export interface RideBookingSplitInput {
  bookingPaymentMode?: unknown;
  /** Locked customer total charge (fare subtotal + platform fee + tax) in paise. */
  totalFarePaise: unknown;
  commissionPaise: unknown;
  /** Platform fee actually charged (0 when waived by an active Pass). */
  platformFeePaise: unknown;
  /** Tax / GST charged on the fare (0 for zero-tax rate cards). Retained by the company. */
  taxPaise?: unknown;
}

export interface RideBookingSplitResult {
  currency: 'INR';
  bookingPaymentMode: RideBookingPaymentMode;
  totalFarePaise: number;
  commissionPaise: number;
  platformFeePaise: number;
  taxPaise: number;
  companyCollectPaise: number;
  pilotDirectPaise: number;
  pilotWalletCreditPaise: number;
  /** Commission + platform fee + tax retained by the company out of its online share. */
  companyRetainedPaise: number;
  companyShareTargetPaise: number;
  companyShareMinPaise: number;
  companyShareBps: number;
  disclosure: string;
}

function invalid(message: string, reasonCode = 'INVALID_AMOUNT'): BadRequestException {
  return new BadRequestException({
    code: RIDE_BOOKING_SPLIT_INVALID,
    reasonCode,
    message,
  });
}

function nonNegInt(value: unknown, label: string): number {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 0) {
    throw invalid(`${label} must be a non-negative safe integer paise amount`);
  }
  return num;
}

export function isRideBookingPaymentMode(value: unknown): value is RideBookingPaymentMode {
  return (
    typeof value === 'string' &&
    (RIDE_BOOKING_PAYMENT_MODES as readonly string[]).includes(value.trim().toLowerCase())
  );
}

/** Normalize a booking payment mode; returns fallback when omitted. */
export function normalizeRideBookingPaymentMode(
  value: unknown,
  fallback: RideBookingPaymentMode = DEFAULT_RIDE_BOOKING_PAYMENT_MODE,
  label = 'bookingPaymentMode',
): RideBookingPaymentMode {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const raw = String(value).trim().toLowerCase();
  if (!(RIDE_BOOKING_PAYMENT_MODES as readonly string[]).includes(raw)) {
    throw invalid(
      `${label} must be one of ${RIDE_BOOKING_PAYMENT_MODES.join(', ')}`,
      'INVALID_BOOKING_PAYMENT_MODE',
    );
  }
  return raw as RideBookingPaymentMode;
}

/**
 * Compute the split for a booking.
 *
 * `totalFarePaise` is the locked customer total charge (fare subtotal +
 * platform fee + tax). Allocations always sum back to the total charge:
 *
 * split_70_30:
 *   targetCompany  = round(totalCharge * 3000 / 10000)
 *   minCompany     = commission + platformFee
 *   companyCollect = min(totalCharge, max(targetCompany, minCompany))
 *   pilotDirect    = totalCharge - companyCollect
 *   walletCredit   = max(0, companyCollect - commission - platformFee - tax)
 *   companyRetained = companyCollect - walletCredit (commission + fee + tax, capped)
 *
 * online_100:
 *   companyCollect = totalCharge
 *   pilotDirect    = 0
 *   walletCredit   = max(0, totalCharge - commission - platformFee - tax)
 *   companyRetained = totalCharge - walletCredit (commission + fee + tax, capped)
 *
 * Tax is a company liability (never pilot earnings); pass-through (tolls) stays
 * with the pilot. Company retains commission + platform fee + tax; the
 * remainder of the online collection is credited to the pilot's Kwiqdo Wallet.
 */
export function computeRideBookingSplit(input: RideBookingSplitInput): RideBookingSplitResult {
  if (!input || typeof input !== 'object') {
    throw invalid('split input is required', 'INVALID_INPUT');
  }
  const bookingPaymentMode = normalizeRideBookingPaymentMode(input.bookingPaymentMode);
  const totalFarePaise = nonNegInt(input.totalFarePaise, 'totalFarePaise');
  const commissionPaise = nonNegInt(input.commissionPaise, 'commissionPaise');
  const platformFeePaise = nonNegInt(input.platformFeePaise, 'platformFeePaise');
  const taxPaise = nonNegInt(input.taxPaise ?? 0, 'taxPaise');
  if (commissionPaise > totalFarePaise) {
    throw invalid('commissionPaise cannot exceed totalFarePaise', 'COMMISSION_EXCEEDS_FARE');
  }

  const companyShareTargetPaise = Math.round(
    (totalFarePaise * KWIQDO_COMPANY_SHARE_BPS) / 10000,
  );
  const companyShareMinPaise = commissionPaise + platformFeePaise;

  let companyCollectPaise: number;
  let pilotDirectPaise: number;
  let pilotWalletCreditPaise: number;

  if (bookingPaymentMode === 'online_100') {
    companyCollectPaise = totalFarePaise;
    pilotDirectPaise = 0;
    pilotWalletCreditPaise = Math.max(
      0,
      totalFarePaise - commissionPaise - platformFeePaise - taxPaise,
    );
  } else {
    companyCollectPaise = Math.min(
      totalFarePaise,
      Math.max(companyShareTargetPaise, companyShareMinPaise),
    );
    pilotDirectPaise = Math.max(0, totalFarePaise - companyCollectPaise);
    pilotWalletCreditPaise = Math.max(
      0,
      companyCollectPaise - commissionPaise - platformFeePaise - taxPaise,
    );
  }
  const companyRetainedPaise = Math.max(0, companyCollectPaise - pilotWalletCreditPaise);

  return {
    currency: 'INR',
    bookingPaymentMode,
    totalFarePaise,
    commissionPaise,
    platformFeePaise,
    taxPaise,
    companyCollectPaise,
    pilotDirectPaise,
    pilotWalletCreditPaise,
    companyRetainedPaise,
    companyShareTargetPaise,
    companyShareMinPaise,
    companyShareBps: KWIQDO_COMPANY_SHARE_BPS,
    disclosure: RIDE_BOOKING_SPLIT_DISCLOSURE,
  };
}

/** Idempotent pure value: recompute only the pilot wallet credit from a split. */
export function computePilotWalletCreditFromSplit(
  split: Pick<
    RideBookingSplitResult,
    | 'bookingPaymentMode'
    | 'totalFarePaise'
    | 'commissionPaise'
    | 'platformFeePaise'
    | 'taxPaise'
    | 'companyCollectPaise'
  >,
): number {
  if (!split || typeof split !== 'object') {
    throw invalid('split is required', 'INVALID_INPUT');
  }
  const taxPaise = Math.max(0, Math.trunc(Number(split.taxPaise ?? 0) || 0));
  if (split.bookingPaymentMode === 'online_100') {
    return Math.max(
      0,
      split.totalFarePaise - split.commissionPaise - split.platformFeePaise - taxPaise,
    );
  }
  return Math.max(
    0,
    split.companyCollectPaise - split.commissionPaise - split.platformFeePaise - taxPaise,
  );
}

/**
 * Resolve the booking split fields to attach to a ride/fare breakdown, or
 * null for legacy rides without a booking payment mode (preserves the old
 * online/company_qr/cash behavior untouched).
 */
export function resolveRideBookingSplitFromRide(
  ride: Record<string, any> | null | undefined,
  fare: {
    totalChargePaise?: unknown;
    commissionPaise?: unknown;
    platformFeeChargePaise?: unknown;
    platformFeeWaived?: unknown;
    taxPaise?: unknown;
  },
): RideBookingSplitResult | null {
  const rawMode =
    ride?.bookingPaymentMode ??
    ride?.payment?.bookingPaymentMode ??
    ride?.fareBreakdown?.split?.bookingPaymentMode ??
    ride?.fareSnapshot?.bookingPaymentMode;
  if (!isRideBookingPaymentMode(rawMode)) return null;
  const totalFarePaise = nonNegInt(
    fare?.totalChargePaise ?? ride?.amountDuePaise ?? 0,
    'totalChargePaise',
  );
  const commissionPaise = nonNegInt(fare?.commissionPaise ?? 0, 'commissionPaise');
  const platformFeePaise = Math.max(
    0,
    Number(fare?.platformFeeWaived === true ? 0 : fare?.platformFeeChargePaise ?? 0) || 0,
  );
  const taxPaise = Math.max(0, Number(fare?.taxPaise ?? 0) || 0);
  return computeRideBookingSplit({
    bookingPaymentMode: rawMode,
    totalFarePaise,
    commissionPaise,
    platformFeePaise,
    taxPaise,
  });
}
