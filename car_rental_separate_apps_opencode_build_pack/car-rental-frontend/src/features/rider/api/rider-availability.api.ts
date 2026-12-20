import { apiUrl } from '@/lib/api-client';
import type {
  RiderAvailabilityMeView,
  RiderAvailabilityStateView,
} from '../lib/rider-availability-view';

export interface RiderAvailabilityActionBody {
  geo?: { lat: number; lng: number };
  accuracyM?: number;
  reason?: string;
}

export interface RiderLocationPingBody {
  lat: number;
  lng: number;
  accuracyM: number;
  seq: number;
  ts: string;
  heading?: number;
  speedKph?: number;
  batteryPct?: number;
  jobId?: string;
  platform?: 'pwa' | 'android' | 'ios';
  deviceId?: string;
  appVersion?: string;
  mockLocationFlagged?: boolean;
}

export interface RiderLocationAck {
  accepted: boolean;
  stale?: boolean;
  reasonCode?: string;
  nextPingAfterSec: number;
  seq?: number;
}

export interface RiderAvailabilityErrorPayload {
  code?: string;
  message?: string | string[];
  blockingReasons?: string[];
  blockingDetails?: Array<{ code?: string; message?: string; detail?: Record<string, unknown> }>;
  activeJobId?: string;
  maxAccuracyM?: number;
}

export class RiderApiError extends Error {
  status: number;
  code?: string;
  payload?: RiderAvailabilityErrorPayload;

  constructor(status: number, message: string, code?: string, payload?: RiderAvailabilityErrorPayload) {
    super(message);
    this.name = 'RiderApiError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

function readRiderMessage(payload: RiderAvailabilityErrorPayload | null, fallback: string): string {
  const message = payload?.message;
  if (Array.isArray(message)) return message.filter(Boolean).map(String).join(', ') || fallback;
  if (typeof message === 'string' && message.trim()) return message.trim();
  return fallback;
}

async function riderRequest<T>(
  path: string,
  init: RequestInit,
  token: string,
): Promise<T> {
  const headers: Record<string, string> = {
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    Authorization: `Bearer ${String(token ?? '').trim()}`,
    ...((init.headers as Record<string, string> | undefined) ?? {}),
  };
  let response: Response;
  try {
    response = await fetch(`${apiUrl}${path}`, { ...init, headers });
  } catch {
    throw new RiderApiError(0, 'Cannot reach the rider service. Check your connection and retry.');
  }
  let payload: RiderAvailabilityErrorPayload | T | null = null;
  try {
    payload = (await response.json()) as RiderAvailabilityErrorPayload | T;
  } catch {
    /* empty or non-JSON body */
  }
  if (!response.ok) {
    const body = (payload ?? null) as RiderAvailabilityErrorPayload | null;
    const fallback =
      response.status === 429
        ? 'Too many requests. Please wait a moment and retry.'
        : response.status >= 500
          ? 'The rider service is temporarily unavailable; shift state was not changed.'
          : `Request failed (${response.status})`;
    throw new RiderApiError(
      response.status,
      readRiderMessage(body, fallback),
      body?.code,
      body ?? undefined,
    );
  }
  return payload as T;
}

export function newRiderIdempotencyKey(prefix = 'rider-avail'): string {
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  const random =
    cryptoObj && typeof cryptoObj.randomUUID === 'function'
      ? cryptoObj.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${random}`;
}

/**
 * Rider availability/shift API client (Chunk 5.4). Uses the rider-namespace
 * bearer token supplied by the caller (rider auth UI lands in Chunk 5.10).
 * All shift mutations require a caller-provided Idempotency-Key.
 */
export const riderAvailabilityApi = {
  getMe: (token: string) =>
    riderRequest<RiderAvailabilityMeView>('/rider/me', { method: 'GET' }, token),

  goOnline: (token: string, body: RiderAvailabilityActionBody, idempotencyKey: string) =>
    riderRequest<RiderAvailabilityStateView>(
      '/rider/availability/online',
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
        headers: { 'Idempotency-Key': idempotencyKey },
      },
      token,
    ),

  goOffline: (token: string, body: RiderAvailabilityActionBody, idempotencyKey: string) =>
    riderRequest<RiderAvailabilityStateView>(
      '/rider/availability/offline',
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
        headers: { 'Idempotency-Key': idempotencyKey },
      },
      token,
    ),

  pause: (token: string, body: RiderAvailabilityActionBody, idempotencyKey: string) =>
    riderRequest<RiderAvailabilityStateView>(
      '/rider/availability/pause',
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
        headers: { 'Idempotency-Key': idempotencyKey },
      },
      token,
    ),

  sendLocationPing: (token: string, body: RiderLocationPingBody) =>
    riderRequest<RiderLocationAck>(
      '/rider/location',
      { method: 'POST', body: JSON.stringify(body) },
      token,
    ),
};
