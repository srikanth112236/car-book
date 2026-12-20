import { expect, type APIRequestContext } from '@playwright/test';

export const API_BASE = process.env.E2E_API_URL ?? 'http://localhost:4100/api/v1';
export const PUBLIC_API_KEY = process.env.E2E_PUBLIC_API_KEY ?? 'dev-public-lead-key-change-me';
export const COMPANY_ID = 'comp_demo_seed01';

export type Role =
  | 'platform'
  | 'tenant'
  | 'branch'
  | 'fleet'
  | 'sales'
  | 'accountant'
  | 'booking'
  | 'dispatcher'
  | 'driver'
  | 'support'
  | 'partner'
  | 'billing'
  | 'customer'
  | 'vendor';

export const CREDENTIALS: Record<Role, { email: string; password: string }> = {
  platform: { email: 'rahul.sharma@vedasynk.com', password: 'VedaPlatform#2026!' },
  tenant: { email: 'demo@gmail.com', password: 'VedaOwner#2026!' },
  branch: { email: 'branch.manager@demo.local', password: 'VedaBranch#2026!' },
  fleet: { email: 'fleet.manager@demo.local', password: 'VedaFleet#2026!' },
  sales: { email: 'sales1@gmail.com', password: 'VedaSales#2026!' },
  accountant: { email: 'accountant@demo.local', password: 'VedaFinance#2026!' },
  booking: { email: 'booking.agent@demo.local', password: 'VedaBooking#2026!' },
  dispatcher: { email: 'dispatch@demo.local', password: 'VedaDispatch#2026!' },
  driver: { email: 'driver1@demo.local', password: 'VedaDriver#2026!' },
  support: { email: 'priya.v@vedasynk.com', password: 'VedaSupport#2026!' },
  partner: { email: 'amit.patel@partner.com', password: 'VedaPartner#2026!' },
  billing: { email: 'finance@vedasynk.com', password: 'VedaBilling#2026!' },
  customer: { email: 'srikanth@gmail.com', password: 'VedaCustomer#2026!' },
  vendor: { email: 'vendor@demo.local', password: 'VedaVendor#2026!' },
};

export interface Session {
  token: string;
  refreshToken: string;
  user: any;
  permissions: string[];
}

const sessionCache = new Map<Role, Session>();

const SESSION_CACHE_EXPIRY_BUFFER_MS = 60_000;

function tokenExpiresAt(token: string): number | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const normalized = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    return typeof payload?.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

function cachedSessionIsFresh(session: Session): boolean {
  const expiresAt = tokenExpiresAt(session.token);
  if (expiresAt === null) return false;
  return expiresAt - Date.now() > SESSION_CACHE_EXPIRY_BUFFER_MS;
}

export async function loginAs(api: APIRequestContext, role: Role): Promise<Session> {
  const cached = sessionCache.get(role);
  if (cached && cachedSessionIsFresh(cached)) return cached;
  if (cached) sessionCache.delete(role);
  const credentials = CREDENTIALS[role];
  let res = await api.post(`${API_BASE}/auth/login`, { data: credentials });
  if (!res.ok()) {
    throw new Error(`Login failed for ${role} (${res.status()}): ${await res.text()}`);
  }
  let body = await res.json();
  if (body.requiresWorkspaceSelection) {
    // Identities seeded in multiple workspaces (e.g. sales) return a picker;
    // continue into the demo tenant these suites assert against.
    res = await api.post(`${API_BASE}/auth/login`, { data: { ...credentials, companyId: COMPANY_ID } });
    if (!res.ok()) {
      throw new Error(`Login failed for ${role} (${res.status()}): ${await res.text()}`);
    }
    body = await res.json();
  }
  const session = {
    token: body.accessToken,
    refreshToken: body.refreshToken,
    user: body.user,
    permissions: body.permissions ?? [],
  };
  sessionCache.set(role, session);
  return session;
}

export function clearSessionCache() {
  sessionCache.clear();
}

export function auth(token?: string) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function apiGet(
  api: APIRequestContext,
  token: string | undefined,
  path: string,
  extraHeaders: Record<string, string> = {},
) {
  let res = await api.get(`${API_BASE}${path}`, { headers: { ...auth(token), ...extraHeaders }, timeout: 60_000 });
  if (res.status() === 429) {
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    res = await api.get(`${API_BASE}${path}`, { headers: { ...auth(token), ...extraHeaders }, timeout: 60_000 });
  }
  const body = await res.json().catch(() => null);
  return { status: res.status(), body };
}

export async function apiPost(
  api: APIRequestContext,
  token: string | undefined,
  path: string,
  data: unknown,
  extraHeaders: Record<string, string> = {},
) {
  let res = await api.post(`${API_BASE}${path}`, {
    headers: { ...auth(token), ...extraHeaders },
    data: data as any,
    timeout: 60_000,
  });
  if (res.status() === 429) {
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    res = await api.post(`${API_BASE}${path}`, {
      headers: { ...auth(token), ...extraHeaders },
      data: data as any,
      timeout: 60_000,
    });
  }
  const body = await res.json().catch(() => null);
  return { status: res.status(), body };
}

export async function apiPatch(
  api: APIRequestContext,
  token: string | undefined,
  path: string,
  data: unknown,
  extraHeaders: Record<string, string> = {},
) {
  const res = await api.patch(`${API_BASE}${path}`, {
    headers: { ...auth(token), ...extraHeaders },
    data: data as any,
    timeout: 60_000,
  });
  const body = await res.json().catch(() => null);
  return { status: res.status(), body };
}

export async function apiPut(
  api: APIRequestContext,
  token: string | undefined,
  path: string,
  data: unknown,
  extraHeaders: Record<string, string> = {},
) {
  const res = await api.put(`${API_BASE}${path}`, {
    headers: { ...auth(token), ...extraHeaders },
    data: data as any,
    timeout: 60_000,
  });
  const body = await res.json().catch(() => null);
  return { status: res.status(), body };
}

export async function apiDelete(
  api: APIRequestContext,
  token: string | undefined,
  path: string,
  extraHeaders: Record<string, string> = {},
) {
  const res = await api.delete(`${API_BASE}${path}`, { headers: { ...auth(token), ...extraHeaders }, timeout: 60_000 });
  const body = await res.json().catch(() => null);
  return { status: res.status(), body };
}

export async function expectOk(result: { status: number; body: any }, label: string) {
  expect(result.status, `${label} status: ${JSON.stringify(result.body)?.slice(0, 400)}`).toBeLessThan(400);
}

export function uniqueToken(prefix = 'e2e') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function randomPhone() {
  return `9${Math.floor(100000000 + Math.random() * 900000000)}`;
}

export async function getSwagger(api: APIRequestContext) {
  const res = await api.get('http://localhost:4100/api/docs-json');
  expect(res.status()).toBe(200);
  return res.json();
}
