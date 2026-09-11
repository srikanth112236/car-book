function getBackendUrl(): string {
  const envUrl = import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL || 'https://car-rental-backend-2fat.onrender.com/api/v1';
  let cleanUrl = envUrl.trim();
  if (cleanUrl.includes('car-rental-backend.onrender.com')) {
    cleanUrl = cleanUrl.replace('car-rental-backend.onrender.com', 'car-rental-backend-2fat.onrender.com');
  }
  return cleanUrl;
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
      const rawCustomer = localStorage.getItem('wh-customer-session');
      if (rawCustomer) return JSON.parse(rawCustomer);
    }
    if (type === 'staff') {
      const rawStaff = sessionStorage.getItem('wh-staff-session') || localStorage.getItem('wh-staff-session');
      if (rawStaff) return JSON.parse(rawStaff);
    }
    // Auto-detect based on current URL path
    const isCustomerRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/customer');
    if (isCustomerRoute) {
      const rawCustomer = localStorage.getItem('wh-customer-session');
      if (rawCustomer) return JSON.parse(rawCustomer);
    }
    const rawStaff = sessionStorage.getItem('wh-staff-session') || localStorage.getItem('wh-staff-session');
    if (rawStaff) return JSON.parse(rawStaff);

    const rawFallback = localStorage.getItem('wh-customer-session');
    if (rawFallback) return JSON.parse(rawFallback);

    return {};
  } catch {
    return {};
  }
}

let refreshPromise: Promise<string | null> | null = null;

async function tryRefresh(): Promise<string | null> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    const isCustomerRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/customer');
    const session = readSession(isCustomerRoute ? 'customer' : 'staff');
    const { refreshToken } = session;
    if (!refreshToken) {
      return null;
    }
    try {
      const res = await fetch(`${BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          handleSessionExpired();
        }
        return null;
      }
      const data = await res.json();
      const storageKey = isCustomerRoute ? 'wh-customer-session' : 'wh-staff-session';
      const newSession = { ...session, accessToken: data.accessToken, refreshToken: data.refreshToken || refreshToken };
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(newSession));
        localStorage.setItem(storageKey, JSON.stringify(newSession));
      } catch {
        /* ignore */
      }

      // L5: Re-sync permissions from the refreshed access token into localStorage
      try {
        const payload = JSON.parse(atob(data.accessToken.split('.')[1] ?? ''));
        if (Array.isArray(payload.permissions)) {
          localStorage.setItem('wh-staff-perms', JSON.stringify(payload.permissions));
        }
      } catch {
        /* ignore */
      }

      window.dispatchEvent(new Event('wh-session-refresh'));
      return data.accessToken as string;
    } catch {
      return null;
    }
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

/**
 * Refresh token rejected (expired, revoked, rotated) — full tenant isolation clear.
 */
export function handleSessionExpired() {
  try {
    // Lazy import to avoid a hard cycle with the query client / socket / store modules.
    void import('./query-client').then((m) => {
      try {
        m.queryClient.cancelQueries();
      } catch {
        /* ignore */
      }
      m.queryClient.clear();
    }).catch(() => undefined);
  } catch {
    /* ignore */
  }
  try {
    void import('./socket').then((m) => {
      try {
        m.disconnectSocket();
      } catch {
        /* ignore */
      }
    }).catch(() => undefined);
  } catch {
    /* ignore */
  }
  try {
    void import('../app/branch-store').then((m) => {
      try {
        m.useBranchStore.getState().reset();
      } catch {
        /* ignore */
      }
    }).catch(() => undefined);
  } catch {
    /* ignore */
  }
  try {
    const keys = [
      'wh-staff-session',
      'wh-staff-user',
      'wh-staff-perms',
      'wh-customer-session',
      'wh-session',
      'wh-portal',
      'wh-active-branch',
      'wh-driver-profile',
      'wh-admin-profile',
      'wh-custom-created-bookings',
      'wh-booking-draft',
    ];
    for (const k of keys) {
      try {
        sessionStorage.removeItem(k);
      } catch {
        /* ignore */
      }
      try {
        localStorage.removeItem(k);
      } catch {
        /* ignore */
      }
    }
    const prefixes = [
      'wh-profile-',
      'wh-esign-',
      'wh-master-esign-',
      'wh-handover-',
      'wh-booking-',
      'wh-custom-',
      'driver_onboarded_',
      'wh-driver-',
      'wh-admin-',
      'wh-vehicle-',
      'wh-contract-',
    ];
    const doomedLocal: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && prefixes.some((p) => k.startsWith(p))) doomedLocal.push(k);
    }
    for (const k of doomedLocal) {
      try {
        localStorage.removeItem(k);
      } catch {
        /* ignore */
      }
    }
    const doomedSession: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && prefixes.some((p) => k.startsWith(p))) doomedSession.push(k);
    }
    for (const k of doomedSession) {
      try {
        sessionStorage.removeItem(k);
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* storage unavailable */
  }
  try {
    if (typeof window !== 'undefined' && (window as any).indexedDB?.deleteDatabase) {
      (window as any).indexedDB.deleteDatabase('CarRentalHandoverDB');
    }
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event('wh-session-expired'));
}

/**
 * Typed API client. All feature code goes through here —
 * no scattered fetch calls in components.
 */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, token, headers, ...init } = options;
  const doFetch = async (accessToken?: string) => {
    const res = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: init.signal,
    });
    return res;
  };

  const isCustomerEndpoint = path.startsWith('/portal') || path.startsWith('/customer');
  const session = readSession(isCustomerEndpoint ? 'customer' : 'staff');
  const currentToken = token ?? session.accessToken;

  let res = await doFetch(currentToken);

  // single transparent refresh on 401
  if (res.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
    const fresh = await tryRefresh();
    if (fresh) {
      res = await doFetch(fresh);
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


