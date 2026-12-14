import { test, expect } from '@playwright/test';
import {
  API_BASE,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  loginAs,
  uniqueToken,
} from './helpers';

test.describe('Phase 6 — security hardening probes', () => {
  test('branch scope, compliance bypass, price safety and security headers', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const branchesRes = await apiGet(request, tenant.token, '/branches');
    const branches = branchesRes.body?.data ?? branchesRes.body ?? [];
    expect(branches.length).toBeGreaterThanOrEqual(2);
    const branchA = branches[0];
    const branchB = branches.find((b: any) => String(b._id) !== String(branchA._id));
    expect(branchB).toBeTruthy();

    const rolesRes = await apiGet(request, tenant.token, '/roles');
    const roles = rolesRes.body?.data ?? rolesRes.body ?? [];
    const adminRole = roles.find((r: any) => (r.permissions ?? []).includes('*')) ?? roles[0];
    expect(adminRole).toBeTruthy();

    const token = uniqueToken('p6-branch');
    const email = `${token}@example.com`;
    const password = 'Branch@12345';
    const createdUser = await apiPost(request, tenant.token, '/users', {
      name: `P6 Branch ${token}`,
      email,
      phone: `9${Math.floor(100000000 + Math.random() * 800000000)}`,
      password,
      roleIds: [String(adminRole._id)],
      branchIds: [String(branchA._id)],
      allBranches: false,
      status: 'active',
    });
    expect(createdUser.status).toBe(201);
    const userId = createdUser.body?._id || createdUser.body?.data?._id;
    expect(userId).toBeTruthy();

    try {
      const login = await request.post(`${API_BASE}/auth/login`, {
        data: { email, password },
      });
      expect(login.ok()).toBeTruthy();
      const session = await login.json();
      const restricted = session.accessToken;
      expect(restricted).toBeTruthy();

      const crossBranchPnl = await apiGet(
        request,
        restricted,
        `/reports/branch-pnl?branchId=${encodeURIComponent(String(branchB._id))}`,
      );
      expect(crossBranchPnl.status).toBe(403);
      const crossVehiclePnl = await apiGet(
        request,
        restricted,
        `/reports/vehicle-pnl?branchId=${encodeURIComponent(String(branchB._id))}`,
      );
      expect(crossVehiclePnl.status).toBe(403);

      const ownConsolidated = await apiGet(request, restricted, '/reports/consolidated');
      if (ownConsolidated.status === 200) {
        expect(ownConsolidated.body?.meta?.scope).toBe('branch');
        for (const row of ownConsolidated.body?.data?.branches ?? []) {
          if (row.branchId) expect(String(row.branchId)).toBe(String(branchA._id));
        }
      } else {
        expect([401, 403]).toContain(ownConsolidated.status);
      }

      const branchBVehicles = await apiGet(
        request,
        tenant.token,
        `/vehicles?branchId=${encodeURIComponent(String(branchB._id))}&limit=5`,
      );
      const otherVehicle = branchBVehicles.body?.data?.[0];
      if (otherVehicle?._id) {
        const crossAsset360 = await apiGet(
          request,
          restricted,
          `/reports/asset-360?vehicleId=${encodeURIComponent(String(otherVehicle._id))}`,
        );
        expect([403, 404]).toContain(crossAsset360.status);
      }

      // Compliance cannot be bypassed with force=true.
      const customers = await apiGet(request, tenant.token, '/customers?limit=1');
      const customer = customers.body?.data?.[0];
      if (customer?._id) {
        const reg = `TS09P6${token.slice(-6).toUpperCase()}`;
        const bus = await apiPost(request, tenant.token, '/vehicles', {
          registrationNumber: reg,
          assetClass: 'bus',
          attrs: {
            seats: 32,
            seatLayout: '2x2',
            ac: true,
            permitType: 'contract',
            gps: true,
            speedGovernor: true,
            conductorRequired: true,
          },
          compliance: {},
          branchId: String(branchA._id),
        });
        expect([200, 201]).toContain(bus.status);
        const busId = bus.body?._id || bus.body?.data?._id;

        const forced = await apiPost(request, tenant.token, '/bookings', {
          bookingType: 'one-way',
          branchId: String(branchA._id),
          customerId: String(customer._id),
          vehicleId: String(busId),
          withDriver: true,
          force: true,
          trip: { pickup: 'Hyderabad', drop: 'Warangal', passengers: 2 },
          manifest: [{ name: 'Compliance Probe A' }, { name: 'Compliance Probe B' }],
        });
        expect([400, 403]).toContain(forced.status);
        expect(String(forced.body?.message || '')).toMatch(/compliance|policy|document|blocked/i);

        await apiDelete(request, tenant.token, `/vehicles/${busId}`).catch(() => undefined);
      }

      // Client price fields must not be trusted as a server total.
      const quote = await apiPost(request, tenant.token, '/quotes', {
        branchId: String(branchA._id),
        vehicleCategory: 'Sedan',
        assetClass: 'car',
        bookingType: 'one-way',
        trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
        estimatedKm: 20,
        discount: 999999999,
      });
      if ([200, 201].includes(quote.status)) {
        expect(Number(quote.body?.total)).toBeGreaterThanOrEqual(0);
        expect(Number(quote.body?.total)).not.toBe(0 - 999999999);
      }

      // Security headers are present on the API surface.
      const health = await request.get(`${API_BASE}/health`);
      expect(health.ok()).toBeTruthy();
      const headers = health.headers();
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(Boolean(headers['content-security-policy'] || headers['x-frame-options'])).toBe(true);
    } finally {
      await apiPatch(request, tenant.token, `/users/${userId}`, { allBranches: true, branchIds: [] });
      await apiPatch(request, tenant.token, `/users/${userId}/status`, { status: 'inactive' });
    }
  });

  test('new fleet/report endpoints are tenant-isolated', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const stamp = Date.now().toString(36);
    const createdTenantIds: string[] = [];

    const createTenant = async (suffix: string, phone: string) => {
      const res = await apiPost(request, platform.token, '/superadmin/tenants', {
        name: `P6 Isolation ${suffix} ${stamp}`,
        adminEmail: `p6-${suffix}-${stamp}@example.com`,
        adminPhone: phone,
        locationAccessMode: 'multi',
        locationLimit: 2,
      });
      expect([200, 201]).toContain(res.status);
      const tenant = res.body?.tenant;
      const tempPassword = res.body?.tempPassword;
      createdTenantIds.push(String(tenant._id));
      await apiPatch(request, platform.token, `/superadmin/tenants/${tenant._id}/status`, { status: 'active' });
      return {
        email: `p6-${suffix}-${stamp}@example.com`,
        password: String(tempPassword),
      };
    };

    const loginTenant = async (email: string, password: string) => {
      let res = await request.post(`${API_BASE}/auth/login`, { data: { email, password } });
      let body = await res.json();
      if (body.requiresWorkspaceSelection) {
        res = await request.post(`${API_BASE}/auth/login`, {
          data: { email, password, companyId: body.workspaces?.[0]?.companyId },
        });
        body = await res.json();
      }
      expect(res.ok()).toBeTruthy();
      return body.accessToken as string;
    };

    const a = await createTenant('a', `7${String(Date.now()).slice(-9)}`);
    const b = await createTenant('b', `6${String(Date.now() + 1).slice(-9)}`);
    const tokenA = await loginTenant(a.email, a.password);
    const tokenB = await loginTenant(b.email, b.password);

    const reg = `P6ISO${stamp.toUpperCase()}`.slice(0, 14);
    const vehicle = await apiPost(request, tokenA, '/vehicles', {
      registrationNumber: reg,
      assetClass: 'car',
      make: 'Isolation',
      model: 'Probe',
    });
    expect([200, 201]).toContain(vehicle.status);
    const vehicleId = vehicle.body?._id || vehicle.body?.data?._id;
    expect(vehicleId).toBeTruthy();

    const direct = await apiGet(request, tokenB, `/vehicles/${vehicleId}`);
    expect([403, 404]).toContain(direct.status);

    const asset360 = await apiGet(request, tokenB, `/reports/asset-360?vehicleId=${vehicleId}`);
    expect([403, 404]).toContain(asset360.status);

    for (const path of [
      `/fuel-logs?vehicleId=${vehicleId}`,
      `/maintenance-plans?vehicleId=${vehicleId}`,
      `/incidents?vehicleId=${vehicleId}`,
      `/tyres?vehicleId=${vehicleId}`,
    ]) {
      const res = await apiGet(request, tokenB, path);
      expect(res.status).toBe(200);
      const rows = res.body?.data ?? res.body ?? [];
      expect(Array.isArray(rows) ? rows.length === 0 : true).toBe(true);
    }

    const crossFuel = await apiPost(request, tokenB, '/fuel-logs', {
      vehicleId,
      litres: 10,
      amount: 1000,
      odometer: 100,
    });
    expect([400, 403, 404]).toContain(crossFuel.status);

    const crossPnl = await apiGet(request, tokenB, `/reports/branch-pnl`);
    expect(crossPnl.status).toBe(200);
    for (const row of crossPnl.body?.data ?? []) {
      expect(row.branchId).not.toBe(vehicle.body?.branchId);
    }

    for (const id of createdTenantIds) {
      await request.delete(`${API_BASE}/superadmin/tenants/${id}`, {
        headers: { Authorization: `Bearer ${platform.token}` },
      }).catch(() => null);
    }
  });
});
