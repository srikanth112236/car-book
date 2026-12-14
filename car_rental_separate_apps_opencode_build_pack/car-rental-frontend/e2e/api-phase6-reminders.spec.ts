import { test, expect } from '@playwright/test';
import { apiGet, apiPost, loginAs } from './helpers';

test.describe('Phase 6 — approval reminders, escalation and digest', () => {
  test('manual reminder and digest runs are available to the owner', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const reminders = await apiPost(request, tenant.token, '/approvals/reminders/run', {});
    expect(reminders.status).toBe(201);
    expect(typeof reminders.body?.notifications).toBe('number');
    expect(typeof reminders.body?.escalated).toBe('number');

    const digest = await apiPost(request, tenant.token, '/approvals/digest/run', {});
    expect(digest.status).toBe(201);
    expect(typeof digest.body?.digests).toBe('number');
    expect(typeof digest.body?.emailDigests).toBe('number');

    // Digest delivery is idempotent per day (dayKey), so the second project run
    // reuses the morning digest instead of creating a new row; query by event
    // rather than hoping it survives in the latest-25 unfiltered list, which
    // floods during a full-suite run.
    const notifications = await apiGet(request, tenant.token, '/notifications?event=approval.digest&limit=5');
    expect(notifications.status).toBe(200);
    const rows = Array.isArray(notifications.body) ? notifications.body : notifications.body?.data ?? [];
    const count = await apiGet(request, tenant.token, '/approvals/inbox/count');
    if (Number(count.body?.pending || 0) > 0) {
      const digestRows = rows.filter((row: any) => row.event === 'approval.digest');
      expect(digestRows.length).toBeGreaterThanOrEqual(1);
    }
  });

  test('a staff role cannot run approval reminders', async ({ request }) => {
    const fleet = await loginAs(request, 'fleet');
    const result = await apiPost(request, fleet.token, '/approvals/reminders/run', {});
    expect([401, 403]).toContain(result.status);
  });
});
