import { create } from 'zustand';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { api } from '@/lib/api-client';
import { connectSocket } from '@/lib/socket';
import type { PortalTrack } from '@/features/customer-portal/types';
import { clearAccessTokens, getCustomerAccessToken, setCustomerAccessToken } from '@/lib/session-memory';
import { clearAllSessions } from '@/app/store';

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
    const rawIdentity = localStorage.getItem('wh-customer-identity');
    if (!rawIdentity) return null;
    const parsed = JSON.parse(rawIdentity);
    return localStorage.getItem('wh-portal') || parsed.phone || parsed.email || null;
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
      let companyId: string | undefined;
      try {
        const raw = localStorage.getItem('wh-customer-identity');
        if (raw) {
          const parsed = JSON.parse(raw);
          companyId = parsed?.companyId || parsed?.user?.companyId;
        }
      } catch {
        companyId = undefined;
      }
      companyId = companyId || (import.meta.env.VITE_LEAD_COMPANY_ID as string | undefined);
      const authData = await api<{ accessToken: string; refreshToken: string; user: any }>('/auth/login', {
        method: 'POST',
        body: {
          email: input,
          password: password.trim(),
          role: 'CUSTOMER',
          ...(companyId ? { companyId } : {}),
        },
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

      // Access tokens stay volatile; refresh is HttpOnly-cookie based.
      clearAccessTokens();
      setCustomerAccessToken(authData.accessToken);
      localStorage.setItem('wh-customer-identity', JSON.stringify({
        user: authData.user,
        companyId: authData.user?.companyId,
        customerId: authData.user?._id,
        phone: input,
      }));
      try {
        const s = connectSocket(authData.accessToken);
      } catch {
        /* socket optional */
      }

      // 2. Fetch customer portal track snapshot
      const snapshot = await portalApi.track(input, undefined, authData.user?.companyId);
      persist(input);
      set({ phone: input, snapshot, loading: false, error: null });
    } catch (err: unknown) {
      persist(null);
      clearAccessTokens();
      localStorage.removeItem('wh-customer-identity');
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
      let companyId: string | undefined;
      try {
        const raw = localStorage.getItem('wh-customer-identity');
        if (raw) {
          const parsed = JSON.parse(raw);
          companyId = parsed.companyId || parsed.user?.companyId;
        }
      } catch {
        companyId = undefined;
      }
      const snapshot = await portalApi.track(phone, undefined, companyId);
      set({ snapshot, loading: false, error: null });
    } catch (err: unknown) {
      set({ loading: false, error: err instanceof Error ? err.message : 'Refresh failed' });
    }
  },

  logout: () => {
    const token = getCustomerAccessToken();
    // Revoke the shared HttpOnly refresh cookie on the server as well as local
    // state. Otherwise /login revives the CUSTOMER session and bounces back to
    // the portal, and a stale wh-staff-user blocks staff sign-in.
    void api('/auth/logout', {
      method: 'POST',
      body: { allDevices: false },
      token: token || undefined,
    }).catch(() => undefined);
    persist(null);
    clearAccessTokens();
    // Customer and staff sessions share one browser cookie jar. Wipe both
    // session sets so signing out of the portal leaves a clean browser.
    clearAllSessions();
    set({ phone: null, snapshot: null, pendingChangeSession: null, error: null });
  },
}));
