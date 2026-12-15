import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 120_000 });

test.describe('Telematics console', () => {
  test('renders live positions, trackers and remote engine control history', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/telematics');

    await expect(page.getByRole('heading', { name: /Trackers and live operations/i })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole('heading', { name: /Where vehicles are now/i })).toBeVisible();
    await expect(page.getByTestId('telematics-commands')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
