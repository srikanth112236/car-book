import { test, expect, type APIRequestContext } from '@playwright/test';
import { API_BASE, apiGet, apiPatch, apiPost, loginAs } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

const CANONICAL_ROLES = [
  'SUPERADMIN',
  'SUPPORT_ENGINEER',
  'BILLING_MANAGER',
  'SALES_PARTNER',
  'TENANT_ADMIN',
  'STAFF',
  'SALES_EXECUTIVE',
  'SALES_REP',
  'DRIVER',
  'CUSTOMER',
  'VENDOR_ADMIN',
  'VENDOR_STAFF',
];

async function resetSession(page: import('@playwright/test').Page) {
  await page.context().clearCookies();
  await page
    .evaluate(() => {
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        /* ignore */
      }
    })
    .catch(() => undefined);
}

async function findRole(request: APIRequestContext, token: string, name: string): Promise<any> {
  const res = await apiGet(request, token, '/roles');
  expect(res.status).toBe(200);
  const rows = Array.isArray(res.body) ? res.body : res.body?.data ?? [];
  const role = rows.find((row: any) => row.name === name);
  expect(role, `role ${name} exists`).toBeTruthy();
  return role;
}

test.describe.configure({ timeout: 180_000 });

test.describe('Phase 8 roles, access & sync', () => {
  test('capability matrix covers all 12 roles; drift is detected, shown and synced; capability guard protects new routes', async ({
    page,
    request,
  }) => {
    const admin = await loginAs(request, 'tenant');
    const matrix = await apiGet(request, admin.token, '/marketplace/access-matrix');
    expect(matrix.status).toBe(200);
    expect(matrix.body.roles.map((r: any) => r.key).sort()).toEqual([...CANONICAL_ROLES].sort());
    expect(matrix.body.capabilities.length).toBe(16);
    const capKeys = matrix.body.capabilities.map((c: any) => c.key);
    expect(capKeys).toEqual(
      expect.arrayContaining([
        'marketplace.browse',
        'marketplace.book',
        'marketplace.alerts.manage',
        'marketplace.listings.create',
        'marketplace.bookings.accept',
        'marketplace.bookings.cancel',
        'marketplace.chat',
        'marketplace.disputes.manage',
        'marketplace.settlements.view',
      ]),
    );
    expect(matrix.body.matrix.VENDOR_ADMIN['marketplace.bookings.cancel']).toBe(true);
    expect(matrix.body.matrix.VENDOR_STAFF['marketplace.bookings.cancel']).toBe(false);
    expect(matrix.body.matrix.VENDOR_STAFF['marketplace.chat']).toBe(true);
    expect(matrix.body.matrix.VENDOR_STAFF['marketplace.listings.create']).toBe(true);
    expect(matrix.body.matrix.CUSTOMER['marketplace.alerts.manage']).toBe(true);
    expect(matrix.body.matrix.CUSTOMER['marketplace.chat']).toBe(true);
    expect(matrix.body.matrix.CUSTOMER['marketplace.listings.create']).toBe(false);
    expect(matrix.body.matrix.SUPPORT_ENGINEER['marketplace.disputes.manage']).toBe(true);
    expect(matrix.body.matrix.SUPPORT_ENGINEER['marketplace.listings.create']).toBe(false);
    expect(matrix.body.matrix.BILLING_MANAGER['marketplace.settlements.view']).toBe(true);

    // `/marketplace/me/capabilities` returns the matrix slice for authenticated staff.
    const vendor = await loginAs(request, 'vendor');
    const vendorCaps = await apiGet(request, vendor.token, '/marketplace/me/capabilities');
    expect(vendorCaps.status).toBe(200);
    expect(vendorCaps.body.role).toBe('VENDOR_ADMIN');
    expect(vendorCaps.body.capabilities).toEqual(
      expect.arrayContaining([
        'marketplace.listings.create',
        'marketplace.bookings.accept',
        'marketplace.bookings.cancel',
        'marketplace.chat',
        'marketplace.alerts.manage',
      ]),
    );
    const customer = await loginAs(request, 'customer');
    const customerCaps = await apiGet(request, customer.token, '/marketplace/me/capabilities');
    expect([401, 403]).toContain(customerCaps.status);
    const customerRoleSync = await apiPost(request, customer.token, '/marketplace/access-sync', {});
    expect([401, 403]).toContain(customerRoleSync.status);
    const vendorRoleSync = await apiPost(request, vendor.token, '/marketplace/access-sync', {});
    expect([401, 403]).toContain(vendorRoleSync.status);
    const customerMatrix = await apiGet(request, customer.token, '/marketplace/access-matrix');
    expect([401, 403]).toContain(customerMatrix.status);
    const customerSellerInbox = await apiGet(request, customer.token, '/marketplace/seller-bookings');
    expect([401, 403]).toContain(customerSellerInbox.status);

    // Introduce deliberate drift on Vendor Staff so sync has something to fix.
    const staffRole = await findRole(request, admin.token, 'Vendor Staff');
    const drifted = await apiPatch(request, admin.token, `/roles/${staffRole._id}`, {
      permissions: ['bookings.view'],
    });
    expect(drifted.status, JSON.stringify(drifted.body)).toBe(200);

    const driftStatus = await apiGet(request, admin.token, '/marketplace/access-sync');
    expect(driftStatus.status).toBe(200);
    expect(driftStatus.body.applies).toBe(true);
    expect(driftStatus.body.totalRoles).toBe(12);
    expect(driftStatus.body.inSync).toBe(false);
    const driftStaff = driftStatus.body.roles.find((role: any) => role.name === 'Vendor Staff');
    expect(driftStaff.inSync).toBe(false);
    expect(driftStaff.missingPermissions).toEqual(
      expect.arrayContaining(['marketplace.listings.manage', 'marketplace.oneway.manage']),
    );

    // UI: tenant admin opens /admin/marketplace/access, sees drift, syncs, sees 12/12 in sync.
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/marketplace/access');
    await expect(page.getByRole('heading', { name: 'Marketplace access matrix' })).toBeVisible({ timeout: 25_000 });
    const syncPanel = page.getByTestId('role-sync-panel');
    await expect(syncPanel).toBeVisible({ timeout: 20_000 });
    await expect(syncPanel.getByTestId('role-sync-status')).toContainText(/need sync/i, { timeout: 20_000 });
    const driftRow = syncPanel.locator('[data-testid="role-sync-row"][data-role="Vendor Staff"]');
    await expect(driftRow).toHaveAttribute('data-in-sync', 'false');
    await expect(driftRow).toContainText(/Needs sync/i);
    await expect(driftRow).toContainText(/marketplace\.listings\.manage/);
    await expect(page.getByText('Chat inside a booking').first()).toBeVisible();

    await syncPanel.getByTestId('sync-roles-button').click();
    await expect(page.getByText(/Roles synced — 12 system roles in sync/i)).toBeVisible({ timeout: 20_000 });
    await expect(syncPanel.getByTestId('role-sync-status')).toContainText('12/12 roles in sync');
    await expect(driftRow).toHaveAttribute('data-in-sync', 'true');
    await expect(driftRow).toContainText('In sync');

    // Role filter still works with the panel present.
    await page.getByRole('button', { name: 'Seller workspace' }).click();
    await expect(syncPanel).toBeVisible();
    await expect(page.getByText('Vendor Staff').first()).toBeVisible();

    // API confirms persisted role permissions were reconciled.
    const after = await apiGet(request, admin.token, '/marketplace/access-sync');
    expect(after.body.inSync).toBe(true);
    expect(after.body.outOfSync).toBe(0);
    const staffRoleAfter = await findRole(request, admin.token, 'Vendor Staff');
    expect(staffRoleAfter.permissions).toEqual(
      expect.arrayContaining(['marketplace.listings.view', 'marketplace.listings.manage', 'marketplace.oneway.manage']),
    );
    expect(staffRoleAfter.permissions).not.toContain('marketplace.settlements.view');

    // Vendor cannot open the admin-only access matrix page.
    await resetSession(page);
    await staffLogin(page, 'vendor');
    await page.goto('/admin/marketplace/access', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Marketplace access matrix' })).toHaveCount(0);
  });

  test('superadmin sees the global matrix with workspace-sync scoped to tenants', async ({ page, request }) => {
    const platform = await loginAs(request, 'platform');
    const matrix = await apiGet(request, platform.token, '/marketplace/access-matrix');
    expect(matrix.status).toBe(200);
    expect(matrix.body.roles).toHaveLength(12);
    const platformSync = await apiGet(request, platform.token, '/marketplace/access-sync');
    expect(platformSync.status).toBe(200);
    expect(platformSync.body.applies).toBe(false);
    expect(platformSync.body.inSync).toBe(true);
    expect(platformSync.body.roles).toEqual([]);

    // Platform role sync requires an explicit tenant companyId and succeeds.
    const noCompany = await apiPost(request, platform.token, '/marketplace/access-sync', {});
    expect(noCompany.status).toBe(400);
    const tenantSync = await apiPost(request, platform.token, '/marketplace/access-sync', {
      companyId: 'comp_demo_seed01',
    });
    expect(tenantSync.status, JSON.stringify(tenantSync.body)).toBe(201);
    expect(tenantSync.body.companyId).toBe('comp_demo_seed01');
    expect(tenantSync.body.inSync).toBe(true);

    await staffLogin(page, 'platform');
    await staffGoto(page, 'platform', '/superadmin/marketplace/access');
    await expect(page.getByRole('heading', { name: 'Marketplace access matrix' })).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId('role-sync-panel')).toBeVisible({ timeout: 20_000 });
    await expect(
      page.getByText(/Role sync applies to tenant workspaces\. The capability matrix above is global/i),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('sync-roles-button')).toHaveCount(0);
  });
});
