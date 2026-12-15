import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 120_000 });

test.describe('Privacy operations page', () => {
  test('renders the DSAR queue and retention preview', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/privacy');

    await expect(page.getByRole('heading', { name: /Privacy and data requests/i })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: /Request queue/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Retention preview/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Run retention dry-run/i })).toBeVisible();
    await expect(page.getByRole('heading', { name: /Owner sign-off for destructive deletion/i })).toBeVisible();
    await expect(page.getByTestId('retention-confirmation')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
