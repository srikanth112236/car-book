import { DELIVERY_ACTIVE_ASSIGNMENT_STATUSES } from '../schemas/delivery-index-manifest';

/**
 * Fair-use usage + in-flight completion rules (Chunk 5.7, Plan 7.1/10.3, D4/D5).
 *
 * - New offers go through the hard eligibility gate: active plan covering the
 *   job start window + zone/class + fair-use quota.
 * - Completed jobs increment the period usage counter once per job.
 * - If a plan expires while a job is already active, the active job may still
 *   complete; only new offers are blocked. Completion evaluation deliberately
 *   does not consult subscription status, window or quota.
 */

export const IN_FLIGHT_COMPLETION_JOB_STATUSES = [
  'rider_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'picked_up',
  'in_transit',
  'arrived_drop',
] as const;

export const IN_FLIGHT_COMPLETION_WARNING =
  'IN_FLIGHT_COMPLETION_BYPASSES_SUBSCRIPTION_AND_QUOTA_GATE';

const IN_FLIGHT_STATUS_SET = new Set<string>(IN_FLIGHT_COMPLETION_JOB_STATUSES);
const ACTIVE_ASSIGNMENT_STATUS_SET = new Set<string>(DELIVERY_ACTIVE_ASSIGNMENT_STATUSES);

export const FAIR_USE_NEAR_LIMIT_RATIO = 0.8;

function toNonNegativeInt(value: unknown, fallback = 0): number {
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.floor(parsed));
}

function parseIso(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export interface FairUseInput {
  jobsUsed?: number | null;
  jobsUsedInPeriod?: number | null;
  jobQuotaFairUse?: number | null;
  jobQuota?: number | null;
  quota?: number | null;
  endsAt?: Date | string | null;
}

export interface FairUseUsage {
  used: number;
  quota: number | null;
  unlimited: boolean;
  remaining: number | null;
  /** True when a finite quota exists and used >= quota (new offers blocked). */
  exhausted: boolean;
  /** True when a finite quota exists and used > quota. */
  overLimit: boolean;
  /** True when a finite positive quota is at/above 80% but not yet exhausted. */
  nearLimit: boolean;
  periodEndsAt?: string;
}

/**
 * Pure fair-use usage evaluation used by the eligibility gate, dispatch
 * diagnostics and rider subscription responses. A missing/null quota means
 * unlimited fair use; quota 0 blocks every offer.
 */
export function evaluateFairUseUsage(input: FairUseInput | null | undefined): FairUseUsage {
  const row = input && typeof input === 'object' ? input : {};
  const usedSource =
    row.jobsUsed !== undefined && row.jobsUsed !== null
      ? row.jobsUsed
      : row.jobsUsedInPeriod;
  const used = toNonNegativeInt(usedSource, 0);
  const quotaSource: unknown =
    row.jobQuotaFairUse !== undefined && row.jobQuotaFairUse !== null
      ? row.jobQuotaFairUse
      : row.jobQuota !== undefined && row.jobQuota !== null
        ? row.jobQuota
        : row.quota;
  const quotaNumber =
    quotaSource === undefined || quotaSource === null || quotaSource === ''
      ? NaN
      : Number(quotaSource);
  const finiteQuota = Number.isFinite(quotaNumber) && quotaNumber >= 0;
  const quota = finiteQuota ? Math.floor(quotaNumber) : null;
  const periodEndsAt = parseIso(row.endsAt);
  if (quota === null) {
    return {
      used,
      quota: null,
      unlimited: true,
      remaining: null,
      exhausted: false,
      overLimit: false,
      nearLimit: false,
      ...(periodEndsAt ? { periodEndsAt } : {}),
    };
  }
  const remaining = Math.max(0, quota - used);
  const exhausted = used >= quota;
  const overLimit = used > quota;
  const nearLimit =
    !exhausted && quota > 0 && used / quota >= FAIR_USE_NEAR_LIMIT_RATIO;
  return {
    used,
    quota,
    unlimited: false,
    remaining,
    exhausted,
    overLimit,
    nearLimit,
    ...(periodEndsAt ? { periodEndsAt } : {}),
  };
}

export function isFairUseExhausted(input: FairUseInput | null | undefined): boolean {
  return evaluateFairUseUsage(input).exhausted;
}

export function isInFlightCompletionJobStatus(status: unknown): boolean {
  return IN_FLIGHT_STATUS_SET.has(String(status ?? ''));
}

function isActiveAssignment(assignment: any): boolean {
  if (!assignment || typeof assignment !== 'object') return false;
  if (assignment.isActive === false) return false;
  const status = String(assignment.status ?? '');
  if (status && !ACTIVE_ASSIGNMENT_STATUS_SET.has(status)) return false;
  if (assignment.leaseRevokedAt) return false;
  return assignment.isActive === true || ACTIVE_ASSIGNMENT_STATUS_SET.has(status);
}

export type InFlightCompletionReasonCode =
  | 'JOB_NOT_FOUND'
  | 'IN_FLIGHT_RIDER_REQUIRED'
  | 'NO_ACTIVE_ASSIGNMENT'
  | 'ASSIGNMENT_RIDER_MISMATCH'
  | 'ASSIGNMENT_JOB_MISMATCH'
  | 'JOB_ALREADY_COMPLETED'
  | 'JOB_NOT_IN_FLIGHT';

export interface InFlightCompletionInput {
  job?: Record<string, any> | null;
  assignment?: Record<string, any> | null;
  riderId?: string | null;
  jobId?: string | null;
}

export interface InFlightCompletionResult {
  allowed: boolean;
  jobId: string | null;
  riderId: string | null;
  reasonCodes: InFlightCompletionReasonCode[];
  /** Always false: in-flight completion never re-checks plan status/window. */
  subscriptionChecked: false;
  /** Always false: in-flight completion never re-checks fair-use quota. */
  quotaChecked: false;
  warnings: string[];
}

/**
 * Pure in-flight completion rule. A job that already has an active assignment
 * for the rider may finish even when the rider's plan expired, entered
 * past_due or the fair-use quota is exhausted. New offers remain blocked by
 * `evaluateRiderEligibility`.
 */
export function evaluateInFlightCompletion(
  input: InFlightCompletionInput | null | undefined,
): InFlightCompletionResult {
  const row = input && typeof input === 'object' ? input : {};
  const job = row.job && typeof row.job === 'object' ? row.job : null;
  const assignment = row.assignment && typeof row.assignment === 'object' ? row.assignment : null;
  const riderId = String(row.riderId ?? '').trim() || null;
  const jobId = String(row.jobId ?? job?.jobId ?? assignment?.jobId ?? '').trim() || null;
  const reasonCodes: InFlightCompletionReasonCode[] = [];

  if (!job) reasonCodes.push('JOB_NOT_FOUND');
  if (!riderId) reasonCodes.push('IN_FLIGHT_RIDER_REQUIRED');
  if (job && jobId && job.jobId !== undefined && String(job.jobId) !== jobId) {
    reasonCodes.push('ASSIGNMENT_JOB_MISMATCH');
  }

  if (!assignment) {
    reasonCodes.push('NO_ACTIVE_ASSIGNMENT');
  } else {
    if (!isActiveAssignment(assignment)) reasonCodes.push('NO_ACTIVE_ASSIGNMENT');
    if (riderId && String(assignment.riderId ?? '') !== riderId) {
      reasonCodes.push('ASSIGNMENT_RIDER_MISMATCH');
    }
    if (jobId && assignment.jobId !== undefined && String(assignment.jobId) !== jobId) {
      reasonCodes.push('ASSIGNMENT_JOB_MISMATCH');
    }
  }

  if (job) {
    const status = String(job.status ?? '');
    if (status === 'delivered' || status === 'closed') {
      reasonCodes.push('JOB_ALREADY_COMPLETED');
    } else if (!isInFlightCompletionJobStatus(status)) {
      reasonCodes.push('JOB_NOT_IN_FLIGHT');
    }
  }

  const uniqueReasons = [...new Set(reasonCodes)];
  const allowed = uniqueReasons.length === 0;
  return {
    allowed,
    jobId,
    riderId,
    reasonCodes: uniqueReasons,
    subscriptionChecked: false,
    quotaChecked: false,
    warnings: allowed ? [IN_FLIGHT_COMPLETION_WARNING] : [],
  };
}

/**
 * Fair-use usage is recorded when a job reaches `delivered` (never on every
 * intermediate transition). Duplicate/retried calls are idempotent by jobId.
 */
export function shouldRecordJobCompletionUsage(fromStatus: unknown, toStatus: unknown): boolean {
  return (
    String(toStatus ?? '') === 'delivered' &&
    String(fromStatus ?? '') !== 'delivered'
  );
}
