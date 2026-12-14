import { getCustomerAccessToken, getStaffAccessToken, setCustomerAccessToken, setStaffAccessToken } from './session-memory';

function getBackendUrl(): string {
  // Deployment URLs come from configuration only. Same-origin /api/v1 is the
  // safe fallback behind Front Door/NGINX; never hardcode a provider hostname.
  const envUrl = String(
    import.meta.env.VITE_API_URL ||
    import.meta.env.VITE_API_BASE_URL ||
    '/api/v1',
  ).trim();
  return envUrl.replace(/\/+$/, '');
}

const BASE_URL = getBackendUrl();

export class ApiError extends Error {
  status: number;
  code?: string;
  correlationId?: string;
  conflicts?: { resource: string; message: string; bookingId?: string; bookingNumber?: string; status?: string; scheduledAt?: string; trip?: Record<string, string | undefined> }[];
  constructor(
    status: number,
    message: string,
    extra?: { code?: string; correlationId?: string; conflicts?: ApiError['conflicts'] },
  ) {
    super(message);
    this.status = status;
    this.code = extra?.code;
    this.correlationId = extra?.correlationId;
    this.conflicts = extra?.conflicts;
  }
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  /** Auth tokens; defaults to the persisted session */
  token?: string;
}

/** Read the persisted staff/driver/customer session safely with strict namespacing. */
export function readSession(type?: 'staff' | 'customer'): { accessToken?: string; refreshToken?: string } {
  try {
    if (type === 'customer') {
      const accessToken = getCustomerAccessToken();
      return accessToken ? { accessToken } : {};
    }
    if (type === 'staff') {
      const accessToken = getStaffAccessToken();
      return accessToken ? { accessToken } : {};
    }
    // Customer portal keeps its own session until its BFF migration lands.
    const isCustomerRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/customer');
    if (isCustomerRoute) {
      const customerToken = getCustomerAccessToken();
      return customerToken ? { accessToken: customerToken } : {};
    }
    const staffToken = getStaffAccessToken();
    if (staffToken) return { accessToken: staffToken };
    return {};
  } catch {
    return {};
  }
}

interface RefreshResult {
  token: string | null;
  /** True when the failure was connectivity/5xx, i.e. NOT proof the session ended. */
  transient: boolean;
}

let refreshPromise: Promise<RefreshResult> | null = null;

async function tryRefresh(): Promise<RefreshResult> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async (): Promise<RefreshResult> => {
    const isCustomerRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/customer');
    try {
      const res = await fetch(`${BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) {
        // 4xx (except throttling) means the refresh token was rejected → the
        // session is genuinely over. 5xx/429/network are transient and must
        // never sign the user out.
        const sessionEnded = res.status < 500 && res.status !== 429;
        if (sessionEnded) {
          handleSessionExpired();
        }
        return { token: null, transient: !sessionEnded };
      }
      const data = await res.json();
      // Refresh is HttpOnly-cookie based. The new access token lives only in
      // volatile memory; no token is written to browser storage.
      if (isCustomerRoute) setCustomerAccessToken(data.accessToken);
      else setStaffAccessToken(data.accessToken);

      // Re-sync permissions from the refreshed access token cache.
      try {
        const payload = JSON.parse(atob(data.accessToken.split('.')[1] ?? ''));
        if (Array.isArray(payload.permissions) && !isCustomerRoute) {
          localStorage.setItem('wh-staff-perms', JSON.stringify(payload.permissions));
        }
      } catch {
        /* ignore */
      }

      window.dispatchEvent(new Event('wh-session-refresh'));
      return { token: data.accessToken as string, transient: false };
    } catch {
      return { token: null, transient: true };
    }
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

/**
 * Refresh token rejected (expired, revoked, rotated).
 *
 * This only signals the app; the SessionEndOverlay shows a short notice and the
 * full tenant isolation clear runs after it. Transient failures (network, 5xx,
 * rate limiting) must never reach here — they leave the session intact.
 */
export function handleSessionExpired() {
  try {
    window.dispatchEvent(new Event('wh-session-expired'));
  } catch {
    /* ignore */
  }
}

/**
 * Typed API client. All feature code goes through here —
 * no scattered fetch calls in components.
 */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, token, headers, ...init } = options;
  const csrf = (() => {
    try {
      return document.cookie.split(';').map((p) => p.trim()).find((p) => p.startsWith('wh_csrf='))?.split('=').slice(1).join('=') || '';
    } catch {
      return '';
    }
  })();
  const doFetch = async (accessToken?: string) => {
    const res = await fetch(`${BASE_URL}${path}`, {
      ...init,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...(csrf ? { 'x-csrf-token': decodeURIComponent(csrf) } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: init.signal,
    });
    return res;
  };

  const onCustomerRoute =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/customer');
  const customerCaasEndpoint =
    path.startsWith('/subscriptions/plans') ||
    path.startsWith('/subscriptions/my-subscription') ||
    path.startsWith('/subscriptions/agreement') ||
    path.startsWith('/subscriptions/esign') ||
    path.startsWith('/subscriptions/subscribe') ||
    path.startsWith('/subscriptions/request-swap') ||
    path.startsWith('/subscriptions/request-return') ||
    path.startsWith('/subscriptions/submit-payment');
  const isCustomerEndpoint =
    path.startsWith('/portal') ||
    path.startsWith('/customer') ||
    (onCustomerRoute && (customerCaasEndpoint || path.startsWith('/realtime')));
  const session = readSession(isCustomerEndpoint ? 'customer' : 'staff');
  const currentToken = token ?? session.accessToken;

  let res = await doFetch(currentToken);

  // single transparent refresh on 401
  if (res.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    const fresh = await tryRefresh();
    if (fresh.token) {
      res = await doFetch(fresh.token);
    } else if (fresh.transient) {
      // The token may still be valid; we just could not reach the server.
      // Surface this as a retryable network error instead of a 401 so nothing
      // mistakes it for an expired session and signs the user out.
      throw new ApiError(0, 'Cannot reach the server. You are still signed in — please retry.');
    }
  }

  if (res.status === 204) return undefined as T;
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    throw new ApiError(res.status, `Request failed (${res.status})`);
  }
  if (!res.ok) {
    const message = Array.isArray(data?.message) ? data.message.join(', ') : (data?.message ?? 'Request failed');
    throw new ApiError(res.status, message, { code: data?.code, correlationId: data?.correlationId, conflicts: data?.conflicts });
  }
  return data as T;
}

api.get = async function <T = any>(path: string, options?: RequestOptions) {
  const res = await api<T>(path, { ...options, method: 'GET' });
  return { data: res };
};

api.post = async function <T = any>(path: string, body?: unknown, options?: RequestOptions) {
  const res = await api<T>(path, { ...options, method: 'POST', body });
  return { data: res };
};

api.patch = async function <T = any>(path: string, body?: unknown, options?: RequestOptions) {
  const res = await api<T>(path, { ...options, method: 'PATCH', body });
  return { data: res };
};

api.delete = async function <T = any>(path: string, options?: RequestOptions) {
  const res = await api<T>(path, { ...options, method: 'DELETE' });
  return { data: res };
};

export const apiUrl = BASE_URL;


