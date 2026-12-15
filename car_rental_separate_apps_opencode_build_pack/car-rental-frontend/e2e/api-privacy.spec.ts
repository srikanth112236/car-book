import { test, expect } from '@playwright/test';
import { API_BASE, apiDelete, apiGet, apiPatch, apiPost, auth, loginAs, uniqueToken } from './helpers';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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

    // Owner sign-off is required before destructive deletion.
    const policyBefore = await apiGet(request, tenant.token, '/privacy/retention/policy');
    expect(policyBefore.status).toBe(200);
    expect(policyBefore.body.destructiveDeletionApproved).toBe(false);
    const denied = await apiPost(request, tenant.token, '/privacy/retention/run', { dryRun: false });
    expect(denied.status).toBe(400);

    const uploadRes = await request.post(`${API_BASE}/uploads`, {
      headers: auth(tenant.token),
      multipart: {
        file: { name: 'e2e-retention.png', mimeType: 'image/png', buffer: PNG },
        purpose: 'e2e-retention',
      },
    });
    expect(uploadRes.status()).toBe(201);
    const upload = await uploadRes.json();
    const expired = await apiPatch(request, tenant.token, `/uploads/${encodeURIComponent(upload.id)}/evidence`, {
      retentionUntil: new Date(Date.now() - 86_400_000).toISOString(),
    });
    expect(expired.status).toBe(200);

    const approve = await apiPost(request, tenant.token, '/privacy/retention/approve', {
      confirmation: 'DELETE',
      notes: 'E2E owner sign-off',
    });
    expect(approve.status, JSON.stringify(approve.body).slice(0, 300)).toBe(201);
    expect(approve.body.destructiveDeletionApproved).toBe(true);
    expect(approve.body.approvedBy).toBe(tenant.user.email);
    expect(Date.parse(approve.body.expiresAt)).toBeGreaterThan(Date.now());

    const executedRetention = await apiPost(request, tenant.token, '/privacy/retention/run', { dryRun: false });
    expect(executedRetention.status, JSON.stringify(executedRetention.body).slice(0, 300)).toBeLessThan(400);
    expect(executedRetention.body.deleted).toBeGreaterThanOrEqual(1);
    expect(executedRetention.body.deletionRequiresOwnerApproval).toBe(false);
    expect(executedRetention.body.run.dryRun).toBe(false);
    const gone = await apiGet(request, tenant.token, `/uploads/${encodeURIComponent(upload.id)}`);
    expect(gone.status).toBe(404);

    const revoke = await apiPost(request, tenant.token, '/privacy/retention/revoke', {});
    expect(revoke.status).toBe(201);
    expect(revoke.body.destructiveDeletionApproved).toBe(false);

    await apiDelete(request, tenant.token, `/customers/${customerId}`);
  });
});
