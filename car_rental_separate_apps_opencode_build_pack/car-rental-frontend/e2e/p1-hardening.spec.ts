import { test, expect } from '@playwright/test';
import {
  apiGet,
  apiPatch,
  loginAs,
} from './helpers';
import { staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 180_000 });

test.describe('P1 correctness and UX hardening', () => {
  test('platform SuperAdmin is redirected from the tenant /admin shell to the platform console', async ({ page }) => {
    await staffLogin(page, 'platform');
    await page.goto('/admin/dashboard', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/superadmin\/dashboard$/);
    await expect(page.getByRole('heading', { name: /Platform SuperAdmin Control Center/i })).toBeVisible();
    await expect(page.getByText('This needs a higher plan')).toHaveCount(0);
  });

  test('branch switch updates the rendered entitlement gate immediately and back', async ({ page, request }) => {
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
      const setOverride = await apiPatch(request, owner.token, `/branches/${hsrId}/config`, {
        featureOverrides: { dispatchDriverDuty: false },
      });
      expect(setOverride.status, JSON.stringify(setOverride.body).slice(0, 300)).toBeLessThan(400);

      await staffLogin(page, 'tenant');
      const branchSelect = page
        .locator('header select')
        .filter({ has: page.locator('option', { hasText: /HSR Hub/i }) })
        .first();
      await expect(branchSelect).toBeVisible();
      await Promise.all([
        page.waitForResponse(
          (res) => res.url().includes('/users/me/active-branch') && res.ok(),
          { timeout: 15_000 },
        ),
        branchSelect.selectOption(hsrId),
      ]);

      await page.goto('/admin/dispatch', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: 'This needs a higher plan' })).toBeVisible({
        timeout: 15_000,
      });
      await expect(
        page.getByText(/Dispatch and driver duty is not part of Gold Multi-Location/i),
      ).toBeVisible();

      const branchSelectOnDenied = page
        .locator('header select')
        .filter({ has: page.locator('option', { hasText: /HSR Hub/i }) })
        .first();
      await expect(branchSelectOnDenied).toHaveValue(hsrId);
      await Promise.all([
        page.waitForResponse(
          (res) => res.url().includes('/users/me/active-branch') && res.ok(),
          { timeout: 15_000 },
        ),
        branchSelectOnDenied.selectOption('all'),
      ]);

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
});
