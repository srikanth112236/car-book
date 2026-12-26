import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import {
  API_BASE,
  BASE_URL,
  LOCAL_HOPS,
  REALTIME_JOB_OTP,
  adminRedispatch,
  apiRiderLocationPing,
  apiRiderOffline,
  apiTracking,
  assertNoPageErrors,
  attachErrorMonitor,
  dismissCookies,
  fillDeliveryContact,
  fillDeliveryParcel,
  fillDeliveryRoute,
  findJobByNumber,
  loginSeededCustomerInBrowser,
  loginStaffViaUi,
  publicCancelBooking,
  riderLoginViaUi,
  riderTokenFromPage,
  uniquePhone,
} from './helpers/realtime-e2e';

test.describe.configure({ mode: 'serial' });

const SHOT_DIR = 'test-results/realtime-screenshots';
mkdirSync(SHOT_DIR, { recursive: true });

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${SHOT_DIR}/${name}.png` }).catch(() => undefined);
}

async function runRealtimeFlow(browser: Browser, request: APIRequestContext, hop: (typeof LOCAL_HOPS)[number]) {
  const runLabel = `${hop.city.toLowerCase().replace(/\s+/g, '-')}-${Date.now().toString(36)}`;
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
  const rider = await riderCtx.newPage();
  const admin = await adminCtx.newPage();
  const customerMonitor = attachErrorMonitor(customer, `${runLabel}:customer`);
  const riderMonitor = attachErrorMonitor(rider, `${runLabel}:rider`);
  const adminMonitor = attachErrorMonitor(admin, `${runLabel}:admin`);

  let riderToken = '';
  let jobId = '';
  let trackingToken = '';
  let delivered = false;

  try {
    // 1) Signed-in customer books in the desktop browser context (real UI -> real backend).
    await loginSeededCustomerInBrowser(customer);
    await customer.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await expect(customer.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible({
      timeout: 25_000,
    });
    await dismissCookies(customer);
    await fillDeliveryRoute(customer, hop.pinA, hop.areaA, hop.pinB, hop.areaB);
    await fillDeliveryParcel(customer, { description: `Realtime E2E ${hop.city} ${runLabel}` });
    await customer.getByTestId('delivery-check-submit').click();
    await expect(customer.getByTestId('delivery-serviceability-result')).toContainText('Serviceable', {
      timeout: 25_000,
    });
    await expect(customer.getByTestId('delivery-quote')).toBeVisible({ timeout: 25_000 });
    const totalText = (await customer.getByTestId('delivery-quote-total').innerText()).trim();

    const customerPhone = uniquePhone('98765');
    await fillDeliveryContact(customer, {
      name: 'Asha Rao',
      phone: customerPhone,
      email: 'asha.realtime@example.test',
      notes: `${hop.city} realtime E2E`,
    });
    await customer.getByTestId('delivery-book-submit').click();
    await expect(customer.getByTestId('delivery-booking-card')).toBeVisible({ timeout: 25_000 });
    const jobNumber = (await customer.getByTestId('delivery-booking-reference').innerText()).trim();
    const trackingHref = (await customer.getByTestId('delivery-tracking-link').getAttribute('href')) ?? '';
    expect(trackingHref).toContain('/delivery/track/');
    const trackUrl = new URL(trackingHref, BASE_URL);
    trackingToken = decodeURIComponent(trackUrl.pathname.split('/').filter(Boolean).pop() ?? '');
    expect(trackingToken.length).toBeGreaterThan(40);
    await shot(customer, `${runLabel}-01-customer-booked`);

    // Customer opens the tracking page before dispatch (status: booked).
    await customer.goto(`${trackUrl.pathname}${trackUrl.search}`, { waitUntil: 'domcontentloaded' });
    await expect(customer.getByTestId('delivery-tracking-page')).toBeVisible();
    const trackStatus = customer.getByTestId('delivery-tracking-status');
    await expect(trackStatus).toHaveAttribute('data-status', 'booked', { timeout: 20_000 });
    await expect(customer.getByTestId('delivery-tracking-transport')).toBeVisible();
    await expect(customer.getByTestId('delivery-tracking-timeline')).toContainText('Booking confirmed');
    await expect(customer.locator('main')).toContainText(jobNumber);

    // 2) Rider signs in through the mobile OTP UI and goes online on Shift.
    riderToken = await riderLoginViaUi(rider, hop.rider.phone, hop.geo);
    const riderDeviceId = await rider.evaluate(() => localStorage.getItem('wh-rider-device-id') ?? '');
    await expect(rider.getByTestId('rider-home-page')).toBeVisible();
    await rider.getByTestId('rider-nav-shift').click();
    await expect(rider.getByTestId('rider-shift-page')).toBeVisible({ timeout: 20_000 });
    const availability = rider.getByTestId('rider-availability-panel');
    await expect(availability).toHaveAttribute('data-can-go-online', 'true', { timeout: 20_000 });
    const gpsPanel = rider.getByTestId('rider-gps-status-panel');
    await expect(gpsPanel).toHaveAttribute('data-gps-foreground-only', 'true');
    await expect(rider.getByTestId('rider-gps-disclosure')).toContainText('foreground GPS only');
    await expect(rider.getByTestId('rider-gps-pwa-limitation')).toContainText(
      'Background tracking is not available in the PWA',
    );
    await expect(rider.getByTestId('rider-gps-start')).toBeDisabled();
    await rider.getByTestId('rider-go-online').click();
    await expect(availability).toHaveAttribute('data-status', /ONLINE|IDLE/, { timeout: 20_000 });
    await expect(rider.getByTestId('rider-availability-status')).toContainText(/Online/i);
    await expect(rider.getByTestId('rider-heartbeat-status')).not.toHaveAttribute('data-heartbeat-stale', 'true');
    await rider.getByTestId('rider-gps-start').click();
    await expect(gpsPanel).toHaveAttribute('data-gps-tracker-status', /tracking|paused/, { timeout: 15_000 });
    await expect(rider.getByTestId('rider-gps-tracker-status')).toContainText(/Live GPS|paused/i);
    await rider.getByTestId('rider-gps-stop').click();
    await shot(rider, `${runLabel}-02-rider-online`);

    // 3) Admin signs in via UI and opens the Delivery live ops board.
    await loginStaffViaUi(admin);
    await admin.goto('/admin/delivery/ops', { waitUntil: 'domcontentloaded' });
    await expect(admin.getByRole('heading', { name: /Delivery live ops/i })).toBeVisible({ timeout: 30_000 });
    await expect(admin.getByTestId('ops-summary')).toBeVisible({ timeout: 20_000 });
    await expect(admin.getByTestId('ops-riders-board')).toBeVisible();
    await expect(admin.getByTestId('ops-zone-heatmap')).toBeVisible();

    // 4) Admin initiates dispatch for the booked job (admin API; board stays visible).
    const job = await findJobByNumber(request, jobNumber);
    jobId = String(job.jobId);
    expect(String(job.status)).toBe('booked');
    const redispatch = await adminRedispatch(request, jobId, `Realtime E2E ${hop.city} dispatch`);
    expect(redispatch.status).toBe('searching_rider');
    const dispatched = (redispatch.dispatchedOffers ?? []).find(
      (offer: any) => String(offer.riderId) === hop.rider.riderId,
    );
    expect(
      dispatched,
      `offer not dispatched to ${hop.rider.riderId}; online/geo issue: ${JSON.stringify(redispatch).slice(0, 1500)}`,
    ).toBeTruthy();

    // 5) Rider sees the live offer, accepts, and gets the active job.
    await rider.goto('/rider/jobs', { waitUntil: 'domcontentloaded' });
    await expect(rider.getByTestId('rider-job-flow-page')).toBeVisible({ timeout: 20_000 });
    const offerCard = rider
      .locator('[data-testid="rider-offer-card"]')
      .filter({ hasText: hop.areaA })
      .first();
    await expect(offerCard).toBeVisible({ timeout: 15_000 });
    await expect(offerCard).toContainText(hop.areaA);
    await expect(offerCard).toContainText(hop.areaB);
    await expect(offerCard).toContainText('Prepaid');
    await shot(rider, `${runLabel}-03-rider-offer`);
    await offerCard.getByTestId('rider-offer-accept').click();
    const panel = rider.getByTestId('rider-active-job-panel');
    await expect(panel).toBeVisible({ timeout: 20_000 });
    await expect(panel).toHaveAttribute('data-status', 'en_route_pickup', { timeout: 15_000 });
    await expect(panel).toContainText(hop.areaA);
    await expect(panel).toContainText(hop.areaB);

    // 5b) Masked chat + masked call session (previously 404 manifest gaps) work against the real backend.
    const comm = rider.getByTestId('rider-comm-panel');
    await expect(comm).toBeVisible({ timeout: 15_000 });
    await expect(comm.getByTestId('rider-masked-contact-disclosure')).toContainText('masked relay');
    const chatText = `E2E masked chat ${runLabel}`;
    await comm.getByTestId('rider-chat-open').click();
    await expect(comm.getByTestId('rider-chat-thread')).toBeVisible({ timeout: 15_000 });
    await comm.getByTestId('rider-chat-input').fill(chatText);
    await comm.getByTestId('rider-quick-reply').filter({ hasText: 'At the gate' }).click();
    await comm.getByTestId('rider-chat-send').click();
    await expect(comm.getByTestId('rider-chat-messages')).toContainText(chatText, { timeout: 15_000 });
    await expect(comm.getByTestId('rider-comm-notice')).toContainText('Message sent over masked chat');
    const threadRes = await request.get(`${API_BASE}/rider/jobs/${encodeURIComponent(jobId)}/chat`, {
      headers: { Authorization: `Bearer ${riderToken}` },
    });
    expect(threadRes.status()).toBe(200);
    const threadBody = await threadRes.json();
    const sentRow = (threadBody.messages ?? []).find((row: any) => row.text === chatText);
    expect(sentRow, JSON.stringify(threadBody)).toBeTruthy();
    expect(sentRow).toMatchObject({
      jobId,
      senderRole: 'rider',
      quickReply: 'At the gate',
    });
    expect(JSON.stringify(threadBody)).not.toContain('senderId');
    expect(JSON.stringify(threadBody)).not.toContain(customerPhone);
    expect(await comm.innerText()).not.toContain(customerPhone);

    const [callResponse] = await Promise.all([
      rider.waitForResponse(
        (res) =>
          res.url().includes(`/rider/jobs/${encodeURIComponent(jobId)}/call-session`) &&
          res.request().method() === 'POST',
      ),
      comm.getByTestId('rider-call-masked').click(),
    ]);
    expect(callResponse.status()).toBe(201);
    const callBody = await callResponse.json();
    expect(callBody.callSessionId).toMatch(/^call_/);
    expect(typeof callBody.maskedNumber).toBe('string');
    expect(callBody.maskedNumber.length).toBeGreaterThanOrEqual(8);
    expect(String(callBody.expiresAt).length).toBeGreaterThan(10);
    expect(JSON.stringify(callBody)).not.toContain(customerPhone);
    expect(JSON.stringify(callBody)).not.toContain(hop.rider.phone);
    await expect(comm.getByTestId('rider-call-session')).toBeVisible();
    await expect(comm.getByTestId('rider-call-masked-number')).toContainText(callBody.maskedNumber);
    expect(callBody.devMode).toBe(true);
    expect(callBody.provider).toBe('stub-masked-call');
    await expect(comm.getByTestId('rider-call-session')).toContainText('Dev placeholder relay number');
    await expect(comm.getByTestId('rider-call-session')).toHaveAttribute('data-dev-mode', 'true');
    await expect(comm.getByTestId('rider-call-session')).toHaveAttribute('data-provider', 'stub-masked-call');

    // 6) Customer tracking updates live (no reload) via realtime gateway.
    await expect(trackStatus).toHaveAttribute('data-status', 'en_route_pickup', { timeout: 25_000 });
    await expect(trackStatus).toContainText('Rider en route to pickup');
    await shot(customer, `${runLabel}-04-customer-live-accepted`);
    // The assigned-rider card must arrive in the same live state_changed patch
    // (safe rider snapshot embedded by the backend) — no reload is used here.
    const riderCard = customer.getByTestId('delivery-tracking-rider');
    await expect(riderCard).toBeVisible({ timeout: 20_000 });
    await expect(riderCard).toContainText(hop.rider.name);
    await expect(customer.getByTestId('delivery-masked-phone')).toContainText('*');
    await expect(customer.getByTestId('delivery-masked-phone')).not.toContainText(hop.rider.phone);
    await expect(customer.getByTestId('delivery-masked-call')).toBeDisabled();
    await expect(customer.getByTestId('delivery-masked-chat')).toBeDisabled();
    expect(await customer.locator('main').innerText()).not.toContain(customerPhone);

    // 7) Admin live ops board reflects the assignment + rider state.
    await admin.getByTestId('ops-refresh').click();
    const opsJobRow = admin.getByTestId(`ops-job-${jobId}`);
    await expect(opsJobRow).toBeVisible({ timeout: 20_000 });
    await expect(admin.getByTestId(`ops-rider-${hop.rider.riderId}`)).toBeVisible({ timeout: 20_000 });
    await expect(admin.getByTestId(`ops-rider-${hop.rider.riderId}`)).toContainText(/Busy|Active job/i);
    await opsJobRow.click();
    const opsDetail = admin.getByTestId('ops-job-detail');
    await expect(opsDetail).toBeVisible({ timeout: 20_000 });
    await expect(opsDetail).toContainText(jobNumber);
    await shot(admin, `${runLabel}-04-admin-ops-detail`);

    // 8) Rider arrives at pickup (geofence-verified) -> customer sees live status change.
    // Sequence numbers are monotonic above any foreground GPS panel pings.
    const manualSeq = Date.now();
    const pingPickup = await apiRiderLocationPing(request, riderToken, {
      lat: hop.geo.lat,
      lng: hop.geo.lng,
      seq: manualSeq,
      jobId,
      ...(riderDeviceId ? { deviceId: riderDeviceId } : {}),
    });
    expect(pingPickup.status).toBe(202);
    expect(pingPickup.body?.accepted, `pickup ping rejected: ${JSON.stringify(pingPickup.body)}`).toBe(true);
    await rider.getByTestId('rider-mark-arrived-pickup').click();
    await expect(panel).toHaveAttribute('data-status', 'arrived_pickup', { timeout: 20_000 });
    await expect(trackStatus).toHaveAttribute('data-status', 'arrived_pickup', { timeout: 25_000 });
    await expect(rider.getByTestId('rider-pickup-form')).toBeVisible();

    // Wrong OTP is rejected and does not advance the job.
    await rider.getByLabel('Pickup OTP').fill('000000');
    await rider.getByLabel('Pickup photo references').fill('pickup_photo_1');
    await rider.getByTestId('rider-pickup-submit').click();
    await expect(rider.getByTestId('rider-page-error')).toBeVisible({ timeout: 15_000 });
    await expect(rider.getByTestId('rider-page-error')).toContainText(/OTP/i);
    await expect(panel).toHaveAttribute('data-status', 'arrived_pickup');

    // Correct handover OTP + photo proof -> in transit.
    await rider.getByLabel('Pickup OTP').fill(REALTIME_JOB_OTP);
    await rider.getByLabel('Pickup photo references').fill('pickup_photo_1, pickup_photo_2');
    await rider.getByTestId('rider-pickup-submit').click();
    await expect(panel).toHaveAttribute('data-status', 'in_transit', { timeout: 20_000 });
    await expect(panel).toContainText(/In transit/i);
    await expect(trackStatus).toHaveAttribute('data-status', 'in_transit', { timeout: 25_000 });
    await expect(trackStatus).toContainText('In transit');
    await expect(customer.getByTestId('delivery-tracking-timeline')).toContainText(/Pickup OTP|Parcel picked up/);
    await shot(rider, `${runLabel}-05-rider-in-transit`);

    // 9) Rider arrives at drop -> customer sees live status change.
    const pingDrop = await apiRiderLocationPing(request, riderToken, {
      lat: hop.geo.lat,
      lng: hop.geo.lng,
      seq: manualSeq + 1000,
      jobId,
      ...(riderDeviceId ? { deviceId: riderDeviceId } : {}),
    });
    expect(pingDrop.status).toBe(202);
    expect(pingDrop.body?.accepted, `drop ping rejected: ${JSON.stringify(pingDrop.body)}`).toBe(true);
    await rider.getByTestId('rider-mark-arrived-drop').click();
    await expect(panel).toHaveAttribute('data-status', 'arrived_drop', { timeout: 20_000 });
    await expect(trackStatus).toHaveAttribute('data-status', 'arrived_drop', { timeout: 25_000 });
    await expect(rider.getByTestId('rider-deliver-form')).toBeVisible();

    // 10) Drop OTP + photo + signature + receiver name -> delivered.
    await rider.getByLabel('Drop OTP').fill(REALTIME_JOB_OTP);
    await rider.getByLabel('Delivery photo references').fill('drop_photo_1');
    await rider.getByLabel('Signature reference').fill('signature_ref_1');
    await rider.getByLabel('Receiver name').fill('Asha Rao');
    await rider.getByTestId('rider-deliver-submit').click();
    await expect(rider.getByTestId('rider-page-notice')).toContainText(/completed/i, { timeout: 20_000 });
    await expect(rider.getByTestId('rider-no-active-job')).toBeVisible({ timeout: 15_000 });
    await expect(rider.getByTestId('rider-active-job-panel')).toHaveCount(0);
    delivered = true;

    // 11) Customer tracking shows delivered + both verified proofs + receipt + dev disclosure.
    await expect(trackStatus).toHaveAttribute('data-status', 'delivered', { timeout: 30_000 });
    await expect(trackStatus).toContainText('Delivered');
    await expect(customer.getByTestId('delivery-proof-pickup')).toHaveAttribute('data-status', 'verified', {
      timeout: 20_000,
    });
    await expect(customer.getByTestId('delivery-proof-drop')).toHaveAttribute('data-status', 'verified', {
      timeout: 20_000,
    });
    const receipt = customer.getByTestId('delivery-tracking-receipt');
    await expect(receipt).toBeVisible({ timeout: 20_000 });
    await expect(receipt).toContainText(jobNumber);
    await expect(receipt).toContainText('Dev payment adapter (no-op)');
    await expect(receipt).toContainText(/prepaid/i);
    const timeline = customer.getByTestId('delivery-tracking-timeline');
    await expect(timeline).toContainText('Delivered');
    await expect(timeline).toContainText('Rider assigned');
    await expect(timeline).toContainText('Arrived at pickup');
    await expect(timeline).toContainText('Arrived at drop');
    await expect(customer.getByTestId('delivery-tracking-transport')).toBeVisible();
    await shot(customer, `${runLabel}-06-customer-delivered`);
    await shot(rider, `${runLabel}-07-rider-delivered`);

    // 12) Admin ops board: job leaves the pending board and the audit record says delivered.
    await admin.getByTestId('ops-refresh').click();
    await expect(admin.getByTestId(`ops-job-${jobId}`)).toHaveCount(0, { timeout: 20_000 });
    const finalJob = await findJobByNumber(request, jobNumber);
    expect(String(finalJob.status)).toBe('delivered');
    expect(finalJob.jobId).toBe(jobId);

    // 13) Customer tracking actions are live against the real backend:
    // rating validates + submits once, dispute opens and transitions to disputed.
    const trackingActions = customer.getByTestId('delivery-tracking-actions');
    await expect(trackingActions).toContainText('recorded against this booking');
    await expect(customer.getByTestId('delivery-action-cancel')).toBeDisabled();
    await expect(customer.getByTestId('delivery-action-dispute')).toBeEnabled();
    await expect(customer.getByTestId('delivery-action-rate')).toBeEnabled();

    // Rating validation is client-side before any request; then a real 201 call.
    await customer.getByTestId('delivery-action-rate').click();
    await expect(customer.getByTestId('delivery-action-form-rate')).toBeVisible();
    await customer.getByTestId('delivery-action-confirm').click();
    await expect(customer.getByTestId('delivery-tracking-action-note')).toHaveAttribute('data-tone', 'error');
    await expect(customer.getByTestId('delivery-tracking-action-note')).toContainText(/Choose a rating/);
    await customer.getByTestId('delivery-rate-option-5').click();
    await customer.getByTestId('delivery-rate-tag').filter({ hasText: 'On time' }).click();
    await customer.getByLabel('Rating comment').fill(`E2E ${runLabel} great delivery`);
    const [rateResponse] = await Promise.all([
      customer.waitForResponse(
        (res) =>
          res.request().method() === 'POST' &&
          res.url().includes(`/bookings/${encodeURIComponent(jobId)}/rate`),
      ),
      customer.getByTestId('delivery-action-confirm').click(),
    ]);
    expect(rateResponse.status()).toBe(201);
    const rateRequest = rateResponse.request();
    expect(new URL(rateRequest.url()).searchParams.get('token')).toBe(trackingToken);
    expect(
      rateRequest.headers()['idempotency-key'] ?? rateRequest.headers()['Idempotency-Key'],
    ).toMatch(/^delivery-/);
    expect(rateRequest.postDataJSON()).toMatchObject({
      rating: 5,
      comment: `E2E ${runLabel} great delivery`,
      tags: ['On time'],
    });
    await expect(customer.getByTestId('delivery-tracking-action-note')).toHaveAttribute(
      'data-tone',
      'success',
    );
    await expect(customer.getByTestId('delivery-tracking-action-note')).toContainText(
      /rating 5\/5 recorded/i,
    );
    await expect(customer.getByTestId('delivery-tracking-rating')).toContainText('Rated 5/5');
    await expect(customer.getByTestId('delivery-action-rate')).toBeDisabled();
    const trackingAfterRate = await apiTracking(request, trackingToken);
    expect(trackingAfterRate.status).toBe(200);
    expect(trackingAfterRate.body.rating).toBe(5);
    expect(String(trackingAfterRate.body.ratedAt ?? '').length).toBeGreaterThan(10);

    // Open a dispute through the real UI with reason, description and evidence refs.
    await customer.getByTestId('delivery-action-dispute').click();
    await expect(customer.getByTestId('delivery-action-form-dispute')).toBeVisible();
    await customer.getByTestId('delivery-dispute-reason-damaged').click();
    const disputeDescription = `E2E ${runLabel} outer carton corner dented`;
    await customer.getByLabel('Dispute description').fill(disputeDescription);
    await customer.getByLabel('Dispute evidence references').fill('photo_evidence_1, photo_evidence_2');
    const [disputeResponse] = await Promise.all([
      customer.waitForResponse(
        (res) =>
          res.request().method() === 'POST' &&
          res.url().includes(`/bookings/${encodeURIComponent(jobId)}/dispute`),
      ),
      customer.getByTestId('delivery-action-confirm').click(),
    ]);
    expect(disputeResponse.status()).toBe(201);
    const disputeRequest = disputeResponse.request();
    expect(new URL(disputeRequest.url()).searchParams.get('token')).toBe(trackingToken);
    expect(
      disputeRequest.headers()['idempotency-key'] ?? disputeRequest.headers()['Idempotency-Key'],
    ).toMatch(/^delivery-/);
    expect(disputeRequest.postDataJSON()).toEqual({
      reason: 'damaged',
      description: disputeDescription,
      evidenceIds: ['photo_evidence_1', 'photo_evidence_2'],
    });
    const disputeBody = await disputeResponse.json();
    expect(String(disputeBody.id)).toMatch(/^disp_/);
    expect(disputeBody).toMatchObject({ ok: true, status: 'open' });
    await expect(customer.getByTestId('delivery-tracking-action-note')).toHaveAttribute(
      'data-tone',
      'success',
    );
    await expect(customer.getByTestId('delivery-tracking-action-note')).toContainText(
      String(disputeBody.id),
    );
    await expect(customer.getByTestId('delivery-tracking-status')).toHaveAttribute(
      'data-status',
      'disputed',
      { timeout: 20_000 },
    );
    await expect(customer.getByTestId('delivery-dispute-summary')).toContainText(String(disputeBody.id));
    await expect(customer.getByTestId('delivery-dispute-summary')).toContainText('open');
    await expect(customer.getByTestId('delivery-action-dispute')).toBeDisabled();
    const trackingAfterDispute = await apiTracking(request, trackingToken);
    expect(trackingAfterDispute.status).toBe(200);
    expect(trackingAfterDispute.body.status).toBe('disputed');
    expect(trackingAfterDispute.body.dispute?.disputeId).toBe(disputeBody.id);

    assertNoPageErrors(customerMonitor);
    assertNoPageErrors(riderMonitor);
    assertNoPageErrors(adminMonitor);

    return { jobId, jobNumber, totalText, runLabel };
  } finally {
    // Release the rider even if a step failed halfway.
    if (!delivered && jobId && trackingToken) {
      await publicCancelBooking(request, jobId, trackingToken, 'changed_plan').catch(() => undefined);
    }
    if (riderToken) {
      await apiRiderOffline(request, riderToken).catch(() => undefined);
    }
    await Promise.allSettled([customerCtx.close(), riderCtx.close(), adminCtx.close()]);
  }
}

test.describe('Realtime E2E — multi-context customer + rider + admin flow (real backend)', () => {
  test('Bengaluru: customer books → admin dispatches → rider accepts, arrives, OTP+photo pickup, arrives, OTP+signature drop → delivered; tracking live; admin board', async ({
    browser,
    request,
  }) => {
    test.setTimeout(240_000);
    const result = await runRealtimeFlow(browser, request, LOCAL_HOPS[0]);
    expect(result.jobNumber).toMatch(/^DEL-\d{8}-[A-Z0-9]{6}$/);
  });

  test('Mumbai: second city repeat proves multi-city realtime dispatch + delivery with a separate rider and browser contexts', async ({
    browser,
    request,
  }) => {
    test.setTimeout(240_000);
    const result = await runRealtimeFlow(browser, request, LOCAL_HOPS[1]);
    expect(result.jobNumber).toMatch(/^DEL-\d{8}-[A-Z0-9]{6}$/);
  });
});
