import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 120_000 });

test.describe('Messaging and push consoles', () => {
  test('tenant admin sees channel credentials, receipts and device push controls', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/messaging');

    await expect(page.getByRole('heading', { name: /Messaging and delivery/i })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId('messaging-email')).toBeVisible();
    await expect(page.getByTestId('messaging-sms')).toBeVisible();
    await expect(page.getByTestId('messaging-whatsapp')).toBeVisible();
    await expect(page.getByTestId('messaging-receipts')).toBeVisible();
    await expect(page.getByTestId('messaging-push')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });

  test('superadmin sees Web Push VAPID readiness', async ({ page }) => {
    await staffLogin(page, 'platform');
    await staffGoto(page, 'platform', '/superadmin/messaging');

    await expect(page.getByTestId('superadmin-messaging-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: /Web Push VAPID keys/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Generate \/ rotate keys/i })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
