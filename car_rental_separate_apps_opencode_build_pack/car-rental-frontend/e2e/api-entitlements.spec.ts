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

  test('SuperAdmin entitlements editor payload exposes the shared catalogue and plan defaults', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const result = await apiGet(request, platform.token, '/superadmin/tenants/comp_demo_seed01/entitlements');
    expect(result.status).toBe(200);
    const featureKeys = (result.body?.catalogue?.features || []).map((feature: any) => feature.key);
    expect(featureKeys).toEqual(expect.arrayContaining(['apiWebhooks', 'dispatchDriverDuty', 'rewards', 'referrals']));
    expect(featureKeys.length).toBeGreaterThanOrEqual(17);
    for (const feature of result.body?.catalogue?.features || []) {
      expect(typeof feature.label).toBe('string');
      expect(feature.label.length).toBeGreaterThan(0);
    }
    const limitKeys = (result.body?.catalogue?.limits || []).map((limit: any) => limit.key);
    expect(limitKeys).toEqual(expect.arrayContaining(['maxLocations', 'maxVehicles', 'maxBookingsPerMonth']));
    expect(result.body?.planLimits).toBeTruthy();
    expect(result.body?.planFeatures).toBeTruthy();
    expect(result.body?.tenant?.companyId).toBe('comp_demo_seed01');
  });

  test('tenant limit overrides apply to effective limits, reject unknown keys and clear on null', async ({ request }) => {
    const platform = await loginAs(request, 'platform');
    const tenant = await loginAs(request, 'tenant');
    const tenantId = 'comp_demo_seed01';
    const before = await apiGet(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`);
    const original = before.body?.overrides?.limits?.vehicles
      ?? before.body?.overrides?.limits?.maxVehicles
      ?? null;
    const planVehicleLimit = Number(before.body?.planLimits?.maxVehicles ?? 0);
    try {
      // Accept the plan column key and persist under the canonical override key.
      const set = await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        limitOverrides: { maxVehicles: 12 },
      });
      expect(set.status).toBeLessThan(400);
      expect(set.body?.limitOverrides?.vehicles).toBe(12);
      expect(set.body?.limitOverrides?.maxVehicles).toBeUndefined();

      const after = await apiGet(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`);
      expect(after.body?.limits?.maxVehicles).toBe(12);
      expect(after.body?.overrides?.limits?.vehicles).toBe(12);
      const tenantView = await apiGet(request, tenant.token, '/saas/entitlements');
      expect(tenantView.body?.limits?.maxVehicles).toBe(12);
      expect(tenantView.body?.catalogue?.features?.length).toBeGreaterThanOrEqual(17);

      const unknownFeature = await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        featureOverrides: { notARealFeature: true },
      });
      expect(unknownFeature.status).toBe(400);
      const unknownLimit = await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        limitOverrides: { notARealLimit: 1 },
      });
      expect(unknownLimit.status).toBe(400);
    } finally {
      await apiPatch(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`, {
        limitOverrides: { vehicles: original },
      }).catch(() => undefined);
    }
    const restored = await apiGet(request, platform.token, `/superadmin/tenants/${tenantId}/entitlements`);
    expect(restored.body?.overrides?.limits?.vehicles).toBe(original ?? undefined);
    expect(restored.body?.limits?.maxVehicles).toBe(original ?? planVehicleLimit);
  });
});
