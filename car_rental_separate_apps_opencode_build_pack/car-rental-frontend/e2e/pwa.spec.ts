import { test, expect } from '@playwright/test';

/**
 * Phase 1 (mobile/PWA): installability metadata and the offline app shell.
 * Runs against the production preview server (playwright.config webServer).
 */
test.describe('PWA · installable shell', () => {
  test('manifest exposes PNG icons and apple meta is present', async ({ page, request }) => {
    await page.goto('/');
    const manifest = await (await request.get('/manifest.webmanifest')).json();
    const iconSrcs = (manifest.icons ?? []).map((icon: any) => icon.src);
    expect(iconSrcs).toContain('/icons/icon-192.png');
    expect(iconSrcs).toContain('/icons/icon-512.png');
    expect(iconSrcs.some((src: string) => src.includes('maskable'))).toBe(true);
    expect(manifest.display).toBe('standalone');

    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/icons/apple-touch-180.png');
    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#f7f4ee');

    for (const icon of ['/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-512.png', '/icons/apple-touch-180.png']) {
      const res = await request.get(icon);
      expect(res.status(), icon).toBe(200);
      expect(res.headers()['content-type'], icon).toContain('image/png');
    }
  });

  test('app shell is served offline after the service worker controls the page', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    // First load may be uncontrolled; reload so the activated worker controls it.
    await page.reload();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    });

    await context.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    // Cached index.html must render the SPA root instead of the bare offline text.
    await expect(page.locator('#root')).toBeAttached({ timeout: 20_000 });
    await expect(page.locator('body')).not.toHaveText(/^\s*Offline\s*$/, { timeout: 20_000 });
    await context.setOffline(false);
  });
});
