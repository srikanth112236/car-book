import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe('Phase 9 — approvals, audit and offline queue UI', () => {
  test.beforeEach(async ({ page }) => {
    // API tests in the same worker share cookies with the browser context.
    // Clear them so the login form is not immediately redirected away.
    await page.context().clearCookies();
    await page.goto('/login').catch(() => undefined);
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    }).catch(() => undefined);
  });

  test('approval inbox renders filters, counts and detail', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/approvals');
    await expect(page.getByRole('heading', { name: 'Approvals inbox' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Waiting \(\d+\)/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Overdue', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Damage claim/ })).toBeVisible();
  });

  test('decided approvals are grouped by month', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/approvals');
    await page.getByRole('button', { name: 'Decided' }).click();
    await expect(page.getByText(/January|February|March|April|May|June|July|August|September|October|November|December/).first()).toBeVisible();
  });

  test('audit page supports dates, export, manifest and full verification', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/audit-logs');
    await expect(page.getByRole('heading', { name: 'History of changes' })).toBeVisible();
    await expect(page.locator('input[type="date"]')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download manifest' })).toBeVisible();
    await page.getByRole('button', { name: 'Run full check' }).click();
    await expect(page.getByText(/Integrity verified/)).toBeVisible({ timeout: 30_000 });
  });

  test('offline queue page renders without an empty state crash', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/offline-queue');
    await expect(page.getByRole('heading', { name: 'Saved on this device' })).toBeVisible();
    await expect(page.getByText(/Browser storage available/i)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Device notifications' })).toBeVisible();
    await expect(page.getByText(/Server push not configured|Notifications connected|Not supported by this browser|Not enabled on this browser/i)).toBeVisible();
  });
});
