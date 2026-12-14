import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Enterprise contract lifecycle (M14)', () => {
  test('records a renewal reminder once per day and refuses a zero SLA credit', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const token = uniqueToken('e2e-contract');
    const endDate = new Date(Date.now() + 10 * 86_400_000).toISOString();

    const created = await apiPost(request, platform.token, '/superadmin/enterprise-contracts', {
      tenantName: `E2E Contract ${token}`,
      adminEmail: `${token}@example.com`,
      companyId: 'comp_demo_seed01',
      contractValueINR: 120000,
      billingCycle: 'yearly',
      slaUptime: '99.9%',
      endDate,
      renewalReminderDays: 30,
      accountManager: 'E2E Platform',
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBe(201);
    const id = String(created.body._id ?? created.body.data?._id);

    const detailBefore = await apiGet(request, platform.token, `/superadmin/enterprise-contracts/${id}`);
    expect(detailBefore.status).toBe(200);
    expect(detailBefore.body.contract.contractNumber).toContain('ENT-');
    expect(detailBefore.body.daysToRenewal).toBeLessThanOrEqual(10);
    expect(Array.isArray(detailBefore.body.timeline)).toBe(true);

    const sweep = await apiPost(request, platform.token, '/superadmin/enterprise-contracts/run-reminders', {});
    expect(sweep.status).toBeLessThan(400);

    const detailAfter = await apiGet(request, platform.token, `/superadmin/enterprise-contracts/${id}`);
    const reminders = detailAfter.body.contract.reminders ?? [];
    expect(reminders.length).toBeGreaterThanOrEqual(1);
    expect(detailAfter.body.timeline.some((row: any) => row.type === 'reminder')).toBe(true);

    const beforeCount = reminders.length;
    await apiPost(request, platform.token, '/superadmin/enterprise-contracts/run-reminders', {});
    const detailAgain = await apiGet(request, platform.token, `/superadmin/enterprise-contracts/${id}`);
    expect((detailAgain.body.contract.reminders ?? []).length).toBe(beforeCount);

    const preview = await apiGet(
      request,
      platform.token,
      `/superadmin/enterprise-contracts/${id}/sla-credit/preview`,
    );
    expect(preview.status).toBe(200);
    expect(preview.body.creditINR).toBe(0);
    expect(preview.body.allowedMinutes).toBeGreaterThan(0);

    const issue = await apiPost(
      request,
      platform.token,
      `/superadmin/enterprise-contracts/${id}/sla-credit/issue`,
      { invoiceId: '000000000000000000000000', reason: 'E2E SLA' },
    );
    expect(issue.status).toBeGreaterThanOrEqual(400);

    await apiDelete(request, platform.token, `/superadmin/enterprise-contracts/${id}`);
  });
});
