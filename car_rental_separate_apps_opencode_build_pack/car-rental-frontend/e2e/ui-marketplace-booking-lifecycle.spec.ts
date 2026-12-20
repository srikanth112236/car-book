import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { API_BASE, apiGet, apiPost, loginAs } from './helpers';
import { customerLogin, staffGoto, staffLogin } from './helpers/ui';

const CUSTOMER = { name: 'Srikanth', phone: '+91 98765 49999', email: 'srikanth@gmail.com' };

async function dismissCookies(page: Page) {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 3500 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

async function resetSession(page: Page) {
  await page.context().clearCookies();
  await page
    .evaluate(() => {
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        /* ignore */
      }
    })
    .catch(() => undefined);
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
/** Matches CalendarPopover's key format: local midnight converted to a UTC date key. */
const uiKey = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString().slice(0, 10);

/** A live, request-mode listing owned by the demo vendor account. */
async function pickRequestListing(request: APIRequestContext): Promise<any> {
  const vendor = await loginAs(request, 'vendor');
  const mine = await apiGet(request, vendor.token, '/marketplace/listings/mine');
  const rows = Array.isArray(mine.body) ? mine.body : mine.body?.rows ?? mine.body?.data ?? [];
  const listing =
    rows.find((r: any) => r.status === 'live' && r.instantBook === false && r.assetClass === 'bike') ??
    rows.find((r: any) => r.status === 'live' && r.instantBook === false);
  expect(listing, 'a live request-mode listing owned by the demo vendor').toBeTruthy();
  return listing;
}

/** Finds a quote-able 3-day window, skipping the listing's existing bookings and blocked dates. */
async function quoteFreeWindow(request: APIRequestContext, listing: any): Promise<{ quoteToken: string; fromKey: string; toKey: string }> {
  const vendor = await loginAs(request, 'vendor');
  const inbox = await apiGet(request, vendor.token, '/marketplace/seller-bookings');
  const terminal = new Set(['Cancelled', 'No Show', 'Refunded']);
  const busy = (inbox.body ?? [])
    .filter((b: any) => b.marketplaceListingId === listing.listingId && !terminal.has(b.status) && b.scheduledAt)
    .map((b: any) => ({
      from: new Date(b.scheduledAt),
      to: new Date(new Date(b.scheduledAt).getTime() + (Number(b.estimatedHours) || 4) * 3_600_000),
    }));
  const blocked = new Set<string>(listing.blockedDates ?? []);
  const startOffset = 60 + Math.floor(Math.random() * 200);
  for (let offset = startOffset; offset <= startOffset + 900; offset += 1) {
    const start = new Date();
    start.setHours(12, 0, 0, 0);
    start.setDate(start.getDate() + offset);
    const end = new Date(start);
    end.setDate(start.getDate() + 2);
    const fromKey = uiKey(start);
    const toKey = uiKey(end);
    const fromT = new Date(`${fromKey}T00:00:00.000Z`);
    const toT = new Date(`${toKey}T00:00:00.000Z`);
    if (busy.some((b: any) => fromT.getTime() < b.to.getTime() && b.from.getTime() < toT.getTime())) continue;
    let blockedHit = false;
    for (let t = fromT.getTime(); t <= toT.getTime() && !blockedHit; t += 86_400_000) {
      if (blocked.has(new Date(t).toISOString().slice(0, 10))) blockedHit = true;
    }
    if (blockedHit) continue;
    let res = await request.post(`${API_BASE}/public/marketplace/quote`, {
      data: { listingId: listing._id, from: `${fromKey}T00:00:00.000Z`, to: `${toKey}T00:00:00.000Z` },
    });
    if (res.status() === 429) {
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      res = await request.post(`${API_BASE}/public/marketplace/quote`, {
        data: { listingId: listing._id, from: `${fromKey}T00:00:00.000Z`, to: `${toKey}T00:00:00.000Z` },
      });
    }
    if (res.status() === 201) {
      const body = await res.json();
      return { quoteToken: body.quoteToken, fromKey, toKey };
    }
  }
  throw new Error('No free quote window found for the request-mode listing');
}

async function createRequestBooking(
  request: APIRequestContext,
  listing: any,
): Promise<{ bookingId: string; bookingNumber: string }> {
  const window = await quoteFreeWindow(request, listing);
  const book = await apiPost(request, undefined, '/public/marketplace/bookings', {
    quoteToken: window.quoteToken,
    customer: CUSTOMER,
    consent: true,
    notes: 'Phase 5 lifecycle E2E',
  });
  expect(book.status, JSON.stringify(book.body)).toBe(201);
  expect(book.body.booking?.status).toBe('Pending');
  expect(book.body.booking?.instantBook).toBe(false);
  expect(book.body.booking?.bookingNumber).toMatch(/^BK-/);
  return { bookingId: String(book.body.booking.id), bookingNumber: String(book.body.booking.bookingNumber) };
}

test.describe.configure({ timeout: 240_000 });

test.describe('Phase 5 marketplace booking lifecycle & notifications', () => {
  test('request → accept → driver visible → cancel → both notified', async ({ page, request }) => {
    const listing = await pickRequestListing(request);
    const { bookingId, bookingNumber } = await createRequestBooking(request, listing);

    // 1) Contact data is omitted by the API before confirmation.
    const pre = await apiPost(request, undefined, '/public/marketplace/bookings/lookup', {
      bookingNumber,
      phone: CUSTOMER.phone,
    });
    expect(pre.status).toBe(201);
    expect(pre.body.status).toBe('Pending');
    expect(pre.body.mode).toBe('request');
    expect(pre.body.acceptBy).toBeTruthy();
    expect(pre.body.contactVisible).toBe(false);
    expect(pre.body.contact).toBeNull();
    expect(pre.body.timeline.map((s: any) => [s.key, s.state])).toEqual([
      ['requested', 'done'],
      ['confirmed', 'current'],
      ['trip', 'upcoming'],
      ['completed', 'upcoming'],
    ]);
    const rawPre = JSON.stringify(pre.body);
    expect(rawPre, 'seller phone must not leak pre-confirmation').not.toContain('+91 90000 11111');
    expect(rawPre, 'driver phone must not leak pre-confirmation').not.toContain('+91 98765 50001');

    // 2) Guest tracking page shows the request, countdown and locked contact panel.
    await resetSession(page);
    await page.goto(`/marketplace/booking?bookingNumber=${encodeURIComponent(bookingNumber)}`);
    await dismissCookies(page);
    await expect(page.getByRole('heading', { name: 'Track your booking' })).toBeVisible({ timeout: 25_000 });
    await page.locator('#booking-phone').fill(CUSTOMER.phone);
    await page.getByRole('button', { name: 'Track booking' }).click();
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: bookingNumber })).toBeVisible();
    await expect(page.getByTestId('accept-countdown')).toBeVisible();
    await expect(page.getByText(/Awaiting owner confirmation/i)).toBeVisible();
    await expect(page.getByTestId('booking-contact')).toHaveAttribute('data-contact-visible', 'false');
    await expect(page.getByTestId('booking-contact')).toContainText(/hidden for now/i);
    await expect(page.getByTestId('cancellation-preview')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Price breakdown' })).toBeVisible();
    await expect(page.locator('[data-step="confirmed"]')).toHaveAttribute('data-state', 'current');

    // 3) Vendor inbox shows the accept-by countdown; detail page accepts the request.
    await resetSession(page);
    await staffLogin(page, 'vendor');
    await staffGoto(page, 'vendor', '/vendor/bookings');
    const row = page.locator('tr', { hasText: bookingNumber }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(row.getByTestId('accept-countdown')).toBeVisible();
    await row.getByRole('link', { name: 'View', exact: true }).click();
    await page.waitForURL(new RegExp(`/vendor/bookings/${bookingId}`));
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('booking-detail').getByText('Pending', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(page.getByText(/Booking confirmed — driver and contact details/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('booking-detail').getByText('Confirmed', { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId('booking-contact')).toHaveAttribute('data-contact-visible', 'true');
    await expect(page.getByTestId('booking-contact')).toContainText('Fleet Desk');
    await expect(page.getByTestId('booking-contact')).toContainText('+91 90000 11111');
    await expect(page.locator('[data-step="confirmed"]')).toHaveAttribute('data-state', 'done');
    await expect(page.locator('[data-step="trip"]')).toHaveAttribute('data-state', 'current');
    await expect(page.getByTestId('accept-countdown')).toHaveCount(0);

    // 4) Assign the eligible demo driver; driver contact is visible after confirmation.
    const vendorSession = await loginAs(request, 'vendor');
    const tenantSession = await loginAs(request, 'tenant');
    const driversRes = await apiGet(request, tenantSession.token, '/drivers');
    const driverRows = Array.isArray(driversRes.body) ? driversRes.body : driversRes.body?.data ?? driversRes.body?.rows ?? [];
    const driver =
      driverRows.find((d: any) => String(d.phone || '').replace(/\D/g, '').slice(-10) === '9876550001') ??
      driverRows.find((d: any) => /^[6-9]\d{9}$/.test(String(d.phone || '').replace(/\D/g, '').slice(-10)));
    expect(driver, 'Seeded demo driver for assignment').toBeTruthy();
    const assign = await apiPost(request, vendorSession.token, `/marketplace/seller-bookings/${bookingId}/assign-driver`, {
      driverId: driver._id,
    });
    expect(assign.status, JSON.stringify(assign.body)).toBeLessThan(400);

    const post = await apiPost(request, undefined, '/public/marketplace/bookings/lookup', {
      bookingNumber,
      phone: CUSTOMER.phone,
    });
    expect(post.status).toBe(201);
    expect(post.body.contactVisible).toBe(true);
    expect(post.body.contact.seller.phone).toBe('+91 90000 11111');
    expect(post.body.contact.driver.name).toBe(driver.name);
    expect(post.body.contact.driver.phone).toBe(driver.phone);
    expect(post.body.pricing.total).toBeGreaterThan(0);
    expect(post.body.pricing.lineItems.length).toBeGreaterThan(0);
    expect(post.body.cancellation.policy).toEqual(
      expect.objectContaining({ freeHours: expect.any(Number), partialHours: expect.any(Number), partialPct: expect.any(Number) }),
    );

    // Vendor bell shows the confirmation notification for this booking.
    await staffGoto(page, 'vendor', '/vendor/bookings');
    await page.getByRole('button', { name: 'Notifications', exact: true }).first().click();
    await expect(page.getByText(new RegExp(`Booking ${bookingNumber} was confirmed`)).first()).toBeVisible({ timeout: 15_000 });

    // 5) Customer portal: booking detail reveals operator + driver, bell notification, analytics.
    await resetSession(page);
    await customerLogin(page);
    await page.goto('/customer/marketplace', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /marketplace bookings/i })).toBeVisible({ timeout: 25_000 });
    const card = page.locator('div.rounded-xl', { hasText: bookingNumber }).first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.getByRole('link', { name: bookingNumber, exact: true }).click();
    await page.waitForURL(new RegExp(`/customer/marketplace/${bookingId}`));
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('booking-contact')).toHaveAttribute('data-contact-visible', 'true');
    await expect(page.getByTestId('booking-contact')).toContainText(driver.name);
    await expect(page.getByTestId('booking-contact')).toContainText(driver.phone);
    await expect(page.getByTestId('booking-contact')).toContainText('Fleet Desk');
    await expect(page.locator('[data-step="confirmed"]')).toHaveAttribute('data-state', 'done');

    await page.getByRole('button', { name: 'Open notifications' }).click();
    await expect(page.getByText(new RegExp(`Booking ${bookingNumber} was confirmed`)).first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Open notifications' }).click();

    await page.goto('/customer/marketplace/analytics', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /your marketplace activity/i })).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('stat-upcoming')).toBeVisible();
    await expect(page.getByTestId('stat-bookings')).toBeVisible();
    await expect(page.getByTestId('stat-spend')).toBeVisible();
    await expect(page.getByTestId('stat-oneway')).toBeVisible();
    await expect(page.getByTestId('spend-by-month')).toBeVisible();
    await expect(page.getByTestId('status-breakdown')).toBeVisible();
    await expect(page.getByTestId('top-vehicle-types')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Top vehicle types' })).toBeVisible();
    const analyticsRow = page.locator('[data-testid="analytics-row"]', { hasText: bookingNumber }).first();
    await expect(analyticsRow).toBeVisible({ timeout: 20_000 });
    await expect(analyticsRow).toContainText('Confirmed');
    await analyticsRow.click();
    await expect(page).toHaveURL(new RegExp(`/customer/marketplace/${bookingId}`));
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 20_000 });

    // 6) Customer cancels; detail shows the cancelled timeline and locked contact again.
    page.on('dialog', async (dialog) => {
      if (dialog.type() === 'prompt') await dialog.accept('Lifecycle cancel test');
      else await dialog.accept();
    });
    await page.getByRole('button', { name: 'Cancel booking' }).click();
    await expect(page.getByText(/cancelled\. Refund tier:/i)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('booking-detail').getByText('Cancelled', { exact: true }).first()).toBeVisible();
    await expect(page.getByTestId('booking-contact')).toHaveAttribute('data-contact-visible', 'false');
    await expect(page.getByTestId('cancellation-preview')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Cancel booking' })).toHaveCount(0);
    await expect(page.locator('[data-step="cancelled"]')).toContainText('Cancelled');
    await expect(page.locator('[data-step="cancelled"]')).toContainText('Lifecycle cancel test');

    // 7) Both sides were notified: vendor inbox (in-app) and customer portal bell/API.
    const vendorNotifs = await apiGet(request, vendorSession.token, '/notifications?limit=50');
    const vendorItems = vendorNotifs.body?.data ?? vendorNotifs.body?.items ?? [];
    const vendorEventsForBooking = vendorItems
      .filter((n: any) => String(n.body || '').includes(bookingNumber) || JSON.stringify(n.data ?? {}).includes(bookingNumber))
      .map((n: any) => n.event);
    expect(vendorEventsForBooking).toEqual(
      expect.arrayContaining(['marketplace.booking.created', 'marketplace.booking.confirmed', 'marketplace.booking.cancelled']),
    );

    const customerSession = await loginAs(request, 'customer');
    const custNotifs = await apiGet(request, customerSession.token, '/portal/notifications?limit=50');
    const custItems: any[] = Array.isArray(custNotifs.body) ? custNotifs.body : custNotifs.body?.data ?? [];
    const custConfirmed = custItems.find(
      (n: any) => n.event === 'marketplace.booking.confirmed' && String(n.message || '').includes(bookingNumber),
    );
    expect(custConfirmed, 'customer confirmation notification').toBeTruthy();
    expect(custConfirmed.link).toBe('/customer/marketplace');
    const custCancelled = custItems.find(
      (n: any) => n.event === 'marketplace.booking.cancelled' && String(n.message || '').includes(bookingNumber),
    );
    expect(custCancelled, 'customer cancellation notification').toBeTruthy();
    expect(custCancelled.link).toBe('/customer/marketplace');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Open notifications' }).click();
    await expect(page.getByText(new RegExp(`Booking ${bookingNumber} was cancelled`)).first()).toBeVisible({ timeout: 15_000 });
  });

  test('owner decline notifies the customer and the tracker shows the decline reason', async ({ page, request }) => {
    const listing = await pickRequestListing(request);
    const { bookingId, bookingNumber } = await createRequestBooking(request, listing);

    const vendorSession = await loginAs(request, 'vendor');
    const decline = await apiPost(request, vendorSession.token, `/marketplace/seller-bookings/${bookingId}/decline`, {
      reason: 'Vehicle in service',
    });
    expect(decline.status, JSON.stringify(decline.body)).toBe(201);
    expect(decline.body.status).toBe('Cancelled');

    await resetSession(page);
    await page.goto(`/marketplace/booking?bookingNumber=${encodeURIComponent(bookingNumber)}`);
    await dismissCookies(page);
    await page.locator('#booking-phone').fill(CUSTOMER.phone);
    await page.getByRole('button', { name: 'Track booking' }).click();
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('booking-detail').getByText('Cancelled', { exact: true }).first()).toBeVisible();
    await expect(page.locator('[data-step="rejected"]')).toContainText('Declined by owner');
    await expect(page.locator('[data-step="rejected"]')).toContainText('Vehicle in service');
    await expect(page.getByTestId('booking-contact')).toHaveAttribute('data-contact-visible', 'false');
    await expect(page.getByRole('button', { name: 'Cancel booking' })).toHaveCount(0);

    const customerSession = await loginAs(request, 'customer');
    const notifs = await apiGet(request, customerSession.token, '/portal/notifications?limit=50');
    const items: any[] = Array.isArray(notifs.body) ? notifs.body : notifs.body?.data ?? [];
    const rejected = items.find(
      (n: any) => n.event === 'marketplace.booking.rejected' && String(n.message || '').includes(bookingNumber),
    );
    expect(rejected, 'customer rejection notification').toBeTruthy();
    expect(rejected.message).toContain('Vehicle in service');
    expect(rejected.link).toBe('/customer/marketplace');
  });
});
