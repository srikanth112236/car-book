import { test, expect } from '@playwright/test';
import { customerLogin, staffLogin } from './helpers/ui';

test.describe('Customer portal logout isolation', () => {
  test('signing out of the customer portal clears the shared session and allows staff sign-in', async ({ page }) => {
    await customerLogin(page);
    await expect(page).toHaveURL(/\/customer\/dashboard/);

    const welcome = page.getByRole('dialog', { name: 'Welcome Guide' });
    const closeWelcome = welcome.getByRole('button', { name: 'Close dialog' });
    if (await closeWelcome.isVisible({ timeout: 2000 }).catch(() => false)) {
      await closeWelcome.click();
      await expect(welcome).toBeHidden();
    }

    const logout = page.waitForResponse(
      (res) => res.url().includes('/api/v1/auth/logout') && res.request().method() === 'POST',
    );
    // The header sign-out lives in the desktop sidebar footer. At phone width
    // the same action is on Profile → “Sign Out of Account Session”.
    const mobile = (page.viewportSize()?.width ?? 1280) < 768;
    if (mobile) {
      await page.goto('/customer/profile', { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: /Sign Out of Account Session/i }).click();
    } else {
      await page.getByTitle('Sign out').click();
    }
    const response = await logout;
    expect([200, 201, 204]).toContain(response.status());
    await expect(page).toHaveURL(/\/customer\/login/);

    const keys = await page.evaluate(() => Object.keys(localStorage));
    expect(keys).not.toContain('wh-staff-user');
    expect(keys).not.toContain('wh-customer-identity');
    expect(keys).not.toContain('wh-portal');

    // The shared refresh cookie must be revoked server-side too.
    const refreshStatus = await page.evaluate(async () => {
      const res = await fetch('http://localhost:4100/api/v1/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      return res.status;
    });
    expect(refreshStatus).toBeGreaterThanOrEqual(400);

    // Staff /login must stay on staff login instead of bouncing to /customer/login.
    await page.goto('/login');
    await expect(page).toHaveURL(/\/login$/);
    await staffLogin(page, 'tenant');
    await expect(page).toHaveURL(/\/admin\/dashboard/);
  });
});
