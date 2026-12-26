import { test, expect } from '@playwright/test';
import {
  API_BASE,
  BLR,
  RIDERS,
  adminAuthHeaders,
  adminRedispatch,
  apiRiderOffline,
  assertNoPageErrors,
  attachErrorMonitor,
  createDeliveryBookingApi,
  publicCancelBooking,
  riderLoginViaUi,
  riderTokenFromPage,
} from './helpers/realtime-e2e';

test.use({ serviceWorkers: 'allow' });

test('browser push: rider enrolls this browser (Web Push subscription), service worker shows Notification, backend stores push-enabled device, offer creates inbox notification', async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const monitor = attachErrorMonitor(page, 'rider-push');
  const fakeEndpoint = 'https://updates.push.example.test/e2e-subscription-1';
  let token = '';
  let bookingId = '';
  let trackingToken = '';

  await page.addInitScript((endpoint: string) => {
    const fakeSubscription = {
      endpoint,
      expirationTime: null,
      options: {},
      getKey: () => null,
      toJSON() {
        return {
          endpoint,
          expirationTime: null,
          keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) },
        };
      },
      unsubscribe: async () => true,
    };
    if (typeof PushManager !== 'undefined') {
      PushManager.prototype.getSubscription = async function () {
        return null;
      };
      PushManager.prototype.subscribe = async function () {
        return fakeSubscription as any;
      };
    }
  }, fakeEndpoint);

  await page.context().grantPermissions(['notifications', 'geolocation'], {
    origin: 'http://localhost:5185',
  });
  await page.context().setGeolocation({ latitude: BLR.pickup.lat, longitude: BLR.pickup.lng, accuracy: 8 });

  const devicePayloads: any[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url().includes('/rider/devices')) {
      try {
        devicePayloads.push(req.postDataJSON());
      } catch {
        devicePayloads.push({});
      }
    }
  });

  try {
    token = await riderLoginViaUi(page, RIDERS.push.phone, BLR.pickup);
    await page.getByTestId('rider-nav-shift').click();
    await expect(page.getByTestId('rider-shift-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rider-push-disclosure')).toContainText(/Web Push/i);
    await expect(page.getByTestId('rider-push-status')).toHaveAttribute('data-push-status', 'idle');

    await page.getByTestId('rider-register-device').click();
    await expect(page.getByTestId('rider-push-status')).toHaveAttribute('data-push-status', 'enabled', {
      timeout: 25_000,
    });
    await expect(page.getByTestId('rider-shift-notice')).toContainText(
      'Browser push notifications enabled',
      { timeout: 20_000 },
    );
    expect(devicePayloads.length).toBeGreaterThanOrEqual(1);
    const payload = devicePayloads[devicePayloads.length - 1];
    expect(String(payload.deviceId)).toMatch(/^rider-pwa-/);
    expect(typeof payload.pushSubscription).toBe('string');
    const subscription = JSON.parse(payload.pushSubscription);
    expect(subscription.endpoint).toBe(fakeEndpoint);
    expect(subscription.keys).toEqual({ p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) });

    // Service worker notification pipeline (same registration used by real push events).
    const swResult = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification('Kwiqdo push probe', {
        body: 'Browser notification pipeline probe',
        tag: 'e2e-push-probe',
      });
      const shown = await registration.getNotifications();
      const count = shown.length;
      shown.forEach((item) => item.close());
      return { active: Boolean(registration.active), count };
    });
    expect(swResult.active).toBe(true);
    expect(swResult.count).toBeGreaterThanOrEqual(1);

    // Backend persisted push-enabled device for this rider.
    const riderRes = await request.get(`${API_BASE}/admin/riders/${RIDERS.push.riderId}`, {
      headers: await adminAuthHeaders(request),
    });
    expect(riderRes.status()).toBe(200);
    const rider = await riderRes.json();
    const pushDevice = (rider.devices ?? []).find(
      (device: any) => device.pushStatus === 'active' && device.platform === 'pwa',
    );
    expect(pushDevice, `no push-enabled device in ${JSON.stringify(rider.devices)}`).toBeTruthy();
    expect(pushDevice.pushStatus).toBe('active');

    // Go online, dispatch a real offer and verify durable notification inbox row.
    await page.getByTestId('rider-go-online').click();
    await expect(page.getByTestId('rider-availability-panel')).toHaveAttribute('data-status', /ONLINE|IDLE/, {
      timeout: 20_000,
    });
    const booking = await createDeliveryBookingApi(request, {
      pinA: BLR.pinA,
      areaA: 'MG Road',
      pinB: BLR.pinA,
      areaB: 'Tasker Town',
      description: `E2E push offer ${Date.now().toString(36)}`,
    });
    bookingId = booking.jobId;
    trackingToken = booking.trackingToken;
    const redispatch = await adminRedispatch(request, bookingId, 'E2E push notification dispatch');
    const offer = (redispatch.dispatchedOffers ?? []).find(
      (row: any) => String(row.riderId) === RIDERS.push.riderId,
    );
    expect(offer, JSON.stringify(redispatch).slice(0, 1000)).toBeTruthy();

    await expect
      .poll(
        async () => {
          const inboxRes = await request.get(`${API_BASE}/rider/notifications?page=1&limit=10`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (inboxRes.status() !== 200) return `status:${inboxRes.status()}`;
          const text = await inboxRes.text();
          return text;
        },
        { timeout: 20_000 },
      )
      .toContain('New delivery offer');

    await page.getByTestId('rider-nav-inbox').click();
    await expect(page.getByTestId('rider-inbox-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('rider-inbox-list')).toContainText(/New delivery offer|delivery offer/i, {
      timeout: 20_000,
    });
    assertNoPageErrors(monitor);
  } finally {
    if (bookingId && trackingToken) {
      await publicCancelBooking(request, bookingId, trackingToken, 'changed_plan').catch(() => undefined);
    }
    if (token) await apiRiderOffline(request, token).catch(() => undefined);
  }
});
