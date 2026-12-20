import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID, apiGet, loginAs } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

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

async function liveListings(request: APIRequestContext): Promise<any[]> {
  const res = await request.get(`${API_BASE}/public/marketplace/listings?companyId=${COMPANY_ID}&limit=50`);
  const body = await res.json().catch(() => ({}));
  return body?.rows ?? [];
}

async function pickInstantListing(request: APIRequestContext): Promise<any | null> {
  const rows = await liveListings(request);
  return (
    rows.find((r) => r.assetClass === 'car' && r.instantBook && /Demo Fleet/.test(r.seller?.displayName || '')) ??
    rows.find((r) => r.assetClass === 'car' && r.instantBook) ??
    rows.find((r) => r.instantBook) ??
    null
  );
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const dayKey = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
/** Matches CalendarPopover's key format: local midnight converted to a UTC date key. */
const uiKey = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString().slice(0, 10);

/**
 * Uses the seller inbox to find a genuinely free 3-day window for a Demo Fleet
 * listing: the demo car accumulates many test bookings over time, so probing
 * quote endpoint at random can miss every gap. The check matches the exact UTC
 * keys the calendar emits (important for UTC+5:30 hosts).
 */
async function findFreeWindow(request: APIRequestContext, listing: any): Promise<{ start: Date; end: Date } | null> {
  const session = await loginAs(request, 'vendor');
  const inbox = await apiGet(request, session.token, '/marketplace/seller-bookings');
  const terminal = new Set(['Cancelled', 'No Show', 'Refunded']);
  const busy = (inbox.body ?? [])
    .filter((b: any) => b.marketplaceListingId === listing.listingId && !terminal.has(b.status) && b.scheduledAt)
    .map((b: any) => ({
      from: new Date(b.scheduledAt),
      to: new Date(new Date(b.scheduledAt).getTime() + (Number(b.estimatedHours) || 4) * 3_600_000),
    }));
  const blocked = new Set<string>(listing.blockedDates ?? []);
  // Search up to ~2 years ahead: the flagship demo car accumulates many test
  // bookings across the coming year, so later gaps keep the test deterministic.
  for (let offset = 45; offset <= 720; offset += 1) {
    const start = new Date();
    start.setHours(12, 0, 0, 0);
    start.setDate(start.getDate() + offset);
    const end = new Date(start);
    end.setDate(start.getDate() + 2);
    if (end.getMonth() !== start.getMonth()) continue;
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
    // Verify against the authenticated availability endpoint: the seller inbox
    // is capped at 200 rows, so older bookings can occupy a window it omits.
    const probe = await apiGet(
      request,
      session.token,
      `/marketplace/listings/${encodeURIComponent(listing._id)}/availability?from=${fromKey}T00:00:00.000Z&to=${toKey}T00:00:00.000Z`,
    );
    if (probe.status !== 200 || !probe.body?.available) continue;
    return { start, end };
  }
  return null;
}

async function createInstantBooking(request: APIRequestContext, listing: any): Promise<{ bookingNumber: string; status: string }> {
  const free = await findFreeWindow(request, listing);
  expect(free, 'found a free instant-book window from the seller inbox').toBeTruthy();
  // Use the same UTC date keys the calendar emits (matches the UI flow).
  const fromKey = uiKey(free!.start);
  const toKey = uiKey(free!.end);
  const quoteRes = await request.post(`${API_BASE}/public/marketplace/quote`, {
    data: { listingId: listing._id, from: `${fromKey}T00:00:00.000Z`, to: `${toKey}T00:00:00.000Z` },
  });
  expect(quoteRes.status(), 'quote for the inbox-derived free window').toBe(201);
  const quoteBody = await quoteRes.json();
  const bookRes = await request.post(`${API_BASE}/public/marketplace/bookings`, {
    data: {
      quoteToken: quoteBody.quoteToken,
      customer: { name: 'Srikanth', phone: '+91 98765 49999', email: 'srikanth@gmail.com' },
      consent: true,
      notes: 'P7.3 instant book check',
    },
  });
  expect([200, 201]).toContain(bookRes.status());
  const booked = await bookRes.json();
  expect(booked.booking?.status).toBe('Confirmed');
  expect(booked.booking?.instantBook).toBe(true);
  return { bookingNumber: booked.booking.bookingNumber, status: booked.booking.status };
}

test.describe('P7.3 Instant book', () => {
  test('instant-book listing quotes, confirms immediately and creates a Confirmed booking', async ({ page, request }) => {
    const listing = await pickInstantListing(request);
    test.skip(!listing, 'No instant-book listing in demo data');
    const win = await findFreeWindow(request, listing);
    expect(win, 'found a free 3-day window on the instant-book listing').toBeTruthy();

    await page.goto(`/marketplace/${listing._id}`);
    await expect(page.getByRole('heading', { level: 1, name: listing.title })).toBeVisible({ timeout: 25_000 });
    await dismissCookies(page);
    await expect(page.getByText('⚡ Instant book — confirms instantly')).toBeVisible();

    // Pick the computed free window through the custom calendar.
    await page.getByRole('button', { name: /Pick dates/i }).click();
    const start = win!.start;
    const end = win!.end;
    const targetHeading = `${MONTH_NAMES[start.getMonth()]} ${start.getFullYear()}`;
    const panels = page.locator('div.absolute.z-30 .grid.flex-1 > div');
    const targetPanel = () => panels.filter({ hasText: targetHeading }).first();
    for (let i = 0; i < 36 && (await targetPanel().count()) === 0; i += 1) {
      await page.getByLabel('Next month').click();
    }
    await targetPanel().getByRole('button', { name: new RegExp(`^${start.getDate()} ${targetHeading}$`) }).click();
    await targetPanel().getByRole('button', { name: new RegExp(`^${end.getDate()} ${targetHeading}$`) }).click();
    await page.getByRole('button', { name: 'Done' }).click();

    await page.getByRole('button', { name: 'Get price' }).click();
    await expect(page.getByText(/GST \(/).first()).toBeVisible({ timeout: 20_000 });

    // Instant-book copy + confirm CTA.
    await expect(page.getByText(/this booking is confirmed immediately/i)).toBeVisible();
    const confirmBtn = page.getByRole('button', { name: /⚡ Confirm instant booking/ });
    await expect(confirmBtn).toBeVisible();
    await expect(page.getByRole('button', { name: 'Request booking' })).toHaveCount(0);

    await page.getByLabel('Your name').fill('Instant Book E2E');
    await page.getByLabel('Mobile number').fill('9876500777');
    await page.getByRole('checkbox').check();
    await confirmBtn.click();

    await expect(page.getByRole('heading', { name: 'Instant book confirmed' })).toBeVisible({ timeout: 20_000 });
    const bodyText = await page.locator('body').innerText();
    const match = bodyText.match(/Booking\s+(BK-\d+)\s+is\s+confirmed/);
    expect(match, 'booking number shown as confirmed').toBeTruthy();
    const bookingNumber = match![1];

    // Backend receipt: the booking exists as Confirmed with the instant-book flag.
    const session = await loginAs(request, 'vendor');
    const inbox = await apiGet(request, session.token, '/marketplace/seller-bookings');
    expect(inbox.status).toBe(200);
    const row = (inbox.body ?? []).find((b: any) => b.bookingNumber === bookingNumber);
    expect(row, 'booking visible in the seller inbox').toBeTruthy();
    expect(row.status).toBe('Confirmed');
    expect(row.instantBook).toBe(true);
  });

  test('non-instant-book listing keeps request wording instead of instant confirmation', async ({ page, request }) => {
    const rows = await liveListings(request);
    const standard = rows.find((r) => r.instantBook === false);
    test.skip(!standard, 'No standard listing in demo data');

    await page.goto(`/marketplace/${standard._id}`);
    await expect(page.getByRole('heading', { level: 1, name: standard.title })).toBeVisible({ timeout: 25_000 });
    await dismissCookies(page);

    await expect(page.getByText('⚡ Instant book — confirms instantly')).toHaveCount(0);
    const term = page.locator('li', { hasText: 'Instant book:' });
    await expect(term).toContainText('Off');
    await expect(page.getByRole('button', { name: /Request booking|⚡ Confirm instant booking/ })).toHaveCount(0);
  });

  test('vendor form explains instant book and instant bookings arrive already Confirmed', async ({ page, request }) => {
    const listing = await pickInstantListing(request);
    test.skip(!listing, 'No instant-book listing in demo data');
    const { bookingNumber } = await createInstantBooking(request, listing);

    await resetSession(page);
    await staffLogin(page, 'vendor');

    // Vendor listing form: the helper text reflects the checkbox state.
    await staffGoto(page, 'vendor', '/vendor/listings');
    await expect(page.getByRole('heading', { name: /marketplace listings/i })).toBeVisible({ timeout: 25_000 });
    await page.getByRole('button', { name: /\+ New listing/i }).click();
    await expect(page.getByText(/Instant book is off/i)).toBeVisible();
    await page.getByLabel(/Instant book \(auto-confirm bookings\)/i).check();
    await expect(page.getByText(/Instant book is on/i)).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();

    // Booking inbox: auto-confirmed row has no Confirm action, only fulfilment actions.
    await staffGoto(page, 'vendor', '/vendor/bookings');
    await expect(page.getByRole('heading', { name: /booking inbox/i })).toBeVisible({ timeout: 25_000 });
    const row = page.locator('tr', { hasText: bookingNumber });
    await expect(row).toContainText('Confirmed');
    await expect(row).toContainText('⚡ Instant book');
    await expect(row.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
    await expect(row.getByRole('button', { name: 'Start trip' })).toBeVisible();
  });
});
