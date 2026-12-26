import { apiUrl } from '@/lib/api-client';
import { getCustomerAccessToken, setCustomerAccessToken } from '@/lib/session-memory';
import type {
  CustomerRegisterAck,
  CustomerRegisterRequest,
  DeliveryActionAck,
  DeliveryBookRequest,
  DeliveryBookingResult,
  DeliveryCancelRequest,
  DeliveryCustomerBooking,
  DeliveryCustomerBookingList,
  DeliveryCustomerProfile,
  DeliveryDisputeRequest,
  DeliveryLookupRequest,
  DeliveryQuoteRequest,
  DeliveryQuoteResult,
  DeliveryRateRequest,
  DeliveryServiceabilityRequest,
  DeliveryServiceabilityResult,
  DeliveryTrackEventsResult,
  DeliveryTrackingResult,
} from '../types/delivery';

const PUBLIC_API_KEY = import.meta.env.VITE_PUBLIC_API_KEY as string | undefined;

export class DeliveryApiError extends Error {
  status: number;
  code?: string;
  reasonCode?: string;
  payload?: any;

  constructor(status: number, message: string, extra: { code?: string; reasonCode?: string; payload?: any } = {}) {
    super(message);
    this.name = 'DeliveryApiError';
    this.status = status;
    this.code = extra.code;
    this.reasonCode = extra.reasonCode;
    this.payload = extra.payload;
  }
}

function readMessage(payload: any, fallback: string): string {
  const message = payload?.message;
  if (Array.isArray(message)) return message.filter(Boolean).map(String).join(', ') || fallback;
  if (typeof message === 'string' && message.trim()) return message;
  return fallback;
}

async function refreshCustomerToken(): Promise<string | null> {
  try {
    const response = await fetch(`${apiUrl}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(PUBLIC_API_KEY ? { 'x-api-key': PUBLIC_API_KEY } : {}),
      },
      body: JSON.stringify({}),
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => null);
    const token = payload?.accessToken ? String(payload.accessToken) : '';
    if (!token) return null;
    setCustomerAccessToken(token);
    return token;
  } catch {
    return null;
  }
}

async function deliveryRequest<T>(
  path: string,
  init: RequestInit = {},
  options: { auth?: boolean } = {},
): Promise<T> {
  const auth = options.auth === true;
  const send = async (token?: string | null): Promise<Response> => {
    try {
      return await fetch(`${apiUrl}${path}`, {
        ...init,
        credentials: auth ? 'include' : init.credentials,
        headers: {
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...(PUBLIC_API_KEY ? { 'x-api-key': PUBLIC_API_KEY } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(init.headers ?? {}),
        },
      });
    } catch {
      throw new DeliveryApiError(0, 'Cannot reach the delivery service. Check your connection and retry.');
    }
  };
  let token = auth ? getCustomerAccessToken() : null;
  let response: Response = await send(token);
  if (auth && response.status === 401) {
    const refreshed = await refreshCustomerToken();
    if (refreshed) {
      token = refreshed;
      response = await send(token);
    }
  }

  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    /* empty or non-JSON error body */
  }

  if (!response.ok) {
    const fallback =
      response.status === 401
        ? 'Sign in to your customer account to continue.'
        : response.status === 429
          ? 'Too many requests. Please wait a moment and try again.'
          : response.status >= 500
            ? 'The delivery service is temporarily unavailable. No booking was created; please retry.'
            : `Request failed (${response.status})`;
    throw new DeliveryApiError(response.status, readMessage(payload, fallback), {
      code: payload?.code ? String(payload.code) : undefined,
      reasonCode: payload?.reasonCode ? String(payload.reasonCode) : undefined,
      payload,
    });
  }

  return payload as T;
}

/**
 * Restores the authenticated customer session for the delivery booking desk:
 * memory token -> `/portal/marketplace/delivery/me`, or HttpOnly refresh
 * cookie -> `/auth/refresh` -> profile. Returns null when not signed in.
 */
export async function restoreDeliveryCustomerSession(): Promise<DeliveryCustomerProfile | null> {
  const fetchProfile = async (token: string): Promise<DeliveryCustomerProfile | null> => {
    try {
      const res = await fetch(`${apiUrl}/portal/marketplace/delivery/me`, {
        method: 'GET',
        credentials: 'include',
        headers: {
          ...(PUBLIC_API_KEY ? { 'x-api-key': PUBLIC_API_KEY } : {}),
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      return data?.customerId ? (data as DeliveryCustomerProfile) : null;
    } catch {
      return null;
    }
  };
  let token = getCustomerAccessToken();
  let profile = token ? await fetchProfile(token) : null;
  if (profile) return profile;
  token = await refreshCustomerToken();
  if (!token) return null;
  profile = await fetchProfile(token);
  return profile;
}

/**
 * Public local-delivery API client (Chunk 2.9). Talks to the delivery
 * serviceability, quote, booking and lookup endpoints from Chunks 2.3/2.4/2.7.
 */
export const deliveryApi = {
  checkServiceability: (body: DeliveryServiceabilityRequest) =>
    deliveryRequest<DeliveryServiceabilityResult>('/public/marketplace/delivery/serviceability', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getQuote: (body: DeliveryQuoteRequest) =>
    deliveryRequest<DeliveryQuoteResult>('/public/marketplace/delivery/quote', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  book: (body: DeliveryBookRequest, idempotencyKey: string) =>
    deliveryRequest<DeliveryBookingResult>(
      '/portal/marketplace/delivery/book',
      {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Idempotency-Key': idempotencyKey },
      },
      { auth: true },
    ),

  listMyBookings: (page = 1, limit = 20) =>
    deliveryRequest<DeliveryCustomerBookingList>(
      `/portal/marketplace/delivery/bookings?page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,
      { method: 'GET' },
      { auth: true },
    ),

  getMyBooking: (id: string) =>
    deliveryRequest<DeliveryCustomerBooking>(
      `/portal/marketplace/delivery/bookings/${encodeURIComponent(id)}`,
      { method: 'GET' },
      { auth: true },
    ),

  registerCustomer: (body: CustomerRegisterRequest) =>
    deliveryRequest<CustomerRegisterAck>('/portal/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  resendCustomerVerification: (email: string, companySlug?: string) =>
    deliveryRequest<CustomerRegisterAck>('/portal/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email, ...(companySlug ? { companySlug } : {}) }),
    }),

  lookupBooking: (body: DeliveryLookupRequest) =>
    deliveryRequest<DeliveryBookingResult>('/public/marketplace/delivery/bookings/lookup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  getTracking: (token: string) =>
    deliveryRequest<DeliveryTrackingResult>(
      `/public/marketplace/delivery/track/${encodeURIComponent(token)}`,
      { method: 'GET' },
    ),

  getTrackingEvents: (token: string, lastSeq: number) =>
    deliveryRequest<DeliveryTrackEventsResult>(
      `/public/marketplace/delivery/track/${encodeURIComponent(token)}/events?lastSeq=${encodeURIComponent(String(lastSeq))}`,
      { method: 'GET' },
    ),

  cancelBooking: (
    bookingId: string,
    trackingToken: string,
    body: DeliveryCancelRequest,
    idempotencyKey: string,
  ) =>
    deliveryRequest<DeliveryBookingResult>(
      `/public/marketplace/delivery/bookings/${encodeURIComponent(bookingId)}/cancel?token=${encodeURIComponent(trackingToken)}`,
      {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Idempotency-Key': idempotencyKey },
      },
    ),

  openDispute: (
    bookingId: string,
    trackingToken: string,
    body: DeliveryDisputeRequest,
    idempotencyKey: string,
  ) =>
    deliveryRequest<DeliveryActionAck>(
      `/public/marketplace/delivery/bookings/${encodeURIComponent(bookingId)}/dispute?token=${encodeURIComponent(trackingToken)}`,
      {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Idempotency-Key': idempotencyKey },
      },
    ),

  rateBooking: (
    bookingId: string,
    trackingToken: string,
    body: DeliveryRateRequest,
    idempotencyKey: string,
  ) =>
    deliveryRequest<DeliveryActionAck>(
      `/public/marketplace/delivery/bookings/${encodeURIComponent(bookingId)}/rate?token=${encodeURIComponent(trackingToken)}`,
      {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Idempotency-Key': idempotencyKey },
      },
    ),
};
