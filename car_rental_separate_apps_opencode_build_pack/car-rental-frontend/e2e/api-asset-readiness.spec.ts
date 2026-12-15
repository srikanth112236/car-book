import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Asset class readiness (Phase 2)', () => {
  test('reports per-class readiness and seeds compliance, checklist and driver rule', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const before = await apiGet(request, tenant.token, '/settings');
    const original = Array.isArray(before.body?.enabledAssetClasses) ? before.body.enabledAssetClasses : [];

    try {
      await apiPatch(request, tenant.token, '/settings', { enabledAssetClasses: ['car', 'bike'] });

      const readiness = await apiGet(request, tenant.token, '/asset-classes/readiness');
      expect(readiness.status, JSON.stringify(readiness.body).slice(0, 300)).toBe(200);
      expect(readiness.body.classes.map((row: any) => row.code).sort()).toEqual(['bike', 'car']);
      for (const row of readiness.body.classes) {
        expect(row.checks).toBeTruthy();
        expect(typeof row.score).toBe('number');
        expect(Array.isArray(row.missing)).toBe(true);
      }

      const seeded = await apiPost(request, tenant.token, '/asset-classes/car/seed', {});
      expect(seeded.status, JSON.stringify(seeded.body).slice(0, 300)).toBeLessThan(400);
      expect(seeded.body.success).toBe(true);
      expect(seeded.body.readiness.checks.complianceTemplate).toBe(true);
      expect(seeded.body.readiness.checks.inspectionTemplate).toBe(true);
      expect(seeded.body.readiness.checks.driverRule).toBe(true);

      const disabled = await apiPost(request, tenant.token, '/asset-classes/bus/seed', {});
      expect(disabled.status).toBe(400);

      const one = await apiGet(request, tenant.token, '/asset-classes/car/readiness');
      expect(one.status).toBe(200);
      expect(one.body.code).toBe('car');
      expect(one.body.score).toBeGreaterThanOrEqual(60);
    } finally {
      await apiPatch(request, tenant.token, '/settings', { enabledAssetClasses: original });
    }
  });
});
