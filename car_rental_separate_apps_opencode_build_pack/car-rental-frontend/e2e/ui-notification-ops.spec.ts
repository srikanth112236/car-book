import { test, expect } from '@playwright/test';
import { apiPost, loginAs, uniqueToken } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 240_000 });

test.describe('Notification operations console (N6)', () => {
  test('tenant admin sees analytics, channel performance and filtered delivery log', async ({
    page,
    request,
  }) => {
    const tenant = await loginAs(request, 'tenant');
    const tag = uniqueToken('ui-n6');
    const title = `N6 Ops ${tag}`;
    let sent: any;
    for (let attempt = 0; attempt < 13; attempt += 1) {
      sent = await apiPost(request, tenant.token, '/notifications/send', {
        event: 'manual',
        channel: 'in-app',
        title,
        body: `Ops console body ${tag}`,
      });
      if (sent.status !== 429) break;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    expect([200, 201], JSON.stringify(sent.body).slice(0, 300)).toContain(sent.status);

    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/notification-ops');

    await expect(page.getByTestId('notification-ops-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('heading', { name: 'Notification Delivery & Analytics' })).toBeVisible();
    await expect(page.getByTestId('ops-total')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('ops-sent')).toBeVisible();
    await expect(page.getByTestId('ops-failed')).toBeVisible();
    await expect(page.getByTestId('ops-delivery-rate')).toContainText('%');
    await expect(page.getByTestId('ops-channel-table')).toBeVisible();
    await expect(page.getByTestId('ops-trend')).toBeVisible();
    await expect(page.getByTestId('ops-delivery-table')).toBeVisible();

    await page.getByTestId('ops-channel-filter').selectOption('in-app');
    await page.getByTestId('ops-search').fill(tag);
    await page.getByTestId('ops-apply-filters').click();
    const row = page
      .getByTestId('ops-delivery-row')
      .filter({ hasText: title })
      .first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(row).toContainText('in-app');
    await expect(page.locator('body')).not.toContainText('Something went wrong');
  });
});
