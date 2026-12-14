import { test, expect } from '@playwright/test';
import { apiDelete, apiGet, apiPatch, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Privacy / DPDP operations (M8)', () => {
  test('queues a request, honours legal hold and executes erasure with an audit trail', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-dpdp');
    const phone = `9${String(Date.now()).slice(-9)}`;
    const customer = await apiPost(request, tenant.token, '/customers', {
      name: `E2E Privacy ${token}`,
      phone,
      email: `${token}@example.com`,
    });
    expect(customer.status, JSON.stringify(customer.body).slice(0, 300)).toBe(201);
    const customerId = String(customer.body._id ?? customer.body.data?._id);

    const created = await apiPost(request, tenant.token, '/privacy/requests', {
      customerId,
      type: 'erasure',
      notes: 'E2E erasure request',
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBe(201);
    const requestId = String(created.body._id ?? created.body.data?._id);

    const queue = await apiGet(request, tenant.token, '/privacy/requests');
    expect(queue.status).toBe(200);
    const row = queue.body.find((item: any) => String(item._id) === requestId);
    expect(row, 'request appears in the admin queue').toBeTruthy();
    expect(row.customer?.name).toContain('E2E Privacy');
    expect(row.overdue).toBe(false);

    const summary = await apiGet(request, tenant.token, '/privacy/requests/summary');
    expect(summary.status).toBe(200);
    expect(summary.body.pending).toBeGreaterThanOrEqual(1);

    const hold = await apiPatch(request, tenant.token, `/privacy/requests/${requestId}`, {
      ownerEmail: 'dpo@example.com',
      legalHold: true,
    });
    expect(hold.status).toBe(200);
    const blocked = await apiPost(request, tenant.token, `/privacy/requests/${requestId}/execute`, {});
    expect(blocked.status).toBe(400);

    await apiPatch(request, tenant.token, `/privacy/requests/${requestId}`, {
      legalHold: false,
      status: 'in_progress',
    });
    const executed = await apiPost(request, tenant.token, `/privacy/requests/${requestId}/execute`, {});
    expect(executed.status, JSON.stringify(executed.body).slice(0, 300)).toBeLessThan(400);
    expect(executed.body.status).toBe('completed');
    expect(String(executed.body.resolutionNote)).toMatch(/anonymised/i);
    expect(executed.body.audit?.some((entry: any) => entry.action === 'request.executed')).toBe(true);

    const preview = await apiGet(request, tenant.token, '/privacy/retention/preview');
    expect(preview.status).toBe(200);
    expect(Array.isArray(preview.body.categories)).toBe(true);

    const run = await apiPost(request, tenant.token, '/privacy/retention/run', {});
    expect(run.status).toBeLessThan(400);
    expect(run.body.deleted).toBe(0);
    expect(run.body.deletionRequiresOwnerApproval).toBe(true);
    expect(run.body.run.dryRun).toBe(true);

    const runs = await apiGet(request, tenant.token, '/privacy/retention/runs');
    expect(runs.body.some((item: any) => String(item._id) === String(run.body.run._id))).toBe(true);

    await apiDelete(request, tenant.token, `/customers/${customerId}`);
  });
});
