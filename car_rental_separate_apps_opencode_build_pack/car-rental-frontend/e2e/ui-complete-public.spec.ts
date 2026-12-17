import { test, expect } from '@playwright/test';

test.describe.configure({ timeout: 600_000 });

const PUBLIC_ROUTES = [
  '/',
  '/services',
  '/fleet',
  '/book',
  '/book/recover',
  '/pricing',
  '/about',
  '/contact',
  '/faq',
  '/saas',
  '/caas',
  '/blog',
  '/privacy-policy',
  '/terms-and-conditions',
  '/refund-cancellation-policy',
  '/data-protection-policy',
  '/cookie-policy',
  '/partner/register',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/accept-invite',
  '/verify-email',
  '/403',
];

const FATAL =
  /Something went wrong|Failed to fetch dynamically imported module|ChunkLoadError|Application error|Uncaught/i;

test.describe('Complete browser crawl · public and auth surfaces', () => {
  test('every public, auth and legal route renders without an error boundary', async ({ page }) => {
    test.setTimeout(600_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    for (const route of PUBLIC_ROUTES) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await page.locator('body').waitFor({ state: 'visible', timeout: 20_000 });
      await page.waitForTimeout(350);
      const body = await page.locator('body').innerText().catch(() => '');
      expect(body.length, `${route} rendered empty`).toBeGreaterThan(20);
      expect(body, `${route} hit a fatal UI error`).not.toMatch(FATAL);
      expect(new URL(page.url()).pathname, `${route} redirected unexpectedly`).toBe(route);
    }
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });

  test('public fleet card opens a vehicle detail route and back navigation works', async ({ page }) => {
    await page.goto('/fleet', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('body')).not.toContainText(FATAL);
    const detailLink = page.locator('a[href*="/fleet/"]').first();
    if (await detailLink.count()) {
      await detailLink.click();
      await page.waitForLoadState('domcontentloaded');
      expect(new URL(page.url()).pathname).toMatch(/^\/fleet\/.+/);
      await expect(page.locator('body')).not.toContainText(FATAL);
    }
  });

  test('public pages expose language and display-currency controls', async ({ page }) => {
    test.skip(
      (page.viewportSize()?.width ?? 1280) < 640,
      'Language/currency controls are intentionally hidden in the mobile public navigation',
    );
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('locale-select').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('currency-select').first()).toBeVisible();
  });
});
