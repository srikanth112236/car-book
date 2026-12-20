import { BadRequestException } from '@nestjs/common';
import { DEFAULT_DELIVERY_CANCELLATION_POLICY } from '../quotes/quote-engine';
import type { DeliveryCancellationRuleDto } from '../contracts/common.dto';

/**
 * Delivery edge-case policy matrix (Chunk 2.8).
 *
 * Pure, deterministic rules for no-rider, wrong-address/unreachable timers,
 * oversized/prohibited flags, rider self-fail, RTO skeleton and waiver rules.
 * Monetary values are provisional pending D9 commercial sign-off and are
 * always reported with a `provisional: true` breakdown + disclosure.
 */
export type EdgeCasePolicyEvent =
  | 'no_rider_available'
  | 'customer_unreachable_pickup'
  | 'customer_unreachable_drop'
  | 'prohibited_item'
  | 'oversized_item'
  | 'unsafe_condition'
  | 'self_fail_before_pickup'
  | 'self_fail_after_pickup';

export interface EdgeCasePolicyDecision {
  event: EdgeCasePolicyEvent;
  /** Expected job status after applying the policy (matrix documentation). */
  jobStatusOutcome: string;
  customerCancellationFeeWaived: boolean;
  cancellationFeeStage: 'after_assign_before_pickup' | 'after_pickup';
  fullRefundEligible: boolean;
  riderPenalty: 'none' | 'waived' | 'support_review';
  supportAlert: boolean;
  requiresPhotos: boolean;
  returnFarePolicy: 'none' | 'rto_percent_subtotal' | 'waived';
  autoRedispatch: boolean;
  notes: string[];
}

export const EDGE_CASE_POLICY_PROVISIONAL_NOTE =
  'Provisional D9 policy default; final cancellation/waiting/RTO fee policy requires commercial sign-off.';

export const EDGE_CASE_POLICY_MATRIX: Record<EdgeCasePolicyEvent, EdgeCasePolicyDecision> = {
  no_rider_available: {
    event: 'no_rider_available',
    jobStatusOutcome: 'no_rider_found',
    customerCancellationFeeWaived: true,
    cancellationFeeStage: 'after_assign_before_pickup',
    fullRefundEligible: true,
    riderPenalty: 'none',
    supportAlert: true,
    requiresPhotos: false,
    returnFarePolicy: 'none',
    autoRedispatch: false,
    notes: [
      'Expand waves automatically until the configured wave budget is exhausted.',
      'Notify the customer with wait / reschedule / cancel / refund options; raise a support alert.',
      'Cancellation fee is waived and a full refund is eligible because the platform could not assign a rider.',
    ],
  },
  customer_unreachable_pickup: {
    event: 'customer_unreachable_pickup',
    jobStatusOutcome: 'failed',
    customerCancellationFeeWaived: false,
    cancellationFeeStage: 'after_assign_before_pickup',
    fullRefundEligible: false,
    riderPenalty: 'none',
    supportAlert: true,
    requiresPhotos: false,
    returnFarePolicy: 'none',
    autoRedispatch: false,
    notes: [
      'Masked call/chat attempts are logged before the waiting countdown starts.',
      'When the timer expires before pickup, the job fails as a documented no-show.',
      'No-show fee follows the job cancellation schedule stage after_assign_before_pickup (provisional D9).',
      'Rider is not penalised; admin can waive/override the fee with an audited override.',
    ],
  },
  customer_unreachable_drop: {
    event: 'customer_unreachable_drop',
    jobStatusOutcome: 'rto_in_progress',
    customerCancellationFeeWaived: false,
    cancellationFeeStage: 'after_assign_before_pickup',
    fullRefundEligible: false,
    riderPenalty: 'none',
    supportAlert: true,
    requiresPhotos: false,
    returnFarePolicy: 'rto_percent_subtotal',
    autoRedispatch: false,
    notes: [
      'Masked call/chat attempts are logged before the waiting countdown starts.',
      'When the timer expires after pickup, the job enters the documented RTO flow back to origin.',
      'Provisional RTO return fare = configured percent of pre-tax delivery subtotal (default 50%, D9 pending).',
    ],
  },
  prohibited_item: {
    event: 'prohibited_item',
    jobStatusOutcome: 'failed',
    customerCancellationFeeWaived: true,
    cancellationFeeStage: 'after_assign_before_pickup',
    fullRefundEligible: true,
    riderPenalty: 'waived',
    supportAlert: true,
    requiresPhotos: true,
    returnFarePolicy: 'none',
    autoRedispatch: false,
    notes: [
      'Rider flags with at least one photo proof; job fails and support review is raised.',
      'Zero-penalty cancellation for the rider; customer cancellation fee waived and full refund eligible.',
    ],
  },
  oversized_item: {
    event: 'oversized_item',
    jobStatusOutcome: 'failed',
    customerCancellationFeeWaived: true,
    cancellationFeeStage: 'after_assign_before_pickup',
    fullRefundEligible: true,
    riderPenalty: 'waived',
    supportAlert: true,
    requiresPhotos: true,
    returnFarePolicy: 'none',
    autoRedispatch: false,
    notes: [
      'Rider flags the parcel as oversized with photo proof; support review is raised.',
      'Zero-penalty cancellation for the rider; customer cancellation fee waived and full refund eligible.',
    ],
  },
  unsafe_condition: {
    event: 'unsafe_condition',
    jobStatusOutcome: 'failed',
    customerCancellationFeeWaived: true,
    cancellationFeeStage: 'after_assign_before_pickup',
    fullRefundEligible: true,
    riderPenalty: 'waived',
    supportAlert: true,
    requiresPhotos: true,
    returnFarePolicy: 'none',
    autoRedispatch: false,
    notes: [
      'Rider flags an unsafe parcel/handover condition with photo proof; support review is raised.',
      'Zero-penalty cancellation for the rider; customer cancellation fee waived and full refund eligible.',
    ],
  },
  self_fail_before_pickup: {
    event: 'self_fail_before_pickup',
    jobStatusOutcome: 'searching_rider',
    customerCancellationFeeWaived: true,
    cancellationFeeStage: 'after_assign_before_pickup',
    fullRefundEligible: true,
    riderPenalty: 'support_review',
    supportAlert: true,
    requiresPhotos: false,
    returnFarePolicy: 'none',
    autoRedispatch: true,
    notes: [
      'Rider self-fail before pickup (breakdown/accident/unsafe/other) marks cancelled_by_rider and auto re-dispatches.',
      'Customer cancellation fee is waived; full refund remains eligible if re-dispatch cannot find a rider.',
      'Rider evidence is kept for support review; genuine breakdown/accident is not auto-penalised here.',
    ],
  },
  self_fail_after_pickup: {
    event: 'self_fail_after_pickup',
    jobStatusOutcome: 'rto_in_progress',
    customerCancellationFeeWaived: true,
    cancellationFeeStage: 'after_assign_before_pickup',
    fullRefundEligible: true,
    riderPenalty: 'support_review',
    supportAlert: true,
    requiresPhotos: false,
    returnFarePolicy: 'waived',
    autoRedispatch: false,
    notes: [
      'Rider self-fail after pickup enters the RTO flow back to origin.',
      'Return fare is waived for the customer (platform/rider review) and support review is raised.',
    ],
  },
};

export const UNREACHABLE_TIMER_DEFAULT_MINUTES = 10;
export const UNREACHABLE_TIMER_MIN_MINUTES = 1;
export const UNREACHABLE_TIMER_MAX_MINUTES = 60;
export const UNREACHABLE_MAX_ATTEMPTS = 10;

export function resolveUnreachableTimerMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.DELIVERY_UNREACHABLE_TIMER_MINUTES;
  if (raw === undefined || raw === null || String(raw).trim() === '') return UNREACHABLE_TIMER_DEFAULT_MINUTES;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return UNREACHABLE_TIMER_DEFAULT_MINUTES;
  return Math.min(UNREACHABLE_TIMER_MAX_MINUTES, Math.max(UNREACHABLE_TIMER_MIN_MINUTES, parsed));
}

export const RTO_RETURN_FARE_DEFAULT_PCT = 50;

export function resolveRtoReturnFarePct(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.DELIVERY_RTO_RETURN_FARE_PCT;
  if (raw === undefined || raw === null || String(raw).trim() === '') return RTO_RETURN_FARE_DEFAULT_PCT;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return RTO_RETURN_FARE_DEFAULT_PCT;
  return Math.min(100, Math.max(0, parsed));
}

export function policyRound(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.round((value + Number.EPSILON) * 100) / 100);
}

export interface CancellationFeeResult {
  stage: 'before_assign' | 'after_assign_before_pickup' | 'after_pickup';
  feeType: string;
  feeValue?: number;
  baseFare: number;
  fee: number;
  notAllowed: boolean;
  source: 'job_cancellation_schedule' | 'd9_default';
  provisional: true;
  note: string;
}

/** Compute the provisional D9 cancellation/no-show fee for a job snapshot. */
export function calculateCancellationFee(
  pricingSnapshot: Record<string, any> | undefined,
  stage: 'before_assign' | 'after_assign_before_pickup' | 'after_pickup',
): CancellationFeeResult {
  const snapshot = pricingSnapshot ?? {};
  const schedule = Array.isArray(snapshot.cancellationSchedule) && snapshot.cancellationSchedule.length > 0
    ? (snapshot.cancellationSchedule as DeliveryCancellationRuleDto[])
    : DEFAULT_DELIVERY_CANCELLATION_POLICY;
  const rule =
    schedule.find((item) => item?.stage === stage) ??
    DEFAULT_DELIVERY_CANCELLATION_POLICY.find((item) => item.stage === stage) ??
    { stage, feeType: 'none' as const };
  const lineItems = Array.isArray(snapshot.lineItems) ? snapshot.lineItems : [];
  const baseLine = lineItems.find((item: any) => item?.code === 'base_fare');
  const baseFare = Math.max(
    0,
    Number(
      baseLine?.amount ??
        snapshot.pricingRuleSnapshot?.baseFare ??
        snapshot.baseFare ??
        0,
    ) || 0,
  );
  const feeType = String(rule.feeType || 'none');
  const rawValue = Number((rule as any).feeValue);
  const feeValue = Number.isFinite(rawValue) ? rawValue : undefined;
  let fee = 0;
  let notAllowed = false;
  if (feeType === 'flat') {
    fee = policyRound(Math.max(0, feeValue ?? 0));
  } else if (feeType === 'percent_base') {
    fee = policyRound((baseFare * Math.min(100, Math.max(0, feeValue ?? 0))) / 100);
  } else if (feeType === 'not_allowed') {
    notAllowed = true;
    fee = 0;
  }
  return {
    stage,
    feeType,
    ...(feeValue !== undefined ? { feeValue } : {}),
    baseFare: policyRound(baseFare),
    fee,
    notAllowed,
    source:
      Array.isArray(snapshot.cancellationSchedule) && snapshot.cancellationSchedule.length > 0
        ? 'job_cancellation_schedule'
        : 'd9_default',
    provisional: true,
    note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
  };
}

export interface RtoReturnFareResult {
  returnFare: number;
  pct: number;
  basis: 'subtotal';
  subtotal: number;
  provisional: true;
  note: string;
}

/** Provisional RTO return fare: configured percent of the pre-tax subtotal. */
export function calculateRtoReturnFare(
  pricingSnapshot: Record<string, any> | undefined,
  env: NodeJS.ProcessEnv = process.env,
): RtoReturnFareResult {
  const subtotal = Math.max(0, Number((pricingSnapshot ?? {}).subtotal) || 0);
  const pct = resolveRtoReturnFarePct(env);
  return {
    returnFare: policyRound((subtotal * pct) / 100),
    pct,
    basis: 'subtotal',
    subtotal: policyRound(subtotal),
    provisional: true,
    note: `Provisional RTO return fare (${pct}% of pre-tax subtotal); final D9 policy pending sign-off.`,
  };
}

export const PARCEL_ISSUE_FLAGS = ['prohibited_item', 'oversized_item', 'unsafe_condition'] as const;
export type ParcelIssueFlag = (typeof PARCEL_ISSUE_FLAGS)[number];

export const SELF_FAIL_REASONS = ['vehicle_breakdown', 'accident', 'unsafe_condition', 'other'] as const;
export type SelfFailReason = (typeof SELF_FAIL_REASONS)[number];

export const UNREACHABLE_REASONS = ['customer_unreachable', 'wrong_address'] as const;
export type UnreachableReason = (typeof UNREACHABLE_REASONS)[number];

export const ATTEMPT_CHANNELS = ['call', 'chat'] as const;
export const ATTEMPT_OUTCOMES = ['no_answer', 'busy', 'unreachable', 'delivered_read', 'no_response', 'other'] as const;

export interface NormalizedAttempt {
  channel: 'call' | 'chat';
  at: string;
  outcome?: string;
}

/**
 * Validate and normalize masked call/chat attempts. Never accepts/stores raw
 * phone numbers: only channel, outcome and timestamp are persisted.
 */
export function normalizeUnreachableAttempts(raw: unknown, now: Date = new Date()): NormalizedAttempt[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new BadRequestException('At least one masked call/chat attempt is required before starting the timer');
  }
  if (raw.length > UNREACHABLE_MAX_ATTEMPTS) {
    throw new BadRequestException(`At most ${UNREACHABLE_MAX_ATTEMPTS} contact attempts are allowed`);
  }
  return raw.map((item: any, index: number) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new BadRequestException(`attempts[${index}] must be an object with channel call|chat`);
    }
    const channel = String(item.channel || '').trim().toLowerCase();
    if (!(ATTEMPT_CHANNELS as readonly string[]).includes(channel)) {
      throw new BadRequestException(`attempts[${index}].channel must be call or chat`);
    }
    let outcome: string | undefined;
    if (item.outcome !== undefined && item.outcome !== null && String(item.outcome).trim() !== '') {
      outcome = String(item.outcome).trim().toLowerCase();
      if (!(ATTEMPT_OUTCOMES as readonly string[]).includes(outcome)) {
        throw new BadRequestException(
          `attempts[${index}].outcome must be one of ${ATTEMPT_OUTCOMES.join(', ')}`,
        );
      }
    }
    let atDate = now;
    if (item.at !== undefined && item.at !== null) {
      atDate = item.at instanceof Date ? item.at : new Date(item.at);
      if (!Number.isFinite(atDate.getTime())) {
        throw new BadRequestException(`attempts[${index}].at must be a valid date`);
      }
    }
    return {
      channel: channel as 'call' | 'chat',
      at: atDate.toISOString(),
      ...(outcome ? { outcome } : {}),
    };
  });
}

export function normalizeProofIds(raw: unknown, options: { required?: boolean; field?: string; max?: number } = {}): string[] {
  const field = options.field ?? 'photoIds';
  if (raw === undefined || raw === null) {
    if (options.required) {
      throw new BadRequestException({
        code: 'PROOF_REQUIRED',
        message: `${field} must contain at least one proof reference`,
      });
    }
    return [];
  }
  if (!Array.isArray(raw)) throw new BadRequestException(`${field} must be an array of strings`);
  const max = options.max ?? 8;
  if (raw.length > max) throw new BadRequestException(`${field} must contain at most ${max} items`);
  const out: string[] = [];
  for (const item of raw) {
    const value = String(item ?? '').trim();
    if (!value) throw new BadRequestException(`${field} must contain non-empty strings`);
    if (value.length > 300) throw new BadRequestException(`${field} entries must be at most 300 characters`);
    out.push(value);
  }
  if (options.required && out.length === 0) {
    throw new BadRequestException({
      code: 'PROOF_REQUIRED',
      message: `${field} must contain at least one proof reference`,
    });
  }
  return out;
}

export const RTO_OTP_TTL_DEFAULT_SEC = 3600;
export const RTO_OTP_TTL_MIN_SEC = 300;
export const RTO_OTP_TTL_MAX_SEC = 86400;
export const WAITING_FREE_DEFAULT_MINUTES = 10;
export const WAITING_FREE_MIN_MINUTES = 0;
export const WAITING_FREE_MAX_MINUTES = 60;
export const WAITING_FEE_CAP_DEFAULT_MINUTES = 10;
export const WAITING_FEE_CAP_MIN_MINUTES = 0;
export const WAITING_FEE_CAP_MAX_MINUTES = 120;

export function resolveRtoOtpTtlSec(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.DELIVERY_RTO_OTP_TTL_SEC;
  if (raw === undefined || raw === null || String(raw).trim() === '') return RTO_OTP_TTL_DEFAULT_SEC;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return RTO_OTP_TTL_DEFAULT_SEC;
  return Math.min(RTO_OTP_TTL_MAX_SEC, Math.max(RTO_OTP_TTL_MIN_SEC, parsed));
}

export function resolveWaitingFreeMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.DELIVERY_WAITING_FREE_MINUTES;
  if (raw === undefined || raw === null || String(raw).trim() === '') return WAITING_FREE_DEFAULT_MINUTES;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return WAITING_FREE_DEFAULT_MINUTES;
  return Math.min(WAITING_FREE_MAX_MINUTES, Math.max(WAITING_FREE_MIN_MINUTES, parsed));
}

export function resolveWaitingFeeCapMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env?.DELIVERY_WAITING_FEE_CAP_MINUTES;
  if (raw === undefined || raw === null || String(raw).trim() === '') return WAITING_FEE_CAP_DEFAULT_MINUTES;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return WAITING_FEE_CAP_DEFAULT_MINUTES;
  return Math.min(WAITING_FEE_CAP_MAX_MINUTES, Math.max(WAITING_FEE_CAP_MIN_MINUTES, parsed));
}

export function resolveWaitingFeePerMinute(pricingSnapshot: Record<string, any> | undefined): number {
  const snapshot = pricingSnapshot ?? {};
  const raw =
    snapshot.waitingFeePerMin ??
    snapshot.pricingRuleSnapshot?.waitingFeePerMin ??
    (Array.isArray(snapshot.lineItems)
      ? snapshot.lineItems.find((item: any) => item?.code === 'waiting_fee')?.amount
      : undefined);
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? policyRound(parsed) : 0;
}

export interface WaitingFeeResult {
  stage: 'pickup' | 'drop';
  waitingMinutes: number;
  freeMinutes: number;
  capMinutes: number;
  billableMinutes: number;
  waitingFeePerMin: number;
  waitingFee: number;
  capReached: boolean;
  provisional: true;
  note: string;
}

/**
 * Waiting fee: first N minutes free, then waitingFeePerMin per started minute,
 * capped at the configured cap (D9 defaults: 10 free + 10 chargeable minutes).
 */
export function calculateWaitingFee(input: {
  pricingSnapshot: Record<string, any> | undefined;
  waitingMinutes: number;
  stage: 'pickup' | 'drop';
  env?: NodeJS.ProcessEnv;
}): WaitingFeeResult {
  const env = input.env ?? process.env;
  const freeMinutes = resolveWaitingFreeMinutes(env);
  const capMinutes = resolveWaitingFeeCapMinutes(env);
  const waitingMinutes = Math.max(0, Number(input.waitingMinutes) || 0);
  const perMin = resolveWaitingFeePerMinute(input.pricingSnapshot);
  const rawBillable = Math.max(0, Math.ceil(waitingMinutes - freeMinutes));
  const billableMinutes = Math.min(capMinutes, rawBillable);
  return {
    stage: input.stage,
    waitingMinutes: policyRound(waitingMinutes),
    freeMinutes,
    capMinutes,
    billableMinutes,
    waitingFeePerMin: perMin,
    waitingFee: policyRound(billableMinutes * perMin),
    capReached: rawBillable > capMinutes,
    provisional: true,
    note: `Provisional D9 waiting fee: ${freeMinutes} free minutes, then waitingFeePerMin capped at ${capMinutes} chargeable minutes.`,
  };
}

export interface RtoFareBreakdown {
  baseFare: number;
  returnLegKm: number;
  perKm: number;
  returnLegFare: number;
  waitingFee: number;
  calculatedTotal: number;
  configuredReturnFare: number;
  configuredReturnFarePct: number;
  provisional: true;
  note: string;
}

/**
 * Detailed RTO fare reference (D9 proposed: base fare + pickup waiting fee +
 * return leg road km at perKm). The charged return fare remains the configured
 * provisional percentage of subtotal (existing behavior) and this breakdown is
 * recorded for audit/dispute/refund calculations.
 */
export function calculateRtoFareBreakdown(input: {
  pricingSnapshot: Record<string, any> | undefined;
  waitingFee: number;
  env?: NodeJS.ProcessEnv;
}): RtoFareBreakdown {
  const snapshot = input.pricingSnapshot ?? {};
  const rule = snapshot.pricingRuleSnapshot ?? {};
  const lineItems = Array.isArray(snapshot.lineItems) ? snapshot.lineItems : [];
  const baseLine = lineItems.find((item: any) => item?.code === 'base_fare');
  const baseFare = Math.max(0, Number(baseLine?.amount ?? rule.baseFare ?? snapshot.baseFare ?? 0) || 0);
  const returnLegKm = Math.max(
    0,
    Number(snapshot.distanceKm ?? snapshot.roadDistanceKm ?? rule.distanceKm ?? 0) || 0,
  );
  const perKm = Math.max(0, Number(rule.perKm ?? snapshot.perKm ?? 0) || 0);
  const returnLegFare = policyRound(returnLegKm * perKm);
  const waitingFee = policyRound(Math.max(0, Number(input.waitingFee) || 0));
  const configured = calculateRtoReturnFare(snapshot, input.env ?? process.env);
  return {
    baseFare: policyRound(baseFare),
    returnLegKm: policyRound(returnLegKm),
    perKm: policyRound(perKm),
    returnLegFare,
    waitingFee,
    calculatedTotal: policyRound(baseFare + returnLegFare + waitingFee),
    configuredReturnFare: configured.returnFare,
    configuredReturnFarePct: configured.pct,
    provisional: true,
    note: 'Provisional D9 RTO fare reference: base fare + pickup waiting fee + return leg km at perKm; charged return fare follows the configured provisional policy.',
  };
}

export interface JobRefundQuote {
  paidAmount: number;
  stage: 'before_assign' | 'after_assign_before_pickup' | 'after_pickup';
  cancellationFee: number;
  rtoReturnFare: number;
  waitingFee: number;
  baseCharge: number;
  feeWaived: boolean;
  feeOverride?: number;
  totalCharged: number;
  refundableAmount: number;
  excessDue: number;
  provisional: true;
  note: string;
}

export function calculateJobRefundQuote(input: {
  pricingSnapshot: Record<string, any> | undefined;
  stage: 'before_assign' | 'after_assign_before_pickup' | 'after_pickup';
  collectedAmount?: number;
  cancellationFee?: number;
  rtoReturnFare?: number;
  waitingFee?: number;
  feeWaived?: boolean;
  feeOverride?: number;
}): JobRefundQuote {
  const snapshot = input.pricingSnapshot ?? {};
  const paidRaw = input.collectedAmount !== undefined
    ? Number(input.collectedAmount)
    : Number(snapshot.total ?? 0);
  const paidAmount = policyRound(Math.max(0, Number.isFinite(paidRaw) ? paidRaw : 0));
  const cancellationFee = policyRound(Math.max(0, Number(input.cancellationFee) || 0));
  const rtoReturnFare = policyRound(Math.max(0, Number(input.rtoReturnFare) || 0));
  const waitingFee = policyRound(Math.max(0, Number(input.waitingFee) || 0));
  const feeWaived = input.feeWaived === true;
  let baseCharge = 0;
  if (input.stage === 'after_assign_before_pickup') {
    baseCharge = cancellationFee;
  } else if (input.stage === 'after_pickup') {
    baseCharge = rtoReturnFare;
  }
  if (feeWaived) baseCharge = 0;
  if (input.feeOverride !== undefined && input.feeOverride !== null && !feeWaived) {
    baseCharge = policyRound(Math.max(0, Number(input.feeOverride) || 0));
  }
  const totalCharged = policyRound(baseCharge + waitingFee);
  const refundableAmount = policyRound(Math.max(0, paidAmount - totalCharged));
  const excessDue = policyRound(Math.max(0, totalCharged - paidAmount));
  return {
    paidAmount,
    stage: input.stage,
    cancellationFee,
    rtoReturnFare,
    waitingFee,
    baseCharge: policyRound(baseCharge),
    feeWaived,
    ...(input.feeOverride !== undefined && input.feeOverride !== null
      ? { feeOverride: policyRound(Math.max(0, Number(input.feeOverride) || 0)) }
      : {}),
    totalCharged,
    refundableAmount,
    excessDue,
    provisional: true,
    note: 'Provisional D9 refund calculation; no live payment capture/refund is executed by this policy service.',
  };
}

export function normalizeMoneyAmount(raw: unknown, field = 'amount'): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
    throw new BadRequestException(`${field} must be a non-negative number up to 1000000`);
  }
  return policyRound(value);
}
