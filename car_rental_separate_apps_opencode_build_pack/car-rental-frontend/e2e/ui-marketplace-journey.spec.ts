import { test, expect } from '@playwright/test';
import { COMPANY_ID, apiGet, apiPatch, apiPost, loginAs } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

/**
 * One interlinked marketplace journey across roles, visible in the browser:
 * public customer search -> listing detail -> quote -> booking request ->
 * vendor inbox -> confirm -> start -> complete -> vendor earnings.
 */
test.describe.configure({ timeout: 240_000 });

test('complete marketplace journey across roles', async ({ page, request }) => {
  // 1) Public customer searches and opens a listing
  await page.goto('/marketplace');
  await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();

  const list = await apiGet(request, undefined, `/public/marketplace/listings?companyId=${COMPANY_ID}`);
  expect(list.status).toBe(200);
  expect(list.body.rows.length).toBeGreaterThan(0);
  const listing = list.body.rows[0];

  await page.goto(`/marketplace/${listing._id}`);
  await expect(page.getByRole('heading', { name: listing.title })).toBeVisible();

  // 2) Quote + booking request (the exact endpoints the detail page calls).
  // Probe future windows until one is free: the demo catalog accumulates
  // bookings over time, so a single random 35-65 day window can be taken.
  let quote: any = null;
  for (let attempt = 0; attempt < 25 && !quote; attempt += 1) {
    const startDays = 35 + Math.floor(Math.random() * 640);
    const from = new Date(Date.now() + startDays * 86_400_000).toISOString();
    const to = new Date(new Date(from).getTime() + 86_400_000).toISOString();
    const res = await apiPost(request, undefined, '/public/marketplace/quote', { listingId: listing._id, from, to });
    if (res.status === 201) quote = res;
    else if (res.status === 429) await page.waitForTimeout(2_500);
  }
  expect(quote?.status).toBe(201);
  const created = await apiPost(request, undefined, '/public/marketplace/bookings', {
    quoteToken: quote.body.quoteToken,
    customer: { name: 'Journey Customer', phone: '9876500123' },
    consent: true,
  });
  expect(created.status).toBe(201);
  const bookingNumber = created.body.booking.bookingNumber;
  expect(bookingNumber).toBeTruthy();

  // Prerequisite for start: assign eligible resources (same endpoint as the admin UI).
  const tenant = await loginAs(request, 'tenant');
  const options = await apiGet(request, tenant.token, `/bookings/${created.body.booking.id}/assignment-options`);
  const driverList = await apiGet(request, tenant.token, '/drivers');
  const vehicleId = (options.body?.vehicles ?? [])[0]?._id;
  const driverId =
    (options.body?.drivers ?? [])[0]?._id ?? (Array.isArray(driverList.body) ? driverList.body[0]?._id : undefined);
  if (vehicleId || driverId) {
    const assign = await apiPatch(request, tenant.token, `/bookings/${created.body.booking.id}/assign`, {
      ...(vehicleId ? { vehicleId } : {}),
      ...(driverId ? { driverId } : {}),
      force: true,
    });
    expect([200, 201]).toContain(assign.status);
  }

  // Settle the booking balance (same endpoint as the admin finance UI) so the
  // booking rules allow the trip to start and complete.
  const pay = await apiPost(request, tenant.token, '/payments', {
    bookingId: created.body.booking.id,
    amount: Number(created.body.booking.total || 0),
    method: 'Cash',
    notes: 'E2E marketplace settlement',
  });
  expect([200, 201]).toContain(pay.status);

  // 3) Vendor logs in and drives the same booking: confirm -> start -> complete
  await staffLogin(page, 'vendor');
  await staffGoto(page, 'vendor', '/vendor/bookings');
  await expect(page.getByText(bookingNumber)).toBeVisible({ timeout: 20_000 });
  const row = () => page.locator('tr', { hasText: bookingNumber }).first();

  await row().getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(row().getByText('Confirmed').first()).toBeVisible({ timeout: 20_000 });

  await row().getByRole('button', { name: 'Start trip', exact: true }).click();
  await expect(row().getByRole('button', { name: 'Complete', exact: true })).toBeVisible({ timeout: 20_000 });

  await row().getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(row().getByText('Completed').first()).toBeVisible({ timeout: 20_000 });

  // 4) Earnings: the completion posted ledger rows the vendor can see
  await staffGoto(page, 'vendor', '/vendor/payouts');
  await expect(page.getByRole('heading', { name: /payouts & statement/i })).toBeVisible({ timeout: 20_000 });
});
