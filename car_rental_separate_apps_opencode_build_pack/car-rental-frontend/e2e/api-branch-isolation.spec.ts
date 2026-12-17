import { test, expect } from '@playwright/test';
import {
  API_BASE,
  COMPANY_ID,
  apiGet,
  apiPatch,
  apiPost,
  loginAs,
  uniqueToken,
} from './helpers';

/**
 * Regression suite for the multi-branch security boundary.
 *
 * A temporary branch-restricted staff user is created, then every core
 * cross-branch read/write path is exercised. The user is deactivated in a
 * finally block so the demo tenant keeps its normal seed state.
 */
test.describe('Branch isolation', () => {
  test('invoices stay branch-owned and paid amounts match their booking', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const invoices = await apiGet(request, tenant.token, '/invoices?limit=100');
    expect(invoices.status).toBe(200);
    const rows = invoices.body?.data ?? [];
    expect(rows.length).toBeGreaterThan(0);
    for (const invoice of rows) {
      expect(invoice.branchId, `invoice ${invoice.invoiceNumber} branch`).toBeTruthy();
    }
    for (const invoice of rows.slice(0, 10)) {
      if (!invoice.bookingId) continue;
      const booking = await apiGet(request, tenant.token, `/bookings/${invoice.bookingId}`);
      // Historical invoices can outlive bookings removed by E2E sweeps; the
      // isolation guarantee only applies while the booking still exists.
      if (booking.status === 404) continue;
      expect(booking.status).toBe(200);
      expect(Number(invoice.paid)).toBeCloseTo(Number(booking.body?.paymentSummary?.paid ?? 0), 2);
    }
  });

  test('restricted staff cannot read or mutate another branch', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');

    const branchesRes = await apiGet(request, tenant.token, '/branches');
    expect(branchesRes.status).toBe(200);
    const branches = Array.isArray(branchesRes.body) ? branchesRes.body : branchesRes.body?.data;
    expect(Array.isArray(branches)).toBeTruthy();
    expect(branches.length).toBeGreaterThanOrEqual(2);
    const branchA = branches[0];
    const branchB = branches.find((b: any) => String(b._id || b.id) !== String(branchA._id || branchA.id));
    expect(branchB).toBeTruthy();
    const branchAId = String(branchA._id || branchA.id);
    const branchBId = String(branchB._id || branchB.id);

    const rolesRes = await apiGet(request, tenant.token, '/roles');
    const roles = Array.isArray(rolesRes.body) ? rolesRes.body : rolesRes.body?.data;
    expect(Array.isArray(roles)).toBeTruthy();
    const adminRole = roles.find((r: any) => (r.permissions ?? []).includes('*')) ?? roles[0];
    expect(adminRole).toBeTruthy();

    const token = uniqueToken('e2e-branch');
    const email = `${token}@example.com`;
    const password = 'Branch@12345';
    const created = await apiPost(request, tenant.token, '/users', {
      name: `E2E Branch ${token}`,
      email,
      phone: `9${Math.floor(100000000 + Math.random() * 800000000)}`,
      password,
      roleIds: [String(adminRole._id)],
      branchIds: [branchAId],
      allBranches: false,
      status: 'active',
    });
    expect(created.status).toBe(201);
    const userId = created.body?._id || created.body?.data?._id;
    expect(userId).toBeTruthy();

    try {
      const login = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      expect([200, 201]).toContain(login.status);
      const session = await login.json();
      const restrictedToken = session.accessToken;
      expect(restrictedToken).toBeTruthy();

      // A branch-scoped user may read their own branch.
      const ownBookings = await apiGet(request, restrictedToken, `/bookings?branchId=${branchAId}&limit=5`);
      expect(ownBookings.status).toBe(200);
      for (const row of ownBookings.body?.data ?? []) {
        if (row.branchId) expect(String(row.branchId)).toBe(branchAId);
      }

      // Querying another branch must be denied.
      const otherBookings = await apiGet(request, restrictedToken, `/bookings?branchId=${branchBId}&limit=1`);
      expect(otherBookings.status).toBe(403);

      // Detail lookup by another branch's ID must be denied.
      const adminOther = await apiGet(request, tenant.token, `/bookings?branchId=${branchBId}&limit=1`);
      expect(adminOther.status).toBe(200);
      const otherBooking = adminOther.body?.data?.[0];
      expect(otherBooking?._id).toBeTruthy();
      const crossBooking = await apiGet(request, restrictedToken, `/bookings/${otherBooking._id}`);
      expect(crossBooking.status).toBe(403);

      // Finance endpoints must not accept another branch.
      const crossInvoices = await apiGet(request, restrictedToken, `/invoices?branchId=${branchBId}`);
      expect(crossInvoices.status).toBe(403);
      const crossPayments = await apiGet(request, restrictedToken, `/payments?branchId=${branchBId}`);
      expect(crossPayments.status).toBe(403);

      // Search must not erase the branch fence on vehicles.
      const vehicleSearch = await apiGet(request, restrictedToken, '/vehicles?search=a&limit=100');
      expect(vehicleSearch.status).toBe(200);
      for (const row of vehicleSearch.body?.data ?? []) {
        if (row.branchId) expect(String(row.branchId)).toBe(branchAId);
      }

      // Export summary must be branch-scoped and never count all branches.
      const exportSummary = await apiGet(request, restrictedToken, '/settings/export/summary?range=all');
      expect(exportSummary.status).toBe(200);
      const branchACount = ownBookings.body?.meta?.total ?? 0;
      expect(Number(exportSummary.body?.totalBookings ?? 0)).toBeLessThanOrEqual(branchACount);

      // Export must not let the same user request another branch.
      const crossExport = await apiGet(request, restrictedToken, `/settings/export/summary?range=all&branchId=${branchBId}`);
      expect(crossExport.status).toBe(403);
    } finally {
      await apiPatch(request, tenant.token, `/users/${userId}`, { allBranches: true, branchIds: [] });
      await apiPatch(request, tenant.token, `/users/${userId}/status`, { status: 'inactive' });
    }
  });
});
