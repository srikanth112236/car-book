import { test, expect } from '@playwright/test';
import {
  API_BASE,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  auth,
  expectOk,
  loginAs,
  uniqueToken,
} from './helpers';

test.describe('Phase 9 — approvals, audit and upload operations', () => {
  test('approval inbox exposes counts, filters and paging', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const pending = await apiGet(request, tenant.token, '/approvals/inbox?status=pending&limit=5');
    expectOk(pending, 'pending inbox');
    expect(Array.isArray(pending.body?.data)).toBe(true);
    expect(typeof pending.body?.meta?.counts?.pending).toBe('number');
    expect(pending.body?.meta?.counts?.byKind).toBeTruthy();

    const count = await apiGet(request, tenant.token, '/approvals/inbox/count');
    expectOk(count, 'approval count');
    expect(typeof count.body?.pending).toBe('number');

    const decided = await apiGet(request, tenant.token, '/approvals/inbox?status=decided&limit=5');
    expectOk(decided, 'decided inbox');

    const search = await apiGet(request, tenant.token, '/approvals/inbox?status=all&limit=5&search=BK-');
    expectOk(search, 'search inbox');
  });

  test('audit history supports date filters, CSV export and full verification', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const today = new Date().toISOString().slice(0, 10);
    const list = await apiGet(request, tenant.token, `/audit-logs?from=${today}&to=${today}&limit=5`);
    expectOk(list, 'dated audit list');
    expect(Array.isArray(list.body?.data)).toBe(true);

    const csv = await request.get(`${API_BASE}/audit-logs/export?from=${today}&to=${today}`, {
      headers: auth(tenant.token),
    });
    expect(csv.status()).toBe(200);
    expect(await csv.text()).toContain('at,actorId,action');

    const verify = await apiPost(request, tenant.token, '/audit-logs/verify', {});
    expect(verify.status).toBe(201);
    expect(verify.body?.valid).toBe(true);
    expect(verify.body?.checked).toBeGreaterThanOrEqual(0);

    const status = await apiGet(request, tenant.token, '/audit-logs/verify/status');
    expectOk(status, 'verification status');
    expect(status.body?.valid).toBe(true);

    const manifest = await apiPost(request, tenant.token, '/audit-logs/manifests', {});
    expect(manifest.status).toBe(201);
    expect(manifest.body?.digest).toBeTruthy();
    expect(manifest.body?.signature).toBeTruthy();
  });

  test('chunked upload sessions validate, create and abort cleanly', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const session = await apiPost(request, tenant.token, '/uploads/sessions', {
      kind: 'video',
      filename: 'phase9-e2e.mp4',
      mime: 'video/mp4',
      size: 11 * 1024 * 1024,
    });
    expect(session.status).toBe(201);
    expect(session.body?.totalChunks).toBeGreaterThan(1);
    expect(session.body?.chunkSize).toBeGreaterThan(0);

    const status = await apiGet(request, tenant.token, `/uploads/sessions/${session.body.id}`);
    expectOk(status, 'upload session status');
    expect(status.body?.status).toBe('uploading');

    const aborted = await apiDelete(request, tenant.token, `/uploads/sessions/${session.body.id}`);
    expectOk(aborted, 'abort upload session');
    expect(aborted.body?.aborted).toBe(true);
  });

  test('expense create is pending and self-approval is policy-bound', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const created = await apiPost(request, tenant.token, '/expenses', {
      title: `Phase 9 policy ${uniqueToken('expense')}`,
      category: 'fuel_tolls',
      amount: 10,
      paymentMode: 'cash',
    });
    expect(created.status).toBe(201);
    const id = created.body?.data?._id;
    expect(id).toBeTruthy();
    expect(created.body?.data?.status).toBe('Pending Audit');

    const blocked = await apiPatch(request, tenant.token, `/expenses/${id}/approve`, {});
    expect([400, 403]).toContain(blocked.status);

    const override = await apiPatch(request, tenant.token, `/expenses/${id}/approve`, {
      overrideReason: 'Automated policy verification',
    });
    expectOk(override, 'owner override approval');

    await apiDelete(request, tenant.token, `/expenses/${id}`);
  });
});
