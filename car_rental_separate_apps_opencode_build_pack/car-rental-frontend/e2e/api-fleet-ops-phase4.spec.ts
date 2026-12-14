import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, uniqueToken } from './helpers';

test.describe('Phase 4 — fleet operations, downtime and asset P&L', () => {
  test('maintenance, fuel, tyres, incidents and telematics reconcile to P&L', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const branches = await apiGet(request, tenant.token, '/branches');
    const branchRows = branches.body?.data ?? branches.body ?? [];
    const branchId = branchRows[0]?._id;
    expect(branchId).toBeTruthy();

    const token = uniqueToken('p4');
    const registrationNumber = `TS09P4${token.slice(-6).toUpperCase()}`;
    const vehicle = await apiPost(request, tenant.token, '/vehicles', {
      registrationNumber,
      assetClass: 'car',
      make: 'E2E',
      model: 'Phase 4',
      categoryId: 'Sedan',
      branchId,
      currentKm: 5000,
    });
    expect([200, 201]).toContain(vehicle.status);
    const vehicleId = vehicle.body?._id || vehicle.body?.data?._id;
    expect(vehicleId).toBeTruthy();

    // Cars are compliance-enforced in the demo tenant (rc/insurance/puc):
    // without valid documents the vehicle stays unavailable after downtime ends.
    for (const type of ['rc', 'insurance', 'puc']) {
      const doc = await apiPost(request, tenant.token, `/vehicles/${vehicleId}/compliance`, {
        type,
        policyNo: `E2E-${type.toUpperCase()}`,
        provider: 'E2E Provider',
        validTo: new Date(Date.now() + 365 * 86400000).toISOString(),
      });
      expect([200, 201], `${type} compliance doc`).toContain(doc.status);
    }

    // Structured financials feed the asset P&L.
    const financials = await apiPatch(request, tenant.token, `/vehicles/${vehicleId}`, {
      financials: {
        financeType: 'owned',
        purchasePrice: 1_000_000,
        purchaseDate: '2025-01-01',
        residualValue: 100_000,
        usefulLifeYears: 5,
      },
    });
    expect([200, 201]).toContain(financials.status);

    // A due preventive plan.
    const plan = await apiPost(request, tenant.token, '/maintenance-plans', {
      vehicleId,
      name: 'E2E 1,000 km check',
      type: 'service',
      intervalKm: 1000,
      intervalDays: 30,
      lastServiceKm: 0,
    });
    expect([200, 201]).toContain(plan.status);
    const planId = plan.body?._id || plan.body?.data?._id;
    expect(planId).toBeTruthy();

    const due = await apiGet(request, tenant.token, `/maintenance-plans/due?vehicleId=${vehicleId}`);
    expect(due.status).toBe(200);
    const dueRows = due.body?.data ?? due.body ?? [];
    expect(dueRows.some((p: any) => String(p._id) === String(planId))).toBe(true);

    // Work order creates a downtime block, then completion releases it and posts cost.
    const downtimeStart = new Date(Date.now() + 24 * 3600 * 1000);
    downtimeStart.setMinutes(0, 0, 0);
    const downtimeEnd = new Date(downtimeStart.getTime() + 2 * 3600 * 1000);
    const workOrder = await apiPost(request, tenant.token, `/vehicles/${vehicleId}/work-orders`, {
      title: 'E2E full service',
      type: 'service',
      vendor: 'E2E Workshop',
      cost: 1500,
      odometer: 5100,
      planId,
      downtimeStart: downtimeStart.toISOString(),
      downtimeEnd: downtimeEnd.toISOString(),
    });
    expect([200, 201]).toContain(workOrder.status);
    const workOrderId = workOrder.body?._id || workOrder.body?.data?._id;
    expect(workOrderId).toBeTruthy();

    const blocked = await apiGet(
      request,
      tenant.token,
      `/availability/check?vehicleId=${vehicleId}&scheduledAt=${encodeURIComponent(downtimeStart.toISOString())}&estimatedHours=1`,
    );
    expect(blocked.status).toBe(200);
    expect(blocked.body?.available).toBe(false);

    const completed = await apiPost(request, tenant.token, `/work-orders/${workOrderId}/complete`, {
      cost: 1500,
      odometer: 5100,
    });
    expect([200, 201]).toContain(completed.status);

    const released = await apiGet(
      request,
      tenant.token,
      `/availability/check?vehicleId=${vehicleId}&scheduledAt=${encodeURIComponent(downtimeStart.toISOString())}&estimatedHours=1`,
    );
    expect(released.status).toBe(200);
    expect(released.body?.available).toBe(true);

    const planAfter = await apiGet(request, tenant.token, `/maintenance-plans?vehicleId=${vehicleId}`);
    const refreshedPlan = (planAfter.body?.data ?? planAfter.body ?? []).find(
      (p: any) => String(p._id) === String(planId),
    );
    expect(refreshedPlan?.isDue).toBe(false);
    expect(Number(refreshedPlan?.lastServiceKm)).toBe(5100);

    // Fuel entries post expense and compute full-to-full efficiency.
    const fuel1 = await apiPost(request, tenant.token, '/fuel-logs', {
      vehicleId,
      date: new Date(Date.now() - 2 * 86400000).toISOString(),
      litres: 20,
      amount: 2000,
      odometer: 5000,
      station: 'E2E Pump',
      fullTank: true,
    });
    expect([200, 201]).toContain(fuel1.status);
    const fuel2 = await apiPost(request, tenant.token, '/fuel-logs', {
      vehicleId,
      date: new Date(Date.now() - 86400000).toISOString(),
      litres: 10,
      amount: 1000,
      odometer: 5200,
      station: 'E2E Pump',
      fullTank: true,
    });
    expect([200, 201]).toContain(fuel2.status);
    const fuel2Id = fuel2.body?._id || fuel2.body?.data?._id;

    const efficiency = await apiGet(request, tenant.token, `/fuel-logs/efficiency?vehicleId=${vehicleId}`);
    expect(efficiency.status).toBe(200);
    expect(efficiency.body?.kmPerLitre).toBe(20);

    // Tyre cost posts to the ledger.
    const tyre = await apiPost(request, tenant.token, '/tyres', {
      vehicleId,
      serial: `TYRE-${token}`,
      position: 'FL',
      brand: 'E2E',
      cost: 4000,
      treadMm: 8,
    });
    expect([200, 201]).toContain(tyre.status);
    const tyreId = tyre.body?._id || tyre.body?.data?._id;

    // Incident creates downtime; resolving releases it and posts cost.
    const now = new Date();
    const incident = await apiPost(request, tenant.token, '/incidents', {
      vehicleId,
      type: 'breakdown',
      severity: 'high',
      description: 'E2E alternator failure',
      downtimeStart: new Date(now.getTime() - 60_000).toISOString(),
      downtimeEnd: new Date(now.getTime() + 3600_000).toISOString(),
      cost: 500,
    });
    expect([200, 201]).toContain(incident.status);
    const incidentId = incident.body?._id || incident.body?.data?._id;

    const incidentCheck = await apiGet(
      request,
      tenant.token,
      `/availability/check?vehicleId=${vehicleId}&scheduledAt=${encodeURIComponent(new Date(now.getTime() + 300_000).toISOString())}&estimatedHours=1`,
    );
    expect(incidentCheck.body?.available).toBe(false);

    const resolved = await apiPost(request, tenant.token, `/incidents/${incidentId}/resolve`, {
      resolution: 'Alternator replaced',
    });
    expect([200, 201]).toContain(resolved.status);
    const incidentReleased = await apiGet(
      request,
      tenant.token,
      `/availability/check?vehicleId=${vehicleId}&scheduledAt=${encodeURIComponent(new Date(now.getTime() + 300_000).toISOString())}&estimatedHours=1`,
    );
    expect(incidentReleased.body?.available).toBe(true);

    // Vendor and parts catalogue.
    const vendor = await apiPost(request, tenant.token, '/vendors', {
      name: `E2E Workshop ${token}`,
      type: 'workshop',
      phone: '9876543210',
      branchId,
    });
    expect([200, 201]).toContain(vendor.status);
    const vendorId = vendor.body?._id || vendor.body?.data?._id;
    const part = await apiPost(request, tenant.token, '/parts', {
      name: `E2E oil filter ${token}`,
      partNumber: `OF-${token.slice(-6)}`,
      stockQty: 12,
      reorderLevel: 4,
      unitCost: 350,
      branchId,
    });
    expect([200, 201]).toContain(part.status);
    const partId = part.body?._id || part.body?.data?._id;

    // Telematics webhook adapter.
    const ingest = await apiPost(request, tenant.token, '/telematics/ingest', {
      vehicleId,
      at: new Date().toISOString(),
      lat: 17.385,
      lng: 78.4867,
      speedKph: 42,
      odometer: 5300,
      engineHours: 120,
      ignition: true,
      provider: 'e2e',
    });
    expect([200, 201]).toContain(ingest.status);
    const positions = await apiGet(request, tenant.token, `/vehicles/${vehicleId}/telematics`);
    expect(positions.status).toBe(200);
    const positionRows = positions.body?.data ?? positions.body ?? [];
    expect(positionRows.length).toBeGreaterThan(0);
    expect(positionRows[0]?.provider).toBe('e2e');

    // Expenses and asset P&L reconcile all operating costs + finance cost.
    const expenses = await apiGet(request, tenant.token, `/expenses?vehicleId=${vehicleId}&limit=100`);
    expect(expenses.status).toBe(200);
    const expenseRows = expenses.body?.data ?? expenses.body ?? [];
    const expenseTotal = expenseRows.reduce((sum: number, row: any) => sum + Number(row.amount || 0), 0);
    expect(expenseTotal).toBeGreaterThanOrEqual(9000);

    // The demo branch has >50 vehicles and P&L sorts by revenue, so an
    // expense-only vehicle can fall outside a top-50 slice; ask for the max.
    const pnl = await apiGet(
      request,
      tenant.token,
      `/reports/vehicle-pnl?branchId=${encodeURIComponent(branchId)}&limit=500`,
    );
    expect(pnl.status).toBe(200);
    const pnlRows = pnl.body?.data ?? pnl.body ?? [];
    const row = pnlRows.find((r: any) => String(r.vehicleId) === String(vehicleId));
    expect(row).toBeTruthy();
    expect(Number(row.operatingExpenses)).toBeGreaterThanOrEqual(9000);
    expect(Number(row.assetCost)).toBeGreaterThan(0);
    expect(Number(row.totalCost)).toBeGreaterThanOrEqual(Number(row.operatingExpenses));
    expect(row.costBreakdown?.maintenance).toBeGreaterThanOrEqual(1500);
    expect(row.costBreakdown?.fuel).toBeGreaterThanOrEqual(3000);
    expect(row.costBreakdown?.tyres).toBeGreaterThanOrEqual(4000);
    expect(row.costBreakdown?.breakdown).toBeGreaterThanOrEqual(500);

    // Clean up the mutable records (work orders intentionally remain for audit).
    await apiDelete(request, tenant.token, `/incidents/${incidentId}`).catch(() => undefined);
    await apiDelete(request, tenant.token, `/tyres/${tyreId}`).catch(() => undefined);
    await apiDelete(request, tenant.token, `/fuel-logs/${fuel2Id}`).catch(() => undefined);
    await apiDelete(request, tenant.token, `/maintenance-plans/${planId}`).catch(() => undefined);
    await apiDelete(request, tenant.token, `/vendors/${vendorId}`).catch(() => undefined);
    await apiDelete(request, tenant.token, `/parts/${partId}`).catch(() => undefined);
    await apiDelete(request, tenant.token, `/vehicles/${vehicleId}`).catch(() => undefined);
  });
});
