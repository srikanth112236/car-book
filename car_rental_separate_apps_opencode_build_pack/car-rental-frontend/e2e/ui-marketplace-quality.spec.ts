import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { API_BASE, COMPANY_ID, apiGet } from './helpers';

/**
 * Phase 10 — continuous quality gate browser contracts.
 * Guards responsive overflow, accessibility basics, the no-native-controls
 * rule on public marketplace surfaces, and runtime health/storefront probes.
 */
test.describe.configure({ timeout: 240_000 });

async function expectNoOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `${label} horizontal overflow`).toBeLessThanOrEqual(1);
}

async function expectAccessibleBasics(page: Page, label: string) {
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator('h1').first()).toBeVisible();
  const unnamedButtons = await page.locator('main button').evaluateAll((buttons) =>
    buttons.filter((button) => {
      const text = (button.textContent || '').trim();
      const aria = button.getAttribute('aria-label');
      const title = button.getAttribute('title');
      const labelledBy = button.getAttribute('aria-labelledby');
      return !text && !aria && !title && !labelledBy;
    }).length,
  );
  expect(unnamedButtons, `${label} unnamed buttons in main`).toBe(0);
  const missingAlt = await page.locator('main img:not([alt])').count();
  expect(missingAlt, `${label} images without alt`).toBe(0);
}

async function liveListingId(request: APIRequestContext): Promise<string> {
  const list = await apiGet(request, undefined, `/public/marketplace/listings?companyId=${COMPANY_ID}`);
  expect(list.status).toBe(200);
  expect(list.body.rows.length).toBeGreaterThan(0);
  return list.body.rows[0]._id;
}

test.describe('Phase 10 marketplace continuous quality gate', () => {
  test('public marketplace search and detail pass responsive + accessibility basics at mobile, tablet and desktop', async ({ page, request }) => {
    const listingId = await liveListingId(request);
    const viewports = [
      { label: 'mobile', width: 390, height: 844 },
      { label: 'tablet', width: 820, height: 1180 },
      { label: 'desktop', width: 1440, height: 900 },
    ];
    for (const viewport of viewports) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto('/marketplace', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: /rent from verified partners/i })).toBeVisible({ timeout: 20_000 });
      await expectNoOverflow(page, `${viewport.label} marketplace`);
      await expectAccessibleBasics(page, `${viewport.label} marketplace`);
      await expect(page.locator('.mk-root select')).toHaveCount(0);
      await expect(page.locator('.mk-root input[type="date"], .mk-root input[type="datetime-local"]')).toHaveCount(0);

      await page.goto(`/marketplace/${listingId}`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 25_000 });
      await expectNoOverflow(page, `${viewport.label} listing detail`);
      await expectAccessibleBasics(page, `${viewport.label} listing detail`);
      await expect(page.locator('.mk-root select')).toHaveCount(0);
      await expect(page.locator('.mk-root input[type="date"], .mk-root input[type="datetime-local"]')).toHaveCount(0);
    }
  });

  test('public review and dispute pages use marketplace segmented controls, not native selects', async ({ page }) => {
    for (const { path, heading, group } of [
      { path: '/marketplace/review', heading: /review your rental/i, group: 'Rating' },
      { path: '/marketplace/dispute', heading: /report a problem/i, group: 'Issue type' },
    ]) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: heading })).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('form select')).toHaveCount(0);
      await expect(page.locator('form input[type="date"]')).toHaveCount(0);
      const control = page.getByRole('group', { name: group });
      await expect(control).toBeVisible();
      await expect(control.getByRole('button').first()).toHaveAttribute('aria-pressed', /true|false/);
      await expectNoOverflow(page, `${path} form`);
      await expectAccessibleBasics(page, path);
    }
  });

  test('runtime quality probes: health, readiness, metrics, storefront projection and sitemap', async ({ request }) => {
    const live = await request.get(`${API_BASE}/health`);
    expect(live.status()).toBe(200);

    const ready = await request.get(`${API_BASE}/health/ready`);
    expect(ready.status()).toBe(200);
    const readyBody = await ready.json();
    expect(readyBody.ready).toBe(true);
    expect(readyBody.checks?.mongo?.ok).toBe(true);

    const metrics = await request.get(`${API_BASE}/health/metrics`);
    expect(metrics.status()).toBe(200);
    const metricsText = await metrics.text();
    expect(metricsText).toContain('car_rental_http_requests_total');
    expect(metricsText).toContain('car_rental_http_request_duration_ms');

    const storefront = await request.get(`${API_BASE}/public/marketplace/storefront/demo-city-rentals`);
    expect(storefront.status()).toBe(200);
    const storefrontBody = await storefront.json();
    expect(storefrontBody.slug).toBe('demo-city-rentals');
    expect(storefrontBody.marketplace.liveListings).toBeGreaterThan(0);
    expect(storefrontBody.seo.canonicalPath).toBe('/t/demo-city-rentals/marketplace');
    expect(JSON.stringify(storefrontBody)).not.toMatch(/paymentSettings|secretKey|integrations/);

    const sitemap = await request.get(`${API_BASE}/public/marketplace/sitemap.xml`);
    expect(sitemap.status()).toBe(200);
    const xml = await sitemap.text();
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml).toContain('/t/demo-city-rentals/marketplace</loc>');
    expect(xml).toContain('/marketplace/rides/');
  });
});
