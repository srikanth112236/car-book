import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  RIDES_FEATURE_FLAGS,
  RIDE_PAYMENT_MODES,
  RIDE_SETTLEMENT_MODES,
  type RidePaymentMode,
  type RideSettlementMode,
} from '../contracts/ride-domain';
import { isOnlineRidePaymentMode } from './ride-financial.rules';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import {
  buildRideSplitIdempotencyKey,
  buildRideSplitInstruction,
  deterministicRideSplitInstructionId,
  type RideSplitInstruction,
} from './ride-split.rules';
import {
  RIDE_PAYOUT_DEV_TRANSFER_DISCLOSURE,
  RIDE_PAYOUT_LIVE_TRANSFER_DISCLOSURE,
} from './ride-payout-provider.rules';
import {
  isRidePaymentProduction,
  resolveRideDropOtpVerifiedAt,
  resolveRideSettlementMode,
} from './ride-payment.rules';
import { assertRideZoneSettlementFeature } from './ride-launch-gating.rules';

/**
 * Pure Local Rides settlement transfer rules (Phase 5.3).
 *
 * Implements the deterministic split-transfer state machine on top of the
 * Phase 5.2 split instruction builder:
 *
 *   pending -> on_hold -> processing -> paid
 *                    \-> failed -> (status check required) -> processing/paid
 *   paid -> reversed
 *   pending/on_hold/failed -> cancelled
 *
 * Release is only allowed once drop OTP verification or ride completion is
 * verified (or immediately when the transfer is created for an already
 * verified completion). A transfer is never retried blindly: after any failed
 * or ambiguous attempt the provider transfer status must be queried first.
 *
 * No I/O happens here; services persist rows and call the payout provider.
 */

export const RIDE_SETTLEMENT_TRANSFER_STATUSES = [
  'pending',
  'on_hold',
  'processing',
  'paid',
  'failed',
  'reversed',
  'cancelled',
] as const;
export type RideSettlementTransferStatus = (typeof RIDE_SETTLEMENT_TRANSFER_STATUSES)[number];

export const RIDE_TRANSFER_PROVIDER_STATUSES = [
  'not_found',
  'on_hold',
  'processing',
  'paid',
  'failed',
  'reversed',
  'cancelled',
] as const;
export type RideTransferProviderStatus = (typeof RIDE_TRANSFER_PROVIDER_STATUSES)[number];

export const RIDE_SETTLEMENT_TRANSFER_INVALID = 'RIDE_SETTLEMENT_TRANSFER_INVALID';
export const RIDE_SETTLEMENT_TRANSFER_NOT_FOUND = 'RIDE_SETTLEMENT_TRANSFER_NOT_FOUND';
export const RIDE_SETTLEMENT_TRANSFER_ID_PREFIX = 'stf_';
export const RIDE_SETTLEMENT_TRANSFER_EXCEPTION_PREFIX = 'sex_';
export const RIDE_TRANSFER_HELD_STALE_HOURS_DEFAULT = 24;

export const RIDE_SETTLEMENT_TRANSFER_DISCLOSURE =
  'Settlement transfer state machine only (rides): no live money moves unless a live Route/payout provider is configured and payout readiness + compliance gates pass. Dev adapters never mark paid.';

const PROVIDER_STATUS_ALIASES: Record<string, RideSettlementTransferStatus> = {
  created: 'on_hold',
  pending: 'on_hold',
  queued: 'on_hold',
  on_hold: 'on_hold',
  onhold: 'on_hold',
  held: 'on_hold',
  hold: 'on_hold',
  authorized: 'on_hold',
  processing: 'processing',
  initiated: 'processing',
  in_transit: 'processing',
  in_transit_to_recipient: 'processing',
  under_process: 'processing',
  released: 'processing',
  processed: 'paid',
  paid: 'paid',
  settled: 'paid',
  completed: 'paid',
  success: 'paid',
  succeeded: 'paid',
  credited: 'paid',
  captured: 'paid',
  failed: 'failed',
  failure: 'failed',
  rejected: 'failed',
  declined: 'failed',
  error: 'failed',
  reversed: 'reversed',
  reversal: 'reversed',
  refunded: 'reversed',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  cancel: 'cancelled',
};

export function isRideSettlementTransferStatus(value: unknown): value is RideSettlementTransferStatus {
  return (
    typeof value === 'string' &&
    (RIDE_SETTLEMENT_TRANSFER_STATUSES as readonly string[]).includes(value)
  );
}

export function normalizeRideSettlementTransferStatus(
  value: unknown,
  label = 'transfer status',
): RideSettlementTransferStatus {
  const text = String(value ?? '').trim().toLowerCase();
  if (!isRideSettlementTransferStatus(text)) {
    throw invalid(`${label} must be one of ${RIDE_SETTLEMENT_TRANSFER_STATUSES.join(', ')}`);
  }
  return text as RideSettlementTransferStatus;
}

/** Normalize a provider transfer status string to the internal transfer status. */
export function normalizeRideTransferProviderStatus(
  value: unknown,
): RideSettlementTransferStatus | undefined {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return undefined;
  return PROVIDER_STATUS_ALIASES[text];
}

export function normalizeRideTransferProviderLookupStatus(
  value: unknown,
): RideTransferProviderStatus | undefined {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return undefined;
  if (text === 'not_found' || text === 'notfound' || text === 'missing') return 'not_found';
  return normalizeRideTransferProviderStatus(text) as RideTransferProviderStatus | undefined;
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function invalid(message: string, reasonCode?: string): BadRequestException {
  return new BadRequestException({
    code: RIDE_SETTLEMENT_TRANSFER_INVALID,
    ...(reasonCode ? { reasonCode } : {}),
    message,
  });
}

function hashTransferBasis(
  input: {
    companyId?: unknown;
    rideId?: unknown;
    riderId?: unknown;
    paymentId?: unknown;
    paymentMode?: unknown;
  },
  purpose: string,
): string {
  const companyId = clean(input?.companyId);
  const rideId = clean(input?.rideId);
  const riderId = clean(input?.riderId);
  const paymentId = clean(input?.paymentId);
  const paymentMode = clean(input?.paymentMode).toLowerCase();
  if (!companyId || !rideId || !riderId || !paymentId || !paymentMode) {
    throw invalid('transfer identity is incomplete', 'MISSING_IDENTITY');
  }
  return JSON.stringify([
    'ride_settlement_transfer_v1',
    purpose,
    companyId,
    rideId,
    riderId,
    paymentId,
    paymentMode,
  ]);
}

/** Deterministic transfer id per company/ride/rider/payment/mode. */
export function deterministicRideTransferId(input: {
  companyId: string;
  rideId: string;
  riderId: string;
  paymentId: string;
  paymentMode: string;
}): string {
  const digest = createHash('sha256').update(hashTransferBasis(input, 'transfer')).digest('hex');
  return `${RIDE_SETTLEMENT_TRANSFER_ID_PREFIX}${digest.slice(0, 24)}`;
}

/**
 * Transfer idempotency key reuses the Phase 5.2 split instruction key
 * (`rsplit_<32hex>`), so one transfer instruction exists per ride payment/mode
 * and fits the existing unique `settlement_transfers.idempotencyKey` index.
 */
export function buildRideTransferIdempotencyKey(input: {
  companyId: string;
  rideId: string;
  riderId: string;
  paymentId: string;
  paymentMode: string;
}): string {
  return buildRideSplitIdempotencyKey(input);
}

export interface RideSettlementTransferPlan {
  required: boolean;
  reasonCode?: string;
  instruction?: RideSplitInstruction;
  draft?: RideSettlementTransferDraft;
}

export interface RideSettlementTransferDraft {
  transferId: string;
  idempotencyKey: string;
  instructionId: string;
  companyId: string;
  rideId: string;
  riderId: string;
  paymentId: string;
  paymentMode: RidePaymentMode;
  currency: 'INR';
  fareSubtotalPaise: number;
  commissionPaise: number;
  platformFeeChargePaise: number;
  platformFeePaise?: number;
  taxPaise: number;
  passThroughPaise: number;
  grossChargePaise: number;
  riderSharePaise: number;
  priorDuesPaise: number;
  duesOffsetPaise: number;
  platformSharePaise: number;
  riderTransferPaise: number;
  remainingDuesPaise: number;
  settlementMode: RideSettlementMode;
  disclosure: string;
}

function resolveSettlementMode(
  override: unknown,
  env: NodeJS.ProcessEnv,
): RideSettlementMode {
  if (override !== undefined && override !== null && clean(override)) {
    const raw = clean(override).toLowerCase();
    if (!(RIDE_SETTLEMENT_MODES as readonly string[]).includes(raw)) {
      throw invalid(
        `settlementMode must be one of ${RIDE_SETTLEMENT_MODES.join(', ')}`,
        'INVALID_SETTLEMENT_MODE',
      );
    }
    return raw as RideSettlementMode;
  }
  return resolveRideSettlementMode(env);
}

/**
 * Production gate for split transfer execution. Outside production the dev
 * adapters are allowed (non-live, never paid); in production the route split
 * mode, split flag and Route eligibility evidence ref are all required.
 */
export function assertRideTransferSettlementGate(
  env: NodeJS.ProcessEnv = process.env,
  overrideMode?: RideSettlementMode | string | null,
  zoneGate?: { launchConfig?: unknown },
): RideSettlementMode {
  const mode = resolveSettlementMode(overrideMode, env);
  if (isRidePaymentProduction(env)) {
    const routeMode = mode === 'route_split' || mode === 'route_split_instant';
    const splitEnabled = isRideFeatureEnabled(RIDES_FEATURE_FLAGS.splitSettlement, env);
    const routeRef = clean(env?.RIDES_ROUTE_ELIGIBILITY_REF);
    if (!routeMode || !splitEnabled || !routeRef) {
      throw new ServiceUnavailableException({
        code: 'RIDE_SETTLEMENT_NOT_CONFIGURED',
        reasonCode:
          !routeMode
            ? 'SPLIT_SETTLEMENT_MODE_REQUIRED'
            : !splitEnabled
              ? 'SPLIT_SETTLEMENT_FLAG_DISABLED'
              : 'ROUTE_ELIGIBILITY_REF_REQUIRED',
        message:
          'Split settlement transfers require route_split mode, RIDES_SPLIT_SETTLEMENT_ENABLED=true and RIDES_ROUTE_ELIGIBILITY_REF in production',
        settlementMode: mode,
      });
    }
  }
  // Phase 5.6: per-zone launch compliance gate (Route/PA + finance refs,
  // splitSettlement flag). Only enforced when a zone context is supplied by
  // the service; pure env-only rule callers keep P5.3 behavior.
  if (zoneGate) {
    assertRideZoneSettlementFeature(zoneGate.launchConfig, 'splitSettlement', env);
  }
  return mode;
}

/**
 * Build the deterministic transfer draft from a paid immutable financial
 * snapshot and prior dues via the Phase 5.2 split instruction builder.
 */
export function planRideSettlementTransfer(input: {
  financial: Record<string, any>;
  duesPaise?: number | null;
  paymentMode?: RidePaymentMode | string | null;
  paymentId?: string | null;
  settlementMode?: RideSettlementMode | string | null;
  env?: NodeJS.ProcessEnv;
}): RideSettlementTransferPlan {
  if (!input || typeof input !== 'object' || !input.financial) {
    throw invalid('transfer plan input is required', 'INVALID_INPUT');
  }
  const env = input.env ?? process.env;
  const instruction = buildRideSplitInstruction({
    financial: input.financial,
    duesPaise: input.duesPaise ?? 0,
    ...(input.paymentMode !== undefined ? { paymentMode: input.paymentMode } : {}),
    ...(input.paymentId !== undefined ? { paymentId: input.paymentId } : {}),
  });
  const settlementMode = resolveSettlementMode(input.settlementMode, env);
  if (instruction.instructionKind !== 'gateway_split') {
    return { required: false, reasonCode: 'NOT_GATEWAY_SPLIT', instruction };
  }
  if (!isOnlineRidePaymentMode(instruction.paymentMode)) {
    return { required: false, reasonCode: 'NOT_GATEWAY_SPLIT', instruction };
  }
  if (!instruction.transferRequired || instruction.riderTransferPaise <= 0) {
    return { required: false, reasonCode: 'ZERO_RIDER_TRANSFER', instruction };
  }
  const platformAndRider = instruction.platformSharePaise + instruction.riderTransferPaise;
  const expectedNet = instruction.grossChargePaise - instruction.taxPaise - instruction.passThroughPaise;
  if (!Number.isSafeInteger(platformAndRider) || platformAndRider !== expectedNet) {
    throw invalid(
      'platform share + rider transfer must equal gross charge minus tax and pass-through',
      'AMOUNT_INVARIANT_MISMATCH',
    );
  }
  const expectedOffset = Math.min(instruction.priorDuesPaise, instruction.riderSharePaise);
  if (instruction.duesOffsetPaise !== expectedOffset) {
    throw invalid('duesOffsetPaise must equal min(priorDues, riderShare)', 'OFFSET_INVARIANT_MISMATCH');
  }
  if (instruction.remainingDuesPaise !== instruction.priorDuesPaise - instruction.duesOffsetPaise) {
    throw invalid('remainingDuesPaise invariant mismatch', 'DUES_INVARIANT_MISMATCH');
  }
  const identity = {
    companyId: instruction.companyId,
    rideId: instruction.rideId,
    riderId: instruction.riderId,
    paymentId: instruction.paymentId,
    paymentMode: instruction.paymentMode,
  };
  const transferId = deterministicRideTransferId(identity);
  const idempotencyKey = buildRideTransferIdempotencyKey(identity);
  if (transferId !== `stf_${createHash('sha256').update(hashTransferBasis(identity, 'transfer')).digest('hex').slice(0, 24)}`) {
    throw invalid('transfer id derivation mismatch', 'TRANSFER_ID_MISMATCH');
  }
  if (instructionIdMismatch(instruction, identity)) {
    throw invalid('split instruction id mismatch', 'INSTRUCTION_ID_MISMATCH');
  }
  const draft: RideSettlementTransferDraft = {
    transferId,
    idempotencyKey,
    instructionId: instruction.instructionId,
    companyId: instruction.companyId,
    rideId: instruction.rideId,
    riderId: instruction.riderId,
    paymentId: instruction.paymentId,
    paymentMode: instruction.paymentMode,
    currency: 'INR',
    fareSubtotalPaise: instruction.fareSubtotalPaise,
    commissionPaise: instruction.commissionPaise,
    platformFeeChargePaise: instruction.platformFeeChargePaise,
    taxPaise: instruction.taxPaise,
    passThroughPaise: instruction.passThroughPaise,
    grossChargePaise: instruction.grossChargePaise,
    riderSharePaise: instruction.riderSharePaise,
    priorDuesPaise: instruction.priorDuesPaise,
    duesOffsetPaise: instruction.duesOffsetPaise,
    platformSharePaise: instruction.platformSharePaise,
    riderTransferPaise: instruction.riderTransferPaise,
    remainingDuesPaise: instruction.remainingDuesPaise,
    settlementMode,
    disclosure: RIDE_SETTLEMENT_TRANSFER_DISCLOSURE,
  };
  return { required: true, instruction, draft };
}

function instructionIdMismatch(
  instruction: RideSplitInstruction,
  identity: {
    companyId: string;
    rideId: string;
    riderId: string;
    paymentId: string;
    paymentMode: string;
  },
): boolean {
  return (
    deterministicRideSplitInstructionId(identity) !== instruction.instructionId ||
    buildRideSplitIdempotencyKey(identity) !== instruction.idempotencyKey
  );
}

export type RideTransferReleaseEvidence = 'completion' | 'drop_otp';

function asValidDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
}

/**
 * Release eligibility: completion verified (ride completed/completedAt) or
 * drop OTP verified (ride dropOtpVerifiedAt/arrival.drop.otpVerifiedAt or
 * explicit evidence). Anything else keeps the transfer on hold.
 */
export function resolveRideTransferReleaseEvidence(input: {
  ride?: Record<string, any> | null;
  completionVerified?: boolean;
  dropOtpVerifiedAt?: Date | string | null;
}): { verified: boolean; evidence?: RideTransferReleaseEvidence; verifiedAt?: Date } {
  const ride = input?.ride ?? null;
  const rideStatus = clean(ride?.status).toLowerCase();
  const completedAt = asValidDate(ride?.completedAt);
  if (input?.completionVerified === true || rideStatus === 'completed' || completedAt) {
    return {
      verified: true,
      evidence: 'completion',
      verifiedAt: completedAt ?? asValidDate(input?.dropOtpVerifiedAt) ?? new Date(),
    };
  }
  const explicitDrop = asValidDate(input?.dropOtpVerifiedAt);
  if (explicitDrop) {
    return { verified: true, evidence: 'drop_otp', verifiedAt: explicitDrop };
  }
  const rideDrop = resolveRideDropOtpVerifiedAt(ride);
  if (rideDrop) {
    return { verified: true, evidence: 'drop_otp', verifiedAt: rideDrop };
  }
  return { verified: false };
}

export type RideTransferReleaseAction =
  | 'release'
  | 'query_then_release'
  | 'reconcile_paid'
  | 'reconcile_processing'
  | 'reconcile_terminal'
  | 'recreate_after_not_found'
  | 'noop';

export interface RideTransferRetryDecision {
  allowed: boolean;
  reasonCode?: string;
  action: RideTransferReleaseAction;
}

/**
 * Decide whether/how a transfer may be (re)released. Never allows a blind
 * retry: any prior attempt or failed status requires a provider status query
 * first, and a provider `paid` status is reconciled instead of retried.
 */
export function evaluateRideTransferRetry(input: {
  status: RideSettlementTransferStatus;
  priorAttempt?: boolean;
  providerStatusChecked?: boolean;
  providerStatus?: RideTransferProviderStatus | null;
}): RideTransferRetryDecision {
  const status = input?.status;
  if (status === 'paid' || status === 'reversed' || status === 'cancelled') {
    return { allowed: false, reasonCode: 'TRANSFER_TERMINAL', action: 'noop' };
  }
  if (status === 'processing') {
    return { allowed: false, reasonCode: 'TRANSFER_ALREADY_PROCESSING', action: 'noop' };
  }
  const priorAttempt = input.priorAttempt === true || status === 'failed';
  if (!priorAttempt) {
    if (status === 'on_hold' || status === 'pending') {
      return { allowed: true, action: 'release' };
    }
    return { allowed: false, reasonCode: 'TRANSFER_NOT_RELEASABLE', action: 'noop' };
  }
  if (input.providerStatusChecked !== true) {
    return { allowed: false, reasonCode: 'PROVIDER_STATUS_CHECK_REQUIRED', action: 'query_then_release' };
  }
  const providerStatus = input.providerStatus ?? undefined;
  if (providerStatus === 'paid') {
    return { allowed: false, reasonCode: 'PROVIDER_ALREADY_PAID', action: 'reconcile_paid' };
  }
  if (providerStatus === 'processing') {
    return { allowed: false, reasonCode: 'PROVIDER_ALREADY_PROCESSING', action: 'reconcile_processing' };
  }
  if (providerStatus === 'reversed' || providerStatus === 'cancelled') {
    return { allowed: false, reasonCode: 'PROVIDER_TERMINAL', action: 'reconcile_terminal' };
  }
  if (providerStatus === 'not_found') {
    return { allowed: false, reasonCode: 'PROVIDER_TRANSFER_NOT_FOUND', action: 'recreate_after_not_found' };
  }
  if (providerStatus === 'failed' || providerStatus === 'on_hold') {
    return { allowed: true, action: 'query_then_release' };
  }
  return { allowed: false, reasonCode: 'PROVIDER_STATUS_CHECK_REQUIRED', action: 'query_then_release' };
}

export function canApplyRideTransferProviderStatus(
  current: RideSettlementTransferStatus,
  next: RideSettlementTransferStatus,
): boolean {
  if (current === next) return true;
  if (current === 'paid') return next === 'reversed';
  if (current === 'reversed' || current === 'cancelled') return false;
  if (current === 'processing') {
    return next === 'paid' || next === 'failed' || next === 'reversed' || next === 'cancelled';
  }
  if (current === 'failed') {
    return next === 'processing' || next === 'paid' || next === 'on_hold' || next === 'cancelled';
  }
  // pending / on_hold
  return true;
}

/** Status implied by a verified settlement webhook event kind. */
export function rideTransferStatusFromWebhookKind(
  eventKind: unknown,
): RideSettlementTransferStatus | undefined {
  switch (clean(eventKind).toLowerCase()) {
    case 'transfer_created':
      return 'on_hold';
    case 'transfer_processing':
      return 'processing';
    case 'transfer_processed':
      return 'paid';
    case 'transfer_failed':
      return 'failed';
    case 'transfer_reversed':
      return 'reversed';
    case 'transfer_cancelled':
      return 'cancelled';
    default:
      return undefined;
  }
}

export type RideTransferReversalAction =
  | 'replay'
  | 'none'
  | 'cancel'
  | 'query_then_cancel'
  | 'reverse'
  | 'query_then_reverse'
  | 'partial_exception';

export function decideRideTransferReversal(input: {
  status: RideSettlementTransferStatus;
  cancelled?: boolean;
  refundPaise?: number;
  paidPaise?: number;
}): { action: RideTransferReversalAction; reasonCode?: string } {
  const status = input?.status;
  const refundPaise = Math.max(0, Math.trunc(Number(input?.refundPaise) || 0));
  const paidPaise = Math.max(0, Math.trunc(Number(input?.paidPaise) || 0));
  const refundRequested = refundPaise > 0;
  const cancelled = input?.cancelled === true;
  if (status === 'reversed' || status === 'cancelled') {
    return { action: 'replay' };
  }
  if (status === 'processing') {
    if (refundRequested || cancelled) return { action: 'query_then_reverse' };
    return { action: 'none' };
  }
  if (status === 'paid') {
    if (!refundRequested) {
      return cancelled
        ? { action: 'partial_exception', reasonCode: 'CANCELLED_WITHOUT_REFUND_AFTER_TRANSFER' }
        : { action: 'none' };
    }
    if (paidPaise > 0 && refundPaise < paidPaise) {
      return { action: 'partial_exception', reasonCode: 'PARTIAL_REFUND_AFTER_TRANSFER' };
    }
    return { action: 'reverse' };
  }
  // pending / on_hold / failed: no money has been transferred yet.
  if (cancelled || refundRequested) {
    return { action: status === 'failed' ? 'query_then_cancel' : 'cancel' };
  }
  return { action: 'none' };
}

export interface RideSettlementTransferLike {
  transferId: string;
  companyId: string;
  rideId: string;
  riderId: string;
  paymentId?: string;
  paymentMode?: string;
  status: string;
  fareSubtotalPaise?: number;
  commissionPaise?: number;
  platformFeeChargePaise?: number;
  taxPaise?: number;
  passThroughPaise?: number;
  grossChargePaise?: number;
  duesOffsetPaise?: number;
  platformSharePaise?: number;
  riderTransferPaise?: number;
  providerReference?: string;
  payoutSpeed?: string;
  payoutFeePaise?: number;
  netPayoutPaise?: number;
  freeInstantApplied?: boolean;
  failureReason?: string;
  releaseBlockedReason?: string;
  reversalError?: string;
  createdAt?: Date | string;
  updatedAt?: Date | string;
  paidAt?: Date | string;
  lastProviderStatus?: string;
}

export interface RideSettlementExceptionShape {
  exceptionId: string;
  type: string;
  severity: 'low' | 'medium' | 'high';
  /** IST report date (YYYY-MM-DD) for daily reconciliation queue exceptions. */
  date?: string;
  rideId?: string;
  transferId?: string;
  expectedPaise?: number;
  actualPaise?: number;
  message: string;
  createdAt?: string;
}

export interface RideSettlementLedgerEntryLike {
  entryId?: string;
  companyId?: string;
  rideId?: string;
  riderId?: string;
  type?: string;
  amountPaise?: number;
  referenceType?: string;
  referenceId?: string;
}

export function deterministicRideSettlementExceptionId(input: {
  companyId: string;
  transferId: string;
  type: string;
  rideId?: string;
}): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        'ride_settlement_exception_v1',
        input.companyId,
        input.transferId,
        input.type,
        input.rideId ?? '',
      ]),
    )
    .digest('hex');
  return `${RIDE_SETTLEMENT_TRANSFER_EXCEPTION_PREFIX}${digest.slice(0, 20)}`;
}

function isoOf(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function paiseOf(value: unknown): number {
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : 0;
}

function financialMatchesTransfer(
  transfer: RideSettlementTransferLike,
  financial: Record<string, any> | null | undefined,
): boolean {
  if (!financial) return true;
  const checks: Array<[unknown, unknown]> = [
    [String(financial.paymentMode ?? '').toLowerCase(), clean(transfer.paymentMode).toLowerCase()],
    [String(financial.paymentStatus ?? '').toLowerCase(), 'paid'],
    [Number(financial.fareSubtotalPaise ?? 0), paiseOf(transfer.fareSubtotalPaise)],
    [Number(financial.commissionPaise ?? 0), paiseOf(transfer.commissionPaise)],
    [Number(financial.platformFeeChargePaise ?? 0), paiseOf(transfer.platformFeeChargePaise)],
    [Number(financial.taxPaise ?? 0), paiseOf(transfer.taxPaise)],
    [Number(financial.passThroughPaise ?? 0), paiseOf(transfer.passThroughPaise)],
    [Number(financial.totalChargePaise ?? 0), paiseOf(transfer.grossChargePaise)],
  ];
  return checks.every(([left, right]) => left === right);
}

export function deriveRideSettlementExceptions(input: {
  companyId: string;
  transfers: RideSettlementTransferLike[];
  financialByRide?: Map<string, Record<string, any>> | Record<string, Record<string, any>>;
  ledgerEntries?: RideSettlementLedgerEntryLike[];
  now?: Date;
  staleHeldHours?: number;
}): RideSettlementExceptionShape[] {
  const now =
    input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const staleMs =
    Math.max(1, Number(input.staleHeldHours) || RIDE_TRANSFER_HELD_STALE_HOURS_DEFAULT) * 3600_000;
  const financialMap = input.financialByRide;
  const financialFor = (rideId: string): Record<string, any> | undefined => {
    if (!financialMap) return undefined;
    if (financialMap instanceof Map) return financialMap.get(rideId);
    return (financialMap as Record<string, Record<string, any>>)[rideId];
  };
  const ledgerByTransfer = new Map<string, RideSettlementLedgerEntryLike>();
  const feeLedgerByTransfer = new Map<string, RideSettlementLedgerEntryLike>();
  for (const entry of input.ledgerEntries ?? []) {
    if (!entry) continue;
    if (!entry.referenceId) continue;
    if (entry.type === 'settlement_payout') {
      ledgerByTransfer.set(String(entry.referenceId), entry);
    } else if (entry.type === 'payout_fee') {
      feeLedgerByTransfer.set(String(entry.referenceId), entry);
    }
  }
  const exceptions: RideSettlementExceptionShape[] = [];
  const add = (
    transfer: RideSettlementTransferLike,
    type: string,
    severity: 'low' | 'medium' | 'high',
    message: string,
    extra: { expectedPaise?: number; actualPaise?: number } = {},
  ) => {
    exceptions.push({
      exceptionId: deterministicRideSettlementExceptionId({
        companyId: input.companyId || transfer.companyId,
        transferId: transfer.transferId,
        type,
        rideId: transfer.rideId,
      }),
      type,
      severity,
      ...(transfer.rideId ? { rideId: String(transfer.rideId) } : {}),
      ...(transfer.transferId ? { transferId: String(transfer.transferId) } : {}),
      ...(extra.expectedPaise !== undefined ? { expectedPaise: extra.expectedPaise } : {}),
      ...(extra.actualPaise !== undefined ? { actualPaise: extra.actualPaise } : {}),
      message: message.slice(0, 500),
      ...(isoOf(transfer.updatedAt ?? transfer.createdAt)
        ? { createdAt: isoOf(transfer.updatedAt ?? transfer.createdAt) }
        : {}),
    });
  };

  for (const transfer of input.transfers ?? []) {
    if (!transfer) continue;
    const status = clean(transfer.status).toLowerCase();
    const expected = paiseOf(transfer.riderTransferPaise);
    if (status === 'failed') {
      add(
        transfer,
        'TRANSFER_FAILED',
        'high',
        `Settlement transfer failed${transfer.failureReason ? `: ${transfer.failureReason}` : ''}`,
        { expectedPaise: expected, actualPaise: 0 },
      );
    }
    if (transfer.releaseBlockedReason && status !== 'paid' && status !== 'reversed' && status !== 'cancelled') {
      add(
        transfer,
        'TRANSFER_RELEASE_BLOCKED',
        'high',
        `Settlement transfer release blocked: ${transfer.releaseBlockedReason}`,
        { expectedPaise: expected, actualPaise: 0 },
      );
    }
    if (transfer.reversalError) {
      add(transfer, 'TRANSFER_REVERSAL_FAILED', 'high', `Settlement reversal issue: ${transfer.reversalError}`, {
        expectedPaise: expected,
      });
    }
    if (status === 'on_hold' || status === 'pending') {
      const created = asValidDate(transfer.createdAt);
      if (created && now.getTime() - created.getTime() > staleMs) {
        add(
          transfer,
          'TRANSFER_HELD_STALE',
          'medium',
          `Settlement transfer has been held for more than ${Math.round(staleMs / 3600_000)}h`,
          { expectedPaise: expected, actualPaise: 0 },
        );
      }
    }
    const financial = financialFor(String(transfer.rideId ?? ''));
    if (financial && !financialMatchesTransfer(transfer, financial)) {
      add(
        transfer,
        'FINANCIAL_MISMATCH',
        'high',
        'Settlement transfer amounts/mode do not match the immutable ride financial snapshot',
        { expectedPaise: paiseOf(financial.totalChargePaise), actualPaise: paiseOf(transfer.grossChargePaise) },
      );
    }
    const expectedFee = paiseOf(transfer.payoutFeePaise);
    const expectedNet =
      transfer.netPayoutPaise !== undefined && transfer.netPayoutPaise !== null
        ? paiseOf(transfer.netPayoutPaise)
        : Math.max(0, expected - expectedFee);
    if (expectedNet + expectedFee !== expected) {
      add(
        transfer,
        'PAYOUT_AMOUNT_INCONSISTENT',
        'high',
        `Net payout ${expectedNet} + payout fee ${expectedFee} must equal rider transfer ${expected}`,
        { expectedPaise: expected, actualPaise: expectedNet + expectedFee },
      );
    }
    if (input.ledgerEntries !== undefined) {
      const key = String(transfer.transferId);
      const entry = ledgerByTransfer.get(key);
      const feeEntry = feeLedgerByTransfer.get(key);
      if (status === 'paid') {
        if (expectedNet > 0) {
          if (!entry) {
            add(
              transfer,
              'LEDGER_SETTLEMENT_PAYOUT_MISSING',
              'high',
              'Paid settlement transfer has no settlement_payout ledger entry',
              { expectedPaise: expectedNet, actualPaise: 0 },
            );
          } else {
            const actual = Math.abs(Number(entry.amountPaise) || 0);
            if (actual !== expectedNet) {
              add(
                transfer,
                'LEDGER_SETTLEMENT_PAYOUT_MISMATCH',
                'high',
                `Settlement ledger debit ${actual} does not match net rider payout ${expectedNet}`,
                { expectedPaise: expectedNet, actualPaise: actual },
              );
            }
          }
        }
        if (expectedFee > 0) {
          if (!feeEntry) {
            add(
              transfer,
              'LEDGER_PAYOUT_FEE_MISSING',
              'high',
              'Paid settlement transfer has no payout_fee ledger entry',
              { expectedPaise: expectedFee, actualPaise: 0 },
            );
          } else {
            const actualFee = Math.abs(Number(feeEntry.amountPaise) || 0);
            if (actualFee !== expectedFee) {
              add(
                transfer,
                'LEDGER_PAYOUT_FEE_MISMATCH',
                'high',
                `Payout fee ledger debit ${actualFee} does not match fee ${expectedFee}`,
                { expectedPaise: expectedFee, actualPaise: actualFee },
              );
            }
          }
        } else if (feeEntry) {
          add(
            transfer,
            'LEDGER_UNEXPECTED_PAYOUT_FEE',
            'high',
            'Paid settlement transfer has a payout_fee ledger entry when no fee applies',
            { expectedPaise: 0, actualPaise: Math.abs(Number(feeEntry.amountPaise) || 0) },
          );
        }
      } else if (entry || feeEntry) {
        const actual =
          Math.abs(Number(entry?.amountPaise) || 0) + Math.abs(Number(feeEntry?.amountPaise) || 0);
        add(
          transfer,
          'LEDGER_UNEXPECTED_SETTLEMENT_PAYOUT',
          'high',
          'Non-paid settlement transfer has settlement ledger debits',
          { expectedPaise: 0, actualPaise: actual },
        );
      }
    }
  }
  return exceptions;
}

export interface RideSettlementReconciliationShape {
  periodFrom: string;
  periodTo: string;
  matchedCount: number;
  exceptionCount: number;
  totalCommissionPaise: number;
  totalPlatformFeePaise: number;
  totalDuesOffsetPaise: number;
  totalRiderTransferPaise: number;
  ledgerDriftPaise: number;
}

export function buildRideSettlementReconciliation(input: {
  companyId: string;
  periodFrom: Date | string;
  periodTo: Date | string;
  transfers: RideSettlementTransferLike[];
  financialByRide?: Map<string, Record<string, any>> | Record<string, Record<string, any>>;
  ledgerEntries?: RideSettlementLedgerEntryLike[];
  now?: Date;
}): RideSettlementReconciliationShape {
  const from = asValidDate(input?.periodFrom);
  const to = asValidDate(input?.periodTo);
  if (!from || !to) {
    throw invalid('periodFrom and periodTo must be valid dates', 'INVALID_PERIOD');
  }
  if (from.getTime() > to.getTime()) {
    throw invalid('periodFrom must be before or equal to periodTo', 'INVALID_PERIOD');
  }
  const allTransfers = (input.transfers ?? []).filter((transfer) => {
    const created = asValidDate(transfer?.createdAt);
    if (!created) return true;
    const time = created.getTime();
    return time >= from.getTime() && time <= to.getTime();
  });
  const exceptions = deriveRideSettlementExceptions({
    companyId: input.companyId,
    transfers: allTransfers,
    ...(input.financialByRide ? { financialByRide: input.financialByRide } : {}),
    ...(input.ledgerEntries !== undefined ? { ledgerEntries: input.ledgerEntries } : {}),
    now: input.now ?? to,
  });
  const exceptionTransferIds = new Set(
    exceptions.map((entry) => String(entry.transferId ?? '')).filter(Boolean),
  );
  let matchedCount = 0;
  let totalCommissionPaise = 0;
  let totalPlatformFeePaise = 0;
  let totalDuesOffsetPaise = 0;
  let totalRiderTransferPaise = 0;
  for (const transfer of allTransfers) {
    if (!exceptionTransferIds.has(String(transfer.transferId))) matchedCount += 1;
    totalCommissionPaise += paiseOf(transfer.commissionPaise);
    totalPlatformFeePaise += paiseOf(transfer.platformFeeChargePaise);
    totalDuesOffsetPaise += paiseOf(transfer.duesOffsetPaise);
    totalRiderTransferPaise += paiseOf(transfer.riderTransferPaise);
  }
  let ledgerDriftPaise = 0;
  if (input.ledgerEntries !== undefined) {
    const postedByTransfer = new Map<string, number>();
    for (const entry of input.ledgerEntries ?? []) {
      if (
        !entry ||
        (entry.type !== 'settlement_payout' && entry.type !== 'payout_fee') ||
        !entry.referenceId
      ) {
        continue;
      }
      const key = String(entry.referenceId);
      postedByTransfer.set(key, (postedByTransfer.get(key) ?? 0) + Math.abs(Number(entry.amountPaise) || 0));
    }
    for (const transfer of allTransfers) {
      const posted = postedByTransfer.get(String(transfer.transferId)) ?? 0;
      const expected = clean(transfer.status).toLowerCase() === 'paid' ? paiseOf(transfer.riderTransferPaise) : 0;
      ledgerDriftPaise += posted - expected;
    }
  }
  return {
    periodFrom: from.toISOString(),
    periodTo: to.toISOString(),
    matchedCount,
    exceptionCount: exceptions.length,
    totalCommissionPaise,
    totalPlatformFeePaise,
    totalDuesOffsetPaise,
    totalRiderTransferPaise,
    ledgerDriftPaise,
  };
}

export {
  RIDE_PAYMENT_MODES,
  RIDE_PAYOUT_DEV_TRANSFER_DISCLOSURE,
  RIDE_PAYOUT_LIVE_TRANSFER_DISCLOSURE,
};
