import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, loginAs } from './helpers';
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

  test('superadmin edits and clears tenant feature and limit overrides in Tenant 360', async ({ page, request }) => {
    const tenantId = 'comp_demo_seed01';
    const platform = await loginAs(request, 'platform');
    await staffLogin(page, 'platform');
    await staffGoto(page, 'platform', `/superadmin/tenants/${tenantId}/360`);
    await expect(page.locator('main')).toContainText('Plan & entitlements', { timeout: 25_000 });

    const featureSelect = page.getByLabel('Override for SSO / enterprise identity');
    const limitInput = page.getByLabel('Limit override for Vehicles');
    await expect(featureSelect).toBeVisible({ timeout: 20_000 });
    await expect(limitInput).toBeVisible();

    try {
      await featureSelect.selectOption('on');
      await limitInput.fill('19');
      await Promise.all([
        page.waitForResponse((response) =>
          response.url().includes(`/superadmin/tenants/${tenantId}/entitlements`)
          && response.request().method() === 'PATCH'),
        page.getByRole('button', { name: 'Save entitlements' }).click(),
      ]);
      await expect(featureSelect).toHaveValue('on', { timeout: 15_000 });
      await expect(limitInput).toHaveValue('19');
      const saved = await apiGet(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`);
      expect(saved.body?.overrides?.features?.sso).toBe(true);
      expect(saved.body?.overrides?.limits?.vehicles).toBe(19);
      expect(saved.body?.limits?.maxVehicles).toBe(19);

      await featureSelect.selectOption('inherit');
      await limitInput.fill('');
      await Promise.all([
        page.waitForResponse((response) =>
          response.url().includes(`/superadmin/tenants/${tenantId}/entitlements`)
          && response.request().method() === 'PATCH'),
        page.getByRole('button', { name: 'Save entitlements' }).click(),
      ]);
      await expect(featureSelect).toHaveValue('inherit', { timeout: 15_000 });
      await expect(limitInput).toHaveValue('');
      const cleared = await apiGet(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`);
      expect(cleared.body?.overrides?.features?.sso).toBeUndefined();
      expect(cleared.body?.overrides?.limits?.vehicles).toBeUndefined();
      expect(cleared.body?.limits?.maxVehicles).toBe(cleared.body?.planLimits?.maxVehicles);
    } finally {
      await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        featureOverrides: { sso: null },
        limitOverrides: { vehicles: null },
      }).catch(() => undefined);
    }
  });
});
