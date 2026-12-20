import { test, expect } from '@playwright/test';
import { API_BASE, COMPANY_ID } from './helpers';
import { customerLogin, staffGoto, staffLogin } from './helpers/ui';

/**
 * Live visual showcase: walks the full marketplace surface with screenshots
 * saved to test-results/showcase/ at every action. Pair with E2E_SLOWMO=1500
 * and --headed to watch it happen in the browser.
 */
test.describe.configure({ timeout: 420_000 });

async function shot(page: any, name: string) {
  await page.screenshot({ path: `test-results/showcase/${name}.png` });
}

test('marketplace live visual showcase across all roles', async ({ page, request }) => {
  // ---------- Public marketplace ----------
  await page.goto('/marketplace');
  await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
  // Dismiss the cookie banner so it cannot cover the compare tray.
  const acceptCookies = page.getByRole('button', { name: /Accept all/i });
  await acceptCookies.waitFor({ timeout: 4000 }).catch(() => undefined);
  if (await acceptCookies.isVisible().catch(() => false)) await acceptCookies.click();
  await shot(page, '01-search-home');

  // Suggestions
  await page.getByPlaceholder(/Search cars, buses/i).fill('Hyd');
  await page.getByRole('option', { name: 'Hyderabad', exact: true }).first().waitFor({ timeout: 20_000 });
  await shot(page, '02-suggestions');
  await page.getByRole('option', { name: 'Hyderabad', exact: true }).first().click();
  await expect(page).toHaveURL(/city=Hyderabad/);
  await shot(page, '03-city-filter');

  // Vehicle-type tile (inside the progressively disclosed detail filters)
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await expect(page.getByText('Refine your search')).toBeVisible();
  await page.locator('button[aria-pressed]').filter({ hasText: 'Car' }).first().click();
  await shot(page, '04-vehicle-type-tile');

  // Custom calendar filter
  await page.getByRole('button', { name: /Pick dates/i }).click();
  await shot(page, '05-calendar-filter');
  await page.getByRole('button', { name: 'Done' }).click();

  // Chip filter + active chips tray (scroll back up so the search shell is expanded)
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior }));
  const oneWayChip = page.getByRole('button', { name: 'One-way', exact: true }).first();
  await oneWayChip.waitFor({ timeout: 10_000 });
  await oneWayChip.click();
  await shot(page, '06-active-filter-chip');
  await page.getByRole('button', { name: 'Remove One-way' }).click();

  // Area map view
  await page.getByRole('button', { name: /Area map/i }).click();
  await shot(page, '07-area-map');
  await page.getByRole('button', { name: /List$/ }).click();

  // Compare v2 (fresh unfiltered list so at least 2 vehicles are available)
  await page.goto('/marketplace');
  await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: 350, behavior: 'instant' as ScrollBehavior }));
  await page.waitForTimeout(300);
  const clickFirstCompare = async () => {
    const btn = page.getByRole('button', { name: 'Compare', exact: true }).first();
    await btn.waitFor({ timeout: 20_000 });
    await btn.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior }));
    await page.waitForTimeout(150);
    await btn.click();
  };
  await clickFirstCompare();
  await clickFirstCompare();
  await expect(page).toHaveURL(/compare=[^,]+,[^,]+/);
  await page.getByRole('button', { name: /^Compare 2$/ }).click();
  await expect(page.getByRole('dialog', { name: 'Compare vehicles' })).toBeVisible();
  await shot(page, '08-compare-modal');
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  // Open a listing detail page. Prefer the recently seeded owner-operator car
  // (low booking history) so the calendar/quote flow stays deterministic.
  const listRes = await request.get(`${API_BASE}/public/marketplace/listings?companyId=${COMPANY_ID}&limit=50`);
  const listJson = await listRes.json().catch(() => ({}));
  const rows: any[] = listJson?.rows ?? [];
  const showcaseListing =
    rows.find((r) => r.title === 'Demo car - Demo Owner Operator') ??
    rows.find((r) => r.assetClass === 'car' && r.instantBook) ??
    rows[0];
  test.skip(!showcaseListing, 'No live marketplace listings');
  const href = `/marketplace/${showcaseListing._id}`;
  const listingId = showcaseListing._id as string;
  await page.goto(href);
  await expect(page.getByRole('heading', { name: /check price & book/i })).toBeVisible({ timeout: 20_000 });
  await shot(page, '09-listing-detail');

  // Seller profile drawer
  await page.getByRole('button', { name: /View profile/i }).click();
  await expect(page.getByRole('heading', { name: 'Seller profile' })).toBeVisible();
  await shot(page, '10-seller-profile-drawer');
  await page.getByRole('button', { name: 'Close seller profile' }).click();

  // Calendar + quote: probe the quote endpoint for a free 3-day window well
  // ahead (padded by a day on each side) so accumulated demo bookings never
  // collide and the custom calendar always has an enabled range to click.
  // Search 8–10.5 months out (inside the 12-month calendar navigator); never
  // fall back to an unverified date.
  let freeStart: Date | null = null;
  let freeEnd: Date | null = null;
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  if (listingId) {
    let attempts = 0;
    let throttles = 0;
    while (!freeStart && attempts < 30 && throttles < 30) {
      attempts += 1;
      const start = new Date();
      start.setHours(12, 0, 0, 0);
      start.setDate(start.getDate() + 1100 + Math.floor(Math.random() * 120));
      const end = new Date(start);
      end.setDate(start.getDate() + 2);
      // Keep the range inside one calendar month so both picks live in one panel.
      if (end.getMonth() !== start.getMonth()) continue;
      const probeFrom = new Date(start);
      probeFrom.setDate(start.getDate() - 1);
      const probeTo = new Date(end);
      probeTo.setDate(end.getDate() + 1);
      const probe = await request.post(`${API_BASE}/public/marketplace/quote`, {
        data: { listingId, from: probeFrom.toISOString(), to: probeTo.toISOString() },
      });
      if (probe.status() === 201) {
        freeStart = start;
        freeEnd = end;
      } else if (probe.status() === 429) {
        // Quote endpoint is throttled per minute; back off and retry the window.
        throttles += 1;
        await sleep(2500);
      }
    }
  }
  expect(freeStart, 'quote probe found an available 3-day window').toBeTruthy();
  expect(freeEnd, 'quote probe fixed the end date').toBeTruthy();
  await page.getByRole('button', { name: /Pick dates/i }).click();
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const targetHeading = `${MONTH_NAMES[freeStart.getMonth()]} ${freeStart.getFullYear()}`;
  const panels = page.locator('div.absolute.z-30 .grid.flex-1 > div');
  const targetPanel = () => panels.filter({ hasText: targetHeading }).first();
  for (let i = 0; i < 48 && (await targetPanel().count()) === 0; i += 1) {
    await page.getByLabel('Next month').click();
  }
  await targetPanel().getByRole('button', { name: new RegExp(`^${freeStart.getDate()} ${targetHeading}$`) }).click();
  await targetPanel().getByRole('button', { name: new RegExp(`^${freeEnd.getDate()} ${targetHeading}$`) }).click();
  await shot(page, '11-date-range-picked');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Get price' }).click();
  await expect(page.getByText(/GST \(/).first()).toBeVisible({ timeout: 20_000 });
  await shot(page, '12-live-quote');

  // Inline validation + booking request
  await page.getByPlaceholder('Your name').fill('Live Showcase Customer');
  await page.getByPlaceholder('Mobile number').fill('9876500555');
  await page.getByRole('checkbox').check();
  await shot(page, '13-booking-form');
  await page.getByRole('button', { name: /⚡ Confirm instant booking|Request booking/i }).click();
  const instantConfirmed = page.getByText(/Instant book confirmed/i).first();
  const bookingRequested = page.getByText(/Booking requested/i).first();
  if (await instantConfirmed.isVisible({ timeout: 20_000 }).catch(() => false)) {
    await shot(page, '14-instant-book-confirmed');
  } else if (await bookingRequested.isVisible({ timeout: 1_000 }).catch(() => false)) {
    await shot(page, '14-booking-requested');
  } else {
    // Date collision from prior runs: capture the honest state and continue
    await shot(page, '14-booking-state');
  }

  // Switch role by clearing the persisted session first: `/login` redirects
  // away when a previous staff session is still active.
  const resetSession = async () => {
    await page.context().clearCookies();
    await page.evaluate(() => {
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        /* ignore */
      }
    }).catch(() => undefined);
  };

  // ---------- Vendor console ----------
  await resetSession();
  await staffLogin(page, 'vendor');
  const vendorPages: [string, string, RegExp][] = [
    ['/vendor/dashboard', '15-vendor-dashboard', /seller dashboard/i],
    ['/vendor/listings', '16-vendor-listings', /marketplace listings/i],
    ['/vendor/bookings', '17-vendor-bookings', /booking inbox/i],
    ['/vendor/payouts', '18-vendor-payouts', /payouts & statement/i],
    ['/vendor/reviews', '19-vendor-reviews', /customer reviews/i],
    ['/vendor/disputes', '20-vendor-disputes', /disputes & damage/i],
    ['/vendor/profile', '21-vendor-profile', /seller profile/i],
  ];
  for (const [path, name, heading] of vendorPages) {
    await staffGoto(page, 'vendor', path);
    await expect(page.getByRole('heading', { name: heading }).first()).toBeVisible({ timeout: 25_000 });
    await shot(page, name);
  }

  // ---------- Tenant admin ----------
  await resetSession();
  await staffLogin(page, 'tenant');
  await staffGoto(page, 'tenant', '/admin/marketplace');
  await expect(page.getByRole('heading', { name: /marketplace sellers/i })).toBeVisible({ timeout: 25_000 });
  await shot(page, '22-admin-marketplace-sellers');
  await staffGoto(page, 'tenant', '/admin/marketplace/trust');
  await expect(page.getByRole('heading', { name: /marketplace trust console/i })).toBeVisible({ timeout: 25_000 });
  await shot(page, '23-admin-marketplace-trust');

  // ---------- SuperAdmin ----------
  await resetSession();
  await staffLogin(page, 'platform');
  await staffGoto(page, 'platform', '/superadmin/marketplace/sellers');
  await expect(page.getByRole('heading', { name: /marketplace sellers/i })).toBeVisible({ timeout: 25_000 });
  await shot(page, '24-superadmin-marketplace-sellers');
  await staffGoto(page, 'platform', '/superadmin/marketplace/listings');
  await shot(page, '25-superadmin-marketplace-listings');
  await staffGoto(page, 'platform', '/superadmin/marketplace/trust');
  await shot(page, '26-superadmin-marketplace-trust');

  // ---------- Customer portal ----------
  await resetSession();
  await customerLogin(page);
  await page.goto('/customer/marketplace', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /marketplace bookings/i })).toBeVisible({ timeout: 25_000 });
  await shot(page, '27-customer-portal-marketplace');
});
