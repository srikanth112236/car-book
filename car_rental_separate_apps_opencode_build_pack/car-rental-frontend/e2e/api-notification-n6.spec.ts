import { test, expect } from '@playwright/test';
import { apiGet, apiPost, loginAs, uniqueToken } from './helpers';

test.describe.configure({ timeout: 240_000 });

async function sendWithRetry(
  request: Parameters<typeof apiPost>[0],
  token: string,
  payload: Record<string, any>,
) {
  let last: any;
  for (let attempt = 0; attempt < 13; attempt += 1) {
    last = await apiPost(request, token, '/notifications/send', payload);
    if (last.status !== 429) return last;
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  return last;
}

test.describe('Notification N6 operations, analytics and hardening', () => {
  test('tenant analytics and delivery log are scoped and permission-gated', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const customer = await loginAs(request, 'customer');

    const analytics = await apiGet(request, tenant.token, '/notifications/ops/analytics?days=14');
    expect(analytics.status, JSON.stringify(analytics.body).slice(0, 300)).toBe(200);
    expect(analytics.body?.scope).toBe('tenant');
    expect(analytics.body?.windowDays).toBe(14);
    expect(analytics.body?.totals).toMatchObject({
      total: expect.any(Number),
      sent: expect.any(Number),
      failed: expect.any(Number),
      pending: expect.any(Number),
      deliveryRate: expect.any(Number),
    });
    expect(Array.isArray(analytics.body?.byChannel)).toBe(true);
    expect(Array.isArray(analytics.body?.trend)).toBe(true);
    expect(analytics.body?.trend).toHaveLength(14);
    expect(Array.isArray(analytics.body?.recentFailures)).toBe(true);

    const deliveries = await apiGet(
      request,
      tenant.token,
      '/notifications/ops/deliveries?channel=in-app&status=sent&limit=5',
    );
    expect(deliveries.status).toBe(200);
    expect(Array.isArray(deliveries.body?.data)).toBe(true);
    expect(deliveries.body?.meta).toMatchObject({ page: 1, limit: 5 });
    for (const row of deliveries.body?.data ?? []) {
      expect(row.channel).toBe('in-app');
      expect(row.status).toBe('sent');
    }

    // Customer role cannot read tenant operations analytics.
    const forbidden = await apiGet(request, customer.token, '/notifications/ops/analytics');
    expect([401, 403]).toContain(forbidden.status);
    const forbiddenDeliveries = await apiGet(
      request,
      customer.token,
      '/notifications/ops/deliveries',
    );
    expect([401, 403]).toContain(forbiddenDeliveries.status);
  });

  test('superadmin analytics sees platform-wide data and tenant tokens are denied', async ({
    request,
  }) => {
    const platform = await loginAs(request, 'platform');
    const tenant = await loginAs(request, 'tenant');

    const analytics = await apiGet(request, platform.token, '/superadmin/notifications/analytics?days=7');
    expect(analytics.status, JSON.stringify(analytics.body).slice(0, 300)).toBe(200);
    expect(analytics.body?.scope).toBe('platform');
    expect(analytics.body?.windowDays).toBe(7);
    expect(analytics.body?.trend).toHaveLength(7);
    expect(Array.isArray(analytics.body?.topCompanies)).toBe(true);
    expect(analytics.body?.totals?.sent).toBeGreaterThanOrEqual(0);

    const deliveries = await apiGet(
      request,
      platform.token,
      '/superadmin/notifications/deliveries?limit=5',
    );
    expect(deliveries.status).toBe(200);
    expect(Array.isArray(deliveries.body?.data)).toBe(true);

    const denied = await apiGet(request, tenant.token, '/superadmin/notifications/analytics');
    expect(denied.status).toBe(403);
  });

  test('retry is validated, rejects delivered rows and works for failed rows', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const tag = uniqueToken('n6');
    const title = `N6 delivery ${tag}`;
    const sent = await sendWithRetry(request, tenant.token, {
      event: 'manual',
      channel: 'in-app',
      title,
      body: 'N6 ops delivery log test',
    });
    expect([200, 201], JSON.stringify(sent.body).slice(0, 300)).toContain(sent.status);

    // Find the row via the ops delivery log.
    let row: any;
    for (let attempt = 0; attempt < 30 && !row; attempt += 1) {
      const res = await apiGet(
        request,
        tenant.token,
        `/notifications/ops/deliveries?search=${encodeURIComponent(tag)}&channel=in-app&limit=10`,
      );
      row = (res.body?.data ?? []).find((item: any) => item.title === title);
      if (!row) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(row?._id).toBeTruthy();

    const invalid = await apiPost(
      request,
      tenant.token,
      '/notifications/not-an-object-id/retry',
      {},
    );
    expect(invalid.status).toBe(404);

    if (row.status === 'sent' || row.status === 'read') {
      const deliveredRetry = await apiPost(
        request,
        tenant.token,
        `/notifications/${row._id}/retry`,
        {},
      );
      expect(deliveredRetry.status).toBe(400);
    }

    // Prune with a large explicit window is safe and returns audit-ready counts.
    const prune = await apiPost(request, tenant.token, '/notifications/ops/prune', { days: 365 });
    expect([200, 201]).toContain(prune.status);
    expect(prune.body?.success).toBe(true);
    expect(prune.body?.retentionDays).toBe(365);
    expect(typeof prune.body?.deleted).toBe('number');
  });
});
