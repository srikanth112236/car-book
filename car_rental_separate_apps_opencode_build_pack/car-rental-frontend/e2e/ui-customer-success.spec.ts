import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 120_000 });

test.describe('Customer success page', () => {
  test('renders health bands, queue and campaign controls', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/customers/success');

    await expect(page.getByRole('heading', { name: /Customer success/i })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Customer health queue/i)).toBeVisible();
    await expect(page.getByText('Healthy').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Recompute now/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Lifecycle campaign/i })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
