import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

/**
 * Phase 2 (mobile/driver app): the driver shell is installable as its own PWA
 * and stays usable offline (the duty console is the offline-first entry).
 */
test.describe('Driver PWA · installable offline shell', () => {
  test('driver area advertises the driver manifest', async ({ page }) => {
    await staffLogin(page, 'driver');
    await staffGoto(page, 'driver', '/driver/duty');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest-driver.webmanifest');
    const manifest = await (await page.request.get('/manifest-driver.webmanifest')).json();
    expect(manifest.start_url).toBe('/driver/duty');
    expect(manifest.display).toBe('standalone');
    expect((manifest.icons ?? []).map((icon: any) => icon.src)).toContain('/icons/icon-192.png');
  });

  test('driver duty console renders offline from the cached shell', async ({ page, context }) => {
    await staffLogin(page, 'driver');
    await staffGoto(page, 'driver', '/driver/duty');
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });

    await context.setOffline(true);
    await page.goto('/driver/duty', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#root')).toBeAttached({ timeout: 20_000 });
    await expect(page.locator('body')).not.toHaveText(/^\s*Offline\s*$/, { timeout: 20_000 });
    await context.setOffline(false);
  });
});
