import { api } from '@/lib/api-client';

export type PushConfig = {
  enabled: boolean;
  publicKey: string | null;
  subscribed: boolean;
};

export type PushState = {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  config: PushConfig;
  localSubscribed: boolean;
};

const DISABLED_CONFIG: PushConfig = { enabled: false, publicKey: null, subscribed: false };

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    output[index] = raw.charCodeAt(index);
  }
  return output;
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

async function activeRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration();
  if (existing) return existing;
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<ServiceWorkerRegistration>((_, reject) =>
      window.setTimeout(
        () => reject(new Error('The offline service worker is not active yet. Reload the installed app and try again.')),
        10_000,
      ),
    ),
  ]);
}

export async function getPushState(): Promise<PushState> {
  const supported = pushSupported();
  let config = DISABLED_CONFIG;
  try {
    config = await api<PushConfig>('/push/config');
  } catch {
    config = DISABLED_CONFIG;
  }
  let localSubscribed = false;
  if (supported) {
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      localSubscribed = Boolean(await registration?.pushManager.getSubscription());
    } catch {
      localSubscribed = false;
    }
  }
  return {
    supported,
    permission: supported ? Notification.permission : 'unsupported',
    config,
    localSubscribed,
  };
}

export async function enableDeviceNotifications(): Promise<PushState> {
  if (!pushSupported()) {
    throw new Error('This browser does not support device notifications.');
  }
  const config = await api<PushConfig>('/push/config');
  if (!config.enabled || !config.publicKey) {
    throw new Error('Server push is not configured in this deployment.');
  }
  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.');
  }
  const registration = await activeRegistration();
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(config.publicKey) as BufferSource,
    });
  }
  const json = subscription.toJSON() as {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  await api('/push/subscriptions', {
    method: 'POST',
    body: {
      endpoint: json.endpoint,
      keys: json.keys,
      expirationTime: subscription.expirationTime,
      userAgent: navigator.userAgent,
    },
  });
  return getPushState();
}

export async function disableDeviceNotifications(): Promise<PushState> {
  if (!pushSupported()) return getPushState();
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (subscription) {
    await api('/push/subscriptions', {
      method: 'DELETE',
      body: { endpoint: subscription.endpoint },
    }).catch(() => undefined);
    await subscription.unsubscribe().catch(() => undefined);
  }
  return getPushState();
}

export async function sendTestPush() {
  return api<{ enabled: boolean; sent: number; pruned: number; failed: number }>('/push/test', {
    method: 'POST',
    body: {},
  });
}
