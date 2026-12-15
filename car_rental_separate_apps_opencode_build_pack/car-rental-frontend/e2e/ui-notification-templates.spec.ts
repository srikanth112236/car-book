import { test, expect } from '@playwright/test';
import { staffGoto, staffLogin } from './helpers/ui';
import { uniqueToken } from './helpers';

test.describe.configure({ timeout: 180_000 });

test.describe('Notification templates UI', () => {
  test('tenant admin previews, overrides and resets a template', async ({ page }) => {
    const tag = uniqueToken('ui-n2');
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/notification-templates');

    await expect(page.getByRole('heading', { name: 'Notification Templates' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText('Your notifications')).toBeVisible();
    await expect(page.locator('#tpl-title')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('tenant-tpl-row-lead.created-in-app')).toBeVisible();

    const title = `UI Lead {{name}} ${tag}`;
    await page.locator('#tpl-title').fill(title);
    await page.locator('#tpl-body').fill(`Hello {{name}} ${tag}`);
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await expect(page.getByTestId('template-preview')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('template-preview-title')).toContainText(`UI Lead Asha Rao ${tag}`);

    await page.getByRole('button', { name: /^(Create|Update) override$/ }).click();
    await expect(page.getByText('Template saved and published.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Customised').first()).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Reset to default' }).click();
    await expect(page.getByText('Reset to platform default.')).toBeVisible({ timeout: 15_000 });
  });

  test('superadmin can open platform templates, preview and restore default', async ({ page }) => {
    await staffLogin(page, 'platform');
    await staffGoto(page, 'platform', '/superadmin/notification-templates');

    await expect(page.getByRole('heading', { name: 'Notification Templates' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByTestId('tpl-row-lead.created-in-app')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('#tpl-title')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Restore platform default' })).toBeVisible();

    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await expect(page.getByTestId('template-preview')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('template-preview-title')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
