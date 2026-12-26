import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import {
  API_BASE,
  BASE_URL,
  BLR,
  COMPANY_ID,
  CUSTOMERS,
  RIDERS,
  REALTIME_JOB_OTP,
  adminAuthHeaders,
  adminRedispatch,
  apiBookFromQuote,
  apiCustomerDevVerification,
  apiCustomerSession,
  apiPublicProofVerify,
  apiPublicRate,
  apiQuote,
  apiRiderAcceptOffer,
  apiRiderArrive,
  apiRiderDeliverVerify,
  apiRiderLocationPing,
  apiRiderOffline,
  apiRiderOnline,
  apiRiderPickupVerify,
  apiRiderSession,
  apiServiceability,
  apiTracking,
  assertNoPageErrors,
  attachErrorMonitor,
  createDeliveryBookingApi,
  dismissCookies,
  fillDeliveryContact,
  fillDeliveryParcel,
  fillDeliveryRoute,
  findJobByNumber,
  publicCancelBooking,
  uniquePhone,
} from './helpers/realtime-e2e';
import { WatchAllRecorder } from './helpers/watch-all';
import { runWatchAllFeatureCatalogue } from './helpers/watch-all-features';

/**
 * Watch-All: two-browser lifecycle: customer registration/booking + captain
 * registration, preferences and delivery, running side by side in two mobile
 * viewport contexts.
 *
 * Default run (`npm run test:e2e:watch-all`) is headed, holds each step for
 * E2E_WATCH_SECONDS (default 5s) on both pages with the recorder overlay,
 * takes a screenshot per step, and writes JSONL/timeline/JSON/Markdown/HTML
 * reports. `E2E_WATCH_HEADLESS=1` forces headless; `E2E_WATCH_SECONDS=0`
 * makes it a fast assertion-only regression.
 *
 * Runs isolated via `playwright.watch-all.config.ts` (auto-seeds the scratch
 * DB). For visual watch mode keep DELIVERY_DISPATCH_OFFER_TTL_SECONDS=180 on
 * the backend so offers do not expire while on screen, and
 * DELIVERY_MASKED_CALL_PROVIDER=stub for the labelled dev call placeholder.
 */
const RIDER = RIDERS.onboard;

async function setSideBySideWindow(
  browser: Browser,
  page: Page,
  bounds: { left: number; top: number; width: number; height: number },
): Promise<string> {
  try {
    const browserSession = await (browser as any).newBrowserCDPSession();
    const pageSession = await page.context().newCDPSession(page);
    const info = await pageSession.send('Target.getTargetInfo');
    const targetId = info?.targetInfo?.targetId;
    if (!targetId) throw new Error('no target id');
    const { windowId } = await browserSession.send('Browser.getWindowForTarget', { targetId });
    await browserSession.send('Browser.setWindowBounds', {
      windowId,
      bounds: { ...bounds, windowState: 'normal' },
    });
    const current = await browserSession.send('Browser.getWindowBounds', { windowId });
    return JSON.stringify(current?.bounds ?? bounds);
  } catch (error) {
    try {
      await page.evaluate(
        ({ left, top, width, height }) => {
          window.moveTo(left, top);
          window.resizeTo(width, height);
        },
        bounds,
      );
      return `fallback ${JSON.stringify(bounds)} (${error instanceof Error ? error.message : String(error)})`;
    } catch {
      return `unavailable ${JSON.stringify(bounds)} (${error instanceof Error ? error.message : String(error)})`;
    }
  }
}

test('watch-all: customer + captain side-by-side mobile lifecycle and full feature catalogue', async ({
  browser,
  request,
}, testInfo) => {
  test.setTimeout(120 * 60_000);
  const recorder = new WatchAllRecorder();
  const customerCtx = await browser.newContext({
    baseURL: BASE_URL,
    viewport: { width: 390, height: 760 },
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
  });
  const riderCtx = await browser.newContext({
    baseURL: BASE_URL,
    viewport: { width: 390, height: 760 },
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
    permissions: ['geolocation'],
    geolocation: { latitude: BLR.pickup.lat, longitude: BLR.pickup.lng, accuracy: 8 },
  });
  const customer = await customerCtx.newPage();
  const rider = await riderCtx.newPage();
  recorder.attachPages(customer, rider);
  // Chrome on Windows enforces a wider minimum window than the 390px mobile
  // viewport (observed ~516px outer width), so place the windows apart. Keep
  // the outer height within the 1536x864 desktop so every control is visible
  // without the window running off the bottom of the screen.
  const customerBounds = await setSideBySideWindow(browser, customer, {
    left: 10,
    top: 5,
    width: 430,
    height: 850,
  });
  const riderBounds = await setSideBySideWindow(browser, rider, {
    left: 560,
    top: 5,
    width: 430,
    height: 850,
  });
  recorder.setMeta({
    customerWindowBounds: customerBounds,
    riderWindowBounds: riderBounds,
    chromeVersion: String((browser as any).version?.() ?? 'unknown'),
    scratchDb: process.env.MONGODB_URI ?? recorder.meta.scratchDb,
  });
  const customerMonitor = attachErrorMonitor(customer, 'watch-all:customer');
  const riderMonitor = attachErrorMonitor(rider, 'watch-all:rider');
  const serverErrorUrls: string[] = [];
  for (const [label, page] of [
    ['customer', customer],
    ['rider', rider],
  ] as const) {
    page.on('response', (response) => {
      if (response.status() >= 500) {
        serverErrorUrls.push(`${label} ${response.status()} ${response.request().method()} ${response.url()}`);
      }
    });
  }

  let step = 0;
  const dwell = async (
    title: string,
    detail: string,
    sides: { customer?: string; rider?: string } = {},
  ): Promise<void> => {
    step += 1;
    await recorder.dwell({ title, detail, sides });
  };

  let riderToken = '';
  let jobId = '';
  let trackingToken = '';
  let delivered = false;
  let customerEmail = '';
  const customerPhone = uniquePhone('98765');
  const customerPassword = 'WatchPass#2026';
  // Real server-verified location ping keeps the captain heartbeat fresh across
  // long visual dwells (stale-heartbeat auto-offline window is 45s).
  const keepFresh = async () => {
    const ping = await apiRiderLocationPing(request, riderToken, {
      lat: BLR.pickup.lat,
      lng: BLR.pickup.lng,
      seq: Date.now(),
    });
    expect(ping.body?.accepted, JSON.stringify(ping.body)).toBe(true);
  };

  let testFailure: unknown = null;
  try {
    // ================= CUSTOMER REGISTRATION / VERIFY / LOGIN =================
    await customer.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await expect(customer.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible({
      timeout: 25_000,
    });
    await expect(customer.getByTestId('delivery-booking-auth-gate')).toBeVisible({ timeout: 20_000 });
    await expect(customer.getByTestId('delivery-check-submit')).toHaveCount(0);
    await dwell('Customer opens the delivery desk', 'Login-to-book: guest booking form is replaced by a customer sign-in gate.', {
      customer: 'Sign-in required before booking',
    });

    await customer.getByTestId('delivery-auth-register').click();
    await expect(customer.getByTestId('customer-register-page')).toBeVisible({ timeout: 20_000 });
    await expect(customer.getByRole('heading', { name: /Create a customer account/i })).toBeVisible();
    await dwell('Customer opens customer registration', 'Self-serve customer signup (separate from workspace /register).', {
      customer: 'Customer signup form',
    });

    await customer.getByTestId('customer-register-submit').click();
    await expect(customer.getByText('Full name is required').first()).toBeVisible();
    await dwell('Empty registration is rejected', 'Client-side required-field validation, no API call.', {
      customer: 'Submitted an empty signup form',
    });

    await customer.getByTestId('customer-register-name').fill('Watch Customer');
    await customer.getByTestId('customer-register-email').fill('not-an-email');
    await customer.getByTestId('customer-register-phone').fill('12345');
    await customer.getByTestId('customer-register-password').fill('short');
    await customer.getByTestId('customer-register-submit').click();
    await expect(customer.getByText('Enter a valid email address')).toBeVisible();
    await expect(customer.getByText(/10-digit Indian mobile number/i)).toBeVisible();
    await expect(customer.getByText('Password must be at least 8 characters')).toBeVisible();
    await expect(customer.getByText('You must accept the terms and privacy policy')).toBeVisible();
    await dwell('Invalid email / phone / password / terms refused', 'Field-level errors, nothing submitted.', {
      customer: 'Filled invalid signup values',
    });

    customerEmail = `watch.customer.${Date.now().toString(36)}@example.test`;
    await customer.getByTestId('customer-register-email').fill(customerEmail);
    await customer.getByTestId('customer-register-phone').fill(customerPhone);
    await customer.getByTestId('customer-register-password').fill(customerPassword);
    await customer.getByTestId('customer-register-terms').check();
    await customer.getByTestId('customer-register-submit').click();
    await expect(customer.getByTestId('customer-register-success')).toBeVisible({ timeout: 20_000 });
    await expect(customer.getByTestId('customer-register-success')).toContainText(/verification link/i);
    const unverifiedLogin = await request.post(`${API_BASE}/auth/login`, {
      data: { email: customerEmail, password: customerPassword, role: 'CUSTOMER' },
    });
    expect(unverifiedLogin.status()).toBe(401);
    expect(await unverifiedLogin.text()).toMatch(/Email verification is required/i);
    const anonymousBook = await request.post(`${API_BASE}/portal/marketplace/delivery/book`, {
      headers: { 'Idempotency-Key': `duo-anon-book-${Date.now().toString(36)}` },
      data: {
        quoteToken: 'x'.repeat(24),
        contact: { name: 'Watch Customer', phone: customerPhone },
        termsAccepted: true,
        paymentMode: 'prepaid',
      },
    });
    expect(anonymousBook.status()).toBe(401);
    await dwell('Customer account created - verification pending', `${customerEmail} created; unverified login refused (401) and guest booking is retired (401). Dev outbox email (no real email sent).`, {
      customer: 'Check-your-email state',
      rider: 'Not signed in yet',
    });

    const verification = await apiCustomerDevVerification(request, customerEmail);
    await customer.goto(
      `/verify-email?token=${encodeURIComponent(verification.token)}&next=${encodeURIComponent('/customer/login')}`,
      { waitUntil: 'domcontentloaded' },
    );
    await expect(customer.getByTestId('verify-email-status')).toHaveAttribute('data-status', 'verified', {
      timeout: 20_000,
    });
    await expect(customer.getByTestId('verify-email-status')).toContainText(/customer email is verified/i);
    await dwell('Customer verifies email', 'Real verification token from the dev outbox; unverified login was rejected.', {
      customer: 'Email verified',
      rider: 'Waiting for shifts',
    });

    await customer.goto('/customer/login?redirect=%2Fdelivery', { waitUntil: 'domcontentloaded' });
    await expect(customer.getByRole('heading', { name: 'Customer Sign In' })).toBeVisible({ timeout: 20_000 });
    await customer.getByRole('button', { name: /Email Address/i }).click();
    await customer.locator('#portal-email').fill(customerEmail);
    await customer.locator('#portal-password').fill(customerPassword);
    await customer.getByTestId('portal-login-submit').click();
    await expect(customer).toHaveURL(/\/delivery/, { timeout: 25_000 });
    await expect(customer.getByTestId('delivery-booking-signed-in')).toBeVisible({ timeout: 25_000 });
    await expect(customer.getByTestId('delivery-booking-signed-in')).toContainText(customerEmail);
    await expect(customer.getByTestId('delivery-booking-auth-gate')).toHaveCount(0);
    await dwell('Verified customer signs in and returns to booking', 'Login redirects back to /delivery; booking desk linked to the customer account.', {
      customer: 'Signed in at /delivery',
      rider: 'Captain not registered yet',
    });

    // ================= CAPTAIN REGISTRATION =================
    await rider.goto('/rider', { waitUntil: 'domcontentloaded' });
    await expect(rider.getByTestId('rider-auth-screen')).toBeVisible();
    await dwell('Captain opens the rider app', 'Separate rider auth namespace (phone OTP).', {
      rider: 'Rider sign-in screen',
    });

    await rider.getByTestId('rider-phone-input').fill('123');
    await rider.getByTestId('rider-request-otp').click();
    await expect(rider.getByTestId('rider-auth-error')).toContainText('10-digit Indian mobile');
    await dwell('Invalid captain phone refused', 'Client-side 10-digit Indian mobile validation.', {
      rider: 'Entered an invalid phone',
    });

    await rider.getByTestId('rider-phone-input').fill(RIDER.phone);
    await rider.getByTestId('rider-request-otp').click();
    await expect(rider.getByTestId('rider-auth-notice')).toContainText('OTP sent', { timeout: 20_000 });
    await dwell('Captain requests an OTP', `Dev OTP delivered for ${RIDER.phone} (no real SMS).`, {
      rider: 'OTP request accepted',
    });

    await rider.getByTestId('rider-otp-input').fill('0000');
    await rider.getByTestId('rider-verify-otp').click();
    await expect(rider.getByTestId('rider-auth-error')).toBeVisible({ timeout: 20_000 });
    const wrongOtpText = await rider.getByTestId('rider-auth-error').innerText();
    await dwell('Wrong captain OTP refused', wrongOtpText.slice(0, 160), {
      rider: 'Submitted a wrong OTP',
    });

    await rider.getByTestId('rider-otp-input').fill('123456');
    await rider.getByTestId('rider-verify-otp').click();
    await expect(rider.getByTestId('rider-home-page')).toBeVisible({ timeout: 25_000 });
    riderToken = (await rider.evaluate(() => localStorage.getItem('wh-rider-access-token'))) ?? '';
    expect(riderToken.length).toBeGreaterThan(20);
    await dwell('Captain registered and signed in', 'Rider session stored separately from staff/customer sessions.', {
      rider: 'Rider home dashboard',
    });

    // ================= CAPTAIN ONBOARDING / PREFERENCES =================
    await rider.getByTestId('rider-nav-documents').click();
    await expect(rider.getByTestId('rider-documents-page')).toBeVisible({ timeout: 20_000 });
    await expect(rider.getByTestId('rider-onboarding-status')).toHaveAttribute('data-can-go-online', 'false');
    await dwell('Captain onboarding requirements', 'Profile, KYC documents and vehicle must be complete before going online.', {
      rider: 'Documents page, not ready',
    });

    await rider.getByTestId('rider-doc-type-aadhaar').click();
    await rider.getByTestId('rider-doc-number').fill('123');
    await rider.getByTestId('rider-doc-ref').fill('upload:rider/watch-aadhaar.jpg');
    await rider.getByTestId('rider-doc-submit').click();
    await expect(rider.getByTestId('rider-documents-error')).toContainText(/Aadhaar number must be 12 digits/i);
    await dwell('Invalid Aadhaar refused', 'Client format validation mirrors the server authority.', {
      rider: 'Aadhaar form error',
    });

    const docs = [
      { type: 'aadhaar', label: 'Aadhaar', number: '1234 5678 9012', ref: 'upload:rider/watch-aadhaar.jpg', expiry: '' },
      { type: 'pan', label: 'PAN', number: 'ABCDE1234F', ref: 'upload:rider/watch-pan.jpg', expiry: '' },
      { type: 'driving_licence', label: 'Driving licence', number: 'KA0120110001234', ref: 'upload:rider/watch-dl.jpg', expiry: '2030-12-31' },
      { type: 'rc', label: 'Vehicle RC', number: 'KA08E9118', ref: 'upload:rider/watch-rc.jpg', expiry: '2030-12-31' },
      { type: 'insurance', label: 'Vehicle insurance', number: 'POL-2026-001', ref: 'upload:rider/watch-insurance.jpg', expiry: '2030-12-31' },
      { type: 'puc', label: 'PUC certificate', number: 'PUC-2026-001', ref: 'upload:rider/watch-puc.jpg', expiry: '2030-12-31' },
      { type: 'selfie', label: 'Selfie', number: '', ref: 'upload:rider/watch-selfie.jpg', expiry: '' },
    ];
    for (const doc of docs) {
      await rider.getByTestId(`rider-doc-type-${doc.type}`).click();
      if (doc.number) await rider.getByTestId('rider-doc-number').fill(doc.number);
      await rider.getByTestId('rider-doc-ref').fill(doc.ref);
      if (doc.expiry) await rider.getByTestId('rider-doc-expiry').fill(doc.expiry);
      await rider.getByTestId('rider-doc-submit').click();
      await expect(rider.getByTestId('rider-documents-notice')).toContainText(
        new RegExp(`${doc.label} submitted \\(Verified\\)`, 'i'),
        { timeout: 20_000 },
      );
      await expect(rider.getByTestId('rider-documents-error')).toHaveCount(0);
      await dwell(`${doc.label} document accepted`, 'Manual-entry KYC in dev; number masked in the list.', {
        rider: 'Document list updated',
      });
    }

    await rider.getByTestId('rider-vehicle-registration').fill('KA01AB12');
    await rider.getByTestId('rider-vehicle-submit').click();
    await expect(rider.getByTestId('rider-documents-error')).toContainText(/valid Indian format/i);
    await dwell('Invalid vehicle registration refused', 'Registration format is validated client and server side.', {
      rider: 'Vehicle form error',
    });
    await rider.getByTestId('rider-vehicle-registration').fill('KA08E9118');
    await rider.getByTestId('rider-vehicle-capacity').fill('25');
    await rider.getByTestId('rider-vehicle-submit').click();
    await expect(rider.getByTestId('rider-documents-error')).toContainText(/Volume capacity.*required/i);
    await dwell('Missing vehicle volume capacity refused', 'Volume capacity (CBM) is required before dispatch can match parcel volume.', {
      rider: 'Volume capacity error',
    });
    await rider.getByTestId('rider-vehicle-capacity-cbm').fill('0.25');
    await rider.getByTestId('rider-vehicle-submit').click();
    await expect(rider.getByTestId('rider-documents-notice')).toContainText('KA08E9118 registered', {
      timeout: 20_000,
    });
    await expect(rider.getByTestId('rider-vehicle-item')).toContainText('0.25 cbm');
    await dwell('Vehicle registered with volume capacity', '2W vehicle attached: 25 kg / 0.25 CBM, dispatch-eligible for parcel volume.', {
      rider: 'Vehicle list updated',
    });

    await rider.getByRole('button', { name: /Refresh/i }).click();
    await expect(rider.getByTestId('rider-onboarding-status')).toHaveAttribute('data-can-go-online', 'true', {
      timeout: 20_000,
    });
    await dwell('Captain onboarding complete', 'KYC + vehicle valid; plan active from seed.', {
      rider: 'Ready to go online',
    });

    // ================= CAPTAIN PREFERENCES / SHIFT =================
    await rider.getByTestId('rider-nav-shift').click();
    const availability = rider.getByTestId('rider-availability-panel');
    await expect(availability).toHaveAttribute('data-can-go-online', 'true', { timeout: 20_000 });
    await rider.getByTestId('rider-go-online').click();
    await expect(availability).toHaveAttribute('data-status', /ONLINE|IDLE/, { timeout: 20_000 });
    await dwell('Captain goes online', 'Availability ONLINE with a fresh heartbeat; offers can now arrive.', {
      rider: 'Shift online',
    });
    await rider.getByTestId('rider-pause-offers').click();
    await expect(availability).toHaveAttribute('data-status', 'PAUSED', { timeout: 15_000 });
    await dwell('Captain pauses offers', 'Paused is honest: no new offers while paused.', {
      rider: 'Shift paused',
    });
    await rider.getByTestId('rider-go-online').click();
    await expect(availability).toHaveAttribute('data-status', /ONLINE|IDLE/, { timeout: 15_000 });
    await dwell('Captain resumes offers', 'Back to accepting offers.', {
      rider: 'Shift resumed',
    });

    // The newly onboarded captain has a complete vehicle (kg + CBM) and stays
    // online to receive the dispatched offer for the delivery below.
    await dwell(
      'Newly onboarded captain stays online',
      'Vehicle capacity (25 kg / 0.25 CBM) makes the fresh captain dispatch-eligible for the parcel.',
      { rider: 'Online for dispatch' },
    );

    // ================= SIGNED-IN CUSTOMER BOOKS =================
    // Reload the desk to verify the HttpOnly refresh-cookie session restores
    // the signed-in customer without relying on in-memory state.
    await customer.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await expect(customer.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible({
      timeout: 25_000,
    });
    await dismissCookies(customer);
    await dwell('Customer opens the booking desk', 'Pickup/drop, parcel and contact form.', {
      customer: 'Booking desk opened',
      rider: 'Online, waiting for a job',
    });

    await fillDeliveryRoute(customer, BLR.pinA, BLR.areaA, BLR.pinA, BLR.areaB);
    await fillDeliveryParcel(customer, { description: `Two-browser watch ${Date.now().toString(36)}` });
    await dwell('Customer enters pickup, drop and parcel', `${BLR.areaA} → ${BLR.areaB}, 2 kg small parcel.`, {
      customer: 'Route and parcel filled',
    });

    await customer.getByTestId('delivery-check-submit').click();
    await expect(customer.getByTestId('delivery-serviceability-result')).toContainText('Serviceable', {
      timeout: 25_000,
    });
    await expect(customer.getByTestId('delivery-quote')).toBeVisible({ timeout: 25_000 });
    await dwell('Serviceability + quote', 'Server road distance, zone, eligible classes, GST and cancellation policy.', {
      customer: 'Quote ready',
    });

    // All vehicle classes offered for this parcel.
    const classCards = customer.locator('[data-testid^="vehicle-class-"]');
    const classCount = await classCards.count();
    expect(classCount).toBeGreaterThanOrEqual(2);
    await dwell('Customer sees vehicle classes', `${classCount} eligible vehicle class cards (2W/3W etc.).`, {
      customer: 'Vehicle choices visible',
    });

    await fillDeliveryContact(customer, {
      name: 'Watch Customer',
      phone: customerPhone,
      email: customerEmail,
      notes: 'Two-browser lifecycle',
    });
    await customer.getByTestId('delivery-book-submit').click();
    await expect(customer.getByTestId('delivery-booking-card')).toBeVisible({ timeout: 25_000 });
    const jobNumber = (await customer.getByTestId('delivery-booking-reference').innerText()).trim();
    const trackingHref = (await customer.getByTestId('delivery-tracking-link').getAttribute('href')) ?? '';
    const trackUrl = new URL(trackingHref, BASE_URL);
    trackingToken = decodeURIComponent(trackUrl.pathname.split('/').filter(Boolean).pop() ?? '');
    await dwell('Customer booking confirmed', `${jobNumber} · receipt card with dev payment disclosure and tracking link.`, {
      customer: 'Confirmation card',
    });

    await expect(customer.getByTestId('delivery-my-bookings-link')).toHaveAttribute(
      'href',
      '/customer/deliveries',
    );
    await customer.getByTestId('delivery-my-bookings-link').click();
    await expect(customer.getByTestId('portal-deliveries-page')).toBeVisible({ timeout: 20_000 });
    await expect(customer.getByTestId('portal-delivery-item').first()).toContainText(jobNumber, {
      timeout: 20_000,
    });
    await dwell(
      'Customer sees the booking in My delivery bookings',
      'Account-linked delivery listed with status, total and live tracking link.',
      {
        customer: 'My delivery bookings',
        rider: 'Offer not dispatched yet',
      },
    );

    await customer.goto(`${trackUrl.pathname}${trackUrl.search}`, { waitUntil: 'domcontentloaded' });
    await expect(customer.getByTestId('delivery-tracking-status')).toHaveAttribute('data-status', 'booked', {
      timeout: 20_000,
    });
    await dwell('Customer opens live tracking', 'Verified token scoped read model; realtime transport connects.', {
      customer: 'Tracking page',
    });

    // ================= DISPATCH (admin API, no third browser) =================
    const job = await findJobByNumber(request, jobNumber);
    jobId = String(job.jobId);
    await keepFresh();
    const redispatch = await adminRedispatch(request, jobId, `Two-browser lifecycle ${jobNumber}`);
    const offer = (redispatch.dispatchedOffers ?? []).find(
      (row: any) => String(row.riderId) === RIDER.riderId,
    );
    expect(offer, `offer not dispatched to newly onboarded captain ${RIDER.riderId}: ${JSON.stringify(redispatch).slice(0, 1200)}`).toBeTruthy();
    await dwell('Admin dispatches to the newly onboarded captain', 'Wave dispatch selects the fresh captain with the CBM-rated vehicle (verified via API).', {
      customer: 'Status becomes searching rider',
      rider: 'Offer incoming',
    });

    // ================= CAPTAIN OFFER / ACCEPT =================
    await rider.goto('/rider/jobs', { waitUntil: 'domcontentloaded' });
    const offerCard = rider.locator('[data-testid="rider-offer-card"]').filter({ hasText: BLR.areaA }).first();
    await expect(offerCard).toBeVisible({ timeout: 20_000 });
    await dwell('Captain sees the offer', 'Upfront areas, km, fare, earnings and expiry countdown.', {
      rider: 'Offer card',
    });

    const keepFreshLocal = async () => {
      const ping = await apiRiderLocationPing(request, riderToken, {
        lat: BLR.pickup.lat,
        lng: BLR.pickup.lng,
        seq: Date.now(),
      });
      expect(ping.body?.accepted, JSON.stringify(ping.body)).toBe(true);
    };
    if (await offerCard.getByTestId('rider-offer-accept').isDisabled()) {
      await keepFreshLocal();
      await rider.getByTestId('rider-flow-refresh').click();
      await expect(offerCard.getByTestId('rider-offer-accept')).toBeEnabled({ timeout: 20_000 });
    }
    await keepFreshLocal();
    await offerCard.getByTestId('rider-offer-accept').click();
    const panel = rider.getByTestId('rider-active-job-panel');
    await expect(panel).toHaveAttribute('data-status', 'en_route_pickup', { timeout: 20_000 });
    await dwell('Captain accepts the offer', 'Assignment lease issued; full pickup/drop details unlock.', {
      rider: 'Active job panel',
    });

    await expect(customer.getByTestId('delivery-tracking-status')).toHaveAttribute(
      'data-status',
      'en_route_pickup',
      { timeout: 25_000 },
    );
    await expect(customer.getByTestId('delivery-tracking-rider')).toBeVisible({ timeout: 20_000 });
    await dwell('Customer sees the captain live (no reload)', 'Socket.IO patch carries the safe rider snapshot.', {
      customer: 'Assigned rider card',
      rider: 'Heading to pickup',
    });

    const comm = rider.getByTestId('rider-comm-panel');
    await comm.getByTestId('rider-chat-open').click();
    await expect(comm.getByTestId('rider-chat-thread')).toBeVisible({ timeout: 15_000 });
    await comm.getByTestId('rider-chat-input').fill('Two-browser watch chat');
    await comm.getByTestId('rider-quick-reply').filter({ hasText: 'At the gate' }).click();
    await comm.getByTestId('rider-chat-send').click();
    await expect(comm.getByTestId('rider-chat-messages')).toContainText('Two-browser watch chat', {
      timeout: 15_000,
    });
    await dwell('Captain sends masked chat', 'Message persisted; no raw phone in the thread.', {
      rider: 'Chat thread',
    });

    await comm.getByTestId('rider-call-masked').click();
    const callCard = comm.getByTestId('rider-call-session');
    await expect(callCard).toBeVisible({ timeout: 15_000 });
    // Phase 4 provider boundary: non-production stub only; never a live call.
    await expect(callCard).toHaveAttribute('data-dev-mode', 'true');
    await expect(callCard).toHaveAttribute('data-provider', 'stub-masked-call');
    await expect(comm.getByTestId('rider-call-masked-number')).toHaveText('+910000000000');
    await expect(callCard).toContainText(/Dev placeholder relay number/i);
    await expect(callCard).toContainText(/not dialable and not a live call provider/i);
    await expect(comm.getByTestId('rider-call-dial-link')).toHaveCount(0);
    await dwell(
      'Captain creates masked call session',
      'Stub provider only: non-dialable placeholder, devMode true, no tel: link, no live carrier.',
      { rider: 'Call session card' },
    );

    // ================= DELIVERY =================
    await keepFresh();
    await rider.getByTestId('rider-mark-arrived-pickup').click();
    await expect(panel).toHaveAttribute('data-status', 'arrived_pickup', { timeout: 20_000 });
    await dwell('Captain arrives at pickup', 'Geofence verified server-side.', {
      rider: 'Pickup form unlocked',
      customer: 'Live status: rider at pickup',
    });

    await rider.getByLabel('Pickup OTP').fill(REALTIME_JOB_OTP);
    await rider.getByLabel('Pickup photo references').fill('pickup_photo_1, pickup_photo_2');
    await rider.getByTestId('rider-pickup-submit').click();
    await expect(panel).toHaveAttribute('data-status', 'in_transit', { timeout: 20_000 });
    await dwell('Pickup OTP + photos verified', 'Parcel picked up; in transit.', {
      rider: 'In transit',
      customer: 'Live status: in transit',
    });

    await keepFresh();
    await rider.getByTestId('rider-mark-arrived-drop').click();
    await expect(panel).toHaveAttribute('data-status', 'arrived_drop', { timeout: 20_000 });
    await dwell('Captain arrives at drop', 'Drop handover form unlocked.', {
      rider: 'Drop form',
      customer: 'Live status: at drop',
    });

    await rider.getByLabel('Drop OTP').fill(REALTIME_JOB_OTP);
    await rider.getByLabel('Delivery photo references').fill('drop_photo_1');
    await rider.getByLabel('Signature reference').fill('signature_watch');
    await rider.getByLabel('Receiver name').fill('Watch Customer');
    await rider.getByTestId('rider-deliver-submit').click();
    await expect(rider.getByTestId('rider-page-notice')).toContainText(/completed/i, { timeout: 20_000 });
    delivered = true;
    await dwell('Delivery completed', 'Drop OTP + signature recorded; earnings credited once.', {
      rider: 'Job complete',
      customer: 'Delivered',
    });

    // ================= CUSTOMER POST-DELIVERY =================
    await expect(customer.getByTestId('delivery-tracking-status')).toHaveAttribute('data-status', 'delivered', {
      timeout: 30_000,
    });
    await expect(customer.getByTestId('delivery-tracking-receipt')).toBeVisible({ timeout: 20_000 });
    await dwell('Customer sees delivered receipt and proof', 'Live patch applied: receipt, pickup/drop proof.', {
      customer: 'Receipt card',
    });

    await customer.getByTestId('delivery-action-rate').click();
    await customer.getByTestId('delivery-rate-option-5').click();
    await customer.getByLabel('Rating comment').fill('Two-browser lifecycle review');
    await customer.getByTestId('delivery-action-confirm').click();
    await expect(customer.getByTestId('delivery-tracking-rating')).toContainText('Rated 5/5', {
      timeout: 20_000,
    });
    await dwell('Customer rates the delivery', 'One-time rating, rider aggregate updated.', {
      customer: 'Rating recorded',
    });

    await customer.getByTestId('delivery-action-dispute').click();
    await customer.getByTestId('delivery-dispute-reason-damaged').click();
    await customer.getByLabel('Dispute description').fill('Two-browser lifecycle dispute description');
    await customer.getByTestId('delivery-action-confirm').click();
    await expect(customer.getByTestId('delivery-dispute-summary')).toBeVisible({ timeout: 20_000 });
    await dwell('Customer opens a dispute', 'Dispute record with SLA; job moves to disputed.', {
      customer: 'Dispute summary',
    });

    // ================= CAPTAIN EARNINGS / INCENTIVE =================
    const incentiveRes = await request.post(`${API_BASE}/admin/riders/${RIDER.riderId}/incentives`, {
      headers: {
        ...(await adminAuthHeaders(request)),
        'Idempotency-Key': `watch-incentive-${Date.now().toString(36)}`,
      },
      data: {
        type: 'streak',
        amount: 25,
        reason: 'Two-browser lifecycle streak incentive',
        referenceId: `watch-streak-${Date.now().toString(36)}`,
      },
    });
    expect(incentiveRes.status(), await incentiveRes.text()).toBe(201);
    await rider.getByTestId('rider-nav-earnings').click();
    await expect(rider.getByTestId('rider-earnings-page')).toBeVisible({ timeout: 20_000 });
    await expect(rider.getByTestId('rider-ledger-list')).toContainText(/incentive/i, { timeout: 20_000 });
    await dwell('Captain sees earnings, daily totals and incentive', 'Ledger includes the admin-credited streak incentive.', {
      rider: 'Earnings page',
    });

    await rider.getByTestId('rider-nav-milestones').click();
    await expect(rider.getByTestId('rider-milestones-page')).toBeVisible({ timeout: 20_000 });
    await expect(rider.getByTestId('rider-milestones-completed-jobs')).toHaveText('21');
    const firstMilestone = rider.getByTestId('rider-milestone-item').filter({ hasText: 'First delivery' });
    await expect(firstMilestone).toHaveAttribute('data-achieved', 'true');
    const tenMilestone = rider.getByTestId('rider-milestone-item').filter({ hasText: '10 deliveries' });
    await expect(tenMilestone).toHaveAttribute('data-achieved', 'true');
    const nextMilestone25 = rider.getByTestId('rider-milestone-item').filter({ hasText: '25 deliveries' });
    await expect(nextMilestone25).toHaveAttribute('data-achieved', 'false');
    await expect(nextMilestone25).toHaveAttribute('data-progress-pct', '84');
    await expect(rider.getByTestId('rider-milestone-next')).toContainText('25 deliveries');
    await expect(rider.getByTestId('rider-milestone-next-progress')).toHaveAttribute(
      'aria-valuenow',
      '84',
    );
    await expect(rider.getByTestId('rider-incentives-list')).toContainText(/Two-browser lifecycle streak incentive/i, {
      timeout: 20_000,
    });
    await dwell(
      'Captain reviews milestones and earned incentives',
      'Real progress: 21 completed jobs, next is 25 deliveries at 84%, and the admin-credited streak incentive from the append-only ledger (milestones never auto-credit money).',
      { rider: 'Milestones page' },
    );

    await rider.getByTestId('rider-nav-plan').click();
    await expect(rider.getByTestId('rider-plan-page')).toBeVisible({ timeout: 20_000 });
    await dwell('Captain reviews plan and invoices', 'Active seeded plan shown with purchase/invoices sections.', {
      rider: 'Plan page',
    });

    await rider.getByTestId('rider-nav-inbox').click();
    await expect(rider.getByTestId('rider-inbox-page')).toBeVisible({ timeout: 20_000 });
    await dwell('Captain inbox notifications', 'Durable in-app notifications from dispatch/delivery events.', {
      rider: 'Inbox page',
    });

    // ================= CUSTOMER SECOND BOOKING CANCEL =================
    const second = await createDeliveryBookingApi(request, {
      pinA: BLR.pinA,
      areaA: BLR.areaA,
      pinB: BLR.pinA,
      areaB: BLR.areaB,
      description: 'Two-browser lifecycle cancel',
    });
    const secondUrl = new URL(second.trackingUrl);
    // Reuse the signed-in customer window instead of opening a third browser
    // window on top of the side-by-side pair.
    await customer.goto(`${secondUrl.pathname}${secondUrl.search}`, { waitUntil: 'domcontentloaded' });
    await expect(customer.getByTestId('delivery-tracking-status')).toBeVisible({ timeout: 20_000 });
    await dwell('Second customer booking opened', `${second.jobNumber} booked for the cancellation demo.`, {
      customer: 'Second tracking page',
    });
    await customer.getByTestId('delivery-action-cancel').click();
    await customer.getByTestId('delivery-cancel-reason-changed_plan').click();
    await customer.getByLabel('Cancellation note').fill('Two-browser lifecycle cancellation');
    await customer.getByTestId('delivery-action-confirm').click();
    await expect(customer.getByTestId('delivery-cancellation-summary')).toBeVisible({ timeout: 20_000 });
    await dwell('Customer cancellation recorded', 'Fee/refund snapshot with explicit no-refund-executed disclosure.', {
      customer: 'Cancelled',
      rider: 'Offline after the shift',
    });
    assertNoPageErrors(customerMonitor);

    await rider.getByTestId('rider-nav-shift').click();
    const offlineButton = rider.getByTestId('rider-go-offline');
    if (await offlineButton.isEnabled().catch(() => false)) {
      await offlineButton.click();
      await expect(availability).toHaveAttribute('data-status', 'OFFLINE', { timeout: 20_000 });
      await dwell('Captain goes offline', 'Shift ended; no offers accepted while offline.', {
        rider: 'Offline',
      });
    } else {
      await dwell(
        'Captain is already offline',
        'Heartbeat timeout auto-offlined the captain after the final long dwell; no offers are accepted while offline.',
        { rider: 'OFFLINE (auto)' },
      );
    }

    // ================= EXTENDED WATCH-ALL FEATURE CATALOGUE =================
    await runWatchAllFeatureCatalogue({
      recorder,
      customer,
      rider,
      request,
      customerEmail,
      customerPassword,
      customerPhone,
      jobId,
      jobNumber,
      trackingToken,
      riderToken,
      riderId: RIDER.riderId,
      riderPhone: RIDER.phone,
      second,
    });

    // External OS handlers (geo:/tel:/mailto:) are intentionally delegated to
    // the device; on this Windows test VM Chrome logs a benign console error
    // when an external protocol has no registered handler. It is not an app
    // network/JS failure, so exclude only that exact browser message.
    const externalProtocolNoise =
      /Failed to launch '(?:geo|tel|mailto):' because the scheme does not have a registered handler\./;
    const unexpectedServerErrors = serverErrorUrls.filter((entry) => !entry.includes('/api/v1/rider/rides/'));
    expect(unexpectedServerErrors, `unexpected 5xx browser responses:\n${unexpectedServerErrors.join('\n')}`).toEqual([]);
    expect(customerMonitor.pageErrors, `customer page errors:\n${customerMonitor.pageErrors.join('\n')}`).toEqual([]);
    const unexpectedCustomerConsole = customerMonitor.consoleErrors.filter(
      (line) => !externalProtocolNoise.test(line),
    );
    expect(
      unexpectedCustomerConsole,
      `customer console errors:\n${unexpectedCustomerConsole.join('\n')}`,
    ).toEqual([]);
    expect(riderMonitor.pageErrors, `rider page errors:\n${riderMonitor.pageErrors.join('\n')}`).toEqual([]);
    const ridesOnlyFailClosed =
      serverErrorUrls.length > 0 && serverErrorUrls.every((entry) => entry.includes('/api/v1/rider/rides/'));
    const unexpectedRiderConsole = riderMonitor.consoleErrors.filter(
      (line) =>
        !(/status of 503/.test(line) && ridesOnlyFailClosed) && !externalProtocolNoise.test(line),
    );
    expect(unexpectedRiderConsole, `rider console errors:\n${unexpectedRiderConsole.join('\n')}`).toEqual([]);
    console.log(`\nWatch-All completed: ${step} integrated dwell steps + extended catalogue.`);
  } catch (error) {
    testFailure = error;
    throw error;
  } finally {
    if (riderToken) await apiRiderOffline(request, riderToken).catch(() => undefined);
    await Promise.allSettled([customerCtx.close(), riderCtx.close()]);
    await recorder.finalize(testInfo, testFailure);
  }
});
