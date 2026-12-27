import * as SecureStore from 'expo-secure-store';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { api, ApiError, DEFAULT_COMPANY_ID, getAccessToken, setAccessToken, setTokenRefreshHandler } from '../api/client';
import { registerPushDevice, unregisterPushDevice } from '../lib/push';

const ACCESS_KEY = 'wh_customer_access_token';
const REFRESH_KEY = 'wh_customer_refresh_token';
const USER_KEY = 'wh_customer_user_json';
const LAST_ACTIVE_KEY = 'wh_customer_last_active_at';
const STALE_SESSION_MS = 30 * 24 * 60 * 60 * 1000;

function isJwtExpiringSoon(jwt: string | null, bufferMs = 120_000): boolean {
  if (!jwt) return true;
  try {
    const parts = jwt.split('.');
    if (parts.length < 2 || typeof atob !== 'function') return false;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded)) as { exp?: number };
    if (typeof payload.exp !== 'number') return false;
    return payload.exp * 1000 - Date.now() <= bufferMs;
  } catch {
    return false;
  }
}

export type SessionUser = {
  _id: string;
  name?: string;
  email?: string;
  role?: string;
  companyId?: string;
};

export type RegisterCustomerInput = {
  fullName: string;
  email: string;
  phone: string;
  password: string;
  termsAccepted: true;
  companySlug?: string;
};

export type WorkspaceChoice = {
  companyId: string;
  name?: string;
  slug?: string;
};

export class WorkspaceSelectionError extends Error {
  workspaces: WorkspaceChoice[];
  constructor(message: string, workspaces: WorkspaceChoice[]) {
    super(message);
    this.name = 'WorkspaceSelectionError';
    this.workspaces = workspaces;
  }
}

type LoginResponse = {
  accessToken?: string;
  refreshToken?: string;
  user?: SessionUser;
  requiresWorkspaceSelection?: boolean;
  requiresMfa?: boolean;
  workspaces?: WorkspaceChoice[];
};

type SessionState = {
  ready: boolean;
  token: string | null;
  user: SessionUser | null;
  signIn: (email: string, password: string, companyId?: string) => Promise<void>;
  signInWithOtp: (phone: string, otp: string, companyId?: string) => Promise<void>;
  register: (input: RegisterCustomerInput) => Promise<{ autoVerified: boolean; message: string }>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const userRef = useRef<SessionUser | null>(null);

  const persistSession = useCallback(
    async (access: string | null, refresh: string | null, nextUser: SessionUser | null) => {
      // Persist to SecureStore BEFORE updating React `token` state so any route
      // mounted on `token` flip (like TabsLayout) already has tokens on disk.
      await Promise.all([
        access
          ? SecureStore.setItemAsync(ACCESS_KEY, access).catch(() => undefined)
          : SecureStore.deleteItemAsync(ACCESS_KEY).catch(() => undefined),
        refresh
          ? SecureStore.setItemAsync(REFRESH_KEY, refresh).catch(() => undefined)
          : SecureStore.deleteItemAsync(REFRESH_KEY).catch(() => undefined),
        nextUser
          ? SecureStore.setItemAsync(USER_KEY, JSON.stringify(nextUser)).catch(() => undefined)
          : SecureStore.deleteItemAsync(USER_KEY).catch(() => undefined),
        access
          ? SecureStore.setItemAsync(LAST_ACTIVE_KEY, String(Date.now())).catch(() => undefined)
          : SecureStore.deleteItemAsync(LAST_ACTIVE_KEY).catch(() => undefined),
      ]);
      userRef.current = nextUser;
      setAccessToken(access);
      setUser(nextUser);
      setToken(access);
      if (access) void registerPushDevice({ requestPermission: false });
    },
    [],
  );

  const performRefresh = useCallback(async (): Promise<string | null> => {
    const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY).catch(() => null);
    if (!refreshToken) return null;
    try {
      const data = await api<LoginResponse>('/auth/refresh', {
        method: 'POST',
        skipAuthRefresh: true,
        body: { refreshToken },
      });
      if (!data.accessToken) return null;
      await persistSession(data.accessToken, data.refreshToken || refreshToken, data.user ?? userRef.current);
      return data.accessToken;
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      const isInvalidSession =
        err instanceof ApiError &&
        (err.status === 401 ||
          err.status === 403 ||
          (typeof code === 'string' && /invalid.?refresh|refresh.?expired|token.?revoked/i.test(code)));
      if (isInvalidSession) {
        await persistSession(null, null, null);
      }
      return null;
    }
  }, [persistSession]);

  useEffect(() => {
    setTokenRefreshHandler(performRefresh);
    return () => setTokenRefreshHandler(null);
  }, [performRefresh]);

  useEffect(() => {
    let active = true;
    let readyTimer: ReturnType<typeof setTimeout> | null = null;
    const markReady = () => {
      if (!active) return;
      readyTimer = setTimeout(() => {
        if (active) setReady(true);
      }, 250);
    };

    // Hard safety net: never trap the user on the splash screen if SecureStore hangs.
    const hardTimeout = setTimeout(() => {
      if (active) setReady(true);
    }, 2_500);

    (async () => {
      try {
        const [savedAccess, savedRefresh, savedUserRaw, lastActiveRaw] = await Promise.all([
          SecureStore.getItemAsync(ACCESS_KEY).catch(() => null),
          SecureStore.getItemAsync(REFRESH_KEY).catch(() => null),
          SecureStore.getItemAsync(USER_KEY).catch(() => null),
          SecureStore.getItemAsync(LAST_ACTIVE_KEY).catch(() => null),
        ]);
        if (!active) return;

        const lastActiveAt = lastActiveRaw ? Number(lastActiveRaw) : null;
        const isStale30Days =
          lastActiveAt !== null &&
          Number.isFinite(lastActiveAt) &&
          Date.now() - lastActiveAt > STALE_SESSION_MS;

        if (isStale30Days) {
          await persistSession(null, null, null);
        } else if (savedAccess || savedRefresh) {
          if (savedUserRaw) {
            try {
              const parsed = JSON.parse(savedUserRaw) as SessionUser;
              userRef.current = parsed;
              setUser(parsed);
            } catch {
              // Ignore corrupt cached profile JSON.
            }
          }
          void SecureStore.setItemAsync(LAST_ACTIVE_KEY, String(Date.now())).catch(() => undefined);

          if (savedAccess) {
            setAccessToken(savedAccess);
            setToken(savedAccess);
          }
          // Non-blocking refresh so slow/unreachable backend never freezes splash.
          if (savedRefresh && isJwtExpiringSoon(savedAccess)) {
            void performRefresh();
          }
        }
      } catch {
        // Proceed unauthenticated/offline rather than hanging forever on splash.
      } finally {
        clearTimeout(hardTimeout);
        markReady();
      }
    })();
    return () => {
      active = false;
      clearTimeout(hardTimeout);
      if (readyTimer) clearTimeout(readyTimer);
    };
  }, [performRefresh, persistSession]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void (async () => {
        const [lastActiveRaw, savedRefresh] = await Promise.all([
          SecureStore.getItemAsync(LAST_ACTIVE_KEY).catch(() => null),
          SecureStore.getItemAsync(REFRESH_KEY).catch(() => null),
        ]);
        const lastActiveAt = lastActiveRaw ? Number(lastActiveRaw) : null;
        if (
          lastActiveAt !== null &&
          Number.isFinite(lastActiveAt) &&
          Date.now() - lastActiveAt > STALE_SESSION_MS
        ) {
          await persistSession(null, null, null);
          return;
        }
        if (savedRefresh) {
          await SecureStore.setItemAsync(LAST_ACTIVE_KEY, String(Date.now())).catch(() => undefined);
          if (isJwtExpiringSoon(getAccessToken())) {
            await performRefresh();
          }
        }
      })();
    });
    return () => sub.remove();
  }, [performRefresh, persistSession]);

  const signIn = useCallback(
    async (email: string, password: string, companyId?: string) => {
      const attempt = async (cid?: string) =>
        api<LoginResponse>('/auth/login', {
          method: 'POST',
          skipAuthRefresh: true,
          body: { email, password, ...(cid ? { companyId: cid } : {}) },
        });

      let data = await attempt(companyId);
      if (data.requiresWorkspaceSelection && !companyId && Array.isArray(data.workspaces)) {
        const hasDefault = data.workspaces.some((w) => w.companyId === DEFAULT_COMPANY_ID);
        if (hasDefault) {
          data = await attempt(DEFAULT_COMPANY_ID);
        } else {
          throw new WorkspaceSelectionError(
            'This account belongs to multiple workspaces. Select one to continue.',
            data.workspaces,
          );
        }
      }
      if (data.requiresWorkspaceSelection) {
        throw new WorkspaceSelectionError(
          'This account belongs to multiple workspaces. Select one to continue.',
          data.workspaces ?? [],
        );
      }
      if (data.requiresMfa) {
        throw new Error('Two-factor authentication is required for this account.');
      }
      if (!data.accessToken) throw new Error('Sign-in failed');
      await persistSession(data.accessToken, data.refreshToken ?? null, data.user ?? null);
    },
    [persistSession],
  );

  const signInWithOtp = useCallback(
    async (phone: string, otp: string, companyId?: string) => {
      const data = await api<LoginResponse>('/portal/auth/otp/verify', {
        method: 'POST',
        skipAuthRefresh: true,
        body: { phone, otp, companyId: companyId || DEFAULT_COMPANY_ID },
      });
      if (!data.accessToken) throw new Error('OTP verification failed');
      await persistSession(data.accessToken, data.refreshToken ?? null, data.user ?? null);
    },
    [persistSession],
  );

  const register = useCallback(
    async (input: RegisterCustomerInput): Promise<{ autoVerified: boolean; message: string }> => {
      await api('/portal/auth/register', {
        method: 'POST',
        skipAuthRefresh: true,
        body: input,
      });

      // Dev-only auto-verification via backend outbox reader (returns 404 in production).
      try {
        const dev = await api<{ token?: string }>(
          `/portal/auth/dev/verification?email=${encodeURIComponent(input.email)}`,
          { skipAuthRefresh: true },
        );
        if (dev?.token) {
          await api('/auth/verify-email', {
            method: 'POST',
            skipAuthRefresh: true,
            body: { token: dev.token },
          });
          // Automatically sign in after dev verification succeeds.
          await signIn(input.email, input.password);
          return { autoVerified: true, message: 'Account created, verified & signed in!' };
        }
      } catch {
        // Production or verification token unavailable: user verifies via email link.
      }

      return {
        autoVerified: false,
        message: 'Account created! Please verify your email, then sign in.',
      };
    },
    [signIn],
  );

  const signOut = useCallback(async () => {
    await unregisterPushDevice();
    try {
      await api('/auth/logout', { method: 'POST', skipAuthRefresh: true });
    } catch {
      // Clear local encrypted session even if offline.
    }
    await persistSession(null, null, null);
  }, [persistSession]);

  const value = useMemo(
    () => ({ ready, token, user, signIn, signInWithOtp, register, signOut }),
    [ready, token, user, signIn, signInWithOtp, register, signOut],
  );
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside SessionProvider');
  return context;
}
