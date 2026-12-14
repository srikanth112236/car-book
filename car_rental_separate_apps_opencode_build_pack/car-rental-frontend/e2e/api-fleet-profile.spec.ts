import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, apiPost, loginAs } from './helpers';

test.describe.configure({ timeout: 120_000 });

test.describe('Business fleet profile', () => {
  test('filters asset classes and blocks disabled classes at vehicle creation', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const before = await apiGet(request, tenant.token, '/settings');
    const original = Array.isArray(before.body?.enabledAssetClasses) ? before.body.enabledAssetClasses : [];

    try {
      const saved = await apiPatch(request, tenant.token, '/settings', {
        enabledAssetClasses: ['car', 'bike'],
      });
      expect(saved.status, JSON.stringify(saved.body).slice(0, 300)).toBe(200);

      const classes = await apiGet(request, tenant.token, '/asset-classes');
      expect(classes.status).toBe(200);
      const codes = classes.body.map((row: any) => row.code).sort();
      expect(codes).toEqual(['bike', 'car']);

      const blocked = await apiPost(request, tenant.token, '/vehicles', {
        registrationNumber: `E2E-BUS-${Date.now()}`,
        assetClass: 'bus',
        make: 'E2E',
        model: 'Blocked bus',
      });
      expect(blocked.status).toBe(400);
      expect(String(blocked.body?.message || '')).toContain('not enabled');
    } finally {
      await apiPatch(request, tenant.token, '/settings', { enabledAssetClasses: original });
    }
  });
});
