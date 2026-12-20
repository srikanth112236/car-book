import { test, expect, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID } from './helpers';

async function dismissCookies(page: Page) {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 3500 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

test.describe('Marketplace pincode search, search overlay and skeletons', () => {
  test('pincode catalog API serves all-India urban/semi-urban/rural PINs and filters listings', async ({ request }) => {
    const catalog = await (await request.get(`${API_BASE}/public/marketplace/pincodes`)).json();
    expect(catalog.meta.totalPincodes).toBeGreaterThanOrEqual(19000);
    expect(catalog.meta.states).toBe(36);
    expect(catalog.meta.areaTypeCounts.urban).toBeGreaterThan(1000);
    expect(catalog.meta.areaTypeCounts['semi-urban']).toBeGreaterThan(500);
    expect(catalog.meta.areaTypeCounts.rural).toBeGreaterThan(1000);

    const hyd = await (await request.get(`${API_BASE}/public/marketplace/pincodes?q=500081`)).json();
    expect(hyd.rows[0]).toEqual(
      expect.objectContaining({
        pincode: '500081',
        city: 'Hyderabad',
        state: 'Telangana',
        areaType: 'urban',
      }),
    );
    expect(hyd.rows[0].places).toEqual(expect.arrayContaining(['Cyberabad']));
    expect(hyd.rows[0].hint).toContain('Hyderabad');
    expect(hyd.rows[0].hint).toContain('Urban');

    const rural = await (
      await request.get(`${API_BASE}/public/marketplace/pincodes?state=Telangana&areaType=rural&limit=100`)
    ).json();
    expect(rural.rows.length).toBeGreaterThan(0);
    expect(rural.rows.every((row: any) => row.stateCode === 'TG' && row.areaType === 'rural')).toBe(true);
    const ruralPin = await (await request.get(`${API_BASE}/public/marketplace/pincodes?q=504273`)).json();
    expect(ruralPin.rows[0]).toEqual(
      expect.objectContaining({ pincode: '504273', stateCode: 'TG', areaType: 'rural' }),
    );

    const silchar = await (await request.get(`${API_BASE}/public/marketplace/pincodes?q=Silchar`)).json();
    expect(silchar.rows.some((row: any) => row.pincode === '788001' && row.state === 'Assam')).toBe(true);

    const byPin = await (
      await request.get(
        `${API_BASE}/public/marketplace/suggest?q=500081&companyId=${encodeURIComponent(COMPANY_ID)}`,
      )
    ).json();
    expect(byPin.pincodes[0]).toEqual(
      expect.objectContaining({ pincode: '500081', city: 'Hyderabad', areaType: 'urban' }),
    );
    const byPlace = await (
      await request.get(
        `${API_BASE}/public/marketplace/suggest?q=Cyberabad&companyId=${encodeURIComponent(COMPANY_ID)}`,
      )
    ).json();
    expect(byPlace.pincodes.some((row: any) => row.pincode === '500081')).toBe(true);
    const ruralSuggest = await (
      await request.get(
        `${API_BASE}/public/marketplace/suggest?q=504273&companyId=${encodeURIComponent(COMPANY_ID)}`,
      )
    ).json();
    expect(ruralSuggest.pincodes[0]).toEqual(
      expect.objectContaining({ pincode: '504273', areaType: 'rural' }),
    );

    const locations = await (await request.get(`${API_BASE}/public/marketplace/locations`)).json();
    expect(locations.popularPincodes.some((row: any) => row.pincode === '500081')).toBe(true);

    const listings = await (
      await request.get(
        `${API_BASE}/public/marketplace/listings?companyId=${encodeURIComponent(COMPANY_ID)}&pincode=500081&limit=50`,
      )
    ).json();
    expect(listings.total).toBeGreaterThan(0);
    expect(listings.rows.every((row: any) => row.location?.city === 'Hyderabad')).toBe(true);

    const unknown = await (
      await request.get(
        `${API_BASE}/public/marketplace/listings?companyId=${encodeURIComponent(COMPANY_ID)}&pincode=999999&limit=50`,
      )
    ).json();
    expect(unknown.total).toBe(0);
    expect(unknown.rows).toEqual([]);
  });

  test('pincode suggestions filter urban and rural places from the search combobox', async ({ page }) => {
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);

    const combo = page.getByPlaceholder(/Search cars, buses/i);
    const listbox = page.getByRole('listbox', { name: 'Search suggestions' });

    await combo.focus();
    await expect(listbox).toContainText('Popular pincodes');
    await expect(listbox).toContainText('Browse states');

    await combo.fill('500081');
    await expect(listbox).toContainText('Pincodes & post offices');
    const hydOption = listbox.getByRole('option', { name: '500081', exact: true });
    await expect(hydOption).toBeVisible({ timeout: 15_000 });
    await expect(hydOption).toContainText('Hyderabad');
    await expect(hydOption).toContainText('Urban');
    await hydOption.click();
    await expect(page).toHaveURL(/pincode=500081/);
    await expect(page.getByRole('button', { name: 'Pincode: 500081' })).toBeVisible();
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });

    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    const combo2 = page.getByPlaceholder(/Search cars, buses/i);
    await combo2.fill('504273');
    const ruralOption = listbox.getByRole('option', { name: '504273', exact: true });
    await expect(ruralOption).toBeVisible({ timeout: 15_000 });
    await expect(ruralOption).toContainText('Rural');
    await ruralOption.click();
    await expect(page).toHaveURL(/pincode=504273/);
    await expect(page.getByRole('button', { name: 'Pincode: 504273' })).toBeVisible();

    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    const combo3 = page.getByPlaceholder(/Search cars, buses/i);
    await combo3.fill('Cyberabad');
    const placePin = listbox.getByRole('option', { name: '500081', exact: true });
    await expect(placePin).toBeVisible({ timeout: 15_000 });
    await expect(placePin).toContainText('Hyderabad');
  });

  test('Search button shows a full-screen loading overlay for 1.5s then reveals results', async ({ page }) => {
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });

    await page.getByPlaceholder(/Search cars, buses/i).fill('Demo');
    const started = Date.now();
    await page.getByRole('button', { name: 'Search marketplace' }).click();

    const overlay = page.getByTestId('search-loading-overlay');
    await expect(overlay).toBeVisible({ timeout: 1500 });
    await expect(overlay).toContainText('Finding your perfect ride');
    await expect(overlay).toContainText('Live marketplace search');
    await expect(overlay).toContainText('Demo');
    await expect(overlay.locator('.mk-search-ring').first()).toBeVisible();
    await expect(overlay.locator('.mk-search-progress-bar').first()).toBeVisible();

    await expect(overlay).toBeHidden({ timeout: 5000 });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(1400);
    expect(elapsed).toBeLessThanOrEqual(4000);

    await expect(page).toHaveURL(/q=Demo/);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: /Remove.*Demo|Remove filter/i }).first()).toBeVisible();
  });

  test('skeleton loaders render for listings, suggestions, listing detail and ride detail', async ({ page, request }) => {
    const listingRes = await request.get(
      `${API_BASE}/public/marketplace/listings?companyId=${encodeURIComponent(COMPANY_ID)}&limit=5`,
    );
    const listings = await listingRes.json();
    const listingId = listings.rows?.[0]?._id;
    expect(listingId).toBeTruthy();

    await page.route(/\/public\/marketplace\/listings\?/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await page.route(/\/public\/marketplace\/suggest\?/, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await route.continue();
    });

    await page.goto('/marketplace');
    const gridSkeleton = page.getByTestId('listing-skeleton-grid');
    await expect(gridSkeleton).toBeVisible({ timeout: 5000 });
    await expect(gridSkeleton.locator('.mk-shimmer').first()).toBeVisible();
    expect(await gridSkeleton.locator('.mk-shimmer').count()).toBeGreaterThan(10);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 20_000 });
    await dismissCookies(page);

    const combo = page.getByPlaceholder(/Search cars, buses/i);
    await combo.fill('Hyd');
    const suggestionSkeleton = page.getByRole('status', { name: 'Loading suggestions' });
    await expect(suggestionSkeleton).toBeVisible({ timeout: 5000 });
    await expect(suggestionSkeleton.locator('.mk-shimmer').first()).toBeVisible();
    await expect(page.getByRole('option', { name: 'Hyderabad', exact: true })).toBeVisible({ timeout: 20_000 });

    await page.unroute(/\/public\/marketplace\/listings\?/);
    await page.route(new RegExp(`/public/marketplace/listings/${listingId}`), async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await route.continue();
    });
    await page.goto(`/marketplace/${listingId}`);
    const detailSkeleton = page.getByTestId('listing-detail-skeleton');
    await expect(detailSkeleton).toBeVisible({ timeout: 5000 });
    await expect(detailSkeleton.locator('.mk-shimmer').first()).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });

    const ridesRes = await request.get(
      `${API_BASE}/public/marketplace/rides?companyId=${encodeURIComponent(COMPANY_ID)}`,
    );
    const rides = await ridesRes.json();
    const rideId = rides.rows?.[0]?._id;
    if (rideId) {
      await page.route(new RegExp(`/public/marketplace/rides/${rideId}`), async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        await route.continue();
      });
      await page.goto(`/marketplace/rides/${rideId}`);
      const rideSkeleton = page.getByTestId('ride-detail-skeleton');
      await expect(rideSkeleton).toBeVisible({ timeout: 5000 });
      await expect(rideSkeleton.locator('.mk-shimmer').first()).toBeVisible();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
    }
  });
});
