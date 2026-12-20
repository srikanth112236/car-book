import type { PortalOffer, PortalTrack } from '@/features/customer-portal/types';
import { getCustomerAccessToken, setCustomerAccessToken } from '@/lib/session-memory';

const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1';
const KEY = import.meta.env.VITE_PUBLIC_API_KEY ?? '';

function customerToken(): string | null {
  return getCustomerAccessToken();
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = customerToken();
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(extra ?? {}) };
}

/**
 * Portal actions can be triggered from public marketplace pages (e.g. Save
 * search). Access tokens live only in memory, so restore the customer token
 * from the HttpOnly refresh cookie when a reload cleared it.
 */
async function portalAuthHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  let token = customerToken();
  if (!token) {
    try {
      const res = await fetch(`${BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'x-api-key': KEY },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data?.accessToken) {
          setCustomerAccessToken(data.accessToken);
          token = data.accessToken;
        }
      }
    } catch {
      /* unauthenticated - the API will return 401 */
    }
  }
  return { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(extra ?? {}) };
}

async function pub<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': KEY,
      ...authHeaders(),
      ...(init?.headers ?? {}),
    },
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
    headers: { 'x-api-key': KEY, ...authHeaders() },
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
      fileOrDataUrl.startsWith('/api/v1/media/') ||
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

export interface PortalNotification {
  id: string;
  event: string;
  title: string;
  message: string;
  timestamp: string;
  type: 'booking' | 'payment' | 'contract' | 'support' | 'offer';
  read: boolean;
  link: string;
  data?: Record<string, any>;
}

export const portalApi = {
  notifications: () => pub<PortalNotification[]>('/portal/notifications', { headers: authHeaders() }),
  markNotificationRead: (id: string) =>
    pub<{ success: boolean }>(`/portal/notifications/${encodeURIComponent(id)}/read`, {
      method: 'POST',
      headers: authHeaders(),
    }),
  markAllNotificationsRead: () =>
    pub<{ success: boolean }>('/portal/notifications/read-all', {
      method: 'POST',
      headers: authHeaders(),
    }),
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
  offerClaims: () => pub<any[]>('/portal/offers/claims', { headers: authHeaders() }),
  claimOffer: (offerId: string) =>
    pub<{ success: boolean; claim: any; message: string }>(
      `/portal/offers/${encodeURIComponent(offerId)}/claim`,
      { method: 'POST', headers: authHeaders() },
    ),
  reviews: () => pub<any[]>('/portal/reviews', { headers: authHeaders() }),
  submitReview: (bookingId: string, rating: number, comment?: string) =>
    pub<{ success: boolean; review: any }>(
      `/portal/reviews/${encodeURIComponent(bookingId)}`,
      {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ rating, comment }),
      },
    ),
  redeemRewards: (bookingId: string, points: number, idempotencyKey?: string) =>
    pub<{ success: boolean; points: number; value: number; bookingTotal: number; balance: number }>(
      '/portal/rewards/redeem',
      {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ bookingId, points, idempotencyKey }),
      },
    ),
  savedOptions: () =>
    pub<{
      drivers: Array<{ id: string; name: string; phoneMasked: string; rating: number | null; status: string | null }>;
      vehicles: Array<{ id: string; registrationNumber: string; label: string; assetClass: string | null }>;
      savedDriverIds: string[];
      preferredVehicleIds: string[];
    }>('/portal/p2/saved-options', { headers: authHeaders() }),
  savePreferences: (input: { savedDriverIds?: string[]; preferredVehicleIds?: string[] }) =>
    pub<{ success: boolean; preferences: any }>('/portal/p2/preferences', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(input),
    }),
  marketplaceBookings: () => pub<any[]>('/portal/marketplace/bookings', { headers: authHeaders() }),
  marketplaceBookingDetail: (id: string) => pub<any>(`/portal/marketplace/bookings/${encodeURIComponent(id)}`, { headers: authHeaders() }),
  marketplaceAnalytics: () => pub<any>('/portal/marketplace/analytics', { headers: authHeaders() }),
  createMarketplaceBooking: async (body: {
    quoteToken: string;
    consent: boolean;
    notes?: string;
    customer?: { name: string; phone: string; email?: string };
    tripDetails?: Record<string, any>;
  }) =>
    pub<any>('/portal/marketplace/bookings', {
      method: 'POST',
      headers: await portalAuthHeaders(),
      body: JSON.stringify(body),
    }),
  createMarketplaceRideBooking: async (
    id: string,
    body: {
      seats: number;
      extras?: string[];
      notes?: string;
      consent: boolean;
      customer?: { name: string; phone: string; email?: string };
    },
  ) =>
    pub<any>(`/portal/marketplace/rides/${encodeURIComponent(id)}/book`, {
      method: 'POST',
      headers: await portalAuthHeaders(),
      body: JSON.stringify(body),
    }),
  marketplaceMessages: (id: string) =>
    pub<any>(`/portal/marketplace/bookings/${encodeURIComponent(id)}/messages`, { headers: authHeaders() }),
  sendMarketplaceMessage: (id: string, message: string) =>
    pub<any>(`/portal/marketplace/bookings/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ message }),
    }),
  savedSearches: async () =>
    pub<any[]>('/portal/marketplace/saved-searches', { headers: await portalAuthHeaders() }),
  createSavedSearch: async (body: {
    name?: string;
    filters: Record<string, any>;
    query?: string;
    alertsEnabled?: boolean;
  }) =>
    pub<any>('/portal/marketplace/saved-searches', {
      method: 'POST',
      headers: await portalAuthHeaders(),
      body: JSON.stringify(body),
    }),
  updateSavedSearch: async (
    id: string,
    body: { name?: string; filters?: Record<string, any>; query?: string; alertsEnabled?: boolean },
  ) =>
    pub<any>(`/portal/marketplace/saved-searches/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: await portalAuthHeaders(),
      body: JSON.stringify(body),
    }),
  deleteSavedSearch: async (id: string) =>
    pub<any>(`/portal/marketplace/saved-searches/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: await portalAuthHeaders(),
    }),
  cancelMarketplaceBooking: (id: string, reason?: string) =>
    pub<any>(`/portal/marketplace/bookings/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ reason }),
    }),
  analytics: () =>
    pub<{
      totalTrips: number;
      completedTrips: number;
      activeTrips: number;
      totalSpend: number;
      outstanding: number;
      rewardPoints: number;
      averageRating: number | null;
      repeatCustomer: boolean;
      funnel: { bookings: number; completed: number; reviewed: number; rebooked: number };
      monthlySpend: Array<{ month: string; amount: number }>;
      serviceMix: Array<{ type: string; count: number }>;
    }>('/portal/analytics', { headers: authHeaders() }),
  bookingMessages: (bookingId: string) =>
    pub<{
      bookingId: string;
      bookingNumber: string | null;
      driver: { name: string; phoneMasked: string } | null;
      messages: Array<{ id: string; senderRole: string; senderName: string; message: string; createdAt: string; read: boolean }>;
    }>(`/portal/bookings/${encodeURIComponent(bookingId)}/messages`, { headers: authHeaders() }),
  sendBookingMessage: (bookingId: string, message: string) =>
    pub<{ success: boolean; message: any }>(
      `/portal/bookings/${encodeURIComponent(bookingId)}/messages`,
      { method: 'POST', headers: authHeaders(), body: JSON.stringify({ message }) },
    ),
  company: () =>
    pub<{ success: boolean; name: string; currency: string; reviewUrl: string | null; phone: string | null; email?: string | null; address?: string | null; gstin?: string | null; upiId?: string | null }>(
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
  getNotificationPreferences: () => {
    return pub<{ preferences: Record<string, any>; catalog: any }>(
      '/portal/notification-preferences',
      { headers: authHeaders() },
    );
  },
  updateNotificationPreferences: (preferences: Record<string, any>) => {
    return pub<{ preferences: Record<string, any>; catalog: any }>(
      '/portal/notification-preferences',
      {
        method: 'PATCH',
        headers: authHeaders(),
        body: JSON.stringify({ preferences }),
      },
    );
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
  contract: (bookingId: string) =>
    pub<any>(`/portal/bookings/${encodeURIComponent(bookingId)}/contract`, {
      headers: authHeaders(),
    }),
  signContract: (bookingId: string, signatureDataUrl: string) =>
    pub<any>(`/portal/bookings/${encodeURIComponent(bookingId)}/contract/sign`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ signatureDataUrl }),
    }),
  contractArchive: (bookingId: string) =>
    pub<any>(`/portal/bookings/${encodeURIComponent(bookingId)}/contract/archive`, {
      headers: authHeaders(),
    }),
  verifyContractArchive: (bookingId: string) =>
    pub<any>(`/portal/bookings/${encodeURIComponent(bookingId)}/contract/archive/verify`, {
      headers: authHeaders(),
    }),
  inspections: (bookingId: string) =>
    pub<any[]>(`/portal/bookings/${encodeURIComponent(bookingId)}/inspections`, {
      headers: authHeaders(),
    }),
  disputeInspectionDamage: (inspectionId: string, reason: string) =>
    pub<{ success: boolean; dispute: any }>(
      `/portal/inspections/${encodeURIComponent(inspectionId)}/dispute`,
      {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ reason }),
      },
    ),
  vehicles: () => pub<any[]>('/portal/vehicles', { headers: authHeaders() }),
  caasPlans: () => pub<any[]>('/portal/subscriptions/plans', { headers: authHeaders() }),
  caasSubscription: () =>
    pub<any>('/portal/subscriptions/my-subscription', { headers: authHeaders() }),
  caasAgreement: () => pub<any>('/portal/subscriptions/agreement', { headers: authHeaders() }),
  caasEsign: (signatureHash?: string) =>
    pub<any>('/portal/subscriptions/esign', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ signatureHash }),
    }),
  caasSubscribe: (planId: string, initialVehicleId?: string, durationMonths = 1, promoCode?: string) =>
    pub<any>('/portal/subscriptions/subscribe', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ planId, initialVehicleId, durationMonths, promoCode }),
    }),
  caasValidatePromo: (code: string, planId: string) =>
    pub<any>('/portal/subscriptions/validate-promo', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ code, planId }),
    }),
  caasSwap: (toVehicleId: string, notes?: string) =>
    pub<any>('/portal/subscriptions/request-swap', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ toVehicleId, notes }),
    }),
  caasReturn: (notes?: string) =>
    pub<any>('/portal/subscriptions/request-return', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ notes }),
    }),
  caasSubmitPayment: (dto: {
    subscriptionId?: string;
    method: 'cash' | 'upi' | 'razorpay';
    transactionRef?: string;
    receiptUrl?: string;
  }) =>
    pub<any>('/portal/subscriptions/submit-payment', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(dto),
    }),
  requestBookingPayment: (bookingId: string, input: { method: string; reference?: string; savedMethodId?: string; notes?: string }) =>
    pub<any>(`/portal/bookings/${encodeURIComponent(bookingId)}/payment`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(input),
    }),
  createBookingPaymentOrder: (bookingId: string, amount?: number) =>
    pub<{ orderId: string; amount: number; currency: string; keyId: string; bookingId: string; bookingNumber: string }>(
      `/portal/bookings/${encodeURIComponent(bookingId)}/payment/order`,
      {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ amount }),
      },
    ),
  verifyBookingPayment: (
    bookingId: string,
    input: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string },
  ) =>
    pub<any>(`/portal/bookings/${encodeURIComponent(bookingId)}/payment/verify`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(input),
    }),
  receipts: () =>
    pub<{ invoices: any[]; payments: any[]; refunds: any[]; bookings: any[] }>('/portal/receipts', {
      headers: authHeaders(),
    }),
  bookingTracking: (bookingId: string) =>
    pub<any>(`/portal/bookings/${encodeURIComponent(bookingId)}/tracking`, {
      headers: authHeaders(),
    }),
  relayBooking: (bookingId: string) =>
    pub<any>(`/portal/bookings/${encodeURIComponent(bookingId)}/relay`, {
      headers: authHeaders(),
    }),
  shareBooking: (bookingId: string) =>
    pub<{ success: boolean; path: string; token: string; expiresAt: string }>(
      `/portal/bookings/${encodeURIComponent(bookingId)}/share`,
      { headers: authHeaders() },
    ),
  rescheduleBooking: (bookingId: string, scheduledAt: string, reason?: string) =>
    pub<any>(`/portal/bookings/${encodeURIComponent(bookingId)}/reschedule`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ scheduledAt, reason }),
    }),
  cancelBooking: (bookingId: string, reason?: string) =>
    pub<any>(`/portal/bookings/${encodeURIComponent(bookingId)}/cancel`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ reason }),
    }),
  supportTickets: () => pub<any[]>('/portal/support/tickets', { headers: authHeaders() }),
  createSupportTicket: (input: {
    subject: string;
    description: string;
    category?: string;
    priority?: string;
  }) =>
    pub<any>('/portal/support/tickets', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(input),
    }),
  supportTicket: (id: string) =>
    pub<any>(`/portal/support/tickets/${encodeURIComponent(id)}`, { headers: authHeaders() }),
  addSupportMessage: (id: string, text: string) =>
    pub<any>(`/portal/support/tickets/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ text }),
    }),
  paymentMethods: () => pub<any[]>('/portal/payment-methods', { headers: authHeaders() }),
  addPaymentMethod: (input: {
    type: 'upi' | 'card' | 'bank';
    label: string;
    last4?: string;
    upiId?: string;
  }) =>
    pub<any>('/portal/payment-methods', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(input),
    }),
  removePaymentMethod: (id: string) =>
    pub<any>(`/portal/payment-methods/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: authHeaders(),
    }),
  privacyExport: () => pub<any>('/portal/privacy/export', { headers: authHeaders() }),
  privacyRequests: () => pub<any[]>('/portal/privacy/requests', { headers: authHeaders() }),
  privacyRequest: (type: 'erasure' | 'rectification', notes?: string) =>
    pub<any>('/portal/privacy/request', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ type, notes }),
    }),
};
