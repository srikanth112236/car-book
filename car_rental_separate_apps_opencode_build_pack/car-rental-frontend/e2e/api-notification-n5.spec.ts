import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  apiDelete,
  apiGet,
  apiPost,
  loginAs,
  uniqueToken,
} from './helpers';

test.describe.configure({ timeout: 240_000 });

async function waitForNotification(
  request: APIRequestContext,
  token: string,
  event: string,
  predicate: (row: any) => boolean,
  timeoutMs = 20_000,
): Promise<any> {
  const started = Date.now();
  let rows: any[] = [];
  while (Date.now() - started < timeoutMs) {
    const res = await apiGet(
      request,
      token,
      `/notifications?event=${encodeURIComponent(event)}&limit=100`,
    );
    rows = res.body?.data ?? res.body ?? [];
    const hit = (Array.isArray(rows) ? rows : []).find(predicate);
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(
    `Notification ${event} not found. Latest rows: ${JSON.stringify(rows.slice(0, 3)).slice(0, 600)}`,
  );
}

async function waitForPortalNotification(
  request: APIRequestContext,
  token: string,
  predicate: (row: any) => boolean,
  timeoutMs = 20_000,
): Promise<any> {
  const started = Date.now();
  let rows: any[] = [];
  while (Date.now() - started < timeoutMs) {
    const res = await apiGet(request, token, '/portal/notifications');
    rows = res.body ?? [];
    const hit = (Array.isArray(rows) ? rows : []).find(predicate);
    if (hit) return hit;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(
    `Portal notification not found. Latest rows: ${JSON.stringify(rows.slice(0, 3)).slice(0, 600)}`,
  );
}

test.describe('Notification N5 domain coverage and scheduled notifications', () => {
  test('new domain/scheduled events are catalogued and seeded with templates', async ({
    request,
  }) => {
    const platform = await loginAs(request, 'platform');
    const catalog = await apiGet(
      request,
      platform.token,
      '/superadmin/notification-templates/catalog',
    );
    expect(catalog.status).toBe(200);
    const keys = (catalog.body ?? []).map((row: any) => row.key);
    for (const key of [
      'booking.reminder',
      'invoice.overdue',
      'subscription.renewal_due',
      'contract.renewal_due',
      'maintenance.due',
      'incident.sla_breached',
      'reward.expiring',
    ]) {
      expect(keys).toContain(key);
    }
    const templates = await apiGet(
      request,
      platform.token,
      '/superadmin/notification-templates?key=booking.reminder',
    );
    expect(templates.status).toBe(200);
    const channels = new Set((templates.body ?? []).map((row: any) => row.channel));
    expect(channels.has('in-app')).toBe(true);
    expect(channels.has('sms')).toBe(true);
    expect(channels.has('email')).toBe(true);
    expect(channels.has('push')).toBe(true);
  });

  test('booking-reminders task notifies staff and the customer portal', async ({ request }) => {
    const tenant = await loginAs(request, 'tenant');
    const customer = await loginAs(request, 'customer');
    const branches = await apiGet(request, tenant.token, '/branches');
    const branchRows = branches.body?.data ?? branches.body ?? [];
    const branchId = String(branchRows[0]?._id || '');
    expect(branchId).toBeTruthy();
    const customers = await apiGet(request, tenant.token, '/customers?search=srikanth&limit=5');
    const customerRow = (customers.body?.data ?? customers.body ?? [])[0];
    expect(customerRow?._id).toBeTruthy();

    const scheduledAt = new Date(Date.now() + 4 * 3600_000).toISOString();
    const booking = await apiPost(request, tenant.token, '/bookings', {
      bookingType: 'one-way',
      branchId,
      customerId: String(customerRow._id),
      assetClass: 'car',
      scheduledAt,
      withDriver: true,
      trip: { pickup: 'Hyderabad', drop: 'Secunderabad' },
    });
    expect([200, 201], JSON.stringify(booking.body)?.slice(0, 500)).toContain(booking.status);
    const bookingId = String(booking.body?._id || booking.body?.data?._id || '');
    expect(bookingId).toBeTruthy();

    const run = await apiPost(request, tenant.token, '/tasks/run/booking-reminders', {});
    expect([200, 201], JSON.stringify(run.body).slice(0, 300)).toContain(run.status);
    expect(Number(run.body?.notified || 0)).toBeGreaterThanOrEqual(1);

    const staffNotif = await waitForNotification(
      request,
      tenant.token,
      'booking.reminder',
      (row) => String(row.data?.bookingId || '') === bookingId && !row.userId,
    );
    expect(staffNotif.title).toBe('Upcoming booking reminder');
    expect(staffNotif.channel).toBe('in-app');
    expect(staffNotif.data.deepLink).toBe(`/admin/bookings/${bookingId}`);
    expect(staffNotif.data.templateKey).toBe('booking.reminder');

    const portalNotif = await waitForPortalNotification(
      request,
      customer.token,
      (row) => String(row.data?.bookingId || '') === bookingId,
    );
    expect(portalNotif.title).toBe('Upcoming booking reminder');
    expect(String(portalNotif.message || '')).toContain('Reminder');
  });

  test('contract renewal reminders publish contract.renewal_due notifications', async ({
    request,
  }) => {
    const platform = await loginAs(request, 'platform');
    const tenant = await loginAs(request, 'tenant');
    const tag = uniqueToken('n5').replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase();
    const endDate = new Date(Date.now() + 10 * 86400_000).toISOString();
    const startDate = new Date(Date.now() - 355 * 86400_000).toISOString();
    const created = await apiPost(request, platform.token, '/superadmin/enterprise-contracts', {
      tenantName: `N5 Contract ${tag}`,
      adminEmail: `n5-contract-${tag}@example.com`,
      companyId: 'comp_demo_seed01',
      contractValueINR: 100000,
      billingCycle: 'yearly',
      startDate,
      endDate,
      renewalReminderDays: 30,
    });
    expect([200, 201], JSON.stringify(created.body).slice(0, 500)).toContain(created.status);
    const contract = created.body?.data ?? created.body;
    const contractId = String(contract?._id || contract?.id || '');
    const contractNumber = String(contract?.contractNumber || '');
    expect(contractId).toBeTruthy();
    expect(contractNumber).toBeTruthy();

    try {
      const run = await apiPost(
        request,
        platform.token,
        '/superadmin/enterprise-contracts/run-reminders',
        {},
      );
      expect([200, 201], JSON.stringify(run.body).slice(0, 300)).toContain(run.status);
      expect(Number(run.body?.reminders || 0)).toBeGreaterThanOrEqual(1);

      const notif = await waitForNotification(
        request,
        tenant.token,
        'contract.renewal_due',
        (row) => String(row.data?.contractNumber || '') === contractNumber,
      );
      expect(notif.title).toBe('Contract renewal due');
      expect(notif.channel).toBe('in-app');
      expect(notif.data.deepLink).toBe('/admin/saas-billing');
      expect(notif.data.templateKey).toBe('contract.renewal_due');
    } finally {
      await apiDelete(request, platform.token, `/superadmin/enterprise-contracts/${contractId}`);
    }
  });
});
