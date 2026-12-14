import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';

async function expectBasicA11y(page: import('@playwright/test').Page) {
  await expect(page.locator('main')).toBeVisible();
  await expect(page.locator('h1').first()).toBeVisible();
  const unnamedButtons = await page.locator('main button').evaluateAll((buttons) =>
    buttons.filter((button) => {
      const text = (button.textContent || '').trim();
      return !text && !button.getAttribute('aria-label') && !button.getAttribute('title');
    }).length,
  );
  expect(unnamedButtons).toBe(0);
  const missingAlt = await page.locator('main img:not([alt])').count();
  expect(missingAlt).toBe(0);
}

test.describe('Phase 10 — accessibility smoke', () => {
  test.beforeEach(async ({ page }) => {
    await page.context().clearCookies();
    await page.goto('/login').catch(() => undefined);
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    }).catch(() => undefined);
  });

  test('approvals, audit and queue pages have named controls', async ({ page }) => {
    await staffLogin(page, 'tenant');
    for (const path of ['/admin/approvals', '/admin/audit-logs', '/admin/offline-queue']) {
      await staffGoto(page, 'tenant', path);
      await expectBasicA11y(page);
    }
  });

  test('approval detail opens and closes with the keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/approvals');
    const row = page.locator('ul[aria-label="Approval requests"] button').first();
    if (!(await row.count())) return;
    await row.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Approval request' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});
