import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import {
  ADMIN_USER,
  DELIVERY_JOB_ID,
  DELIVERY_JOB_NUMBER,
  DELIVERY_OFFER_ID,
  DELIVERY_RIDER_ID,
  DELIVERY_RIDER_TOKEN,
  DELIVERY_TRACKING_TOKEN,
  createDeliveryMultiContextState,
  installDeliveryMultiContextBackend,
} from './helpers/delivery-multi-context';

const FRONTEND_ORIGIN = 'http://localhost:5174';

async function seedAdminSession(page: Page) {
  await page.addInitScript(
    ({ user }) => {
      localStorage.setItem('wh-staff-user', JSON.stringify(user));
      localStorage.setItem('wh-staff-perms', JSON.stringify(['*']));
    },
    { user: ADMIN_USER },
  );
}

async function assertBasicA11y(page: Page, label: string) {
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator('h1').first()).toBeVisible();
  const unnamed = await page.locator('main button').evaluateAll((buttons) =>
    buttons.filter((button) => {
      const text = (button.textContent || '').trim();
      return !text && !button.getAttribute('aria-label') && !button.getAttribute('title');
    }).length,
  );
  expect(unnamed, `${label}: unnamed buttons`).toBe(0);
  const missingAlt = await page.locator('main img:not([alt])').count();
  expect(missingAlt, `${label}: img missing alt`).toBe(0);
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${label}: horizontal overflow`).toBeLessThanOrEqual(2);
}

async function fillParcelFields(page: Page) {
  await page.getByLabel('Pickup pincode').fill('560001');
  await page.getByLabel('Drop pincode').fill('560034');
  await page.getByLabel('Pickup locality / area').fill('MG Road');
  await page.getByLabel('Drop locality / area').fill('Koramangala');
  await page.getByRole('group', { name: 'Parcel type' }).getByRole('button', { name: 'Small parcel' }).click();
  await page.getByLabel('Weight (kg)').fill('2');
  await page.getByLabel('Length (cm)').fill('20');
  await page.getByLabel('Width (cm)').fill('15');
  await page.getByLabel('Height (cm)').fill('10');
  await page.getByLabel('Declared value').fill('2500');
  await page.getByLabel('Parcel description').fill('Books');
  await page.getByLabel(/I confirm this parcel is not prohibited/).check();
}

async function fillContactFields(page: Page) {
  await page.getByLabel('Contact name').fill('Asha Rao');
  await page.getByLabel('Contact phone').fill('9876543210');
  await page.getByLabel('Email (optional)').fill('asha@example.com');
  await page.getByLabel('Notes for the rider').fill('Ring the bell at gate B');
  await page.getByLabel(/I accept the terms and the cancellation policy/).check();
}

test.describe('delivery multi-context customer + rider + admin E2E (Chunk 7.7)', () => {
  test('customer books, rider accepts/completes, customer tracking updates live and admin inspects/refreshes', async ({
    browser,
  }) => {
    const state = createDeliveryMultiContextState();
    const customerCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      serviceWorkers: 'block',
    });
    const riderCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      serviceWorkers: 'block',
      permissions: ['geolocation'],
      geolocation: { latitude: 12.9716, longitude: 77.5946, accuracy: 8 },
    });
    const adminCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      serviceWorkers: 'block',
    });
    try {
      const customerPage = await customerCtx.newPage();
      const riderPage = await riderCtx.newPage();
      const adminPage = await adminCtx.newPage();
      await Promise.all([
        installDeliveryMultiContextBackend(customerPage, state),
        installDeliveryMultiContextBackend(riderPage, state),
        installDeliveryMultiContextBackend(adminPage, state),
      ]);
      await riderPage.addInitScript((token) => {
        localStorage.setItem('wh-rider-access-token', token);
      }, DELIVERY_RIDER_TOKEN);
      await seedAdminSession(adminPage);

      // ---- 1) Customer books through the public delivery desk ----
      await customerPage.goto('/delivery', { waitUntil: 'domcontentloaded' });
      await expect(
        customerPage.getByRole('heading', { name: 'Send it across town, transparently.' }),
      ).toBeVisible();
      await fillParcelFields(customerPage);
      await customerPage.getByTestId('delivery-check-submit').click();
      await expect(customerPage.getByTestId('delivery-quote')).toBeVisible();
      await expect(customerPage.getByTestId('delivery-quote-total')).toContainText('139.24');
      await fillContactFields(customerPage);
      await customerPage.getByTestId('delivery-book-submit').click();
      const bookingCard = customerPage.getByTestId('delivery-booking-card');
      await expect(bookingCard).toBeVisible();
      await expect(customerPage.getByTestId('delivery-booking-reference')).toHaveText(
        DELIVERY_JOB_NUMBER,
      );
      await expect(customerPage.getByTestId('delivery-tracking-link')).toHaveAttribute(
        'href',
        `https://track.example.test/delivery/track/${DELIVERY_TRACKING_TOKEN}`,
      );
      expect(state.bookCalls).toHaveLength(1);
      expect(state.bookCalls[0].key).toMatch(/^[A-Za-z0-9._:-]{8,128}$/);
      expect(state.booked).toBe(true);
      await assertBasicA11y(customerPage, 'customer booking');

      // ---- 2) Rider opens the PWA shell in a separate mobile context and accepts ----
      await riderPage.goto('/rider', { waitUntil: 'domcontentloaded' });
      await expect(riderPage.getByTestId('rider-app-shell')).toBeVisible();
      await expect(riderPage.locator('link[rel="manifest"]')).toHaveAttribute(
        'href',
        '/manifest-rider.webmanifest',
      );
      await expect(riderPage.getByTestId('rider-home-page')).toBeVisible();
      const offerCard = riderPage.locator(
        `[data-testid="rider-offer-card"][data-offer-id="${DELIVERY_OFFER_ID}"]`,
      );
      await expect(offerCard).toBeVisible();
      await expect(offerCard).toContainText('MG Road, Bengaluru');
      await expect(offerCard).toContainText('Prepaid');
      await offerCard.getByTestId('rider-offer-accept').click();
      await expect(riderPage.getByTestId('rider-active-job-panel')).toHaveAttribute(
        'data-status',
        'en_route_pickup',
      );
      await assertNoHorizontalOverflow(riderPage, 'rider mobile offer/active job');
      expect(state.commits).toEqual(['booked->en_route_pickup']);

      // ---- 3) Customer tracking loads verified rider/location with masked PII ----
      await customerPage.goto(`/delivery/track/${encodeURIComponent(DELIVERY_TRACKING_TOKEN)}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(customerPage.getByTestId('delivery-tracking-page')).toBeVisible();
      await expect(customerPage.getByTestId('delivery-tracking-status')).toHaveAttribute(
        'data-status',
        'en_route_pickup',
      );
      await expect(customerPage.getByTestId('delivery-tracking-status')).toContainText(
        'Rider en route to pickup',
      );
      await expect(customerPage.getByTestId('delivery-tracking-rider')).toContainText('Asha Rider');
      await expect(customerPage.getByTestId('delivery-masked-phone')).toHaveText('98******10');
      await expect(customerPage.getByTestId('delivery-tracking-location')).toContainText('12.95100');
      await expect(customerPage.locator('body')).not.toContainText('9876543210');
      await assertBasicA11y(customerPage, 'customer tracking');

      // Rider advances pickup; the open customer tracking page updates from polling.
      await riderPage.getByTestId('rider-mark-arrived-pickup').click();
      await expect(riderPage.getByTestId('rider-active-job-panel')).toHaveAttribute(
        'data-status',
        'arrived_pickup',
      );
      await riderPage.getByLabel('Pickup OTP').fill('123456');
      await riderPage.getByLabel('Pickup photo references').fill('pickup_photo_1, pickup_photo_2');
      await riderPage.getByTestId('rider-pickup-submit').click();
      await expect(riderPage.getByTestId('rider-active-job-panel')).toHaveAttribute(
        'data-status',
        'in_transit',
      );
      expect(state.status).toBe('in_transit');
      expect(state.commits).toEqual([
        'booked->en_route_pickup',
        'en_route_pickup->arrived_pickup',
        'arrived_pickup->in_transit',
      ]);
      await expect(customerPage.getByTestId('delivery-tracking-status')).toHaveAttribute(
        'data-status',
        'in_transit',
        { timeout: 20_000 },
      );
      await expect(customerPage.getByTestId('delivery-tracking-status')).toContainText('In transit');

      // ---- 4) Admin live ops sees the same in-transit job and drawer overlay ----
      await adminPage.goto('/admin/delivery/ops', { waitUntil: 'domcontentloaded' });
      await expect(adminPage.getByRole('heading', { name: 'Delivery live ops' })).toBeVisible({
        timeout: 20_000,
      });
      const jobRow = adminPage.getByTestId(`ops-job-${DELIVERY_JOB_ID}`);
      await expect(jobRow).toContainText(DELIVERY_JOB_NUMBER);
      await expect(jobRow).toContainText('in transit');
      await expect(jobRow).toContainText('Rider Asha Rider (rider_multi_1)');
      await expect(adminPage.getByTestId(`ops-rider-${DELIVERY_RIDER_ID}`)).toContainText(
        `Active job: ${DELIVERY_JOB_ID}`,
      );
      await assertBasicA11y(adminPage, 'admin live ops');

      await jobRow.click();
      const drawer = adminPage.getByRole('dialog', { name: new RegExp(DELIVERY_JOB_NUMBER) });
      await expect(drawer).toBeVisible();
      await expect(drawer).toHaveAttribute('aria-modal', 'true');
      await expect(adminPage.getByTestId('ops-job-detail')).toContainText('asg_multi_1');
      await expect(adminPage.getByTestId('ops-job-detail')).toContainText('off_multi_1');
      await expect(adminPage.getByTestId('ops-job-detail')).toContainText('in_transit');
      // Overlay keyboard close + focus restore.
      await adminPage.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await expect(jobRow).toBeFocused();

      // ---- 5) Rider completes arrival/drop proof in mobile context ----
      await riderCtx.setGeolocation({ latitude: 12.9352, longitude: 77.6245, accuracy: 9 });
      await riderPage.getByTestId('rider-mark-arrived-drop').click();
      await expect(riderPage.getByTestId('rider-active-job-panel')).toHaveAttribute(
        'data-status',
        'arrived_drop',
      );
      await riderPage.getByLabel('Drop OTP').fill('123456');
      await riderPage.getByLabel('Delivery photo references').fill('drop_photo_1');
      await riderPage.getByLabel('Signature reference').fill('signature_ref_1');
      await riderPage.getByLabel('Receiver name').fill('Asha');
      await riderPage.getByTestId('rider-deliver-submit').click();
      await expect(riderPage.getByTestId('rider-page-notice')).toContainText(
        'Delivery completed and proof captured.',
      );
      await expect(riderPage.getByTestId('rider-no-active-job')).toBeVisible();
      expect(state.status).toBe('delivered');

      // ---- 6) Customer tracking polling receives delivered + terminal receipt ----
      await expect(customerPage.getByTestId('delivery-tracking-status')).toHaveAttribute(
        'data-status',
        'delivered',
        { timeout: 25_000 },
      );
      await expect(customerPage.getByTestId('delivery-tracking-status')).toContainText('Delivered');
      await expect(customerPage.getByTestId('delivery-tracking-receipt')).toBeVisible();
      await expect(customerPage.getByTestId('delivery-tracking-receipt')).toContainText('139.24');
      await expect(customerPage.getByTestId('delivery-receipt-payment-status')).toContainText('paid');
      await expect(customerPage.getByTestId('delivery-proof-drop')).toContainText('Verified');

      // ---- 7) Admin refresh reflects terminal completion (job leaves pending board) ----
      await adminPage.getByTestId('ops-refresh').click();
      await expect(adminPage.getByTestId(`ops-job-${DELIVERY_JOB_ID}`)).toHaveCount(0);
      await expect(adminPage.getByTestId('ops-job-list')).toContainText('No pending delivery jobs.');
    } finally {
      await Promise.allSettled([customerCtx.close(), riderCtx.close(), adminCtx.close()]);
    }
  });

  test('mobile rider PWA/a11y + error recovery and admin skeleton/error/retry/drawer overlay', async ({
    browser,
  }) => {
    const state = createDeliveryMultiContextState();
    state.booked = true;
    state.status = 'booked';
    state.timeline = [{ status: 'booked', at: '2026-12-20T10:00:00.000Z' }];

    const riderCtx: BrowserContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      serviceWorkers: 'block',
      permissions: ['geolocation'],
      geolocation: { latitude: 12.9716, longitude: 77.5946, accuracy: 8 },
    });
    const adminCtx: BrowserContext = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      serviceWorkers: 'block',
    });
    try {
      // ---- Rider mobile PWA shell, offline banner, accessibility and error retry ----
      const riderPage = await riderCtx.newPage();
      const riderState = createDeliveryMultiContextState();
      riderState.booked = true;
      riderState.status = 'booked';
      riderState.timeline = [{ status: 'booked', at: '2026-12-20T10:00:00.000Z' }];
      let failOffersOnce = true;
      await installDeliveryMultiContextBackend(riderPage, riderState, {
        onRequest: async ({ path, method, json }) => {
          if (failOffersOnce && method === 'GET' && path.endsWith('/rider/offers')) {
            failOffersOnce = false;
            await json({ code: 'OFFERS_UNAVAILABLE', message: 'Offers temporarily unavailable' }, 503);
            return true;
          }
          return false;
        },
      });
      await riderPage.addInitScript((token) => {
        localStorage.setItem('wh-rider-access-token', token);
      }, DELIVERY_RIDER_TOKEN);

      const manifest = await (await riderPage.request.get('/manifest-rider.webmanifest')).json();
      expect(manifest).toMatchObject({
        name: 'WheelHouse Rider',
        start_url: '/rider',
        scope: '/rider',
        display: 'standalone',
      });
      await riderPage.goto('/rider', { waitUntil: 'domcontentloaded' });
      await expect(riderPage.getByTestId('rider-app-shell')).toBeVisible();
      await expect(riderPage.locator('link[rel="manifest"]')).toHaveAttribute(
        'href',
        '/manifest-rider.webmanifest',
      );
      await expect(riderPage.getByTestId('rider-job-flow-page')).toBeVisible();
      // The first offers load fails -> honest inline error with refresh recovery.
      await expect(riderPage.getByTestId('rider-page-error')).toContainText(
        'Offers temporarily unavailable',
      );
      await riderPage.getByTestId('rider-flow-refresh').click();
      await expect(riderPage.getByTestId('rider-page-error')).toHaveCount(0);
      await expect(riderPage.getByTestId('rider-offer-card')).toBeVisible();

      // Accessibility: skip link, named buttons/nav, landmarks and no overflow.
      await expect(riderPage.getByRole('link', { name: /Skip to rider content/i })).toBeAttached();
      await expect(riderPage.getByRole('navigation', { name: 'Rider app sections' })).toBeVisible();
      const unnamedRider = await riderPage.locator('button').evaluateAll((buttons) =>
        buttons.filter((button) => {
          const text = (button.textContent || '').trim();
          return !text && !button.getAttribute('aria-label') && !button.getAttribute('title');
        }).length,
      );
      expect(unnamedRider).toBe(0);
      await expect(riderPage.locator('main')).toBeVisible();
      await expect(riderPage.locator('h1').first()).toBeVisible();
      await assertNoHorizontalOverflow(riderPage, 'rider PWA mobile shell');

      // Offline/online PWA banner transitions.
      await riderPage.evaluate(() => window.dispatchEvent(new Event('offline')));
      await expect(riderPage.getByTestId('rider-offline-banner')).toContainText('You are offline');
      await expect(riderPage.getByTestId('rider-online-chip')).toHaveAttribute('data-online', 'false');
      await riderPage.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(riderPage.getByTestId('rider-offline-banner')).toHaveCount(0);
      await expect(riderPage.getByTestId('rider-online-chip')).toHaveAttribute('data-online', 'true');

      // ---- Admin skeleton -> error -> retry -> detail skeleton -> retry/overlay ----
      const adminPage = await adminCtx.newPage();
      await seedAdminSession(adminPage);
      const adminState = createDeliveryMultiContextState();
      adminState.booked = true;
      adminState.offerAccepted = true;
      adminState.status = 'in_transit';
      adminState.proofPickup = true;
      adminState.seq = 3;
      adminState.timeline = [
        { status: 'booked', at: '2026-12-20T10:00:00.000Z', note: 'Booking confirmed' },
        { status: 'en_route_pickup', at: '2026-12-20T10:02:00.000Z', note: 'Rider accepted' },
        { status: 'in_transit', at: '2026-12-20T10:04:00.000Z', note: 'Picked up' },
      ];
      let liveAttempts = 0;
      let detailAttempts = 0;
      await installDeliveryMultiContextBackend(adminPage, adminState, {
        onRequest: async ({ path, method, json }) => {
          if (method === 'GET' && path.endsWith('/admin/delivery/ops/live')) {
            liveAttempts += 1;
            if (liveAttempts === 1) {
              await new Promise((resolve) => setTimeout(resolve, 700));
              await json(
                { code: 'DELIVERY_OPS_UNAVAILABLE', message: 'Live ops board temporarily unavailable' },
                503,
              );
              return true;
            }
          }
          if (
            method === 'GET' &&
            path.endsWith(`/admin/delivery/jobs/${DELIVERY_JOB_ID}`)
          ) {
            detailAttempts += 1;
            if (detailAttempts === 1) {
              await new Promise((resolve) => setTimeout(resolve, 600));
              await json(
                { code: 'DELIVERY_JOB_DETAIL_UNAVAILABLE', message: 'Job detail temporarily unavailable' },
                503,
              );
              return true;
            }
          }
          return false;
        },
      });

      await adminPage.goto('/admin/delivery/ops', { waitUntil: 'domcontentloaded' });
      await expect(adminPage.getByRole('heading', { name: 'Delivery live ops' })).toBeVisible({
        timeout: 20_000,
      });
      // Skeleton while the delayed first live request is in flight.
      await expect(adminPage.locator('[aria-label="Loading live ops"]')).toBeVisible();
      await expect(adminPage.getByRole('alert').first()).toContainText(
        'Live ops board temporarily unavailable',
      );
      // Retry loads the board (skeleton removed, data visible).
      await adminPage.getByRole('button', { name: 'Retry' }).first().click();
      await expect(adminPage.getByTestId('ops-summary')).toBeVisible();
      await expect(adminPage.locator('[aria-label="Loading live ops"]')).toHaveCount(0);
      await expect(adminPage.getByTestId(`ops-job-${DELIVERY_JOB_ID}`)).toBeVisible();

      // Opening the job loads the detail drawer with a skeleton, then error + retry.
      await adminPage.getByTestId(`ops-job-${DELIVERY_JOB_ID}`).click();
      const drawer = adminPage.getByRole('dialog').first();
      await expect(drawer).toBeVisible();
      await expect(adminPage.locator('[aria-label="Loading job detail"]')).toBeVisible();
      await expect(drawer.getByText("Couldn't load this section")).toBeVisible();
      await drawer.getByRole('button', { name: 'Retry' }).click();
      await expect(adminPage.getByTestId('ops-job-detail')).toBeVisible();
      await expect(drawer).toContainText(DELIVERY_JOB_NUMBER);
      await expect(adminPage.getByTestId('ops-job-detail')).toContainText('asg_multi_1');
      await expect(adminPage.getByTestId('ops-job-detail')).toContainText('off_multi_1');

      // Drawer is modal, has a named close button, Escape closes it and restores focus.
      await expect(drawer).toHaveAttribute('aria-modal', 'true');
      await expect(drawer.getByRole('button', { name: 'Close panel' })).toBeVisible();
      await adminPage.keyboard.press('Escape');
      await expect(drawer).toBeHidden();
      await expect(adminPage.getByTestId(`ops-job-${DELIVERY_JOB_ID}`)).toBeFocused();
      await assertBasicA11y(adminPage, 'admin live ops recovery');
      expect(state.booked).toBe(true);
    } finally {
      await Promise.allSettled([riderCtx.close(), adminCtx.close()]);
    }
  });
});
