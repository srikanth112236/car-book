import { test, expect, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const FACETS = {
  assetClasses: [{ code: 'car', count: 2 }],
  cities: ['Hyderabad'],
  price: { min: 2000, max: 3000 },
  priceBands: [],
  total: 2,
  flags: { oneWay: 0, instantBook: 1 },
  durations: { hourly: 0, daily: 2, weekly: 0, monthly: 0 },
  trust: { rcVerified: 1, zeroDeposit: 1, freeCancellation: 2, liveGps: 1, instantBook: 1 },
  bookingBufferMinutes: 60,
};

const READY_ROW = {
  _id: 'listing-ready-1',
  listingId: 'LST-READY-1',
  title: 'Ready Rider',
  assetClass: 'car',
  location: { city: 'Hyderabad', area: 'Gachibowli' },
  ratePlan: { dailyRate: 2500, withDriver: false },
  effectiveDailyRate: 2500,
  images: [],
  status: 'live',
  instantBook: true,
  trustFlags: [
    'rc_insurance_verified',
    'zero_deposit',
    'free_cancellation',
    'live_gps_tracked',
    'instant_book',
  ],
  readiness: { rcVerified: true, zeroDeposit: true, freeCancellation: true, liveGps: true, instantBook: true },
  blockedDates: [],
  seller: { displayName: 'Trusted Fleet', type: 'tenant', rating: 4.8 },
};

const DEPOSIT_ROW = {
  _id: 'listing-deposit-2',
  listingId: 'LST-DEPOSIT-2',
  title: 'Deposit Cruiser',
  assetClass: 'car',
  location: { city: 'Hyderabad', area: 'Madhapur' },
  ratePlan: { dailyRate: 2000, withDriver: false },
  effectiveDailyRate: 2000,
  images: [],
  status: 'live',
  instantBook: false,
  trustFlags: ['verified_seller'],
  readiness: { rcVerified: false, zeroDeposit: false, freeCancellation: true, liveGps: false, instantBook: false },
  blockedDates: [],
  seller: { displayName: 'City Motors', type: 'tenant', rating: 4.4 },
};

async function mockMarketplaceApi(page: Page) {
  const captured = { facets: [] as string[], listings: [] as string[] };
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith('/public/marketplace/facets')) {
      captured.facets.push(url.toString());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(FACETS) });
    }
    if (path.endsWith('/public/marketplace/listings')) {
      captured.listings.push(url.toString());
      const p = url.searchParams;
      const rows = [READY_ROW, DEPOSIT_ROW].filter((row) => {
        if (p.get('rcVerified') === '1' && !row.readiness.rcVerified) return false;
        if (p.get('zeroDeposit') === '1' && !row.readiness.zeroDeposit) return false;
        if (p.get('freeCancellation') === '1' && !row.readiness.freeCancellation) return false;
        if (p.get('liveGps') === '1' && !row.readiness.liveGps) return false;
        if (p.get('instantBook') === '1' && !row.readiness.instantBook) return false;
        return true;
      });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ rows, total: rows.length }),
      });
    }
    if (path.endsWith('/public/marketplace/segments')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    }
    if (path.endsWith('/public/marketplace/locations')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ countries: [], states: [], cities: [], popularPincodes: [] }),
      });
    }
    if (path.includes('/public/marketplace/suggest')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ categories: [], places: [], cities: [], pincodes: [], localities: [], vehicles: [], countries: [], states: [] }),
      });
    }
    if (path.endsWith('/public/marketplace/pincodes')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: [], total: 0 }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  return captured;
}

test.describe('trust/readiness chips + facets (Chunk 1.7)', () => {
  test('trust chips show live facet counts, filter URL/API/results and can be removed', async ({ page }) => {
    const captured = await mockMarketplaceApi(page);
    await page.goto('/marketplace?assetClass=car', { waitUntil: 'domcontentloaded' });

    const panel = page.getByTestId('trust-readiness-panel');
    await expect(panel).toBeVisible();
    for (const label of ['RC/Insurance Verified', 'Zero Deposit', 'Free Cancellation', 'Live GPS Tracked', 'Instant Book']) {
      const chip = panel.getByRole('button', { name: label, exact: true });
      await expect(chip).toBeVisible();
      await expect(chip).toHaveAttribute('aria-pressed', 'false');
    }
    await expect(panel.locator('[data-testid="trust-chip-wrap-rcVerified"]')).toContainText('(1)');
    await expect(panel.locator('[data-testid="trust-chip-wrap-freeCancellation"]')).toContainText('(2)');

    // Both listings initially; the ready listing carries mapped trust chips on its card.
    const readyCard = page.locator('[data-listing-card]').filter({ hasText: 'Ready Rider' });
    const depositCard = page.locator('[data-listing-card]').filter({ hasText: 'Deposit Cruiser' });
    await expect(readyCard).toBeVisible();
    await expect(depositCard).toBeVisible();
    for (const label of ['RC/Insurance Verified', 'Zero Deposit', 'Free Cancellation', 'Live GPS Tracked', 'Instant Book']) {
      await expect(readyCard.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(depositCard.getByText('Verified seller', { exact: true })).toBeVisible();

    // Zero Deposit: URL flag + API query + result set narrows to the ready listing.
    const zeroDeposit = panel.getByRole('button', { name: 'Zero Deposit', exact: true });
    await zeroDeposit.click();
    await expect.poll(() => new URL(page.url()).searchParams.get('zeroDeposit')).toBe('1');
    await expect(zeroDeposit).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => captured.listings.some((raw) => new URL(raw).searchParams.get('zeroDeposit') === '1'))
      .toBe(true);
    await expect(depositCard).toHaveCount(0);
    await expect(readyCard).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove Zero Deposit' })).toBeVisible();

    // RC/Insurance Verified + Instant Book stack on top.
    await panel.getByRole('button', { name: 'RC/Insurance Verified', exact: true }).click();
    await panel.getByRole('button', { name: 'Instant Book', exact: true }).click();
    await expect
      .poll(() => {
        const p = new URL(page.url()).searchParams;
        return `${p.get('zeroDeposit')}|${p.get('rcVerified')}|${p.get('instantBook')}`;
      })
      .toBe('1|1|1');
    await expect
      .poll(() => captured.listings.some((raw) => {
        const p = new URL(raw).searchParams;
        return p.get('zeroDeposit') === '1' && p.get('rcVerified') === '1' && p.get('instantBook') === '1';
      }))
      .toBe(true);
    await expect
      .poll(() => captured.facets.some((raw) => {
        const p = new URL(raw).searchParams;
        return p.get('zeroDeposit') === '1' && p.get('rcVerified') === '1' && p.get('instantBook') === '1';
      }))
      .toBe(true);
    await expect(readyCard).toBeVisible();

    // Removing one active chip restores that result dimension but keeps the others.
    await page.getByRole('button', { name: 'Remove Zero Deposit' }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get('zeroDeposit')).toBeNull();
    await expect(page).toHaveURL(/rcVerified=1/);
    await expect(page).toHaveURL(/instantBook=1/);
    await expect(panel.getByRole('button', { name: 'Zero Deposit', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(depositCard).toHaveCount(0);
    await expect
      .poll(() => {
        const last = captured.listings[captured.listings.length - 1];
        if (!last) return false;
        const p = new URL(last).searchParams;
        return !p.has('zeroDeposit') && p.get('rcVerified') === '1' && p.get('instantBook') === '1';
      })
      .toBe(true);
  });

  test('shareable trust URL reopens the drawer, pre-selects chips and persists through API calls', async ({ page }) => {
    const captured = await mockMarketplaceApi(page);
    await page.goto('/marketplace?assetClass=car&freeCancellation=1&liveGps=1', { waitUntil: 'domcontentloaded' });

    const panel = page.getByTestId('trust-readiness-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Free Cancellation', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByRole('button', { name: 'Live GPS Tracked', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.getByRole('button', { name: 'Zero Deposit', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect
      .poll(() => captured.listings.some((raw) => {
        const p = new URL(raw).searchParams;
        return p.get('freeCancellation') === '1' && p.get('liveGps') === '1';
      }))
      .toBe(true);

    const readyCard = page.locator('[data-listing-card]').filter({ hasText: 'Ready Rider' });
    const depositCard = page.locator('[data-listing-card]').filter({ hasText: 'Deposit Cruiser' });
    await expect(readyCard).toBeVisible();
    await expect(depositCard).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remove Free Cancellation' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove Live GPS Tracked' })).toBeVisible();

    // Removing free cancellation from the URL-backed chip clears the query param.
    await page.getByRole('button', { name: 'Remove Free Cancellation' }).click();
    await expect(page).not.toHaveURL(/freeCancellation/);
    await expect(page).toHaveURL(/liveGps=1/);
    await expect
      .poll(() => {
        const last = captured.listings[captured.listings.length - 1];
        if (!last) return false;
        const p = new URL(last).searchParams;
        return !p.has('freeCancellation') && p.get('liveGps') === '1';
      })
      .toBe(true);
  });
});
