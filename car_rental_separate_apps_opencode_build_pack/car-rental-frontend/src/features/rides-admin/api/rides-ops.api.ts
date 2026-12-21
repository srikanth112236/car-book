import { api } from '@/lib/api-client';

export interface RideLiveRideView {
  rideId: string;
  companyId?: string;
  customerId?: string;
  zoneId?: string;
  vehicleClass?: string;
  paymentMode?: string;
  status: string;
  statusSince?: string | null;
  riderId?: string;
  vehicleId?: string;
  assignmentId?: string;
  pickup?: { lat?: number; lng?: number; pincode?: string; addressLabel?: string };
  drop?: { lat?: number; lng?: number; pincode?: string; addressLabel?: string };
  createdAt?: string | null;
  assignedAt?: string | null;
  arrivedPickupAt?: string | null;
  startedAt?: string | null;
  arrivedDropAt?: string | null;
  paymentPendingAt?: string | null;
  waiting?: Record<string, any> | null;
  dispatch?: Record<string, any>;
  approximate?: boolean;
  version?: number;
}

export interface RideLiveOpsResponse {
  generatedAt: string;
  counts: Record<string, number>;
  activeRides: RideLiveRideView[];
  staleLocationRiderIds: string[];
}

export interface RideOpsLedgerEntry {
  entryId: string;
  riderId?: string;
  type?: string;
  amountPaise?: number;
  balanceAfterPaise?: number;
  rideId?: string;
  referenceType?: string;
  referenceId?: string;
  description?: string;
  occurredAt?: string;
}

export interface RideDetailResponse {
  ride: Record<string, any>;
  financial?: Record<string, any>;
  offers?: Array<Record<string, any>>;
  assignments?: Array<Record<string, any>>;
  timeline?: Array<Record<string, any>>;
  events?: Array<Record<string, any>>;
  ledgerEntries?: RideOpsLedgerEntry[];
  settlement?: Record<string, any>;
  safety?: Record<string, any>;
  smoothDriverSignals?: Array<Record<string, any>>;
  smoothDriverSummary?: Record<string, any>;
}

export interface RideReassignInput {
  riderId?: string;
  reason: string;
  note?: string;
}

export interface RideCancelInput {
  reasonCode: string;
  note?: string;
}

export const RIDE_REASSIGNABLE_STATUSES = [
  'searching_driver',
  'driver_assigned',
  'en_route_pickup',
  'arrived_pickup',
] as const;

export function isRideReassignableStatus(status: unknown): boolean {
  return (RIDE_REASSIGNABLE_STATUSES as readonly string[]).includes(String(status ?? ''));
}

export function newRidesOpsIdempotencyKey(prefix = 'rides-reassign'): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`.slice(0, 128);
}

export function validateRideReassignInput(input: {
  riderId?: string;
  reason?: string;
  note?: string;
}): { ok: boolean; errors: { riderId?: string; reason?: string; note?: string } } {
  const errors: { riderId?: string; reason?: string; note?: string } = {};
  const riderId = String(input?.riderId ?? '').trim();
  const reason = String(input?.reason ?? '').trim();
  const note = String(input?.note ?? '').trim();
  if (riderId && (riderId.length < 2 || riderId.length > 80)) {
    errors.riderId = 'Rider ID must be 2-80 characters when provided';
  }
  if (reason.length < 2) {
    errors.reason = 'Reason must be at least 2 characters';
  } else if (reason.length > 200) {
    errors.reason = 'Reason must be at most 200 characters';
  }
  if (note.length > 500) {
    errors.note = 'Note must be at most 500 characters';
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

export function formatRideOpsDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  if (safe >= 86_400) return `${Math.floor(safe / 86_400)}d ${Math.floor((safe % 86_400) / 3_600)}h`;
  if (safe >= 3_600) return `${Math.floor(safe / 3_600)}h ${Math.floor((safe % 3_600) / 60)}m`;
  if (safe >= 60) return `${Math.floor(safe / 60)}m ${safe % 60}s`;
  return `${safe}s`;
}

export function formatRidePaise(paise: unknown): string {
  const value = Number(paise);
  if (!Number.isFinite(value)) return '₹0.00';
  return `₹${(value / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const ridesOpsApi = {
  live: () => api<RideLiveOpsResponse>('/admin/rides/live'),

  getRide: (rideId: string) =>
    api<RideDetailResponse>(`/admin/rides/${encodeURIComponent(rideId)}`),

  reassign: (rideId: string, input: RideReassignInput, idempotencyKey: string) =>
    api<Record<string, any>>(`/admin/rides/${encodeURIComponent(rideId)}/reassign`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: input,
    }),

  cancel: (rideId: string, input: RideCancelInput, idempotencyKey: string) =>
    api<Record<string, any>>(`/admin/rides/${encodeURIComponent(rideId)}/cancel`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: input,
    }),
};
