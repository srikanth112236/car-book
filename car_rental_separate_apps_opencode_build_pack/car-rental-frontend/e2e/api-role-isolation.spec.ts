import { test, expect } from '@playwright/test';
import { apiGet, apiPost, loginAs } from './helpers';

/**
 * Role-boundary regression suite added after the 2026 all-role audit.
 *
 * It verifies the fixes that cannot be covered by a single tenant-admin
 * login: branch-manager fencing, self-scoped drivers, customer denial on
 * staff surfaces, assigned-only support, partner payout authority and the
 * platform superadmin's tenant-data boundary.
 */
test.describe('Role boundaries', () => {
  test('branch manager sees one branch and only that branch records', async ({ request }) => {
    const branch = await loginAs(request, 'branch');
    expect(branch.user.allBranches).toBe(false);
    expect(branch.user.branchIds).toHaveLength(1);

    const branches = await apiGet(request, branch.token, '/branches');
    expect(branches.status).toBe(200);
    const branchRows = Array.isArray(branches.body) ? branches.body : branches.body?.data ?? [];
    expect(branchRows).toHaveLength(1);
    expect(String(branchRows[0]._id)).toBe(String(branch.user.branchIds[0]));

    for (const [path, field] of [
      ['/bookings?limit=100', 'branchId'],
      ['/customers?limit=100', 'branchId'],
      ['/vehicles?limit=100', 'branchId'],
      ['/drivers?limit=100', 'branchIds'],
    ] as const) {
      const result = await apiGet(request, branch.token, path);
      expect(result.status, path).toBe(200);
      const rows = result.body?.data ?? result.body ?? [];
      for (const row of rows) {
        const value = field === 'branchIds' ? (row.branchIds ?? [])[0] : row.branchId;
        if (value) expect(String(value), `${path} row`).toBe(String(branch.user.branchIds[0]));
      }
    }

    const ownBranchQuery = await apiGet(request, branch.token, `/bookings?branchId=${branch.user.branchIds[0]}`);
    expect(ownBranchQuery.status).toBe(200);
  });

  test('driver is self-scoped and can use duty/profile APIs', async ({ request }) => {
    const driver = await loginAs(request, 'driver');
    expect(String(driver.user.role).toUpperCase()).toBe('DRIVER');

    const me = await apiGet(request, driver.token, '/drivers/me');
    expect(me.status).toBe(200);
    expect(me.body?.email).toBe(driver.user.email);

    const drivers = await apiGet(request, driver.token, '/drivers?limit=100');
    expect(drivers.status).toBe(200);
    const driversRows = Array.isArray(drivers.body) ? drivers.body : drivers.body?.data ?? [];
    expect(driversRows).toHaveLength(1);
    expect(String(driversRows[0]._id)).toBe(String(me.body?._id));

    const bookings = await apiGet(request, driver.token, '/bookings?limit=100');
    expect(bookings.status).toBe(200);
    const bookingRows = bookings.body?.data ?? [];
    for (const row of bookingRows) {
      expect(String(row.driverId)).toBe(String(me.body?._id));
    }

    const duty = await request.patch(`${process.env.E2E_API_URL ?? 'http://localhost:4100/api/v1'}/drivers/me/status`, {
      headers: { Authorization: `Bearer ${driver.token}` },
      data: { status: 'Available' },
    });
    expect(duty.status()).toBe(200);

    const staffOnly = await apiGet(request, driver.token, '/users?limit=1');
    expect(staffOnly.status).toBe(403);
  });

  test('customer is denied staff notification and branch surfaces', async ({ request }) => {
    const customer = await loginAs(request, 'customer');
    for (const path of ['/notifications', '/branches', '/bookings', '/customers', '/vehicles']) {
      const result = await apiGet(request, customer.token, path);
      expect(result.status, path).toBe(403);
    }
  });

  test('sales executive gets CRM/customer permissions but no finance or user admin', async ({ request }) => {
    const sales = await loginAs(request, 'sales');
    for (const path of ['/leads?limit=1', '/customers?limit=1', '/quotes?limit=1', '/bookings?limit=1']) {
      const result = await apiGet(request, sales.token, path);
      expect(result.status, path).toBe(200);
    }
    for (const path of ['/payments?limit=1', '/invoices?limit=1', '/users?limit=1', '/roles']) {
      const result = await apiGet(request, sales.token, path);
      expect(result.status, path).toBe(403);
    }
  });

  test('support is limited to assigned tenants while tenant admin stays own-tenant', async ({ request }) => {
    const support = await loginAs(request, 'support');
    const supportTickets = await apiGet(request, support.token, '/superadmin/support-tickets');
    expect(supportTickets.status).toBe(200);
    const rows = Array.isArray(supportTickets.body) ? supportTickets.body : supportTickets.body?.data ?? [];
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect([String(row.companyId), String(row.tenantId)]).toContain('comp_demo_seed01');
    }

    const assigned = await apiGet(request, support.token, '/superadmin/tenant-support/comp_demo_seed01');
    expect(assigned.status).toBe(200);
    const unassigned = await apiGet(request, support.token, '/superadmin/tenant-support/COMP-101');
    expect(unassigned.status).toBe(403);
    const payouts = await apiGet(request, support.token, '/superadmin/tenant-payouts/comp_demo_seed01');
    expect(payouts.status).toBe(403);

    // Impersonation is audited: the API requires an explicit reason (min 5 chars).
    const session = await apiPost(
      request,
      support.token,
      '/superadmin/tenants/comp_demo_seed01/impersonate',
      { reason: 'Ticket investigation', minutes: 10 },
    );
    expect([200, 201]).toContain(session.status);
    expect(session.body?.accessToken).toBeTruthy();
    const tenantBusiness = await apiGet(request, session.body.accessToken, '/bookings?limit=1');
    expect(tenantBusiness.status).toBe(200);

    const tenant = await loginAs(request, 'tenant');
    const own = await apiGet(request, tenant.token, '/superadmin/tenant-support/comp_demo_seed01');
    expect(own.status).toBe(200);
    const crossTenant = await apiGet(request, tenant.token, '/superadmin/tenant-support/COMP-101');
    expect(crossTenant.status).toBe(403);
    const crossPayout = await apiGet(request, tenant.token, '/superadmin/tenant-payouts/COMP-101');
    expect(crossPayout.status).toBe(403);
  });

  test('partner cannot approve payouts or read platform commission analytics', async ({ request }) => {
    const partner = await loginAs(request, 'partner');
    const dashboard = await apiGet(request, partner.token, '/superadmin/partner-dashboard');
    expect(dashboard.status).toBe(200);

    const commissions = await apiGet(request, partner.token, '/superadmin/partner-commissions-analytics');
    expect(commissions.status).toBe(403);
    const approve = await apiPost(request, partner.token, '/superadmin/partner-payouts/not-real/approve', {});
    expect(approve.status).toBe(403);

    const billing = await loginAs(request, 'billing');
    const financeView = await apiGet(request, billing.token, '/superadmin/partner-commissions-analytics');
    expect(financeView.status).toBe(200);
  });

  test('support gets live analytics/diagnostics only for assigned tenants', async ({ request }) => {
    const support = await loginAs(request, 'support');
    const analytics = await apiGet(request, support.token, '/superadmin/support-analytics');
    expect(analytics.status).toBe(200);
    expect(analytics.body?.totals?.total).toBeGreaterThan(0);

    const diagnostics = await apiGet(request, support.token, '/superadmin/support-diagnostics/comp_demo_seed01');
    expect(diagnostics.status).toBe(200);
    expect(diagnostics.body?.database?.status).toBe('CONNECTED');
    expect(diagnostics.body?.companyId).toBe('comp_demo_seed01');

    const other = await apiGet(request, support.token, '/superadmin/support-diagnostics/COMP-101');
    expect(other.status).toBe(403);
  });

  test('customer notification feed is server-backed and scoped to the customer', async ({ request }) => {
    const owner = await loginAs(request, 'tenant');
    const customer = await loginAs(request, 'customer');
    const customers = await apiGet(request, owner.token, '/customers?search=srikanth&limit=5');
    const row = (customers.body?.data ?? [])[0];
    expect(row?._id).toBeTruthy();

    const title = `Notification sync ${Date.now()}`;
    const sent = await apiPost(request, owner.token, '/notifications/send', {
      event: 'manual',
      title,
      body: 'Customer portal server notification test',
      customerId: row._id,
      data: { link: '/customer/bookings' },
    });
    expect([200, 201]).toContain(sent.status);

    const feed = await apiGet(request, customer.token, '/portal/notifications');
    expect(feed.status).toBe(200);
    const match = (feed.body ?? []).find((item: any) => item.title === title);
    expect(match?.id).toBeTruthy();
    expect(match?.type).toBe('offer');

    const read = await apiPost(request, customer.token, `/portal/notifications/${match.id}/read`, {});
    expect([200, 201]).toContain(read.status);
  });

  test('branch transfer dry-run and complete export collections are available', async ({ request }) => {
    const owner = await loginAs(request, 'tenant');
    const branches = await apiGet(request, owner.token, '/branches');
    const rows = Array.isArray(branches.body) ? branches.body : branches.body?.data ?? [];
    expect(rows.length).toBeGreaterThanOrEqual(2);

    const transfer = await apiPost(request, owner.token, `/branches/${rows[0]._id}/transfer`, {
      targetBranchId: rows[1]._id,
      entities: ['bookings', 'customers'],
      dryRun: true,
    });
    expect([200, 201]).toContain(transfer.status);
    expect(transfer.body?.dryRun).toBe(true);
    expect(transfer.body?.counts?.bookings).toBeGreaterThanOrEqual(0);
    expect(transfer.body?.counts?.customers).toBeGreaterThanOrEqual(0);

    const summary = await apiGet(request, owner.token, '/settings/export/summary?range=all');
    expect(summary.status).toBe(200);
    for (const key of ['branches', 'staff', 'roles', 'subscriptions', 'offers', 'referrals']) {
      expect(summary.body?.counts?.[key], `export ${key}`).toBeGreaterThanOrEqual(0);
    }
  });

  test('public signup rejects bot honeypot and invalid verification tokens', async ({ request }) => {
    const bot = await apiPost(request, undefined, '/auth/register', {
      name: 'Bot Owner',
      email: `bot.${Date.now()}@example.com`,
      phone: '+91 9000000000',
      password: 'Strong@1234',
      companyName: 'Bot Company',
      website: 'https://spam.example.com',
    });
    expect(bot.status).toBe(400);

    const badToken = await apiPost(request, undefined, '/auth/verify-email', { token: 'not-a-real-token' });
    expect(badToken.status).toBe(400);
  });

  test('platform gateway health reports configured providers instead of synthetic quotas', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const health = await apiGet(request, platform.token, '/superadmin/gateway-health');
    expect(health.status).toBe(200);
    for (const key of ['dltSms', 'whatsApp', 'emailSmtp', 'push']) {
      expect(typeof health.body?.[key]?.configured, `${key}.configured`).toBe('boolean');
      expect(['CONFIGURED', 'NOT_CONFIGURED']).toContain(health.body?.[key]?.status);
    }
    expect(health.body?.dltSms?.creditsRemaining).toBeUndefined();
    expect(health.body?.emailSmtp?.dailyQuotaUsed).toBeUndefined();
  });

  test('platform superadmin cannot read or open tenant business detail', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const tenant = await loginAs(request, 'tenant');

    const platformBookings = await apiGet(request, platform.token, '/bookings?limit=5');
    expect(platformBookings.status).toBe(200);
    expect(platformBookings.body?.data ?? []).toHaveLength(0);

    const tenantBookings = await apiGet(request, tenant.token, '/bookings?limit=1');
    const booking = tenantBookings.body?.data?.[0];
    expect(booking?._id).toBeTruthy();
    const detail = await apiGet(request, platform.token, `/bookings/${booking._id}`);
    expect([403, 404]).toContain(detail.status);

    const tenantCustomers = await apiGet(request, tenant.token, '/customers?limit=1');
    const customer = tenantCustomers.body?.data?.[0];
    if (customer?._id) {
      const customerDetail = await apiGet(request, platform.token, `/customers/${customer._id}`);
      expect([403, 404]).toContain(customerDetail.status);
    }

    const tenants = await apiGet(request, platform.token, '/superadmin/tenants');
    expect(tenants.status).toBe(200);
    const demo = (tenants.body?.data ?? tenants.body ?? []).find(
      (row: any) => String(row.companyId) === 'comp_demo_seed01',
    );
    expect(demo?._id).toBeTruthy();
    const impersonation = await apiPost(
      request,
      platform.token,
      `/superadmin/tenants/${demo._id}/impersonate`,
      {},
    );
    expect(impersonation.status).toBe(403);
  });
});
