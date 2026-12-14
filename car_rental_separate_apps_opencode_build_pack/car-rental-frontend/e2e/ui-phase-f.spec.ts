import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 120_000 });

test.describe('Phase F admin surfaces', () => {
  test('platform cost governance renders tenant usage and alerts', async ({ page }) => {
    await staffLogin(page, 'platform');
    await staffGoto(page, 'platform', '/superadmin/cost-governance');
    await expect(page.getByRole('heading', { name: /Cost governance/i })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: /Tenant usage/i })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });

  test('tenant accounting export renders period controls and preview', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/accounting-export');
    await expect(page.getByRole('heading', { name: /Accounting export/i })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: /Build export/i })).toBeVisible();
    await page.getByRole('button', { name: /Build export/i }).click();
    await expect(page.getByText(/Export preview/i)).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
