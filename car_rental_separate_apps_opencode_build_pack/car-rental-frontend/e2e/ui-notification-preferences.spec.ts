import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, loginAs } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 180_000 });

test.describe('Notification preferences UI', () => {
  test('staff profile renders the channel/category matrix and saves quiet hours', async ({
    page,
    request,
  }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/profile?tab=admin_notify');

    await expect(page.getByTestId('notification-preferences-matrix')).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId('pref-channel-email')).toBeVisible();
    await expect(page.getByTestId('pref-channel-push')).toBeVisible();
    await expect(page.getByTestId('pref-category-booking-email')).toBeVisible();
    await expect(page.getByTestId('pref-category-crm-email')).toBeVisible();
    await expect(page.getByTestId('pref-quiet-enabled')).toBeVisible();

    await page.getByTestId('pref-quiet-enabled').check();
    await page.getByRole('button', { name: 'Save Notification Preferences' }).click();
    await expect(page.getByText('Staff profile and notification preferences saved')).toBeVisible({
      timeout: 15_000,
    });

    const staff = await loginAs(request, 'tenant');
    const after = await apiGet(request, staff.token, '/notification-preferences');
    expect(after.status).toBe(200);
    expect(after.body?.preferences?.quietHours?.enabled).toBe(true);

    // Restore quiet hours off so later suites are unaffected.
    const restored = await apiPatch(request, staff.token, '/notification-preferences', {
      preferences: { quietHours: { enabled: false } },
    });
    expect(restored.status).toBe(200);
  });
});
