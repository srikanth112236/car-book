/**
 * Customer local-rides API client (Phase 7.1).
 *
 * Uses the public serviceability/quote/pincode routes and the customer-namespace
 * `/portal/rides` routes. Every state/money mutation receives an explicit
 * Idempotency-Key from the caller. Quote requests attach the customer bearer
 * when available so an active Kwiqdo Pass waiver can be applied server-side.
 */

import { apiUrl } from '@/lib/api-client';
import { getCustomerAccessToken, setCustomerAccessToken } from '@/lib/session-memory';
import type {
  RideActionAck,
  RideCancelRequest,
  RideCancellationResult,
  RideCashbackHistory,
  RideCreateRequest,
  RideCreateResponse,
  RideCustomerDiscountHistory,
  RideCustomerDiscountSnapshot,
  RideCustomerRewards,
  RideNearbyPincode,
  RidePaymentOrder,
  RidePaymentStatus,
  RidePincodeResolved,
  RidePincodeSuggestion,
  RidePublicTracking,
  RideQuoteRequest,
  RideQuoteResponse,
  RideRateRequest,
  RideReceipt,
  RideReferralEvent,
  RideReferralShare,
  RideReferralSummary,
  RideServiceabilityRequest,
  RideServiceabilityResponse,
  RideShareLink,
  RideTrackPollResponse,
  RideView,
} from '../types';

const PUBLIC_API_KEY = import.meta.env.VITE_PUBLIC_API_KEY as string | undefined;

export class RidesApiError extends Error {
  status: number;
  code?: string;
  reasonCode?: string;
  payload?: any;

  constructor(
    status: number,
    message: string,
    extra: { code?: string; reasonCode?: string; payload?: any } = {},
  ) {
    super(message);
    this.name = 'RidesApiError';
    this.status = status;
    this.code = extra.code;
    this.reasonCode = extra.reasonCode;
    this.payload = extra.payload;
  }
}

function readMessage(payload: any, fallback: string): string {
  const message = payload?.message;
  if (Array.isArray(message)) {
    const joined = message.filter(Boolean).map(String).join(', ');
    if (joined) return joined;
  }
  if (typeof message === 'string' && message.trim()) return message.trim();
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

async function resolveCustomerToken(): Promise<string | null> {
  const existing = getCustomerAccessToken();
  if (existing) return existing;
  return refreshCustomerToken();
}

type RequestAuth = 'required' | 'optional' | 'none';

interface RidesRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH';
  body?: unknown;
  auth?: RequestAuth;
  idempotencyKey?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

async function ridesRequest<T>(path: string, options: RidesRequestOptions = {}): Promise<T> {
  const auth: RequestAuth = options.auth ?? 'none';
  let token: string | null = null;
  if (auth === 'required' || auth === 'optional') {
    token = await resolveCustomerToken();
  }
  if (auth === 'required' && !token) {
    throw new RidesApiError(401, 'Sign in to your customer account to continue.', {
      code: 'RIDE_AUTH_REQUIRED',
    });
  }

  const send = async (authToken: string | null): Promise<Response> => {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(PUBLIC_API_KEY ? { 'x-api-key': PUBLIC_API_KEY } : {}),
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
      ...(options.headers ?? {}),
    };
    try {
      return await fetch(`${apiUrl}${path}`, {
        method: options.method ?? 'GET',
        credentials: auth === 'none' ? 'omit' : 'include',
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch {
      throw new RidesApiError(0, 'Cannot reach the local rides service. Check your connection and retry.', {
        code: 'NETWORK_ERROR',
      });
    }
  };

  let response = await send(token);
  if (auth !== 'none' && response.status === 401) {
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
    /* empty or non-JSON body */
  }

  if (!response.ok) {
    const fallback =
      response.status === 401
        ? 'Sign in to your customer account to continue.'
        : response.status === 429
          ? 'Too many requests. Please wait a moment and try again.'
          : response.status >= 500
            ? 'The local rides service is temporarily unavailable. No action was completed; please retry.'
            : `Request failed (${response.status})`;
    throw new RidesApiError(response.status, readMessage(payload, fallback), {
      code: payload?.code ? String(payload.code) : undefined,
      reasonCode: payload?.reasonCode ? String(payload.reasonCode) : undefined,
      payload,
    });
  }
  return payload as T;
}

/** Read the signed-in customer's companyId from the cached identity (if any). */
export function readCustomerCompanyId(): string | undefined {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    const raw = localStorage.getItem('wh-customer-identity');
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    const companyId = String(parsed?.companyId || parsed?.user?.companyId || '').trim();
    return companyId || undefined;
  } catch {
    return undefined;
  }
}

function withCompanyQuery(path: string, companyId?: string): string {
  if (!companyId) return path;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}companyId=${encodeURIComponent(companyId)}`;
}

function mutationPath(rideId: string, suffix: string): string {
  return `/portal/rides/${encodeURIComponent(rideId)}/${suffix}`;
}

export const ridesCustomerApi = {
  /** Resolve the current customer access token (memory or refresh cookie) for realtime auth. */
  getAccessToken: () => resolveCustomerToken(),

  /** Real pincode/city/post-office suggestions from the public pincode directory. */
  async searchPincodes(query: string, limit = 8): Promise<RidePincodeSuggestion[]> {
    const q = String(query ?? '').trim();
    if (!q) return [];
    const payload = await ridesRequest<any>(
      `/public/marketplace/pincodes?q=${encodeURIComponent(q)}&limit=${Math.min(20, Math.max(1, limit))}`,
      { auth: 'none' },
    );
    if (Array.isArray(payload)) return payload as RidePincodeSuggestion[];
    if (Array.isArray(payload?.rows)) return payload.rows as RidePincodeSuggestion[];
    if (Array.isArray(payload?.items)) return payload.items as RidePincodeSuggestion[];
    return [];
  },

  resolvePincode: (pincode: string) =>
    ridesRequest<RidePincodeResolved>(
      `/public/marketplace/geo/pincodes/${encodeURIComponent(String(pincode ?? '').trim())}`,
      { auth: 'none' },
    ),

  async nearbyPincodes(
    lat: number,
    lng: number,
    radiusKm = 5,
    limit = 1,
  ): Promise<RideNearbyPincode[]> {
    const query = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
      radiusKm: String(radiusKm),
      limit: String(limit),
      strategy: 'geo',
    });
    const payload = await ridesRequest<any>(`/public/marketplace/geo/pincodes/near?${query.toString()}`, {
      auth: 'none',
    });
    return Array.isArray(payload?.items) ? (payload.items as RideNearbyPincode[]) : [];
  },

  checkServiceability: (body: RideServiceabilityRequest, companyId?: string) =>
    ridesRequest<RideServiceabilityResponse>(
      withCompanyQuery('/public/rides/serviceability', companyId),
      { method: 'POST', body, auth: 'none' },
    ),

  getQuote: (body: RideQuoteRequest, companyId?: string, signal?: AbortSignal) =>
    ridesRequest<RideQuoteResponse>(withCompanyQuery('/public/rides/quote', companyId), {
      method: 'POST',
      body,
      auth: 'optional',
      ...(signal ? { signal } : {}),
    }),

  createRide: (body: RideCreateRequest, idempotencyKey: string) =>
    ridesRequest<RideCreateResponse>('/portal/rides', {
      method: 'POST',
      body,
      auth: 'required',
      idempotencyKey,
    }),

  listMyRides: (limit = 20) =>
    ridesRequest<RideView[]>(`/portal/rides?limit=${Math.min(200, Math.max(1, limit))}`, {
      auth: 'required',
    }),

  getRide: (rideId: string) =>
    ridesRequest<RideView>(`/portal/rides/${encodeURIComponent(rideId)}`, {
      auth: 'required',
    }),

  cancelRide: (rideId: string, body: RideCancelRequest, idempotencyKey: string) =>
    ridesRequest<RideCancellationResult>(mutationPath(rideId, 'cancel'), {
      method: 'POST',
      body,
      auth: 'required',
      idempotencyKey,
    }),

  getPaymentStatus: (rideId: string) =>
    ridesRequest<RidePaymentStatus>(mutationPath(rideId, 'payment'), {
      auth: 'required',
    }),

  createPaymentOrder: (
    rideId: string,
    body: { mode: 'online' | 'company_qr'; prepaid?: boolean },
    idempotencyKey: string,
  ) =>
    ridesRequest<RidePaymentOrder>(mutationPath(rideId, 'payment/order'), {
      method: 'POST',
      body,
      auth: 'required',
      idempotencyKey,
    }),

  getReceipt: (rideId: string) =>
    ridesRequest<RideReceipt>(mutationPath(rideId, 'receipt'), {
      auth: 'required',
    }),

  getRewards: () =>
    ridesRequest<RideCustomerRewards>('/portal/rewards', {
      auth: 'required',
    }),

  getRewardsHistory: (page = 1, limit = 20) =>
    ridesRequest<RideCashbackHistory>(
      `/portal/rewards/cashback?page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,
      { auth: 'required' },
    ),

  getDiscounts: () =>
    ridesRequest<RideCustomerDiscountSnapshot>('/portal/rewards/discounts', {
      auth: 'required',
    }),

  getDiscountHistory: (page = 1, limit = 20) =>
    ridesRequest<RideCustomerDiscountHistory>(
      `/portal/rewards/discounts/history?page=${encodeURIComponent(String(page))}&limit=${encodeURIComponent(String(limit))}`,
      { auth: 'required' },
    ),

  getReferrals: () =>
    ridesRequest<RideReferralSummary>('/portal/rewards/referrals', {
      auth: 'required',
    }),

  applyReferral: (code: string, idempotencyKey: string) =>
    ridesRequest<RideReferralEvent>('/portal/rewards/referrals/apply', {
      method: 'POST',
      body: { code },
      auth: 'required',
      idempotencyKey,
    }),

  getReferralShare: () =>
    ridesRequest<RideReferralShare>('/portal/rewards/referrals/share', {
      method: 'POST',
      body: {},
      auth: 'required',
    }),

  createShareLink: (rideId: string, idempotencyKey: string) =>
    ridesRequest<RideShareLink>(mutationPath(rideId, 'share-link'), {
      method: 'POST',
      body: {},
      auth: 'required',
      idempotencyKey,
    }),

  rateRide: (rideId: string, body: RideRateRequest, idempotencyKey: string) =>
    ridesRequest<RideActionAck>(mutationPath(rideId, 'rate'), {
      method: 'POST',
      body,
      auth: 'required',
      idempotencyKey,
    }),

  getPublicTracking: (token: string) =>
    ridesRequest<RidePublicTracking>(
      `/public/rides/track/${encodeURIComponent(String(token ?? '').trim())}`,
      { auth: 'none' },
    ),

  pollPublicTrackingEvents: (token: string, lastSeq = 0) =>
    ridesRequest<RideTrackPollResponse>(
      `/public/rides/track/${encodeURIComponent(String(token ?? '').trim())}/events?lastSeq=${Math.max(0, Math.trunc(Number(lastSeq) || 0))}`,
      { auth: 'none' },
    ),

  publicTrackingStreamUrl: (token: string, lastSeq = 0) =>
    `${apiUrl}/public/rides/track/${encodeURIComponent(String(token ?? '').trim())}/stream?lastSeq=${Math.max(0, Math.trunc(Number(lastSeq) || 0))}`,
};
