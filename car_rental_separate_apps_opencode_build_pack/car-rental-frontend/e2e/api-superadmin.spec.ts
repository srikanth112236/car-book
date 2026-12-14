import { test, expect } from '@playwright/test';
import { apiGet, loginAs } from './helpers';

test.describe('API · platform superadmin', () => {
  test('superadmin can read the platform console', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const paths = [
      '/superadmin/tenants',
      '/superadmin/analytics',
      '/superadmin/subscription-roster',
      '/superadmin/broadcast-offers',
      '/superadmin/saas-plans',
      '/superadmin/audit-logs?limit=5',
      '/superadmin/system-health',
      '/superadmin/feature-matrix',
      '/superadmin/gateway-health',
      '/superadmin/team',
      '/superadmin/partner-commissions-analytics',
      '/superadmin/dlt-templates',
    ];
    for (const path of paths) {
      const result = await apiGet(request, platform.token, path);
      expect(result.status, `${path} -> ${JSON.stringify(result.body)?.slice(0, 300)}`).toBe(200);
    }
  });

  test('platform tenants include the demo tenant', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const result = await apiGet(request, platform.token, '/superadmin/tenants');
    const rows = Array.isArray(result.body) ? result.body : result.body?.value ?? result.body?.data ?? [];
    const demo = rows.find((row: any) => row.companyId === 'comp_demo_seed01');
    expect(demo).toBeTruthy();
    expect(demo.adminEmail).toBe('demo@gmail.com');
  });

  test('tenant admin is blocked from every platform endpoint', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    for (const path of ['/superadmin/tenants', '/superadmin/analytics', '/superadmin/system-health']) {
      const result = await apiGet(request, tenant.token, path);
      expect([401, 403], `tenant ${path}`).toContain(result.status);
    }
  });
});
