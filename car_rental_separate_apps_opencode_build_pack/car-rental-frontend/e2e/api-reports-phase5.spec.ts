import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, uniqueToken } from './helpers';

test.describe('Phase 5 — consolidated reports, 360 views and branch totals', () => {
  test('branch P&L equals consolidated totals and 360/report endpoints return scoped data', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const branches = await apiGet(request, tenant.token, '/branches');
    const branchRows = branches.body?.data ?? branches.body ?? [];
    const branchId = branchRows[0]?._id;
    expect(branchId).toBeTruthy();

    const branchPnl = await apiGet(request, tenant.token, '/reports/branch-pnl');
    expect(branchPnl.status).toBe(200);
    const rows = branchPnl.body?.data ?? [];
    const summary = branchPnl.body?.summary ?? {};
    const sum = (key: string) => rows.reduce((acc: number, row: any) => acc + Number(row[key] ?? 0), 0);
    const expectCurrency = (actual: number, expected: number) =>
      expect(Math.abs(Number(actual) - Number(expected))).toBeLessThan(1);
    expectCurrency(sum('revenue'), Number(summary.revenue ?? 0));
    expectCurrency(sum('operatingExpenses'), Number(summary.operatingExpenses ?? 0));
    expectCurrency(sum('assetCost'), Number(summary.assetCost ?? 0));
    expectCurrency(sum('netProfit'), Number(summary.netProfit ?? 0));
    expect(branchPnl.body?.meta?.branchTotalsEqualConsolidated).toBe(true);

    const consolidated = await apiGet(request, tenant.token, '/reports/consolidated');
    expect(consolidated.status).toBe(200);
    const c = consolidated.body?.data ?? {};
    expect(Array.isArray(c.branches)).toBe(true);
    expectCurrency(c.branchTotals?.revenue, Number(summary.revenue ?? 0));
    expectCurrency(c.branchTotals?.netProfit, Number(summary.netProfit ?? 0));
    expect(Array.isArray(c.assetClasses)).toBe(true);
    expect(c.compliance).toHaveProperty('blocked');
    expect(c.fuel).toHaveProperty('litres');
    expect(c.maintenance).toHaveProperty('totalOperating');
    expect(c.gst).toHaveProperty('total');
    expect(consolidated.body?.meta?.branchTotalsEqualConsolidated).toBe(true);

    const classes = await apiGet(request, tenant.token, '/reports/asset-class-utilisation');
    expect(classes.status).toBe(200);
    expect(Array.isArray(classes.body?.data)).toBe(true);

    const compliance = await apiGet(request, tenant.token, '/reports/compliance-expiry');
    expect(compliance.status).toBe(200);
    expect(Array.isArray(compliance.body?.data)).toBe(true);
    expect(compliance.body?.summary).toHaveProperty('blocked');

    const fuel = await apiGet(request, tenant.token, '/reports/fuel-efficiency');
    expect(fuel.status).toBe(200);
    expect(Array.isArray(fuel.body?.data)).toBe(true);
    expect(fuel.body?.summary).toHaveProperty('avgKmPerLitre');

    const maintenance = await apiGet(request, tenant.token, '/reports/maintenance-cost');
    expect(maintenance.status).toBe(200);
    expect(Array.isArray(maintenance.body?.data)).toBe(true);
    expect(maintenance.body?.summary).toHaveProperty('totalOperating');

    const token = uniqueToken('p5');
    const registrationNumber = `TS09P5${token.slice(-6).toUpperCase()}`;
    const vehicle = await apiPost(request, tenant.token, '/vehicles', {
      registrationNumber,
      assetClass: 'car',
      make: 'E2E',
      model: 'Phase 5',
      categoryId: 'Sedan',
      branchId,
      currentKm: 1200,
    });
    expect([200, 201]).toContain(vehicle.status);
    const vehicleId = vehicle.body?._id || vehicle.body?.data?._id;
    expect(vehicleId).toBeTruthy();
    await apiPatch(request, tenant.token, `/vehicles/${vehicleId}`, {
      financials: {
        financeType: 'owned',
        purchasePrice: 800_000,
        purchaseDate: '2025-06-01',
        residualValue: 80_000,
        usefulLifeYears: 5,
      },
    });

    const asset360 = await apiGet(request, tenant.token, `/reports/asset-360?vehicleId=${vehicleId}`);
    expect(asset360.status).toBe(200);
    expect(String(asset360.body?.data?.vehicle?._id)).toBe(String(vehicleId));
    expect(asset360.body?.data?.pnl).toHaveProperty('assetCost');
    expect(asset360.body?.data?.compliance).toHaveProperty('allowed');

    const drivers = await apiGet(request, tenant.token, '/drivers?limit=1');
    const driverRows = Array.isArray(drivers.body) ? drivers.body : drivers.body?.data ?? [];
    if (driverRows[0]?._id) {
      const operator360 = await apiGet(
        request,
        tenant.token,
        `/reports/operator-360?driverId=${encodeURIComponent(driverRows[0]._id)}`,
      );
      expect(operator360.status).toBe(200);
      expect(operator360.body?.data?.driver?._id).toBeTruthy();
      expect(Array.isArray(operator360.body?.data?.eligibility)).toBe(true);
    }

    // Restricted branch staff must not see an unscoped consolidated view.
    const branchSession = await loginAs(request, 'branch');
    const branchConsolidated = await apiGet(request, branchSession.token, '/reports/consolidated');
    if (branchConsolidated.status === 200) {
      expect(branchConsolidated.body?.meta?.scope).toBe('branch');
      const allowed = new Set((branchSession.user?.branchIds ?? []).map(String));
      for (const row of branchConsolidated.body?.data?.branches ?? []) {
        if (row.branchId) expect(allowed.has(String(row.branchId))).toBe(true);
      }
    } else {
      expect(branchConsolidated.status).toBe(403);
    }

    await apiDelete(request, tenant.token, `/vehicles/${vehicleId}`).catch(() => undefined);
  });
});
