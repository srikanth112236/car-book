/**
 * Delivery KYC/KYB document rules (Chunk 8.2).
 *
 * Pure helpers for provider webhook payload normalization, verification
 * result -> document update mapping, manual-review SLA timing and recheck
 * policy. No I/O; services handle persistence/audit/readiness refresh.
 */

export const KYC_MANUAL_REVIEW_SLA_DEFAULT_HOURS = 24;
export const KYC_MANUAL_REVIEW_SLA_MIN_HOURS = 1;
export const KYC_MANUAL_REVIEW_SLA_MAX_HOURS = 168;
export const KYC_RECHECK_INTERVAL_DEFAULT_DAYS = 30;
export const KYC_RECHECK_INTERVAL_MIN_DAYS = 1;
export const KYC_RECHECK_INTERVAL_MAX_DAYS = 365;
export const KYC_RECHECK_WINDOW_DEFAULT_DAYS = 7;
export const KYC_RECHECK_WINDOW_MIN_DAYS = 1;
export const KYC_RECHECK_WINDOW_MAX_DAYS = 60;
export const KYC_RECHECK_BATCH_DEFAULT = 50;
export const KYC_RECHECK_BATCH_MAX = 500;

export type KycDocumentResultStatus = 'verified' | 'rejected' | 'manual_review';
export type KycWebhookEventKind = 'document_result' | 'ignored';

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const raw = value === undefined || value === null || String(value).trim() === '' ? NaN : Number.parseInt(String(value), 10);
  const parsed = Number.isFinite(raw) ? raw : fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function resolveKycManualReviewSlaHours(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    env?.DELIVERY_KYC_MANUAL_REVIEW_SLA_HOURS,
    KYC_MANUAL_REVIEW_SLA_MIN_HOURS,
    KYC_MANUAL_REVIEW_SLA_MAX_HOURS,
    KYC_MANUAL_REVIEW_SLA_DEFAULT_HOURS,
  );
}

export function resolveKycRecheckIntervalDays(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    env?.DELIVERY_KYC_RECHECK_INTERVAL_DAYS,
    KYC_RECHECK_INTERVAL_MIN_DAYS,
    KYC_RECHECK_INTERVAL_MAX_DAYS,
    KYC_RECHECK_INTERVAL_DEFAULT_DAYS,
  );
}

export function resolveKycRecheckWindowDays(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    env?.DELIVERY_KYC_RECHECK_WINDOW_DAYS,
    KYC_RECHECK_WINDOW_MIN_DAYS,
    KYC_RECHECK_WINDOW_MAX_DAYS,
    KYC_RECHECK_WINDOW_DEFAULT_DAYS,
  );
}

export function resolveKycRecheckBatchSize(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(
    env?.DELIVERY_KYC_RECHECK_BATCH_SIZE,
    1,
    KYC_RECHECK_BATCH_MAX,
    KYC_RECHECK_BATCH_DEFAULT,
  );
}

function objectOf(value: unknown): Record<string, any> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {};
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'object') continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return '';
}

export function normalizeKycResultStatus(value: unknown): KycDocumentResultStatus | undefined {
  const status = String(value ?? '').trim().toLowerCase();
  if (['verified', 'approved', 'valid', 'pass', 'passed'].includes(status)) return 'verified';
  if (['rejected', 'failed', 'invalid', 'denied', 'fail'].includes(status)) return 'rejected';
  if (['manual_review', 'manual', 'pending', 'pending_review', 'under_review', 'review'].includes(status)) {
    return 'manual_review';
  }
  return undefined;
}

export interface NormalizedKycWebhookPayload {
  eventId?: string;
  eventType: string;
  eventKind: KycWebhookEventKind;
  status?: KycDocumentResultStatus;
  companyId: string;
  riderId: string;
  documentId: string;
  documentType: string;
  reasonCode?: string;
  expiresAt?: string;
  providerReference?: string;
  provider?: string;
}

/**
 * Normalizes flat or nested KYC provider webhook payloads. Recognized results
 * map to verified/rejected/manual_review from an explicit status or event type;
 * unrelated events are acknowledged as ignored without mutation.
 */
export function normalizeKycWebhookPayload(payload: unknown): NormalizedKycWebhookPayload {
  const root = objectOf(payload);
  const nested = [
    root,
    objectOf(root.payload),
    objectOf(root.data),
    objectOf(root.result),
    objectOf(root.document),
    objectOf(root.metadata),
    objectOf(objectOf(root.payload).document),
    objectOf(objectOf(root.payload).result),
    objectOf(objectOf(root.data).document),
    objectOf(objectOf(root.data).result),
  ];
  const pick = (...keys: string[]): string => firstText(...nested.flatMap((source) => keys.map((key) => source[key])));
  const eventType = firstText(root.type, root.event, objectOf(root.payload).type, objectOf(root.payload).event).toLowerCase();
  const explicitStatus = pick(
    'status',
    'verificationStatus',
    'verification_status',
    'documentStatus',
    'document_status',
  );
  let status = normalizeKycResultStatus(explicitStatus);
  if (!status && eventType) {
    if (eventType.includes('manual') || eventType.includes('pending_review') || eventType.includes('under_review')) {
      status = 'manual_review';
    } else if (eventType.includes('reject') || eventType.includes('fail') || eventType.includes('invalid')) {
      status = 'rejected';
    } else if (eventType.includes('verified') || eventType.includes('approved') || eventType.includes('passed')) {
      status = 'verified';
    } else if (eventType.includes('status') && normalizeKycResultStatus(explicitStatus)) {
      status = normalizeKycResultStatus(explicitStatus);
    }
  }
  const eventId = firstText(root.id, root.eventId, root.event_id, objectOf(root.payload).id, objectOf(root.payload).eventId);
  const reasonCode = pick('reasonCode', 'reason_code', 'reason', 'failureReason', 'failure_reason', 'code');
  const expiresAt = pick('expiresAt', 'expires_at', 'expiryDate', 'expiry_date', 'validUntil', 'valid_until');
  const providerReference = pick('providerReference', 'provider_reference', 'providerRef', 'provider_ref', 'reference', 'documentReference');
  const provider = pick('provider', 'verificationProvider');
  return {
    ...(eventId ? { eventId } : {}),
    eventType: eventType || 'kyc.event',
    eventKind: status ? 'document_result' : 'ignored',
    ...(status ? { status } : {}),
    companyId: pick('companyId', 'company_id', 'tenantId', 'tenant_id'),
    riderId: pick('riderId', 'rider_id'),
    documentId: pick('documentId', 'document_id'),
    documentType: pick('documentType', 'document_type', 'type'),
    ...(reasonCode ? { reasonCode: reasonCode.slice(0, 300) } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    ...(providerReference ? { providerReference: providerReference.slice(0, 120) } : {}),
    ...(provider ? { provider: provider.slice(0, 80) } : {}),
  };
}

export interface KycDocumentVerificationUpdate {
  set: Record<string, any>;
  unset: Record<string, 1>;
}

/**
 * Maps a document verification outcome (submission, webhook or recheck) to
 * additive document fields. Verified documents get a future recheck; manual
 * review sets an SLA due time and clears any prior breach marker.
 */
export function buildKycDocumentVerificationUpdate(input: {
  status: KycDocumentResultStatus;
  providerName: string;
  provider?: string;
  reasonCode?: string;
  providerReference?: string;
  expiresAt?: Date;
  now: Date;
  env?: NodeJS.ProcessEnv;
}): KycDocumentVerificationUpdate {
  const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
  const env = input.env ?? process.env;
  const set: Record<string, any> = {
    verificationProvider: input.provider || input.providerName,
  };
  const unset: Record<string, 1> = {};
  if (input.reasonCode) set.verificationReasonCode = String(input.reasonCode).slice(0, 300);
  if (input.providerReference) set.providerReference = String(input.providerReference).slice(0, 120);
  if (input.expiresAt) set.expiresAt = input.expiresAt;

  if (input.status === 'verified') {
    set.status = 'verified';
    set.verifiedAt = now;
    set.manualReview = false;
    set.recheckAt = new Date(now.getTime() + resolveKycRecheckIntervalDays(env) * 86_400_000);
    unset.rejectionReason = 1;
    unset.manualReviewDueAt = 1;
    unset.manualReviewSlaBreachedAt = 1;
  } else if (input.status === 'rejected') {
    set.status = 'rejected';
    set.rejectionReason = String(input.reasonCode || 'KYC_REJECTED').slice(0, 300);
    set.manualReview = false;
    unset.verifiedAt = 1;
    unset.manualReviewDueAt = 1;
    unset.manualReviewSlaBreachedAt = 1;
    unset.recheckAt = 1;
  } else {
    set.status = 'pending';
    set.manualReview = true;
    set.manualReviewDueAt = new Date(now.getTime() + resolveKycManualReviewSlaHours(env) * 3_600_000);
    unset.verifiedAt = 1;
    unset.rejectionReason = 1;
    unset.recheckAt = 1;
    unset.manualReviewSlaBreachedAt = 1;
  }
  return { set, unset };
}

export function isKycManualReviewSlaBreached(doc: Record<string, any> | null | undefined, now: Date): boolean {
  if (!doc || doc.manualReview !== true) return false;
  if (doc.manualReviewSlaBreachedAt) return true;
  const due = doc.manualReviewDueAt instanceof Date ? doc.manualReviewDueAt : new Date(String(doc.manualReviewDueAt ?? ''));
  return Number.isFinite(due.getTime()) && due.getTime() <= now.getTime();
}
