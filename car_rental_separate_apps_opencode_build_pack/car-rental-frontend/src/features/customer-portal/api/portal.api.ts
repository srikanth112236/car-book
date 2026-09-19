import type { PortalOffer, PortalTrack } from '@/features/customer-portal/types';

const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1';
const KEY = import.meta.env.VITE_PUBLIC_API_KEY ?? '';

function customerToken(): string | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('wh-customer-session') : null;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { accessToken?: string };
    return parsed.accessToken ?? null;
  } catch {
    return null;
  }
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = customerToken();
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(extra ?? {}) };
}

async function pub<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'x-api-key': KEY, ...(init?.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message ?? 'Request failed');
  return data as T;
}

/**
 * Persist a handover inspection video to the public multipart endpoint.
 * Passes bookingId/type/companyId as form fields so the backend can also
 * attach the returned /uploads/... URL to the matching booking record.
 */
export async function uploadHandoverVideo(
  bookingId: string,
  type: 'pickup' | 'return',
  videoDataUrl: string,
  opts?: { companyId?: string },
): Promise<string> {
  if (!videoDataUrl) return '';
  if (!videoDataUrl.startsWith('data:')) return videoDataUrl;

  const commaIdx = videoDataUrl.indexOf(',');
  const meta = commaIdx >= 0 ? videoDataUrl.slice(0, commaIdx) : '';
  const b64 = commaIdx >= 0 ? videoDataUrl.slice(commaIdx + 1) : '';
  const mime = (meta.match(/^data:([^;]+)/) || [])?.[1] || 'video/mp4';
  const ext = mime.includes('webm') ? 'webm' : mime.includes('quicktime') ? 'mov' : mime.includes('m4v') ? 'm4v' : 'mp4';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime });

  const form = new FormData();
  form.append('video', blob, `${bookingId || 'handover'}-${type}.${ext}`);
  if (bookingId) form.append('bookingId', bookingId);
  if (type) form.append('type', type);
  if (opts?.companyId) form.append('companyId', opts.companyId);

  const res = await fetch(`${BASE}/public/handover/video`, {
    method: 'POST',
    headers: { 'x-api-key': KEY },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.message ?? 'Video upload failed');
  return (data as { videoUrl?: string })?.videoUrl ?? '';
}

/**
 * Persist a KYC document image (Aadhaar Front/Back, PAN Front/Back, Photo)
 * to the public/portal multipart upload endpoint using Multer.
 * Binary is stored permanently on disk under /uploads/... and the stable URL is returned.
 */
export async function uploadKycImage(fileOrDataUrl: File | Blob | string, nameHint = 'kyc-doc'): Promise<string> {
  if (!fileOrDataUrl) return '';
  if (
    typeof fileOrDataUrl === 'string' &&
    (fileOrDataUrl.startsWith('/uploads/') ||
      fileOrDataUrl.startsWith('http://') ||
      fileOrDataUrl.startsWith('https://'))
  ) {
    return fileOrDataUrl;
  }

  let blob: Blob;
  let filename = `${nameHint}.jpg`;

  if (typeof fileOrDataUrl === 'string' && fileOrDataUrl.startsWith('data:')) {
    const commaIdx = fileOrDataUrl.indexOf(',');
    const meta = commaIdx >= 0 ? fileOrDataUrl.slice(0, commaIdx) : '';
    const b64 = commaIdx >= 0 ? fileOrDataUrl.slice(commaIdx + 1) : '';
    const mime = (meta.match(/^data:([^;]+)/) || [])?.[1] || 'image/jpeg';
    const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
    filename = `${nameHint}.${ext}`;
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    blob = new Blob([bytes], { type: mime });
  } else if (fileOrDataUrl instanceof File) {
    blob = fileOrDataUrl;
    filename = fileOrDataUrl.name;
  } else if (fileOrDataUrl instanceof Blob) {
    blob = fileOrDataUrl;
  } else {
    return '';
  }

  const form = new FormData();
  form.append('file', blob, filename);

  const res = await fetch(`${BASE}/public/kyc/upload`, {
    method: 'POST',
    headers: {
      'x-api-key': KEY,
      ...authHeaders(),
    },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.message ?? 'KYC document upload failed');
  return (data as { url?: string })?.url ?? '';
}

/** Strip raw base64 video data out of a handover save payload before it reaches the backend. */
function sanitizeHandoverData(handoverData: any): any {
  if (!handoverData || typeof handoverData !== 'object') return handoverData;
  const copy = Array.isArray(handoverData) ? [...handoverData] : { ...handoverData };
  if (typeof copy.videoUrl === 'string' && copy.videoUrl.startsWith('data:')) {
    copy.videoUrl = '';
  }
  return copy;
}

export const portalApi = {
  track: (phone: string, bookingNumber?: string, companyId?: string) =>
    pub<PortalTrack>('/public/track', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ phone, bookingNumber: bookingNumber || undefined, companyId: companyId || undefined }),
    }),
  uploadKycImage: (fileOrDataUrl: File | Blob | string, nameHint?: string) =>
    uploadKycImage(fileOrDataUrl, nameHint),
  uploadHandoverVideo: (
    bookingId: string,
    type: 'pickup' | 'return',
    videoDataUrl: string,
    opts?: { companyId?: string },
  ) => uploadHandoverVideo(bookingId, type, videoDataUrl, opts),
  offers: () => pub<PortalOffer[]>('/public/offers'),
  company: () =>
    pub<{ success: boolean; name: string; currency: string; reviewUrl: string | null; phone: string | null }>(
      '/public/company',
    ),
  requestQuote: (input: {
    name: string;
    phone: string;
    email?: string;
    pickup?: string;
    drop?: string;
    travelDate?: string;
    pickupTime?: string;
    returnDate?: string;
    passengers?: number;
    vehicleCategory?: string;
    tripType?: string;
    estimatedValue?: number;
    notes?: string;
  }) =>
    pub<{ success: boolean; leadNumber: string; leadId?: string }>('/public/leads', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateProfile: async (input: {
    phone?: string;
    customerId?: string;
    name?: string;
    email?: string;
    emergencyContact?: any;
    savedAddresses?: any[];
    corporateGst?: any;
    preferences?: any;
    savedKyc?: any;
    companyId?: string;
  }) => {
    return await pub<{ success: boolean; customer: any }>('/public/profile', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(input),
    });
  },
  saveHandover: async (input: {
    bookingId: string;
    type: 'kyc' | 'pickup' | 'return';
    kycData?: any;
    handoverData?: any;
    companyId?: string;
    customerId?: string;
  }) => {
    // Never ship raw base64 video in a JSON body — uploads go through the multipart endpoint.
    const handoverData = sanitizeHandoverData(input.handoverData);
    return await pub<{ success: boolean; booking: any }>('/public/handover', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ ...input, handoverData }),
    });
  },
};
