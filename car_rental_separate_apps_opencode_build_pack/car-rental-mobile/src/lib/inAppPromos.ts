import { io, type Socket } from 'socket.io-client';
import { api, getAccessToken } from '../api/client';

export type InAppPromoFormat =
  | 'story_strip'
  | 'floating_pill'
  | 'bottom_sheet'
  | 'route_sheet'
  | 'scratch_card'
  | 'reward_wheel'
  | 'countdown_hero'
  | 'interactive_slider'
  | 'streak_bar'
  | 'share_sheet'
  | 'confetti_modal';

export type InAppPromoTrigger =
  | 'app_open'
  | 'app_resume'
  | 'home_view'
  | 'fare_check'
  | 'post_ride';

export type InAppPromoEventType =
  | 'impression'
  | 'interact'
  | 'claim'
  | 'coupon_copy'
  | 'apply'
  | 'dismiss';

export interface InAppPromo {
  id: string;
  key: string;
  name?: string;
  format: InAppPromoFormat;
  title: string;
  body: string;
  ctaLabel: string;
  deepLink: string;
  couponCode: string;
  imageUrl?: string;
  accentColor: string;
  trigger?: InAppPromoTrigger;
  interactiveConfig?: Record<string, any>;
  remainingClaims?: number | null;
  expiresAt?: string | null;
  isLiveBroadcast?: boolean;
}

const BLOCKED_ROUTE_SEGMENTS = [
  '/payment',
  '/checkout',
  '/sos',
  '/otp',
  '/ride/active',
  '/ride/tracking',
  '/ride/location-picker',
  '/auth',
  '/login',
];

/**
 * Never interrupt critical booking, active ride, payment, OTP, or SOS screens.
 */
export function isBlockedPromoRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const lower = pathname.toLowerCase();
  return BLOCKED_ROUTE_SEGMENTS.some((seg) => lower.includes(seg));
}

export async function fetchActivePromos(
  trigger: InAppPromoTrigger,
  limit = 2,
): Promise<InAppPromo[]> {
  if (!getAccessToken()) return [];
  try {
    const res = await api<{ success: boolean; data: InAppPromo[] }>(
      `/portal/in-app-promos/active?trigger=${encodeURIComponent(trigger)}&limit=${limit}`,
      { timeoutMs: 8000 },
    );
    return Array.isArray(res?.data) ? res.data : [];
  } catch {
    return [];
  }
}

export function trackPromoEvent(
  templateId: string,
  eventType: InAppPromoEventType,
  meta?: Record<string, any>,
): void {
  if (!templateId || !getAccessToken()) return;
  void api(`/portal/in-app-promos/${encodeURIComponent(templateId)}/event`, {
    method: 'POST',
    body: { eventType, ...(meta ? { meta } : {}) },
    timeoutMs: 6000,
  }).catch(() => {
    /* non-blocking analytics */
  });
}

let pendingPromoCoupon: { code: string; rewardAmountRs: number; savedAt: number } | null = null;

export function savePendingPromoCoupon(code: string, rewardAmountRs = 0): void {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return;
  pendingPromoCoupon = { code: clean, rewardAmountRs, savedAt: Date.now() };
}

export function getPendingPromoCoupon(): { code: string; rewardAmountRs: number } | null {
  if (!pendingPromoCoupon) return null;
  if (Date.now() - pendingPromoCoupon.savedAt > 30 * 60_000) {
    pendingPromoCoupon = null;
    return null;
  }
  return { code: pendingPromoCoupon.code, rewardAmountRs: pendingPromoCoupon.rewardAmountRs };
}

export function clearPendingPromoCoupon(): void {
  pendingPromoCoupon = null;
}

export async function claimPromoReward(templateId: string): Promise<{
  rewardAmountRs: number;
  couponCode: string;
}> {
  const res = await api<{
    success: boolean;
    claim: { rewardAmountRs: number; couponCode: string };
  }>(`/portal/in-app-promos/${encodeURIComponent(templateId)}/claim`, {
    method: 'POST',
    body: {},
    timeoutMs: 10000,
  });
  const rewardAmountRs = Number(res?.claim?.rewardAmountRs || 0);
  const couponCode = String(res?.claim?.couponCode || '');
  if (couponCode) savePendingPromoCoupon(couponCode, rewardAmountRs);
  return { rewardAmountRs, couponCode };
}

/**
 * Connects to default Socket.IO namespace to receive real-time
 * Superadmin `promo.in_app` broadcasts while the Customer app is open.
 */
export function connectPromoSocket(onPromo: (promo: InAppPromo) => void): () => void {
  const socketUrl = process.env.EXPO_PUBLIC_SOCKET_URL;
  const token = getAccessToken();
  if (!socketUrl || !token) return () => {};

  let socket: Socket | null = null;
  try {
    const realtimeUrl = `${socketUrl.replace(/\/+$/, '')}/realtime`;
    socket = io(realtimeUrl, {
      auth: { token },
      transports: ['websocket'],
      reconnectionAttempts: 5,
    });
    socket.on('promo.in_app', (payload: any) => {
      if (!payload?.id || !payload?.title) return;
      onPromo({
        id: String(payload.id),
        key: String(payload.key || payload.id),
        format: payload.format || 'bottom_sheet',
        title: String(payload.title),
        body: String(payload.body || ''),
        ctaLabel: String(payload.ctaLabel || 'Book now'),
        deepLink: String(payload.deepLink || '/book'),
        couponCode: String(payload.couponCode || ''),
        imageUrl: payload.imageUrl || undefined,
        accentColor: String(payload.accentColor || '#0F766E'),
        interactiveConfig: payload.interactiveConfig || {},
        expiresAt: payload.expiresAt || null,
        isLiveBroadcast: true,
      });
    });
  } catch {
    return () => {};
  }

  return () => {
    try {
      socket?.removeAllListeners('promo.in_app');
      socket?.disconnect();
    } catch {
      /* ignore teardown error */
    }
  };
}
