import * as Crypto from 'expo-crypto';

/**
 * Captain-only API client for Kwiqdo.
 * Hard runtime guard: forbids calling customer portal ride endpoints.
 * Supports single-flight 401 token refresh and UUID v4 Idempotency-Key headers.
 */
export const API_BASE =
  process.env.EXPO_PUBLIC_API_URL ?? (__DEV__ ? 'http://localhost:4100/api/v1' : '');

function assertApiBaseConfigured(): void {
  if (!API_BASE) {
    throw new Error('Missing EXPO_PUBLIC_API_URL in production build.');
  }
}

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

/** Structured API error preserving backend error `code`/`reasonCode` for UI mapping. */
export class ApiError extends Error {
  status: number;
  code?: string;
  reasonCode?: string;
  payload?: any;

  constructor(message: string, status: number, payload?: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.payload = payload ?? null;
    const code = payload?.code ?? payload?.error?.code;
    const reasonCode = payload?.reasonCode ?? payload?.error?.reasonCode;
    if (typeof code === 'string' && code.trim()) this.code = code.trim();
    if (typeof reasonCode === 'string' && reasonCode.trim()) this.reasonCode = reasonCode.trim();
  }
}

const FORBIDDEN_NAMESPACE_RE = new RegExp(['\\/', 'portal', '\\/', 'rides'].join(''));

function assertCaptainNamespace(path: string): void {
  if (FORBIDDEN_NAMESPACE_RE.test(path)) {
    throw new Error(
      `Forbidden API namespace in Pilot app: ${path}. Use rider-namespace endpoints instead.`,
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
  assertApiBaseConfigured();
  assertCaptainNamespace(path);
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
    throw new ApiError(message, response.status, payload);
  }
  return payload as T;
}

function xhrUpload(url: string, formData: FormData, token: string | null): Promise<{ ok: boolean; status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.timeout = 60_000;
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.onload = () => {
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        text: xhr.responseText || '',
      });
    };
    xhr.onerror = () => reject(new Error('Network error while uploading file'));
    xhr.ontimeout = () => reject(new Error('Upload timed out'));
    xhr.send(formData as any);
  });
}

export async function uploadFile<T>(path: string, formData: FormData): Promise<T> {
  assertApiBaseConfigured();
  assertCaptainNamespace(path);
  let res = await xhrUpload(`${API_BASE}${path}`, formData, accessToken);

  if (res.status === 401 && refreshHandler) {
    const freshToken = await runSingleFlightRefresh();
    if (freshToken) {
      accessToken = freshToken;
      res = await xhrUpload(`${API_BASE}${path}`, formData, freshToken);
    }
  }

  let payload: any = null;
  try {
    payload = res.text ? JSON.parse(res.text) : null;
  } catch {
    payload = null;
  }
  if (!res.ok) {
    const message = Array.isArray(payload?.message)
      ? payload.message.join(', ')
      : payload?.message || `Upload failed (${res.status})`;
    throw new ApiError(message, res.status, payload);
  }
  return payload as T;
}
