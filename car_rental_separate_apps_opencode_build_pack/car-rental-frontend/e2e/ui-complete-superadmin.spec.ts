import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 900_000 });

const SUPERADMIN_ROUTES = [
  '/superadmin/dashboard',
  '/superadmin/tenants',
  '/superadmin/plans',
  '/superadmin/cost-governance',
  '/superadmin/subscriptions-roster',
  '/superadmin/payouts-settlements',
  '/superadmin/broadcast-offers',
  '/superadmin/notification-templates',
  '/superadmin/notification-ops',
  '/superadmin/fx',
  '/superadmin/messaging',
  '/superadmin/branding',
  '/superadmin/audit-logs',
  '/superadmin/system-health',
  '/superadmin/team',
  '/superadmin/commissions',
  '/superadmin/support-tickets',
  '/superadmin/knowledge-base',
  '/superadmin/catalogue',
  '/superadmin/governance',
  '/superadmin/billing-operations',
  '/superadmin/enterprise-contracts',
  '/superadmin/dlt-templates',
];

const FATAL =
  /Something went wrong|You do not have access to this page|Failed to fetch dynamically imported module|ChunkLoadError/i;

test.describe('Complete browser crawl · SuperAdmin console', () => {
  test('every platform route renders for SuperAdmin', async ({ page }) => {
    test.setTimeout(900_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await staffLogin(page, 'platform');
    const failures: string[] = [];
    for (const route of SUPERADMIN_ROUTES) {
      await staffGoto(page, 'platform', route);
      if (!(await page.locator('main').isVisible().catch(() => false))) {
        await staffLogin(page, 'platform');
        await staffGoto(page, 'platform', route);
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
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toEqual([]);
  });
});
