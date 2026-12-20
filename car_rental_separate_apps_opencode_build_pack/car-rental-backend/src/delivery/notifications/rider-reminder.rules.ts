import { createHash } from 'node:crypto';

/**
 * Pure rider document/subscription reminder rules (Chunk 5.10).
 *
 * Matrix-aligned thresholds: documents D-30 / D-7 / D-1; active plan expiry
 * D-3 / D-1 / D0. Deterministic notification ids keep reminder jobs idempotent
 * across retries and process restarts (persisted in `ridernotifications`).
 */

export const RIDER_DOCUMENT_REMINDER_THRESHOLDS = [30, 7, 1] as const;
export const RIDER_SUBSCRIPTION_REMINDER_THRESHOLDS = [3, 1, 0] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
}

/** Whole days until expiry rounded up (e.g. +30h -> 2 days; -1h -> 0 days). */
export function daysUntilExpiry(expiresAt: unknown, now: Date): number | undefined {
  const expiry = parseDate(expiresAt);
  if (!expiry) return undefined;
  const days = Math.ceil((expiry.getTime() - now.getTime()) / DAY_MS);
  return days === 0 ? 0 : days;
}

/** Smallest document threshold covering `daysUntil` (D-30/D-7/D-1); expired/past >30 skipped. */
export function resolveDocumentReminderThreshold(daysUntil: unknown): number | undefined {
  const days = Number(daysUntil);
  if (!Number.isFinite(days) || days < 0) return undefined;
  if (days <= 1) return 1;
  if (days <= 7) return 7;
  if (days <= 30) return 30;
  return undefined;
}

/** Subscription expiry bucket D-3/D-1/D0 (D0 covers expiry today/within the hour). */
export function resolveSubscriptionReminderThreshold(daysUntil: unknown): number | undefined {
  const days = Number(daysUntil);
  if (!Number.isFinite(days)) return undefined;
  if (days > 3) return undefined;
  if (days <= 0) return 0;
  if (days <= 1) return 1;
  return 3;
}

function hashId(prefix: string, basis: string): string {
  const digest = createHash('sha256').update(basis).digest('hex').slice(0, 24);
  return `${prefix}_${digest}`;
}

export function documentReminderNotificationId(
  companyId: string,
  riderId: string,
  documentId: string,
  thresholdDays: number,
): string {
  return hashId('rem_doc', `${companyId}|${riderId}|${documentId}|${thresholdDays}`);
}

export function subscriptionReminderNotificationId(
  companyId: string,
  riderId: string,
  subscriptionId: string,
  thresholdDays: number,
): string {
  return hashId('rem_sub', `${companyId}|${riderId}|${subscriptionId}|${thresholdDays}`);
}

export function subscriptionExpiredNotificationId(
  companyId: string,
  riderId: string,
  subscriptionId: string,
): string {
  return hashId('rem_subx', `${companyId}|${riderId}|${subscriptionId}`);
}

const DOCUMENT_LABELS: Record<string, string> = {
  aadhaar: 'Aadhaar',
  pan: 'PAN',
  driving_licence: 'Driving licence',
  selfie: 'Selfie',
  rc: 'Vehicle RC',
  insurance: 'Vehicle insurance',
  puc: 'PUC certificate',
  permit: 'Vehicle permit',
  other: 'Document',
};

export function documentTypeLabel(type: unknown): string {
  const key = String(type ?? '').trim().toLowerCase();
  return DOCUMENT_LABELS[key] ?? (key ? key.replace(/_/g, ' ') : 'Document');
}

export function buildDocumentReminderMessage(input: {
  documentType: string;
  expiresAt: Date;
  daysUntilExpiry: number;
  thresholdDays: number;
}): { title: string; body: string } {
  const label = documentTypeLabel(input.documentType);
  const days = Math.max(0, Math.trunc(input.daysUntilExpiry));
  const expires = input.expiresAt.toISOString().slice(0, 10);
  const when = days <= 0 ? 'expires today or has expired' : `expires in ${days} day${days === 1 ? '' : 's'}`;
  return {
    title: `${label} expiring soon`,
    body: `Your ${label} ${when} (${expires}). Upload a renewed document to keep receiving delivery offers.`,
  };
}

export function buildSubscriptionReminderMessage(input: {
  planCode: string;
  endsAt: Date;
  daysUntilExpiry: number;
  thresholdDays: number;
}): { title: string; body: string } {
  const plan = String(input.planCode || 'delivery plan');
  const days = Math.max(0, Math.trunc(input.daysUntilExpiry));
  const ends = input.endsAt.toISOString();
  const when = days <= 0 ? 'expires today' : `expires in ${days} day${days === 1 ? '' : 's'}`;
  return {
    title: days <= 0 ? 'Plan expires today' : 'Plan expiring soon',
    body: `Your ${plan} plan ${when} (${ends.slice(0, 10)}). Renew to keep receiving new job offers.`,
  };
}

export function buildSubscriptionExpiredMessage(input: {
  planCode: string;
  endsAt: Date;
}): { title: string; body: string } {
  const plan = String(input.planCode || 'delivery plan');
  const ends = input.endsAt.toISOString().slice(0, 10);
  return {
    title: 'Plan expired',
    body: `Your ${plan} plan ended on ${ends}. New offers are blocked until you renew; an active job can still be completed.`,
  };
}
