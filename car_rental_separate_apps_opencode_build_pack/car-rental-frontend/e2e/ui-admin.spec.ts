import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

const ADMIN_PAGES = [
  '/admin/dashboard',
  '/admin/owner-dashboard',
  '/admin/leads',
  '/admin/customers',
  '/admin/bookings',
  '/admin/vehicles',
  '/admin/rate-cards',
  '/admin/project-sites',
  '/admin/fleet-ops',
  '/admin/finance',
  '/admin/finance/expenses',
  '/admin/reports',
  '/admin/reports/360',
  '/admin/settings',
  '/admin/branches',
  '/admin/pilot-uat',
  '/admin/website/blog',
  '/admin/website/pricing',
  '/admin/website/caas',
  '/admin/website/newsletter',
];

async function gotoPage(page: any, path: string, role: 'tenant' | 'fleet' | 'accountant' = 'tenant') {
  await staffGoto(page, role, path);
  await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('body')).not.toContainText('You do not have access to this page', { timeout: 15_000 });
}

test.describe.configure({ timeout: 90_000 });

test.describe('Admin console · tenant admin', () => {
  test('tenant admin can open all core admin pages', async ({ page }) => {
    await staffLogin(page, 'tenant');
    for (const path of ADMIN_PAGES) {
      await gotoPage(page, path);
      expect(new URL(page.url()).pathname).toBe(path);
    }
  });

  test('branch config drawer opens for tenant admin', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await gotoPage(page, '/admin/branches');
    await page.getByRole('button', { name: 'Config' }).first().click();
    await expect(page.getByText(/Branch configuration/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Identity & Tax').first()).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('pilot UAT page shows technical evidence and role sign-off progress', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await gotoPage(page, '/admin/pilot-uat');
    await expect(page.locator('main')).toContainText(/Pilot UAT/i);
    await expect(page.locator('main')).toContainText(/Technical UAT evidence/i);
    await expect(page.locator('main')).toContainText(/\d+ passed \/ \d+ failed/i);
    await expect(page.locator('main')).toContainText(/Signature progress/i);
    await expect(page.locator('main')).toContainText(/Owner/i);
  });

  test('tenant admin sees real operational data', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await gotoPage(page, '/admin/leads');
    await expect(page.locator('main')).toContainText(/LD-\d+/);

    await gotoPage(page, '/admin/vehicles');
    await expect(page.locator('main')).toContainText(/KA-01|TS09|PILOT/);

    await gotoPage(page, '/admin/website/pricing');
    await expect(page.locator('main')).toContainText('City');
    await expect(page.locator('main')).toContainText('Executive');

    await gotoPage(page, '/admin/website/blog');
    await expect(page.locator('main')).toContainText(/How to choose|journal/i);

    await gotoPage(page, '/admin/website/caas');
    await expect(page.locator('main')).toContainText(/Essential|CaaS/i);
  });

  test('fleet manager is denied finance and settings pages', async ({ page }) => {
    await staffLogin(page, 'fleet');
    await page.goto('/admin/vehicles', { waitUntil: 'load' });
    if (await page.locator('#email').isVisible().catch(() => false)) {
      await staffLogin(page, 'fleet');
      await page.goto('/admin/vehicles', { waitUntil: 'load' });
    }
    await expect(page.locator('main')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('You do not have access to this page');

    for (const path of ['/admin/finance', '/admin/settings']) {
      await page.goto(path, { waitUntil: 'load' });
      if (await page.locator('#email').isVisible().catch(() => false)) {
        await staffLogin(page, 'fleet');
        await page.goto(path, { waitUntil: 'load' });
      }
      await expect(page.locator('body')).toContainText('You do not have access to this page', { timeout: 15_000 });
    }
  });

  test('accountant is denied fleet administration', async ({ page }) => {
    await staffLogin(page, 'accountant');
    await page.goto('/admin/payments', { waitUntil: 'load' });
    if (await page.locator('#email').isVisible().catch(() => false)) {
      await staffLogin(page, 'accountant');
      await page.goto('/admin/payments', { waitUntil: 'load' });
    }
    await expect(page.locator('main')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('You do not have access to this page');

    await page.goto('/admin/vehicles', { waitUntil: 'load' });
    if (await page.locator('#email').isVisible().catch(() => false)) {
      await staffLogin(page, 'accountant');
      await page.goto('/admin/vehicles', { waitUntil: 'load' });
    }
    await expect(page.locator('body')).toContainText('You do not have access to this page', { timeout: 15_000 });
  });

  test('customer cannot enter the admin console', async ({ page }) => {
    await page.goto('/login');
    await page.locator('#email').fill('srikanth@gmail.com');
    await page.locator('#password').fill('VedaCustomer#2026!');
    await page.getByRole('button', { name: /sign in/i }).click();
    await page.waitForTimeout(1500);
    await page.goto('/admin/dashboard', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    expect(new URL(page.url()).pathname).not.toBe('/admin/dashboard');
  });
});
