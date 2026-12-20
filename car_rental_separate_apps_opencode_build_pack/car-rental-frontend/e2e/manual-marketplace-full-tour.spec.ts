import fs from 'node:fs';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID, apiGet, apiPost, loginAs } from './helpers';
import { customerLogin, staffGoto, staffLogin } from './helpers/ui';

/**
 * Slow, headed visual tour across every marketplace surface and role.
 * Run with:
 *   E2E_SLOWMO=900 npx playwright test e2e/manual-marketplace-full-tour.spec.ts \
 *     --project=desktop-chrome --headed --reporter=line --retries=0
 *
 * Every page stays 30–45 seconds and safe slow clicks show live UI responses.
 * Covers public guest, vendor admin, tenant admin, superadmin and customer
 * portal, including class-specific truck checkout fields and admin booking
 * lookup/detail. Screenshots are saved under test-results/tour/.
 */
test.describe.configure({ timeout: 3_000_000, mode: 'serial' });

const SHOT_DIR = 'test-results/tour';
fs.mkdirSync(SHOT_DIR, { recursive: true });

const tourState: {
  bookingNumber?: string;
  bookingPhone?: string;
  bookingId?: string;
  listingId?: string;
  rideId?: string;
  vendorBookingId?: string;
  portalBookingId?: string;
} = {};

async function badge(page: Page, text: string) {
  await page
    .evaluate((message) => {
      const id = 'wh-tour-badge';
      let el = document.getElementById(id) as HTMLDivElement | null;
      if (!el) {
        el = document.createElement('div');
        el.id = id;
        document.body.appendChild(el);
      }
      el.textContent = message;
      Object.assign(el.style, {
        position: 'fixed',
        right: '16px',
        bottom: '16px',
        zIndex: '2147483647',
        background: '#12201c',
        color: '#ffffff',
        padding: '8px 14px',
        borderRadius: '999px',
        font: '600 12px/1.2 system-ui, sans-serif',
        boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
        pointerEvents: 'none',
        letterSpacing: '0.01em',
      });
    }, text)
    .catch(() => undefined);
}

async function gentleScroll(page: Page) {
  await page.mouse.move(720, 420).catch(() => undefined);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'auto' }));
  await page.waitForTimeout(900);
  await page.mouse.wheel(0, 520).catch(() => undefined);
  await page.waitForTimeout(1500);
  await page.mouse.wheel(0, -520).catch(() => undefined);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'auto' }));
}

async function stay(page: Page, config: {
  role: string;
  pageName: string;
  shot: string;
  minMs?: number;
  action?: () => Promise<void>;
  skipScroll?: boolean;
}) {
  const minMs = config.minMs ?? 30_000;
  const started = Date.now();
  await badge(page, `TOUR · ${config.role} · ${config.pageName} · ${Math.round(minMs / 1000)}s`);
  console.log(`\n[tour] ${config.role} | ${config.pageName} — minimum ${Math.round(minMs / 1000)}s`);
  await page.waitForTimeout(1_400);
  if (config.action) await config.action();
  if (!config.skipScroll) await gentleScroll(page);
  const remaining = minMs - (Date.now() - started);
  if (remaining > 0) await page.waitForTimeout(remaining);
  await page.screenshot({ path: `${SHOT_DIR}/${config.shot}.png` }).catch(() => undefined);
  console.log(`[tour] done ${config.role} | ${config.pageName} (${Math.round((Date.now() - started) / 1000)}s)`);
}

async function ensureGuestBooking(request: APIRequestContext) {
  if (tourState.bookingNumber) return;
  await createGuestBooking(request);
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Finds a free 2-day quote window within the next ~7 months for calendar UI. */
async function findNearFreeWindow(request: APIRequestContext, listingId: string) {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const start = new Date();
    start.setHours(12, 0, 0, 0);
    start.setDate(start.getDate() + 30 + Math.floor(Math.random() * 190));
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
    if (probe.status === 429) await sleep(2500);
  }
  return null;
}

async function createGuestBooking(request: APIRequestContext) {
  const list = await apiGet(request, undefined, `/public/marketplace/listings?companyId=${COMPANY_ID}&limit=50`);
  expect(list.status).toBe(200);
  const rows: any[] = list.body?.rows ?? [];
  const listing =
    rows.find((row) => row.title === 'Demo car - Demo Owner Operator') ??
    rows.find((row) => row.assetClass === 'car') ??
    rows[0];
  expect(listing, 'a live marketplace listing exists').toBeTruthy();
  tourState.listingId = listing._id;
  let quote: any = null;
  for (let attempt = 0; attempt < 16 && !quote; attempt += 1) {
    const startDays = 1200 + Math.floor(Math.random() * 90);
    const from = new Date(Date.now() + startDays * 86_400_000).toISOString();
    const to = new Date(new Date(from).getTime() + 86_400_000).toISOString();
    const res = await apiPost(request, undefined, '/public/marketplace/quote', { listingId: listing._id, from, to });
    if (res.status === 201) quote = res;
    else if (res.status === 429) await new Promise((resolve) => setTimeout(resolve, 2500));
  }
  expect(quote?.status, 'quote endpoint returned an available window').toBe(201);
  const phone = '9876500777';
  const created = await apiPost(request, undefined, '/public/marketplace/bookings', {
    quoteToken: quote.body.quoteToken,
    customer: { name: 'Visual Tour Guest', phone },
    consent: true,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  tourState.bookingNumber = created.body.booking.bookingNumber;
  tourState.bookingPhone = phone;
  tourState.bookingId = created.body.booking.id;

  const rides = await apiGet(request, undefined, `/public/marketplace/rides?companyId=${COMPANY_ID}`);
  if (rides.status === 200) {
    tourState.rideId = rides.body?.rows?.[0]?._id;
  }
}

test('slow visual tour — public marketplace (guest)', async ({ page, request }) => {
  await createGuestBooking(request);

  // 1) Marketplace hub
  await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 30_000 });
  const acceptCookies = page.getByRole('button', { name: /Accept all/i });
  if (await acceptCookies.isVisible().catch(() => false)) await acceptCookies.click();
  await stay(page, {
    role: 'Public guest',
    pageName: 'Marketplace search hub',
    shot: '01-public-marketplace-home',
    minMs: 40_000,
    action: async () => {
      const filters = page.locator('button[aria-controls="mk-desktop-filters"]').first();
      if (await filters.isVisible().catch(() => false)) {
        await filters.click();
        await page.waitForTimeout(2200);
      }
      const area = page.getByRole('button', { name: /Area map/i }).first();
      if (await area.isVisible().catch(() => false)) {
        await area.click();
        await page.waitForTimeout(2600);
      }
      const list = page.getByRole('button', { name: /List$/ }).first();
      if (await list.isVisible().catch(() => false)) {
        await list.click();
        await page.waitForTimeout(2200);
      }
    },
  });

  // 1b) Pincode suggestions, pincode filter and full-screen search overlay
  await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 30_000 });
  await stay(page, {
    role: 'Public guest',
    pageName: 'Pincode suggestions + pincode filter + full-screen search overlay',
    shot: '01b-public-pincode-search',
    minMs: 35_000,
    action: async () => {
      const combo = page.getByPlaceholder(/Search cars, buses/i);
      await combo.fill('500081');
      const option = page.getByRole('option', { name: '500081', exact: true });
      await expect(option).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('listbox', { name: 'Search suggestions' })).toContainText('Pincodes & post offices');
      await page.waitForTimeout(1800);
      await page.screenshot({ path: `${SHOT_DIR}/01b-public-pincode-suggestions.png` }).catch(() => undefined);
      await option.click();
      await expect(page).toHaveURL(/pincode=500081/);
      await expect(page.getByRole('button', { name: 'Pincode: 500081' })).toBeVisible();
      await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });
      await page.waitForTimeout(1600);
      await page.getByRole('button', { name: 'Search marketplace' }).click();
      const overlay = page.getByTestId('search-loading-overlay');
      await expect(overlay).toBeVisible({ timeout: 2_000 });
      await page.waitForTimeout(650);
      await page.screenshot({ path: `${SHOT_DIR}/01c-public-search-overlay.png` }).catch(() => undefined);
      await expect(overlay).toBeHidden({ timeout: 5_000 });
      await page.waitForTimeout(1400);
    },
  });

  // 1c) Skeleton loading state for marketplace results
  await page.route(/\/public\/marketplace\/listings\?/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 7000));
    await route.continue();
  });
  await page.goto('/marketplace?pincode=500081', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 30_000 });
  await stay(page, {
    role: 'Public guest',
    pageName: 'Marketplace skeleton loaders (results)',
    shot: '01d-public-skeleton-loaded',
    minMs: 30_000,
    action: async () => {
      const skeleton = page.getByTestId('listing-skeleton-grid');
      await expect(skeleton).toBeVisible({ timeout: 5_000 });
      await page.waitForTimeout(600);
      await page.screenshot({ path: `${SHOT_DIR}/01d-public-skeleton-grid.png` }).catch(() => undefined);
    },
  });
  await page.unroute(/\/public\/marketplace\/listings\?/);

  // 2) One-way ride search
  await page.goto('/marketplace?mode=oneway', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /one-way rides/i }).first()).toBeVisible({ timeout: 30_000 });
  await stay(page, {
    role: 'Public guest',
    pageName: 'One-way ride search',
    shot: '02-public-oneway-search',
    minMs: 30_000,
  });

  // 3) Listing detail (truck to exercise class-specific checkout fields)
  const listingRowsRes = await apiGet(request, undefined, `/public/marketplace/listings?companyId=${COMPANY_ID}&limit=50`);
  const listingRows: any[] = listingRowsRes.body?.rows ?? [];
  const truckListing =
    listingRows.find((row) => row.title === 'Demo truck - Demo Fleet Co') ??
    listingRows.find((row) => row.assetClass === 'truck');
  const detailListingId = truckListing?._id || tourState.listingId;
  await page.goto(`/marketplace/${detailListingId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
  await stay(page, {
    role: 'Public guest',
    pageName: truckListing ? 'Truck detail + class-specific checkout fields' : 'Listing detail, seller profile and calendar',
    shot: '03-public-listing-detail',
    minMs: 45_000,
    action: async () => {
      const profileBtn = page.getByRole('button', { name: /View profile/i }).first();
      if (await profileBtn.isVisible().catch(() => false)) {
        await profileBtn.click();
        await page.waitForTimeout(2400);
        const closeProfile = page.getByRole('button', { name: 'Close seller profile' }).first();
        if (await closeProfile.isVisible().catch(() => false)) await closeProfile.click();
        await page.waitForTimeout(1200);
      }
      if (truckListing) {
        const window = await findNearFreeWindow(request, detailListingId);
        if (window) {
          await page.getByRole('button', { name: /Pick dates/i }).click();
          const heading = `${MONTHS[window.start.getMonth()]} ${window.start.getFullYear()}`;
          const panels = page.locator('div.absolute.z-30 .grid.flex-1 > div');
          const panel = () => panels.filter({ hasText: heading }).first();
          for (let i = 0; i < 14 && (await panel().count()) === 0; i += 1) {
            await page.getByLabel('Next month').click();
          }
          await panel().getByRole('button', { name: new RegExp(`^${window.start.getDate()} ${heading}$`) }).click();
          await panel().getByRole('button', { name: new RegExp(`^${window.end.getDate()} ${heading}$`) }).click();
          await page.getByRole('button', { name: 'Done' }).click();
          await page.getByRole('button', { name: 'Get price' }).click();
          await expect(page.getByText(/GST \(/).first()).toBeVisible({ timeout: 25_000 });
          await expect(page.getByTestId('trip-details-truck')).toBeVisible();
          await page.getByLabel('Consignor name').fill('Visual Tour Logistics');
          await page.getByLabel('Consignee name').fill('Warangal Depot');
          await page.getByLabel('Load type').fill('FMCG');
          await page.waitForTimeout(1500);
        }
      } else {
        const pickDates = page.getByRole('button', { name: /Pick dates/i }).first();
        if (await pickDates.isVisible().catch(() => false)) {
          await pickDates.click();
          await page.waitForTimeout(2600);
          await page.getByRole('button', { name: 'Done' }).first().click();
          await page.waitForTimeout(1200);
        }
      }
    },
  });

  // 4) Ride detail (seeded published ride)
  if (tourState.rideId) {
    await page.goto(`/marketplace/rides/${tourState.rideId}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 30_000 });
    await stay(page, {
      role: 'Public guest',
      pageName: 'One-way ride detail',
      shot: '04-public-ride-detail',
      minMs: 35_000,
    });
  } else {
    console.log('[tour] no published ride found — skipping ride detail');
  }

  // 5) White-label tenant storefront
  await page.goto('/t/demo-city-rentals/marketplace', { waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('storefront-banner')).toBeVisible({ timeout: 30_000 });
  await stay(page, {
    role: 'Public guest',
    pageName: 'White-label tenant storefront',
    shot: '05-public-tenant-storefront',
    minMs: 35_000,
  });

  // 6) Guest booking tracker
  await page.goto(
    `/marketplace/booking?bookingNumber=${encodeURIComponent(tourState.bookingNumber || '')}&phone=${encodeURIComponent(
      tourState.bookingPhone || '',
    )}`,
    { waitUntil: 'domcontentloaded' },
  );
  await expect(page.getByTestId('booking-total')).toBeVisible({ timeout: 30_000 });
  await stay(page, {
    role: 'Public guest',
    pageName: 'Guest booking tracker and chat',
    shot: '06-public-booking-tracker',
    minMs: 35_000,
  });

  // 7) Review form
  await page.goto('/marketplace/review', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /review your rental/i })).toBeVisible({ timeout: 30_000 });
  await stay(page, {
    role: 'Public guest',
    pageName: 'Verified-booking review form',
    shot: '07-public-review-form',
    minMs: 30_000,
    action: async () => {
      const rating = page.getByRole('group', { name: 'Rating' });
      const fourStars = rating.getByRole('button', { name: '4 stars' }).first();
      if (await fourStars.isVisible().catch(() => false)) {
        await fourStars.click();
        await page.waitForTimeout(1800);
      }
    },
  });

  // 8) Dispute form
  await page.goto('/marketplace/dispute', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /report a problem/i })).toBeVisible({ timeout: 30_000 });
  await stay(page, {
    role: 'Public guest',
    pageName: 'Dispute / report a problem form',
    shot: '08-public-dispute-form',
    minMs: 30_000,
    action: async () => {
      const type = page.getByRole('group', { name: 'Issue type' });
      const option = type.getByRole('button', { name: 'cleanliness' }).first();
      if (await option.isVisible().catch(() => false)) {
        await option.click();
        await page.waitForTimeout(1800);
      }
    },
  });
});

test('slow visual tour — vendor admin console', async ({ page, request }) => {
  const vendorSession = await loginAs(request, 'vendor');
  const inbox = await apiGet(request, vendorSession.token, '/marketplace/seller-bookings');
  const firstBooking = Array.isArray(inbox.body) ? inbox.body[0] : inbox.body?.rows?.[0];
  if (firstBooking?._id) tourState.vendorBookingId = String(firstBooking._id);

  await staffLogin(page, 'vendor');
  const vendorPages: Array<{ path: string; name: string; heading: RegExp; shot: string; minMs?: number }> = [
    { path: '/vendor/dashboard', name: 'Seller dashboard', heading: /seller dashboard/i, shot: '09-vendor-dashboard' },
    { path: '/vendor/listings', name: 'Marketplace listings', heading: /marketplace listings/i, shot: '10-vendor-listings' },
    { path: '/vendor/rides', name: 'One-way rides', heading: /one-way rides/i, shot: '11-vendor-rides' },
    { path: '/vendor/bookings', name: 'Booking inbox', heading: /booking inbox/i, shot: '12-vendor-bookings' },
    { path: '/vendor/payouts', name: 'Payouts & statement', heading: /payouts & statement/i, shot: '14-vendor-payouts' },
    { path: '/vendor/reviews', name: 'Customer reviews', heading: /customer reviews/i, shot: '15-vendor-reviews' },
    { path: '/vendor/disputes', name: 'Disputes & damage', heading: /disputes & damage/i, shot: '16-vendor-disputes' },
    { path: '/vendor/profile', name: 'Seller profile & KYC', heading: /seller profile/i, shot: '17-vendor-profile' },
  ];
  for (const item of vendorPages) {
    await staffGoto(page, 'vendor', item.path);
    await expect(page.getByRole('heading', { name: item.heading }).first()).toBeVisible({ timeout: 30_000 });
    await stay(page, {
      role: 'Vendor admin',
      pageName: item.name,
      shot: item.shot,
      minMs: item.minMs ?? 30_000,
      action:
        item.path === '/vendor/bookings'
          ? async () => {
              const search = page.getByPlaceholder(/search|booking|customer/i).first();
              if (await search.isVisible().catch(() => false)) {
                await search.click();
                await page.waitForTimeout(1400);
              }
            }
          : undefined,
    });
  }
  if (tourState.vendorBookingId) {
    await staffGoto(page, 'vendor', `/vendor/bookings/${tourState.vendorBookingId}`);
    await expect(page.locator('main')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 30_000 });
    await stay(page, {
      role: 'Vendor admin',
      pageName: 'Vendor booking detail and chat',
      shot: '13-vendor-booking-detail',
      minMs: 35_000,
    });
  }
});

test('slow visual tour — tenant admin console', async ({ page, request }) => {
  await ensureGuestBooking(request);
  await staffLogin(page, 'tenant');
  const adminPages: Array<{
    path: string;
    name: string;
    heading: RegExp;
    shot: string;
    minMs?: number;
    action?: () => Promise<void>;
  }> = [
    { path: '/admin/marketplace', name: 'Marketplace sellers', heading: /marketplace sellers/i, shot: '18-admin-marketplace-sellers' },
    { path: '/admin/marketplace/trust', name: 'Marketplace trust console', heading: /marketplace trust console/i, shot: '19-admin-marketplace-trust' },
    {
      path: '/admin/marketplace/access',
      name: 'Access matrix & role sync (12/12 in sync)',
      heading: /marketplace access matrix/i,
      shot: '20-admin-marketplace-access',
      minMs: 35_000,
      action: async () => {
        await expect(page.getByTestId('role-sync-panel')).toBeVisible({ timeout: 20_000 });
        await expect(page.getByTestId('role-sync-status')).toContainText(/12\/12 roles in sync/i, { timeout: 20_000 });
        const sellerTab = page.getByRole('button', { name: 'Seller workspace' });
        if (await sellerTab.isVisible().catch(() => false)) {
          await sellerTab.click();
          await page.waitForTimeout(1600);
        }
      },
    },
    { path: '/admin/marketplace/report', name: 'Enterprise report', heading: /marketplace enterprise report/i, shot: '21-admin-marketplace-report', minMs: 40_000 },
    {
      path: '/admin/marketplace/bookings',
      name: 'Marketplace booking lookup',
      heading: /marketplace bookings/i,
      shot: '22-admin-marketplace-bookings',
      minMs: 30_000,
      action: async () => {
        if (!tourState.bookingNumber) return;
        await page.locator('#admin-booking-ref').fill(tourState.bookingNumber);
        await page.waitForTimeout(1800);
      },
    },
  ];
  for (const item of adminPages) {
    await staffGoto(page, 'tenant', item.path);
    await expect(page.getByRole('heading', { name: item.heading }).first()).toBeVisible({ timeout: 30_000 });
    await stay(page, {
      role: 'Tenant admin',
      pageName: item.name,
      shot: item.shot,
      minMs: item.minMs ?? 30_000,
      action: item.action,
    });
  }
  if (tourState.bookingNumber) {
    await staffGoto(page, 'tenant', `/admin/marketplace/bookings/${encodeURIComponent(tourState.bookingNumber)}`);
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 30_000 });
    await stay(page, {
      role: 'Tenant admin',
      pageName: 'Tenant admin booking detail (company-scoped)',
      shot: '23-admin-booking-detail',
      minMs: 35_000,
    });
  }
});

test('slow visual tour — superadmin console', async ({ page, request }) => {
  await ensureGuestBooking(request);
  await staffLogin(page, 'platform');
  const superPages: Array<{
    path: string;
    name: string;
    heading: RegExp;
    shot: string;
    minMs?: number;
    action?: () => Promise<void>;
  }> = [
    { path: '/superadmin/marketplace/sellers', name: 'Platform sellers', heading: /marketplace sellers/i, shot: '24-superadmin-marketplace-sellers' },
    { path: '/superadmin/marketplace/listings', name: 'Platform listings', heading: /marketplace listings/i, shot: '25-superadmin-marketplace-listings' },
    { path: '/superadmin/marketplace/trust', name: 'Platform trust console', heading: /marketplace trust console/i, shot: '26-superadmin-marketplace-trust' },
    {
      path: '/superadmin/marketplace/access',
      name: 'Global access matrix',
      heading: /marketplace access matrix/i,
      shot: '27-superadmin-marketplace-access',
      minMs: 35_000,
      action: async () => {
        await expect(page.getByText(/Role sync applies to tenant workspaces/i)).toBeVisible({ timeout: 20_000 });
      },
    },
    { path: '/superadmin/marketplace/report', name: 'Platform enterprise report', heading: /marketplace enterprise report/i, shot: '28-superadmin-marketplace-report', minMs: 40_000 },
    {
      path: '/superadmin/marketplace/bookings',
      name: 'Platform booking lookup',
      heading: /marketplace bookings/i,
      shot: '29-superadmin-marketplace-bookings',
      minMs: 30_000,
      action: async () => {
        if (!tourState.bookingNumber) return;
        await page.locator('#admin-booking-ref').fill(tourState.bookingNumber);
        await page.waitForTimeout(1800);
      },
    },
  ];
  for (const item of superPages) {
    await staffGoto(page, 'platform', item.path);
    await expect(page.getByRole('heading', { name: item.heading }).first()).toBeVisible({ timeout: 30_000 });
    await stay(page, {
      role: 'Superadmin',
      pageName: item.name,
      shot: item.shot,
      minMs: item.minMs ?? 30_000,
      action: item.action,
    });
  }
  if (tourState.bookingNumber) {
    await staffGoto(page, 'platform', `/superadmin/marketplace/bookings/${encodeURIComponent(tourState.bookingNumber)}`);
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 30_000 });
    await stay(page, {
      role: 'Superadmin',
      pageName: 'Platform booking detail (read-only)',
      shot: '30-superadmin-booking-detail',
      minMs: 35_000,
    });
  }
});

test('slow visual tour — customer portal', async ({ page, request }) => {
  const customer = await loginAs(request, 'customer');
  const portalBookings = await apiGet(request, customer.token, '/portal/marketplace/bookings');
  const firstPortalBooking = Array.isArray(portalBookings.body) ? portalBookings.body[0] : null;
  if (firstPortalBooking?._id) tourState.portalBookingId = String(firstPortalBooking._id);

  await customerLogin(page);
  const portalPages: Array<{ path: string; name: string; heading: RegExp; shot: string; minMs?: number }> = [
    { path: '/customer/marketplace', name: 'My marketplace bookings', heading: /marketplace bookings/i, shot: '31-customer-marketplace-bookings' },
    { path: '/customer/marketplace/analytics', name: 'Marketplace activity & analytics', heading: /your marketplace activity/i, shot: '32-customer-marketplace-analytics', minMs: 35_000 },
    { path: '/customer/marketplace/saved-searches', name: 'Saved searches & alerts', heading: /saved searches/i, shot: '33-customer-saved-searches' },
  ];
  for (const item of portalPages) {
    await page.goto(item.path, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: item.heading }).first()).toBeVisible({ timeout: 30_000 });
    await stay(page, {
      role: 'Customer',
      pageName: item.name,
      shot: item.shot,
      minMs: item.minMs ?? 30_000,
    });
  }
  if (tourState.portalBookingId) {
    await page.goto(`/customer/marketplace/${encodeURIComponent(tourState.portalBookingId)}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('booking-detail')).toBeVisible({ timeout: 30_000 });
    await stay(page, {
      role: 'Customer',
      pageName: 'Customer booking detail and chat',
      shot: '34-customer-booking-detail',
      minMs: 35_000,
    });
  }
});
