import { create as createStore } from 'zustand';
import { api, ApiError } from '@/lib/api-client';
import { connectSocket, disconnectSocket } from '@/lib/socket';
import { permissionsFromToken } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { queryClient } from '@/lib/query-client';
import { clearAllHandoverMedia } from '@/shared/lib/handover-db';
import { clearEntitlementCache } from '@/app/entitlements-cache';
import { clearOfflineQueue } from '@/shared/lib/offline-queue';
import { clearAccessTokens, getStaffAccessToken, setCustomerAccessToken, setStaffAccessToken } from '@/lib/session-memory';
import { endSessionSafely, clearSessionEndMarker, sessionEndedRecently } from '@/app/session-end';
import { disableDeviceNotifications } from '@/shared/lib/push-notifications';

/** Only a rejected token ends a session. Server 5xx / offline / 429 do not. */
function isAuthFailure(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 401 || err.status === 403);
}

/** A 4xx (other than throttling) from /auth/refresh means no usable session. */
function isRefreshRejection(err: unknown): boolean {
  return err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 429;
}

export interface SessionUser {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  companyId: string;
  companyName?: string;
  activeCompanyId?: string;
  tenantStatus?: string;
  workspaces?: WorkspaceOption[];
  status: string;
  role?: string;
  roleIds?: string[];
  branchIds?: string[];
  allBranches?: boolean;
  activeBranchId?: string;
  mustChangePassword?: boolean;
  isTemporaryPassword?: boolean;
  isDriver?: boolean;
  isPlatformSuperAdmin?: boolean;
  tenant?: any;
}

interface Session {
  accessToken: string;
  refreshToken?: string;
}

export interface WorkspaceOption {
  companyId: string;
  name: string;
  status?: string;
  roleIds?: string[];
  branchIds?: string[];
  allBranches?: boolean;
  isOwner?: boolean;
}

export interface LoginResult {
  requiresWorkspaceSelection?: boolean;
  requiresMfa?: boolean;
  workspaces?: WorkspaceOption[];
}

interface AuthState {
  user: SessionUser | null;
  permissions: string[];
  hydrated: boolean;
  login: (email: string, password: string, companyId?: string, mfaToken?: string) => Promise<LoginResult>;
  switchWorkspace: (companyId: string) => Promise<void>;
  logout: (allDevices?: boolean) => Promise<void>;
  hydrate: () => Promise<void>;
  setSession: (session: Session, user: SessionUser, permissions: string[]) => void;
  clear: () => void;
}

const SESSION_KEYS = [
  'wh-staff-session',
  'wh-staff-user',
  'wh-staff-perms',
  'wh-customer-session',
  'wh-customer-identity',
  'wh-session',
  'wh-portal',
  'wh-active-branch',
  'wh-driver-profile',
  'wh-admin-profile',
  'wh-custom-created-bookings',
  'wh-booking-draft',
] as const;

const SESSION_KEY_PREFIXES = [
  'wh-profile-',
  'wh-esign-',
  'wh-master-esign-',
  'wh-handover-',
  'wh-booking-',
  'wh-custom-',
  'wh-cust-',
  'driver_onboarded_',
  'wh-driver-',
  'wh-admin-',
  'wh-vehicle-',
  'wh-contract-',
  'wh-rides-offline-',
] as const;

/** Full tenant/session isolation: wipe every persisted session key, cancel in-flight queries, drop socket, reset branch store, delete IndexedDB. */
export function clearAllSessions() {
  clearEntitlementCache();
  try {
    queryClient.cancelQueries();
  } catch {
    /* ignore */
  }
  queryClient.clear();
  disconnectSocket();
  try {
    useBranchStore.getState().reset();
  } catch {
    /* ignore */
  }
  try {
    for (const k of SESSION_KEYS) {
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
    const doomedLocal: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && SESSION_KEY_PREFIXES.some((p) => k.startsWith(p))) doomedLocal.push(k);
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
      if (k && SESSION_KEY_PREFIXES.some((p) => k.startsWith(p))) doomedSession.push(k);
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
  // Shared-desk privacy: purge cached KYC/handover evidence on logout. The
  // durable copy remains on the server and reloads through authenticated APIs.
  void clearAllHandoverMedia();
  void clearOfflineQueue();
  // Shared-desk privacy: the browser push endpoint must not keep receiving
  // notifications for the account that just signed out.
  void disableDeviceNotifications().catch(() => undefined);
}

function persist(session: Session | null, user?: SessionUser | null, permissions?: string[]) {
  if (session) {
    // Access and refresh tokens are never stored. Tokens live in volatile
    // memory and are restored through the HttpOnly refresh cookie.
    if (user) {
      localStorage.setItem('wh-staff-user', JSON.stringify(user));
    }
    if (permissions) {
      localStorage.setItem('wh-staff-perms', JSON.stringify(permissions));
    }
  } else {
    sessionStorage.removeItem('wh-staff-session');
    localStorage.removeItem('wh-staff-session');
    localStorage.removeItem('wh-staff-user');
    localStorage.removeItem('wh-staff-perms');
  }
}

export function readPersistedSession(): Session | null {
  const accessToken = getStaffAccessToken();
  return accessToken ? { accessToken } : null;
}

function readCachedUser(): { user: SessionUser | null; permissions: string[] } {
  try {
    const rawUser = localStorage.getItem('wh-staff-user');
    const rawPerms = localStorage.getItem('wh-staff-perms');
    const user = rawUser ? JSON.parse(rawUser) : null;
    const permissions = rawPerms ? JSON.parse(rawPerms) : [];
    return { user, permissions };
  } catch {
    return { user: null, permissions: [] };
  }
}

function connectRealtime(token: string) {
  try {
    connectSocket(token);
  } catch {
    /* realtime is optional */
  }
}

export const useAuthStore = createStore<AuthState>((set, get) => ({
  user: null,
  permissions: [],
  hydrated: false,

  setSession: (session, user, permissions) => {
    clearSessionEndMarker();
    clearEntitlementCache();
    try {
      queryClient.cancelQueries();
    } catch {
      /* ignore */
    }
    queryClient.clear();
    setStaffAccessToken(session.accessToken);
    persist(session, user, permissions);
    set({ user, permissions, hydrated: true });
    connectRealtime(session.accessToken);
    if (user) {
      useBranchStore.getState().syncWithServerUser(user);
    }
  },

  clear: () => {
    clearAllSessions();
    clearAccessTokens();
    set({ user: null, permissions: [], hydrated: true });
  },

  login: async (email, password, companyId, mfaToken) => {
    const data = await api<{
      user: SessionUser;
      permissions: string[];
      accessToken: string;
      refreshToken: string;
      workspaces?: WorkspaceOption[];
      activeCompanyId?: string;
      requiresWorkspaceSelection?: boolean;
      requiresMfa?: boolean;
    }>(
      '/auth/login',
      { method: 'POST', body: { email, password, companyId, mfaToken } },
    );
    if (data.requiresMfa) {
      return { requiresMfa: true };
    }
    if (data.requiresWorkspaceSelection) {
      return { requiresWorkspaceSelection: true, workspaces: data.workspaces ?? [] };
    }
    const user = {
      ...data.user,
      workspaces: data.workspaces ?? data.user?.workspaces,
      activeCompanyId: data.activeCompanyId ?? data.user?.companyId,
    };
    get().setSession(
      { accessToken: data.accessToken, refreshToken: data.refreshToken },
      user,
      data.permissions,
    );
    return { requiresWorkspaceSelection: false, workspaces: user.workspaces };
  },

  switchWorkspace: async (companyId) => {
    const session = readPersistedSession();
    const data = await api<{
      user: SessionUser;
      permissions: string[];
      accessToken: string;
      refreshToken: string;
      workspaces?: WorkspaceOption[];
    }>('/auth/switch-workspace', {
      method: 'POST',
      body: { companyId },
      token: session?.accessToken,
    });
    const user = {
      ...data.user,
      workspaces: data.workspaces ?? data.user?.workspaces,
      activeCompanyId: data.user?.companyId,
    };
    get().setSession(
      { accessToken: data.accessToken, refreshToken: data.refreshToken },
      user,
      data.permissions,
    );
    window.location.assign('/admin/dashboard');
  },

  logout: async (allDevices = false) => {
    const session = readPersistedSession();
    // Revoke server-side in the background; local teardown runs after the
    // 2-second sign-out notice so the user always sees what happened.
    void api('/auth/logout', {
      method: 'POST',
      body: { allDevices },
      token: session?.accessToken,
    }).catch(() => undefined);
    await endSessionSafely('signed-out');
  },

  hydrate: async () => {
    // Do NOT trust cache alone. Restore the access token from the HttpOnly
    // refresh cookie, then validate the identity through /auth/me.
    if (sessionEndedRecently()) {
      // We just signed out on purpose; don't revive from a lingering cookie.
      set({ user: null, permissions: [], hydrated: true });
      return;
    }
    const cached = readCachedUser();
    let session = readPersistedSession();
    let accessToken = session?.accessToken;
    const hadSession = Boolean(accessToken || cached.user);

    if (!accessToken) {
      try {
        const refreshed = await api<{ accessToken: string; user?: SessionUser }>('/auth/refresh', {
          method: 'POST',
          body: {},
        });
        accessToken = refreshed.accessToken;
        // The HttpOnly refresh cookie is shared by staff and customer sessions;
        // on customer routes keep the restored token in the customer namespace
        // so the portal API/bell can use it after a hard reload.
        const isCustomerRoute = typeof window !== 'undefined' && window.location.pathname.startsWith('/customer');
        if (isCustomerRoute) {
          setCustomerAccessToken(accessToken);
          window.dispatchEvent(new Event('wh-session-refresh'));
        } else {
          setStaffAccessToken(accessToken);
        }
        session = { accessToken };
      } catch (err) {
        // A rejected refresh token means the session is really over. Anything
        // else (5xx, offline, CORS, throttling) is transient: keep the cached
        // identity so the user stays inside the app and can retry.
        if (hadSession && isRefreshRejection(err)) {
          set({ hydrated: true });
          void endSessionSafely('expired');
          return;
        }
        if (cached.user) {
          set({ user: cached.user, permissions: cached.permissions, hydrated: true });
          return;
        }
        set({ user: null, permissions: [], hydrated: true });
        return;
      }
    }

    if (!accessToken) {
      set({ user: null, permissions: [], hydrated: true });
      return;
    }

    try {
      const me = await api<SessionUser>('/auth/me');
      const perms = permissionsFromToken(accessToken);
      persist(session, me, perms);
      set({ user: me, permissions: perms, hydrated: true });
      if (me) {
        useBranchStore.getState().syncWithServerUser(me);
      }
      connectRealtime(accessToken);
    } catch (err) {
      if (isAuthFailure(err)) {
        set({ hydrated: true });
        void endSessionSafely('expired');
        return;
      }
      // Transient server/network failure: never throw the user out of a
      // workspace they are already signed into.
      if (cached.user) {
        set({ user: cached.user, permissions: cached.permissions, hydrated: true });
        return;
      }
      set({ user: null, permissions: [], hydrated: true });
    }
  },
}));
