import { create } from 'zustand';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { api } from '@/lib/api-client';
import { disconnectSocket, getSocket } from '@/lib/socket';
import { queryClient } from '@/lib/query-client';
import type { PortalTrack } from '@/features/customer-portal/types';

interface PortalState {
  phone: string | null;
  snapshot: PortalTrack | null;
  error: string | null;
  loading: boolean;
  pendingChangeSession: { accessToken: string; email: string; user: any } | null;
  clearPendingChangeSession: () => void;
  login: (phoneOrEmail: string, password?: string) => Promise<void>;
  refresh: () => Promise<void>;
  logout: () => void;
}

function persist(phone: string | null) {
  if (phone) localStorage.setItem('wh-portal', phone);
  else localStorage.removeItem('wh-portal');
}

function getInitialCustomerPhone(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const rawSession = localStorage.getItem('wh-customer-session');
    if (!rawSession) return null;
    const parsed = JSON.parse(rawSession);
    if (!parsed?.accessToken) return null;
    return localStorage.getItem('wh-portal') || parsed.phone || parsed.user?.phone || parsed.user?.email || null;
  } catch {
    return null;
  }
}

export const usePortalStore = create<PortalState>((set, get) => ({
  phone: getInitialCustomerPhone(),
  snapshot: null,
  error: null,
  loading: false,
  pendingChangeSession: null,

  clearPendingChangeSession: () => {
    set({ pendingChangeSession: null });
  },

  login: async (phoneOrEmail: string, password?: string) => {
    set({ loading: true, error: null });
    const input = phoneOrEmail.trim();
    if (!password || !password.trim()) {
      set({ loading: false, error: 'Password is required to sign in' });
      return;
    }

    try {
      // 1. Strict backend authentication with password check
      const authData = await api<{ accessToken: string; refreshToken: string; user: any }>('/auth/login', {
        method: 'POST',
        body: { email: input, password: password.trim(), role: 'CUSTOMER' },
      });

      if (!authData?.accessToken) {
        throw new Error('Authentication failed. Please check your credentials.');
      }

      // Check if temporary password must be changed before entering portal
      if (authData.user?.mustChangePassword === true || authData.user?.isTemporaryPassword === true) {
        set({
          pendingChangeSession: {
            accessToken: authData.accessToken,
            email: input,
            user: authData.user,
          },
          loading: false,
          error: null,
        });
        return;
      }

      const session = {
        accessToken: authData.accessToken,
        refreshToken: authData.refreshToken,
        user: authData.user,
        companyId: authData.user?.companyId,
        customerId: authData.user?._id,
        phone: input,
      };
      localStorage.setItem('wh-customer-session', JSON.stringify(session));
      try {
        const s = getSocket(authData.accessToken);
        if (!s.connected) s.connect();
      } catch {
        /* socket optional */
      }

      // 2. Fetch customer portal track snapshot
      const snapshot = await portalApi.track(input, undefined, authData.user?.companyId);
      persist(input);
      set({ phone: input, snapshot, loading: false, error: null });
    } catch (err: unknown) {
      persist(null);
      localStorage.removeItem('wh-customer-session');
      set({
        phone: null,
        snapshot: null,
        loading: false,
        error: err instanceof Error ? err.message : 'Invalid mobile/email or password',
      });
    }
  },

  refresh: async () => {
    let { phone } = get();
    if (!phone) {
      phone = getInitialCustomerPhone();
      if (phone) set({ phone });
    }
    if (!phone) return;
    set({ loading: true });
    try {
      // Authenticated refresh: require customer Bearer token; unauthenticated fallback rejected.
      let token: string | undefined;
      let companyId: string | undefined;
      try {
        const raw = localStorage.getItem('wh-customer-session');
        if (raw) {
          const parsed = JSON.parse(raw);
          token = parsed.accessToken;
          companyId = parsed.companyId || parsed.user?.companyId;
        }
      } catch {
        token = undefined;
      }
      if (!token) {
        get().logout();
        return;
      }
      const snapshot = await portalApi.track(phone, undefined, companyId);
      set({ snapshot, loading: false, error: null });
    } catch (err: unknown) {
      set({ loading: false, error: err instanceof Error ? err.message : 'Refresh failed' });
    }
  },

  logout: () => {
    persist(null);
    try {
      queryClient.cancelQueries();
    } catch {
      /* ignore */
    }
    queryClient.clear();
    disconnectSocket();
    localStorage.removeItem('wh-customer-session');
    localStorage.removeItem('wh-portal');
    localStorage.removeItem('wh-session');
    try {
      const doomed: string[] = [];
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
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && prefixes.some((p) => k.startsWith(p))) doomed.push(k);
      }
      for (const k of doomed) localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
    set({ phone: null, snapshot: null, pendingChangeSession: null, error: null });
  },
}));
