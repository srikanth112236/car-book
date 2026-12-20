import { test, expect, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID, loginAs } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

async function acceptCookies(page: Page) {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 3000 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

const futureIso = '2028-02-15T09:00:00+05:30';
const futureDate = '2028-02-15';

/**
 * Phase 4: one-way rides & stops — seller 3-step create with live stop-cost
 * re-totalling and autosaved draft, public trip-search ride cards, ride detail
 * (route map, stop timeline, fare breakdown) and seat booking; moderator
 * on-behalf creation.
 */
test.describe('Marketplace one-way rides (Phase 4)', () => {
  test('vendor creates a ride with two stops via the 3-step flow, sees live totals and publishes', async ({ page }) => {
    const title = `E2E ride ${Date.now().toString(36)}`;
    await staffLogin(page, 'vendor');
    await staffGoto(page, 'vendor', '/vendor/rides');
    await expect(page.getByRole('heading', { name: 'One-way rides' })).toBeVisible({ timeout: 25_000 });

    // Draft autosave: typing and closing keeps the draft for the next open.
    await page.evaluate(() => localStorage.removeItem('mk-ride-draft'));
    await page.getByRole('button', { name: /\+ New ride/i }).click();
    await page.getByLabel('Ride title').fill('Autosaved draft ride');
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('button', { name: /\+ New ride/i }).click();
    await expect(page.getByLabel('Ride title')).toHaveValue('Autosaved draft ride');
    await page.getByRole('button', { name: 'Close' }).click();
    await page.evaluate(() => localStorage.removeItem('mk-ride-draft'));

    // Step 1: route & schedule.
    await page.getByRole('button', { name: /\+ New ride/i }).click();
    await page.getByLabel('Ride title').fill(title);
    await page.getByLabel('From city').fill('Hyderabad');
    await page.getByLabel('To city').fill('Vijayawada');
    await page.getByLabel('Departure').fill('2028-02-15T09:00');
    await page.getByLabel('Seats').fill('4');
    await expect(page.locator('.leaflet-container')).toBeVisible();
    await page.getByRole('button', { name: 'Next', exact: true }).click();

    // Step 2: stops + live cost re-totalling.
    await page.getByLabel(/Base price per seat/).fill('800');
    await page.getByRole('button', { name: /\+ Add stop/i }).click();
    await page.getByRole('button', { name: /\+ Add stop/i }).click();
    const stop0 = page.getByTestId('ride-stop-row-0');
    const stop1 = page.getByTestId('ride-stop-row-1');
    await stop0.getByLabel(/Stop 1 place/).fill('Suryapet');
    await stop0.getByLabel('Arrival time').fill('11:00');
    await stop0.getByLabel('Stop cost (₹)').fill('100');
    await stop0.getByLabel('Stop break (min)').fill('15');
    await stop0.getByLabel('Stop note').fill('Tea break');
    await stop1.getByLabel(/Stop 2 place/).fill('Guntur');
    await stop1.getByLabel('Arrival time').fill('12:30');
    await stop1.getByLabel('Stop cost (₹)').fill('50');
    await stop1.getByLabel('Stop break (min)').fill('10');
    await expect(page.getByTestId('ride-total-per-seat')).toHaveText('₹950');
    // Editing a stop cost re-totals immediately.
    await stop1.getByLabel('Stop cost (₹)').fill('75');
    await expect(page.getByTestId('ride-total-per-seat')).toHaveText('₹975');
    await stop1.getByLabel('Stop cost (₹)').fill('50');
    await expect(page.getByTestId('ride-total-per-seat')).toHaveText('₹950');
    await expect(page.getByText(/Base ₹800 \+ stops ₹150 =/)).toBeVisible();
    await page.getByRole('button', { name: 'Next', exact: true }).click();

    // Step 3: luggage, extras, publish.
    await page.getByLabel('Luggage allowance (kg)').fill('20');
    await page.getByRole('button', { name: /\+ Add extra/i }).click();
    await page.getByLabel('Extra name').fill('Water bottle');
    await page.getByLabel('Extra price (₹)').fill('50');
    await page.getByRole('button', { name: 'Publish ride' }).click();
    await expect(page.getByText('Ride published')).toBeVisible({ timeout: 15_000 });

    const row = page.getByTestId('vendor-ride-row').filter({ hasText: title }).first();
    await expect(row).toBeVisible();
    await expect(row).toContainText('published');
    await expect(row).toContainText('Hyderabad → Vijayawada');
    await expect(row).toContainText('2 stops');
    await expect(row).toContainText('4 of 4 seats left');
    await expect(row).toContainText('₹950/seat');

    // Cleanup: pause then delete the test ride.
    await row.getByRole('button', { name: 'Pause' }).click();
    await expect(page.getByText('Ride paused')).toBeVisible({ timeout: 15_000 });
    page.once('dialog', (d) => d.accept());
    await page.getByTestId('vendor-ride-row').filter({ hasText: title }).first().getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByTestId('vendor-ride-row').filter({ hasText: title })).toHaveCount(0, { timeout: 15_000 });
    await page.evaluate(() => localStorage.removeItem('mk-ride-draft'));
  });

  test('published ride appears in one-way trip search, detail shows stops and total, and seats can be booked', async ({ page, request }) => {
    const vendor = await loginAs(request, 'vendor');
    const title = `E2E public ride ${Date.now().toString(36)}`;
    const createRes = await request.post(`${API_BASE}/marketplace/rides`, {
      headers: { Authorization: `Bearer ${vendor.token}` },
      data: {
        title,
        assetClass: 'tempo',
        route: { start: 'Hyderabad', end: 'Vijayawada' },
        departureAt: futureIso,
        seats: 4,
        basePrice: 800,
        status: 'published',
        stops: [
          { place: 'Suryapet', arriveAt: '11:00', cost: 100, breakMinutes: 15, note: 'Tea break' },
          { place: 'Guntur', arriveAt: '12:30', cost: 50, breakMinutes: 10 },
        ],
        luggage: { allowanceKg: 20, carryOn: true, note: '1 bag per seat' },
        extras: [{ name: 'Water bottle', price: 50 }],
        cancellationPolicy: { freeHours: 24, partialHours: 6, partialPct: 50 },
      },
    });
    expect(createRes.status()).toBe(201);
    const created = await createRes.json();
    expect(created).toEqual(
      expect.objectContaining({ totalPerSeat: 950, stopsTotal: 150, status: 'published', route: { start: 'Hyderabad', end: 'Vijayawada' } }),
    );

    try {
      // Public search API: date + origin + destination + passengers filter.
      const searchTwo = await request.get(
        `${API_BASE}/public/marketplace/rides?companyId=${COMPANY_ID}&origin=Hyderabad&destination=Vijayawada&date=${futureDate}&passengers=2`,
      );
      const searchTwoBody = await searchTwo.json();
      const found = searchTwoBody.rows.find((r: any) => r.title === title);
      expect(found).toEqual(
        expect.objectContaining({ totalPerSeat: 950, seatsLeft: 4, stopsTotal: 150 }),
      );
      expect(found.stops).toHaveLength(2);
      // 5 passengers cannot fit in 4 seats.
      const searchFive = await request.get(
        `${API_BASE}/public/marketplace/rides?companyId=${COMPANY_ID}&origin=Hyderabad&destination=Vijayawada&date=${futureDate}&passengers=5`,
      );
      const searchFiveBody = await searchFive.json();
      expect(searchFiveBody.rows.find((r: any) => r.title === title)).toBeUndefined();

      // Trip-search UI lists the ride with the compact summary and a stop chip.
      await page.goto(`/marketplace?mode=oneway&from=Hyderabad&to=Vijayawada&fromDate=${futureDate}&passengers=2`);
      await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
      await acceptCookies(page);
      await expect(page.getByRole('heading', { name: 'One-way rides' })).toBeVisible({ timeout: 20_000 });
      const rideCard = page.getByTestId('ride-card').filter({ hasText: title }).first();
      await expect(rideCard).toBeVisible({ timeout: 20_000 });
      await expect(rideCard).toContainText(/Hyderabad → Vijayawada · 2 stops · 4 seats/);
      await expect(rideCard).toContainText('₹950');
      await expect(rideCard).toContainText('via Suryapet');
      await expect(rideCard).toContainText('via Guntur');

      // Ride detail: route map, timeline, fare breakdown.
      await rideCard.click();
      await expect(page).toHaveURL(new RegExp(`/marketplace/rides/${created._id}`));
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible({ timeout: 25_000 });
      await expect(page.getByTestId('ride-route-heading')).toContainText('Hyderabad');
      await expect(page.getByTestId('ride-route-heading')).toContainText('Vijayawada');
      await expect(page.getByTestId('map-route-label')).toHaveText('Hyderabad → Vijayawada');
      const timelineStops = page.getByTestId('ride-timeline-stop');
      await expect(timelineStops).toHaveCount(2);
      await expect(timelineStops.nth(0)).toContainText('Suryapet');
      await expect(timelineStops.nth(0)).toContainText('Arrives 11:00');
      await expect(timelineStops.nth(0)).toContainText('15 min break');
      await expect(timelineStops.nth(0)).toContainText('+₹100 per seat');
      await expect(timelineStops.nth(1)).toContainText('Guntur');
      await expect(timelineStops.nth(1)).toContainText('+₹50 per seat');
      await expect(page.getByTestId('ride-total-per-seat')).toHaveText('₹950');
      await expect(page.getByText(/Free until 24h before departure/i)).toBeVisible();
      await expect(page.getByText(/20 kg per seat/i)).toBeVisible();

      // Book 2 seats + 1 extra: subtotal (950+50)*2 = 2000, GST 360, total 2360.
      await page.getByRole('button', { name: 'Increase seats' }).click();
      await expect(page.getByTestId('ride-seat-count')).toHaveText('2');
      await page.getByLabel(/Water bottle/).check();
      await page.getByLabel('Your name').fill('Ride Tester');
      await page.getByLabel('Mobile number').fill('9876500888');
      await page.getByLabel(/privacy notice/i).check();
      await page.getByRole('button', { name: 'Request seats' }).click();
      const confirmation = page.getByRole('status').filter({ hasText: 'Ride seats requested' });
      await expect(confirmation).toBeVisible({ timeout: 20_000 });
      await expect(confirmation).toContainText(/BK-/);
      await expect(confirmation).toContainText('₹2,360');
      await expect(confirmation).toContainText('2 seats');
      // Remaining seats update in the header.
      await expect(page.getByText(/2 seats left/i).first()).toBeVisible();
    } finally {
      await request.post(`${API_BASE}/marketplace/rides/${created._id}/pause`, {
        headers: { Authorization: `Bearer ${vendor.token}` },
      });
    }
  });

  test('moderator can create a published ride on behalf of a seller (audited, onBehalfOf set)', async ({ request }) => {
    const vendor = await loginAs(request, 'vendor');
    const platform = await loginAs(request, 'platform');
    const stamp = Date.now().toString(36);
    const draft = await request.post(`${API_BASE}/marketplace/rides`, {
      headers: { Authorization: `Bearer ${vendor.token}` },
      data: {
        title: `E2E seller seed ${stamp}`,
        route: { start: 'Hyderabad', end: 'Warangal' },
        departureAt: futureIso,
        seats: 6,
        basePrice: 500,
        status: 'draft',
      },
    });
    expect(draft.status()).toBe(201);
    const sellerRide = await draft.json();
    expect(sellerRide.sellerId).toBeTruthy();

    const onBehalf = await request.post(`${API_BASE}/marketplace/rides`, {
      headers: { Authorization: `Bearer ${platform.token}` },
      data: {
        title: `E2E on-behalf ride ${stamp}`,
        sellerId: sellerRide.sellerId,
        route: { start: 'Hyderabad', end: 'Warangal' },
        departureAt: futureIso,
        seats: 12,
        basePrice: 400,
        status: 'published',
        stops: [{ place: 'Jangaon', arriveAt: '10:30', cost: 40, breakMinutes: 10 }],
      },
    });
    expect(onBehalf.status()).toBe(201);
    const platformRide = await onBehalf.json();
    expect(platformRide.onBehalfOf).toBe(sellerRide.sellerId);
    expect(platformRide.sellerId).toBe(sellerRide.sellerId);
    expect(platformRide.totalPerSeat).toBe(440);

    const search = await request.get(
      `${API_BASE}/public/marketplace/rides?companyId=${COMPANY_ID}&origin=Hyderabad&destination=Warangal&date=${futureDate}`,
    );
    const searchBody = await search.json();
    expect(searchBody.rows.some((r: any) => r.rideId === platformRide.rideId)).toBe(true);

    await request.post(`${API_BASE}/marketplace/rides/${platformRide._id}/pause`, {
      headers: { Authorization: `Bearer ${platform.token}` },
    });
    await request.delete(`${API_BASE}/marketplace/rides/${platformRide._id}`, {
      headers: { Authorization: `Bearer ${platform.token}` },
    });
    await request.delete(`${API_BASE}/marketplace/rides/${sellerRide._id}`, {
      headers: { Authorization: `Bearer ${vendor.token}` },
    });
  });
});
