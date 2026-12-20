import { api } from '@/lib/api-client';

export type RiderKycDecision = 'approve' | 'reject' | 'request_more_info';

export interface AdminRiderSummary {
  riderId: string;
  fullName?: string;
  phoneMasked: string;
  status: string;
  onboardingStatus?: string;
  kycStatus?: string;
  subscriptionStatus?: string;
  rating?: number;
  availabilityStatus?: string;
  suspended?: boolean;
  completedJobs?: number;
  zoneIds?: string[];
  createdAt?: string;
}

export interface AdminRiderDocumentView {
  documentId: string;
  type: string;
  status: string;
  numberMasked?: string;
  expiresAt?: string;
  expiryState?: string;
  daysUntilExpiry?: number;
  verifiedAt?: string;
  uploadedAt?: string;
  rejectionReason?: string;
  vehicleId?: string;
  verificationProvider?: string;
  manualReview?: boolean;
}

export interface AdminRiderDetail {
  riderId: string;
  fullName?: string;
  phoneMasked: string;
  status: string;
  onboardingStatus?: string;
  kycStatus?: string;
  kycVerifiedAt?: string;
  kycRejectionReason?: string;
  kycReviewNote?: string;
  kycReviewedAt?: string;
  kycReviewedBy?: string;
  email?: string;
  city?: string;
  suspended?: boolean;
  suspendedAt?: string;
  suspendedUntil?: string;
  suspensionReason?: string;
  supportBlocked?: boolean;
  cooldownUntil?: string;
  penaltyHoldUntil?: string;
  activeVehicleId?: string;
  vehicleClasses?: string[];
  zoneIds?: string[];
  subscriptionStatus?: string;
  subscriptionPlanCode?: string;
  documents: AdminRiderDocumentView[];
  vehicles: Array<Record<string, any>>;
  subscriptions: Array<Record<string, any>>;
  devices: Array<Record<string, any>>;
  penalties: Array<Record<string, any>>;
  performance?: Record<string, any>;
  finance?: Record<string, any>;
  availability?: Record<string, any>;
  createdAt?: string;
}

export interface RiderPlan {
  planId: string;
  companyId?: string;
  code: string;
  name: string;
  durationType: 'daily' | 'weekly' | 'monthly';
  durationHours?: number;
  price: number;
  gstPct: number;
  taxAmount?: number;
  totalPrice?: number;
  vehicleClasses?: string[];
  zoneIds?: string[];
  jobQuotaFairUse?: number;
  commissionRate?: number;
  priorityDispatchWeight?: number;
  autoRenewAllowed?: boolean;
  gracePeriodHours?: number;
  refundPolicy?: string;
  activeFrom?: string;
  activeTo?: string;
  active?: boolean;
}

export interface RiderPlanInput {
  code: string;
  name: string;
  durationType: 'daily' | 'weekly' | 'monthly';
  price: number;
  gstPct: number;
  vehicleClasses?: string[];
  zoneIds?: string[];
  jobQuotaFairUse?: number;
  commissionRate?: number;
  priorityDispatchWeight?: number;
  autoRenewAllowed?: boolean;
  gracePeriodHours?: number;
  refundPolicy?: string;
  activeFrom?: string;
  activeTo?: string;
  active?: boolean;
}

export interface RiderPayoutBatch {
  batchId: string;
  payoutId?: string;
  status: string;
  totalAmount: number;
  riderCount: number;
  periodFrom?: string;
  periodTo?: string;
  method?: string;
  providerReference?: string;
  provider?: string;
  devMode?: boolean;
  live?: boolean;
  disclosure?: string;
  notes?: string;
  items?: Array<Record<string, any>>;
  createdAt?: string;
}

export interface RiderPayoutReconciliation {
  batchId: string;
  payoutId: string;
  status: string;
  periodFrom: string;
  periodTo: string;
  totalAmount: number;
  riderCount: number;
  ledgerEntryCount: number;
  matchedCount: number;
  mismatchCount: number;
  mismatches: string[];
  balanced: boolean;
  providerReference?: string;
  generatedAt: string;
}

export interface RiderPayoutCsv {
  batchId: string;
  filename: string;
  contentType: string;
  rowCount: number;
  csv: string;
  generatedAt: string;
}

export interface RiderPayoutBatchInput {
  riderIds: string[];
  periodFrom: string;
  periodTo: string;
  method: 'bank' | 'upi';
  notes?: string;
}

export const RIDER_KYC_DECISIONS: RiderKycDecision[] = ['approve', 'reject', 'request_more_info'];
export const RIDER_PLAN_DURATION_TYPES: Array<RiderPlanInput['durationType']> = ['daily', 'weekly', 'monthly'];
export const RIDER_PLAN_VEHICLE_CLASSES = ['2W', '3W', 'TEMPO', 'MINI_TRUCK', 'TRUCK'] as const;

export const KYC_DECISION_LABELS: Record<RiderKycDecision, string> = {
  approve: 'Approve KYC',
  reject: 'Reject KYC',
  request_more_info: 'Request more info',
};

export const RIDER_STATUS_LABELS: Record<string, string> = {
  pending_kyc: 'Pending KYC',
  active: 'Active',
  suspended: 'Suspended',
  inactive: 'Inactive',
  blocked: 'Blocked',
};

export const STALE_RIDER_DOCUMENT_LABELS: Record<string, string> = {
  valid: 'Valid',
  expiring_soon: 'Expiring soon',
  expired: 'Expired',
  not_applicable: 'No expiry',
};

export function newRiderAdminKey(prefix = 'rider-admin'): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`.slice(0, 128);
}

export function validateKycReviewInput(input: {
  decision?: string;
  note?: string;
}): { ok: boolean; errors: { decision?: string; note?: string } } {
  const errors: { decision?: string; note?: string } = {};
  if (!RIDER_KYC_DECISIONS.includes(String(input?.decision ?? '') as RiderKycDecision)) {
    errors.decision = 'Select a KYC decision';
  }
  const note = String(input?.note ?? '').trim();
  if (note.length < 3) errors.note = 'Review note must be at least 3 characters';
  else if (note.length > 1000) errors.note = 'Review note must be at most 1000 characters';
  return { ok: Object.keys(errors).length === 0, errors };
}

export function validateSuspendInput(
  input: { suspended: boolean; reason?: string; until?: string },
  nowMs: number = Date.now(),
): { ok: boolean; errors: { reason?: string; until?: string } } {
  const errors: { reason?: string; until?: string } = {};
  const reason = String(input?.reason ?? '').trim();
  if (reason.length < 3) errors.reason = 'Reason must be at least 3 characters';
  else if (reason.length > 500) errors.reason = 'Reason must be at most 500 characters';
  const until = String(input?.until ?? '').trim();
  if (input?.suspended && until) {
    const parsed = new Date(until).getTime();
    if (!Number.isFinite(parsed)) errors.until = 'Suspension end must be a valid ISO date';
    else if (parsed <= nowMs) errors.until = 'Suspension end must be in the future';
  }
  return { ok: Object.keys(errors).length === 0, errors };
}

export function parseRiderIdList(raw: unknown): string[] {
  const ids = String(raw ?? '')
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
  return [...new Set(ids)];
}

export function normalizePlanCode(raw: unknown): string {
  return String(raw ?? '').trim().toUpperCase();
}

export function validateRiderPlanInput(input: Partial<RiderPlanInput>): {
  ok: boolean;
  errors: Record<string, string>;
  value?: RiderPlanInput;
} {
  const errors: Record<string, string> = {};
  const code = normalizePlanCode(input?.code);
  if (code.length < 2 || code.length > 40 || !/^[A-Z0-9_-]+$/.test(code)) {
    errors.code = 'Code must be 2-40 letters, digits, underscore or hyphen';
  }
  const name = String(input?.name ?? '').trim();
  if (name.length < 2 || name.length > 80) errors.name = 'Name must be 2-80 characters';
  const durationType = String(input?.durationType ?? '') as RiderPlanInput['durationType'];
  if (!RIDER_PLAN_DURATION_TYPES.includes(durationType)) errors.durationType = 'Select daily, weekly or monthly';
  const price = Number(input?.price);
  if (!Number.isFinite(price) || price < 0 || price > 1_000_000) errors.price = 'Price must be 0-1000000';
  const gstPct = Number(input?.gstPct ?? 0);
  if (!Number.isFinite(gstPct) || gstPct < 0 || gstPct > 100) errors.gstPct = 'GST % must be 0-100';
  const gracePeriodHours = Number(input?.gracePeriodHours ?? 0);
  if (!Number.isInteger(gracePeriodHours) || gracePeriodHours < 0 || gracePeriodHours > 720) {
    errors.gracePeriodHours = 'Grace hours must be an integer 0-720';
  }
  let jobQuotaFairUse: number | undefined;
  if (input?.jobQuotaFairUse !== undefined && String(input.jobQuotaFairUse) !== '') {
    jobQuotaFairUse = Number(input.jobQuotaFairUse);
    if (!Number.isInteger(jobQuotaFairUse) || jobQuotaFairUse < 0 || jobQuotaFairUse > 1000) {
      errors.jobQuotaFairUse = 'Quota must be an integer 0-1000';
    }
  }
  let commissionRate: number | undefined;
  if (input?.commissionRate !== undefined && String(input.commissionRate) !== '') {
    commissionRate = Number(input.commissionRate);
    if (!Number.isFinite(commissionRate) || commissionRate < 0 || commissionRate > 100) {
      errors.commissionRate = 'Commission % must be 0-100';
    }
  }
  let priorityDispatchWeight: number | undefined;
  if (input?.priorityDispatchWeight !== undefined && String(input.priorityDispatchWeight) !== '') {
    priorityDispatchWeight = Number(input.priorityDispatchWeight);
    if (!Number.isFinite(priorityDispatchWeight) || priorityDispatchWeight < 0 || priorityDispatchWeight > 10) {
      errors.priorityDispatchWeight = 'Priority weight must be 0-10';
    }
  }
  const vehicleClasses = Array.isArray(input?.vehicleClasses)
    ? input!.vehicleClasses!.map((v) => String(v).trim().toUpperCase()).filter(Boolean)
    : [];
  if (vehicleClasses.some((v) => !(RIDER_PLAN_VEHICLE_CLASSES as readonly string[]).includes(v))) {
    errors.vehicleClasses = 'Unsupported vehicle class';
  }
  const zoneIds = Array.isArray(input?.zoneIds)
    ? [...new Set(input!.zoneIds!.map((z) => String(z).trim()).filter(Boolean))]
    : [];
  if (zoneIds.length > 30) errors.zoneIds = 'At most 30 zones';
  const activeFrom = String(input?.activeFrom ?? '').trim() || undefined;
  const activeTo = String(input?.activeTo ?? '').trim() || undefined;
  if (activeFrom && !Number.isFinite(new Date(activeFrom).getTime())) {
    errors.activeFrom = 'Active from must be a valid ISO date';
  }
  if (activeTo && !Number.isFinite(new Date(activeTo).getTime())) {
    errors.activeTo = 'Active to must be a valid ISO date';
  }
  if (activeFrom && activeTo && new Date(activeFrom).getTime() >= new Date(activeTo).getTime()) {
    errors.activeTo = 'Active to must be after active from';
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    errors: {},
    value: {
      code,
      name,
      durationType,
      price,
      gstPct,
      ...(vehicleClasses.length ? { vehicleClasses } : {}),
      ...(zoneIds.length ? { zoneIds } : {}),
      ...(jobQuotaFairUse !== undefined ? { jobQuotaFairUse } : {}),
      ...(commissionRate !== undefined ? { commissionRate } : {}),
      ...(priorityDispatchWeight !== undefined ? { priorityDispatchWeight } : {}),
      autoRenewAllowed: Boolean(input?.autoRenewAllowed),
      gracePeriodHours,
      ...(String(input?.refundPolicy ?? '').trim() ? { refundPolicy: String(input?.refundPolicy).trim() } : {}),
      ...(activeFrom ? { activeFrom } : {}),
      ...(activeTo ? { activeTo } : {}),
      active: input?.active !== false,
    },
  };
}

export function validatePayoutBatchInput(input: {
  riderIds?: string[] | string;
  periodFrom?: string;
  periodTo?: string;
  method?: string;
  notes?: string;
}): { ok: boolean; errors: Record<string, string>; value?: RiderPayoutBatchInput } {
  const errors: Record<string, string> = {};
  const riderIds = Array.isArray(input?.riderIds)
    ? [...new Set(input!.riderIds!.map((id) => String(id).trim()).filter(Boolean))]
    : parseRiderIdList(input?.riderIds);
  if (riderIds.length === 0 || riderIds.length > 500) errors.riderIds = 'Enter 1-500 rider IDs';
  const periodFrom = String(input?.periodFrom ?? '').trim();
  const periodTo = String(input?.periodTo ?? '').trim();
  const fromMs = new Date(periodFrom).getTime();
  const toMs = new Date(periodTo).getTime();
  if (!periodFrom || !Number.isFinite(fromMs)) errors.periodFrom = 'Period start must be a valid ISO date';
  if (!periodTo || !Number.isFinite(toMs)) errors.periodTo = 'Period end must be a valid ISO date';
  if (Number.isFinite(fromMs) && Number.isFinite(toMs) && fromMs >= toMs) {
    errors.periodTo = 'Period end must be after period start';
  }
  const method = String(input?.method ?? '') as RiderPayoutBatchInput['method'];
  if (method !== 'bank' && method !== 'upi') errors.method = 'Select bank or UPI';
  const notes = String(input?.notes ?? '').trim();
  if (notes.length > 500) errors.notes = 'Notes must be at most 500 characters';
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    errors: {},
    value: {
      riderIds,
      periodFrom,
      periodTo,
      method,
      ...(notes ? { notes } : {}),
    },
  };
}

function queryString(params: Record<string, string | number | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      search.set(key, String(value));
    }
  }
  return search.toString();
}

export const riderAdminApi = {
  listRiders: (params: { status?: string; zoneId?: string; q?: string; page?: number; limit?: number } = {}) => {
    const qs = queryString(params);
    return api<AdminRiderSummary[]>(`/admin/riders${qs ? `?${qs}` : ''}`);
  },
  getRider: (id: string) => api<AdminRiderDetail>(`/admin/riders/${encodeURIComponent(id)}`),
  verifyRider: (
    id: string,
    input: { decision: RiderKycDecision; note: string },
    idempotencyKey: string,
  ) =>
    api<AdminRiderDetail>(`/admin/riders/${encodeURIComponent(id)}/verify`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: input,
    }),
  suspendRider: (
    id: string,
    input: { suspended: boolean; reason: string; until?: string },
    idempotencyKey: string,
  ) =>
    api<AdminRiderDetail>(`/admin/riders/${encodeURIComponent(id)}/suspend`, {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: input,
    }),
};

export const riderPlanAdminApi = {
  list: () => api<RiderPlan[]>('/admin/rider-plans'),
  create: (input: RiderPlanInput, idempotencyKey: string) =>
    api<RiderPlan>('/admin/rider-plans', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: input,
    }),
  update: (id: string, input: Partial<RiderPlanInput>) =>
    api<RiderPlan>(`/admin/rider-plans/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: input,
    }),
};

export const riderPayoutAdminApi = {
  list: (params: { status?: string; page?: number; limit?: number } = {}) => {
    const qs = queryString(params);
    return api<RiderPayoutBatch[]>(`/admin/rider-payouts${qs ? `?${qs}` : ''}`);
  },
  create: (input: RiderPayoutBatchInput, idempotencyKey: string) =>
    api<RiderPayoutBatch>('/admin/rider-payouts', {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: input,
    }),
  reconciliation: (params: { status?: string; page?: number; limit?: number } = {}) => {
    const qs = queryString(params);
    return api<RiderPayoutReconciliation[]>(
      `/admin/rider-payouts/reconciliation${qs ? `?${qs}` : ''}`,
    );
  },
  csv: (id: string) => api<RiderPayoutCsv>(`/admin/rider-payouts/${encodeURIComponent(id)}/csv`),
};

export function downloadCsvFile(filename: string, content: string, contentType = 'text/csv'): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
