import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe('Phase 11 - compact fleet catalogue and paper register', () => {
  test.beforeEach(async ({ page }) => {
    await page.context().clearCookies();
    await page.goto('/login').catch(() => undefined);
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    }).catch(() => undefined);
  });

  test('vehicle features use a compact catalogue with management controls', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/features');
    await expect(page.getByRole('heading', { name: 'Vehicle features' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add feature' })).toBeVisible();
    // The column-header row is desktop-only (hidden md:grid); coverage values
    // remain visible inline on mobile rows, just without the header label.
    if ((page.viewportSize()?.width ?? 1280) >= 768) {
      await expect(page.getByText('Coverage', { exact: true })).toBeVisible();
    }
    await expect(page.getByRole('button', { name: /Edit / }).first()).toBeVisible();
  });

  test('fleet papers register lists all papers and explains the OCR placeholder', async ({ page }) => {
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/documents');
    await expect(page.getByRole('heading', { name: 'Fleet papers' })).toBeVisible();
    await expect(page.getByText(/\d+ active papers/)).toBeVisible();
    await expect(page.getByText(/vehicles · .* drivers/)).toBeVisible();
    await page.getByRole('button', { name: 'Add paper' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add paper' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(/OCR is not enabled yet/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Add paper' })).toBeVisible();
  });
});
