import fs from 'node:fs';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import {
  COMPANY_ID,
  CREDENTIALS,
  apiGet,
  apiPatch,
  apiPost,
  loginAs,
  randomPhone,
  uniqueToken,
} from './helpers';
import { customerLogin, staffGoto, staffLogin } from './helpers/ui';

/**
 * Option A live multi-role verification.
 *
 * Every role runs in its own BrowserContext (independent cookies, localStorage
 * and refresh cookie), so all roles remain signed in simultaneously while the
 * suite:
 *   1. crawls every allowed and denied static route per role in parallel,
 *   2. executes one connected cross-role workflow through the real UI
 *      (public lead -> owner assignment -> sales visibility -> owner convert ->
 *       fleet vehicle + compliance + driver -> booking agent booking ->
 *       dispatcher assignment -> new driver first login + password change +
 *       shift accept -> accountant payment + invoice -> customer portal sync),
 *   3. verifies API permission fences while every session is still alive.
 */

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:5174';
const ACCESS_DENIED = 'You do not have access to this page';
const FATAL =
  /Something went wrong|Failed to fetch dynamically imported module|ChunkLoadError|Application error|This needs a higher plan/i;
const LOCK_BANNER = /ACCOUNT LOCKED|GRACE PERIOD ELAPSED|Freeze Mode/i;

const PUBLIC_ROUTES = [
  '/', '/services', '/fleet', '/book', '/book/recover', '/pricing', '/about',
  '/contact', '/faq', '/saas', '/caas', '/blog', '/privacy-policy',
  '/terms-and-conditions', '/refund-cancellation-policy', '/data-protection-policy',
  '/cookie-policy', '/partner/register', '/login', '/register', '/forgot-password',
  '/reset-password', '/accept-invite', '/verify-email', '/403',
];

const ADMIN_ROUTES = [
  '/admin/dashboard', '/admin/command-center', '/admin/control-center',
  '/admin/entitlements', '/admin/integrations', '/admin/messaging', '/admin/meta',
  '/admin/audit-logs', '/admin/owner-dashboard', '/admin/profile', '/admin/team',
  '/admin/roles', '/admin/leads', '/admin/leads/pipeline', '/admin/leads/assign',
  '/admin/followups', '/admin/customers', '/admin/reviews', '/admin/customers/success',
  '/admin/bookings', '/admin/bookings/new', '/admin/bookings/automation', '/admin/handover',
  '/admin/offline-queue', '/admin/quotes', '/admin/quotes/new', '/admin/packages',
  '/admin/calendar', '/admin/availability', '/admin/dispatch', '/admin/relay',
  '/admin/ai-optimizer', '/admin/asset-classes', '/admin/telematics', '/admin/allocations',
  '/admin/vehicles', '/admin/categories', '/admin/rate-cards', '/admin/project-sites',
  '/admin/fleet-ops', '/admin/compliance', '/admin/features', '/admin/documents',
  '/admin/drivers', '/admin/finance', '/admin/finance/revenue', '/admin/finance/payroll',
  '/admin/accounting-export', '/admin/finance/expenses', '/admin/website/blog',
  '/admin/website/pricing', '/admin/website/newsletter', '/admin/website/caas',
  '/admin/finance/reminders', '/admin/payments', '/admin/reconciliation', '/admin/gst',
  '/admin/invoices', '/admin/discounts', '/admin/offers', '/admin/rewards',
  '/admin/referrals', '/admin/reports', '/admin/reports/360', '/admin/saas-billing',
  '/admin/settings', '/admin/branches', '/admin/feature-flags', '/admin/approvals',
  '/admin/account', '/admin/privacy', '/admin/outbox', '/admin/pilot-uat',
  '/admin/notifications', '/admin/notification-templates', '/admin/notification-ops',
  '/admin/subscriptions', '/admin/subscriptions/plans', '/admin/subscriptions/assign',
  '/admin/subscriptions/verify', '/admin/contract-manager', '/admin/contracts',
  '/admin/driver-console', '/admin/fleet', '/admin/payments-ledger',
  '/admin/tenant-support', '/admin/vendor-payouts', '/admin/platform-offers',
  '/admin/saas-invoices', '/admin/promotions', '/admin/data-export',
];

const SUPERADMIN_ROUTES = [
  '/superadmin/dashboard', '/superadmin/tenants', '/superadmin/plans',
  '/superadmin/cost-governance', '/superadmin/subscriptions-roster',
  '/superadmin/payouts-settlements', '/superadmin/broadcast-offers',
  '/superadmin/notification-templates', '/superadmin/notification-ops',
  '/superadmin/fx', '/superadmin/messaging', '/superadmin/branding',
  '/superadmin/audit-logs', '/superadmin/system-health', '/superadmin/team',
  '/superadmin/commissions', '/superadmin/support-tickets', '/superadmin/knowledge-base',
  '/superadmin/catalogue', '/superadmin/governance', '/superadmin/billing-operations',
  '/superadmin/enterprise-contracts', '/superadmin/dlt-templates',
];

const CUSTOMER_ROUTES = [
  '/customer/dashboard', '/customer/book', '/customer/bookings',
  '/customer/subscriptions', '/customer/contracts', '/customer/handover',
  '/customer/payments', '/customer/invoices', '/customer/rewards',
  '/customer/referrals', '/customer/offers', '/customer/reviews',
  '/customer/profile', '/customer/support', '/customer/privacy',
  '/customer/payment-methods', '/customer/quote',
];

const DRIVER_ROUTES = [
  '/driver/duty', '/driver/bookings', '/driver/dispatch', '/driver/availability',
  '/driver/trips', '/driver/payroll', '/driver/profile', '/driver/notifications',
];

const SALES_ROUTES = [
  '/sales/dashboard', '/sales/leads', '/sales/pipeline', '/sales/bookings',
  '/sales/quotes', '/sales/quotes/new', '/sales/followups', '/sales/customers',
  '/sales/packages', '/sales/vehicles', '/sales/drivers', '/sales/availability',
  '/sales/dispatch', '/sales/profile',
];

const PARTNER_ROUTES = [
  '/partner/dashboard', '/partner/referrals', '/partner/tenants',
  '/partner/payouts', '/partner/statement', '/partner/analytics',
];
const SUPPORT_ROUTES = ['/support/workspace', '/support/diagnostics', '/support/analytics'];
const BILLING_ROUTES = [
  '/superadmin/payouts-settlements', '/superadmin/commissions',
  '/superadmin/billing-operations', '/superadmin/subscriptions-roster',
];

const ROLE_MATRIX: Record<
  string,
  {
    allowed: string[];
    denied?: string[];
    role:
      | 'tenant' | 'branch' | 'fleet' | 'sales' | 'accountant' | 'booking'
      | 'dispatcher' | 'driver' | 'support' | 'partner' | 'billing' | 'platform';
    redirectTo?: string;
    noLockBanner?: boolean;
  }
> = {
  sales: { allowed: SALES_ROUTES, denied: ['/admin/finance'], redirectTo: '/sales/dashboard', role: 'sales' },
  support: { allowed: SUPPORT_ROUTES, role: 'support', noLockBanner: true },
  partner: { allowed: PARTNER_ROUTES, denied: ['/superadmin/tenants'], role: 'partner', noLockBanner: true },
  billing: { allowed: BILLING_ROUTES, denied: ['/admin/dashboard'], role: 'billing', noLockBanner: true },
  branch: {
    allowed: ['/admin/dashboard', '/admin/bookings', '/admin/customers', '/admin/vehicles', '/admin/drivers'],
    denied: ['/admin/settings', '/admin/roles', '/admin/team'],
    role: 'branch',
  },
  fleet: {
    allowed: ['/admin/dashboard', '/admin/vehicles', '/admin/drivers', '/admin/bookings', '/admin/fleet-ops', '/admin/compliance'],
    denied: ['/admin/finance', '/admin/settings', '/admin/leads', '/admin/payments'],
    role: 'fleet',
  },
  accountant: {
    allowed: ['/admin/dashboard', '/admin/payments', '/admin/invoices', '/admin/finance', '/admin/finance/expenses', '/admin/reports', '/admin/accounting-export'],
    denied: ['/admin/vehicles', '/admin/settings', '/admin/leads'],
    role: 'accountant',
  },
  booking: {
    allowed: ['/admin/dashboard', '/admin/bookings', '/admin/bookings/new', '/admin/quotes', '/admin/quotes/new', '/admin/customers', '/admin/calendar'],
    denied: ['/admin/finance', '/admin/settings', '/admin/leads'],
    role: 'booking',
  },
  dispatcher: {
    allowed: ['/admin/dashboard', '/admin/dispatch', '/admin/availability', '/admin/bookings', '/admin/drivers', '/admin/vehicles', '/admin/fleet-ops'],
    denied: ['/admin/finance', '/admin/settings', '/admin/leads'],
    role: 'dispatcher',
  },
};

type SessionHandle = { role: string; context: BrowserContext; page: Page; expectedEmail: string };

async function newPage(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: BASE_URL,
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
  });
  context.setDefaultTimeout(20_000);
  const page = await context.newPage();
  return { context, page };
}

async function openStaff(browser: Browser, role: Exclude<keyof typeof CREDENTIALS, 'customer'>): Promise<SessionHandle> {
  const { context, page } = await newPage(browser);
  await staffLogin(page, role);
  return { role, context, page, expectedEmail: CREDENTIALS[role].email.toLowerCase() };
}

async function openCustomer(browser: Browser): Promise<SessionHandle> {
  const { context, page } = await newPage(browser);
  await customerLogin(page);
  return { role: 'customer', context, page, expectedEmail: CREDENTIALS.customer.email.toLowerCase() };
}

async function identity(page: Page) {
  return page.evaluate(() => {
    let staff: any = null;
    let customer: any = null;
    try {
      staff = JSON.parse(localStorage.getItem('wh-staff-user') || 'null');
    } catch {
      staff = null;
    }
    try {
      customer = JSON.parse(localStorage.getItem('wh-customer-identity') || 'null');
    } catch {
      customer = null;
    }
    return {
      staffEmail: staff?.email ? String(staff.email).toLowerCase() : null,
      staffRole: staff?.role ?? null,
      customerEmail: customer?.user?.email
        ? String(customer.user.email).toLowerCase()
        : customer?.email
          ? String(customer.email).toLowerCase()
          : null,
      hasStaffTokenState: Boolean(localStorage.getItem('wh-staff-user')),
      hasPortalState: Boolean(localStorage.getItem('wh-customer-identity')),
    };
  });
}

async function assertIdentity(handle: SessionHandle, label: string) {
  const id = await identity(handle.page);
  if (handle.role === 'customer') {
    expect(id.customerEmail, `${label}: customer identity`).toBe(handle.expectedEmail);
    // Visiting a denied /admin route lets the staff auth store hydrate the
    // same CUSTOMER principal; it must never become another role's identity.
    if (id.staffEmail) {
      expect([handle.expectedEmail], `${label}: staff cache must not bleed another role`).toContain(id.staffEmail);
    }
  } else {
    expect(id.staffEmail, `${label}: staff identity`).toBe(handle.expectedEmail);
    expect(id.hasPortalState, `${label}: staff context must not contain customer session`).toBe(false);
  }
}

async function selectHub(page: Page, hubId: string, hubName: string) {
  const changed = await page.evaluate((id) => {
    const selects = Array.from(document.querySelectorAll('header select')) as HTMLSelectElement[];
    const select = selects.find((s) => Array.from(s.options).some((o) => o.value === id));
    if (!select) return false;
    select.value = id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, hubId);
  expect(changed, `header hub selector accepts ${hubName}`).toBe(true);
  await expect
    .poll(async () => (await page.locator('body').innerText()).includes(hubName), { timeout: 10_000 })
    .toBe(true);
  await page.waitForTimeout(300);
}

async function crawlAllowed(
  handle: SessionHandle,
  routes: string[],
  opts: { noLockBanner?: boolean } = {},
) {
  const failures: string[] = [];
  for (const route of routes) {
    try {
      if (handle.role === 'customer') {
        await handle.page.goto(route, { waitUntil: 'domcontentloaded' });
        if (await handle.page.locator('#portal-email').isVisible().catch(() => false)) {
          await customerLogin(handle.page);
          await handle.page.goto(route, { waitUntil: 'domcontentloaded' });
        }
        await handle.page.locator('main').waitFor({ state: 'visible', timeout: 15_000 }).catch(() => {});
        await handle.page.waitForTimeout(220);
      } else {
        await staffGoto(handle.page, handle.role as any, route);
        await handle.page.waitForTimeout(140);
      }
      const body = await handle.page.locator('body').innerText().catch(() => '');
      const path = new URL(handle.page.url()).pathname;
      const mainVisible = await handle.page.locator('main').isVisible().catch(() => false);
      if (!mainVisible) {
        failures.push(`${route}: main not visible (at ${path})`);
        continue;
      }
      if (FATAL.test(body)) {
        failures.push(`${route}: fatal UI error text`);
        continue;
      }
      if (body.includes(ACCESS_DENIED)) {
        failures.push(`${route}: unexpected access denied`);
        continue;
      }
      if (opts.noLockBanner && LOCK_BANNER.test(body)) {
        failures.push(`${route}: tenant lock banner visible`);
        continue;
      }
      if (path !== route) failures.push(`${route}: landed on ${path}`);
    } catch (error) {
      failures.push(`${route}: ${(error as Error).message.split('\n')[0]}`);
    }
  }
  return { role: handle.role, visited: routes.length, failures };
}

async function crawlDenied(handle: SessionHandle, routes: string[], redirectTo?: string) {
  const failures: string[] = [];
  for (const route of routes) {
    try {
      if (redirectTo) {
        await handle.page.goto(route, { waitUntil: 'domcontentloaded' });
        await handle.page.waitForTimeout(900);
        const path = new URL(handle.page.url()).pathname;
        if (path !== redirectTo) failures.push(`${route}: expected redirect ${redirectTo}, got ${path}`);
        continue;
      }
      await staffGoto(handle.page, handle.role as any, route);
      const outcome = await handle.page
        .waitForFunction(
          (needle) => (document.body.innerText || '').includes(needle),
          ACCESS_DENIED,
          { timeout: 8_000 },
        )
        .then(() => true)
        .catch(() => false);
      if (!outcome) {
        failures.push(`${route}: no access-denied page shown (at ${new URL(handle.page.url()).pathname})`);
      }
    } catch (error) {
      failures.push(`${route}: ${(error as Error).message.split('\n')[0]}`);
    }
  }
  return { role: handle.role, deniedVisited: routes.length, failures };
}

async function crawlPublic(page: Page, routes: string[]) {
  const failures: string[] = [];
  for (const route of routes) {
    try {
      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await page.locator('body').waitFor({ state: 'visible', timeout: 15_000 });
      await page.waitForTimeout(200);
      const body = await page.locator('body').innerText().catch(() => '');
      if (body.length < 20) failures.push(`${route}: empty body`);
      if (FATAL.test(body)) failures.push(`${route}: fatal UI error text`);
      const path = new URL(page.url()).pathname;
      if (path !== route) failures.push(`${route}: landed on ${path}`);
    } catch (error) {
      failures.push(`${route}: ${(error as Error).message.split('\n')[0]}`);
    }
  }
  return { role: 'public', visited: routes.length, failures };
}

async function clickCustomOption(page: Page, triggerSelector: string, optionText: string | RegExp) {
  await page.locator(triggerSelector).click();
  const option = page
    .locator('[role="listbox"] [role="option"] button')
    .filter({ hasText: optionText })
    .first();
  await expect(option).toBeVisible({ timeout: 10_000 });
  await option.click();
}

async function pickDate(page: Page, triggerSelector: string, target: Date) {
  await page.locator(triggerSelector).click();
  await page.locator('[aria-label="Select month"]').selectOption(String(target.getMonth()));
  await page.locator('[aria-label="Select year"]').selectOption(String(target.getFullYear()));
  await page
    .locator(`[role="dialog"][aria-label="Choose a date"] button[role="gridcell"][aria-label="${target.toDateString()}"]`)
    .click();
}

test.describe.configure({ timeout: 1_200_000 });

test.describe('Option A · isolated simultaneous role sessions', () => {
  test('all 14 role contexts stay signed in together and crawl every allowed + denied route', async ({ browser }) => {
    test.setTimeout(1_150_000);
    const staffRoles = [
      'tenant', 'branch', 'fleet', 'sales', 'accountant', 'booking',
      'dispatcher', 'driver', 'support', 'partner', 'billing', 'platform',
    ] as const;
    const contexts: BrowserContext[] = [];
    const handles: SessionHandle[] = [];
    const evidence: any = { startedAt: new Date().toISOString(), routes: {} };

    try {
      // 1) Sign every role in (sequentially to stay under login throttling);
      // each role keeps its own context and stays signed in for the whole test.
      const publicHandle = await newPage(browser);
      contexts.push(publicHandle.context);
      await publicHandle.page.goto('/', { waitUntil: 'domcontentloaded' });

      for (const role of staffRoles) {
        const handle = await openStaff(browser, role);
        contexts.push(handle.context);
        handles.push(handle);
      }
      const customer = await openCustomer(browser);
      contexts.push(customer.context);
      handles.push(customer);

      // 2) Prove sessions are isolated and all alive at the same time.
      for (const handle of handles) await assertIdentity(handle, `initial ${handle.role}`);

      const byRole = Object.fromEntries(handles.map((h) => [h.role, h]));
      type CrawlResult = { role: string; failures: string[]; visited?: number; deniedVisited?: number };

      // All 14 sessions stay signed in for the whole crawl; navigation itself
      // runs with a small worker pool so the preview server is not overloaded.
      const tasks: Array<() => Promise<CrawlResult>> = [
        async () => {
          const result = await crawlPublic(publicHandle.page, PUBLIC_ROUTES);
          return { role: 'public', failures: result.failures, visited: result.visited };
        },
        async () => {
          const result = await crawlAllowed(byRole.tenant, ADMIN_ROUTES);
          return { role: 'tenant', failures: result.failures, visited: result.visited };
        },
        async () => {
          const result = await crawlAllowed(byRole.platform, SUPERADMIN_ROUTES);
          return { role: 'platform', failures: result.failures, visited: result.visited };
        },
        async () => {
          const allowed = await crawlAllowed(customer, CUSTOMER_ROUTES);
          const denied = await crawlDenied(customer, ['/admin/dashboard'], '/customer/dashboard');
          return {
            role: 'customer',
            visited: allowed.visited,
            deniedVisited: denied.deniedVisited ?? 0,
            failures: [...allowed.failures, ...denied.failures],
          };
        },
        async () => {
          const allowed = await crawlAllowed(byRole.driver, DRIVER_ROUTES);
          const denied = await crawlDenied(byRole.driver, ['/admin/dashboard'], '/driver/duty');
          return {
            role: 'driver',
            visited: allowed.visited,
            deniedVisited: denied.deniedVisited ?? 0,
            failures: [...allowed.failures, ...denied.failures],
          };
        },
        ...Object.entries(ROLE_MATRIX).map(([key, cfg]) => async (): Promise<CrawlResult> => {
          const handle = byRole[key];
          if (!handle) throw new Error(`missing handle for ${key}`);
          const allowed = await crawlAllowed(handle, cfg.allowed, { noLockBanner: cfg.noLockBanner });
          const denied = cfg.denied
            ? await crawlDenied(handle, cfg.denied, cfg.redirectTo)
            : { role: `${key}:denied`, failures: [] };
          return {
            role: key,
            visited: allowed.visited,
            deniedVisited: denied.deniedVisited ?? 0,
            failures: [...allowed.failures, ...denied.failures],
          };
        }),
      ];

      const findings: CrawlResult[] = new Array(tasks.length);
      let nextTask = 0;
      const workers = Array.from({ length: Math.min(4, tasks.length) }, async () => {
        while (true) {
          const index = nextTask;
          nextTask += 1;
          if (index >= tasks.length) return;
          findings[index] = await tasks[index]();
        }
      });
      await Promise.all(workers);
      evidence.findings = findings;

      // 3) Re-check EVERY identity after all parallel traffic. This is the key
      // proof that no tab/session leaked into another role's storage.
      evidence.identitiesAfterCrawl = Object.fromEntries(
        await Promise.all(handles.map(async (h) => [h.role, await identity(h.page)])),
      );
      for (const handle of handles) await assertIdentity(handle, `post-crawl ${handle.role}`);
      const publicStillGuest = await publicHandle.page.evaluate(() => ({
        staff: Boolean(localStorage.getItem('wh-staff-user')),
        customer: Boolean(localStorage.getItem('wh-customer-identity')),
      }));
      expect(publicStillGuest, 'public context must remain guest').toEqual({ staff: false, customer: false });

      const failures = findings.filter((f) => f.failures.length > 0);
      if (failures.length) {
        throw new Error(
          `Route matrix failures:\n${failures
            .map((f) => `[${f.role}] ${f.failures.join(' | ')}`)
            .join('\n')}`,
        );
      }
      evidence.completedAt = new Date().toISOString();
    } finally {
      fs.mkdirSync('test-results', { recursive: true });
      fs.writeFileSync(
        'test-results/multi-role-isolated-routes-evidence.json',
        JSON.stringify(evidence, null, 2),
      );
      await Promise.all(contexts.map((c) => c.close().catch(() => undefined)));
    }
  });

  test('live cross-role chain runs through isolated concurrent sessions from public lead to customer portal', async ({ browser, request }) => {
    test.setTimeout(1_150_000);
    const tag = uniqueToken('multi').replace(/[^a-z0-9]/gi, '').slice(-8);
    const leadName = `E2E MultiRole Lead ${tag}`;
    const leadEmail = `e2e.multi.${tag}@example.com`;
    const newDriverName = `E2E Driver ${tag}`;
    const newDriverEmail = `e2e.multi.driver.${tag}@example.com`;
    const newDriverPassword = `VedaDriverNew#${tag.slice(0, 4)}!`;
    const regNumber = `KA01MR${String(Date.now()).slice(-6)}`;
    const evidence: any = { startedAt: new Date().toISOString(), tag };

    const contexts: BrowserContext[] = [];
    const handles: SessionHandle[] = [];
    let ownerToken = '';
    let bookingId = '';
    let bookingNumber = '';
    let paymentNumber = '';
    let invoiceNumber = '';
    let vehicleId = '';
    let driverId = '';
    let roleIds: string[] = [];

    try {
      const publicHandle = await newPage(browser);
      contexts.push(publicHandle.context);
      const publicPage = publicHandle.page;
      await publicPage.goto('/contact', { waitUntil: 'domcontentloaded' });

      // Open owner first and fetch shared fixtures.
      const owner = await openStaff(browser, 'tenant');
      contexts.push(owner.context);
      handles.push(owner);
      ownerToken = (await loginAs(request, 'tenant')).token;

      const branchesRes = await apiGet(request, ownerToken, '/branches');
      const branches: any[] = Array.isArray(branchesRes.body) ? branchesRes.body : branchesRes.body?.data ?? [];
      const hsr = branches.find((b) => String(b.name).includes('HSR')) ?? branches[0];
      expect(hsr?._id, 'HSR hub exists').toBeTruthy();
      const hsrId = String(hsr._id);
      const hsrName = String(hsr.name);
      evidence.hub = { id: hsrId, name: hsrName };

      // Open all required role contexts and keep them signed in together.
      for (const role of ['sales', 'fleet', 'booking', 'dispatcher', 'accountant', 'branch', 'support', 'partner', 'billing', 'platform', 'driver'] as const) {
        const handle = await openStaff(browser, role);
        contexts.push(handle.context);
        handles.push(handle);
      }
      const customer = await openCustomer(browser);
      contexts.push(customer.context);
      handles.push(customer);

      const byRole = Object.fromEntries(handles.map((h) => [h.role, h]));
      evidence.sessionsOpen = handles.length;
      for (const handle of handles) await assertIdentity(handle, `pre-chain ${handle.role}`);

      await selectHub(byRole.fleet.page, hsrId, hsrName);
      await selectHub(byRole.booking.page, hsrId, hsrName);
      await selectHub(byRole.dispatcher.page, hsrId, hsrName);
      await selectHub(byRole.accountant.page, hsrId, hsrName);

      // ---------- 1) Public website creates a lead through the real form ----------
      const form = publicPage.locator('.pub-form-card').first();
      await form.locator('input[placeholder*="Ananya"]').fill(leadName);
      await form.locator('input[placeholder*="98765"]').fill(randomPhone());
      await form.locator('input[placeholder*="you@company"]').fill(leadEmail);
      const travelDate = new Date();
      travelDate.setDate(travelDate.getDate() + 6);
      await form.locator('input[type="date"]').first().fill(travelDate.toISOString().slice(0, 10));
      await form.getByRole('button', { name: /get my quote/i }).click();
      await expect(form).toContainText('Request received', { timeout: 15_000 });
      evidence.step1PublicLead = { leadName, leadEmail, result: 'Request received shown' };

      const leadsFound = await apiGet(request, ownerToken, `/leads?limit=25&q=${encodeURIComponent(leadEmail)}`);
      const lead = (leadsFound.body?.data ?? []).find((row: any) => row.email === leadEmail);
      expect(lead?._id, 'public lead is present in CRM').toBeTruthy();
      const leadId = String(lead._id);
      evidence.leadId = leadId;

      // ---------- 2) Owner assigns the lead to Sales through /admin/leads/assign ----------
      const salesUserRes = await apiGet(request, ownerToken, '/users/sales-executives');
      const salesExec = (salesUserRes.body?.data ?? salesUserRes.body ?? [])[0];
      expect(salesExec?._id, 'sales executive lookup').toBeTruthy();
      const salesId = String(salesExec._id);

      await owner.page.goto('/admin/leads/assign', { waitUntil: 'domcontentloaded' });
      await expect(owner.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await owner.page.locator('input[placeholder^="Search by customer"]').fill(leadName);
      await expect(owner.page.locator('tr', { hasText: leadName }).first()).toBeVisible({ timeout: 15_000 });
      await owner.page.locator(`#row-assign-${leadId}`).click();
      const assignOption = owner.page
        .locator('[role="listbox"] [role="option"] button')
        .filter({ hasText: /Suresh|sales1@gmail\.com/i })
        .first();
      await expect(assignOption).toBeVisible({ timeout: 10_000 });
      const assignWait = owner.page.waitForResponse(
        (r) => r.url().includes(`/leads/${leadId}/assign`) && r.request().method() === 'POST',
        { timeout: 15_000 },
      );
      await assignOption.click();
      const assignRes = await assignWait;
      expect([200, 201], `assign status: ${await assignRes.text().catch(() => '')}`).toContain(assignRes.status());
      const leadAfterAssign = await apiGet(request, ownerToken, `/leads/${leadId}`);
      expect(String(leadAfterAssign.body?.assignedUserId)).toBe(salesId);
      evidence.step2Assigned = { assignedTo: salesExec.name, leadId };

      // ---------- 3) Sales sees the assigned lead in the sales portal ----------
      await byRole.sales.page.goto('/sales/leads', { waitUntil: 'domcontentloaded' });
      await expect(byRole.sales.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await expect(byRole.sales.page.locator('main')).toContainText(leadName, { timeout: 20_000 });
      evidence.step3SalesSeesLead = leadName;

      // ---------- 4) Owner converts the lead to a customer through lead detail ----------
      await owner.page.goto(`/admin/leads/${leadId}`, { waitUntil: 'domcontentloaded' });
      await expect(owner.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await owner.page.getByRole('button', { name: /^Convert to customer$/ }).click();
      const convertDialog = owner.page.getByRole('dialog').filter({ hasText: /Convert lead\?/ });
      await expect(convertDialog).toBeVisible({ timeout: 10_000 });
      const convertWait = owner.page.waitForResponse(
        (r) => r.url().includes(`/leads/${leadId}/convert`) && r.request().method() === 'POST',
        { timeout: 15_000 },
      );
      await convertDialog.getByRole('button', { name: 'Convert', exact: true }).click();
      const convertRes = await convertWait;
      expect([200, 201], `convert status: ${await convertRes.text().catch(() => '')}`).toContain(convertRes.status());
      await expect(owner.page).toHaveURL(/\/admin\/customers/, { timeout: 20_000 });
      const leadConverted = await apiGet(request, ownerToken, `/leads/${leadId}`);
      const customerId = String(leadConverted.body?.customerId || '');
      expect(customerId, 'lead converted to customer').toBeTruthy();
      evidence.convertedCustomerId = customerId;

      // ---------- 5) Fleet Manager adds a vehicle through UI + compliance docs ----------
      await byRole.fleet.page.goto('/admin/vehicles', { waitUntil: 'domcontentloaded' });
      await expect(byRole.fleet.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await byRole.fleet.page.getByRole('button', { name: /^\+ Add vehicle$/ }).click();
      const vehicleDrawer = byRole.fleet.page.getByRole('dialog', { name: 'Add a vehicle' });
      await expect(vehicleDrawer).toBeVisible({ timeout: 10_000 });
      await vehicleDrawer.locator('#vh-reg').fill(regNumber);
      await clickCustomOption(byRole.fleet.page, '#vh-cat', /Sedan/i);
      await vehicleDrawer.locator('#vh-make').fill('Maruti');
      await vehicleDrawer.locator('#vh-model').fill('Ciaz');
      await vehicleDrawer.locator('#vh-price').fill('3500');
      const vehicleWait = byRole.fleet.page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/vehicles') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await vehicleDrawer.getByRole('button', { name: 'Add vehicle', exact: true }).click();
      const vehicleRes = await vehicleWait;
      expect(vehicleRes.status(), await vehicleRes.text().catch(() => '')).toBe(201);
      const vehicleBody = await vehicleRes.json();
      vehicleId = String(vehicleBody?._id || vehicleBody?.data?._id || '');
      expect(vehicleId, 'fleet UI created vehicle id').toBeTruthy();
      await expect(vehicleDrawer).toBeHidden({ timeout: 15_000 });
      evidence.step5FleetVehicleUI = { vehicleId, regNumber, branchId: vehicleBody?.branchId };

      const fleetAuth = await loginAs(request, 'fleet');
      if (String(vehicleBody?.branchId || '') !== hsrId) {
        const moved = await apiPatch(request, fleetAuth.token, `/vehicles/${vehicleId}`, { branchId: hsrId });
        expect([200, 201], `move vehicle to HSR: ${JSON.stringify(moved.body).slice(0, 300)}`).toContain(moved.status);
        evidence.step5VehicleBranchPatched = true;
      }
      for (const type of ['rc', 'insurance', 'puc']) {
        const doc = await apiPost(request, fleetAuth.token, `/vehicles/${vehicleId}/compliance`, {
          type,
          policyNo: `E2E-MR-${type.toUpperCase()}-${tag}`,
          provider: 'E2E MultiRole',
          validTo: new Date(Date.now() + 365 * 86400000).toISOString(),
        });
        expect(doc.status, `compliance ${type}: ${JSON.stringify(doc.body).slice(0, 300)}`).toBeLessThan(400);
      }
      evidence.step5Compliance = ['rc', 'insurance', 'puc'];

      // Booking Agent and Dispatcher can see the fleet-created vehicle in UI.
      for (const role of ['booking', 'dispatcher'] as const) {
        await byRole[role].page.goto('/admin/vehicles', { waitUntil: 'domcontentloaded' });
        await expect(byRole[role].page.locator('main')).toBeVisible({ timeout: 20_000 });
        await byRole[role].page.locator('#vh-search').fill(regNumber);
        await expect(byRole[role].page.locator('main')).toContainText(regNumber, { timeout: 15_000 });
        evidence[`step5${role}SeesVehicle`] = regNumber;
      }

      // ---------- 6) Fleet Manager adds a driver through the 4-step UI ----------
      await byRole.fleet.page.goto('/admin/drivers', { waitUntil: 'domcontentloaded' });
      await expect(byRole.fleet.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await byRole.fleet.page.getByRole('button', { name: /^\+ Add driver$/ }).click();
      const driverDrawer = byRole.fleet.page.getByRole('dialog', { name: 'Add a driver' });
      await expect(driverDrawer).toBeVisible({ timeout: 10_000 });
      const driverPhone = randomPhone();
      await driverDrawer.locator('#dr-name').fill(newDriverName);
      await driverDrawer.locator('#dr-phone').fill(driverPhone);
      await driverDrawer.locator('#dr-email').fill(newDriverEmail);
      await driverDrawer.getByRole('button', { name: /Next: License & Experience/ }).click();
      await driverDrawer.locator('#dr-lic-no').fill(`KA012020${tag.slice(0, 6).toUpperCase()}`);
      await driverDrawer.getByRole('button', { name: /Next: Govt Verification/ }).click();
      // Regression guard: advancing the wizard from step 3 to step 4 must not
      // submit the form while the Next button is swapped for Save.
      let prematureDriverPost = false;
      const onDriverRequest = (req: any) => {
        if (req.method() === 'POST' && String(req.url()).endsWith('/api/v1/drivers')) {
          prematureDriverPost = true;
        }
      };
      byRole.fleet.page.on('request', onDriverRequest);
      await driverDrawer.getByRole('button', { name: /Next: Hub & Payroll/ }).click();
      await expect(driverDrawer.getByRole('button', { name: /Save New Driver/ })).toBeVisible({ timeout: 10_000 });
      await byRole.fleet.page.waitForTimeout(600);
      expect(prematureDriverPost, 'Next: Hub & Payroll must not submit the driver form early').toBe(false);
      byRole.fleet.page.off('request', onDriverRequest);
      // Ensure the driver belongs to the same HSR hub as the trip.
      await driverDrawer.locator('#dr-branch').click();
      const hsrBranchOption = byRole.fleet.page
        .locator('[role="listbox"] [role="option"] button')
        .filter({ hasText: /HSR/i })
        .first();
      if (await hsrBranchOption.count()) await hsrBranchOption.click();
      const driverWait = byRole.fleet.page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/drivers') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await driverDrawer.getByRole('button', { name: /Save New Driver/ }).evaluate((el: HTMLButtonElement) => el.click());
      const driverRes = await driverWait;
      expect(driverRes.status(), await driverRes.text().catch(() => '')).toBe(201);
      const driverBody = await driverRes.json();
      driverId = String(driverBody?.driver?._id || driverBody?.driver?.id || '');
      expect(driverId, 'fleet UI created driver id').toBeTruthy();
      const tempPassword = String(driverBody?.credentials?.temporaryPassword || '');
      const driverLoginEmail = String(driverBody?.credentials?.email || newDriverEmail);
      expect(tempPassword, 'new driver temporary password issued').toBeTruthy();
      await expect(byRole.fleet.page.getByRole('heading', { name: 'Driver Created Successfully!' })).toBeVisible({ timeout: 15_000 });
      await byRole.fleet.page.getByRole('button', { name: /Close & Finish/ }).click();
      await expect(driverDrawer).toBeHidden({ timeout: 10_000 });
      evidence.step6FleetDriverUI = { driverId, driverLoginEmail, driverName: newDriverName, branchId: driverBody?.driver?.branchId, branchIds: driverBody?.driver?.branchIds };

      // Dispatcher can see the newly created driver in the drivers directory.
      await byRole.dispatcher.page.goto('/admin/drivers', { waitUntil: 'domcontentloaded' });
      await expect(byRole.dispatcher.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await byRole.dispatcher.page.locator('#drv-search').fill(newDriverName);
      await expect(byRole.dispatcher.page.locator('main')).toContainText(newDriverName, { timeout: 15_000 });

      // ---------- 7) Booking Agent creates a booking in the booking wizard ----------
      await byRole.booking.page.goto('/admin/bookings/new', { waitUntil: 'domcontentloaded' });
      await expect(byRole.booking.page.locator('main')).toBeVisible({ timeout: 20_000 });

      // Step 1 — customer + booking type
      await byRole.booking.page.locator('button[aria-label="Customer"]').click();
      await byRole.booking.page.locator('input[aria-label="Filter Customer"]').fill('Srikanth');
      await byRole.booking.page
        .locator('[role="listbox"][aria-label="Customer"] [role="option"] button')
        .filter({ hasText: 'Srikanth' })
        .first()
        .click();
      await byRole.booking.page.getByRole('button', { name: 'Continue', exact: true }).click();

      // Step 2 — trip
      await byRole.booking.page.locator('#bw-pickup').fill('Bengaluru');
      await byRole.booking.page.locator('#bw-drop').fill('Mysuru');
      const tripDate = new Date();
      tripDate.setDate(tripDate.getDate() + 45);
      await pickDate(byRole.booking.page, '#bw-when', tripDate);
      await byRole.booking.page.getByRole('button', { name: 'Continue', exact: true }).click();

      // Step 3 — vehicle from fleet-created unit + first matching package
      await byRole.booking.page.getByRole('button', { name: 'Show all fleet' }).click();
      await byRole.booking.page.locator('button[aria-label="Vehicle"]').click();
      await byRole.booking.page.locator('input[aria-label="Filter Vehicle"]').fill(regNumber);
      const newVehicleOption = byRole.booking.page
        .locator('[role="listbox"][aria-label="Vehicle"] [role="option"] button')
        .filter({ hasText: regNumber })
        .first();
      await expect(newVehicleOption).toBeVisible({ timeout: 15_000 });
      await newVehicleOption.click();
      const firstPackage = byRole.booking.page.locator('button[aria-pressed]').filter({ hasText: /base/i }).first();
      if (await firstPackage.count()) await firstPackage.click();
      await byRole.booking.page.getByRole('button', { name: 'Continue', exact: true }).click();

      // Step 4 — pricing (auto-calculates; quote may be invalidated and need a
      // fresh server calculation before Continue becomes enabled).
      const serverPrice = byRole.booking.page.getByText(/Server price/i).first();
      const priceContinue = byRole.booking.page.getByRole('button', { name: 'Continue', exact: true });
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await byRole.booking.page.waitForTimeout(500);
        const ready =
          (await serverPrice.isVisible().catch(() => false)) &&
          (await priceContinue.isEnabled().catch(() => false));
        if (ready) break;
        const calc = byRole.booking.page.getByRole('button', { name: /Calculate price|Recalculate/i }).first();
        if ((await calc.count()) && (await calc.isEnabled().catch(() => false))) {
          await calc.click();
          await byRole.booking.page.waitForTimeout(900);
        }
      }
      await expect(serverPrice).toBeVisible({ timeout: 25_000 });
      try {
        await expect(priceContinue).toBeEnabled({ timeout: 10_000 });
      } catch (error) {
        const debug = await byRole.booking.page.evaluate(() => ({
          url: location.href,
          step: document.querySelector('ol[aria-label="Booking steps"] li[aria-current="step"]')?.textContent,
          main: (document.querySelector('main')?.innerText || '').slice(0, 2200),
          buttons: Array.from(document.querySelectorAll('button')).map((b) => ({
            text: (b.textContent || '').trim().slice(0, 80),
            disabled: b.disabled,
          })),
        }));
        throw new Error(`Pricing Continue stayed disabled: ${JSON.stringify(debug)}`);
      }
      await expect(byRole.booking.page.locator('main')).not.toContainText('Total is ₹0');
      await priceContinue.click();

      // Step 5 — payment (collect later through accountant)
      await byRole.booking.page.getByRole('button', { name: 'Continue', exact: true }).click();

      // Step 6 — confirmation
      const bookingWait = byRole.booking.page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/bookings') && r.request().method() === 'POST',
        { timeout: 25_000 },
      );
      await byRole.booking.page.getByRole('button', { name: 'Confirm booking', exact: true }).click();
      const bookingRes = await bookingWait;
      const bookingBodyText = await bookingRes.text();
      expect([200, 201], bookingBodyText.slice(0, 600)).toContain(bookingRes.status());
      const bookingBody = JSON.parse(bookingBodyText);
      const bookingData = bookingBody?.data ?? bookingBody;
      bookingId = String(bookingData?._id || bookingData?.id || '');
      bookingNumber = String(bookingData?.bookingNumber || '');
      expect(bookingId, 'booking id returned').toBeTruthy();
      expect(bookingNumber).toMatch(/^BK-/);
      const bookingTotal = Number(bookingData?.pricingSnapshot?.total || 0);
      expect(bookingTotal, 'booking total is priced').toBeGreaterThan(0);
      await expect(byRole.booking.page.getByText(bookingNumber).first()).toBeVisible({ timeout: 15_000 });
      evidence.step7Booking = { bookingId, bookingNumber, total: bookingTotal, vehicleId, customerId };
      // Dismiss success overlay if present.
      const viewNow = byRole.booking.page.getByRole('button', { name: /View booking now/i }).first();
      if (await viewNow.isVisible().catch(() => false)) await viewNow.click();

      // ---------- 8) Dispatcher assigns the fleet-created driver on the dispatch board ----------
      await byRole.dispatcher.page.goto('/admin/dispatch', { waitUntil: 'domcontentloaded' });
      await expect(byRole.dispatcher.page.locator('main')).toBeVisible({ timeout: 20_000 });
      const dispatchSearch = byRole.dispatcher.page.locator('input[placeholder^="Search by Booking"]');
      try {
        await expect(dispatchSearch).toBeVisible({ timeout: 20_000 });
      } catch (error) {
        const debug = await byRole.dispatcher.page.evaluate(() => ({
          url: location.href,
          main: (document.querySelector('main')?.innerText || '').slice(0, 1800),
        }));
        throw new Error(`Dispatch search input missing: ${JSON.stringify(debug)}`);
      }
      await dispatchSearch.fill(bookingNumber);
      const dispatchCard = byRole.dispatcher.page.locator('article', { hasText: bookingNumber }).first();
      await expect(dispatchCard).toBeVisible({ timeout: 20_000 });
      await dispatchCard.getByRole('button', { name: 'Assign', exact: true }).click();
      const assignDrawer = byRole.dispatcher.page.getByRole('dialog').filter({ hasText: /Assign driver|Only available/i }).first();
      await expect(assignDrawer).toBeVisible({ timeout: 10_000 });
      const driverRow = assignDrawer.locator('li', { hasText: newDriverName }).first();
      await expect(driverRow, `new driver ${newDriverName} offered for assignment`).toBeVisible({ timeout: 15_000 });
      const dispatchWait = byRole.dispatcher.page.waitForResponse(
        (r) => r.url().includes(`/bookings/${bookingId}/assign`) && r.request().method() === 'PATCH',
        { timeout: 20_000 },
      );
      await driverRow.getByRole('button', { name: 'Assign', exact: true }).click();
      const dispatchRes = await dispatchWait;
      expect(dispatchRes.status(), await dispatchRes.text().catch(() => '')).toBeLessThan(400);
      await expect(assignDrawer).toBeHidden({ timeout: 15_000 });
      const dispatched = await apiGet(request, (await loginAs(request, 'dispatcher')).token, `/bookings/${bookingId}`);
      expect(String(dispatched.body?.driverId)).toBe(driverId);
      evidence.step8Assigned = { bookingId, driverId, status: dispatched.body?.status };

      // ---------- 9) New driver signs in, changes temporary password, accepts the shift ----------
      const newDriver = await newPage(browser);
      contexts.push(newDriver.context);
      const dp = newDriver.page;
      await dp.goto('/login', { waitUntil: 'domcontentloaded' });
      await dp.locator('#email').fill(driverLoginEmail);
      await dp.locator('#password').fill(tempPassword);
      await dp.getByRole('button', { name: /sign in/i }).click();
      await expect(dp.locator('#new-password')).toBeVisible({ timeout: 20_000 });
      evidence.step9ForcedPasswordChangePrompt = true;
      await dp.locator('#new-password').fill(newDriverPassword);
      await dp.locator('#confirm-password').fill(newDriverPassword);
      await dp.getByRole('button', { name: /Save New Password/i }).click();
      await expect(dp.getByText('Password Updated Successfully!')).toBeVisible({ timeout: 15_000 });
      await dp.waitForURL(/\/login\?changed=true/, { timeout: 20_000 });
      await dp.locator('#email').fill(driverLoginEmail);
      await dp.locator('#password').fill(newDriverPassword);
      await dp.getByRole('button', { name: /sign in/i }).click();
      await dp.waitForURL(/\/driver\/duty/, { timeout: 25_000 });
      await expect(dp.locator('main')).toBeVisible({ timeout: 20_000 });
      await dp.waitForTimeout(1000);

      await dp.goto('/driver/dispatch', { waitUntil: 'domcontentloaded' });
      await expect(dp.locator('main')).toBeVisible({ timeout: 20_000 });
      const driverCard = dp.locator('div.rounded-xl', { hasText: bookingNumber }).first();
      await expect(driverCard).toBeVisible({ timeout: 20_000 });
      const ackWait = dp.waitForResponse(
        (r) => /\/rides\/[^/]+\/action|\/bookings\/[^/]+\/transition/.test(r.url()) && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await driverCard.getByRole('button', { name: /Acknowledge Shift/i }).click();
      const ackRes = await ackWait;
      expect(ackRes.status(), await ackRes.text().catch(() => '')).toBeLessThan(400);
      await expect(dp.getByText(/Shift acknowledged|Acknowledged/i).first()).toBeVisible({ timeout: 15_000 });

      const driverMe = await apiPost(request, undefined, '/auth/login', {
        email: driverLoginEmail,
        password: newDriverPassword,
      });
      expect(driverMe.status).toBe(200);
      const driverMeInfo = await apiGet(request, String(driverMe.body?.accessToken || ''), '/drivers/me');
      expect(driverMeInfo.status).toBe(200);
      expect(String(driverMeInfo.body?._id)).toBe(driverId);
      const statusAfterAccept = await apiGet(request, (await loginAs(request, 'dispatcher')).token, `/bookings/${bookingId}`);
      expect(`${statusAfterAccept.body?.status}|${statusAfterAccept.body?.rideStatus || ''}`).toMatch(/accepted/i);
      evidence.step9DriverAccepted = {
        driverId,
        bookingStatus: statusAfterAccept.body?.status,
        driverMeEmail: driverMeInfo.body?.email,
      };

      // ---------- 10) Accountant records payment + generates invoice through UI ----------
      const payAmount = Math.min(500, bookingTotal);
      await byRole.accountant.page.goto('/admin/payments', { waitUntil: 'domcontentloaded' });
      await expect(byRole.accountant.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await byRole.accountant.page.getByRole('button', { name: 'Record collection' }).click();
      const payDrawer = byRole.accountant.page.getByRole('dialog', { name: 'Record payment' });
      await expect(payDrawer).toBeVisible({ timeout: 10_000 });
      await payDrawer.locator('#rp-booking').fill(bookingId);
      await payDrawer.locator('#rp-amt').fill(String(payAmount));
      const payWait = byRole.accountant.page.waitForResponse(
        (r) => r.url().endsWith('/api/v1/payments') && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await payDrawer.getByRole('button', { name: 'Record', exact: true }).click();
      const payRes = await payWait;
      const payText = await payRes.text();
      expect(payRes.status(), payText.slice(0, 500)).toBe(201);
      const payBody = JSON.parse(payText);
      paymentNumber = String(payBody?.paymentNumber || '');
      expect(paymentNumber).toMatch(/^PAY-/);
      await expect(payDrawer).toBeHidden({ timeout: 15_000 });
      const bookingPaid = await apiGet(request, (await loginAs(request, 'accountant')).token, `/bookings/${bookingId}`);
      expect(Number(bookingPaid.body?.paymentSummary?.paid)).toBe(payAmount);
      evidence.step10Payment = { paymentNumber, payAmount };

      await byRole.accountant.page.goto(`/admin/bookings/${bookingId}`, { waitUntil: 'domcontentloaded' });
      await expect(byRole.accountant.page.locator('main')).toBeVisible({ timeout: 20_000 });
      const invoiceWait = byRole.accountant.page.waitForResponse(
        (r) => r.url().includes(`/invoices/from-booking/${bookingId}`) && r.request().method() === 'POST',
        { timeout: 20_000 },
      );
      await byRole.accountant.page.getByRole('button', { name: 'Generate invoice', exact: true }).click();
      const invoiceRes = await invoiceWait;
      const invoiceText = await invoiceRes.text();
      expect(invoiceRes.status(), invoiceText.slice(0, 500)).toBeLessThan(400);
      const invoiceBody = JSON.parse(invoiceText);
      invoiceNumber = String(invoiceBody?.invoiceNumber || invoiceBody?.data?.invoiceNumber || '');
      expect(invoiceNumber).toBeTruthy();
      await expect(byRole.accountant.page.locator('main')).toContainText(invoiceNumber, { timeout: 15_000 });
      evidence.step10Invoice = { invoiceNumber };

      // ---------- 11) Customer portal shows the new booking + invoice ----------
      await customer.page.goto('/customer/bookings', { waitUntil: 'domcontentloaded' });
      await expect(customer.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await expect(customer.page.locator('main')).toContainText(bookingNumber, { timeout: 20_000 });
      await customer.page.goto('/customer/invoices', { waitUntil: 'domcontentloaded' });
      await expect(customer.page.locator('main')).toBeVisible({ timeout: 20_000 });
      await expect(customer.page.locator('main')).toContainText(invoiceNumber, { timeout: 20_000 });
      evidence.step11CustomerPortal = { bookingNumberVisible: true, invoiceNumberVisible: true };

      // ---------- 12) Role boundaries / no-lock checks while all contexts are still alive ----------
      for (const role of ['support', 'partner', 'billing'] as const) {
        const routes = role === 'support' ? SUPPORT_ROUTES : role === 'partner' ? PARTNER_ROUTES : BILLING_ROUTES;
        for (const route of routes) {
          await staffGoto(byRole[role].page, role, route);
          await expect(byRole[role].page.locator('main')).toBeVisible({ timeout: 15_000 });
          await expect(byRole[role].page.locator('body')).not.toContainText(LOCK_BANNER);
        }
      }
      await staffGoto(byRole.branch.page, 'branch', '/admin/roles');
      await expect(byRole.branch.page.locator('body')).toContainText(ACCESS_DENIED, { timeout: 15_000 });

      // Every original session must still belong to its own role after the
      // handoffs (no cross-role cookie/storage bleed).
      for (const handle of handles) await assertIdentity(handle, `post-chain ${handle.role}`);
      const newDriverIdentity = await identity(dp);
      expect(newDriverIdentity.staffEmail).toBe(driverLoginEmail.toLowerCase());
      evidence.identitiesAfterChain = Object.fromEntries(
        await Promise.all(handles.map(async (h) => [h.role, await identity(h.page)])),
      );
      evidence.newDriverIdentity = newDriverIdentity;

      // Canonical role catalogue still intact on Owner roles page.
      await staffGoto(owner.page, 'tenant', '/admin/roles');
      const rolesBody = await owner.page.locator('main').innerText();
      for (const expectedRole of ['Admin', 'Branch Manager', 'Fleet Manager', 'Booking Agent', 'Accountant', 'Driver', 'Sales Executive', 'Dispatcher', 'Billing Manager', 'Customer']) {
        expect(rolesBody, `canonical role ${expectedRole}`).toContain(expectedRole);
      }
      evidence.canonicalRoles = 10;
      evidence.completedAt = new Date().toISOString();
    } finally {
      // Best-effort cleanup through the owner API: cancel the booking and
      // remove any created custom roles; the demo cleanup script handles
      // stale customer/driver/vehicle/lead rows.
      try {
        if (ownerToken && bookingId) {
          await apiPost(request, ownerToken, `/bookings/${bookingId}/transition`, {
            to: 'Cancelled',
            reason: 'E2E multi-role isolated test cleanup',
            clientActionId: `e2e-multi-cleanup-${tag}`,
          }).catch(() => undefined);
        }
        if (ownerToken && roleIds.length) {
          for (const id of roleIds) await apiPatch(request, ownerToken, `/roles/${id}`, {}).catch(() => undefined);
        }
      } catch {
        /* ignore cleanup errors */
      }
      fs.mkdirSync('test-results', { recursive: true });
      fs.writeFileSync(
        'test-results/multi-role-isolated-chain-evidence.json',
        JSON.stringify(evidence, null, 2),
      );
      await Promise.all(contexts.map((c) => c.close().catch(() => undefined)));
    }
  });

  test('API permission fences stay enforced while all role sessions exist', async ({ request }) => {
    test.setTimeout(180_000);
    const owner = await loginAs(request, 'tenant');
    const branch = await loginAs(request, 'branch');
    const fleet = await loginAs(request, 'fleet');
    const accountant = await loginAs(request, 'accountant');
    const booking = await loginAs(request, 'booking');
    const dispatcher = await loginAs(request, 'dispatcher');
    const sales = await loginAs(request, 'sales');
    const driver = await loginAs(request, 'driver');
    const customer = await loginAs(request, 'customer');
    const support = await loginAs(request, 'support');
    const partner = await loginAs(request, 'partner');
    const billing = await loginAs(request, 'billing');
    const platform = await loginAs(request, 'platform');

    const expectStatus = async (token: string, path: string, status: number | number[], label?: string) => {
      const res = await apiGet(request, token, path);
      const allowed = Array.isArray(status) ? status : [status];
      expect(allowed, `${label ?? path} status=${res.status} body=${JSON.stringify(res.body).slice(0, 200)}`).toContain(res.status);
      return res;
    };

    // Branch manager: one branch, no configuration/role admin.
    const branchBranches = await expectStatus(branch.token, '/branches', 200);
    const branchRows = Array.isArray(branchBranches.body) ? branchBranches.body : branchBranches.body?.data ?? [];
    expect(branchRows).toHaveLength(1);
    expect(String(branchRows[0]._id)).toBe(String(branch.user.branchIds[0]));
    await expectStatus(branch.token, '/roles', 403);
    await expectStatus(branch.token, '/settings', 403);
    const branchRoleCreate = await apiPost(request, branch.token, '/roles', { name: `Forbidden ${Date.now()}`, permissions: ['*'] });
    expect(branchRoleCreate.status).toBe(403);

    for (const token of [fleet.token, accountant.token, booking.token, dispatcher.token]) {
      for (const path of ['/roles', '/settings', '/users?limit=1']) {
        await expectStatus(token, path, 403);
      }
    }
    await expectStatus(fleet.token, '/payments?limit=1', 403);
    await expectStatus(fleet.token, '/leads?limit=1', 403);
    await expectStatus(accountant.token, '/vehicles?limit=1', 403);
    await expectStatus(accountant.token, '/leads?limit=1', 403);
    await expectStatus(booking.token, '/payments?limit=1', 403);
    await expectStatus(booking.token, '/leads?limit=1', 403);
    await expectStatus(dispatcher.token, '/payments?limit=1', 403);
    await expectStatus(dispatcher.token, '/leads?limit=1', 403);

    // Sales executive: CRM yes, finance/admin no.
    for (const path of ['/leads?limit=1', '/customers?limit=1', '/quotes?limit=1', '/bookings?limit=1']) {
      await expectStatus(sales.token, path, 200);
    }
    for (const path of ['/payments?limit=1', '/invoices?limit=1', '/users?limit=1', '/roles']) {
      await expectStatus(sales.token, path, 403);
    }

    // Driver self scope.
    const me = await expectStatus(driver.token, '/drivers/me', 200);
    const drivers = await expectStatus(driver.token, '/drivers?limit=100', 200);
    const driverRows = Array.isArray(drivers.body) ? drivers.body : drivers.body?.data ?? [];
    expect(driverRows).toHaveLength(1);
    expect(String(driverRows[0]._id)).toBe(String(me.body?._id));
    await expectStatus(driver.token, '/users?limit=1', 403);

    // Customer denied staff surfaces.
    for (const path of ['/notifications', '/branches', '/bookings', '/customers', '/vehicles']) {
      await expectStatus(customer.token, path, 403);
    }

    // Support assigned-only scope + audited impersonation; partner and billing fences.
    await expectStatus(support.token, '/superadmin/tenant-support/comp_demo_seed01', 200);
    await expectStatus(support.token, '/superadmin/tenant-support/COMP-101', 403);
    await expectStatus(support.token, '/superadmin/tenant-payouts/comp_demo_seed01', 403);
    await expectStatus(support.token, '/superadmin/support-diagnostics/comp_demo_seed01', 200);
    await expectStatus(support.token, '/superadmin/support-diagnostics/COMP-101', 403);
    await expectStatus(partner.token, '/superadmin/partner-dashboard', 200);
    await expectStatus(partner.token, '/superadmin/partner-commissions-analytics', 403);
    const partnerApprove = await apiPost(request, partner.token, '/superadmin/partner-payouts/not-real/approve', {});
    expect(partnerApprove.status).toBe(403);
    await expectStatus(billing.token, '/superadmin/partner-commissions-analytics', 200);

    // Platform isolation: no tenant business rows and no forced impersonation.
    const platformBookings = await expectStatus(platform.token, '/bookings?limit=5', 200);
    expect(platformBookings.body?.data ?? []).toHaveLength(0);
    const tenantBookings = await apiGet(request, owner.token, '/bookings?limit=1');
    const sampleBooking = tenantBookings.body?.data?.[0];
    if (sampleBooking?._id) {
      const detail = await apiGet(request, platform.token, `/bookings/${sampleBooking._id}`);
      expect([403, 404]).toContain(detail.status);
    }
    const tenants = await expectStatus(platform.token, '/superadmin/tenants', 200);
    const demo = (tenants.body?.data ?? tenants.body ?? []).find((r: any) => String(r.companyId) === COMPANY_ID);
    expect(demo?._id).toBeTruthy();
    const forcedImpersonation = await apiPost(request, platform.token, `/superadmin/tenants/${demo._id}/impersonate`, {});
    expect(forcedImpersonation.status).toBe(403);

    // Staff entitlement map: every role can read its own tenant features and
    // the legacy feature flags that backend FeatureGuard already honours.
    for (const [label, token] of [
      ['owner', owner.token],
      ['dispatcher', dispatcher.token],
      ['fleet', fleet.token],
      ['sales', sales.token],
      ['accountant', accountant.token],
    ] as const) {
      const ent = await expectStatus(token, '/saas/entitlements', 200, `${label} entitlements`);
      expect(ent.body?.features?.dispatchDriverDuty, `${label} dispatchDriverDuty`).toBe(true);
      expect(ent.body?.features?.crmBookings, `${label} crmBookings`).toBe(true);
    }

    // Canonical 10-role catalogue remains intact.
    const rolesRes = await expectStatus(owner.token, '/roles', 200);
    const roleRows = Array.isArray(rolesRes.body) ? rolesRes.body : rolesRes.body?.data ?? [];
    const roleNames = roleRows.map((r: any) => String(r.name));
    for (const name of ['Admin', 'Branch Manager', 'Fleet Manager', 'Booking Agent', 'Accountant', 'Driver', 'Sales Executive', 'Dispatcher', 'Billing Manager', 'Customer']) {
      expect(roleNames, `role ${name}`).toContain(name);
    }
  });
});
