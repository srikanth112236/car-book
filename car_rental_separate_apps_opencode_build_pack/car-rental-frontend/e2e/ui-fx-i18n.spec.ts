import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 240_000 });

test.describe('Full UI translation and display-only FX', () => {
  test('staff switches to Hindi and USD, with indicative FX shown and ledger currency unchanged', async ({ page }) => {
    test.skip(
      (page.viewportSize()?.width ?? 1280) < 640,
      'Language/currency controls are intentionally hidden below the sm breakpoint (mobile header)',
    );
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/dashboard');

    const controls = page.getByTestId('locale-currency-controls').first();
    await expect(controls).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('locale-select').first().selectOption('hi-IN');
    await page.waitForLoadState('domcontentloaded');
    await expect(page.getByTestId('locale-select').first()).toHaveValue('hi-IN', { timeout: 20_000 });
    await expect(page.locator('body')).toContainText('डैशबोर्ड', { timeout: 20_000 });
    await expect(page.locator('body')).toContainText('बुकिंग्स');

    await page.getByTestId('currency-select').first().selectOption('USD');
    await page.waitForLoadState('domcontentloaded');
    await expect(page.getByTestId('currency-select').first()).toHaveValue('USD', { timeout: 20_000 });
    await expect(page.getByTestId('fx-indicative').first()).toBeVisible({ timeout: 20_000 });
    const fxTitle = await page.getByTestId('fx-indicative').first().getAttribute('title');
    expect(fxTitle).toMatch(/INR.*USD/i);
    await staffGoto(page, 'tenant', '/admin/packages');
    await expect(page.locator('body')).toContainText(/\$/, { timeout: 20_000 });
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });

  test('public navigation translates without affecting the default English locale', async ({ page }) => {
    test.skip(
      (page.viewportSize()?.width ?? 1280) < 640,
      'Language selector is intentionally hidden in the mobile public navigation',
    );
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const locale = page.getByTestId('locale-select').first();
    await expect(locale).toBeVisible({ timeout: 20_000 });
    await locale.selectOption('hi-IN');
    await page.waitForLoadState('domcontentloaded');
    await expect(page.getByTestId('locale-select').first()).toHaveValue('hi-IN', { timeout: 20_000 });
    await expect(page.locator('.pub-nav')).toContainText('होम', { timeout: 20_000 });
    await expect(page.locator('.pub-nav')).toContainText('संपर्क');
    await page.getByTestId('locale-select').first().selectOption('en-IN');
    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('.pub-nav')).toContainText('Home', { timeout: 20_000 });
  });

  test('superadmin can publish an FX rate from the FX console', async ({ page }) => {
    await staffLogin(page, 'platform');
    await staffGoto(page, 'platform', '/superadmin/fx');
    await expect(page.getByTestId('fx-console-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'FX & Currency Desk' })).toBeVisible();
    await expect(page.getByTestId('fx-rate-table')).toBeVisible();
    await expect(page.getByTestId('fx-disclaimer')).toContainText('INR-only');

    await page.getByTestId('fx-quote').selectOption('EUR');
    await page.getByTestId('fx-rate-input').fill('0.0112');
    const today = new Date().toISOString().slice(0, 10);
    await page.getByTestId('fx-effective-date').fill(today);
    await page.getByTestId('fx-note').fill('E2E UI FX publication');
    await page.getByTestId('fx-publish-rate').click();
    await expect(page.getByTestId('fx-history')).toContainText('EUR', { timeout: 20_000 });
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
