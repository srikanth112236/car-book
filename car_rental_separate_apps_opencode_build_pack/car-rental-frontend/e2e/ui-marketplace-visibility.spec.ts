import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID, apiGet, loginAs } from './helpers';
import { customerLogin, staffGoto, staffLogin } from './helpers/ui';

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

async function pickFlagshipCar(request: APIRequestContext): Promise<any | null> {
  const rows = await liveListings(request);
  return (
    rows.find((r) => r.title === 'Demo car - Demo Owner Operator' && r.instantBook && r.oneWay?.enabled) ??
    rows.find((r) => r.assetClass === 'car' && r.instantBook && r.oneWay?.enabled && /Demo Fleet/.test(r.seller?.displayName || '')) ??
    rows.find((r) => r.assetClass === 'car' && r.instantBook && r.oneWay?.enabled) ??
    rows.find((r) => r.instantBook && r.oneWay?.enabled) ??
    null
  );
}

/** Free 3-day window derived from the vendor inbox (Demo Fleet listings only). */
async function freeWindowFromInbox(request: APIRequestContext, listing: any): Promise<{ from: string; to: string } | null> {
  if (!/Demo Fleet/.test(listing.seller?.displayName || '')) return null;
  const session = await loginAs(request, 'vendor');
  const inbox = await apiGet(request, session.token, '/marketplace/seller-bookings');
  const terminal = new Set(['Cancelled', 'No Show', 'Refunded']);
  const busy = (inbox.body ?? [])
    .filter((b: any) => b.marketplaceListingId === listing.listingId && !terminal.has(b.status) && b.scheduledAt)
    .map((b: any) => ({
      from: new Date(b.scheduledAt),
      to: new Date(new Date(b.scheduledAt).getTime() + (Number(b.estimatedHours) || 4) * 3_600_000),
    }));
  // Search up to ~2 years ahead: the flagship demo car accumulates many test
  // bookings across the coming year, so later windows keep this deterministic.
  for (let offset = 45; offset <= 720; offset += 1) {
    const start = new Date();
    start.setHours(12, 0, 0, 0);
    start.setDate(start.getDate() + offset);
    const end = new Date(start);
    end.setDate(start.getDate() + 2);
    const fromT = new Date(start);
    const toT = new Date(end);
    if (busy.some((b: any) => fromT.getTime() < b.to.getTime() && b.from.getTime() < toT.getTime())) continue;
    return { from: fromT.toISOString(), to: toT.toISOString() };
  }
  return null;
}

/** Creates a real instant-book + one-way booking for the seeded portal customer. */
async function createFlagBooking(request: APIRequestContext, listing: any): Promise<string> {
  const known = await freeWindowFromInbox(request, listing);
  let quoteRes: any = null;
  const tryQuote = async (from: string, to: string) => {
    const res = await request.post(`${API_BASE}/public/marketplace/quote`, {
      data: { listingId: listing._id, from, to, oneWay: true, dropOff: 'Pune' },
    });
    if (res.status() === 201) quoteRes = res;
    else if (res.status() === 429) await new Promise((resolve) => setTimeout(resolve, 2500));
  };
  if (known) await tryQuote(known.from, known.to);
  for (let attempt = 0; attempt < 12 && !quoteRes; attempt += 1) {
    // Probe well beyond the accumulated demo booking horizon (far future).
    const days = 1100 + Math.floor(Math.random() * 250);
    const hour = Math.floor(Math.random() * 24);
    const from = new Date(Date.now() + days * 86_400_000 + hour * 3_600_000).toISOString();
    const to = new Date(new Date(from).getTime() + 2 * 86_400_000).toISOString();
    await tryQuote(from, to);
  }
  expect(quoteRes, 'found an available one-way window').toBeTruthy();
  const quote = await quoteRes.json();
  expect(quote.lineItems).toEqual(
    expect.arrayContaining([expect.objectContaining({ label: 'One-way drop-off fee', amount: Number(listing.oneWay?.flatFee || 0) })]),
  );
  const bookRes = await request.post(`${API_BASE}/public/marketplace/bookings`, {
    data: {
      quoteToken: quote.quoteToken,
      customer: { name: 'Srikanth', phone: '+91 98765 49999', email: 'srikanth@gmail.com' },
      consent: true,
      notes: 'P8.6 visibility check',
    },
  });
  expect([200, 201]).toContain(bookRes.status());
  const booked = await bookRes.json();
  expect(booked.booking?.status, 'instant book auto-confirms').toBe('Confirmed');
  return booked.booking.bookingNumber as string;
}

test.describe('One-way + instant book visibility everywhere (P8.6)', () => {
  test('public marketplace: chip counts, card badges, filters and compare rows', async ({ page, request }) => {
    const rows = await liveListings(request);
    test.skip(rows.length === 0, 'No live marketplace listings');
    const flagship = await pickFlagshipCar(request);
    test.skip(!flagship, 'No instant-book one-way listing in demo data');

    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);

    const oneWayChip = page.getByRole('button', { name: 'One-way', exact: true }).first();
    const instantChip = page.getByRole('button', { name: '⚡ Instant book', exact: true }).first();
    await expect(oneWayChip).toBeVisible({ timeout: 20_000 });
    await expect(oneWayChip).toContainText(/One-way\s*\(\d+\)/);
    await expect(instantChip).toContainText(/Instant book\s*\(\d+\)/);

    // Card badges on the unfiltered browse (segment rails + grid share the card component).
    await expect(page.locator('.mk-card').filter({ hasText: 'One-way' }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('.mk-card').filter({ hasText: '⚡ Instant book' }).first()).toBeVisible();

    // One-way filter + instant-book filter stack in the URL and keep both badges.
    await oneWayChip.click();
    await expect(page).toHaveURL(/oneWay=1/);
    await expect(page.locator('.mk-card').first()).toContainText('One-way');
    await instantChip.click();
    await expect(page).toHaveURL(/instantBook=1/);
    const firstFilteredCard = page.locator('.mk-card').first();
    await expect(firstFilteredCard).toContainText(/⚡\s*Instant book/);
    await expect(firstFilteredCard).toContainText('One-way');

    await page.getByRole('button', { name: /Clear all \(2\)/ }).click();
    await expect(page).not.toHaveURL(/oneWay=1|instantBook=1/);

    // Compare modal rows expose both flags for two instant + one-way cars.
    const cars = rows.filter((r) => r.instantBook && r.oneWay?.enabled).slice(0, 2);
    test.skip(cars.length < 2, 'Need two instant-book one-way listings');
    await page.goto(`/marketplace?compare=${cars[0]._id},${cars[1]._id}`);
    const compareBtn = page.getByRole('button', { name: /^Compare 2$/ });
    await expect(compareBtn).toBeEnabled({ timeout: 25_000 });
    await compareBtn.click();
    const dialog = page.getByRole('dialog', { name: 'Compare vehicles' });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('th', { hasText: /^Instant book$/ })).toBeVisible();
    await expect(dialog.locator('th', { hasText: /^One-way allowed$/ })).toBeVisible();
    await expect(dialog.getByText('Yes', { exact: true }).first()).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('detail page: badges, rental terms, one-way switch, similar rail and mobile bar', async ({ page, request }) => {
    const listing = await pickFlagshipCar(request);
    test.skip(!listing, 'No instant-book one-way listing in demo data');

    await page.goto(`/marketplace/${listing._id}`);
    await expect(page.getByRole('heading', { level: 1, name: listing.title })).toBeVisible({ timeout: 25_000 });
    await dismissCookies(page);

    await expect(page.getByText('➜ One-way allowed')).toBeVisible();
    await expect(page.getByText(/Instant book — confirms instantly/)).toBeVisible();

    // Rental terms accordion lists both features explicitly.
    const oneWayTerm = page.locator('li', { hasText: 'One-way drop-off' });
    await expect(oneWayTerm).toContainText('Allowed');
    await expect(oneWayTerm).toContainText(Number(listing.oneWay.flatFee).toLocaleString('en-IN'));
    const instantTerm = page.locator('li', { hasText: 'Instant book:' });
    await expect(instantTerm).toContainText('Enabled');

    // One-way switch reveals the drop-off city input.
    const oneWaySwitch = page.getByRole('switch', { name: /One-way/ });
    await expect(oneWaySwitch).toHaveAttribute('aria-checked', 'false');
    await oneWaySwitch.click();
    await expect(oneWaySwitch).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByLabel('Drop-off city')).toBeVisible();

    // Similar-vehicle cards carry the flags too (when a similar listing exists).
    const rail = page.locator('[aria-label^="Similar vehicles"]');
    if ((await rail.count()) > 0) {
      await expect(rail.getByText('One-way', { exact: true }).first()).toBeVisible();
    }

    // Mobile sticky bar surfaces both flags.
    await page.setViewportSize({ width: 390, height: 844 });
    const bar = page.locator('.fixed.inset-x-0.bottom-0');
    await expect(bar).toContainText('⚡ Confirms instantly');
    await expect(bar).toContainText('One-way');
  });

  test('vendor console: listing badges, one-way form fields, dashboard KPIs and inbox badges', async ({ page, request }) => {
    // The seeded vendor login belongs to Demo Fleet Co; use their listing so
    // the new booking appears in the vendor inbox.
    const listing =
      (await liveListings(request)).find(
        (r) => r.assetClass === 'car' && r.instantBook && r.oneWay?.enabled && /Demo Fleet/.test(r.seller?.displayName || ''),
      ) ?? (await pickFlagshipCar(request));
    test.skip(!listing, 'No instant-book one-way listing in demo data');
    const bookingNumber = await createFlagBooking(request, listing);
    const title = `E2E one-way fleet ${Date.now().toString(36)}`;

    await resetSession(page);
    await staffLogin(page, 'vendor');
    await staffGoto(page, 'vendor', '/vendor/listings');
    await expect(page.getByRole('heading', { name: /marketplace listings/i })).toBeVisible({ timeout: 25_000 });

    const demoRow = page.getByTestId('vendor-listing-row').filter({ hasText: 'Demo car - Demo Fleet Co' }).first();
    await expect(demoRow).toContainText('⚡ Instant book');
    await expect(demoRow).toContainText(/One-way.*1,500/);

    // Create a draft with both flags, verify badges, edit fee, then delete it.
    await page.getByRole('button', { name: /\+ New listing/i }).click();
    await page.getByLabel(/Title/).fill(title);
    await page.getByLabel(/^City/).fill('Hyderabad');
    await page.getByLabel(/Allow one-way rentals/i).check();
    await page.getByLabel(/One-way flat fee/i).fill('750');
    await page.getByLabel(/Instant book \(auto-confirm bookings\)/i).check();
    await page.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByText('Listing created as a draft')).toBeVisible({ timeout: 15_000 });

    let row = page.getByTestId('vendor-listing-row').filter({ hasText: title }).first();
    await expect(row).toContainText('⚡ Instant book');
    await expect(row).toContainText('One-way · ₹750 fee');

    await row.getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByLabel(/Allow one-way rentals/i)).toBeChecked();
    await expect(page.getByLabel(/Instant book \(auto-confirm bookings\)/i)).toBeChecked();
    await expect(page.getByLabel(/One-way flat fee/i)).toHaveValue('750');
    await page.getByLabel(/One-way flat fee/i).fill('900');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Listing updated')).toBeVisible({ timeout: 15_000 });
    row = page.getByTestId('vendor-listing-row').filter({ hasText: title }).first();
    await expect(row).toContainText('One-way · ₹900 fee');

    page.once('dialog', (d) => d.accept());
    await row.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByTestId('vendor-listing-row').filter({ hasText: title })).toHaveCount(0, { timeout: 15_000 });

    // Dashboard KPIs count instant-book and one-way listings.
    await staffGoto(page, 'vendor', '/vendor/dashboard');
    await expect(page.getByRole('heading', { name: /seller dashboard/i })).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText('⚡ Instant book', { exact: true })).toBeVisible();
    await expect(page.getByText('➜ One-way', { exact: true })).toBeVisible();

    // Booking inbox shows the instant-book + one-way badges and drop-off city.
    await staffGoto(page, 'vendor', '/vendor/bookings');
    await expect(page.getByRole('heading', { name: /booking inbox/i })).toBeVisible({ timeout: 25_000 });
    const bookingRow = page.locator('tr', { hasText: bookingNumber });
    await expect(bookingRow).toContainText('⚡ Instant book');
    await expect(bookingRow).toContainText('One-way → Pune');
  });

  test('customer portal: marketplace booking shows instant-book and one-way badges', async ({ page, request }) => {
    const listing = await pickFlagshipCar(request);
    test.skip(!listing, 'No instant-book one-way listing in demo data');
    const bookingNumber = await createFlagBooking(request, listing);

    await resetSession(page);
    await customerLogin(page);
    await page.goto('/customer/marketplace', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /marketplace bookings/i })).toBeVisible({ timeout: 25_000 });
    const card = page.locator('div.rounded-xl', { hasText: bookingNumber }).first();
    await expect(card).toContainText('⚡ Instant book');
    await expect(card).toContainText('One-way → Pune');
  });

  test('admin listings console: flag counts and per-listing badges', async ({ page }) => {
    await resetSession(page);
    await staffLogin(page, 'platform');
    await staffGoto(page, 'platform', '/superadmin/marketplace/listings');
    await expect(page.getByRole('heading', { name: /marketplace listings/i })).toBeVisible({ timeout: 25_000 });
    await page.getByRole('button', { name: 'All Listings' }).click();
    await expect(page.getByText(/⚡ Instant book: \d+/)).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText(/➜ One-way: \d+/)).toBeVisible();
    const table = page.locator('table');
    await expect(table).toBeVisible();
    await expect(table.getByText('⚡ Instant book', { exact: true }).first()).toBeVisible();
    await expect(table.getByText(/^One-way/).first()).toBeVisible();
  });
});
