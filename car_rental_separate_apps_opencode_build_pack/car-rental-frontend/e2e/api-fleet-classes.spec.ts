import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPost, loginAs, uniqueToken } from './helpers';

test.describe('Fleet asset classes & compliance', () => {
  test('registry, class validation and compliance summary work', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');

    const classes = await apiGet(request, tenant.token, '/asset-classes');
    expect(classes.status).toBe(200);
    const rows = classes.body?.data ?? classes.body ?? [];
    expect(rows.length).toBeGreaterThanOrEqual(10);
    const bus = rows.find((c: any) => c.code === 'bus');
    expect(bus).toBeTruthy();
    expect(bus.requiredCompliance).toContain('fitness');
    expect(bus.requiredCompliance).toContain('permit_contract');

    const token = uniqueToken('bus');
    const registrationNumber = `TS09${token.slice(-6).toUpperCase()}`;

    // Invalid bus attrs are rejected by the registry schema.
    const invalid = await apiPost(request, tenant.token, '/vehicles', {
      registrationNumber: `${registrationNumber}X`,
      assetClass: 'bus',
      attrs: { seats: 5, seatLayout: 'sofa', permitType: 'nope' },
    });
    expect(invalid.status).toBe(400);
    expect(String(invalid.body?.message || '')).toContain('seatLayout');

    // Valid bus is accepted and class-filtered.
    const created = await apiPost(request, tenant.token, '/vehicles', {
      registrationNumber,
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
    });
    expect([200, 201]).toContain(created.status);
    const vehicleId = created.body?._id || created.body?.data?._id;
    expect(vehicleId).toBeTruthy();

    const list = await apiGet(request, tenant.token, '/vehicles?assetClass=bus&limit=100');
    expect(list.status).toBe(200);
    const listRows = list.body?.data ?? [];
    expect(listRows.some((v: any) => String(v._id) === String(vehicleId))).toBe(true);
    expect(listRows.every((v: any) => v.assetClass === 'bus')).toBe(true);

    // Missing compliance blocks the bus in the summary.
    const summary = await apiGet(request, tenant.token, '/compliance/summary?branchId=all');
    expect(summary.status).toBe(200);
    const row = (summary.body?.data ?? []).find((r: any) => String(r.vehicleId) === String(vehicleId));
    expect(row?.status).toBe('blocked');
    expect(row?.missing?.length).toBeGreaterThan(0);

    // Add insurance; other documents remain missing, so it is still blocked.
    const insurance = await apiPost(request, tenant.token, `/vehicles/${vehicleId}/compliance`, {
      type: 'insurance',
      policyNo: 'E2E-POL',
      provider: 'E2E Insurer',
      validTo: new Date(Date.now() + 365 * 86400000).toISOString(),
    });
    expect([200, 201]).toContain(insurance.status);

    const expiring = await apiGet(request, tenant.token, '/compliance/expiring?days=30');
    expect(expiring.status).toBe(200);

    await apiDelete(request, tenant.token, `/vehicles/${vehicleId}`);
  });
});
