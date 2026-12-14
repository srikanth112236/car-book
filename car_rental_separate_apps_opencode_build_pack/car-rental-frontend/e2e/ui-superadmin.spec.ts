import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

const PLATFORM_PAGES = [
  '/superadmin/dashboard',
  '/superadmin/tenants',
  '/superadmin/plans',
  '/superadmin/subscriptions-roster',
  '/superadmin/team',
  '/superadmin/audit-logs',
  '/superadmin/system-health',
  '/superadmin/branding',
  '/superadmin/support-tickets',
];

test.describe.configure({ timeout: 120_000 });

test.describe('Platform console · superadmin', () => {
  test('platform superadmin can open the platform pages', async ({ page }) => {
    await staffLogin(page, 'platform');
    for (const path of PLATFORM_PAGES) {
      await staffGoto(page, 'platform', path);
      if (!(await page.locator('main').isVisible().catch(() => false))) {
        await staffLogin(page, 'platform');
        await staffGoto(page, 'platform', path);
      }
      await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('body')).not.toContainText('You do not have access to this page', { timeout: 15_000 });
      expect(new URL(page.url()).pathname).toBe(path);
    }
  });

  test('superadmin sees the demo tenant and platform data', async ({ page }) => {
    await staffLogin(page, 'platform');
    await staffGoto(page, 'platform', '/superadmin/tenants');
    await expect(page.locator('main')).toContainText('Demo City Rentals', { timeout: 30_000 });
    await expect(page.locator('main')).toContainText('demo@gmail.com', { timeout: 15_000 });
  });
});
