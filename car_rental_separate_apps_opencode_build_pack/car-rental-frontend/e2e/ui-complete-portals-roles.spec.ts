import { test, expect, type Page } from '@playwright/test';
import { customerLogin, staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 900_000 });

const FATAL =
  /Something went wrong|You do not have access to this page|Failed to fetch dynamically imported module|ChunkLoadError/i;

const CUSTOMER_ROUTES = [
  '/customer/dashboard',
  '/customer/book',
  '/customer/bookings',
  '/customer/subscriptions',
  '/customer/contracts',
  '/customer/handover',
  '/customer/payments',
  '/customer/invoices',
  '/customer/rewards',
  '/customer/referrals',
  '/customer/offers',
  '/customer/reviews',
  '/customer/profile',
  '/customer/support',
  '/customer/privacy',
  '/customer/payment-methods',
  '/customer/quote',
];

const DRIVER_ROUTES = [
  '/driver/duty',
  '/driver/bookings',
  '/driver/dispatch',
  '/driver/availability',
  '/driver/trips',
  '/driver/payroll',
  '/driver/profile',
  '/driver/notifications',
];

const SALES_ROUTES = [
  '/sales/dashboard',
  '/sales/leads',
  '/sales/pipeline',
  '/sales/bookings',
  '/sales/quotes',
  '/sales/quotes/new',
  '/sales/followups',
  '/sales/customers',
  '/sales/packages',
  '/sales/vehicles',
  '/sales/drivers',
  '/sales/availability',
  '/sales/dispatch',
  '/sales/profile',
];

const PARTNER_ROUTES = [
  '/partner/dashboard',
  '/partner/referrals',
  '/partner/tenants',
  '/partner/payouts',
  '/partner/statement',
  '/partner/analytics',
];

const SUPPORT_ROUTES = ['/support/workspace', '/support/diagnostics', '/support/analytics'];

async function crawl(
  page: Page,
  role: 'tenant' | 'driver' | 'sales' | 'partner' | 'support',
  routes: string[],
) {
  const failures: string[] = [];
  for (const route of routes) {
    await staffGoto(page, role, route);
    if (!(await page.locator('main').isVisible().catch(() => false))) {
      await staffLogin(page, role);
      await staffGoto(page, role, route);
    }
    const body = await page.locator('body').innerText().catch(() => '');
    const path = new URL(page.url()).pathname;
    if (!(await page.locator('main').isVisible().catch(() => false))) {
      failures.push(`${route}: main not visible (at ${path})`);
      continue;
    }
    if (FATAL.test(body)) {
      failures.push(`${route}: fatal/access text found`);
      continue;
    }
    if (path !== route) failures.push(`${route}: landed on ${path}`);
  }
  expect(failures, failures.join('\n')).toEqual([]);
}

test.describe('Complete browser crawl · customer, driver, sales, partner and support consoles', () => {
  test('customer portal routes render for a signed-in customer', async ({ page }) => {
    test.setTimeout(600_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await customerLogin(page);
    const failures: string[] = [];
    for (const route of CUSTOMER_ROUTES) {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      if (await page.locator('#portal-email').isVisible().catch(() => false)) {
        await customerLogin(page);
        await page.goto(route, { waitUntil: 'domcontentloaded' });
      }
      await page
        .locator('main')
        .waitFor({ state: 'visible', timeout: 15_000 })
        .catch(() => {});
      await page.waitForTimeout(500);
      const body = await page.locator('body').innerText().catch(() => '');
      const path = new URL(page.url()).pathname;
      if (!(await page.locator('main').isVisible().catch(() => false))) {
        failures.push(`${route}: main not visible (at ${path})`);
        continue;
      }
      if (FATAL.test(body)) {
        failures.push(`${route}: fatal/access text found`);
        continue;
      }
      if (path !== route) failures.push(`${route}: landed on ${path}`);
    }
    expect(failures, failures.join('\n')).toEqual([]);
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });

  test('driver portal routes render for the driver role', async ({ page }) => {
    test.setTimeout(600_000);
    await staffLogin(page, 'driver');
    await crawl(page, 'driver', DRIVER_ROUTES);
  });

  test('sales portal routes render for the sales role', async ({ page }) => {
    test.setTimeout(600_000);
    await staffLogin(page, 'sales');
    await crawl(page, 'sales', SALES_ROUTES);
  });

  test('partner portal routes render for the partner role', async ({ page }) => {
    test.setTimeout(600_000);
    await staffLogin(page, 'partner');
    await crawl(page, 'partner', PARTNER_ROUTES);
  });

  test('support workspace routes render for support engineer', async ({ page }) => {
    test.setTimeout(600_000);
    await staffLogin(page, 'support');
    await crawl(page, 'support', SUPPORT_ROUTES);
  });
});
