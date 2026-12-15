import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 1_200_000 });

const ADMIN_ROUTES = [
  '/admin/dashboard',
  '/admin/command-center',
  '/admin/control-center',
  '/admin/entitlements',
  '/admin/integrations',
  '/admin/messaging',
  '/admin/meta',
  '/admin/audit-logs',
  '/admin/owner-dashboard',
  '/admin/profile',
  '/admin/team',
  '/admin/roles',
  '/admin/leads',
  '/admin/leads/pipeline',
  '/admin/leads/assign',
  '/admin/followups',
  '/admin/customers',
  '/admin/reviews',
  '/admin/customers/success',
  '/admin/bookings',
  '/admin/bookings/new',
  '/admin/bookings/automation',
  '/admin/handover',
  '/admin/offline-queue',
  '/admin/quotes',
  '/admin/quotes/new',
  '/admin/packages',
  '/admin/calendar',
  '/admin/availability',
  '/admin/dispatch',
  '/admin/relay',
  '/admin/ai-optimizer',
  '/admin/asset-classes',
  '/admin/telematics',
  '/admin/allocations',
  '/admin/vehicles',
  '/admin/categories',
  '/admin/rate-cards',
  '/admin/project-sites',
  '/admin/fleet-ops',
  '/admin/compliance',
  '/admin/features',
  '/admin/documents',
  '/admin/drivers',
  '/admin/finance',
  '/admin/finance/revenue',
  '/admin/finance/payroll',
  '/admin/accounting-export',
  '/admin/finance/expenses',
  '/admin/website/blog',
  '/admin/website/pricing',
  '/admin/website/newsletter',
  '/admin/website/caas',
  '/admin/finance/reminders',
  '/admin/payments',
  '/admin/reconciliation',
  '/admin/gst',
  '/admin/invoices',
  '/admin/discounts',
  '/admin/offers',
  '/admin/rewards',
  '/admin/referrals',
  '/admin/reports',
  '/admin/reports/360',
  '/admin/saas-billing',
  '/admin/settings',
  '/admin/branches',
  '/admin/feature-flags',
  '/admin/approvals',
  '/admin/account',
  '/admin/privacy',
  '/admin/outbox',
  '/admin/pilot-uat',
  '/admin/notifications',
  '/admin/notification-templates',
  '/admin/notification-ops',
  '/admin/subscriptions',
  '/admin/subscriptions/plans',
  '/admin/subscriptions/assign',
  '/admin/subscriptions/verify',
  '/admin/contract-manager',
  '/admin/contracts',
  '/admin/driver-console',
  '/admin/fleet',
  '/admin/payments-ledger',
  '/admin/tenant-support',
  '/admin/vendor-payouts',
  '/admin/platform-offers',
  '/admin/saas-invoices',
  '/admin/promotions',
  '/admin/data-export',
];

const FATAL =
  /Something went wrong|You do not have access to this page|Failed to fetch dynamically imported module|ChunkLoadError/i;

test.describe('Complete browser crawl · tenant admin console', () => {
  test('every static admin route renders for the tenant owner without an error boundary', async ({ page }) => {
    test.setTimeout(1_200_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await staffLogin(page, 'tenant');
    const failures: string[] = [];
    for (const route of ADMIN_ROUTES) {
      await staffGoto(page, 'tenant', route);
      const mainVisible = await page.locator('main').isVisible().catch(() => false);
      if (!mainVisible) {
        await staffLogin(page, 'tenant');
        await staffGoto(page, 'tenant', route);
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
