import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  RIDE_PAYMENT_MODES,
  type RidePaymentMode,
} from '../contracts/ride-domain';
import {
  isOnlineRidePaymentMode,
  type RideFinancialSnapshot,
} from './ride-financial.rules';

/**
 * Pure Local Rides split-instruction rules (Phase 5.2).
 *
 * Given an immutable ride financial snapshot, the rider's outstanding dues
 * magnitude and the ride payment mode, build one deterministic split/dues
 * instruction without touching any provider or database:
 *
 *   E = riderShare = riderFareNetPaise = F - C
 *   D = prior outstanding rider dues magnitude (positive paise)
 *   online / company_qr:
 *     duesOffset     = min(D, E)
 *     platformShare  = C + P_charge + duesOffset
 *     riderTransfer  = E - duesOffset
 *     remainingDues  = D - duesOffset
 *   cash:
 *     no gateway transfer; dues sit on the balance:
 *     duesAdded      = C + P_charge + tax + pass-through = T - E
 *     remainingDues  = D + duesAdded
 *
 * All money is non-negative safe integer paise; inconsistent snapshots, modes,
 * payment state, references or amounts fail closed. No gateway transfer,
 * hold, release or payout is executed here. Idempotency keys are deterministic
 * per ride/payment (company + ride + rider + payment id + mode).
 */

export const RIDE_SPLIT_INSTRUCTION_INVALID = 'RIDE_SPLIT_INSTRUCTION_INVALID';
export const RIDE_SPLIT_INSTRUCTION_ID_PREFIX = 'rsp_';
export const RIDE_SPLIT_IDEMPOTENCY_PREFIX = 'rsplit_';
export const RIDE_SPLIT_MAX_REFERENCE_LENGTH = 120;

export const RIDE_SPLIT_INSTRUCTION_DISCLOSURE =
  'Pure split instruction only (rides): no gateway capture, transfer, hold, release or payout was executed. Provider execution lands in Phase 5.3+ behind compliance gates.';

export type RideSplitInstructionKind = 'gateway_split' | 'cash_dues';
export type RideSplitInstructionStatus = 'instruction_only';

function invalid(message: string, reasonCode?: string): BadRequestException {
  return new BadRequestException({
    code: RIDE_SPLIT_INSTRUCTION_INVALID,
    ...(reasonCode ? { reasonCode } : {}),
    message,
  });
}

function requiredText(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw invalid(`${label} is required`, 'MISSING_IDENTITY');
  if (text.length > RIDE_SPLIT_MAX_REFERENCE_LENGTH) {
    throw invalid(
      `${label} must be ${RIDE_SPLIT_MAX_REFERENCE_LENGTH} characters or fewer`,
      'REFERENCE_TOO_LONG',
    );
  }
  return text;
}

function optionalText(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') {
    throw invalid(`${label} must be a string`, 'INVALID_REFERENCE');
  }
  const text = value.trim();
  if (!text) return undefined;
  if (text.length > RIDE_SPLIT_MAX_REFERENCE_LENGTH) {
    throw invalid(
      `${label} must be ${RIDE_SPLIT_MAX_REFERENCE_LENGTH} characters or fewer`,
      'REFERENCE_TOO_LONG',
    );
  }
  return text;
}

function paiseValue(
  value: unknown,
  label: string,
  options: { defaultValue?: number; reasonCode?: string } = {},
): number {
  if ((value === undefined || value === null) && options.defaultValue !== undefined) {
    return options.defaultValue;
  }
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw invalid(
      `${label} must be a non-negative safe integer paise amount`,
      options.reasonCode ?? 'INVALID_AMOUNT',
    );
  }
  return value;
}

function optionalPaise(
  value: unknown,
  label: string,
  options: { defaultValue?: number; reasonCode?: string } = {},
): number {
  if (value === undefined || value === null) return options.defaultValue ?? 0;
  return paiseValue(value, label, options);
}

function normalizePaymentMode(value: unknown, label: string): RidePaymentMode {
  const mode = String(value ?? '').trim().toLowerCase();
  if (!(RIDE_PAYMENT_MODES as readonly string[]).includes(mode)) {
    throw invalid(
      `${label} must be one of ${RIDE_PAYMENT_MODES.join(', ')}`,
      'INVALID_PAYMENT_MODE',
    );
  }
  return mode as RidePaymentMode;
}

function safeSum(parts: number[], label: string): number {
  let total = 0;
  for (const part of parts) {
    total += part;
    if (!Number.isSafeInteger(total)) {
      throw invalid(`${label} overflows the safe integer paise range`, 'AMOUNT_OVERFLOW');
    }
  }
  return total;
}

function hashSplitBasis(
  input: {
    companyId?: unknown;
    rideId?: unknown;
    riderId?: unknown;
    paymentId?: unknown;
    paymentMode?: unknown;
  },
  purpose: string,
): string {
  if (!input || typeof input !== 'object') {
    throw invalid('split identity input is required', 'MISSING_IDENTITY');
  }
  const companyId = requiredText(input.companyId, 'companyId');
  const rideId = requiredText(input.rideId, 'rideId');
  const riderId = optionalText(input.riderId, 'riderId') ?? '';
  const paymentId = requiredText(input.paymentId, 'paymentId');
  const paymentMode = normalizePaymentMode(input.paymentMode, 'paymentMode');
  return JSON.stringify(['ride_split_v1', purpose, companyId, rideId, riderId, paymentId, paymentMode]);
}

/** Deterministic split instruction id per company/ride/rider/payment/mode. */
export function deterministicRideSplitInstructionId(input: {
  companyId: string;
  rideId: string;
  riderId?: string;
  paymentId: string;
  paymentMode: string;
}): string {
  const digest = createHash('sha256')
    .update(hashSplitBasis(input, 'instruction'))
    .digest('hex');
  return `${RIDE_SPLIT_INSTRUCTION_ID_PREFIX}${digest.slice(0, 24)}`;
}

/**
 * Deterministic idempotency key per ride/payment: replaying the same
 * ride/payment/mode returns the same key; a different payment id, ride, mode
 * or tenant produces a different key.
 */
export function buildRideSplitIdempotencyKey(input: {
  companyId: string;
  rideId: string;
  riderId?: string;
  paymentId: string;
  paymentMode: string;
}): string {
  const digest = createHash('sha256')
    .update(hashSplitBasis(input, 'idempotency'))
    .digest('hex');
  return `${RIDE_SPLIT_IDEMPOTENCY_PREFIX}${digest.slice(0, 32)}`;
}

export interface BuildRideSplitInstructionInput {
  financial: RideFinancialSnapshot | Record<string, any>;
  /**
   * Outstanding rider dues magnitude (positive paise) before this instruction.
   * Omitted/null means zero.
   */
  duesPaise?: number | null;
  /** Payment mode; must match financial.paymentMode when both are present. */
  paymentMode?: RidePaymentMode | string | null;
  /**
   * Verified payment/collection reference. Defaults to the financial
   * snapshot's paymentReference; online/QR requires one, cash falls back to
   * `cash_<rideId>` when the snapshot has no reference.
   */
  paymentId?: string | null;
}

export interface RideSplitInstruction {
  instructionId: string;
  idempotencyKey: string;
  companyId: string;
  rideId: string;
  riderId: string;
  paymentId: string;
  paymentMode: RidePaymentMode;
  currency: 'INR';
  instructionKind: RideSplitInstructionKind;
  transferRequired: boolean;
  /** F: commission base / fare subtotal (excludes fee, tax, pass-through). */
  fareSubtotalPaise: number;
  /** C: locked commission. */
  commissionPaise: number;
  /** P_charge: platform fee charged to the customer (0 when waived). */
  platformFeeChargePaise: number;
  /** X: tax/GST pass-through component of the locked customer charge. */
  taxPaise: number;
  /** R: toll/parking pass-through component of the locked customer charge. */
  passThroughPaise: number;
  /** T: locked customer charge = F + P_charge + X + R. */
  grossChargePaise: number;
  /** E: rider share/entitlement = F - C = riderFareNetPaise. */
  riderSharePaise: number;
  /** D: prior outstanding rider dues magnitude. */
  priorDuesPaise: number;
  /** min(D, E) for gateway split; zero for cash. */
  duesOffsetPaise: number;
  /** Platform share retained from gateway capture (C + P_charge + offset; 0 for cash). */
  platformSharePaise: number;
  /** Amount transferred to the rider from gateway capture (E - offset; 0 for cash). */
  riderTransferPaise: number;
  /** New dues created by this instruction (cash: C + P + X + R; gateway split: 0). */
  duesAddedPaise: number;
  /** Rider dues magnitude after applying this instruction. */
  remainingDuesPaise: number;
  status: RideSplitInstructionStatus;
  executed: false;
  disclosure: string;
}

/**
 * Build one pure split/dues instruction from a completed, paid ride financial
 * snapshot. See the module header for the locked formulas.
 */
export function buildRideSplitInstruction(
  input: BuildRideSplitInstructionInput,
): RideSplitInstruction {
  if (!input || typeof input !== 'object') {
    throw invalid('split instruction input is required', 'INVALID_INPUT');
  }
  const financial = input.financial;
  if (!financial || typeof financial !== 'object' || Array.isArray(financial)) {
    throw invalid('financial snapshot is required', 'INVALID_INPUT');
  }

  const companyId = requiredText(financial.companyId, 'financial.companyId');
  const rideId = requiredText(financial.rideId, 'financial.rideId');
  const riderId = requiredText(financial.riderId, 'financial.riderId');
  const currency = String(financial.currency ?? '').trim().toUpperCase();
  if (currency !== 'INR') {
    throw invalid('financial.currency must be INR', 'UNSUPPORTED_CURRENCY');
  }

  const hasFinancialMode =
    financial.paymentMode !== undefined &&
    financial.paymentMode !== null &&
    String(financial.paymentMode).trim() !== '';
  const hasOverrideMode =
    input.paymentMode !== undefined &&
    input.paymentMode !== null &&
    String(input.paymentMode).trim() !== '';
  if (!hasFinancialMode && !hasOverrideMode) {
    throw invalid('paymentMode is required', 'INVALID_PAYMENT_MODE');
  }
  const financialMode = hasFinancialMode
    ? normalizePaymentMode(financial.paymentMode, 'financial.paymentMode')
    : undefined;
  const overrideMode = hasOverrideMode
    ? normalizePaymentMode(input.paymentMode, 'paymentMode')
    : undefined;
  if (financialMode && overrideMode && financialMode !== overrideMode) {
    throw invalid(
      `paymentMode ${overrideMode} does not match financial.paymentMode ${financialMode}`,
      'PAYMENT_MODE_MISMATCH',
    );
  }
  const paymentMode = (overrideMode ?? financialMode)!;

  const paymentStatus = String(financial.paymentStatus ?? '').trim().toLowerCase();
  if (paymentStatus !== 'paid') {
    throw invalid(
      'Ride payment must be captured (paymentStatus paid) before building a split instruction',
      'PAYMENT_NOT_CAPTURED',
    );
  }

  const fareSubtotalPaise = paiseValue(
    financial.fareSubtotalPaise,
    'financial.fareSubtotalPaise',
  );
  const commissionBasePaise =
    financial.commissionBasePaise === undefined || financial.commissionBasePaise === null
      ? fareSubtotalPaise
      : paiseValue(financial.commissionBasePaise, 'financial.commissionBasePaise');
  if (commissionBasePaise !== fareSubtotalPaise) {
    throw invalid(
      `financial.commissionBasePaise (${commissionBasePaise}) must equal financial.fareSubtotalPaise (${fareSubtotalPaise})`,
      'COMMISSION_BASE_MISMATCH',
    );
  }
  const commissionPaise = paiseValue(financial.commissionPaise, 'financial.commissionPaise');
  if (commissionPaise > commissionBasePaise) {
    throw invalid(
      'financial.commissionPaise cannot exceed the commission base',
      'COMMISSION_EXCEEDS_BASE',
    );
  }
  const riderSharePaise = paiseValue(financial.riderFareNetPaise, 'financial.riderFareNetPaise');
  if (riderSharePaise !== commissionBasePaise - commissionPaise) {
    throw invalid(
      `financial.riderFareNetPaise (${riderSharePaise}) must equal commission base - commission (${commissionBasePaise - commissionPaise})`,
      'RIDER_SHARE_MISMATCH',
    );
  }

  const platformFeeChargePaise = paiseValue(
    financial.platformFeeChargePaise,
    'financial.platformFeeChargePaise',
  );
  if (
    financial.platformFeePaise !== undefined &&
    financial.platformFeePaise !== null
  ) {
    const nominalFee = paiseValue(financial.platformFeePaise, 'financial.platformFeePaise');
    if (platformFeeChargePaise > nominalFee) {
      throw invalid(
        'financial.platformFeeChargePaise cannot exceed financial.platformFeePaise',
        'PLATFORM_FEE_MISMATCH',
      );
    }
  }
  if (financial.platformFeeWaived === true && platformFeeChargePaise !== 0) {
    throw invalid(
      'financial.platformFeeChargePaise must be 0 when the platform fee is waived',
      'PLATFORM_FEE_MISMATCH',
    );
  }

  const taxPaise = optionalPaise(financial.taxPaise, 'financial.taxPaise');
  const passThroughPaise = optionalPaise(
    financial.passThroughPaise,
    'financial.passThroughPaise',
  );
  const grossChargePaise = paiseValue(financial.totalChargePaise, 'financial.totalChargePaise');
  const computedGross = safeSum(
    [commissionBasePaise, platformFeeChargePaise, taxPaise, passThroughPaise],
    'financial.totalChargePaise',
  );
  if (computedGross !== grossChargePaise) {
    throw invalid(
      `financial.totalChargePaise (${grossChargePaise}) does not match computed customer charge (${computedGross})`,
      'TOTAL_CHARGE_MISMATCH',
    );
  }

  const priorDuesPaise =
    input.duesPaise === undefined || input.duesPaise === null
      ? 0
      : paiseValue(input.duesPaise, 'duesPaise', { reasonCode: 'INVALID_DUES' });

  const financialPaymentReference = optionalText(
    financial.paymentReference,
    'financial.paymentReference',
  );
  const explicitPaymentId = optionalText(input.paymentId, 'paymentId');
  const online = isOnlineRidePaymentMode(paymentMode);
  let paymentId: string;
  if (explicitPaymentId) {
    paymentId = explicitPaymentId;
  } else if (financialPaymentReference) {
    paymentId = financialPaymentReference;
  } else if (online) {
    throw invalid(
      'A verified payment reference (paymentId or financial.paymentReference) is required for online split instructions',
      'PAYMENT_REFERENCE_REQUIRED',
    );
  } else {
    paymentId = requiredText(`cash_${rideId}`, 'paymentId');
  }

  const idempotencyKey = buildRideSplitIdempotencyKey({
    companyId,
    rideId,
    riderId,
    paymentId,
    paymentMode,
  });
  const instructionId = deterministicRideSplitInstructionId({
    companyId,
    rideId,
    riderId,
    paymentId,
    paymentMode,
  });

  const cashDuesAddedPaise = safeSum(
    [commissionPaise, platformFeeChargePaise, taxPaise, passThroughPaise],
    'duesAddedPaise',
  );
  if (grossChargePaise - riderSharePaise !== cashDuesAddedPaise) {
    throw invalid(
      'financial snapshot does not reconcile locked charge minus rider share with cash dues',
      'CASH_DUES_MISMATCH',
    );
  }

  if (online) {
    const duesOffsetPaise = Math.min(priorDuesPaise, riderSharePaise);
    const platformSharePaise = safeSum(
      [commissionPaise, platformFeeChargePaise, duesOffsetPaise],
      'platformSharePaise',
    );
    const riderTransferPaise = riderSharePaise - duesOffsetPaise;
    const remainingDuesPaise = priorDuesPaise - duesOffsetPaise;
    return {
      instructionId,
      idempotencyKey,
      companyId,
      rideId,
      riderId,
      paymentId,
      paymentMode,
      currency: 'INR',
      instructionKind: 'gateway_split',
      transferRequired: riderTransferPaise > 0,
      fareSubtotalPaise,
      commissionPaise,
      platformFeeChargePaise,
      taxPaise,
      passThroughPaise,
      grossChargePaise,
      riderSharePaise,
      priorDuesPaise,
      duesOffsetPaise,
      platformSharePaise,
      riderTransferPaise,
      duesAddedPaise: 0,
      remainingDuesPaise,
      status: 'instruction_only',
      executed: false,
      disclosure: RIDE_SPLIT_INSTRUCTION_DISCLOSURE,
    };
  }

  const remainingDuesPaise = safeSum(
    [priorDuesPaise, cashDuesAddedPaise],
    'remainingDuesPaise',
  );
  return {
    instructionId,
    idempotencyKey,
    companyId,
    rideId,
    riderId,
    paymentId,
    paymentMode,
    currency: 'INR',
    instructionKind: 'cash_dues',
    transferRequired: false,
    fareSubtotalPaise,
    commissionPaise,
    platformFeeChargePaise,
    taxPaise,
    passThroughPaise,
    grossChargePaise,
    riderSharePaise,
    priorDuesPaise,
    duesOffsetPaise: 0,
    platformSharePaise: 0,
    riderTransferPaise: 0,
    duesAddedPaise: cashDuesAddedPaise,
    remainingDuesPaise,
    status: 'instruction_only',
    executed: false,
    disclosure: RIDE_SPLIT_INSTRUCTION_DISCLOSURE,
  };
}
