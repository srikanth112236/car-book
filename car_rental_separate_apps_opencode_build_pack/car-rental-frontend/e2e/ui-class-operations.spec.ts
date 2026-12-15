import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 120_000 });

test.describe('Class operations report UI', () => {
  test('asset class report shows meter and operations columns', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/reports/asset-class-utilization');

    await expect(
      page.getByRole('heading', { name: /Asset class operations report/i }),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Active bookings').first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Meter').first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
