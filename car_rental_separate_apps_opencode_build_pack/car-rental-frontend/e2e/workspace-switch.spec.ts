import { test, expect } from '@playwright/test';
import { apiGet, apiPost, loginAs } from './helpers';
import { staffLogin } from './helpers/ui';

/**
 * S5: workspace/account switching surface. Multi-membership identities are
 * covered by unit tests (auth-workspace-switch.spec.ts); the seeded data has
 * single-workspace identities, so here we verify the real behavior of that:
 * own workspace accepted, foreign workspace denied, switcher hidden.
 */
test.describe.configure({ timeout: 180_000 });

test.describe('Workspace switching', () => {
  test('API: workspaces list, own-workspace switch and foreign denial', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const me = await apiGet(request, tenant.token, '/auth/me');
    const homeCompany = String(me.body?.companyId || me.body?.user?.companyId);
    expect(homeCompany).toBeTruthy();

    const list = await apiGet(request, tenant.token, '/auth/workspaces');
    const workspaces = Array.isArray(list.body) ? list.body : list.body?.data ?? [];
    expect(workspaces.length).toBeGreaterThanOrEqual(1);
    expect(workspaces.some((w: any) => String(w.companyId) === homeCompany)).toBe(true);

    const own = await apiPost(request, tenant.token, '/auth/switch-workspace', { companyId: homeCompany });
    expect(own.status).toBeLessThan(400);
    expect(String(own.body?.activeCompanyId || own.body?.user?.companyId)).toBe(homeCompany);

    const denied = await apiPost(request, tenant.token, '/auth/switch-workspace', { companyId: 'COMP-101' });
    expect([400, 403, 404]).toContain(denied.status);
  });

  test('UI: header switcher is hidden for a single-workspace identity', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await page.goto('/admin/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('main')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel('Switch business workspace')).toHaveCount(0);
  });
});
