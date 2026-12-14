import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';
import type { Role } from './helpers';

async function assertPage(page: any, role: Exclude<Role, 'customer'>, path: string) {
  await staffGoto(page, role, path);
  await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('body')).not.toContainText('You do not have access to this page', { timeout: 15_000 });
  await expect(page.locator('body')).not.toContainText('Something went wrong', { timeout: 5_000 });
  expect(new URL(page.url()).pathname).toBe(path);
}

test.describe.configure({ timeout: 120_000 });

test.describe('Role portals', () => {
  test('branch manager can open branch operations pages', async ({ page }) => {
    await staffLogin(page, 'branch');
    for (const path of ['/admin/dashboard', '/admin/bookings', '/admin/customers', '/admin/vehicles', '/admin/drivers']) {
      await assertPage(page, 'branch', path);
    }
  });

  test('dispatcher can open dispatch and fleet pages', async ({ page }) => {
    await staffLogin(page, 'dispatcher');
    for (const path of ['/admin/dashboard', '/admin/dispatch', '/admin/availability', '/admin/drivers']) {
      await assertPage(page, 'dispatcher', path);
    }
  });

  test('driver portal opens its own pages', async ({ page }) => {
    await staffLogin(page, 'driver');
    for (const path of ['/driver/duty', '/driver/bookings', '/driver/dispatch', '/driver/availability', '/driver/trips', '/driver/profile']) {
      await assertPage(page, 'driver', path);
    }
  });

  test('sales portal opens CRM and fleet pages', async ({ page }) => {
    await staffLogin(page, 'sales');
    for (const path of ['/sales/dashboard', '/sales/leads', '/sales/bookings', '/sales/quotes', '/sales/vehicles', '/sales/availability']) {
      await assertPage(page, 'sales', path);
    }
  });

  test('support workspace only shows assigned tickets and live diagnostics', async ({ page }) => {
    await staffLogin(page, 'support');
    await assertPage(page, 'support', '/support/workspace');
    await expect(page.locator('main')).toContainText(/TK-DEMO-1001|Demo tenant onboarding support/i, { timeout: 15_000 });
    await assertPage(page, 'support', '/support/diagnostics');
    await expect(page.locator('main')).not.toContainText('You do not have access to this page');
    await assertPage(page, 'support', '/support/analytics');
    await expect(page.locator('main')).toContainText(/Live|First Response/i, { timeout: 15_000 });
    await assertPage(page, 'support', '/support/workspace');
    // The tenant-session button lives in the ticket 360 detail pane, so open a
    // ticket first; the flow then asks reason + duration via window.prompt.
    await page.getByRole('button', { name: 'Open 360' }).first().click();
    const openSession = page.getByRole('button', { name: /Open tenant session/i });
    await expect(openSession).toBeVisible({ timeout: 15_000 });
    page.on('dialog', async (dialog) => {
      await dialog.accept(/minutes/i.test(dialog.message()) ? '10' : 'Ticket investigation');
    });
    await openSession.click();
    await page.waitForURL(/\/admin\/dashboard/, { timeout: 20_000 });
    await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
  });

  test('partner portal opens dashboard, payouts and analytics', async ({ page }) => {
    await staffLogin(page, 'partner');
    for (const path of ['/partner/dashboard', '/partner/payouts', '/partner/analytics']) {
      await assertPage(page, 'partner', path);
    }
  });

  test('platform billing manager can open finance pages', async ({ page }) => {
    await staffLogin(page, 'billing');
    for (const path of ['/superadmin/payouts-settlements', '/superadmin/commissions']) {
      await assertPage(page, 'billing', path);
    }
  });
});
