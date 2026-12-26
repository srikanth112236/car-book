import * as Crypto from 'expo-crypto';

/**
 * Customer-only API client for Kwiqdo.
 * Hard runtime guard: forbids calling `/rider/rides/*` (driver-only namespace).
 * Supports single-flight 401 token refresh and UUID v4 Idempotency-Key headers.
 */
export const API_BASE =
  process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4100/api/v1';

export const DEFAULT_COMPANY_ID =
  process.env.EXPO_PUBLIC_COMPANY_ID ?? 'company_default';

let accessToken: string | null = null;
let refreshHandler: (() => Promise<string | null>) | null = null;
let inflightRefresh: Promise<string | null> | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function setTokenRefreshHandler(handler: (() => Promise<string | null>) | null) {
  refreshHandler = handler;
}

export function newIdempotencyKey(): string {
  return Crypto.randomUUID();
}

export type ApiInit = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  idempotencyKey?: string;
  skipAuthRefresh?: boolean;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 12_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

const FORBIDDEN_NAMESPACE_RE = new RegExp(['\\/', 'rider', '\\/', 'rides'].join(''));

function assertCustomerNamespace(path: string): void {
  if (FORBIDDEN_NAMESPACE_RE.test(path)) {
    throw new Error(
      `Forbidden API namespace in Customer app: ${path}. Use customer portal endpoints instead.`,
    );
  }
}

async function runSingleFlightRefresh(): Promise<string | null> {
  if (!refreshHandler) return null;
  if (!inflightRefresh) {
    inflightRefresh = refreshHandler().finally(() => {
      inflightRefresh = null;
    });
  }
  return inflightRefresh;
}

export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  assertCustomerNamespace(path);
  const method = init.method ?? 'GET';
  const headers: Record<string, string> = {
    ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    ...(init.idempotencyKey
      ? { 'Idempotency-Key': init.idempotencyKey }
      : method !== 'GET'
        ? { 'Idempotency-Key': newIdempotencyKey() }
        : {}),
  };

  const timeoutMs = init.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let response = await fetchWithTimeout(
    `${API_BASE}${path}`,
    {
      method,
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    },
    timeoutMs,
  );

  if (response.status === 401 && !init.skipAuthRefresh && refreshHandler) {
    const freshToken = await runSingleFlightRefresh();
    if (freshToken) {
      accessToken = freshToken;
      response = await fetchWithTimeout(
        `${API_BASE}${path}`,
        {
          method,
          headers: { ...headers, Authorization: `Bearer ${freshToken}` },
          body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        },
        timeoutMs,
      );
    }
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = Array.isArray(payload?.message)
      ? payload.message.join(', ')
      : payload?.message || `Request failed (${response.status})`;
    throw new Error(message);
  }
  return payload as T;
}
