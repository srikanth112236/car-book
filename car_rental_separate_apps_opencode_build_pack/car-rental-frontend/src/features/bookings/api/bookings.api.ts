import { api } from '@/lib/api-client';

const API_BASE = (import.meta.env.VITE_API_URL ?? '/api/v1').replace(/\/$/, '');
const MAX_UPLOAD_ATTEMPTS = 2;

export function isAbortError(error: any): boolean {
  return (
    error?.name === 'AbortError' ||
    error?.code === 20 ||
    /aborted|abort|canceled|cancelled/i.test(String(error?.message || ''))
  );
}

function abortError(): Error {
  const error: any = new Error('Upload canceled.');
  error.name = 'AbortError';
  return error;
}

function csrfToken(): string {
  try {
    const raw = document.cookie
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('wh_csrf='));
    return raw ? decodeURIComponent(raw.split('=').slice(1).join('=')) : '';
  } catch {
    return '';
  }
}

export type UploadedInspectionMedia = { fileRef: string; url: string; mime?: string; size?: number };

function dataUrlToBlob(dataUrl: string): { blob: Blob; mime: string; ext: string } | null {
  if (!dataUrl.startsWith('data:')) return null;
  const commaIdx = dataUrl.indexOf(',');
  const meta = dataUrl.slice(0, commaIdx);
  const b64 = dataUrl.slice(commaIdx + 1);
  const mime = meta.match(/^data:([^;]+)/)?.[1] || 'application/octet-stream';
  const ext = mime.includes('png')
    ? 'png'
    : mime.includes('webp')
      ? 'webp'
      : mime.includes('jpeg') || mime.includes('jpg')
        ? 'jpg'
        : mime.includes('webm')
          ? 'webm'
          : mime.includes('quicktime')
            ? 'mov'
            : 'mp4';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return { blob: new Blob([bytes], { type: mime }), mime, ext };
}

async function sendInspectionBlob(
  field: 'video' | 'photo',
  blob: Blob,
  filename: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<UploadedInspectionMedia | null> {
  const form = new FormData();
  form.append(field, blob, filename);

  const send = () =>
    new Promise<UploadedInspectionMedia | null>((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError());
        return;
      }
      const xhr = new XMLHttpRequest();
      let settled = false;
      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
      };
      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn();
      };
      const onAbort = () => {
        try {
          xhr.abort();
        } catch {
          /* ignore */
        }
        settle(() => reject(abortError()));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      xhr.open('POST', `${API_BASE}/inspections/${field}`);
      xhr.withCredentials = true;
      xhr.timeout = field === 'video' ? 180000 : 60000;
      const csrf = csrfToken();
      if (csrf) xhr.setRequestHeader('x-csrf-token', csrf);
      xhr.upload.onprogress = (event) => {
        if (onProgress && event.lengthComputable && event.total > 0) {
          onProgress(Math.min(100, Math.max(0, Math.round((event.loaded / event.total) * 100))));
        }
      };
      xhr.onerror = () =>
        settle(() =>
          reject(new Error('Cannot reach the server while uploading evidence. The file stays on this device.')),
        );
      xhr.ontimeout = () => settle(() => reject(new Error('The upload timed out. The file stays on this device.')));
      xhr.onabort = () => settle(() => reject(abortError()));
      xhr.onload = () => {
        let data: any = {};
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch {
          data = {};
        }
        if (xhr.status < 200 || xhr.status >= 300) {
          const message = Array.isArray(data?.message) ? data.message.join(', ') : data?.message;
          const error: any = new Error(message || `Inspection ${field} upload failed`);
          error.status = xhr.status;
          settle(() => reject(error));
          return;
        }
        if (!data?.fileRef) {
          settle(() => resolve(null));
          return;
        }
        settle(() => resolve({ fileRef: data.fileRef, url: data.url || '', mime: data.mime, size: data.size }));
      };
      xhr.send(form);
    });

  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_UPLOAD_ATTEMPTS; attempt += 1) {
    try {
      return await send();
    } catch (err: any) {
      lastError = err;
      if (isAbortError(err) || !isTransientUploadError(err) || attempt === MAX_UPLOAD_ATTEMPTS) break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`Inspection ${field} upload failed`);
}

async function uploadInspectionFile(
  field: 'video' | 'photo',
  dataUrl: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<UploadedInspectionMedia | null> {
  if (!dataUrl || !dataUrl.startsWith('data:')) return null;
  if (signal?.aborted) throw abortError();
  const decoded = dataUrlToBlob(dataUrl);
  if (!decoded) return null;
  return sendInspectionBlob(field, decoded.blob, `inspection.${decoded.ext}`, onProgress, signal);
}

/** Resumable upload for large videos. Small files use one request. */
export async function uploadInspectionVideoBlob(
  blob: Blob,
  filename = 'inspection.webm',
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<UploadedInspectionMedia | null> {
  if (blob.size <= 10 * 1024 * 1024) {
    return sendInspectionBlob('video', blob, filename, onProgress, signal);
  }
  if (signal?.aborted) throw abortError();
  const session = await api<{ id: string; chunkSize: number; totalChunks: number }>('/uploads/sessions', {
    method: 'POST',
    body: {
      kind: 'video',
      filename,
      mime: blob.type || 'video/webm',
      size: blob.size,
    },
    signal,
  });
  const csrf = csrfToken();
  const abortSession = async () => {
    await api(`/uploads/sessions/${session.id}`, { method: 'DELETE' }).catch(() => undefined);
  };
  try {
    for (let index = 0; index < session.totalChunks; index += 1) {
      if (signal?.aborted) throw abortError();
      const start = index * session.chunkSize;
      const part = blob.slice(start, Math.min(blob.size, start + session.chunkSize));
      const form = new FormData();
      form.append('chunk', part, `${filename}.${index}.part`);
      const response = await fetch(`${API_BASE}/uploads/sessions/${session.id}/chunks/${index}`, {
        method: 'PUT',
        credentials: 'include',
        headers: csrf ? { 'x-csrf-token': csrf } : {},
        body: form,
        signal,
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const error: any = new Error((data as any)?.message || 'A video chunk could not be uploaded.');
        error.status = response.status;
        throw error;
      }
      onProgress?.(Math.round(((index + 1) / session.totalChunks) * 95));
    }
    if (signal?.aborted) throw abortError();
    const completed = await api<UploadedInspectionMedia>(`/uploads/sessions/${session.id}/complete`, {
      method: 'POST',
      body: {},
      signal,
    });
    onProgress?.(100);
    return completed;
  } catch (error) {
    if (isAbortError(error)) await abortSession();
    throw error;
  }
}

export async function uploadInspectionPhotoBlob(
  blob: Blob,
  filename = 'inspection.jpg',
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<UploadedInspectionMedia | null> {
  return sendInspectionBlob('photo', blob, filename, onProgress, signal);
}

export function isTransientUploadError(error: any) {
  if (isAbortError(error)) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!error) return false;
  if (error?.status === 0 || error?.status >= 500) return true;
  if (error instanceof TypeError) return true;
  return /Failed to fetch|NetworkError|Cannot reach the server|network error/i.test(
    String(error?.message || ''),
  );
}

/** Upload a private inspection video. Returns the durable file reference. */
export async function uploadInspectionVideo(
  videoDataUrl: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<UploadedInspectionMedia | null> {
  return uploadInspectionFile('video', videoDataUrl, onProgress, signal);
}

/** Upload one private inspection photo. Returns the durable file reference. */
export async function uploadInspectionPhoto(
  photoDataUrl: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<UploadedInspectionMedia | null> {
  return uploadInspectionFile('photo', photoDataUrl, onProgress, signal);
}

import type { Booking, Paged, Quote, RentalPackage } from '@/features/bookings/types';

export interface QuoteInput {
  customerId?: string;
  leadId?: string;
  branchId?: string;
  trip: Record<string, unknown>;
  vehicleCategory: string;
  assetClass?: string;
  rentalModel?: string;
  tripType?: string;
  bookingType?: string;
  packageId?: string;
  rateCardId?: string;
  rateUnit?: string;
  units?: number;
  stops?: unknown[];
  manifest?: unknown[];
  projectSiteId?: string;
  loadDetails?: Record<string, unknown>;
  estimatedKm?: number;
  estimatedHours?: number;
  driverCharge?: number;
  withDriver?: boolean;
  driverDays?: number;
  toll?: number;
  parking?: number;
  airportFee?: number;
  nightCharge?: number;
  discount?: number;
  discountCode?: string;
  taxRate?: number;
  validityUntil?: string;
}

export interface BookingInput {
  bookingType: string;
  trip: Record<string, unknown>;
  assetClass?: string;
  rentalModel?: string;
  tripType?: string;
  rateCardId?: string;
  rateUnit?: string;
  units?: number;
  stops?: unknown[];
  manifest?: unknown[];
  projectSiteId?: string;
  loadDetails?: Record<string, unknown>;
  customerId?: string;
  leadId?: string;
  quoteId?: string;
  branchId?: string;
  packageId?: string;
  vehicleId?: string;
  driverId?: string;
  withDriver: boolean;
  force?: boolean;
  estimatedKm?: number;
  estimatedHours?: number;
  discount?: number;
  discountCode?: string;
  taxRate?: number;
  scheduledAt?: string;
  notes?: string;
  handoverMode?: 'hub' | 'doorstep';
  deliveryAddress?: string;
  deliveryWindowStart?: string;
  deliveryWindowEnd?: string;
  damageWaiverTier?: 'basic' | 'plus' | 'premium';
  damageWaiverAccepted?: boolean;
}

export const packagesApi = {
  list: (branchId?: string) =>
    api<RentalPackage[]>(`/packages${branchId && branchId !== 'all' ? `?branchId=${branchId}` : ''}`),
  listAll: (branchId?: string) =>
    api<RentalPackage[]>(`/packages/all${branchId && branchId !== 'all' ? `?branchId=${branchId}` : ''}`),
  create: (input: {
    name: string;
    vehicleCategory: string;
    assetClass?: string;
    rentalModel?: string;
    tripType?: string;
    hours: number;
    km: number;
    basePrice: number;
    extraKmRate: number;
    extraHourRate: number;
    driverAllowance?: number;
    driverPerDay?: number;
  }) => api<RentalPackage>('/packages', { method: 'POST', body: input }),
  update: (id: string, patch: Partial<RentalPackage> & { active?: boolean }) =>
    api<RentalPackage>(`/packages/${id}`, { method: 'PATCH', body: patch }),
  remove: (id: string) => api<{ success: boolean }>(`/packages/${id}`, { method: 'DELETE' }),
};

export const quotesApi = {
  list: (branchId?: string) =>
    api<Quote[]>(`/quotes${branchId && branchId !== 'all' ? `?branchId=${branchId}` : ''}`),
  get: (id: string) => api<Quote>(`/quotes/${id}`),
  create: (input: QuoteInput) => api<Quote>('/quotes', { method: 'POST', body: input }),
  setStatus: (id: string, status: string) =>
    api<Quote>(`/quotes/${id}`, { method: 'PATCH', body: { status } }),
  sendEmail: (id: string, email?: string) =>
    api<{ success: boolean; message: string; sentTo: string }>(`/quotes/${id}/email`, { method: 'POST', body: { email } }),
  getPublic: (id: string) => {
    const token = new URLSearchParams(window.location.search).get('token') || '';
    return api<Quote>(`/quotes/public/${id}?token=${encodeURIComponent(token)}`);
  },
  customerRespond: (id: string, action: 'accept' | 'reject', feedback?: string) => {
    const token = new URLSearchParams(window.location.search).get('token') || '';
    return api<{ success: boolean; message: string; status: string }>(`/quotes/public/${id}/respond`, {
      method: 'POST',
      body: { action, feedback, token },
    });
  },
};

export const QUOTE_TRANSITIONS: Record<string, string[]> = {
  Draft: ['Sent', 'Expired'],
  Sent: ['Accepted', 'Rejected', 'Expired'],
  Accepted: ['Expired'],
  Rejected: [],
  Expired: [],
  Converted: [],
};

export interface BookingFilters {
  status?: string;
  customerId?: string;
  branchId?: string;
  leadId?: string;
  leadIds?: string[];
  page: number;
}

export const bookingsApi = {
  list: (f: BookingFilters) => {
    const p = new URLSearchParams({ page: String(f.page), limit: '20' });
    if (f.status) p.set('status', f.status);
    if (f.customerId) p.set('customerId', f.customerId);
    if (f.branchId) p.set('branchId', f.branchId);
    if (f.leadId) p.set('leadId', f.leadId);
    if (f.leadIds && f.leadIds.length > 0) p.set('leadIds', f.leadIds.join(','));
    return api<Paged<Booking>>(`/bookings?${p.toString()}`);
  },
  all: (status?: string, branchId?: string, leadId?: string, leadIds?: string[]) => {
    const p = new URLSearchParams({ page: '1', limit: '200' });
    if (status) p.set('status', status);
    if (branchId && branchId !== 'all') p.set('branchId', branchId);
    if (leadId) p.set('leadId', leadId);
    if (leadIds && leadIds.length > 0) p.set('leadIds', leadIds.join(','));
    return api<Paged<Booking>>(`/bookings?${p.toString()}`);
  },
  get: (id: string) => api<Booking>(`/bookings/${id}`),
  submitInspection: (input: {
    bookingId: string;
    type: 'kyc' | 'pickup' | 'return';
    checklist?: Record<string, any>;
    media?: Record<string, any>;
    signatures?: Record<string, any>;
    odometer?: number;
    fuelLevel?: number;
    notes?: string;
    damage?: any[];
  }) => api('/inspections/staff', { method: 'POST', body: input }),
  listInspections: (bookingId: string) => api<any[]>(`/inspections/booking/${bookingId}`),
  approveInspection: (inspectionId: string, overrideReason?: string) =>
    api(`/inspections/${inspectionId}/approve`, {
      method: 'POST',
      body: overrideReason ? { overrideReason } : {},
    }),
  rejectInspection: (inspectionId: string, reason: string) =>
    api(`/inspections/${inspectionId}/reject`, {
      method: 'POST',
      body: { reason },
    }),
  upsertDamageClaim: (
    inspectionId: string,
    input: { description: string; amount: number; lineItems?: any[] },
  ) =>
    api(`/inspections/${inspectionId}/damage-claim`, {
      method: 'POST',
      body: input,
    }),
  approveDamageClaim: (inspectionId: string) =>
    api(`/inspections/${inspectionId}/damage-claim/approve`, { method: 'POST' }),
  rejectDamageClaim: (inspectionId: string, reason: string) =>
    api(`/inspections/${inspectionId}/damage-claim/reject`, {
      method: 'POST',
      body: { reason },
    }),
  linkDamageInvoice: (inspectionId: string, invoiceId: string) =>
    api(`/inspections/${inspectionId}/damage-claim/invoice`, {
      method: 'POST',
      body: { invoiceId },
    }),
  mergeInspectionEvidence: (
    inspectionId: string,
    input: {
      photoRefs?: string[];
      videoRef?: string;
      sourceQueueKey?: string;
      fields?: {
        checklist?: Record<string, any>;
        notes?: string;
        odometer?: number;
        fuelLevel?: number;
      };
    },
  ) =>
    api<{ merged: boolean; addedPhotos: number; videoMerged: boolean; fieldsMerged?: number }>(
      `/inspections/${inspectionId}/supplemental-evidence`,
      { method: 'POST', body: input },
    ),
  create: (input: BookingInput) => api<Booking>('/bookings', { method: 'POST', body: input }),
  transition: (id: string, to: string, reason?: string) =>
    api<Booking>(`/bookings/${id}/transition`, { method: 'POST', body: { to, reason } }),
  assign: (id: string, patch: { vehicleId?: string; driverId?: string; force?: boolean }) =>
    api<Booking>(`/bookings/${id}/assign`, { method: 'PATCH', body: patch }),
  checkAvailability: (params: { vehicleId?: string; driverId?: string; scheduledAt?: string; estimatedHours?: number }) => {
    const p = new URLSearchParams();
    if (params.vehicleId) p.set('vehicleId', params.vehicleId);
    if (params.driverId) p.set('driverId', params.driverId);
    if (params.scheduledAt) p.set('scheduledAt', params.scheduledAt);
    if (params.estimatedHours) p.set('estimatedHours', String(params.estimatedHours));
    return api<{ available: boolean; conflicts: { resource: string; message: string; bookingNumber?: string; bookingId?: string }[]; window?: { start: string; end: string } }>(
      `/availability/check?${p.toString()}`,
    );
  },
  getAvailabilityDashboard: (params: { from: string; to: string; branchId?: string }) => {
    const p = new URLSearchParams();
    p.set('from', params.from);
    p.set('to', params.to);
    if (params.branchId) p.set('branchId', params.branchId);
    return api<any>(`/availability/dashboard?${p.toString()}`);
  },
};

export const pricingApi = {
  validateCoupon: (input: { code: string; amount: number; customerId?: string; vehicleCategory?: string; packageId?: string }) =>
    api<{ eligible: boolean; reason: string; discount: number; total: number }>('/discounts/validate', {
      method: 'POST',
      body: input,
    }),
  redeem: (input: { customerId: string; points: number; bookingTotal: number; bookingId?: string }) =>
    api<{ value: number; finalTotal: number }>('/rewards/redeem', { method: 'POST', body: input }),
  recordPayment: (input: { bookingId: string; amount: number; method: string; idempotencyKey?: string }) =>
    api<{ _id: string; paymentNumber: string }>(`/payments`, { method: 'POST', body: input }),
};
