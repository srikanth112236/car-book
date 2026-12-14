import { test, expect } from '@playwright/test';
import { API_BASE, apiGet, apiPatch, apiPost, loginAs } from './helpers';

/**
 * True two-tenant isolation (the other e2e suites use a single seeded tenant).
 * Creates two platform-managed workspaces, activates them, then proves that a
 * record created in A is invisible to B by id, by list search, and despite a
 * spoofed x-company-id header.
 */
test.describe('Two-tenant isolation', () => {
  test('tenant A records never leak into tenant B', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const stamp = Date.now().toString(36);
    const password = 'TenantIso#2026!';
    const createdTenantIds: string[] = [];

    const createTenant = async (suffix: string, phone: string) => {
      const res = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: `Isolation ${suffix} ${stamp}`,
        adminEmail: `iso-${suffix}-${stamp}@example.com`,
        adminPhone: phone,
        locationAccessMode: 'multi',
        locationLimit: 2,
      });
      expect([200, 201]).toContain(res.status);
      const tenant = res.body?.tenant;
      const tempPassword = res.body?.tempPassword;
      expect(tenant?._id, `tenant ${suffix}`).toBeTruthy();
      expect(tempPassword, `temp password ${suffix}`).toBeTruthy();
      createdTenantIds.push(String(tenant._id));
      const activated = await apiPatch(
        request,
        platform.token,
        `/superadmin/tenants/${tenant._id}/status`,
        { status: 'active' },
      );
      expect([200, 204]).toContain(activated.status);
      return {
        email: `iso-${suffix}-${stamp}@example.com`,
        tempPassword: String(tempPassword),
        companyId: String(tenant.companyId),
      };
    };

    const phoneA = `9${String(Date.now()).slice(-9)}`;
    const phoneB = `8${String(Date.now() + 1).slice(-9)}`;
    const aTenant = await createTenant('a', phoneA);
    const bTenant = await createTenant('b', phoneB);

    const login = async (email: string, pwd: string) => {
      const res = await request.post(`${API_BASE}/auth/login`, {
        data: { email, password: pwd, companyId: undefined },
      });
      expect(res.ok(), `login ${email}: ${res.status()} ${await res.text()}`).toBeTruthy();
      const body = await res.json();
      if (body.requiresWorkspaceSelection) {
        const pick = await request.post(`${API_BASE}/auth/login`, {
          data: { email, password: pwd, companyId: body.workspaces?.[0]?.companyId },
        });
        expect(pick.ok()).toBeTruthy();
        return pick.json();
      }
      return body;
    };

    const a = await login(aTenant.email, aTenant.tempPassword);
    const b = await login(bTenant.email, bTenant.tempPassword);
    expect(a.user.companyId).not.toBe(b.user.companyId);

    const created = await apiPost(request, a.accessToken, '/leads', {
      name: `Secret Lead ${stamp}`,
      phone: phoneA,
      source: 'e2e',
      pickup: 'Hyderabad',
      drop: 'Bengaluru',
    });
    expect([200, 201]).toContain(created.status);
    const leadId = created.body?._id || created.body?.data?._id;
    expect(leadId).toBeTruthy();

    // B cannot read A's record by id.
    const direct = await apiGet(request, b.accessToken, `/leads/${leadId}`);
    expect([403, 404]).toContain(direct.status);

    // B cannot find A's record by search.
    const list = await apiGet(request, b.accessToken, `/leads?limit=50&search=${encodeURIComponent(phoneA)}`);
    expect(list.status).toBe(200);
    const rows = list.body?.data ?? list.body ?? [];
    expect(rows.some((r: any) => String(r._id) === String(leadId))).toBe(false);

    // Spoofing A's company header must not change B's scope.
    const spoof = await apiGet(request, b.accessToken, `/leads?limit=50`, {
      'x-company-id': a.user.companyId,
    });
    expect(spoof.status).toBe(200);
    const spoofRows = spoof.body?.data ?? [];
    expect(spoofRows.every((r: any) => r.companyId === b.user.companyId)).toBe(true);

    // A can still read its own record.
    const own = await apiGet(request, a.accessToken, `/leads/${leadId}`);
    expect(own.status).toBe(200);

    // Cleanup.
    for (const id of createdTenantIds) {
      await request.delete(`${API_BASE}/superadmin/tenants/${id}`, {
        headers: { Authorization: `Bearer ${platform.token}` },
      }).catch(() => null);
    }
  });
});
