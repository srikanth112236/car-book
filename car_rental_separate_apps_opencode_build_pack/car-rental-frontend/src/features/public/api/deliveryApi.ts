import { apiUrl } from '@/lib/api-client';
import type {
  DeliveryBookRequest,
  DeliveryBookingResult,
  DeliveryLookupRequest,
  DeliveryQuoteRequest,
  DeliveryQuoteResult,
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

async function deliveryRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${apiUrl}${path}`, {
      ...init,
      headers: {
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(PUBLIC_API_KEY ? { 'x-api-key': PUBLIC_API_KEY } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new DeliveryApiError(0, 'Cannot reach the delivery service. Check your connection and retry.');
  }

  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    /* empty or non-JSON error body */
  }

  if (!response.ok) {
    const fallback =
      response.status === 429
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
    deliveryRequest<DeliveryBookingResult>('/public/marketplace/delivery/book', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Idempotency-Key': idempotencyKey },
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
};
