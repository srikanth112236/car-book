import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, loginAs } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Cost governance', () => {
  test('lists tenant usage and persists budget/tags', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const before = await apiGet(request, platform.token, '/superadmin/cost-governance');
    expect(before.status, JSON.stringify(before.body).slice(0, 300)).toBe(200);
    expect(Array.isArray(before.body.tenants)).toBe(true);
    expect(before.body.totals.tenants).toBeGreaterThanOrEqual(1);

    const target = before.body.tenants.find((row: any) => row.companyId === 'comp_demo_seed01') || before.body.tenants[0];
    const updated = await apiPatch(request, platform.token, `/superadmin/tenants/${target.tenantId}/cost-governance`, {
      costTags: ['e2e', 'pilot'],
      budgetMonthlyINR: 50000,
      budgetAlertPercent: 75,
    });
    expect(updated.status).toBe(200);

    const after = await apiGet(request, platform.token, '/superadmin/cost-governance');
    const row = after.body.tenants.find((item: any) => item.tenantId === target.tenantId);
    expect(row.costTags).toEqual(['e2e', 'pilot']);
    expect(Number(row.budgetMonthlyINR)).toBe(50000);

    const history = await apiGet(request, platform.token, `/superadmin/tenants/${target.tenantId}/cost-usage`);
    expect(history.status).toBe(200);
    expect(Array.isArray(history.body.history)).toBe(true);

    await apiPatch(request, platform.token, `/superadmin/tenants/${target.tenantId}/cost-governance`, {
      costTags: target.costTags || [],
      budgetMonthlyINR: target.budgetMonthlyINR || 0,
    });
  });
});
