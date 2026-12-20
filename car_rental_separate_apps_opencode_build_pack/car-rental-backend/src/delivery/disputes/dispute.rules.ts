import { BadRequestException } from '@nestjs/common';

/**
 * Pure delivery dispute rules (Chunk 6.7).
 *
 * Dispute lifecycle, SLA clock, evidence limits and provisional D8
 * refund/reserve resolution math. No I/O; services handle persistence, audit
 * and notifications.
 */

export const DELIVERY_DISPUTE_REASONS = [
  'damaged',
  'missing_item',
  'late_delivery',
  'wrong_delivery',
  'rider_behaviour',
  'fare_issue',
  'other',
] as const;
export type DeliveryDisputeReason = (typeof DELIVERY_DISPUTE_REASONS)[number];

export const DELIVERY_DISPUTE_STATUSES = [
  'open',
  'under_review',
  'resolved_refund',
  'resolved_rejected',
] as const;
export type DeliveryDisputeStatus = (typeof DELIVERY_DISPUTE_STATUSES)[number];

export const DELIVERY_DISPUTE_RESOLUTION_STATUSES = [
  'under_review',
  'resolved_refund',
  'resolved_rejected',
] as const;
export type DeliveryDisputeResolutionStatus = (typeof DELIVERY_DISPUTE_RESOLUTION_STATUSES)[number];

export const DELIVERY_DISPUTE_EVIDENCE_SOURCES = ['customer', 'rider', 'admin', 'system'] as const;
export type DeliveryDisputeEvidenceSource = (typeof DELIVERY_DISPUTE_EVIDENCE_SOURCES)[number];

/** Job states where a dispute can be opened; opening transitions to `disputed`. */
export const DISPUTE_OPENABLE_JOB_STATUSES = [
  'picked_up',
  'in_transit',
  'arrived_drop',
  'delivered',
  'rto_in_progress',
  'rto_completed',
  'disputed',
] as const;

export const DISPUTE_MAX_EVIDENCE = 20;
export const DISPUTE_MAX_REFS = 10;
export const DISPUTE_MAX_NOTE = 500;
export const DISPUTE_MAX_DESCRIPTION = 2000;

export const DISPUTE_SLA_DEFAULT_HOURS = 48;
export const DISPUTE_SLA_MIN_HOURS = 1;
export const DISPUTE_SLA_MAX_HOURS = 168;
export const DISPUTE_RESERVE_DEFAULT_PCT = 100;
export const DISPUTE_RESERVE_MIN_PCT = 0;
export const DISPUTE_RESERVE_MAX_PCT = 100;
export const DISPUTE_EVIDENCE_DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
export const DISPUTE_EVIDENCE_MIN_MAX_BYTES = 1024;
export const DISPUTE_EVIDENCE_MAX_MAX_BYTES = 7 * 1024 * 1024;

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function envInt(env: NodeJS.ProcessEnv | undefined, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function envNumber(env: NodeJS.ProcessEnv | undefined, key: string, fallback: number): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function resolveDisputeSlaHours(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    envInt(env, 'DELIVERY_DISPUTE_SLA_HOURS', DISPUTE_SLA_DEFAULT_HOURS),
    DISPUTE_SLA_MIN_HOURS,
    DISPUTE_SLA_MAX_HOURS,
  );
}

export function resolveDisputeReservePct(env: NodeJS.ProcessEnv = process.env): number {
  const value = envNumber(env, 'DELIVERY_DISPUTE_RESERVE_PCT', DISPUTE_RESERVE_DEFAULT_PCT);
  return Math.min(DISPUTE_RESERVE_MAX_PCT, Math.max(DISPUTE_RESERVE_MIN_PCT, Math.round(value * 100) / 100));
}

export function resolveDisputeEvidenceMaxBytes(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    envInt(env, 'DELIVERY_DISPUTE_EVIDENCE_MAX_BYTES', DISPUTE_EVIDENCE_DEFAULT_MAX_BYTES),
    DISPUTE_EVIDENCE_MIN_MAX_BYTES,
    DISPUTE_EVIDENCE_MAX_MAX_BYTES,
  );
}

export function roundDisputeMoney(value: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 0;
  return Math.max(0, Math.round((numeric + Number.EPSILON) * 100) / 100);
}

export function isResolvedDisputeStatus(status: unknown): boolean {
  return status === 'resolved_refund' || status === 'resolved_rejected';
}

export function isDisputeStatus(value: unknown): value is DeliveryDisputeStatus {
  return (DELIVERY_DISPUTE_STATUSES as readonly string[]).includes(String(value ?? ''));
}

export function canTransitionDispute(from: unknown, to: unknown): boolean {
  const current = String(from ?? '');
  const next = String(to ?? '');
  if (!isDisputeStatus(current)) return false;
  if (!(DELIVERY_DISPUTE_RESOLUTION_STATUSES as readonly string[]).includes(next)) return false;
  if (isResolvedDisputeStatus(current)) return false;
  if (current === 'open') return true;
  if (current === 'under_review') return next === 'under_review' || next.startsWith('resolved_');
  return false;
}

export function assertDisputeReason(value: unknown): DeliveryDisputeReason {
  const reason = String(value ?? '').trim();
  if (!(DELIVERY_DISPUTE_REASONS as readonly string[]).includes(reason)) {
    throw new BadRequestException({
      code: 'DISPUTE_REASON_INVALID',
      message: `reason must be one of ${DELIVERY_DISPUTE_REASONS.join(', ')}`,
    });
  }
  return reason as DeliveryDisputeReason;
}

export function normalizeDisputeDescription(value: unknown): string {
  const description = String(value ?? '').trim();
  if (description.length < 5 || description.length > DISPUTE_MAX_DESCRIPTION) {
    throw new BadRequestException({
      code: 'DISPUTE_DESCRIPTION_INVALID',
      message: `description must be 5-${DISPUTE_MAX_DESCRIPTION} characters`,
    });
  }
  return description;
}

export function normalizeDisputeResolutionNote(value: unknown): string {
  const note = String(value ?? '').trim();
  if (note.length < 5 || note.length > DISPUTE_MAX_DESCRIPTION) {
    throw new BadRequestException({
      code: 'DISPUTE_RESOLUTION_INVALID',
      message: `resolution must be 5-${DISPUTE_MAX_DESCRIPTION} characters`,
    });
  }
  return note;
}

export function normalizeDisputeEvidenceRefs(
  raw: unknown,
  options: { field?: string; max?: number } = {},
): string[] {
  const field = options.field ?? 'evidenceIds';
  const max = options.max ?? DISPUTE_MAX_REFS;
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new BadRequestException({ code: 'DISPUTE_EVIDENCE_INVALID', message: `${field} must be an array` });
  }
  const out: string[] = [];
  for (const entry of raw) {
    const value = String(entry ?? '').trim();
    if (!value) {
      throw new BadRequestException({
        code: 'DISPUTE_EVIDENCE_INVALID',
        message: `${field} entries must be non-empty strings`,
      });
    }
    if (value.length > 300) {
      throw new BadRequestException({
        code: 'DISPUTE_EVIDENCE_INVALID',
        message: `${field} entries must be at most 300 characters`,
      });
    }
    if (!out.includes(value)) out.push(value);
    if (out.length > max) {
      throw new BadRequestException({
        code: 'DISPUTE_EVIDENCE_INVALID',
        message: `At most ${max} ${field} entries are allowed`,
      });
    }
  }
  return out;
}

export interface DisputeResolutionQuote {
  status: DeliveryDisputeResolutionStatus;
  paidAmount: number;
  refundAmount: number;
  reserveAmount: number;
  reservePct: number;
  provisional: true;
  note: string;
}

export const DISPUTE_RESOLUTION_PROVISIONAL_NOTE =
  'Provisional D8 dispute resolution quote; no live payment refund or ledger reserve transfer is executed by this workflow.';

export function computeDisputeResolutionQuote(input: {
  status: DeliveryDisputeResolutionStatus;
  paidAmount: number;
  refundAmount?: number;
  reserveAmount?: number;
  env?: NodeJS.ProcessEnv;
}): DisputeResolutionQuote {
  const status = String(input.status ?? '') as DeliveryDisputeResolutionStatus;
  if (!(DELIVERY_DISPUTE_RESOLUTION_STATUSES as readonly string[]).includes(status)) {
    throw new BadRequestException({
      code: 'DISPUTE_STATUS_INVALID',
      message: `status must be one of ${DELIVERY_DISPUTE_RESOLUTION_STATUSES.join(', ')}`,
    });
  }
  const paidAmount = roundDisputeMoney(input.paidAmount);
  const reservePct = resolveDisputeReservePct(input.env ?? process.env);
  const hasRefund = input.refundAmount !== undefined && input.refundAmount !== null;
  const refundValue = hasRefund ? Number(input.refundAmount) : 0;
  const hasReserve = input.reserveAmount !== undefined && input.reserveAmount !== null;
  const reserveValue = hasReserve ? Number(input.reserveAmount) : 0;

  if (status === 'under_review') {
    if ((hasRefund && refundValue > 0) || (hasReserve && reserveValue > 0)) {
      throw new BadRequestException({
        code: 'DISPUTE_REFUND_NOT_ALLOWED',
        message: 'refundAmount/reserveAmount cannot be set while the dispute is only under review',
      });
    }
    return {
      status,
      paidAmount,
      refundAmount: 0,
      reserveAmount: 0,
      reservePct,
      provisional: true,
      note: DISPUTE_RESOLUTION_PROVISIONAL_NOTE,
    };
  }

  if (status === 'resolved_rejected') {
    if ((hasRefund && refundValue > 0) || (hasReserve && reserveValue > 0)) {
      throw new BadRequestException({
        code: 'DISPUTE_REFUND_NOT_ALLOWED',
        message: 'refundAmount/reserveAmount must be 0 when rejecting a dispute',
      });
    }
    return {
      status,
      paidAmount,
      refundAmount: 0,
      reserveAmount: 0,
      reservePct,
      provisional: true,
      note: DISPUTE_RESOLUTION_PROVISIONAL_NOTE,
    };
  }

  // resolved_refund
  if (!hasRefund || !Number.isFinite(refundValue) || refundValue <= 0) {
    throw new BadRequestException({
      code: 'DISPUTE_REFUND_REQUIRED',
      message: 'refundAmount must be greater than 0 for resolved_refund',
    });
  }
  if (refundValue > 1_000_000) {
    throw new BadRequestException({
      code: 'DISPUTE_REFUND_INVALID',
      message: 'refundAmount must not exceed 1000000',
    });
  }
  const refundAmount = roundDisputeMoney(refundValue);
  if (paidAmount > 0 && refundAmount > paidAmount + 0.005) {
    throw new BadRequestException({
      code: 'DISPUTE_REFUND_EXCEEDS_PAID',
      message: `refundAmount (${refundAmount}) cannot exceed the paid amount (${paidAmount})`,
      paidAmount,
      refundAmount,
    });
  }
  let reserveAmount: number;
  if (hasReserve) {
    if (!Number.isFinite(reserveValue) || reserveValue < 0 || reserveValue > 1_000_000) {
      throw new BadRequestException({
        code: 'DISPUTE_RESERVE_INVALID',
        message: 'reserveAmount must be between 0 and 1000000',
      });
    }
    reserveAmount = roundDisputeMoney(reserveValue);
  } else {
    reserveAmount = roundDisputeMoney((refundAmount * reservePct) / 100);
  }
  return {
    status,
    paidAmount,
    refundAmount,
    reserveAmount,
    reservePct,
    provisional: true,
    note: DISPUTE_RESOLUTION_PROVISIONAL_NOTE,
  };
}

export function computeDisputeSlaDeadline(now: Date, env: NodeJS.ProcessEnv = process.env): Date {
  const hours = resolveDisputeSlaHours(env);
  return new Date(now.getTime() + hours * 3600_000);
}

export function computeDisputeSlaRemainingMs(
  slaDeadline: unknown,
  now: Date,
  resolved = false,
): number | undefined {
  if (resolved) return 0;
  if (!slaDeadline) return undefined;
  const deadline = slaDeadline instanceof Date ? slaDeadline : new Date(String(slaDeadline));
  if (!Number.isFinite(deadline.getTime())) return undefined;
  return Math.max(0, deadline.getTime() - now.getTime());
}

export function isDisputeSlaBreached(
  row: { status?: unknown; slaDeadline?: unknown; slaBreached?: unknown },
  now: Date,
): boolean {
  if (isResolvedDisputeStatus(row?.status)) return false;
  if (row?.slaBreached === true) return true;
  if (!row?.slaDeadline) return false;
  const deadline = row.slaDeadline instanceof Date ? row.slaDeadline : new Date(String(row.slaDeadline));
  return Number.isFinite(deadline.getTime()) && now.getTime() > deadline.getTime();
}
