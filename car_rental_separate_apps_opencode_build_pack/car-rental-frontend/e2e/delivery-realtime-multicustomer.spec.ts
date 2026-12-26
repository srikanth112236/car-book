import { test, expect } from '@playwright/test';
import {
  BASE_URL,
  BLR,
  RIDERS,
  adminRedispatch,
  apiRiderAcceptOffer,
  apiRiderOffline,
  apiRiderOnline,
  apiRiderSession,
  apiTracking,
  assertNoPageErrors,
  attachErrorMonitor,
  createDeliveryBookingApi,
  publicCancelBooking,
  uniquePhone,
} from './helpers/realtime-e2e';

const RIDER_POOL = [
  RIDERS.bengaluru,
  RIDERS.mumbai,
  RIDERS.pwa,
  RIDERS.tracking,
  RIDERS.actions,
] as const;

test('multi-customer tracking: 5 customers see only their own rider live via Socket.IO without reload', async ({
  browser,
  request,
}) => {
  test.setTimeout(300_000);
  const sessions = new Map<string, { accessToken: string; riderId: string }>();
  const bookings: Array<Awaited<ReturnType<typeof createDeliveryBookingApi>>> = [];
  const intendedRiders: Array<{ riderId: string; riderName: string }> = [];
  let context: Awaited<ReturnType<typeof browser.newContext>> | null = null;
  const pages: any[] = [];
  const monitors: Array<{ monitor: any }> = [];

  try {
    for (const rider of RIDER_POOL) {
      const session = await apiRiderSession(
        request,
        rider.phone,
        `e2e-multicustomer-${rider.riderId}`,
      );
      sessions.set(rider.riderId, session);
    }

    context = await browser.newContext({
      baseURL: BASE_URL,
      viewport: { width: 1280, height: 900 },
      serviceWorkers: 'block',
    });

    // One deterministic job per rider: only the intended rider is online (and
    // previous riders are busy), so wave dispatch offers to that rider. The
    // customer page is opened while searching_rider, before acceptance.
    for (let index = 0; index < RIDER_POOL.length; index += 1) {
      const rider = RIDER_POOL[index];
      const session = sessions.get(rider.riderId)!;
      await apiRiderOnline(request, session.accessToken, BLR.pickup);
      const booking = await createDeliveryBookingApi(request, {
        pinA: BLR.pinA,
        areaA: 'MG Road',
        pinB: BLR.pinA,
        areaB: 'Tasker Town',
        phone: uniquePhone('98765'),
        description: `E2E multicustomer ${index} ${Date.now().toString(36)}`,
      });
      bookings.push(booking);
      intendedRiders.push({ riderId: rider.riderId, riderName: rider.name });
      const redispatch = await adminRedispatch(
        request,
        booking.jobId,
        `E2E multicustomer dispatch ${index}`,
      );
      const offers = Array.isArray(redispatch.dispatchedOffers) ? redispatch.dispatchedOffers : [];
      const intendedOffer = offers.find((row: any) => String(row.riderId) === rider.riderId);
      expect(
        intendedOffer,
        `intended rider ${rider.riderId} was not dispatched for ${booking.jobNumber}: ${JSON.stringify(redispatch).slice(0, 800)}`,
      ).toBeTruthy();

      const page = await context.newPage();
      pages.push(page);
      monitors.push({ monitor: attachErrorMonitor(page, `multicustomer-${index}`) });
      const trackUrl = new URL(booking.trackingUrl);
      await page.goto(`${trackUrl.pathname}${trackUrl.search}`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('delivery-tracking-page')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('delivery-tracking-status')).toHaveAttribute(
        'data-status',
        'searching_rider',
        { timeout: 20_000 },
      );
      await expect(page.getByTestId('delivery-tracking-rider')).toHaveCount(0);

      // Accept now (page already open): the rider becomes busy, which also keeps
      // later wave dispatches deterministic, and this page patches live.
      const accept = await apiRiderAcceptOffer(request, session.accessToken, intendedOffer.offerId);
      expect(['rider_assigned', 'en_route_pickup'], JSON.stringify(accept)).toContain(
        String(accept.status),
      );
    }

    // (All accepts already done above, one per already-open customer page.)
    for (let index = 0; index < bookings.length; index += 1) {
      const page = pages[index];
      const booking = bookings[index];
      const expected = intendedRiders[index];
      await expect(page.getByTestId('delivery-tracking-status')).toHaveAttribute(
        'data-status',
        /rider_assigned|en_route_pickup/,
        { timeout: 25_000 },
      );
      const riderCard = page.getByTestId('delivery-tracking-rider');
      await expect(riderCard).toBeVisible({ timeout: 25_000 });
      await expect(riderCard).toContainText(expected.riderName);
      await expect(page.getByTestId('delivery-masked-phone')).toContainText('*');
      await expect(page.getByTestId('delivery-masked-phone')).not.toContainText(
        RIDER_POOL[index].phone,
      );
      const mainText = await page.locator('main').innerText();
      expect(mainText).toContain(booking.jobNumber);
      expect(mainText).not.toContain(booking.phone);
      for (let otherIndex = 0; otherIndex < bookings.length; otherIndex += 1) {
        if (otherIndex === index) continue;
        expect(mainText, `page ${index} leaked rider ${intendedRiders[otherIndex].riderName}`).not.toContain(
          intendedRiders[otherIndex].riderName,
        );
        expect(mainText).not.toContain(bookings[otherIndex].jobNumber);
      }
      const tracked = await apiTracking(request, booking.trackingToken);
      expect(tracked.status).toBe(200);
      expect(tracked.body.jobId).toBe(booking.jobId);
      expect(tracked.body.rider?.name ?? '').toBe(expected.riderName);
    }

    for (const { monitor } of monitors) assertNoPageErrors(monitor);
  } finally {
    for (const booking of bookings) {
      await publicCancelBooking(request, booking.jobId, booking.trackingToken, 'changed_plan').catch(
        () => undefined,
      );
    }
    for (const session of sessions.values()) {
      await apiRiderOffline(request, session.accessToken).catch(() => undefined);
    }
    if (context) await context.close().catch(() => undefined);
  }
});
