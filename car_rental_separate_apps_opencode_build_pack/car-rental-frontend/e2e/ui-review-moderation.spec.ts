import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 120_000 });

test.describe('Review moderation page', () => {
  test('renders the moderation queue and filters', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/reviews');

    await expect(page.getByRole('heading', { name: /Review moderation/i })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: /Queue/i })).toBeVisible();
    await expect(page.getByText(/review\(s\)/i)).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
