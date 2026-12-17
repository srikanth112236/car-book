import { create } from 'zustand';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { api } from '@/lib/api-client';
import { connectSocket } from '@/lib/socket';
import type { PortalTrack } from '@/features/customer-portal/types';
import { clearAccessTokens, getCustomerAccessToken, setCustomerAccessToken } from '@/lib/session-memory';
import { clearAllSessions } from '@/app/store';

export interface PortalWorkspaceOption {
  companyId: string;
  name?: string;
  slug?: string;
  status?: string;
}

interface PortalState {
  phone: string | null;
  snapshot: PortalTrack | null;
  error: string | null;
  loading: boolean;
  pendingChangeSession: { accessToken: string; email: string; user: any } | null;
  clearPendingChangeSession: () => void;
  /** Workspaces to choose from when the email exists in more than one tenant. */
  pendingWorkspaces: PortalWorkspaceOption[] | null;
  pendingWorkspacePrompt: string | null;
  cancelWorkspaceSelection: () => void;
  /** companyId / companySlug are only sent when the customer picked a workspace or opened a workspace link. */
  login: (
    phoneOrEmail: string,
    password?: string,
    opts?: { companyId?: string; companySlug?: string },
  ) => Promise<void>;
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
  pendingWorkspaces: null,
  pendingWorkspacePrompt: null,

  clearPendingChangeSession: () => {
    set({ pendingChangeSession: null });
  },

  cancelWorkspaceSelection: () => {
    set({ pendingWorkspaces: null, pendingWorkspacePrompt: null, error: null });
  },

  login: async (phoneOrEmail: string, password?: string, opts?: { companyId?: string; companySlug?: string }) => {
    set({ loading: true, error: null });
    const input = phoneOrEmail.trim();
    if (!password || !password.trim()) {
      set({ loading: false, error: 'Password is required to sign in' });
      return;
    }

    try {
      // 1. Strict backend authentication with password check. The backend
      // resolves the customer's workspace by email/phone across tenants; we
      // only pin a workspace when the customer picked one or opened a
      // workspace link (never a hardcoded demo-tenant fallback).
      const companyId = opts?.companyId?.trim() || undefined;
      const companySlug = opts?.companySlug?.trim() || undefined;
      const authData = await api<{
        accessToken?: string;
        refreshToken?: string;
        user?: any;
        requiresWorkspaceSelection?: boolean;
        code?: string;
        message?: string;
        workspaces?: PortalWorkspaceOption[];
      }>('/auth/login', {
        method: 'POST',
        body: {
          email: input,
          password: password.trim(),
          role: 'CUSTOMER',
          ...(companyId ? { companyId } : {}),
          ...(companySlug ? { companySlug } : {}),
        },
      });

      if (authData?.requiresWorkspaceSelection && !authData?.accessToken) {
        // Same email/password exists in several tenants: let the customer pick.
        set({
          pendingWorkspaces: Array.isArray(authData.workspaces) ? authData.workspaces : [],
          pendingWorkspacePrompt:
            authData.message || 'This email is linked to more than one workspace. Choose a workspace to continue.',
          loading: false,
          error: null,
        });
        return;
      }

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
          pendingWorkspaces: null,
          pendingWorkspacePrompt: null,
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
        ...(companySlug ? { companySlug } : {}),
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
      set({
        phone: input,
        snapshot,
        loading: false,
        error: null,
        pendingWorkspaces: null,
        pendingWorkspacePrompt: null,
      });
    } catch (err: unknown) {
      persist(null);
      clearAccessTokens();
      localStorage.removeItem('wh-customer-identity');
      set({
        phone: null,
        snapshot: null,
        loading: false,
        pendingWorkspaces: null,
        pendingWorkspacePrompt: null,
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
    try {
      localStorage.removeItem('wh-customer-identity');
      localStorage.removeItem('wh-portal');
    } catch {
      /* storage unavailable */
    }
    set({
      phone: null,
      snapshot: null,
      pendingChangeSession: null,
      pendingWorkspaces: null,
      pendingWorkspacePrompt: null,
      error: null,
    });
  },
}));
