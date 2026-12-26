import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import {
  API_BASE,
  BASE_URL,
  BLR,
  LOCAL_HOPS,
  REALTIME_JOB_OTP,
  adminRedispatch,
  apiRiderLocationPing,
  apiRiderOffline,
  assertNoPageErrors,
  attachErrorMonitor,
  createDeliveryBookingApi,
  dismissCookies,
  fillDeliveryContact,
  fillDeliveryParcel,
  fillDeliveryRoute,
  findJobByNumber,
  loginSeededCustomerInBrowser,
  loginStaffViaUi,
  riderLoginViaUi,
  uniquePhone,
} from './helpers/realtime-e2e';

/**
 * Rapido-style visual watch tour (headed browser).
 *
 * Every step is shown in the browser for E2E_WATCH_SECONDS (default 25s, as
 * requested) with an on-page overlay banner (step number, title, details and
 * countdown) so the whole driver-booking -> customer-booking journey can be
 * watched and analysed in real time. The tour also logs a timestamped step
 * summary to the test output.
 *
 * Run (real backend + Vite frontend required; the tour extends the offer TTL
 * so the 25s dwell fits: DELIVERY_DISPATCH_OFFER_TTL_SECONDS=180 in the backend):
 *   npx playwright test -c playwright.realtime.config.ts \
 *     e2e/delivery-rapido-watch-tour.spec.ts --project=desktop-chrome --headed
 */
const WATCH_SECONDS = Math.max(1, Number(process.env.E2E_WATCH_SECONDS ?? 25));
const SHOT_DIR = 'test-results/watch-tour-screenshots';
mkdirSync(SHOT_DIR, { recursive: true });

const tourLog: Array<{ step: number; at: string; title: string; detail?: string }> = [];

function stepLabel(step: number): string {
  return String(step).padStart(2, '0');
}

async function watch(
  page: Page,
  step: number,
  title: string,
  detail = '',
  options: { testId?: string; seconds?: number } = {},
): Promise<void> {
  const seconds = Math.max(1, options.seconds ?? WATCH_SECONDS);
  if (options.testId) {
    await page.getByTestId(options.testId).first().scrollIntoViewIfNeeded().catch(() => undefined);
  }
  const at = new Date().toISOString();
  tourLog.push({ step, at, title, ...(detail ? { detail } : {}) });
  await page
    .evaluate(
      ({ step, title, detail, seconds }) => {
        let el = document.getElementById('e2e-watch-overlay');
        if (!el) {
          el = document.createElement('div');
          el.id = 'e2e-watch-overlay';
          el.setAttribute('data-testid', 'e2e-watch-overlay');
          el.style.cssText =
            'position:fixed;left:12px;right:12px;top:12px;z-index:2147483647;background:rgba(10,36,31,.95);color:#fff;border:1px solid #7ee2c4;border-radius:14px;padding:12px 16px;font:600 13px/1.45 system-ui,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,.35);pointer-events:none';
          document.body.appendChild(el);
        }
        let remaining = seconds;
        const render = () => {
          el!.innerHTML =
            `<div style="font-size:10px;letter-spacing:.16em;text-transform:uppercase;color:#8fe3cb">Rapido-style watch tour · step ${String(
              step,
            ).padStart(2, '0')} · ${remaining}s</div>` +
            `<div style="font-size:16px;font-weight:800;margin-top:2px">${title}</div>` +
            (detail
              ? `<div style="margin-top:4px;color:#cfe9df;font-weight:500">${detail}</div>`
              : '');
        };
        render();
        const timer = window.setInterval(() => {
          remaining -= 1;
          if (remaining <= 0) {
            window.clearInterval(timer);
            remaining = 0;
          }
          render();
        }, 1000);
        (window as any).__e2eWatchTimer = timer;
      },
      { step, title, detail, seconds },
    );
  console.log(`[watch ${stepLabel(step)}] ${at} ${title}${detail ? ` | ${detail}` : ''} (${seconds}s)`);
  await page.waitForTimeout(seconds * 1000);
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${SHOT_DIR}/${name}.png`, fullPage: false }).catch(() => undefined);
}

async function dispatchToRider(
  request: APIRequestContext,
  jobNumber: string,
  riderId: string,
  reason: string,
): Promise<{ jobId: string; offerId: string }> {
  const job = await findJobByNumber(request, jobNumber);
  const jobId = String(job.jobId);
  const redispatch = await adminRedispatch(request, jobId, reason);
  const offer = (redispatch.dispatchedOffers ?? []).find((row: any) => String(row.riderId) === riderId);
  expect(
    offer,
    `expected offer for ${riderId}: ${JSON.stringify(redispatch).slice(0, 1200)}`,
  ).toBeTruthy();
  return { jobId, offerId: String(offer.offerId) };
}

/**
 * Refresh the rider heartbeat with a real server-verified location ping.
 * The 25s-per-step tour easily exceeds the 45s stale-heartbeat window while
 * dwelling on a step, which would auto-offline the rider before dispatch.
 */
async function keepRiderFresh(
  request: APIRequestContext,
  riderToken: string,
  geo: { lat: number; lng: number },
): Promise<void> {
  const ping = await apiRiderLocationPing(request, riderToken, {
    lat: geo.lat,
    lng: geo.lng,
    seq: Date.now(),
  });
  expect(ping.status, JSON.stringify(ping.body)).toBe(202);
  expect(ping.body?.accepted, JSON.stringify(ping.body)).toBe(true);
}

test.describe('Rapido-style visual watch tour (real backend, 25s per step)', () => {
  test('driver booking <-> customer booking complete journey, every step visible', async ({ browser, request }) => {
    test.setTimeout(25 * 60_000);
    const hop = LOCAL_HOPS[0];
    const runLabel = `watch-${Date.now().toString(36)}`;
    const customerCtx = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 1440, height: 900 },
      serviceWorkers: 'block',
    });
    const riderCtx = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 390, height: 844 },
      serviceWorkers: 'block',
      permissions: ['geolocation'],
      geolocation: { latitude: hop.geo.lat, longitude: hop.geo.lng, accuracy: 8 },
    });
    const adminCtx = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 1440, height: 900 },
      serviceWorkers: 'block',
    });
    const customer = await customerCtx.newPage();
    const customerMonitor = attachErrorMonitor(customer, `${runLabel}:customer`);
    // Rider/admin windows are opened lazily at their first step: long-idle
    // headed windows can be closed or reclaimed by the OS/browser.
    let rider!: Page;
    let admin!: Page;
    let riderMonitor!: ReturnType<typeof attachErrorMonitor>;
    let adminMonitor!: ReturnType<typeof attachErrorMonitor>;
    const ensureRider = async (): Promise<Page> => {
      if (!rider) {
        rider = await riderCtx.newPage();
        riderMonitor = attachErrorMonitor(rider, `${runLabel}:rider`);
      }
      return rider;
    };
    const ensureAdmin = async (): Promise<Page> => {
      if (!admin) {
        admin = await adminCtx.newPage();
        adminMonitor = attachErrorMonitor(admin, `${runLabel}:admin`);
      }
      return admin;
    };

    let step = 0;
    let riderToken = '';
    let jobId = '';
    let trackingToken = '';
    let delivered = false;
    try {
      // ---------- Signed-in customer books a delivery ----------
      await loginSeededCustomerInBrowser(customer);
      await customer.goto('/delivery', { waitUntil: 'domcontentloaded' });
      await expect(
        customer.getByRole('heading', { name: 'Send it across town, transparently.' }),
      ).toBeVisible({ timeout: 25_000 });
      await dismissCookies(customer);
      await watch(
        customer,
        ++step,
        'Customer opens the delivery desk',
        'Public booking screen (no login) - pickup/drop, parcel, contact and tracking link.',
        { testId: 'delivery-check-submit' },
      );

      await fillDeliveryRoute(customer, hop.pinA, hop.areaA, hop.pinB, hop.areaB);
      await watch(
        customer,
        ++step,
        'Customer enters pickup and drop',
        `${hop.areaA} (${hop.pinA}) -> ${hop.areaB} (${hop.pinB}) in ${hop.city}.`,
      );

      await fillDeliveryParcel(customer, { description: `Watch tour ${runLabel}` });
      await watch(
        customer,
        ++step,
        'Customer enters parcel details',
        'Small parcel, 2 kg, dimensions, declared value and prohibited-item attestation.',
      );

      await customer.getByTestId('delivery-check-submit').click();
      await expect(customer.getByTestId('delivery-serviceability-result')).toContainText(
        'Serviceable',
        { timeout: 25_000 },
      );
      await watch(
        customer,
        ++step,
        'Serviceability verified',
        'Server checks road distance, service zone and eligible vehicle classes.',
        { testId: 'delivery-serviceability-result' },
      );

      await expect(customer.getByTestId('delivery-quote')).toBeVisible({ timeout: 25_000 });
      await watch(
        customer,
        ++step,
        'Itemised quote ready',
        'Base fare, distance slabs, GST, cancellation schedule, insurance disclosure.',
        { testId: 'delivery-quote' },
      );

      const customerPhone = uniquePhone('98765');
      await fillDeliveryContact(customer, {
        name: 'Asha Rao',
        phone: customerPhone,
        email: 'asha.watch@example.test',
        notes: `${hop.city} watch tour`,
      });
      await watch(
        customer,
        ++step,
        'Customer adds contact and accepts terms',
        'Prepaid only (COD is off by decision D7); no real money is charged in dev mode.',
      );

      await customer.getByTestId('delivery-book-submit').click();
      await expect(customer.getByTestId('delivery-booking-card')).toBeVisible({ timeout: 25_000 });
      const jobNumber = (await customer.getByTestId('delivery-booking-reference').innerText()).trim();
      const trackingHref = (await customer.getByTestId('delivery-tracking-link').getAttribute('href')) ?? '';
      expect(trackingHref).toContain('/delivery/track/');
      const trackUrl = new URL(trackingHref, BASE_URL);
      trackingToken = decodeURIComponent(trackUrl.pathname.split('/').filter(Boolean).pop() ?? '');
      await watch(
        customer,
        ++step,
        'Booking confirmed',
        `Reference ${jobNumber}; dev payment disclosure shown; tracking link issued.`,
        { testId: 'delivery-booking-card' },
      );
      await shot(customer, `${runLabel}-01-booked`);

      await customer.goto(`${trackUrl.pathname}${trackUrl.search}`, { waitUntil: 'domcontentloaded' });
      await expect(customer.getByTestId('delivery-tracking-status')).toHaveAttribute(
        'data-status',
        'booked',
        { timeout: 20_000 },
      );
      await watch(
        customer,
        ++step,
        'Customer opens the tracking page',
        'Verified token-scoped read model; realtime socket connects with SSE/polling fallback.',
        { testId: 'delivery-tracking-status' },
      );

      // ---------- Rider (driver) signs in ----------
      await ensureRider();
      await rider.goto('/rider', { waitUntil: 'domcontentloaded' });
      await expect(rider.getByTestId('rider-auth-screen')).toBeVisible();
      await watch(
        rider,
        ++step,
        'Driver opens the rider app',
        'Phone OTP sign-in screen (rider namespace, separate from staff auth).',
        { testId: 'rider-auth-screen' },
      );
      riderToken = await riderLoginViaUi(rider, hop.rider.phone, hop.geo);
      await watch(
        rider,
        ++step,
        'Driver signed in',
        'Rider home dashboard with plan, earnings and job navigation.',
        { testId: 'rider-home-page' },
      );

      await rider.getByTestId('rider-nav-shift').click();
      await expect(rider.getByTestId('rider-shift-page')).toBeVisible({ timeout: 20_000 });
      await expect(rider.getByTestId('rider-availability-panel')).toHaveAttribute(
        'data-can-go-online',
        'true',
        { timeout: 20_000 },
      );
      await rider.getByTestId('rider-go-online').click();
      await expect(rider.getByTestId('rider-availability-panel')).toHaveAttribute(
        'data-status',
        /ONLINE|IDLE/,
        { timeout: 20_000 },
      );
      await watch(
        rider,
        ++step,
        'Driver goes online',
        'Availability ONLINE with a fresh heartbeat; GPS panel stays foreground-only on the PWA.',
        { testId: 'rider-availability-panel' },
      );

      // ---------- Admin dispatches ----------
      await ensureAdmin();
      await loginStaffViaUi(admin);
      await admin.goto('/admin/delivery/ops', { waitUntil: 'domcontentloaded' });
      await expect(admin.getByTestId('ops-summary')).toBeVisible({ timeout: 30_000 });
      await watch(
        admin,
        ++step,
        'Admin opens the live ops board',
        'Riders, pending jobs, zone heatmap and SLA timers (tenant scoped).',
        { testId: 'ops-summary' },
      );

      await keepRiderFresh(request, riderToken, hop.geo);
      const dispatched = await dispatchToRider(request, jobNumber, hop.rider.riderId, `Watch tour ${runLabel}`);
      jobId = dispatched.jobId;
      await admin.getByTestId('ops-refresh').click();
      await expect(admin.getByTestId(`ops-job-${jobId}`)).toBeVisible({ timeout: 20_000 });
      await watch(
        admin,
        ++step,
        'Admin dispatches the job to the online driver',
        'Wave dispatch (API call; the ops redispatch button is intentionally not auto-clicked).',
        { testId: `ops-job-${jobId}` },
      );

      // ---------- Rider offer + accept ----------
      // Heartbeat refresh: the 25s dwells exceed the 45s stale window.
      await keepRiderFresh(request, riderToken, hop.geo);
      await rider.goto('/rider/jobs', { waitUntil: 'domcontentloaded' });
      const offerCard = rider
        .locator('[data-testid="rider-offer-card"]')
        .filter({ hasText: hop.areaA })
        .first();
      await expect(offerCard).toBeVisible({ timeout: 20_000 });
      await watch(
        rider,
        ++step,
        'Driver sees the live offer',
        'Upfront card: areas, road km, fare, net earnings, prepaid mode and countdown (no full address yet).',
        { testId: 'rider-offer-card' },
      );

      // The dispatch offer TTL is normally 15s, shorter than the 25s visual
      // dwell. The tour runs with DELIVERY_DISPATCH_OFFER_TTL_SECONDS=180 so
      // the watched offer stays valid; if it was still expired, re-issue one
      // (heartbeat refreshed first) and accept immediately.
      if (await offerCard.getByTestId('rider-offer-accept').isDisabled()) {
        await keepRiderFresh(request, riderToken, hop.geo);
        await adminRedispatch(request, jobId, `Watch tour re-dispatch after offer TTL ${runLabel}`);
        await rider.getByTestId('rider-flow-refresh').click();
        await expect(offerCard.getByTestId('rider-offer-accept')).toBeEnabled({ timeout: 20_000 });
      }
      await keepRiderFresh(request, riderToken, hop.geo);
      await offerCard.getByTestId('rider-offer-accept').click();
      const panel = rider.getByTestId('rider-active-job-panel');      await expect(panel).toBeVisible({ timeout: 20_000 });
      await expect(panel).toHaveAttribute('data-status', 'en_route_pickup', { timeout: 15_000 });
      await watch(
        rider,
        ++step,
        'Driver accepts the offer',
        'Job becomes en_route_pickup with an assignment lease; full pickup/drop details unlock.',
        { testId: 'rider-active-job-panel' },
      );

      // ---------- Customer sees the assigned rider live ----------
      await expect(customer.getByTestId('delivery-tracking-status')).toHaveAttribute(
        'data-status',
        'en_route_pickup',
        { timeout: 25_000 },
      );
      const riderCard = customer.getByTestId('delivery-tracking-rider');
      await expect(riderCard).toBeVisible({ timeout: 20_000 });
      await watch(
        customer,
        ++step,
        'Customer sees the assigned driver live (no reload)',
        'Socket.IO tracking patch carries the safe rider snapshot (name, vehicle class, masked phone).',
        { testId: 'delivery-tracking-rider' },
      );
      await shot(customer, `${runLabel}-02-live-rider`);

      // ---------- Masked chat + masked call ----------
      const comm = rider.getByTestId('rider-comm-panel');
      await expect(comm).toBeVisible({ timeout: 15_000 });
      await comm.getByTestId('rider-chat-open').click();
      await expect(comm.getByTestId('rider-chat-thread')).toBeVisible({ timeout: 15_000 });
      await comm.getByTestId('rider-chat-input').fill(`Watch tour chat ${runLabel}`);
      await comm.getByTestId('rider-quick-reply').filter({ hasText: 'At the gate' }).click();
      await comm.getByTestId('rider-chat-send').click();
      await expect(comm.getByTestId('rider-chat-messages')).toContainText(`Watch tour chat ${runLabel}`, {
        timeout: 15_000,
      });
      await watch(
        rider,
        ++step,
        'Driver sends a masked chat message',
        'Message persisted and published to the job room; raw phone numbers never appear.',
        { testId: 'rider-chat-thread' },
      );

      await comm.getByTestId('rider-call-masked').click();
      await expect(comm.getByTestId('rider-call-session')).toBeVisible({ timeout: 15_000 });
      await watch(
        rider,
        ++step,
        'Driver starts a masked call session',
        'Relay/masked number only; dev placeholder is clearly labelled non-dialable.',
        { testId: 'rider-call-session' },
      );

      // ---------- Pickup handover ----------
      const pingPickup = await apiRiderLocationPing(request, riderToken, {
        lat: hop.geo.lat,
        lng: hop.geo.lng,
        seq: Date.now(),
        jobId,
      });
      expect(pingPickup.status).toBe(202);
      expect(pingPickup.body?.accepted, JSON.stringify(pingPickup.body)).toBe(true);
      await rider.getByTestId('rider-mark-arrived-pickup').click();
      await expect(panel).toHaveAttribute('data-status', 'arrived_pickup', { timeout: 20_000 });
      await expect(customer.getByTestId('delivery-tracking-status')).toHaveAttribute(
        'data-status',
        'arrived_pickup',
        { timeout: 25_000 },
      );
      await watch(
        rider,
        ++step,
        'Driver arrives at pickup (geofence verified)',
        'Server verifies a fresh accurate ping within the 100 m pickup geofence; customer sees it live.',
        { testId: 'rider-active-job-panel' },
      );

      await rider.getByLabel('Pickup OTP').fill(REALTIME_JOB_OTP);
      await rider.getByLabel('Pickup photo references').fill('pickup_photo_1, pickup_photo_2');
      await rider.getByTestId('rider-pickup-submit').click();
      await expect(panel).toHaveAttribute('data-status', 'in_transit', { timeout: 20_000 });
      await watch(
        rider,
        ++step,
        'Pickup OTP + parcel photos verified',
        'OTP is hashed, single-use and attempt-limited; proof stored privately; parcel is in transit.',
        { testId: 'rider-active-job-panel' },
      );

      // ---------- Drop handover ----------
      const pingDrop = await apiRiderLocationPing(request, riderToken, {
        lat: hop.geo.lat,
        lng: hop.geo.lng,
        seq: Date.now() + 1000,
        jobId,
      });
      expect(pingDrop.body?.accepted, JSON.stringify(pingDrop.body)).toBe(true);
      await rider.getByTestId('rider-mark-arrived-drop').click();
      await expect(panel).toHaveAttribute('data-status', 'arrived_drop', { timeout: 20_000 });
      await watch(
        rider,
        ++step,
        'Driver arrives at drop',
        'Geofence-verified arrival at the drop location; customer tracking follows live.',
        { testId: 'rider-active-job-panel' },
      );

      await rider.getByLabel('Drop OTP').fill(REALTIME_JOB_OTP);
      await rider.getByLabel('Delivery photo references').fill('drop_photo_1');
      await rider.getByLabel('Signature reference').fill('signature_ref_watch');
      await rider.getByLabel('Receiver name').fill('Asha Rao');
      await rider.getByTestId('rider-deliver-submit').click();
      await expect(rider.getByTestId('rider-page-notice')).toContainText(/completed/i, {
        timeout: 20_000,
      });
      delivered = true;
      await watch(
        rider,
        ++step,
        'Delivery completed with drop OTP + signature',
        'Job delivered, rider released, earnings recorded once; customer receipt appears.',
        { testId: 'rider-page-notice' },
      );

      // ---------- Customer delivered view ----------
      await expect(customer.getByTestId('delivery-tracking-status')).toHaveAttribute(
        'data-status',
        'delivered',
        { timeout: 30_000 },
      );
      await expect(customer.getByTestId('delivery-tracking-receipt')).toBeVisible({ timeout: 20_000 });
      await watch(
        customer,
        ++step,
        'Customer sees delivered + receipt + verified proof',
        'Live patch applied from Socket.IO: status, pickup/drop proof and receipt without reload.',
        { testId: 'delivery-tracking-receipt' },
      );
      await shot(customer, `${runLabel}-03-delivered`);

      // ---------- Rating ----------
      await customer.getByTestId('delivery-action-rate').click();
      await expect(customer.getByTestId('delivery-action-form-rate')).toBeVisible();
      await customer.getByTestId('delivery-rate-option-5').click();
      await customer.getByTestId('delivery-rate-tag').filter({ hasText: 'On time' }).click();
      await customer.getByLabel('Rating comment').fill(`Watch tour ${runLabel} great delivery`);
      await watch(
        customer,
        ++step,
        'Customer prepares a 5-star rating',
        'Rating form with star choice, tags and comment; nothing is sent until confirm.',
        { testId: 'delivery-action-form-rate' },
      );
      await customer.getByTestId('delivery-action-confirm').click();
      await expect(customer.getByTestId('delivery-tracking-action-note')).toHaveAttribute(
        'data-tone',
        'success',
        { timeout: 20_000 },
      );
      await expect(customer.getByTestId('delivery-tracking-rating')).toContainText('Rated 5/5', {
        timeout: 20_000,
      });
      await watch(
        customer,
        ++step,
        'Rating recorded (once only)',
        'Token scoped + Idempotency-Key; rider weighted rating updated server-side.',
        { testId: 'delivery-tracking-rating' },
      );

      // ---------- Dispute ----------
      await customer.getByTestId('delivery-action-dispute').click();
      await expect(customer.getByTestId('delivery-action-form-dispute')).toBeVisible();
      await customer.getByTestId('delivery-dispute-reason-damaged').click();
      await customer.getByLabel('Dispute description').fill(`Watch tour ${runLabel} outer carton corner dented`);
      await customer.getByLabel('Dispute evidence references').fill('photo_evidence_1, photo_evidence_2');
      await watch(
        customer,
        ++step,
        'Customer prepares a dispute',
        'Reason, description and evidence references; SLA is started only on submit.',
        { testId: 'delivery-action-form-dispute' },
      );
      await customer.getByTestId('delivery-action-confirm').click();
      await expect(customer.getByTestId('delivery-dispute-summary')).toBeVisible({ timeout: 20_000 });
      await watch(
        customer,
        ++step,
        'Dispute opened and job moved to disputed',
        'Dispute record with SLA deadline; admin queue notified; customer sees the summary.',
        { testId: 'delivery-dispute-summary' },
      );

      // ---------- Cancellation on a second booking ----------
      const second = await createDeliveryBookingApi(request, {
        pinA: hop.pinA,
        areaA: hop.areaA,
        pinB: hop.pinB,
        areaB: hop.areaB,
        description: `Watch tour cancel ${runLabel}`,
      });
      const secondUrl = new URL(second.trackingUrl);
      const secondPage = await customerCtx.newPage();
      const secondMonitor = attachErrorMonitor(secondPage, `${runLabel}:cancel`);
      await secondPage.goto(`${secondUrl.pathname}${secondUrl.search}`, { waitUntil: 'domcontentloaded' });
      await expect(secondPage.getByTestId('delivery-tracking-status')).toBeVisible({ timeout: 20_000 });
      await watch(
        secondPage,
        ++step,
        'Second booking opened for cancellation',
        `Reference ${second.jobNumber} booked directly through the API for the cancel demo.`,
        { testId: 'delivery-tracking-status' },
      );
      await secondPage.getByTestId('delivery-action-cancel').click();
      await expect(secondPage.getByTestId('delivery-action-form-cancel')).toBeVisible();
      await secondPage.getByTestId('delivery-cancel-reason-changed_plan').click();
      await secondPage.getByLabel('Cancellation note').fill('Watch tour cancellation demo');
      await watch(
        secondPage,
        ++step,
        'Customer prepares a cancellation',
        'Reason chips + optional note; fee/refund are computed from the current stage.',
        { testId: 'delivery-action-form-cancel' },
      );
      await secondPage.getByTestId('delivery-action-confirm').click();
      await expect(secondPage.getByTestId('delivery-cancellation-summary')).toBeVisible({
        timeout: 20_000,
      });
      await watch(
        secondPage,
        ++step,
        'Cancellation recorded with fee/refund snapshot',
        'Refund is NOT executed by this endpoint (explicit disclosure); tracking shows cancelled.',
        { testId: 'delivery-cancellation-summary' },
      );
      assertNoPageErrors(secondMonitor);

      // ---------- Admin board final view ----------
      await admin.getByTestId('ops-refresh').click();
      await watch(
        admin,
        ++step,
        'Admin board after the delivery',
        'The job left the pending board; riders returned to idle/busy states.',
        { testId: 'ops-riders-board' },
      );

      assertNoPageErrors(customerMonitor);
      assertNoPageErrors(riderMonitor);
      assertNoPageErrors(adminMonitor);      console.log(`\nWatch tour finished: ${step} steps x ${WATCH_SECONDS}s visible.\n` +
        tourSteps().join('\n'));
    } finally {
      if (!delivered && jobId && trackingToken) {
        await customer.goto(`/delivery/track/${encodeURIComponent(trackingToken)}`, {
          waitUntil: 'domcontentloaded',
        }).catch(() => undefined);
      }
      if (riderToken) await apiRiderOffline(request, riderToken).catch(() => undefined);
      await Promise.allSettled([customerCtx.close(), riderCtx.close(), adminCtx.close()]);
    }
  });
});

function tourSteps(): string[] {
  return tourLog.map(
    (entry) => `  ${stepLabel(entry.step)} ${entry.at} ${entry.title}${entry.detail ? ` | ${entry.detail}` : ''}`,
  );
}
