import { formatInr } from './rider-job-flow-view';

export type {
  RiderAuthSessionView,
  RiderDocumentView,
  RiderEarningsSummaryView,
  RiderInvoiceView,
  RiderLedgerEntryView,
  RiderMeView,
  RiderMilestonesSummaryView,
  RiderMilestoneView,
  RiderMilestonesView,
  RiderNotificationView,
  RiderOtpRequestView,
  RiderPenaltyView,
  RiderPlanView,
  RiderPayoutView,
  RiderSubscriptionView,
  RiderVehicleView,
} from '../api/rider-app.api';

export const RIDER_TOKEN_KEY = 'wh-rider-access-token';
export const RIDER_REFRESH_KEY = 'wh-rider-refresh-token';
export const RIDER_DEVICE_KEY = 'wh-rider-device-id';
export const RIDER_OFFLINE_SNAPSHOT_KEY = 'wh-rider-offline-snapshot-v1';
export const RIDER_SESSION_EVENT = 'wh-rider-session-changed';

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readRiderToken(): string {
  try {
    return String(storage()?.getItem(RIDER_TOKEN_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function readRiderRefreshToken(): string {
  try {
    return String(storage()?.getItem(RIDER_REFRESH_KEY) ?? '').trim();
  } catch {
    return '';
  }
}

export function saveRiderSession(session: { accessToken: string; refreshToken?: string }): void {
  try {
    const store = storage();
    if (!store) return;
    store.setItem(RIDER_TOKEN_KEY, String(session.accessToken ?? '').trim());
    if (session.refreshToken) store.setItem(RIDER_REFRESH_KEY, String(session.refreshToken).trim());
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(RIDER_SESSION_EVENT));
    }
  } catch {
    /* storage unavailable (private mode) */
  }
}

export function clearRiderSession(): void {
  try {
    const store = storage();
    if (!store) return;
    store.removeItem(RIDER_TOKEN_KEY);
    store.removeItem(RIDER_REFRESH_KEY);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(RIDER_SESSION_EVENT));
    }
  } catch {
    /* ignore */
  }
}

export function getOrCreateRiderDeviceId(): string {
  try {
    const store = storage();
    const existing = String(store?.getItem(RIDER_DEVICE_KEY) ?? '').trim();
    if (existing.length >= 4) return existing;
    const random =
      typeof globalThis !== 'undefined' && globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
        ? globalThis.crypto.randomUUID().slice(0, 18)
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const id = `rider-pwa-${random}`.slice(0, 80);
    store?.setItem(RIDER_DEVICE_KEY, id);
    return id;
  } catch {
    return 'rider-pwa-device';
  }
}

export interface RiderOfflineSnapshot {
  savedAt: string;
  fullName?: string;
  phoneMasked?: string;
  today?: number;
  week?: number;
  month?: number;
  availableBalance?: number;
  planStatus?: string;
  planCode?: string;
  unreadCount?: number;
}

export function saveRiderOfflineSnapshot(snapshot: Omit<RiderOfflineSnapshot, 'savedAt'>): void {
  try {
    storage()?.setItem(
      RIDER_OFFLINE_SNAPSHOT_KEY,
      JSON.stringify({ ...snapshot, savedAt: new Date().toISOString() }),
    );
  } catch {
    /* ignore quota/privacy errors */
  }
}

export function readRiderOfflineSnapshot(): RiderOfflineSnapshot | null {
  try {
    const raw = storage()?.getItem(RIDER_OFFLINE_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as RiderOfflineSnapshot;
  } catch {
    return null;
  }
}

export function formatRiderMoney(value: unknown): string {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? formatInr(numeric) : '—';
}

export function formatRiderDate(value: unknown, withTime = false): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}

export function formatRiderRelativeTime(value: unknown, nowMs: number = Date.now()): string {
  const date = value instanceof Date ? value : new Date(String(value ?? ''));
  if (!Number.isFinite(date.getTime())) return '—';
  const diffSec = Math.round((nowMs - date.getTime()) / 1000);
  if (diffSec < 60 && diffSec >= 0) return 'just now';
  if (diffSec < 3600 && diffSec >= 0) return `${Math.max(1, Math.floor(diffSec / 60))}m ago`;
  if (diffSec < 86400 && diffSec >= 0) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 0) return formatRiderDate(date, true);
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export const RIDER_PLAN_STATUS_LABELS: Record<string, string> = {
  none: 'No plan',
  scheduled: 'Awaiting payment',
  active: 'Active',
  renewal_due: 'Renewal due',
  grace: 'Grace period',
  past_due: 'Payment overdue',
  expired: 'Expired',
  cancelled_at_period_end: 'Cancels at period end',
  admin_suspended: 'Suspended by admin',
};

export function planStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  return RIDER_PLAN_STATUS_LABELS[key] ?? (key ? key.replace(/_/g, ' ') : 'No plan');
}

export function planDurationLabel(durationType: unknown): string {
  const key = String(durationType ?? '').trim().toLowerCase();
  if (key === 'daily') return 'Daily';
  if (key === 'weekly') return 'Weekly';
  if (key === 'monthly') return 'Monthly';
  return key ? key.charAt(0).toUpperCase() + key.slice(1) : 'Plan';
}

export const RIDER_DOCUMENT_TYPE_OPTIONS = [
  'aadhaar',
  'pan',
  'driving_licence',
  'selfie',
  'rc',
  'insurance',
  'puc',
  'permit',
  'other',
] as const;

export function documentTypeLabel(type: unknown): string {
  const key = String(type ?? '').trim().toLowerCase();
  const labels: Record<string, string> = {
    aadhaar: 'Aadhaar',
    pan: 'PAN',
    driving_licence: 'Driving licence',
    selfie: 'Selfie',
    rc: 'Vehicle RC',
    insurance: 'Vehicle insurance',
    puc: 'PUC certificate',
    permit: 'Vehicle permit',
    other: 'Other document',
  };
  return labels[key] ?? (key ? key.replace(/_/g, ' ') : 'Document');
}

export function documentStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  const labels: Record<string, string> = {
    pending: 'Pending review',
    verified: 'Verified',
    approved: 'Approved',
    rejected: 'Rejected',
    expired: 'Expired',
  };
  return labels[key] ?? (key ? key.replace(/_/g, ' ') : 'Unknown');
}

export function documentExpiryLabel(doc: {
  expiryState?: string;
  daysUntilExpiry?: number;
  expiresAt?: string;
}): string {
  if (!doc?.expiresAt) return 'No expiry recorded';
  if (doc.expiryState === 'expired') return 'Expired';
  if (typeof doc.daysUntilExpiry === 'number') {
    if (doc.daysUntilExpiry <= 0) return 'Expires today';
    return `Expires in ${doc.daysUntilExpiry} day${doc.daysUntilExpiry === 1 ? '' : 's'} (${formatRiderDate(doc.expiresAt)})`;
  }
  return `Expires ${formatRiderDate(doc.expiresAt)}`;
}

export function documentExpiryTone(expiryState: unknown): 'ok' | 'warn' | 'danger' | 'muted' {
  if (expiryState === 'expired') return 'danger';
  if (expiryState === 'expiring_soon') return 'warn';
  if (expiryState === 'valid') return 'ok';
  return 'muted';
}

export const RIDER_VEHICLE_CLASS_OPTIONS = ['2W', '3W', 'TEMPO', 'MINI_TRUCK', 'TRUCK'] as const;

export function ledgerTypeLabel(type: unknown): string {
  const key = String(type ?? '').trim().toLowerCase();
  const labels: Record<string, string> = {
    job_earning: 'Job earning',
    incentive: 'Incentive',
    penalty: 'Penalty',
    reversal: 'Penalty reversal',
    payout: 'Payout',
    adjustment: 'Adjustment',
  };
  return labels[key] ?? (key ? key.replace(/_/g, ' ') : 'Entry');
}

export function penaltyStatusLabel(status: unknown): string {
  const key = String(status ?? '').trim().toLowerCase();
  const labels: Record<string, string> = {
    applied: 'Applied',
    appealed: 'Appeal pending',
    upheld: 'Upheld',
    waived: 'Waived',
  };
  return labels[key] ?? (key ? key.replace(/_/g, ' ') : 'Unknown');
}

export function penaltyTypeLabel(type: unknown): string {
  const key = String(type ?? '').trim().toLowerCase();
  const labels: Record<string, string> = {
    post_accept_cancel: 'Cancellation after accept',
    no_show: 'No show',
    policy_violation: 'Policy violation',
    cod_variance: 'COD variance',
    other: 'Other',
  };
  return labels[key] ?? (key ? key.replace(/_/g, ' ') : 'Penalty');
}

export function notificationTypeLabel(type: unknown): string {
  const key = String(type ?? '').trim();
  const labels: Record<string, string> = {
    'delivery.offer.received': 'New offer',
    'delivery.offer.closed': 'Offer closed',
    'delivery.rider.assigned': 'Job assigned',
    'delivery.rider.document_expiring': 'Document reminder',
    'delivery.rider.subscription_expiring': 'Plan reminder',
    'delivery.rider.subscription_expired': 'Plan expired',
    'delivery.job.delivered': 'Delivery completed',
    'delivery.payment.success': 'Payment successful',
    'delivery.payment.failed': 'Payment failed',
  };
  return labels[key] ?? (key ? key.replace(/^delivery\./, '').replace(/[._]/g, ' ') : 'Notification');
}

export function notificationDeepLink(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const raw = (data as Record<string, any>).deepLink;
  if (typeof raw !== 'string' || !raw.startsWith('/rider')) return undefined;
  return raw;
}

export function isValidRiderPhone(value: unknown): boolean {
  return /^[6-9]\d{9}$/.test(String(value ?? '').trim());
}

export function isValidRiderOtp(value: unknown): boolean {
  return /^\d{4,6}$/.test(String(value ?? '').trim());
}

export const RIDER_DOCUMENT_NUMBER_REQUIRED_TYPES = [
  'aadhaar',
  'pan',
  'driving_licence',
  'rc',
  'insurance',
  'puc',
  'permit',
] as const;

const RIDER_DOCUMENT_NUMBER_REQUIRED_SET = new Set<string>(RIDER_DOCUMENT_NUMBER_REQUIRED_TYPES);

export function isRiderDocumentNumberRequired(type: unknown): boolean {
  return RIDER_DOCUMENT_NUMBER_REQUIRED_SET.has(String(type ?? '').trim().toLowerCase());
}

export function documentNumberHint(type: unknown): string {
  const key = String(type ?? '').trim().toLowerCase();
  const hints: Record<string, string> = {
    aadhaar: '12 digits, spaces allowed (e.g. 1234 5678 9012)',
    pan: '10 characters like ABCDE1234F',
    driving_licence: 'e.g. KA0120110001234 (12-16 characters)',
    rc: 'e.g. KA01AB1234 or 22BH1234AA',
    insurance: '6-30 letters/digits, / or - (e.g. POL-2026-001)',
    puc: '6-30 letters/digits (e.g. PUC-2026-001)',
    permit: '6-30 letters/digits (e.g. PERMIT-2026-001)',
    selfie: 'Not required for selfie',
    other: 'Optional reference number',
  };
  return hints[key] ?? 'Enter the number exactly as printed.';
}

/** Format-only validation for manually typed document numbers (no registry API call). */
export function validateDocumentNumberFormat(type: unknown, raw: unknown): string | null {
  const docType = String(type ?? '').trim().toLowerCase();
  const rawText = String(raw ?? '').trim();
  const label = documentTypeLabel(docType);
  if (!rawText) {
    return isRiderDocumentNumberRequired(docType)
      ? `${label} number is required (manual entry; format checked).`
      : null;
  }
  if (rawText.length > 60) return `${label} number must be at most 60 characters.`;
  if (docType === 'aadhaar') {
    const normalized = rawText.replace(/[\s-]+/g, '');
    return /^\d{12}$/.test(normalized)
      ? null
      : 'Aadhaar number must be 12 digits (spaces allowed, e.g. 1234 5678 9012).';
  }
  if (docType === 'pan') {
    const normalized = rawText.replace(/\s+/g, '').toUpperCase();
    return /^[A-Z]{5}\d{4}[A-Z]$/.test(normalized)
      ? null
      : 'PAN must be 10 characters like ABCDE1234F (5 letters, 4 digits, 1 letter).';
  }
  if (docType === 'driving_licence') {
    const normalized = rawText.replace(/[\s-]+/g, '').toUpperCase();
    return /^[A-Z]{2}\d{2}[A-Z0-9]{8,12}$/.test(normalized)
      ? null
      : 'Driving licence must be 12-16 characters like KA0120110001234.';
  }
  if (docType === 'rc') {
    return validateVehicleRegistrationFormat(rawText);
  }
  if (docType === 'insurance' || docType === 'puc' || docType === 'permit') {
    const normalized = rawText.replace(/\s+/g, '').toUpperCase();
    return /^[A-Z0-9][A-Z0-9/-]{5,29}$/.test(normalized)
      ? null
      : `${label} number must be 6-30 letters, digits, / or - (no spaces).`;
  }
  return null;
}

export function normalizeVehicleRegistrationInput(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

/** Standard Indian registration (KA01AB1234/MH12DE1433) or BH series (22BH1234AA). */
export function validateVehicleRegistrationFormat(raw: unknown): string | null {
  const normalized = normalizeVehicleRegistrationInput(raw);
  if (!normalized) {
    return 'Enter the vehicle registration number (e.g. KA01AB1234 or 22BH1234AA).';
  }
  const standard = /^[A-Z]{2}\d{1,2}[A-Z]{1,3}\d{4}$/.test(normalized);
  const bhSeries = /^\d{2}BH\d{4}[A-Z]{1,2}$/.test(normalized);
  if (!standard && !bhSeries) {
    return 'Registration number must be a valid Indian format like KA01AB1234, MH12DE1433 or 22BH1234AA.';
  }
  return null;
}

export function validateDocumentForm(input: {
  type?: string;
  number?: string;
  fileReference?: string;
  expiresAt?: string;
}): string | null {
  if (!input?.type || !RIDER_DOCUMENT_TYPE_OPTIONS.includes(input.type as any)) {
    return 'Choose a document type.';
  }
  const numberError = validateDocumentNumberFormat(input.type, input.number);
  if (numberError) return numberError;
  const fileReference = String(input.fileReference ?? '').trim();
  if (fileReference.length < 1 || fileReference.length > 4096) {
    return 'Enter a photo/file reference for the document.';
  }
  const expiresAt = String(input.expiresAt ?? '').trim();
  if (expiresAt) {
    const parsed = new Date(expiresAt);
    if (!Number.isFinite(parsed.getTime())) {
      return 'Expiry date must be a valid date (YYYY-MM-DD).';
    }
    if (parsed.getTime() <= Date.now()) {
      return 'Expiry date must be in the future.';
    }
  }
  return null;
}

export function validateVehicleCbm(value: string | number | undefined | null): string | null {
  if (value === undefined || value === null || String(value).trim() === '') {
    return 'Volume capacity (CBM) is required.';
  }
  const capacityCbm = Number(value);
  if (!Number.isFinite(capacityCbm) || capacityCbm <= 0 || capacityCbm > 100) {
    return 'Volume capacity must be greater than 0 and at most 100 CBM.';
  }
  return null;
}

export function validateVehicleForm(input: {
  vehicleClass?: string;
  registrationNumber?: string;
  capacityKg?: string | number;
  capacityCbm?: string | number;
}): string | null {
  if (!input?.vehicleClass || !RIDER_VEHICLE_CLASS_OPTIONS.includes(input.vehicleClass as any)) {
    return 'Choose a vehicle class.';
  }
  const registrationError = validateVehicleRegistrationFormat(input.registrationNumber);
  if (registrationError) return registrationError;
  const capacity = Number(input.capacityKg);
  if (!Number.isFinite(capacity) || capacity < 1 || capacity > 3000) {
    return 'Capacity must be between 1 and 3000 kg.';
  }
  const cbmError = validateVehicleCbm(input.capacityCbm);
  if (cbmError) return cbmError;
  return null;
}

export function validateAppealForm(input: { reason?: string }): string | null {
  const reason = String(input?.reason ?? '').trim();
  if (reason.length < 10) return 'Appeal reason must be at least 10 characters.';
  if (reason.length > 500) return 'Appeal reason must be at most 500 characters.';
  return null;
}

export function milestoneCategoryLabel(category: string): string {
  switch (String(category ?? '').trim().toLowerCase()) {
    case 'lifetime':
      return 'Lifetime deliveries';
    case 'weekly':
      return 'This week';
    case 'quality':
      return 'Quality';
    default:
      return 'Milestone';
  }
}

export function riderAppNavItems(): Array<{ to: string; label: string; end?: boolean }> {
  return [
    { to: '/rider', label: 'Home', end: true },
    { to: '/rider/jobs', label: 'Jobs' },
    { to: '/rider/earnings', label: 'Earnings' },
    { to: '/rider/milestones', label: 'Milestones' },
    { to: '/rider/plan', label: 'Plan' },
    { to: '/rider/shift', label: 'Shift' },
    { to: '/rider/documents', label: 'Docs' },
    { to: '/rider/inbox', label: 'Inbox' },
    { to: '/rider/support', label: 'Support' },
  ];
}
