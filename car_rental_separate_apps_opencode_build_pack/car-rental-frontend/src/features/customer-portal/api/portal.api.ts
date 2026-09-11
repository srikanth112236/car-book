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

export const portalApi = {
  track: (phone: string, bookingNumber?: string, companyId?: string) =>
    pub<PortalTrack>('/public/track', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ phone, bookingNumber: bookingNumber || undefined, companyId: companyId || undefined }),
    }),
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
    phone: string;
    name?: string;
    email?: string;
    emergencyContact?: any;
    savedAddresses?: any[];
    corporateGst?: any;
    preferences?: any;
    savedKyc?: any;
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
    return await pub<{ success: boolean; booking: any }>('/public/handover', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(input),
    });
  },
};
