import { test, expect } from '@playwright/test';
import {
  CITIES,
  assertNoHorizontalOverflow,
  assertNoPageErrors,
  attachErrorMonitor,
  dismissCookies,
} from './helpers/realtime-e2e';

test.describe.configure({ mode: 'serial' });

test.describe('Realtime E2E — multi-city marketplace discovery (real backend)', () => {
  test('each seeded city search returns only that city and keeps URL state on reload', async ({ page }) => {
    test.setTimeout(180_000);
    const monitor = attachErrorMonitor(page, 'marketplace-search');
    await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 20_000 });
    await dismissCookies(page);

    for (const city of CITIES) {
      await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 20_000 });
      const combo = page.getByPlaceholder(/Search cars, buses/i);
      await combo.click();
      await combo.fill(city.city);
      const listbox = page.getByRole('listbox', { name: 'Search suggestions' });
      const placeOption = listbox.getByRole('option', { name: city.city, exact: true });
      await placeOption.waitFor({ timeout: 20_000 });
      await placeOption.click();

      await expect
        .poll(() => new URL(page.url()).searchParams.get('city'), { timeout: 15_000 })
        .toBe(city.city);

      const cards = page.locator('.mk-card');
      await expect(cards.filter({ hasText: `E2E ${city.city}` }).first()).toBeVisible({ timeout: 25_000 });
      for (const other of CITIES) {
        if (other.city === city.city) continue;
        await expect(
          cards.filter({ hasText: `E2E ${other.city}` }),
          `${city.city} search must not contain E2E ${other.city} listings`,
        ).toHaveCount(0);
      }

      // URL state persists on reload and the city listings stay filtered.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect
        .poll(() => new URL(page.url()).searchParams.get('city'), { timeout: 15_000 })
        .toBe(city.city);
      await expect(page.locator('.mk-card').filter({ hasText: `E2E ${city.city}` }).first()).toBeVisible({
        timeout: 25_000,
      });
    }
    assertNoPageErrors(monitor);
  });

  test('filter panel + URL filters narrow by category and city, chips reset cleanly', async ({ page }) => {
    const monitor = attachErrorMonitor(page, 'marketplace-filters');
    await page.goto('/marketplace?city=Bengaluru', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 20_000 });
    await dismissCookies(page);
    await expect(page.locator('.mk-card').filter({ hasText: 'E2E Bengaluru' }).first()).toBeVisible({ timeout: 25_000 });

    // Active city chip is shown in the desktop active tray and can be removed.
    await expect(page.getByText('Active', { exact: true }).filter({ visible: true }).first()).toBeVisible();
    const cityChip = page.getByRole('button', { name: /Remove.*Bengaluru/ }).first();
    await expect(cityChip).toBeVisible();

    // Quick filter One-way updates URL, All quick filters clears it.
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
    await page.getByRole('button', { name: 'One-way', exact: true }).click();
    await expect(page).toHaveURL(/oneWay=1/);
    await page.getByRole('button', { name: 'All quick filters' }).click();
    await expect(page).not.toHaveURL(/oneWay=1/);

    // Category counts are real: Car has 1 listing, collapsed equipment types start at 0.
    const carFilter = page.getByRole('button', { name: /^Car, / });
    await expect(carFilter).toHaveAttribute('aria-label', /Car, 1 available/, { timeout: 15_000 });
    await expect(page.getByRole('button', { name: /^Crane/ })).toHaveCount(0);
    await page.getByRole('button', { name: /Show 2 more types/i }).click();
    await expect(page.getByRole('button', { name: /^Crane/ })).toHaveAttribute(
      'aria-label',
      /Crane, 0 available/,
    );

    // Pick Car (available) and apply.
    await carFilter.click();
    await expect(page).toHaveURL(/assetClass=car/);
    await expect(page.getByRole('button', { name: 'Reset all', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Apply filters/i })).toContainText(/1 result/);
    await page.getByRole('button', { name: /Apply filters/i }).click();

    await expect(page.locator('#mk-desktop-filters')).toHaveCount(0);
    await expect
      .poll(() => new URL(page.url()).searchParams.get('assetClass'))
      .toBe('car');
    await expect(page.locator('.mk-card').filter({ hasText: 'E2E Bengaluru Hatchback 1' }).first()).toBeVisible({
      timeout: 25_000,
    });
    await expect(page.locator('.mk-card').filter({ hasText: 'E2E Bengaluru City Bike' })).toHaveCount(0);
    await expect(page.locator('.mk-card').filter({ hasText: 'E2E Bengaluru Mini Truck' })).toHaveCount(0);
    await expect(page.locator('.mk-card').filter({ hasText: 'E2E Mumbai' })).toHaveCount(0);

    // Reload preserves both filters and results.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect
      .poll(() => {
        const params = new URL(page.url()).searchParams;
        return `${params.get('city')}|${params.get('assetClass')}`;
      })
      .toBe('Bengaluru|car');
    await expect(page.locator('.mk-card').filter({ hasText: 'E2E Bengaluru Hatchback 1' }).first()).toBeVisible({
      timeout: 25_000,
    });

    // Reset all clears filters and brings back the broader live catalogue.
    await page.getByRole('button', { name: 'Reset all filters' }).click();
    await expect(page).not.toHaveURL(/assetClass=/);
    await expect(page).not.toHaveURL(/city=/);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 25_000 });

    // Unsupported city -> honest empty state with reset action.
    await page.goto('/marketplace?city=Atlantis', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'No listings match those filters' })).toBeVisible({
      timeout: 20_000,
    });
    assertNoPageErrors(monitor);
  });

  test('listing detail opens from a city-filtered card with real listing data', async ({ page }) => {
    const monitor = attachErrorMonitor(page, 'marketplace-detail');
    const api = await page.request.get(
      'http://localhost:4200/api/v1/public/marketplace/listings?companyId=comp_demo_seed01&city=Mumbai&limit=20',
    );
    expect(api.status()).toBe(200);
    const body = await api.json();
    const target = (body.rows ?? []).find((row: any) => row.title === 'E2E Mumbai Hatchback 1');
    expect(target, 'seeded Mumbai listing missing').toBeTruthy();

    await page.goto('/marketplace?city=Mumbai', { waitUntil: 'domcontentloaded' });
    await dismissCookies(page);
    const card = page.locator('.mk-card').filter({ hasText: target.title }).first();
    await expect(card).toBeVisible({ timeout: 25_000 });
    const detailLink = card.getByRole('link', { name: target.title, exact: true }).first();
    await expect(detailLink).toBeVisible();
    await detailLink.click();
    await expect(page).toHaveURL(new RegExp(`/marketplace/${target._id}`), { timeout: 20_000 });
    await expect(page.getByRole('heading', { level: 1, name: target.title })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/E2E seeded realtime E2E Hatchback|Hatchback/i).first()).toBeVisible();
    assertNoHorizontalOverflow(page, 'listing detail desktop');
    assertNoPageErrors(monitor);
  });

  test('mobile marketplace: no overflow, no native select/date inputs, keyboard-operable search', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const monitor = attachErrorMonitor(page, 'marketplace-mobile');
    await page.goto('/marketplace?city=Mumbai', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 20_000 });
    await dismissCookies(page);
    await expect(page.locator('.mk-card').filter({ hasText: 'E2E Mumbai' }).first()).toBeVisible({ timeout: 25_000 });

    const nativeControls = await page
      .locator('main select, main input[type="date"], main input[type="datetime-local"]')
      .count();
    expect(nativeControls, 'marketplace must not use native select/date controls').toBe(0);

    const combo = page.getByPlaceholder(/Search cars, buses/i).first();
    await combo.click();
    await combo.fill('');
    await combo.pressSequentially('Pune', { delay: 30 });
    const listbox = page.getByRole('listbox', { name: 'Search suggestions' });
    const option = listbox.getByRole('option', { name: 'Pune', exact: true });
    await expect(option).toBeVisible({ timeout: 20_000 });
    await option.press('Enter').catch(async () => {
      await option.click();
    });
    await expect.poll(() => new URL(page.url()).searchParams.get('city')).toBe('Pune');
    await expect(page.locator('.mk-card').filter({ hasText: 'E2E Pune' }).first()).toBeVisible({ timeout: 25_000 });

    await assertNoHorizontalOverflow(page, 'marketplace mobile');
    assertNoPageErrors(monitor);
  });
});
