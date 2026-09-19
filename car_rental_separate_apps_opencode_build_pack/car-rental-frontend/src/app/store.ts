import { create as createStore } from 'zustand';
import { api } from '@/lib/api-client';
import { disconnectSocket, getSocket } from '@/lib/socket';
import { permissionsFromToken } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { queryClient } from '@/lib/query-client';

export interface SessionUser {
  _id: string;
  name: string;
  email: string;
  phone?: string;
  companyId: string;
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
  refreshToken: string;
}

interface AuthState {
  user: SessionUser | null;
  permissions: string[];
  hydrated: boolean;
  login: (email: string, password: string) => Promise<void>;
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
  'driver_onboarded_',
  'wh-driver-',
  'wh-admin-',
  'wh-vehicle-',
  'wh-contract-',
] as const;

/** Full tenant/session isolation: wipe every persisted session key, cancel in-flight queries, drop socket, reset branch store, delete IndexedDB. */
export function clearAllSessions() {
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
  // NOTE: We no longer nuke IndexedDB (CarRentalHandoverDB) on logout.
  // Handover media (videos, photos) is tenant-namespaced in handover-db.ts,
  // so data won't leak across sessions. This preserves uploaded videos/photos
  // across logout/login cycles.
}

function persist(session: Session | null, user?: SessionUser | null, permissions?: string[]) {
  if (session) {
    sessionStorage.setItem('wh-staff-session', JSON.stringify(session));
    localStorage.setItem('wh-staff-session', JSON.stringify(session));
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
  try {
    const rawSession = sessionStorage.getItem('wh-staff-session');
    if (rawSession) {
      return JSON.parse(rawSession) as Session;
    }
    const rawLocal = localStorage.getItem('wh-staff-session');
    if (rawLocal) {
      const parsed = JSON.parse(rawLocal) as Session;
      sessionStorage.setItem('wh-staff-session', rawLocal);
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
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
    const s = getSocket(token);
    if (!s.connected) s.connect();
  } catch {
    /* realtime is optional */
  }
}

export const useAuthStore = createStore<AuthState>((set, get) => ({
  user: null,
  permissions: [],
  hydrated: false,

  setSession: (session, user, permissions) => {
    try {
      queryClient.cancelQueries();
    } catch {
      /* ignore */
    }
    queryClient.clear();
    persist(session, user, permissions);
    set({ user, permissions, hydrated: true });
    connectRealtime(session.accessToken);
    if (user) {
      useBranchStore.getState().syncWithServerUser(user);
    }
  },

  clear: () => {
    clearAllSessions();
    set({ user: null, permissions: [], hydrated: true });
  },

  login: async (email, password) => {
    const data = await api<{ user: SessionUser; permissions: string[]; accessToken: string; refreshToken: string }>(
      '/auth/login',
      { method: 'POST', body: { email, password } },
    );
    get().setSession(
      { accessToken: data.accessToken, refreshToken: data.refreshToken },
      data.user,
      data.permissions,
    );
  },

  logout: async (allDevices = false) => {
    const session = readPersistedSession();
    try {
      if (session?.accessToken) {
        await api('/auth/logout', {
          method: 'POST',
          body: { refreshToken: session.refreshToken, allDevices },
          token: session.accessToken,
        });
      }
    } catch {
      /* logout locally regardless */
    }
    get().clear();
  },

  hydrate: async () => {
    // Do NOT trust cache alone: show nothing as hydrated until /auth/me (or refresh) validates.
    const cached = readCachedUser();
    const session = readPersistedSession();

    if (!session?.accessToken) {
      set({ user: null, permissions: [], hydrated: true });
      return;
    }

    // 2. Validate token & fetch fresh user info asynchronously
    try {
      const me = await api<SessionUser>('/auth/me', { token: session.accessToken });
      const perms = permissionsFromToken(session.accessToken);
      persist(session, me, perms);
      set({ user: me, permissions: perms, hydrated: true });
      if (me) {
        useBranchStore.getState().syncWithServerUser(me);
      }
      connectRealtime(session.accessToken);
    } catch (err) {
      // 3. Token expired or invalid -> Try silent refresh via refreshToken before giving up
      if (session.refreshToken) {
        try {
          const refreshed = await api<{ accessToken: string; refreshToken: string; user?: SessionUser }>(
            '/auth/refresh',
            { method: 'POST', body: { refreshToken: session.refreshToken } },
          );
          const newSession = {
            accessToken: refreshed.accessToken,
            refreshToken: refreshed.refreshToken || session.refreshToken,
          };
          const me = refreshed.user || (await api<SessionUser>('/auth/me', { token: newSession.accessToken }));
          const perms = permissionsFromToken(newSession.accessToken);
          persist(newSession, me, perms);
          set({ user: me, permissions: perms, hydrated: true });
          if (me) {
            useBranchStore.getState().syncWithServerUser(me);
          }
          connectRealtime(newSession.accessToken);
          return;
        } catch {
          /* Refresh failed */
        }
      }

      // Transient failure with a cached session: revalidate in background, never trust stale perms.
      if (cached.user) {
        set({ user: cached.user, permissions: [], hydrated: false });
        try {
          const me = await api<SessionUser>('/auth/me', { token: session.accessToken });
          const perms = permissionsFromToken(session.accessToken);
          persist(session, me, perms);
          set({ user: me, permissions: perms, hydrated: true });
          if (me) {
            useBranchStore.getState().syncWithServerUser(me);
          }
          connectRealtime(session.accessToken);
        } catch {
          get().clear();
        }
      } else {
        get().clear();
      }
    }
  },
}));
