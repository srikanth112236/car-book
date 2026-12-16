import { test, expect } from '@playwright/test';
import { apiGet, apiPatch, loginAs } from './helpers';

/**
 * S6: one entitlement resolver drives FeatureGuard.
 * tenant override > branch override > plan matrix > legacy flag > default.
 * `apiWebhooks` is a plan feature guarded on /webhooks, so flipping the
 * override must flip the guard response.
 */
test.describe.configure({ timeout: 180_000 });

test.describe('Entitlements', () => {
  test('tenant override flips the feature guard and the branch override is respected', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const platform = await loginAs(request, 'platform');
    const tenantId = 'comp_demo_seed01';

    const before = await apiGet(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`);
    const originalOverride = before.body?.overrides?.features?.apiWebhooks ?? null;
    const branches = await apiGet(request, tenant.token, '/branches');
    const branchId = String((branches.body?.data ?? branches.body ?? [])[0]?._id || '');
    expect(branchId).toBeTruthy();
    const beforeBranch = await apiGet(request, tenant.token, `/branches/${branchId}/config`);
    const originalBranchOverride = beforeBranch.body?.effective?.featureOverrides ?? undefined;
    const me = await apiGet(request, tenant.token, '/auth/me');
    const originalActiveBranch = String(me.body?.activeBranchId || 'all');

    try {
      // 1. Tenant override OFF beats the plan (Essentials includes apiWebhooks).
      await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        featureOverrides: { apiWebhooks: false },
      });
      const off = await apiGet(request, tenant.token, '/webhooks');
      expect(off.status).toBe(403);

      // 2. Tenant override ON.
      await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        featureOverrides: { apiWebhooks: true },
      });
      expect((await apiGet(request, tenant.token, '/webhooks')).status).toBe(200);

      // 3. Remove the tenant override and set a branch override OFF: the branch
      //    beats the plan for requests scoped to that branch.
      await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        featureOverrides: { apiWebhooks: null },
      });
      const branchSet = await apiPatch(request, tenant.token, `/branches/${branchId}/config`, {
        featureOverrides: { apiWebhooks: false },
      });
      expect(branchSet.status).toBeLessThan(400);
      const scoped = await apiGet(request, tenant.token, '/webhooks', { 'x-branch-id': branchId });
      expect(scoped.status).toBe(403);
      // Without a branch header the guard scopes to the user's saved active
      // branch. Set it explicitly so this suite is order-independent.
      const activeSet = await apiPatch(request, tenant.token, '/users/me/active-branch', { branchId });
      expect(activeSet.status).toBeLessThan(400);
      expect((await apiGet(request, tenant.token, '/webhooks')).status).toBe(403);

      // 4. Tenant override ON still beats the branch override.
      await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        featureOverrides: { apiWebhooks: true },
      });
      expect((await apiGet(request, tenant.token, '/webhooks', { 'x-branch-id': branchId })).status).toBe(200);
    } finally {
      await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        featureOverrides: { apiWebhooks: originalOverride },
      }).catch(() => undefined);
      await apiPatch(request, tenant.token, `/branches/${branchId}/config`, {
        featureOverrides: originalBranchOverride ?? null,
      }).catch(() => undefined);
      await apiPatch(request, tenant.token, '/users/me/active-branch', {
        branchId: originalActiveBranch,
      }).catch(() => undefined);
    }
  });
});
