import { api } from '@/lib/api-client';

export type OpsRiderState = 'online' | 'idle' | 'busy' | 'paused';

export interface OpsRiderView {
  riderId: string;
  name?: string;
  phoneMasked?: string;
  availabilityStatus?: string;
  state?: OpsRiderState | string;
  acceptingJobs?: boolean;
  activeJobId?: string;
  activeAssignmentId?: string;
  lat?: number;
  lng?: number;
  accuracyM?: number;
  heading?: number;
  batteryPct?: number;
  platform?: string;
  lastHeartbeatAt?: string;
  lastLocationAt?: string;
  heartbeatAgeSec?: number;
  locationAgeSec?: number;
  stale?: boolean;
  staleReasons?: string[];
  mockLocationFlagged?: boolean;
  sosActive?: boolean;
  zoneIds?: string[];
  vehicleClasses?: string[];
}

export interface OpsStaleGpsAlert {
  riderId: string;
  name?: string;
  phoneMasked?: string;
  availabilityStatus?: string;
  activeJobId?: string;
  reasonCodes: string[];
  primaryReason: string;
  heartbeatAgeSec?: number;
  locationAgeSec?: number;
  staleAfterSec: number;
  accuracyM?: number;
  maxAccuracyM: number;
  lat?: number;
  lng?: number;
}

export type OpsSlaStage = 'dispatch' | 'pickup' | 'delivery';

export interface OpsPendingJob {
  jobId: string;
  jobNumber: string;
  status: string;
  vehicleClass: string;
  createdAt?: string;
  statusSince?: string;
  riderId?: string;
  riderName?: string;
  total: number;
  paymentMode?: string;
  pickupZoneId?: string;
  pickupLocality?: string;
  pickupCity?: string;
  pickupPincode?: string;
  dropLocality?: string;
  dropPincode?: string;
  dispatchWave?: number;
  dispatchStartedAt?: string;
  redispatchCount?: number;
  waitingTimerActive?: boolean;
  waitingDeadlineAt?: string;
  slaStage: OpsSlaStage;
  slaDeadline: string;
  slaRemainingSec: number;
  slaOverdueSec: number;
  slaBreached: boolean;
  pickupGeo?: { lat?: number; lng?: number };
}

export interface OpsZoneHeatmapEntry {
  zoneId: string;
  name?: string;
  city?: string;
  active: boolean;
  onlineRiders: number;
  idleRiders: number;
  busyRiders: number;
  pausedRiders: number;
  staleRiders: number;
  pendingJobs: number;
  slaBreachedJobs: number;
  demandScore: number;
  demandLevel: 'low' | 'medium' | 'high';
  center?: { lat: number; lng: number };
  pincodeCount?: number;
}

export interface OpsLiveSummary {
  totalActiveRiders: number;
  online: number;
  idle: number;
  busy: number;
  paused: number;
  staleGpsAlerts: number;
  pendingJobs: number;
  slaBreachedJobs: number;
  zones: number;
  highDemandZones: number;
  demandScoreTotal: number;
}

export interface OpsLiveThresholds {
  staleAfterSec: number;
  maxLocationAccuracyM: number;
  dispatchSlaMinutes: number;
  pickupSlaMinutes: number;
  deliverySlaMinutes: number;
}

export interface OpsLiveResponse {
  onlineRiders: OpsRiderView[];
  pendingJobs: OpsPendingJob[];
  staleGpsAlerts: OpsStaleGpsAlert[];
  zoneHeatmap: OpsZoneHeatmapEntry[];
  summary: OpsLiveSummary;
  thresholds: OpsLiveThresholds;
  generatedAt: number;
}

export interface OpsJobDetailResponse {
  jobId: string;
  jobNumber: string;
  status: string;
  version?: number;
  vehicleClass?: string;
  riderId?: string;
  assignmentId?: string;
  timeline?: Array<Record<string, any>>;
  offers?: Array<Record<string, any>>;
  proof?: Array<Record<string, any>>;
  assignments?: Array<Record<string, any>>;
  dispatch?: Record<string, any>;
  pickup?: Record<string, any>;
  drop?: Record<string, any>;
  parcel?: Record<string, any>;
  pricingSnapshot?: Record<string, any>;
  lease?: Record<string, any> | null;
  reassign?: Record<string, any>;
}

export interface OpsJobListParams {
  status?: string;
  zoneId?: string;
  q?: string;
  page?: number;
  limit?: number;
}

export interface ReassignJobInput {
  riderId: string;
  reason: string;
  revokeOldLease?: boolean;
}

export const REASSIGNABLE_JOB_STATUSES = [
  'searching_rider',
  'rider_assigned',
  'en_route_pickup',
  'arrived_pickup',
] as const;

export const STALE_REASON_LABELS: Record<string, string> = {
  HEARTBEAT_MISSING: 'Heartbeat missing',
  HEARTBEAT_STALE: 'Heartbeat stale',
  LOCATION_MISSING: 'Location missing',
  LOCATION_STALE: 'Location stale',
  LOCATION_SPOOFED: 'Mock GPS flagged',
  LOCATION_INACCURATE: 'GPS accuracy low',
};

export function newOpsIdempotencyKey(prefix = 'ops-reassign'): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`.slice(0, 128);
}

export function validateReassignInput(input: {
  riderId?: string;
  reason?: string;
}): { ok: boolean; errors: { riderId?: string; reason?: string } } {
  const errors: { riderId?: string; reason?: string } = {};
  const riderId = String(input?.riderId ?? '').trim();
  const reason = String(input?.reason ?? '').trim();
  if (riderId.length < 2 || riderId.length > 80) {
    errors.riderId = 'Rider ID must be 2-80 characters';
  }
  if (reason.length < 5) {
    errors.reason = 'Reason must be at least 5 characters';
  } else if (reason.length > 500) {
    errors.reason = 'Reason must be at most 500 characters';
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

export function isReassignableStatus(status: unknown): boolean {
  return (REASSIGNABLE_JOB_STATUSES as readonly string[]).includes(String(status ?? ''));
}

export function formatOpsDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  if (safe >= 86_400) return `${Math.floor(safe / 86_400)}d ${Math.floor((safe % 86_400) / 3_600)}h`;
  if (safe >= 3_600) return `${Math.floor(safe / 3_600)}h ${Math.floor((safe % 3_600) / 60)}m`;
  if (safe >= 60) return `${Math.floor(safe / 60)}m ${safe % 60}s`;
  return `${safe}s`;
}

export interface OpsSlaTimerView {
  stage: OpsSlaStage;
  breached: boolean;
  seconds: number;
  label: string;
}

/** Countdown derived from the server SLA deadline so timers keep ticking client-side. */
export function slaTimerView(
  job: Pick<OpsPendingJob, 'slaStage' | 'slaDeadline' | 'slaRemainingSec' | 'slaOverdueSec' | 'slaBreached'>,
  nowMs: number = Date.now(),
): OpsSlaTimerView {
  const deadlineMs = new Date(job?.slaDeadline).getTime();
  let seconds: number;
  let breached: boolean;
  if (Number.isFinite(deadlineMs)) {
    const diffSec = Math.floor((deadlineMs - nowMs) / 1000);
    breached = diffSec < 0;
    seconds = Math.abs(diffSec);
  } else {
    breached = job?.slaBreached === true;
    seconds = Math.max(0, Math.floor(Number(breached ? job?.slaOverdueSec : job?.slaRemainingSec) || 0));
  }
  const duration = formatOpsDuration(seconds);
  return {
    stage: job?.slaStage ?? 'dispatch',
    breached,
    seconds,
    label: breached ? `Overdue ${duration}` : `${duration} left`,
  };
}

export function staleReasonLabel(code: string): string {
  return STALE_REASON_LABELS[code] ?? String(code || '').replace(/_/g, ' ').toLowerCase();
}

function queryString(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      search.set(key, String(value));
    }
  }
  return search.toString();
}

export const deliveryOpsApi = {
  live: () => api<OpsLiveResponse>('/admin/delivery/ops/live'),

  listJobs: (params: OpsJobListParams = {}) => {
    const qs = queryString({
      status: params.status,
      zoneId: params.zoneId,
      q: params.q,
      page: params.page,
      limit: params.limit,
    });
    return api<Array<Record<string, any>>>(`/admin/delivery/jobs${qs ? `?${qs}` : ''}`);
  },

  getJob: (id: string) =>
    api<OpsJobDetailResponse>(`/admin/delivery/jobs/${encodeURIComponent(id)}`),

  reassignJob: (id: string, input: ReassignJobInput, idempotencyKey: string) =>
    api<OpsJobDetailResponse>(`/admin/delivery/jobs/${encodeURIComponent(id)}/reassign`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: input,
    }),
};
