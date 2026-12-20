import { formatInr } from './rider-job-flow-view';

export type {
  RiderAuthSessionView,
  RiderDocumentView,
  RiderEarningsSummaryView,
  RiderInvoiceView,
  RiderLedgerEntryView,
  RiderMeView,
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

export function validateDocumentForm(input: {
  type?: string;
  fileReference?: string;
  expiresAt?: string;
}): string | null {
  if (!input?.type || !RIDER_DOCUMENT_TYPE_OPTIONS.includes(input.type as any)) {
    return 'Choose a document type.';
  }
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

export function validateVehicleForm(input: {
  vehicleClass?: string;
  registrationNumber?: string;
  capacityKg?: string | number;
}): string | null {
  if (!input?.vehicleClass || !RIDER_VEHICLE_CLASS_OPTIONS.includes(input.vehicleClass as any)) {
    return 'Choose a vehicle class.';
  }
  const registration = String(input.registrationNumber ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!/^[A-Z0-9-]{4,20}$/.test(registration)) {
    return 'Registration number must be 4-20 letters/digits (e.g. KA01AB1234).';
  }
  const capacity = Number(input.capacityKg);
  if (!Number.isFinite(capacity) || capacity < 1 || capacity > 3000) {
    return 'Capacity must be between 1 and 3000 kg.';
  }
  return null;
}

export function validateAppealForm(input: { reason?: string }): string | null {
  const reason = String(input?.reason ?? '').trim();
  if (reason.length < 10) return 'Appeal reason must be at least 10 characters.';
  if (reason.length > 500) return 'Appeal reason must be at most 500 characters.';
  return null;
}

export function riderAppNavItems(): Array<{ to: string; label: string; end?: boolean }> {
  return [
    { to: '/rider', label: 'Home', end: true },
    { to: '/rider/jobs', label: 'Jobs' },
    { to: '/rider/earnings', label: 'Earnings' },
    { to: '/rider/plan', label: 'Plan' },
    { to: '/rider/shift', label: 'Shift' },
    { to: '/rider/documents', label: 'Docs' },
    { to: '/rider/inbox', label: 'Inbox' },
    { to: '/rider/support', label: 'Support' },
  ];
}
