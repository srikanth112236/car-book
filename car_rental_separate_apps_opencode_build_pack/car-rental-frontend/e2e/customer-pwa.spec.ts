import { test, expect } from '@playwright/test';
import { customerLogin } from './helpers/ui';

/**
 * Phase 3 (mobile/customer app): the customer portal is installable as its own
 * PWA, stays usable offline, and the mobile booking page renders.
 */
test.describe('Customer PWA · installable offline shell', () => {
  test('customer area advertises the customer manifest and the booking page renders', async ({ page }) => {
    await customerLogin(page);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest-customer.webmanifest');
    const manifest = await (await page.request.get('/manifest-customer.webmanifest')).json();
    expect(manifest.start_url).toBe('/customer/dashboard');
    expect(manifest.display).toBe('standalone');
    expect((manifest.icons ?? []).map((icon: any) => icon.src)).toContain('/icons/icon-192.png');

    await page.goto('/customer/book', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('body')).not.toContainText('You do not have access to this page', { timeout: 15_000 });
  });

  test('customer dashboard renders offline from the cached shell', async ({ page, context }) => {
    await customerLogin(page);
    await page.goto('/customer/dashboard', { waitUntil: 'domcontentloaded' });
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });

    await context.setOffline(true);
    await page.goto('/customer/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#root')).toBeAttached({ timeout: 20_000 });
    await expect(page.locator('body')).not.toHaveText(/^\s*Offline\s*$/, { timeout: 20_000 });
    await context.setOffline(false);
  });
});
