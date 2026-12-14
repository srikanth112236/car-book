import { test, expect } from '@playwright/test';
import {
  PUBLIC_API_KEY,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  loginAs,
  randomPhone,
} from './helpers';

test.describe.configure({ timeout: 300_000 });

/**
 * Outbox worker (S15) through the real stack: enqueue -> claim -> publish, and
 * enqueue -> webhook delivery failure -> backoff + stored delivery result ->
 * replay -> published. The webhook points at a closed local HTTPS port, so it
 * fails fast without any external traffic.
 */
test.describe('Outbox worker', () => {
  test('domain event is enqueued, claimed and published', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const lead = await apiPost(
      request,
      undefined,
      '/public/leads?companyId=comp_demo_seed01',
      {
        name: 'Outbox Publish E2E',
        phone: randomPhone(),
        travelDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
        source: 'e2e:outbox-publish',
      },
      { 'x-api-key': PUBLIC_API_KEY },
    );
    expect(lead.status, JSON.stringify(lead.body)?.slice(0, 300)).toBeLessThan(400);

    // events.publish() enqueues asynchronously (void), so poll: process, look, retry.
    let row: any = null;
    for (let attempt = 0; attempt < 8 && !row; attempt += 1) {
      const processed = await apiPost(request, tenant.token, '/outbox/process', {});
      expect(processed.status).toBeLessThan(400);
      const published = await apiGet(request, tenant.token, '/outbox?status=published&limit=100');
      // Newest lead.created first (list is createdAt desc); ours was just created.
      row = (published.body ?? []).find(
        (item: any) =>
          item.type === 'lead.created' && item.payload?.name === 'Outbox Publish E2E',
      );
      if (!row) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    expect(row, 'our lead.created event was published by the worker').toBeTruthy();
    expect(row.status).toBe('published');
    expect(row.publishedAt).toBeTruthy();
  });

  test('failed delivery is recorded, replayable and then published', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    // Webhooks are a plan feature; grant it for this test via the platform
    // entitlement API and always restore it afterwards.
    const platform = await loginAs(request, 'platform');
    const enable = await apiPatch(request, platform.token, '/superadmin/tenants/comp_demo_seed01/entitlements', {
      featureOverrides: { apiWebhooks: true },
    });
    test.skip(enable.status >= 400, `could not enable apiWebhooks: ${String(enable.body?.message).slice(0, 120)}`);

    // Remove dead hooks left behind by earlier interrupted runs.
    const existingHooks = await apiGet(request, tenant.token, '/webhooks');
    for (const item of existingHooks.body ?? []) {
      if (String(item.url || '').startsWith('https://127.0.0.1:1/')) {
        await apiDelete(request, tenant.token, `/webhooks/${item._id || item.id}`).catch(() => undefined);
      }
    }

    let hookId = '';
    try {
      const hook = await apiPost(request, tenant.token, '/webhooks', {
        url: 'https://127.0.0.1:1/hook',
        events: ['*'],
        secret: 'whsec_e2e_outbox',
      });
      expect([200, 201], JSON.stringify(hook.body)?.slice(0, 300)).toContain(hook.status);
      hookId = String(hook.body?.id);
      expect(hookId).toBeTruthy();

      // Produce a real domain event through a public write.
      const lead = await apiPost(
        request,
        undefined,
        '/public/leads?companyId=comp_demo_seed01',
        {
          name: 'Outbox Retry E2E',
          phone: randomPhone(),
          travelDate: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
          source: 'e2e:outbox',
        },
        { 'x-api-key': PUBLIC_API_KEY },
      );
      expect(lead.status, JSON.stringify(lead.body)?.slice(0, 300)).toBeLessThan(400);

      // Drain through the real worker entry point until our event is claimed.
      let row: any = null;
      for (let attempt = 0; attempt < 8 && !row; attempt += 1) {
        await apiPost(request, tenant.token, '/outbox/process', {});
        const failedRows = await apiGet(request, tenant.token, '/outbox?status=failed&limit=100');
        row = (failedRows.body ?? []).find(
          (item: any) =>
            item.payload?.name === 'Outbox Retry E2E' &&
            (item.deliveryResults ?? []).some((result: any) => String(result.webhookId) === hookId),
        );
        if (!row) await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      expect(row, 'failed outbox row for our webhook').toBeTruthy();
      expect(Number(row.attempts)).toBe(1);
      expect(row.deliveryResults.some((result: any) => result.ok === false)).toBe(true);
      expect(String(row.error || '')).not.toBe('');

      // Remove the dead hook, replay the event and drain again: now published.
      const removed = await apiDelete(request, tenant.token, `/webhooks/${hookId}`);
      expect(removed.status).toBeLessThan(400);
      hookId = '';
      const replay = await apiPost(request, tenant.token, `/outbox/${row._id}/replay`, {});
      expect(replay.status).toBeLessThan(400);
      // The batch is oldest-first and a crashed previous run may leave a claim
      // lock that expires after 120s, so poll up to ~150s until published.
      let republished = false;
      for (let attempt = 0; attempt < 75 && !republished; attempt += 1) {
        await apiPost(request, tenant.token, '/outbox/process', {});
        const published = await apiGet(request, tenant.token, '/outbox?status=published&limit=100');
        republished = (published.body ?? []).some((item: any) => item.eventId === row.eventId);
        if (!republished) await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      expect(republished, 'replayed event is published after draining').toBe(true);

      const stats = await apiGet(request, tenant.token, '/outbox/stats');
      expect(typeof stats.body?.pending).toBe('number');
      expect(typeof stats.body?.dead).toBe('number');
    } finally {
      if (hookId) await apiDelete(request, tenant.token, `/webhooks/${hookId}`).catch(() => undefined);
      await apiPatch(request, platform.token, '/superadmin/tenants/comp_demo_seed01/entitlements', {
        featureOverrides: { apiWebhooks: null },
      }).catch(() => undefined);
    }
  });
});

