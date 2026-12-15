import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, randomPhone, uniqueToken } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

const ACCESS_DENIED = 'You do not have access to this page';
const LOCK_BANNER = /ACCOUNT LOCKED|GRACE PERIOD ELAPSED|Freeze Mode/i;

async function allowed(page: any, role: any, path: string) {
  await staffGoto(page, role, path);
  await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('body')).not.toContainText(ACCESS_DENIED);
  await expect(page.locator('body')).not.toContainText('Something went wrong');
  expect(new URL(page.url()).pathname).toBe(path);
}

async function denied(page: any, role: any, path: string) {
  await staffGoto(page, role, path);
  await expect(page.locator('body')).toContainText(ACCESS_DENIED, { timeout: 15_000 });
}

test.describe.configure({ timeout: 180_000 });

test.describe('Complete role-synced E2E matrix', () => {
  for (const role of ['support', 'partner', 'billing'] as const) {
    test(`${role} portal loads without the tenant billing lock banner`, async ({ page }) => {
      await staffLogin(page, role);
      const routes =
        role === 'support'
          ? ['/support/workspace', '/support/diagnostics', '/support/analytics']
          : role === 'partner'
            ? ['/partner/dashboard', '/partner/referrals', '/partner/tenants', '/partner/payouts', '/partner/statement', '/partner/analytics']
            : ['/superadmin/payouts-settlements', '/superadmin/commissions', '/superadmin/billing-operations', '/superadmin/subscriptions-roster'];
      for (const route of routes) {
        await allowed(page, role, route);
        await expect(page.locator('body'), `${role} ${route} must not show tenant lock banner`).not.toContainText(LOCK_BANNER);
      }
    });
  }

  test('branch manager has bounded UI routes and cannot manage roles/settings', async ({ page, request }) => {
    await staffLogin(page, 'branch');
    for (const path of ['/admin/dashboard', '/admin/bookings', '/admin/customers', '/admin/vehicles', '/admin/drivers']) {
      await allowed(page, 'branch', path);
    }
    for (const path of ['/admin/settings', '/admin/roles', '/admin/team']) {
      await denied(page, 'branch', path);
    }

    const branch = await loginAs(request, 'branch');
    expect(branch.user.allBranches).toBe(false);
    expect(branch.user.branchIds).toHaveLength(1);
    const branches = await apiGet(request, branch.token, '/branches');
    expect(branches.status).toBe(200);
    const rows = Array.isArray(branches.body) ? branches.body : branches.body?.data ?? [];
    expect(rows).toHaveLength(1);
    expect(String(rows[0]._id)).toBe(String(branch.user.branchIds[0]));
    expect((await apiGet(request, branch.token, '/roles')).status).toBe(403);
    expect((await apiGet(request, branch.token, '/settings')).status).toBe(403);
    const createRole = await apiPost(request, branch.token, '/roles', {
      name: `Branch Mgr Escalation ${uniqueToken('bm')}`,
      permissions: ['*'],
    });
    expect(createRole.status).toBe(403);
  });

  test('fleet manager gets fleet routes and is denied finance, settings and CRM', async ({ page }) => {
    await staffLogin(page, 'fleet');
    for (const path of ['/admin/dashboard', '/admin/vehicles', '/admin/drivers', '/admin/bookings', '/admin/fleet-ops', '/admin/compliance']) {
      await allowed(page, 'fleet', path);
    }
    for (const path of ['/admin/finance', '/admin/settings', '/admin/leads', '/admin/payments']) {
      await denied(page, 'fleet', path);
    }
  });

  test('accountant gets finance routes and is denied fleet, settings and CRM', async ({ page }) => {
    await staffLogin(page, 'accountant');
    for (const path of ['/admin/dashboard', '/admin/payments', '/admin/invoices', '/admin/finance', '/admin/finance/expenses', '/admin/reports', '/admin/accounting-export']) {
      await allowed(page, 'accountant', path);
    }
    for (const path of ['/admin/vehicles', '/admin/settings', '/admin/leads']) {
      await denied(page, 'accountant', path);
    }
  });

  test('booking agent gets booking/CRM routes and is denied finance and settings', async ({ page }) => {
    await staffLogin(page, 'booking');
    for (const path of ['/admin/dashboard', '/admin/bookings', '/admin/bookings/new', '/admin/quotes', '/admin/quotes/new', '/admin/customers', '/admin/calendar']) {
      await allowed(page, 'booking', path);
    }
    for (const path of ['/admin/finance', '/admin/settings', '/admin/leads']) {
      await denied(page, 'booking', path);
    }
  });

  test('dispatcher gets dispatch/fleet routes and is denied finance and settings', async ({ page }) => {
    await staffLogin(page, 'dispatcher');
    for (const path of ['/admin/dashboard', '/admin/dispatch', '/admin/availability', '/admin/bookings', '/admin/drivers', '/admin/vehicles', '/admin/fleet-ops']) {
      await allowed(page, 'dispatcher', path);
    }
    for (const path of ['/admin/finance', '/admin/settings', '/admin/leads']) {
      await denied(page, 'dispatcher', path);
    }
  });

  test('driver is self-scoped on APIs and can open the driver portal routes', async ({ page, request }) => {
    const driver = await loginAs(request, 'driver');
    const me = await apiGet(request, driver.token, '/drivers/me');
    expect(me.status).toBe(200);
    const drivers = await apiGet(request, driver.token, '/drivers?limit=100');
    const rows = Array.isArray(drivers.body) ? drivers.body : drivers.body?.data ?? [];
    expect(rows).toHaveLength(1);
    expect(String(rows[0]._id)).toBe(String(me.body?._id));
    expect((await apiGet(request, driver.token, '/users?limit=1')).status).toBe(403);

    await staffLogin(page, 'driver');
    for (const path of ['/driver/duty', '/driver/bookings', '/driver/dispatch', '/driver/availability', '/driver/trips', '/driver/payroll', '/driver/profile', '/driver/notifications']) {
      await allowed(page, 'driver', path);
    }
  });

  test('sales creates a lead that the tenant admin sees in CRM', async ({ page, browser, request }) => {
    const sales = await loginAs(request, 'sales');
    const token = uniqueToken('rolesync');
    const name = `E2E Role Sync Lead ${token}`;
    const email = `${token}@example.com`;
    const created = await apiPost(request, sales.token, '/leads', {
      name,
      phone: randomPhone(),
      email,
      source: 'sales-e2e',
      pickup: 'Bengaluru',
      drop: 'Mysuru',
      notes: 'Sales→Admin role sync verification',
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 400)).toBe(201);

    await staffLogin(page, 'tenant');
    await allowed(page, 'tenant', '/admin/leads');
    await expect(page.locator('main')).toContainText(name, { timeout: 15_000 });

    const salesContext = await browser.newContext();
    const salesPage = await salesContext.newPage();
    try {
      await staffLogin(salesPage, 'sales');
      await allowed(salesPage, 'sales', '/sales/leads');
      await expect(salesPage.locator('body')).not.toContainText(ACCESS_DENIED);
      await salesPage.goto('/admin/finance', { waitUntil: 'domcontentloaded' });
      await expect(salesPage).toHaveURL(/\/sales\/dashboard/);
    } finally {
      await salesContext.close();
    }
  });

  test('custom role + invited staff permissions and role edits stay in sync', async ({ page, request }) => {
    const owner = await loginAs(request, 'tenant');
    const tag = uniqueToken('rolesync').replace(/[^a-z0-9]/gi, '').slice(-10);
    const roleName = `E2E Role Sync ${tag}`;
    const email = `e2e.role.sync.${tag}@example.com`;
    const phone = randomPhone();
    const password = 'RoleSync#2026!';
    let roleId = '';
    let userId = '';

    try {
      const roleRes = await apiPost(request, owner.token, '/roles', {
        name: roleName,
        description: 'E2E custom role permission sync',
        permissions: ['bookings.view'],
      });
      expect(roleRes.status).toBe(201);
      roleId = String(roleRes.body?._id || roleRes.body?.data?._id || '');
      expect(roleId).toBeTruthy();

      const userRes = await apiPost(request, owner.token, '/users', {
        name: `E2E Role Sync User ${tag}`,
        email,
        phone,
        password,
        roleIds: [roleId],
        allBranches: true,
      });
      expect(userRes.status, JSON.stringify(userRes.body).slice(0, 500)).toBe(201);
      userId = String(userRes.body?._id || userRes.body?.data?._id || '');
      const inviteToken = String(userRes.body?.inviteToken || '');
      expect(userId).toBeTruthy();
      expect(inviteToken).toBeTruthy();

      const accepted = await apiPost(request, undefined, '/auth/accept-invite', { token: inviteToken, newPassword: password });
      expect(accepted.status).toBe(200);

      const login1 = await apiPost(request, undefined, '/auth/login', { email, password });
      expect(login1.status).toBe(200);
      const token1 = String(login1.body?.accessToken || '');
      expect(token1).toBeTruthy();
      expect(login1.body.permissions).toContain('bookings.view');
      expect(login1.body.permissions).not.toContain('reports.view');

      const before = {
        bookings: await apiGet(request, token1, '/bookings?limit=1'),
        reports: await apiGet(request, token1, '/reports/financial-summary?branchId=all'),
        customers: await apiGet(request, token1, '/customers?limit=1'),
      };
      expect(before.bookings.status).toBe(200);
      expect(before.reports.status).toBe(403);
      expect(before.customers.status).toBe(403);

      // Grant permissions on the role — existing user must see them without re-login.
      const granted = await apiPatch(request, owner.token, `/roles/${roleId}`, {
        permissions: ['bookings.view', 'customers.view', 'reports.view'],
      });
      expect(granted.status).toBe(200);
      expect((await apiGet(request, token1, '/reports/financial-summary?branchId=all')).status).toBe(200);
      expect((await apiGet(request, token1, '/customers?limit=1')).status).toBe(200);

      // Revoke bookings.view — existing user must immediately lose access.
      const revoked = await apiPatch(request, owner.token, `/roles/${roleId}`, {
        permissions: ['customers.view', 'reports.view'],
      });
      expect(revoked.status).toBe(200);
      expect((await apiGet(request, token1, '/bookings?limit=1')).status).toBe(403);

      // UI login with the updated custom role reflects the new permission set.
      await page.goto('/login');
      await page.locator('#email').fill(email);
      await page.locator('#password').fill(password);
      await page.getByRole('button', { name: /sign in/i }).click();
      await page.waitForURL(/\/admin\/dashboard|\/admin\/reports|\/admin\/customers/, { timeout: 20_000 });
      await page.goto('/admin/reports', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('main')).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('body')).not.toContainText(ACCESS_DENIED);
    } finally {
      if (userId) {
        await apiPatch(request, owner.token, `/users/${userId}`, { roleIds: [] }).catch(() => undefined);
        await apiPatch(request, owner.token, `/users/${userId}/status`, { status: 'inactive' }).catch(() => undefined);
      }
      if (roleId) await apiDelete(request, owner.token, `/roles/${roleId}`).catch(() => undefined);
    }
  });
});
