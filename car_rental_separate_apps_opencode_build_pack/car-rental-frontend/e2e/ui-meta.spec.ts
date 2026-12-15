import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 120_000 });

test.describe('Meta lead ads console', () => {
  test('tenant admin sees OAuth connect, page/form mapping and lead events', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/meta');

    await expect(page.getByTestId('admin-meta-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: /Meta lead ads/i })).toBeVisible();
    await expect(page.getByTestId('meta-connect-oauth')).toBeVisible();
    await expect(page.getByTestId('meta-manual-save')).toBeVisible();
    await expect(page.getByTestId('meta-lead-events')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Facebook OAuth connection/i })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
