import { test, expect } from '@playwright/test';
import { apiPost, loginAs, uniqueToken } from './helpers';
import { staffGoto, staffLogin } from './helpers/ui';

test.describe.configure({ timeout: 180_000 });

test.describe('Notification centre UI (N4)', () => {
  test('receives live notifications, filters by search/category and marks read', async ({
    page,
    request,
  }) => {
    const tenant = await loginAs(request, 'tenant');
    await staffLogin(page, 'tenant');
    await staffGoto(page, 'tenant', '/admin/notifications');

    await expect(page.getByTestId('notification-page')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('notification-live-status')).toContainText('Live', {
      timeout: 20_000,
    });
    await expect(page.getByTestId('notification-search')).toBeVisible();
    await expect(page.getByTestId('notification-category-filter')).toBeVisible();

    const tag = uniqueToken('ui-n4');
    const title = `N4 live ${tag}`;
    const sent = await apiPost(request, tenant.token, '/notifications/send', {
      event: 'booking.status_changed',
      title,
      body: `Live delivered body ${tag}`,
      data: { bookingId: 'n4-live-booking' },
    });
    expect([200, 201], JSON.stringify(sent.body).slice(0, 300)).toContain(sent.status);

    const row = page.getByTestId('notification-row').filter({ hasText: title }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('notification-unread-count')).toContainText(/\d+ unread/);

    // Search narrows the feed to this notification.
    await page.getByTestId('notification-search').fill(tag);
    await expect(row).toBeVisible({ timeout: 15_000 });

    // Category filter actually filters server-side.
    await page.getByTestId('notification-category-filter').selectOption('finance');
    await expect(row).toBeHidden({ timeout: 15_000 });
    await page.getByTestId('notification-category-filter').selectOption('booking');
    await expect(row).toBeVisible({ timeout: 15_000 });

    await row.getByRole('button', { name: 'Mark read' }).click();
    await expect(row).toHaveAttribute('data-status', 'read', { timeout: 15_000 });
  });
});
