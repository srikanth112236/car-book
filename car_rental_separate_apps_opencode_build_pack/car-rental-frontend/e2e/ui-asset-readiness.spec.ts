import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 120_000 });

test.describe('Asset class readiness UI', () => {
  test('shows readiness summary and per-class setup state', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/asset-classes');

    await expect(page.getByRole('heading', { name: /Asset classes/i })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Setup readiness')).toBeVisible();
    await expect(page.getByText(/Ready|% set up/).first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');

    await staffGoto(page, 'tenant', '/admin');
    await expect(page.getByText('Asset class readiness')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/\d+ of \d+ classes ready/)).toBeVisible();
  });
});
