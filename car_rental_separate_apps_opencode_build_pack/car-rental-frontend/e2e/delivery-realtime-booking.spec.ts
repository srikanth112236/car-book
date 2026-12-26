import { test, expect } from '@playwright/test';
import {
  BLR,
  CITIES,
  LOCAL_HOPS,
  RIDERS,
  adminRedispatch,
  apiRiderAcceptOffer,
  apiRiderOffline,
  apiRiderOnline,
  apiRiderSession,
  apiTracking,
  assertNoHorizontalOverflow,
  assertNoPageErrors,
  attachErrorMonitor,
  createDeliveryBookingApi,
  dismissCookies,
  fillDeliveryContact,
  fillDeliveryParcel,
  fillDeliveryRoute,
  loginSeededCustomerInBrowser,
  publicCancelBooking,
  uniquePhone,
} from './helpers/realtime-e2e';

test.describe.configure({ mode: 'serial' });

test.describe('Realtime E2E — delivery desk serviceability, quote, booking & tracking (real backend)', () => {
  test.beforeEach(async ({ page }) => {
    await loginSeededCustomerInBrowser(page);
  });

  test('multi-city desk flow: serviceability → itemised quote → booking → dev payment disclosure + tracking link (6 cities)', async ({
    page,
  }) => {
    test.setTimeout(360_000);
    const monitor = attachErrorMonitor(page, 'delivery-desk');
    const references: string[] = [];

    for (let index = 0; index < CITIES.length; index += 1) {
      const city = CITIES[index];
      await page.goto('/delivery', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText(/Dev\/staging payments use a no-op adapter/)).toBeVisible();
      await dismissCookies(page);

      await fillDeliveryRoute(page, city.pinA, city.areaA, city.pinB, city.areaB);
      await fillDeliveryParcel(page, { description: `E2E ${city.city} parcel ${Date.now().toString(36)}` });
      await page.getByTestId('delivery-check-submit').click();

      const svc = page.getByTestId('delivery-serviceability-result');
      await expect(svc).toBeVisible({ timeout: 25_000 });
      await expect(svc).toContainText('Serviceable');
      await expect(svc).toContainText('km');
      await expect(svc).toContainText('Approximate road distance');
      await expect(svc).toContainText('Source: haversine-dev');
      await expect(page.getByTestId('vehicle-class-2W')).toHaveAttribute('aria-pressed', 'true');

      const quote = page.getByTestId('delivery-quote');
      await expect(quote).toBeVisible({ timeout: 25_000 });
      await expect(quote).toContainText('Base fare');
      await expect(quote).toContainText('GST (18%)');
      await expect(quote).toContainText('Before rider assigned');
      await expect(quote).toContainText('Insurance not yet active');
      await expect(quote).toContainText('Not active');
      await expect(quote).toContainText('Locked until');
      const total2w = (await page.getByTestId('delivery-quote-total').innerText()).trim();
      const totalMatch = total2w.match(/([\d,]+\.\d{2})/);
      expect(totalMatch, `unexpected 2W total text: ${total2w}`).toBeTruthy();
      const totalNumber = totalMatch![1];

      // First city: prove class switch refetches a transparent 3W quote and back.
      if (index === 0) {
        await page.getByTestId('vehicle-class-3W').click();
        await expect(page.getByTestId('vehicle-class-3W')).toHaveAttribute('aria-pressed', 'true');
        await expect
          .poll(async () => (await page.getByTestId('delivery-quote-total').innerText()).trim())
          .not.toBe(total2w);
        const total3w = (await page.getByTestId('delivery-quote-total').innerText()).trim();
        expect(total3w).not.toBe(total2w);
        await page.getByTestId('vehicle-class-2W').click();
        await expect(page.getByTestId('vehicle-class-2W')).toHaveAttribute('aria-pressed', 'true');
        await expect
          .poll(async () => (await page.getByTestId('delivery-quote-total').innerText()).trim())
          .toBe(total2w);
      }

      // Confirm panel validation: submit empty contact first -> inline error, no booking card.
      await page.getByTestId('delivery-book-submit').click();
      await expect(page.getByTestId('delivery-booking-error')).toContainText('Please fix the highlighted');
      await expect(page.getByTestId('delivery-booking-card')).toHaveCount(0);

      const phone = uniquePhone('98765');
      await fillDeliveryContact(page, {
        name: 'Asha Rao',
        phone,
        email: 'asha.e2e@example.test',
        notes: `${city.city} E2E booking`,
      });
      await page.getByTestId('delivery-book-submit').click();

      const card = page.getByTestId('delivery-booking-card');
      await expect(card).toBeVisible({ timeout: 25_000 });
      await expect(card.getByRole('heading', { name: 'Delivery booked' })).toBeVisible();
      const reference = (await page.getByTestId('delivery-booking-reference').innerText()).trim();
      expect(reference, `unexpected booking reference: ${reference}`).toMatch(/^DEL-\d{8}-[A-Z0-9]{6}$/);
      references.push(reference);
      await expect(page.getByTestId('delivery-booking-total')).toContainText(totalNumber);
      const disclosure = page.getByTestId('delivery-payment-disclosure');
      await expect(disclosure).toContainText('Dev payment adapter (no-op)');
      await expect(disclosure).toContainText('no real money was charged');
      await expect(page.getByText('pending', { exact: false }).first()).toBeVisible();
      const trackLink = page.getByTestId('delivery-tracking-link');
      await expect(trackLink).toHaveAttribute('href', /\/delivery\/track\//);
      const href = (await trackLink.getAttribute('href')) ?? '';
      expect(href).toContain('/delivery/track/');
      expect(card).toContainText('/delivery/track/');
    }

    expect(new Set(references).size, 'booking references should be unique').toBe(CITIES.length);
    assertNoPageErrors(monitor);
  });

  test('refusals and validation: >40 km refusal, prohibited attestation, invalid PIN/dimensions, no quote or payment started', async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/public/marketplace/delivery/')) requests.push(`${req.method()} ${req.url()}`);
    });
    await page.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible({
      timeout: 20_000,
    });
    await dismissCookies(page);

    // 1) Cross-city pair > 40 km road cap -> serviceability refusal, no quote.
    await fillDeliveryRoute(page, '560001', 'MG Road', '400001', 'Fort');
    await fillDeliveryParcel(page, { description: 'Intercity parcel should be refused' });
    await page.getByTestId('delivery-check-submit').click();
    await expect(page.getByTestId('delivery-serviceability-error')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('delivery-serviceability-error')).toContainText(/40|outside|radius|serviceable/i);
    await expect(page.getByTestId('delivery-quote')).toHaveCount(0);
    await expect(page.getByTestId('delivery-booking-card')).toHaveCount(0);
    expect(requests.some((line) => line.includes('/delivery/book'))).toBe(false);

    // 2) Missing prohibited-item attestation -> client validation, no serviceability call.
    await page.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await dismissCookies(page);
    await fillDeliveryRoute(page, '560001', 'MG Road', '560034', 'Koramangala');
    await page.getByRole('group', { name: 'Parcel type' }).getByRole('button', { name: 'Small parcel' }).click();
    await page.getByLabel('Weight (kg)').fill('2');
    await page.getByLabel('Length (cm)').fill('20');
    await page.getByLabel('Width (cm)').fill('15');
    await page.getByLabel('Height (cm)').fill('10');
    await page.getByLabel('Declared value').fill('2500');
    await page.getByLabel('Parcel description').fill('No prohibited attestation');
    const before = requests.length;
    const serviceabilityBeforeInvalid = requests.filter((line) =>
      line.includes('/delivery/serviceability'),
    ).length;
    await page.getByTestId('delivery-check-submit').click();
    await expect(page.getByTestId('delivery-form-error')).toContainText(/Fix 1 field/i);
    await expect(page.getByText('Confirm the parcel is not prohibited.')).toBeVisible();
    await expect(page.getByTestId('delivery-serviceability-result')).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(requests.length, 'no serviceability request should be sent on invalid attestation').toBe(before);
    await expect(page.getByTestId('delivery-quote')).toHaveCount(0);

    // 3) Invalid pincode and invalid dimensions are rejected client-side.
    await fillDeliveryRoute(page, '12', 'MG Road', '560034', 'Koramangala');
    await page.getByLabel(/I confirm this parcel is not prohibited/).check();
    await page.getByTestId('delivery-check-submit').click();
    await expect(page.getByText('Enter a valid 6-digit pickup PIN (starts 1-9).')).toBeVisible();
    await fillDeliveryRoute(page, '560001', 'MG Road', '560034', 'Koramangala');
    await page.getByLabel('Length (cm)').fill('999');
    await page.getByLabel('Weight (kg)').fill('0');
    await page.getByTestId('delivery-check-submit').click();
    await expect(page.getByText('Enter dimensions between 1 and 500 cm.').first()).toBeVisible();
    await expect(page.getByText('Enter parcel weight between 0.01 and 2000 kg.')).toBeVisible();
    await page.waitForTimeout(500);
    const serviceabilityAfterInvalid = requests.filter((line) =>
      line.includes('/delivery/serviceability'),
    ).length;
    expect(
      serviceabilityAfterInvalid,
      'invalid forms must not start serviceability/quote/payment',
    ).toBe(serviceabilityBeforeInvalid);
    expect(requests.some((line) => line.includes('/delivery/book'))).toBe(false);
    await expect(page.getByTestId('delivery-quote')).toHaveCount(0);
  });

  test('guest lookup: correct reference+phone succeeds; wrong phone or reference fails with no data leak; tampered/unknown tracking links fail honestly', async ({
    page,
    request,
  }) => {
    const monitor = attachErrorMonitor(page, 'lookup');
    const phone = uniquePhone('98654');
    const booking = await createDeliveryBookingApi(request, {
      pinA: BLR.pinA,
      areaA: BLR.areaA,
      pinB: BLR.pinB,
      areaB: BLR.areaB,
      phone,
      description: 'E2E lookup booking',
    });

    await page.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible({
      timeout: 20_000,
    });
    await dismissCookies(page);

    await page.locator('#delivery-lookup-reference').fill(booking.jobNumber);
    await page.locator('#delivery-lookup-phone').fill(booking.phone);
    await page.getByTestId('delivery-lookup-submit').click();
    const result = page.getByTestId('delivery-lookup-result');
    await expect(result).toBeVisible({ timeout: 20_000 });
    await expect(result).toContainText(booking.jobNumber);
    await expect(result).toContainText(booking.jobId);
    await expect(result).toContainText(booking.total.toFixed(2));
    await expect(result.getByTestId('delivery-tracking-link')).toHaveAttribute('href', /\/delivery\/track\//);

    // Wrong phone -> generic not-found error, previous lookup result cleared, no job data.
    await page.locator('#delivery-lookup-phone').fill('9000000000');
    await page.getByTestId('delivery-lookup-submit').click();
    await expect(page.getByTestId('delivery-lookup-error')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('delivery-lookup-result')).toHaveCount(0);
    const pageText = await page.locator('main').innerText();
    expect(pageText).not.toContain(booking.jobNumber);
    expect(pageText).not.toContain(booking.jobId);

    // Unknown reference with the right phone -> same generic failure.
    await page.locator('#delivery-lookup-reference').fill('DEL-20260101-NOPE00');
    await page.locator('#delivery-lookup-phone').fill(booking.phone);
    await page.getByTestId('delivery-lookup-submit').click();
    await expect(page.getByTestId('delivery-lookup-error')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('delivery-lookup-result')).toHaveCount(0);

    // Tampered tracking token -> honest error, no live data or booking reference revealed.
    const token = booking.trackingToken;
    const tampered = `${token.slice(0, -3)}${token.endsWith('aaa') ? 'bbb' : 'aaa'}`;
    await page.goto(`/delivery/track/${encodeURIComponent(tampered)}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('delivery-tracking-error')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Tracking link unavailable' })).toBeVisible();
    await expect(page.getByText(/No live location is shown without a verified tracking link/)).toBeVisible();
    await expect(page.getByTestId('delivery-tracking-status')).toHaveCount(0);
    const tamperedText = await page.locator('main').innerText();
    expect(tamperedText).not.toContain(booking.jobNumber);
    expect(tamperedText).not.toContain(booking.phone);

    // Unknown / malformed token -> honest error state.
    await page.goto('/delivery/track/not-a-valid-token', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('delivery-tracking-error')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('delivery-tracking-status')).toHaveCount(0);
    assertNoPageErrors(monitor);
  });

  test('tracking page with a real assigned rider: live-safe masked contact (call/chat disabled), no raw phone leak, customer cancel action works against real backend', async ({
    page,
    request,
  }) => {
    const monitor = attachErrorMonitor(page, 'tracking');
    const session = await apiRiderSession(request, RIDERS.tracking.phone, 'e2e-tracking-rider');
    await apiRiderOnline(request, session.accessToken, BLR.pickup);
    let booking: Awaited<ReturnType<typeof createDeliveryBookingApi>> | undefined;
    let cancelledViaUi = false;
    try {
      booking = await createDeliveryBookingApi(request, {
        pinA: LOCAL_HOPS[0].pinA,
        areaA: LOCAL_HOPS[0].areaA,
        pinB: LOCAL_HOPS[0].pinB,
        areaB: LOCAL_HOPS[0].areaB,
        description: 'E2E tracking assigned rider',
      });
      const redispatch = await adminRedispatch(request, booking.jobId, 'E2E tracking assign rider');
      const offer = (redispatch.dispatchedOffers ?? []).find(
        (row: any) => String(row.riderId) === RIDERS.tracking.riderId,
      );
      expect(offer, `expected offer for ${RIDERS.tracking.riderId}: ${JSON.stringify(redispatch)}`).toBeTruthy();
      const accept = await apiRiderAcceptOffer(request, session.accessToken, offer.offerId);
      expect(['rider_assigned', 'en_route_pickup']).toContain(String(accept.status));

      const before = await apiTracking(request, booking.trackingToken);
      expect(before.status).toBe(200);
      const beforeStatus = String(before.body.status);
      expect(['rider_assigned', 'en_route_pickup']).toContain(beforeStatus);

      const trackUrl = new URL(booking.trackingUrl);
      await page.goto(`${trackUrl.pathname}${trackUrl.search}`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('delivery-tracking-page')).toBeVisible();
      const status = page.getByTestId('delivery-tracking-status');
      await expect(status).toBeVisible({ timeout: 20_000 });
      await expect(status).toHaveAttribute('data-status', /rider_assigned|en_route_pickup/);
      await expect(status).toContainText(/Rider (en route to pickup|assigned)/);
      await expect(page.getByTestId('delivery-tracking-transport')).toBeVisible();
      await expect(page.getByTestId('delivery-tracking-timeline')).toContainText('Booking confirmed');
      await expect(page.getByTestId('delivery-tracking-timeline')).toContainText('Rider assigned');
      await expect(page.locator('main')).toContainText(/Dev payment|Prepaid|pending/i);

      // Assigned rider card + masked contact: call/chat disabled with honest note.
      const riderCard = page.getByTestId('delivery-tracking-rider');
      await expect(riderCard).toBeVisible();
      await expect(riderCard).toContainText('E2E Realtime Rider Four');
      const maskedPhone = page.getByTestId('delivery-masked-phone');
      await expect(maskedPhone).toContainText('*');
      await expect(maskedPhone).not.toContainText(RIDERS.tracking.phone);
      await expect(page.getByTestId('delivery-masked-call')).toBeDisabled();
      await expect(page.getByTestId('delivery-masked-chat')).toBeDisabled();
      await expect(riderCard).toContainText('not enabled on this public link yet');

      // Raw phone numbers must not leak anywhere on the public tracking page.
      const mainText = await page.locator('main').innerText();
      expect(mainText).not.toContain(RIDERS.tracking.phone);
      expect(mainText).not.toContain(booking.phone);
      expect(mainText).not.toMatch(new RegExp(`${RIDERS.tracking.phone.slice(0, 5)}`));
      expect(mainText).not.toContain('98765');

      // Customer actions are live: cancel is available before pickup, while
      // dispute/rating are not yet eligible. Clicking sends the real API request
      // with the tracking token + Idempotency-Key and updates the read model.
      const actions = page.getByTestId('delivery-tracking-actions');
      await expect(actions).toContainText('recorded against this booking');
      await expect(page.getByTestId('delivery-action-cancel')).toBeEnabled();
      await expect(page.getByTestId('delivery-action-dispute')).toBeDisabled();
      await expect(page.getByTestId('delivery-action-rate')).toBeDisabled();

      await page.getByTestId('delivery-action-cancel').click();
      await expect(page.getByTestId('delivery-action-form-cancel')).toBeVisible();
      await page.getByTestId('delivery-cancel-reason-wrong_address').click();
      await page.getByLabel('Cancellation note').fill('E2E customer changed plan');
      const [cancelResponse] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.request().method() === 'POST' &&
            res.url().includes(`/bookings/${booking!.jobId}/cancel`),
        ),
        page.getByTestId('delivery-action-confirm').click(),
      ]);
      expect(cancelResponse.status(), JSON.stringify(await cancelResponse.json())).toBe(200);
      const cancelRequest = cancelResponse.request();
      expect(new URL(cancelRequest.url()).searchParams.get('token')).toBe(booking.trackingToken);
      const cancelKey =
        cancelRequest.headers()['idempotency-key'] ?? cancelRequest.headers()['Idempotency-Key'];
      expect(cancelKey).toMatch(/^delivery-/);
      expect(cancelRequest.postDataJSON()).toEqual({
        reason: 'wrong_address',
        note: 'E2E customer changed plan',
      });
      cancelledViaUi = true;
      await expect(page.getByTestId('delivery-tracking-status')).toHaveAttribute(
        'data-status',
        'cancelled_by_customer',
        { timeout: 20_000 },
      );
      await expect(page.getByTestId('delivery-tracking-action-note')).toHaveAttribute(
        'data-tone',
        'success',
      );
      await expect(page.getByTestId('delivery-tracking-action-note')).toContainText(/cancelled/i);
      await expect(page.getByTestId('delivery-tracking-action-note')).toContainText(
        /no refund was executed by this endpoint/i,
      );
      await expect(page.getByTestId('delivery-cancellation-summary')).toBeVisible();
      await expect(page.getByTestId('delivery-cancellation-summary')).toContainText('cancellation fee');
      await expect(page.getByTestId('delivery-action-cancel')).toBeDisabled();
      await expect(page.getByTestId('delivery-action-dispute')).toBeDisabled();
      await expect(page.getByTestId('delivery-action-rate')).toBeDisabled();

      const after = await apiTracking(request, booking.trackingToken);
      expect(after.status).toBe(200);
      expect(after.body.status).toBe('cancelled_by_customer');
      expect(after.body.cancellation).toMatchObject({
        reason: 'wrong_address',
        refundExecution: 'not_executed',
      });
      expect(after.body.cancellation?.note).toBe('E2E customer changed plan');
      assertNoPageErrors(monitor);
    } finally {
      // Cancel the assigned-but-not-picked-up booking to release the rider, then ensure offline.
      if (booking && !cancelledViaUi) {
        await publicCancelBooking(request, booking.jobId, booking.trackingToken, 'changed_plan').catch(
          () => undefined,
        );
      }
      await apiRiderOffline(request, session.accessToken);
    }
  });

  test('mobile delivery desk: labelled controls, no native select/date inputs in marketplace delivery surface, no overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const monitor = attachErrorMonitor(page, 'delivery-mobile');
    await page.goto('/delivery', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Send it across town, transparently.' })).toBeVisible({
      timeout: 20_000,
    });
    await dismissCookies(page);
    await expect(page.getByLabel('Pickup pincode')).toBeVisible();
    await expect(page.getByLabel('Drop pincode')).toBeVisible();
    await expect(page.getByLabel('Parcel description')).toBeVisible();

    const nativeControls = await page
      .locator('main select, main input[type="date"], main input[type="datetime-local"]')
      .count();
    expect(nativeControls, 'delivery desk must not use native select/date controls').toBe(0);

    await fillDeliveryRoute(page, BLR.pinA, BLR.areaA, BLR.pinB, BLR.areaB);
    await fillDeliveryParcel(page, { description: 'Mobile E2E parcel' });
    await page.getByTestId('delivery-check-submit').click();
    await expect(page.getByTestId('delivery-serviceability-result')).toContainText('Serviceable', {
      timeout: 25_000,
    });
    await expect(page.getByTestId('delivery-quote')).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('delivery-quote-total')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'delivery desk mobile');
    assertNoPageErrors(monitor);
  });
});
