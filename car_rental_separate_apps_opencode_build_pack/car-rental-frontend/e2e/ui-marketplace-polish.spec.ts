import { test, expect, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID } from './helpers';

async function dismissCookies(page: Page) {
  const accept = page.getByRole('button', { name: /Accept all/i });
  await accept.waitFor({ timeout: 3500 }).catch(() => undefined);
  if (await accept.isVisible().catch(() => false)) await accept.click();
}

test.describe('P7.6 Marketplace polish', () => {
  test('price slider stays in sync with URL filters and clearing resets to facet range', async ({ page, request }) => {
    // Facet range now uses the effective daily-equivalent price, so read it from the API.
    const facetsRes = await request.get(`${API_BASE}/public/marketplace/facets?companyId=${COMPANY_ID}`);
    const facets = await facetsRes.json();
    const facetMin = String(facets.price.min);
    const facetMax = String(facets.price.max);

    await page.goto('/marketplace?minPrice=2500&maxPrice=6500');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);

    await expect(page.getByText('₹2500–₹6500')).toBeVisible({ timeout: 20_000 });
    // Deep-linked advanced filters auto-open the progressive filter panel.
    await expect(page.locator('#mk-desktop-filters')).toBeVisible();
    await expect(page.getByLabel('Minimum price')).toHaveValue('2500');
    await expect(page.getByLabel('Maximum price')).toHaveValue('6500');
    const applyPrice = page.getByRole('button', { name: /Price applied|Apply price/ }).first();
    await expect(applyPrice).toHaveText('Price applied');
    await expect(applyPrice).toBeDisabled();

    await page.getByRole('button', { name: 'Remove ₹2500–₹6500' }).click();
    await expect(page).not.toHaveURL(/minPrice|maxPrice/);
    await expect(page.getByLabel('Minimum price')).toHaveValue(facetMin);
    await expect(page.getByLabel('Maximum price')).toHaveValue(facetMax);
    await expect(page.getByRole('button', { name: 'Price applied' }).first()).toBeDisabled();
  });

  test('detail filters stay collapsed until requested and auto-open for deep links', async ({ page }) => {
    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);

    const filtersBtn = page.getByRole('button', { name: 'Filters', exact: true });
    await expect(filtersBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#mk-desktop-filters')).toHaveCount(0);
    await expect(page.getByLabel('Minimum price')).toHaveCount(0);

    await filtersBtn.click();
    await expect(filtersBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#mk-desktop-filters')).toBeVisible();
    await expect(page.getByText('Refine your search')).toBeVisible();
    await expect(page.getByLabel('Minimum price')).toBeVisible();
    await expect(page.getByRole('button', { name: 'One-way', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Hide filters' }).click();
    await expect(page.locator('#mk-desktop-filters')).toHaveCount(0);
    await expect(filtersBtn).toHaveAttribute('aria-expanded', 'false');

    await page.goto('/marketplace?assetClass=car');
    await expect(page.locator('#mk-desktop-filters')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Filters', exact: true })).toHaveAttribute('aria-expanded', 'true');
  });

  test('zero-count category empty state names the category and offers a one-click reset', async ({ page }) => {
    // Every asset class now has live demo supply, so the zero-result state is
    // exercised with a class + segment combination that has no matching seller.
    await page.goto('/marketplace?assetClass=equipment&sellerType=independent');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    await expect(page.getByRole('heading', { name: 'No Equipment listings match those filters' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/browse all vehicle types/i).first()).toBeVisible();

    await page.getByRole('button', { name: 'Browse all vehicle types' }).click();
    await expect(page).not.toHaveURL(/assetClass=/);
    await expect(page.locator('.mk-card').first()).toBeVisible({ timeout: 15_000 });
  });

  test('card carousel has no interactive elements nested in links, clickable dots and image fade', async ({ page }) => {
    const svg = (color: string) =>
      `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240"><rect width="400" height="240" fill="${color}"/></svg>`)}`;
    const decorate = (listing: any) => {
      if (!listing) return;
      listing.images = [svg('#0f766e'), svg('#1d4ed8')];
      listing.mainImage = listing.images[0];
    };
    await page.route('**/public/marketplace/listings?*', async (route) => {
      const response = await route.fetch();
      const json = await response.json().catch(() => null);
      if (json?.rows?.length) decorate(json.rows[0]);
      await route.fulfill({ response, json });
    });
    await page.route('**/public/marketplace/segments?*', async (route) => {
      const response = await route.fetch();
      const json = await response.json().catch(() => null);
      if (Array.isArray(json) && json[0]?.listings?.length) decorate(json[0].listings[0]);
      await route.fulfill({ response, json });
    });

    await page.goto('/marketplace');
    await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible();
    await dismissCookies(page);
    const card = page.locator('.mk-card').first();
    await expect(card).toBeVisible({ timeout: 20_000 });

    // Markup validity: links never contain buttons.
    await expect(card.locator('a button')).toHaveCount(0);
    await expect(card.locator('a').first()).toHaveAttribute('aria-label', /^View /);

    const dots = card.locator('button[aria-label^="Show photo"]');
    await expect(dots).toHaveCount(2);
    await expect(dots.nth(0)).toHaveAttribute('aria-current', 'true');
    const img = card.locator('img').first();
    const before = await img.getAttribute('src');
    expect(before).toBeTruthy();

    await dots.nth(1).click();
    await expect(dots.nth(1)).toHaveAttribute('aria-current', 'true');
    await expect(dots.nth(0)).not.toHaveAttribute('aria-current', 'true');
    const after = await card.locator('img').first().getAttribute('src');
    expect(after).not.toBe(before);
    await expect(page).toHaveURL(/\/marketplace$/);

    // Prev/next controls are siblings of the link (not nested inside it).
    await card.getByRole('button', { name: 'Previous photo' }).click();
    await expect(dots.nth(0)).toHaveAttribute('aria-current', 'true');
  });
});
