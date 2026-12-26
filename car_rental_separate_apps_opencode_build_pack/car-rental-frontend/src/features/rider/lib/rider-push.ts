import { urlBase64ToUint8Array } from '@/shared/lib/push-notifications';

export const RIDER_PUSH_DISCLOSURE =
  'Browser push notifications use this browser’s Notification permission and service worker (Web Push). Offers and alerts are sent through the configured delivery push transport; this is not a native app notification channel.';

export function riderPushPublicKey(): string {
  const value = import.meta.env.VITE_WEB_PUSH_VAPID_PUBLIC_KEY;
  return typeof value === 'string' ? value.trim() : '';
}

export function riderPushSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const hasPushManager =
    typeof PushManager !== 'undefined' || 'PushManager' in (window as unknown as Record<string, unknown>);
  return (
    'serviceWorker' in navigator &&
    hasPushManager &&
    typeof Notification !== 'undefined'
  );
}

async function riderPushRegistration(): Promise<ServiceWorkerRegistration> {
  let registration = await navigator.serviceWorker.getRegistration();
  if (!registration) {
    registration = await navigator.serviceWorker.register('/sw.js');
  }
  if (!registration?.active) {
    registration = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration>((_, reject) =>
        window.setTimeout(
          () => reject(new Error('The browser service worker is not active yet. Reload and retry.')),
          10_000,
        ),
      ),
    ]);
  }
  return registration;
}

/**
 * Requests browser notification permission and creates/reuses a Web Push
 * subscription using the deployment's VAPID public key. Returns the compact
 * JSON subscription string accepted by `POST /rider/devices`.
 */
export async function ensureRiderPushSubscription(): Promise<{ subscriptionJson: string }> {
  if (!riderPushSupported()) {
    throw new Error('This browser does not support Web Push notifications.');
  }
  const publicKey = riderPushPublicKey();
  if (!publicKey) {
    throw new Error('Browser push public key is not configured (VITE_WEB_PUSH_VAPID_PUBLIC_KEY).');
  }
  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.');
  }
  const registration = await riderPushRegistration();
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey) as BufferSource,
    });
  }
  const json = subscription.toJSON() as {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  const endpoint = String(json?.endpoint ?? '').trim();
  const p256dh = String(json?.keys?.p256dh ?? '').trim();
  const auth = String(json?.keys?.auth ?? '').trim();
  if (!endpoint || !p256dh || !auth) {
    throw new Error('Browser push subscription is incomplete.');
  }
  return {
    subscriptionJson: JSON.stringify({
      endpoint,
      keys: { p256dh, auth },
      expirationTime: subscription.expirationTime ?? null,
    }),
  };
}
