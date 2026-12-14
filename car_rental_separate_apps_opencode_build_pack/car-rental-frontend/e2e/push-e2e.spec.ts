import { test, expect } from '@playwright/test';
import { apiGet, loginAs } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

/**
 * Phase 4 (push & background) end to end at the app boundary.
 *
 * Headless Chrome cannot create a real Push API subscription ("Registration
 * failed - permission denied" is a headless limitation), so the PushManager
 * and Notification permission are stubbed while everything else stays real:
 * the actual app UI -> push-notifications.ts -> POST /push/subscriptions ->
 * MongoDB, then disconnect -> DELETE -> DB. Server-side payload and pruning of
 * gone (410) endpoints are unit-tested in web-push.service.spec.ts. Actual push
 * delivery into the service worker requires a headed browser with a real push
 * service subscription and cannot run in headless Chrome.
 */
test.describe.configure({ timeout: 180_000 });

const FAKE_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/e2e-mocked-subscription';

test('device notification enable/disconnect round-trips through the server', async ({ page, request, baseURL }) => {
  const tenant = await loginAs(request, 'tenant');
  const initial = await apiGet(request, tenant.token, '/push/config');
  test.skip(!initial.body?.enabled, 'Web Push is not configured here (VAPID keys required)');

  await page.addInitScript((endpoint) => {
    let current: any = null;
    const fakeSubscription: any = {
      endpoint,
      expirationTime: null,
      toJSON() {
        return { endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } };
      },
      unsubscribe: async () => {
        current = null;
        return true;
      },
    };
    const pushManager = {
      getSubscription: async () => current,
      subscribe: async () => {
        current = fakeSubscription;
        return fakeSubscription;
      },
    };
    Object.defineProperty(window, 'PushManager', { value: function PushManager() {}, configurable: true });
    Object.defineProperty(Notification, 'permission', { get: () => 'granted', configurable: true });
    Notification.requestPermission = async () => 'granted';
    Object.defineProperty(ServiceWorkerRegistration.prototype, 'pushManager', {
      get: () => pushManager,
      configurable: true,
    });
  }, FAKE_ENDPOINT);

  await page.goto(baseURL || '/');
  await staffLogin(page, 'tenant');
  await staffGoto(page, 'tenant', '/admin/offline-queue');

  // Enable through the real UI.
  const enable = page.getByRole('button', { name: 'Enable notifications' });
  await expect(enable).toBeVisible({ timeout: 30_000 });
  await enable.click();
  await expect(page.getByText('Notifications connected', { exact: true })).toBeVisible({ timeout: 30_000 });

  // Server truth: subscription persisted for this user.
  const config = await apiGet(request, tenant.token, '/push/config');
  expect(config.body?.enabled, 'VAPID keys configured on the server').toBe(true);
  expect(config.body?.subscribed, 'subscription persisted in the database').toBe(true);

  // Disconnect through the real UI.
  const disconnect = page.getByRole('button', { name: 'Turn off' });
  await expect(disconnect).toBeVisible({ timeout: 20_000 });
  await disconnect.click();
  await expect(page.getByText('Not enabled on this browser', { exact: true })).toBeVisible({ timeout: 30_000 });
  const after = await apiGet(request, tenant.token, '/push/config');
  expect(after.body?.subscribed, 'subscription removed from the database').toBe(false);
});
