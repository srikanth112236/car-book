import { afterEach, describe, expect, it, vi } from 'vitest';
import { ensureRiderPushSubscription, riderPushSupported } from './rider-push';

function fakeSubscription() {
  return {
    endpoint: 'https://updates.push.example.test/sub',
    expirationTime: null,
    toJSON: () => ({
      endpoint: 'https://updates.push.example.test/sub',
      expirationTime: null,
      keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) },
    }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('rider browser push enrollment', () => {
  it('subscribes through the service worker PushManager and returns compact subscription JSON', async () => {
    vi.stubEnv('VITE_WEB_PUSH_VAPID_PUBLIC_KEY', 'BHVjAmPr37fyfw9LmZIuOHKakBfhWb0mG_netr01XB6UfcZoXf9W_M6-sVHO7-WY6YTY_hEivOPhQ-Ih-UgqkYM');
    const registration = {
      active: { state: 'activated' },
      pushManager: {
        getSubscription: vi.fn(async () => null),
        subscribe: vi.fn(async () => fakeSubscription()),
      },
    };
    vi.stubGlobal('window', {
      setTimeout,
      clearTimeout,
      PushManager: function PushManager() {},
    });
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: vi.fn(async () => registration),
        register: vi.fn(async () => registration),
        ready: Promise.resolve(registration),
      },
    });
    vi.stubGlobal('Notification', {
      permission: 'granted',
      requestPermission: vi.fn(async () => 'granted'),
    });

    expect(riderPushSupported()).toBe(true);
    const result = await ensureRiderPushSubscription();
    const parsed = JSON.parse(result.subscriptionJson);
    expect(parsed).toEqual({
      endpoint: 'https://updates.push.example.test/sub',
      keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) },
      expirationTime: null,
    });
    expect(registration.pushManager.subscribe).toHaveBeenCalledWith(
      expect.objectContaining({ userVisibleOnly: true }),
    );
  });

  it('fails honestly when notification permission is denied or browser push is unsupported', async () => {
    vi.stubEnv('VITE_WEB_PUSH_VAPID_PUBLIC_KEY', 'BHVjAmPr37fyfw9LmZIuOHKakBfhWb0mG_netr01XB6UfcZoXf9W_M6-sVHO7-WY6YTY_hEivOPhQ-Ih-UgqkYM');
    vi.stubGlobal('window', { setTimeout, clearTimeout, PushManager: function PushManager() {} });
    vi.stubGlobal('navigator', { serviceWorker: {} });
    vi.stubGlobal('Notification', {
      permission: 'default',
      requestPermission: vi.fn(async () => 'denied'),
    });
    await expect(ensureRiderPushSubscription()).rejects.toThrow('Notification permission was not granted');

    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('Notification', undefined);
    expect(riderPushSupported()).toBe(false);
    await expect(ensureRiderPushSubscription()).rejects.toThrow('does not support Web Push');
  });
});

