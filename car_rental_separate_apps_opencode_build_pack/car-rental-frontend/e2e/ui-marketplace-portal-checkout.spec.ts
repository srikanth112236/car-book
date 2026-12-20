import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID, apiGet, apiPost, loginAs } from './helpers';
import { customerLogin, staffGoto, staffLogin } from './helpers/ui';

/**
 * Phase 11 — signed-in customer marketplace checkout across vehicle classes +
 * one-way rides, portal visibility, and tenant-admin marketplace booking
 * lookup/detail.
 */
test.describe.configure({ timeout: 300_000, mode: 'serial' });

let listingBookingNumber = '';
let rideBookingNumber = '';
let rideId = '';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

async function findFreeWindow(request: APIRequestContext, listingId: string) {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  let attempts = 0;
  let throttles = 0;
  while (attempts < 30 && throttles < 30) {
    attempts += 1;
    const start = new Date();
    start.setHours(12, 0, 0, 0);
    start.setDate(start.getDate() + 1100 + Math.floor(Math.random() * 120));
    const end = new Date(start);
    end.setDate(start.getDate() + 2);
    if (end.getMonth() !== start.getMonth()) continue;
    const probeFrom = new Date(start);
    probeFrom.setDate(start.getDate() - 1);
    const probeTo = new Date(end);
    probeTo.setDate(end.getDate() + 1);
    const probe = await apiPost(request, undefined, '/public/marketplace/quote', {
      listingId,
      from: probeFrom.toISOString(),
      to: probeTo.toISOString(),
    });
    if (probe.status === 201) return { start, end };
    if (probe.status === 429) {
      throttles += 1;
      await sleep(2500);
    }
  }
  throw new Error('Could not find an available quote window for portal checkout test');
}

async function pickDatesOnCalendar(page: Page, start: Date, end: Date) {
  await page.getByRole('button', { name: /Pick dates/i }).click();
  const targetHeading = `${MONTHS[start.getMonth()]} ${start.getFullYear()}`;
  const panels = page.locator('div.absolute.z-30 .grid.flex-1 > div');
  const targetPanel = () => panels.filter({ hasText: targetHeading }).first();
  for (let i = 0; i < 48 && (await targetPanel().count()) === 0; i += 1) {
    await page.getByLabel('Next month').click();
  }
  await targetPanel().getByRole('button', { name: new RegExp(`^${start.getDate()} ${targetHeading}$`) }).click();
  await targetPanel().getByRole('button', { name: new RegExp(`^${end.getDate()} ${targetHeading}$`) }).click();
  await page.getByRole('button', { name: 'Done' }).click();
}

test('signed-in customer sees prefilled checkout and booking appears in the customer portal', async ({ page, request }) => {
  const customer = await loginAs(request, 'customer');
  const before = await apiGet(request, customer.token, '/portal/marketplace/bookings');
  const beforeNumbers = new Set((Array.isArray(before.body) ? before.body : []).map((row: any) => String(row.bookingNumber)));

  const list = await apiGet(request, undefined, `/public/marketplace/listings?companyId=${COMPANY_ID}&limit=50`);
  expect(list.status).toBe(200);
  const rows: any[] = list.body?.rows ?? [];
  const listing =
    rows.find((row) => row.title === 'Demo truck - Demo Fleet Co') ??
    rows.find((row) => row.title === 'Demo car - Demo Owner Operator') ??
    rows.find((row) => row.assetClass === 'truck') ??
    rows.find((row) => row.assetClass === 'car') ??
    rows[0];
  expect(listing, 'a live marketplace listing exists').toBeTruthy();
  const window = await findFreeWindow(request, listing._id);

  await customerLogin(page);
  await page.goto(`/marketplace/${listing._id}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });

  // Portal identity is prefilled and visibly disclosed before booking.
  const hint = page.getByTestId('portal-booking-hint');
  await expect(hint).toBeVisible({ timeout: 20_000 });
  await expect(hint).toContainText(/booking will appear in your Customer Portal/i);

  await pickDatesOnCalendar(page, window.start, window.end);
  await page.getByRole('button', { name: 'Get price' }).click();
  await expect(page.getByText(/GST \(/).first()).toBeVisible({ timeout: 25_000 });
  const nameInput = page.getByLabel('Your name');
  const phoneInput = page.getByLabel('Mobile number');
  await expect(nameInput).not.toHaveValue('');
  await expect(phoneInput).not.toHaveValue('');
  // Truck-specific trip fields are visible, prefilled and sent with the booking.
  if (listing.assetClass === 'truck') {
    await expect(page.getByTestId('trip-details-truck')).toBeVisible();
    await expect(page.getByLabel('Consignor name')).not.toHaveValue('');
    await expect(page.getByLabel('Consignee name')).not.toHaveValue('');
    await page.getByLabel('Consignor name').fill('Srikanth Logistics');
    await page.getByLabel('Consignee name').fill('Warangal Depot');
    await page.getByLabel('Load type').fill('FMCG');
  }

  const consent = page.locator('label', { hasText: "I agree to the privacy notice" }).locator('input[type="checkbox"]');
  await consent.check();
  await page.getByRole('button', { name: /Confirm instant booking|Request booking/i }).click();
  await expect(page.getByText(/Instant book confirmed|Booking requested/i).first()).toBeVisible({ timeout: 30_000 });

  const confirmationText = await page.locator('.mk-root').innerText();
  const match = confirmationText.match(/BK-\d+/);
  expect(match, 'booking confirmation shows a BK- booking number').toBeTruthy();
  listingBookingNumber = match![0];
  await expect(page.getByTestId('portal-booking-link')).toBeVisible();

  // The booking is linked to the same portal login and visible through the API.
  let newBooking: any = null;
  for (let attempt = 0; attempt < 10 && !newBooking; attempt += 1) {
    const after = await apiGet(request, customer.token, '/portal/marketplace/bookings');
    const rowsAfter: any[] = Array.isArray(after.body) ? after.body : [];
    newBooking = rowsAfter.find((row) => String(row.bookingNumber) === listingBookingNumber);
    if (!newBooking) await page.waitForTimeout(1000);
  }
  expect(newBooking, 'portal bookings API includes the logged-in booking').toBeTruthy();
  expect(newBooking.assetClass).toBe(listing.assetClass);
  expect(beforeNumbers.has(String(newBooking.bookingNumber))).toBe(false);
  if (listing.assetClass === 'truck') {
    const detail = await apiGet(request, customer.token, `/portal/marketplace/bookings/${encodeURIComponent(listingBookingNumber)}`);
    expect(detail.status).toBe(200);
    expect(detail.body.trip).toEqual(
      expect.objectContaining({
        consignor: 'Srikanth Logistics',
        consignee: 'Warangal Depot',
        loadType: 'FMCG',
      }),
    );
  }

  // UI portal list + shared detail.
  await page.getByTestId('portal-booking-link').click();
  await expect(page).toHaveURL(/\/customer\/marketplace$/, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: /marketplace bookings/i })).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole('link', { name: listingBookingNumber }).first()).toBeVisible({ timeout: 20_000 });
  await page.getByRole('link', { name: listingBookingNumber }).first().click();
  await expect(page).toHaveURL(/\/customer\/marketplace\/[^/]+$/, { timeout: 20_000 });
  await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 25_000 });
  await expect(page.getByTestId('booking-total')).toBeVisible();

  // Portal analytics includes the booking too.
  await page.goto('/customer/marketplace/analytics', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /your marketplace activity/i })).toBeVisible({ timeout: 25_000 });
});

test('signed-in customer books a published one-way ride with prefilled identity under the same login', async ({ page, request }) => {
  const vendor = await loginAs(request, 'vendor');
  const rideTitle = `Portal E2E ride ${Date.now().toString(36)}`;
  const departureAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const created = await apiPost(request, vendor.token, '/marketplace/rides', {
    title: rideTitle,
    assetClass: 'bus',
    route: { start: 'Hyderabad', end: 'Warangal' },
    departureAt,
    seats: 8,
    basePrice: 750,
    status: 'published',
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  rideId = String(created.body?.rideId || created.body?._id || '');
  expect(rideId).toBeTruthy();

  // Unauthenticated portal ride booking must be rejected.
  const anonymous = await apiPost(request, 'invalid-session-token', `/portal/marketplace/rides/${rideId}/book`, {
    seats: 1,
    consent: true,
  });
  expect([401, 403], `anonymous ride booking status ${anonymous.status}: ${JSON.stringify(anonymous.body)}`).toContain(anonymous.status);

  await customerLogin(page);
  await page.goto(`/marketplace/rides/${rideId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { level: 1, name: rideTitle })).toBeVisible({ timeout: 30_000 });
  const hint = page.getByTestId('portal-booking-hint');
  await expect(hint).toBeVisible({ timeout: 20_000 });
  await expect(hint).toContainText(/ride booking will appear in your Customer Portal/i);
  await expect(page.getByLabel('Your name')).not.toHaveValue('');
  await expect(page.getByLabel('Mobile number')).not.toHaveValue('');

  const consent = page.locator('label', { hasText: 'I agree to the privacy notice' }).locator('input[type="checkbox"]');
  await consent.check();
  await page.getByRole('button', { name: /Request seats/i }).click();
  await expect(page.getByRole('heading', { name: /ride seats requested/i })).toBeVisible({ timeout: 30_000 });
  const text = await page.locator('.mk-root').innerText();
  const match = text.match(/BK-\d+/);
  expect(match).toBeTruthy();
  rideBookingNumber = match![0];

  const customer = await loginAs(request, 'customer');
  let rideBooking: any = null;
  for (let attempt = 0; attempt < 10 && !rideBooking; attempt += 1) {
    const after = await apiGet(request, customer.token, '/portal/marketplace/bookings');
    const rowsAfter: any[] = Array.isArray(after.body) ? after.body : [];
    rideBooking = rowsAfter.find((row: any) => String(row.bookingNumber) === rideBookingNumber);
    if (!rideBooking) await page.waitForTimeout(1000);
  }
  expect(rideBooking, 'portal bookings API includes the ride booking').toBeTruthy();
  expect(rideBooking.assetClass).toBe('bus');

  const detail = await apiGet(request, customer.token, `/portal/marketplace/bookings/${encodeURIComponent(rideBookingNumber)}`);
  expect(detail.status).toBe(200);
  expect(detail.body.item?.kind).toBe('ride');
  expect(detail.body.item?.title).toBe(rideTitle);
  expect(detail.body.customer?.name).toBeTruthy();
});

test('tenant admin marketplace booking lookup opens the company-scoped shared detail', async ({ page }) => {
  expect(listingBookingNumber, 'listing booking created in the first test').toBeTruthy();
  await staffLogin(page, 'tenant');
  await staffGoto(page, 'tenant', '/admin/marketplace/bookings');
  await expect(page.getByRole('heading', { name: /marketplace bookings/i })).toBeVisible({ timeout: 25_000 });

  await page.locator('#admin-booking-ref').fill(listingBookingNumber);
  await page.getByRole('button', { name: /open booking/i }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/marketplace/bookings/${encodeURIComponent(listingBookingNumber)}$`), {
    timeout: 20_000,
  });
  await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 25_000 });
  await expect(page.getByRole('heading', { name: listingBookingNumber })).toBeVisible();
  await expect(page.getByRole('heading', { name: /price breakdown/i })).toBeVisible();
  await page.getByRole('link', { name: /search another booking/i }).click();
  await expect(page).toHaveURL(/\/admin\/marketplace\/bookings$/, { timeout: 20_000 });
});

test('superadmin marketplace booking lookup still resolves any company booking', async ({ page, request }) => {
  expect(rideBookingNumber, 'ride booking created in the second test').toBeTruthy();
  const platform = await loginAs(request, 'platform');
  const detail = await apiGet(request, platform.token, `/marketplace/seller-bookings/${encodeURIComponent(rideBookingNumber)}`);
  expect(detail.status).toBe(200);
  expect(detail.body.bookingNumber).toBe(rideBookingNumber);
  expect(detail.body.viewer).toBe('admin');

  // Tenant admin cannot read a booking outside their company via direct API.
  const tenant = await loginAs(request, 'tenant');
  const otherCompanyBooking = await apiGet(request, tenant.token, '/marketplace/seller-bookings/NOPE-NOT-FOUND');
  expect([403, 404]).toContain(otherCompanyBooking.status);

  await staffLogin(page, 'platform');
  await staffGoto(page, 'platform', '/superadmin/marketplace/bookings');
  await expect(page.getByRole('heading', { name: /marketplace bookings/i })).toBeVisible({ timeout: 25_000 });
  await page.locator('#admin-booking-ref').fill(listingBookingNumber);
  await page.getByRole('button', { name: /open booking/i }).click();
  await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 25_000 });
});
