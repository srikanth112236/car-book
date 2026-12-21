import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  normalizeRideCancellationPolicy,
  type RideCancellationPolicyLike,
  type RideCancellationDriverPenaltyPolicy,
  type NormalizedRideCancellationPolicy,
} from '../rides/ride-cancel.rules';

/**
 * Local Rides driver penalty + appeal rules (Phase 6.3).
 *
 * Pure helpers for zone-configured driver penalties (post-accept cancellation
 * and driver no-show), deterministic idempotency keys, appeal deadlines and
 * evidence/dto normalization. No I/O here.
 */

export const RIDE_DRIVER_NO_SHOW_REASON_CODE = 'driver_no_show';

export const RIDE_PENALTY_TYPES = ['post_accept_cancel', 'no_show'] as const;
export type RidePenaltyType = (typeof RIDE_PENALTY_TYPES)[number];

export const RIDE_PENALTY_STATUSES = ['applied', 'appealed', 'upheld', 'waived'] as const;
export type RidePenaltyStatus = (typeof RIDE_PENALTY_STATUSES)[number];

export const RIDE_PENALTY_DECISIONS = ['uphold', 'waive'] as const;
export type RidePenaltyDecision = (typeof RIDE_PENALTY_DECISIONS)[number];

export const RIDE_PENALTY_POST_ACCEPT_STATUSES = [
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
] as const;

export const RIDE_PENALTY_MAX_EVIDENCE_REFS = 10;
export const RIDE_PENALTY_EVIDENCE_REF_MAX_LENGTH = 200;
export const RIDE_PENALTY_REASON_MIN_LENGTH = 10;
export const RIDE_PENALTY_REASON_MAX_LENGTH = 500;
export const RIDE_PENALTY_RESOLVE_NOTE_MIN_LENGTH = 5;
export const RIDE_PENALTY_RESOLVE_NOTE_MAX_LENGTH = 500;

export interface RideDriverPenaltyEvaluation {
  applicable: boolean;
  type: RidePenaltyType;
  amountPaise: number;
  cooldownMinutes: number;
  exempt: boolean;
  appealWindowHours: number;
  reasonCode?: string;
}

export function normalizeRidePenaltyType(value: unknown): RidePenaltyType {
  const type = String(value ?? '').trim().toLowerCase();
  if (!(RIDE_PENALTY_TYPES as readonly string[]).includes(type)) {
    throw new BadRequestException(`type must be one of ${RIDE_PENALTY_TYPES.join(', ')}`);
  }
  return type as RidePenaltyType;
}

export function normalizeRidePenaltyDecision(value: unknown): RidePenaltyDecision {
  const decision = String(value ?? '').trim().toLowerCase();
  if (!(RIDE_PENALTY_DECISIONS as readonly string[]).includes(decision)) {
    throw new BadRequestException(`decision must be one of ${RIDE_PENALTY_DECISIONS.join(', ')}`);
  }
  return decision as RidePenaltyDecision;
}

export function normalizeRidePenaltyEvidenceRefs(input: unknown): string[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new BadRequestException('evidenceRefs must be an array of strings');
  }
  const out: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') {
      throw new BadRequestException('evidenceRefs must contain strings');
    }
    const ref = raw.trim();
    if (!ref || ref.length > RIDE_PENALTY_EVIDENCE_REF_MAX_LENGTH) {
      throw new BadRequestException(
        `evidenceRefs entries must be 1-${RIDE_PENALTY_EVIDENCE_REF_MAX_LENGTH} characters`,
      );
    }
    if (!out.includes(ref)) out.push(ref);
  }
  if (out.length > RIDE_PENALTY_MAX_EVIDENCE_REFS) {
    throw new BadRequestException(`evidenceRefs cannot exceed ${RIDE_PENALTY_MAX_EVIDENCE_REFS} entries`);
  }
  return out;
}

/** Deterministic penalty id (`rpen_<24hex>`) per company/rider/ride/type. */
export function computeRidePenaltyId(input: {
  companyId: string;
  riderId: string;
  rideId: string;
  type: RidePenaltyType;
}): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        'ride_penalty_v1',
        String(input.companyId).trim(),
        String(input.riderId).trim(),
        String(input.rideId).trim(),
        String(input.type).trim().toLowerCase(),
      ]),
    )
    .digest('hex');
  return `rpen_${digest.slice(0, 24)}`;
}

/** Deterministic dedupe key: one penalty per (company, ride, type). */
export function computeRidePenaltyKey(input: {
  companyId: string;
  rideId: string;
  type: RidePenaltyType;
}): string {
  const digest = createHash('sha256')
    .update(
      JSON.stringify([
        'ride_penalty_key_v1',
        String(input.companyId).trim(),
        String(input.rideId).trim(),
        String(input.type).trim().toLowerCase(),
      ]),
    )
    .digest('hex');
  return `rpk_${digest.slice(0, 32)}`;
}

/**
 * Resolve the zone driver penalty for a driver post-accept cancellation or
 * driver no-show. Exempt reason codes and zero/unconfigured amounts yield
 * `applicable:false` (no penalty row/ledger debit created).
 */
export function evaluateRideDriverPenalty(input: {
  type: RidePenaltyType | string;
  rideStatus?: string | null;
  reasonCode?: string | null;
  policy?:
    | RideCancellationDriverPenaltyPolicy
    | RideCancellationPolicyLike
    | NormalizedRideCancellationPolicy
    | Record<string, any>
    | null;
}): RideDriverPenaltyEvaluation {
  const type = normalizeRidePenaltyType(input?.type);
  const source =
    input?.policy && typeof input.policy === 'object' ? (input.policy as Record<string, any>) : null;
  const wrapped =
    source &&
    !('driverPenaltyPolicy' in source) &&
    !('customerFeeMatrix' in source) &&
    !('freeWindowMinutes' in source)
      ? { driverPenaltyPolicy: source }
      : source;
  const policy = normalizeRideCancellationPolicy(wrapped as any);
  const driverPolicy = policy.driverPenaltyPolicy;
  const status = String(input?.rideStatus ?? '').trim().toLowerCase();
  const reasonCode = String(input?.reasonCode ?? '').trim().toLowerCase();
  const exempt = Boolean(reasonCode && driverPolicy.exemptReasonCodes.includes(reasonCode));
  const base = {
    type,
    exempt,
    appealWindowHours: driverPolicy.appealWindowHours,
    amountPaise: 0,
    cooldownMinutes: 0,
  };
  if (!(RIDE_PENALTY_POST_ACCEPT_STATUSES as readonly string[]).includes(status)) {
    return { ...base, applicable: false, reasonCode: 'PENALTY_STATUS_NOT_POST_ACCEPT' };
  }
  if (exempt) {
    return { ...base, applicable: false, reasonCode: 'DRIVER_PENALTY_EXEMPT' };
  }
  const amountPaise =
    type === 'post_accept_cancel'
      ? driverPolicy.postAcceptCancelPenaltyPaise
      : driverPolicy.noShowPenaltyPaise;
  const cooldownMinutes =
    type === 'post_accept_cancel'
      ? driverPolicy.postAcceptCancelCooldownMinutes
      : driverPolicy.noShowCooldownMinutes;
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    return { ...base, applicable: false, reasonCode: 'PENALTY_NOT_CONFIGURED' };
  }
  return {
    ...base,
    applicable: true,
    amountPaise,
    cooldownMinutes: Math.max(0, Math.trunc(Number(cooldownMinutes) || 0)),
  };
}

export function ridePenaltyAppealDeadline(
  createdAt: Date | string,
  appealWindowHours: number,
): Date {
  const created = createdAt instanceof Date ? createdAt : new Date(String(createdAt));
  const base = Number.isFinite(created.getTime()) ? created : new Date();
  const parsed = Number(appealWindowHours);
  const hours = Number.isFinite(parsed)
    ? Math.min(168, Math.max(1, Math.trunc(parsed)))
    : 48;
  return new Date(base.getTime() + hours * 3600_000);
}
