import { test, expect } from '@playwright/test';
import { apiDelete, apiPost, loginAs, uniqueToken } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 120_000 });

test.describe('Enterprise contract timeline UI', () => {
  test('opens the timeline with linked invoices and SLA credit controls', async ({ page, request }) => {
    const platform = await loginAs(request, 'platform');
    const token = uniqueToken('e2e-contract-ui');
    const created = await apiPost(request, platform.token, '/superadmin/enterprise-contracts', {
      tenantName: `E2E UI Contract ${token}`,
      adminEmail: `${token}@example.com`,
      companyId: 'comp_demo_seed01',
      contractValueINR: 90000,
      endDate: new Date(Date.now() + 20 * 86_400_000).toISOString(),
      renewalReminderDays: 30,
      accountManager: 'E2E Platform',
    });
    expect(created.status).toBe(201);
    const id = String(created.body._id ?? created.body.data?._id);
    const contractNumber = String(created.body.contractNumber ?? created.body.data?.contractNumber);

    try {
      await staffLogin(page, 'platform');
      await staffGoto(page, 'platform', '/superadmin/enterprise-contracts');
      await expect(page.getByRole('heading', { name: /Enterprise SLA/i })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(contractNumber)).toBeVisible();

      await page.getByRole('row', { name: new RegExp(contractNumber) }).getByRole('button', { name: /Timeline/i }).click();
      await expect(page.getByText('Contract timeline')).toBeVisible();
      await expect(page.getByText('Linked invoices')).toBeVisible();
      await expect(page.getByText('SLA credit', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: /Preview credit/i })).toBeVisible();
      await expect(page.getByRole('button', { name: /Issue credit note/i })).toBeVisible();
    } finally {
      await apiDelete(request, platform.token, `/superadmin/enterprise-contracts/${id}`);
    }
  });
});
