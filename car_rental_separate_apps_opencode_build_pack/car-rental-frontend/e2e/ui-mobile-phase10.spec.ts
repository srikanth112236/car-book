import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe('Phase 10 — mobile layout', () => {
  test.beforeEach(async ({ page }) => {
    await page.context().clearCookies();
    await page.goto('/login').catch(() => undefined);
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    }).catch(() => undefined);
  });

  test('approval inbox opens the mobile detail sheet', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/approvals');
    await expect(page.getByRole('heading', { name: 'Approvals inbox' })).toBeVisible();
    const row = page.locator('ul[aria-label="Approval requests"] button').first();
    if (await row.count()) {
      await row.click();
      // App breakpoint is 1024px: below it the detail opens as a sheet (dialog),
      // at/above it the detail shows in the inline pane. Assert per viewport.
      const width = page.viewportSize()?.width ?? 1280;
      if (width < 1024) {
        await expect(page.getByRole('dialog', { name: 'Approval request' })).toBeVisible();
        await page.getByRole('button', { name: 'Close panel' }).click();
      } else {
        await expect(page.getByRole('heading', { name: 'Request details' })).toBeVisible();
      }
    }
  });

  test('audit filters remain usable at mobile width', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/audit-logs');
    await expect(page.getByRole('heading', { name: 'History of changes' })).toBeVisible();
    await expect(page.locator('input[type="date"]')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Run full check' })).toBeVisible();
  });

  test('saved-on-device page has no horizontal overflow', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/offline-queue');
    await expect(page.getByRole('heading', { name: 'Saved on this device' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(2);
  });
});
