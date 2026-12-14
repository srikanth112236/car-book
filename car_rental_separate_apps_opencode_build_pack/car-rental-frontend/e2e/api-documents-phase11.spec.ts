import { test, expect } from '@playwright/test';
import { API_BASE, apiGet, apiPatch, apiPost, auth, loginAs, uniqueToken } from './helpers';

test.describe('Fleet document register', () => {
  test('vehicle papers support create, versioned edit, history and soft delete', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const vehicles = await apiGet(request, tenant.token, '/vehicles?page=1&limit=1');
    expect(vehicles.status).toBe(200);
    const vehicle = vehicles.body?.data?.[0];
    expect(vehicle?._id).toBeTruthy();

    const token = uniqueToken('doc');
    const docType = `e2e_${token}`;
    const created = await apiPost(request, tenant.token, '/compliance/documents', {
      assetType: 'vehicle',
      assetId: vehicle._id,
      docType,
      number: `NUM-${token}`,
      issuer: 'E2E authority',
      validTo: '2030-12-31',
      status: 'pending',
      notes: 'Automated document CRUD check',
    });
    expect(created.status).toBe(201);
    expect(created.body?._id).toBeTruthy();
    expect(created.body?.version).toBe(1);
    expect(created.body?.metadata?.ocrStatus).toBe('not_run');
    const firstId = created.body._id;
    const storedDocType = created.body.docType;

    const revised = await apiPatch(request, tenant.token, `/compliance/documents/${firstId}`, {
      number: `NUM-${token}-R1`,
      validTo: '2031-12-31',
      status: 'verified',
    });
    expect(revised.status).toBe(200);
    expect(revised.body?._id).not.toBe(firstId);
    expect(revised.body?.version).toBe(2);
    expect(revised.body?.number).toBe(`NUM-${token}-R1`);
    const secondId = revised.body._id;

    const history = await apiGet(
      request,
      tenant.token,
      `/compliance/documents?includeHistory=true&assetId=${vehicle._id}&docType=${storedDocType}`,
    );
    expect(history.status).toBe(200);
    const rows = (history.body ?? []).filter((row: any) => row.docType === storedDocType);
    expect(rows.map((row: any) => row.version).sort()).toEqual([1, 2]);
    expect(rows.some((row: any) => row.status === 'superseded')).toBe(true);

    const removed = await request.delete(`${API_BASE}/compliance/documents/${secondId}`, {
      headers: auth(tenant.token),
      data: { reason: 'Automated CRUD cleanup' },
    });
    expect(removed.status()).toBe(200);
    const removedBody = await removed.json().catch(() => null);
    expect(removedBody?.success).toBe(true);

    const current = await apiGet(
      request,
      tenant.token,
      `/compliance/documents?assetId=${vehicle._id}&docType=${storedDocType}`,
    );
    expect(current.status).toBe(200);
    expect((current.body ?? []).some((row: any) => row._id === secondId)).toBe(false);

    const withHistory = await apiGet(
      request,
      tenant.token,
      `/compliance/documents?includeHistory=true&assetId=${vehicle._id}&docType=${storedDocType}`,
    );
    expect((withHistory.body ?? []).some((row: any) => row._id === secondId && row.status === 'deleted')).toBe(
      true,
    );
  });

  test('a role without vehicle document access cannot read the register', async ({ request }) => {
    const booking = await loginAs(request, 'booking');
    const result = await apiGet(request, booking.token, '/compliance/documents');
    expect([401, 403]).toContain(result.status);
  });
});
