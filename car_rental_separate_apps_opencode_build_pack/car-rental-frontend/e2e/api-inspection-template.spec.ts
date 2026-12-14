import { test, expect } from '@playwright/test';
import { apiGet, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Inspection template versioning (B12/C6)', () => {
  test('publishes a new active version and keeps the previous one historical', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const token = uniqueToken('e2e-template');
    const created = await apiPost(request, tenant.token, '/inspections/templates', {
      name: `E2E Checklist ${token}`,
      assetClass: 'car',
      version: 'v1',
      items: [{ key: 'odometerKm', label: 'Odometer', required: true, type: 'number' }],
      active: true,
    });
    expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBe(201);
    const id = String(created.body._id ?? created.body.data?._id);

    const published = await apiPost(request, tenant.token, `/inspections/templates/${id}/publish`, {});
    expect(published.status, JSON.stringify(published.body).slice(0, 300)).toBeLessThan(400);
    expect(published.body.version).toBe('v2');
    expect(published.body.active).toBe(true);

    const templates = await apiGet(request, tenant.token, '/inspections/templates');
    const rows = (templates.body ?? []).filter((row: any) => row.name === `E2E Checklist ${token}`);
    const v1 = rows.find((row: any) => row.version === 'v1');
    const v2 = rows.find((row: any) => row.version === 'v2');
    expect(v1?.active).toBe(false);
    expect(v2?.active).toBe(true);
    expect(v2?.items?.length).toBe(1);
  });
});
