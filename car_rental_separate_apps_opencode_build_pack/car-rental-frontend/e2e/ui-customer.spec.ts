import { test, expect } from '@playwright/test';
import { customerLogin } from './helpers/ui';

const PORTAL_PAGES = [
  '/customer/dashboard',
  '/customer/bookings',
  '/customer/quote',
  '/customer/invoices',
  '/customer/payments',
  '/customer/rewards',
  '/customer/referrals',
  '/customer/offers',
  '/customer/reviews',
  '/customer/profile',
  '/customer/contracts',
  '/customer/subscriptions',
];

test.describe('Customer portal', () => {
  test('customer can sign in, open portal pages and remains isolated', async ({ page }) => {
    await customerLogin(page);
    await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
    for (const path of PORTAL_PAGES) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
      await expect(page.locator('body')).not.toContainText('You do not have access to this page', { timeout: 15_000 });
      expect(new URL(page.url()).pathname).toBe(path);
    }

    const state = await page.evaluate(() => ({
      customer: Boolean(localStorage.getItem('wh-customer-identity')),
      staff: Boolean(sessionStorage.getItem('wh-staff-session')),
    }));
    expect(state.customer).toBe(true);
    expect(state.staff).toBe(false);

    await page.goto('/admin/dashboard', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    expect(new URL(page.url()).pathname).not.toBe('/admin/dashboard');
  });
});
