import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import {
  api,
  ApiError,
  DEFAULT_COMPANY_ID,
  getAccessToken,
  newIdempotencyKey,
  setAccessToken,
  setTokenRefreshHandler,
} from '../api/client';
import { registerPushDevice, unregisterPushDevice } from '../lib/push';

const ACCESS_KEY = 'wh_captain_access_token';
const REFRESH_KEY = 'wh_captain_refresh_token';
const DEVICE_KEY = 'wh_captain_device_id';
const ONBOARDED_KEY = 'wh_captain_onboarded';
const LAST_ACTIVE_KEY = 'wh_captain_last_active_at';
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

export type RiderProfile = {
  riderId?: string;
  id?: string;
  fullName?: string;
  name?: string;
  phone?: string;
  email?: string;
  city?: string;
  preferredLanguage?: 'en' | 'hi' | 'te' | 'kn' | 'ta' | string;
  zoneIds?: string[];
  availableZones?: {
    zoneId: string;
    name?: string;
    city?: string;
    pincodes?: string[];
    vehicleClasses?: string[];
  }[];
  kycStatus?: string;
  availabilityStatus?: 'online' | 'offline' | 'paused';
  blockingReasons?: string[];
  emergencyContact?: { name?: string; phone?: string };
  emergencyContactName?: string;
  emergencyContactPhoneMasked?: string;
  activeVehicleId?: string;
  documentsVerified?: boolean;
  onboardingStatus?: string;
  onboarding?: {
    profileComplete?: boolean;
    vehicleComplete?: boolean;
    documentsComplete?: boolean;
    kycComplete?: boolean;
    completedSteps?: number;
    totalSteps?: number;
    blockers?: string[];
  };
};

export type OtpRequestResult = {
  requestId?: string;
  otpRequestId?: string;
  expiresAt?: string;
  expiresInSec?: number;
  resendAfterSec?: number;
  channel?: 'sms' | 'whatsapp';
  devOtp?: string;
};

type AuthSessionResponse = {
  accessToken?: string;
  token?: string;
  refreshToken?: string;
  rider?: RiderProfile;
  isNewRider?: boolean;
};

export type CaptainProfileUpdate = {
  fullName?: string;
  email?: string;
  city?: string;
  preferredLanguage?: 'en' | 'hi' | 'te' | 'kn' | 'ta';
  zoneIds?: string[];
  emergencyContact?: { name: string; phone: string };
};

type SessionContextValue = {
  ready: boolean;
  onboarded: boolean;
  token: string | null;
  deviceId: string;
  rider: RiderProfile | null;
  completeOnboarding: () => Promise<void>;
  requestOtp: (phone: string, channel?: 'sms' | 'whatsapp', companyId?: string) => Promise<OtpRequestResult>;
  verifyOtp: (input: {
    phone: string;
    otp: string;
    otpRequestId?: string;
    companyId?: string;
  }) => Promise<{ isNewRider: boolean; rider: RiderProfile | null }>;
  signInWithPassword: (input: {
    emailOrPhone: string;
    password: string;
    companyId?: string;
  }) => Promise<{ isNewRider: boolean; rider: RiderProfile | null }>;
  registerWithPassword: (input: {
    fullName: string;
    phone: string;
    email?: string;
    password: string;
    city?: string;
    companyId?: string;
  }) => Promise<{ isNewRider: boolean; rider: RiderProfile | null }>;
  refreshProfile: () => Promise<RiderProfile | null>;
  updateProfile: (dto: CaptainProfileUpdate) => Promise<RiderProfile | null>;
  signOut: () => Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

async function getOrCreateDeviceId(): Promise<string> {
  const existing = await SecureStore.getItemAsync(DEVICE_KEY).catch(() => null);
  if (existing && existing.length >= 4) return existing;
  const generated = `captain-${Crypto.randomUUID()}`;
  await SecureStore.setItemAsync(DEVICE_KEY, generated).catch(() => undefined);
  return generated;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [onboarded, setOnboarded] = useState(false);
  const [token, setToken] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string>('captain-device');
  const [rider, setRider] = useState<RiderProfile | null>(null);

  const persistTokens = useCallback(
    async (access: string | null, refresh: string | null) => {
      await Promise.all([
        access
          ? SecureStore.setItemAsync(ACCESS_KEY, access).catch(() => undefined)
          : SecureStore.deleteItemAsync(ACCESS_KEY).catch(() => undefined),
        refresh
          ? SecureStore.setItemAsync(REFRESH_KEY, refresh).catch(() => undefined)
          : SecureStore.deleteItemAsync(REFRESH_KEY).catch(() => undefined),
        access
          ? SecureStore.setItemAsync(LAST_ACTIVE_KEY, String(Date.now())).catch(() => undefined)
          : SecureStore.deleteItemAsync(LAST_ACTIVE_KEY).catch(() => undefined),
      ]);
      setAccessToken(access);
      setToken(access);
      if (access) void registerPushDevice();
    },
    [],
  );

  const refreshProfile = useCallback(async (): Promise<RiderProfile | null> => {
    try {
      const me = await api<RiderProfile>('/rider/me');
      setRider(me);
      return me;
    } catch {
      return null;
    }
  }, []);

  const performRefresh = useCallback(async (): Promise<string | null> => {
    const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY).catch(() => null);
    if (!refreshToken) return null;
    const activeDeviceId = await getOrCreateDeviceId();
    try {
      const res = await api<AuthSessionResponse>('/rider/auth/refresh', {
        method: 'POST',
        skipAuthRefresh: true,
        body: { refreshToken, deviceId: activeDeviceId },
      });
      const nextAccess = res.accessToken || res.token || null;
      const nextRefresh = res.refreshToken || refreshToken;
      if (!nextAccess) return null;
      await persistTokens(nextAccess, nextRefresh);
      if (res.rider) setRider(res.rider);
      return nextAccess;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        await persistTokens(null, null);
        setRider(null);
      }
      return null;
    }
  }, [persistTokens]);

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
        const [devId, savedOnboarded, savedAccess, savedRefresh, lastActiveRaw] = await Promise.all([
          getOrCreateDeviceId(),
          SecureStore.getItemAsync(ONBOARDED_KEY).catch(() => null),
          SecureStore.getItemAsync(ACCESS_KEY).catch(() => null),
          SecureStore.getItemAsync(REFRESH_KEY).catch(() => null),
          SecureStore.getItemAsync(LAST_ACTIVE_KEY).catch(() => null),
        ]);
        if (!active) return;
        setDeviceId(devId);
        setOnboarded(savedOnboarded === '1');

        const lastActiveAt = lastActiveRaw ? Number(lastActiveRaw) : null;
        const isStale30Days =
          lastActiveAt !== null &&
          Number.isFinite(lastActiveAt) &&
          Date.now() - lastActiveAt > STALE_SESSION_MS;

        if (isStale30Days) {
          await persistTokens(null, null);
        } else if (savedAccess || savedRefresh) {
          void SecureStore.setItemAsync(LAST_ACTIVE_KEY, String(Date.now())).catch(() => undefined);
          if (savedAccess) {
            setAccessToken(savedAccess);
            setToken(savedAccess);
            void registerPushDevice();
          }
          // Non-blocking network sync so unreachable/slow backend never freezes splash.
          void (async () => {
            if (savedRefresh && isJwtExpiringSoon(savedAccess)) {
              await performRefresh();
            }
            const me = await api<RiderProfile>('/rider/me').catch(() => null);
            if (active && me) {
              setRider(me);
            }
          })();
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
  }, [performRefresh, persistTokens]);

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
          await persistTokens(null, null);
          setRider(null);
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
  }, [performRefresh, persistTokens]);

  const completeOnboarding = useCallback(async () => {
    setOnboarded(true);
    await SecureStore.setItemAsync(ONBOARDED_KEY, '1').catch(() => undefined);
  }, []);

  const requestOtp = useCallback(
    async (phone: string, channel: 'sms' | 'whatsapp' = 'sms', companyId?: string) => {
      const activeDeviceId = deviceId || (await getOrCreateDeviceId());
      const activeCompanyId = (companyId || DEFAULT_COMPANY_ID).trim();
      const qs = activeCompanyId ? `?companyId=${encodeURIComponent(activeCompanyId)}` : '';
      return api<OtpRequestResult>(`/rider/auth/otp/request${qs}`, {
        method: 'POST',
        skipAuthRefresh: true,
        body: {
          phone: phone.trim(),
          deviceId: activeDeviceId,
          channel,
        },
      });
    },
    [deviceId],
  );

  const verifyOtp = useCallback(
    async (input: { phone: string; otp: string; otpRequestId?: string; companyId?: string }) => {
      const activeDeviceId = deviceId || (await getOrCreateDeviceId());
      const activeCompanyId = (input.companyId || DEFAULT_COMPANY_ID).trim();
      const qs = activeCompanyId ? `?companyId=${encodeURIComponent(activeCompanyId)}` : '';
      const res = await api<AuthSessionResponse>(`/rider/auth/otp/verify${qs}`, {
        method: 'POST',
        skipAuthRefresh: true,
        idempotencyKey: newIdempotencyKey(),
        body: {
          phone: input.phone.trim(),
          otp: input.otp.trim(),
          deviceId: activeDeviceId,
          ...(input.otpRequestId ? { otpRequestId: input.otpRequestId } : {}),
          deviceInfo: 'wheelhouse-captain-expo',
        },
      });
      const nextAccess = res.accessToken || res.token || null;
      if (!nextAccess) {
        throw new Error('Server did not return an access token.');
      }
      await persistTokens(nextAccess, res.refreshToken || null);
      const profile = res.rider ?? (await refreshProfile());
      if (profile) setRider(profile);
      return {
        isNewRider: Boolean(res.isNewRider) || !(profile?.fullName || profile?.name),
        rider: profile ?? null,
      };
    },
    [deviceId, persistTokens, refreshProfile],
  );

  const signInWithPassword = useCallback(
    async (input: { emailOrPhone: string; password: string; companyId?: string }) => {
      const activeDeviceId = deviceId || (await getOrCreateDeviceId());
      const activeCompanyId = (input.companyId || DEFAULT_COMPANY_ID).trim();
      const qs = activeCompanyId ? `?companyId=${encodeURIComponent(activeCompanyId)}` : '';
      const res = await api<AuthSessionResponse>(`/rider/auth/login${qs}`, {
        method: 'POST',
        skipAuthRefresh: true,
        body: {
          emailOrPhone: input.emailOrPhone.trim(),
          password: input.password,
          deviceId: activeDeviceId,
          ...(activeCompanyId ? { companyId: activeCompanyId } : {}),
        },
      });
      const nextAccess = res.accessToken || res.token || null;
      if (!nextAccess) throw new Error('Server did not return an access token.');
      await persistTokens(nextAccess, res.refreshToken || null);
      const profile = res.rider ?? (await refreshProfile());
      if (profile) setRider(profile);
      return {
        isNewRider: Boolean(res.isNewRider) || !(profile?.fullName || profile?.name),
        rider: profile ?? null,
      };
    },
    [deviceId, persistTokens, refreshProfile],
  );

  const registerWithPassword = useCallback(
    async (input: {
      fullName: string;
      phone: string;
      email?: string;
      password: string;
      city?: string;
      companyId?: string;
    }) => {
      const activeDeviceId = deviceId || (await getOrCreateDeviceId());
      const activeCompanyId = (input.companyId || DEFAULT_COMPANY_ID).trim();
      const qs = activeCompanyId ? `?companyId=${encodeURIComponent(activeCompanyId)}` : '';
      const res = await api<AuthSessionResponse>(`/rider/auth/register${qs}`, {
        method: 'POST',
        skipAuthRefresh: true,
        body: {
          fullName: input.fullName.trim(),
          phone: input.phone.trim(),
          ...(input.email ? { email: input.email.trim().toLowerCase() } : {}),
          password: input.password,
          ...(input.city ? { city: input.city.trim() } : {}),
          deviceId: activeDeviceId,
          ...(activeCompanyId ? { companyId: activeCompanyId } : {}),
        },
      });
      const nextAccess = res.accessToken || res.token || null;
      if (!nextAccess) throw new Error('Server did not return an access token.');
      await persistTokens(nextAccess, res.refreshToken || null);
      const profile = res.rider ?? (await refreshProfile());
      if (profile) setRider(profile);
      return {
        isNewRider: Boolean(res.isNewRider),
        rider: profile ?? null,
      };
    },
    [deviceId, persistTokens, refreshProfile],
  );

  const updateProfile = useCallback(async (dto: CaptainProfileUpdate) => {
    const updated = await api<RiderProfile>('/rider/me', {
      method: 'PATCH',
      body: dto,
    });
    setRider(updated);
    return updated;
  }, []);

  const signOut = useCallback(async () => {
    await unregisterPushDevice();
    const refreshToken = await SecureStore.getItemAsync(REFRESH_KEY).catch(() => null);
    try {
      await api('/rider/auth/logout', {
        method: 'POST',
        skipAuthRefresh: true,
        body: { ...(refreshToken ? { refreshToken } : {}), allDevices: false },
      });
    } catch {
      // Clear local session even if server logout fails offline.
    }
    await persistTokens(null, null);
    setRider(null);
  }, [persistTokens]);

  const value = useMemo<SessionContextValue>(
    () => ({
      ready,
      onboarded,
      token,
      deviceId,
      rider,
      completeOnboarding,
      requestOtp,
      verifyOtp,
      signInWithPassword,
      registerWithPassword,
      refreshProfile,
      updateProfile,
      signOut,
    }),
    [
      ready,
      onboarded,
      token,
      deviceId,
      rider,
      completeOnboarding,
      requestOtp,
      verifyOtp,
      signInWithPassword,
      registerWithPassword,
      refreshProfile,
      updateProfile,
      signOut,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used within SessionProvider');
  return ctx;
}
