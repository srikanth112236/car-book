import { test, expect, request as playwrightRequest } from '@playwright/test';
import {
  API_BASE,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  loginAs,
  uniqueToken,
} from './helpers';
import { staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 180_000 });

test.describe('P2 product upgrades', () => {
  test('branch entitlement changes push live to an open console without reload', async ({ page, request }) => {
    test.skip(
      (page.viewportSize()?.width ?? 1280) < 768,
      'The branch switcher lives in the desktop header; mobile uses the drawer',
    );
    const owner = await loginAs(request, 'tenant');
    const branches = await apiGet(request, owner.token, '/branches');
    const rows: any[] = Array.isArray(branches.body) ? branches.body : branches.body?.data ?? [];
    const hsr = rows.find((b: any) => /HSR/i.test(String(b.name))) ?? rows[0];
    const hsrId = String(hsr._id);
    const before = await apiGet(request, owner.token, `/branches/${hsrId}/config`);
    const originalOverrides = before.body?.effective?.featureOverrides ?? null;
    const me = await apiGet(request, owner.token, '/auth/me');
    const originalActiveBranch = String(me.body?.activeBranchId || 'all');

    try {
      // Ensure the branch starts enabled, then open Dispatch in that branch.
      await apiPatch(request, owner.token, `/branches/${hsrId}/config`, {
        featureOverrides: originalOverrides ?? null,
      });
      await staffLogin(page, 'tenant');
      const branchSelect = page
        .locator('header select')
        .filter({ has: page.locator('option', { hasText: /HSR Hub/i }) })
        .first();
      await Promise.all([
        page.waitForResponse(
          (res) => res.url().includes('/users/me/active-branch') && res.ok(),
          { timeout: 15_000 },
        ),
        branchSelect.selectOption(hsrId),
      ]);
      await page.goto('/admin/dispatch', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: 'Dispatch', exact: true })).toBeVisible({
        timeout: 15_000,
      });
      // Let the realtime socket finish its handshake before pushing the change.
      await page.waitForTimeout(1_200);

      const disabled = await apiPatch(request, owner.token, `/branches/${hsrId}/config`, {
        featureOverrides: { dispatchDriverDuty: false },
      });
      expect(disabled.status, JSON.stringify(disabled.body).slice(0, 300)).toBeLessThan(400);

      await expect(page.getByRole('heading', { name: 'This needs a higher plan' })).toBeVisible({
        timeout: 15_000,
      });

      const restored = await apiPatch(request, owner.token, `/branches/${hsrId}/config`, {
        featureOverrides: originalOverrides ?? null,
      });
      expect(restored.status).toBeLessThan(400);
      await expect(page.getByRole('heading', { name: 'This needs a higher plan' })).toHaveCount(0, {
        timeout: 15_000,
      });
      await expect(page.getByRole('heading', { name: 'Dispatch', exact: true })).toBeVisible({
        timeout: 15_000,
      });
    } finally {
      await apiPatch(request, owner.token, `/branches/${hsrId}/config`, {
        featureOverrides: originalOverrides ?? null,
      }).catch(() => undefined);
      await apiPatch(request, owner.token, '/users/me/active-branch', {
        branchId: originalActiveBranch,
      }).catch(() => undefined);
    }
  });

  test('external API keys obey live tenant feature entitlements', async ({ request }) => {
    const owner = await loginAs(request, 'tenant');
    const platform = await loginAs(request, 'platform');
    const tenantId = 'comp_demo_seed01';
    const before = await apiGet(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`);
    const originalOverride = before.body?.overrides?.features?.apiWebhooks ?? null;
    const keyOnly = await playwrightRequest.newContext();
    let keyId = '';
    try {
      const created = await apiPost(request, owner.token, '/api-keys', {
        name: `E2E Rotation P2 gate ${uniqueToken('p2')}`,
        scopes: ['read'],
      });
      expect(created.status).toBeLessThan(400);
      keyId = String(created.body.id ?? created.body._id);
      const key = String(created.body.key);

      const off = await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        featureOverrides: { apiWebhooks: false },
      });
      expect(off.status).toBeLessThan(400);
      const denied = await keyOnly.get(`${API_BASE}/external/v1/me`, { headers: { 'x-api-key': key } });
      expect(denied.status()).toBe(403);

      const on = await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        featureOverrides: { apiWebhooks: true },
      });
      expect(on.status).toBeLessThan(400);
      const allowed = await keyOnly.get(`${API_BASE}/external/v1/me`, { headers: { 'x-api-key': key } });
      expect(allowed.status(), await allowed.text()).toBe(200);
    } finally {
      await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        featureOverrides: { apiWebhooks: originalOverride },
      }).catch(() => undefined);
      if (keyId) await apiDelete(request, owner.token, `/api-keys/${keyId}`).catch(() => undefined);
      await keyOnly.dispose();
    }
  });
});
