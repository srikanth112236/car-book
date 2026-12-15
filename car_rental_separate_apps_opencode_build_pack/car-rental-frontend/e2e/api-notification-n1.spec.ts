import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  apiGet,
  apiPatch,
  apiPost,
  loginAs,
  randomPhone,
  uniqueToken,
} from './helpers';

test.describe.configure({ timeout: 180_000 });

async function waitForNotification(
  request: APIRequestContext,
  token: string,
  event: string,
  predicate: (row: any) => boolean,
  timeoutMs = 12_000,
): Promise<any> {
  const started = Date.now();
  let rows: any[] = [];
  while (Date.now() - started < timeoutMs) {
    const res = await apiGet(request, token, `/notifications?event=${encodeURIComponent(event)}&limit=100`);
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
  timeoutMs = 12_000,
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

async function compliantCar(request: APIRequestContext, token: string, branchId: string): Promise<string> {
  const suffix = uniqueToken('n1').replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase();
  const created = await apiPost(request, token, '/vehicles', {
    registrationNumber: `TS09N1${suffix}`,
    assetClass: 'car',
    branchId,
    make: 'E2E',
    model: 'Notification',
    year: 2024,
    seats: 4,
    fuelType: 'Petrol',
    transmission: 'Manual',
  });
  expect([200, 201], JSON.stringify(created.body)?.slice(0, 400)).toContain(created.status);
  const vehicleId = String(created.body?._id || created.body?.data?._id || '');
  expect(vehicleId).toBeTruthy();
  for (const type of ['rc', 'insurance', 'puc']) {
    const doc = await apiPost(request, token, `/vehicles/${vehicleId}/compliance`, {
      type,
      policyNo: `E2E-${type.toUpperCase()}`,
      provider: 'E2E Provider',
      validTo: new Date(Date.now() + 365 * 86400000).toISOString(),
    });
    expect(doc.status, `compliance ${type}`).toBeLessThan(400);
  }
  return vehicleId;
}

test.describe('Notification N1 foundation', () => {
  test('lead, booking, driver, support and subscription events create notifications end to end', async ({
    request,
  }) => {
    const tenant = await loginAs(request, 'tenant');
    const platform = await loginAs(request, 'platform');
    const customer = await loginAs(request, 'customer');
    const tag = uniqueToken('n1');

    // 1. Lead created -> company/assignee in-app notification with deep link
    const lead = await apiPost(request, tenant.token, '/leads', {
      name: `N1 Lead ${tag}`,
      phone: randomPhone(),
      source: 'e2e:n1',
      pickup: 'Hyderabad',
      drop: 'Bengaluru',
    });
    expect([200, 201], JSON.stringify(lead.body)?.slice(0, 400)).toContain(lead.status);
    const leadId = String(lead.body?._id || lead.body?.data?._id || '');
    expect(leadId).toBeTruthy();
    const leadNotif = await waitForNotification(
      request,
      tenant.token,
      'lead.created',
      (row) => String(row.data?.leadId || '') === leadId,
    );
    expect(leadNotif.title).toBe('New lead received');
    expect(leadNotif.channel).toBe('in-app');
    expect(leadNotif.data.templateKey).toBe('lead.created');
    expect(leadNotif.data.category).toBe('crm');
    expect(leadNotif.data.deepLink).toBe(`/admin/leads/${leadId}`);

    // 2. Booking created -> staff company notification + customer portal notification
    const branches = await apiGet(request, tenant.token, '/branches');
    const branchRows = branches.body?.data ?? branches.body ?? [];
    const branchId = String(branchRows[0]?._id || '');
    expect(branchId).toBeTruthy();
    const customers = await apiGet(request, tenant.token, '/customers?search=srikanth&limit=5');
    const customerRow = (customers.body?.data ?? customers.body ?? [])[0];
    expect(customerRow?._id).toBeTruthy();

    const scheduledAt = new Date(Date.now() + 5 * 3600_000).toISOString();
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

    const bookingNotif = await waitForNotification(
      request,
      tenant.token,
      'booking.created',
      (row) => String(row.data?.bookingId || '') === bookingId,
    );
    expect(bookingNotif.title).toBe('New booking created');
    expect(bookingNotif.data.deepLink).toBe(`/admin/bookings/${bookingId}`);
    expect(bookingNotif.data.templateKey).toBe('booking.created');

    const portalBooking = await waitForPortalNotification(
      request,
      customer.token,
      (row) => String(row.data?.bookingId || '') === bookingId,
    );
    expect(portalBooking.title).toBe('New booking created');

    // 3. Driver assigned -> company notification + customer notification (and driver when linked)
    const vehicleId = await compliantCar(request, tenant.token, branchId);
    const drivers = await apiGet(request, tenant.token, '/drivers?limit=100');
    const driverRows: any[] = drivers.body?.data ?? drivers.body ?? [];
    const driver =
      driverRows.find((row: any) => String(row.email || '').toLowerCase() === 'driver1@demo.local') ||
      driverRows.find((row: any) =>
        [row.branchId, ...(Array.isArray(row.branchIds) ? row.branchIds : [])]
          .filter(Boolean)
          .some((id: any) => String(id) === branchId),
      );
    expect(driver?._id, 'a driver exists for assignment').toBeTruthy();

    const assigned = await apiPatch(request, tenant.token, `/bookings/${bookingId}/assign`, {
      vehicleId,
      driverId: String(driver._id),
      force: true,
    });
    expect([200, 201], JSON.stringify(assigned.body)?.slice(0, 500)).toContain(assigned.status);
    const driverNotif = await waitForNotification(
      request,
      tenant.token,
      'driver.assigned',
      (row) => String(row.data?.bookingId || '') === bookingId && !row.customerId && !row.userId,
    );
    expect(driverNotif.title).toBe('Driver assigned');
    expect(driverNotif.data.deepLink).toBe(`/admin/bookings/${bookingId}`);
    expect(driverNotif.customerId).toBeFalsy();

    // 4. Support ticket -> platform team notification; tenant comment/reply + status back to tenant
    const ticketSubject = `N1 support ticket ${tag}`;
    const ticket = await apiPost(request, tenant.token, '/superadmin/tenant-support', {
      subject: ticketSubject,
      description: 'Notification N1 support ticket',
      priority: 'HIGH',
      category: 'General',
    });
    expect([200, 201], JSON.stringify(ticket.body)?.slice(0, 500)).toContain(ticket.status);
    const ticketId = String(ticket.body?.ticketId || ticket.body?._id || ticket.body?.data?.ticketId || '');
    expect(ticketId).toBeTruthy();

    const newTicketNotif = await waitForNotification(
      request,
      platform.token,
      'support.new_ticket',
      (row) => String(row.data?.ticketId || '') === ticketId,
    );
    expect(String(newTicketNotif.title)).toMatch(/Support Ticket/i);
    expect(newTicketNotif.data.deepLink).toBe('/superadmin/support-tickets');

    const comment = await apiPost(request, tenant.token, `/superadmin/support-tickets/${ticketId}/comments`, {
      text: `Please check ${tag}`,
    });
    expect([200, 201], JSON.stringify(comment.body)?.slice(0, 400)).toContain(comment.status);
    const replyNotif = await waitForNotification(
      request,
      platform.token,
      'support.ticket_reply',
      (row) => String(row.data?.ticketId || '') === ticketId,
    );
    expect(String(replyNotif.body || '')).toContain(`Please check ${tag}`);

    const statusUpdate = await apiPatch(request, tenant.token, `/superadmin/support-tickets/${ticketId}`, {
      status: 'in_progress',
    });
    expect([200, 201], JSON.stringify(statusUpdate.body)?.slice(0, 400)).toContain(statusUpdate.status);
    const tenantStatusNotif = await waitForNotification(
      request,
      tenant.token,
      'support.ticket_status_update',
      (row) => String(row.data?.ticketId || '') === ticketId,
    );
    expect(tenantStatusNotif.data.deepLink).toBe('/admin/tenant-support');
    expect(String(tenantStatusNotif.body || '')).toMatch(/IN PROGRESS/i);

    // 5. Subscription event through the real CaaS assign flow (previously threw "not whitelisted")
    const cust = await apiPost(request, tenant.token, '/customers', {
      name: `N1 CaaS ${tag}`,
      phone: randomPhone(),
      email: `n1-${tag}@example.com`,
      branchId,
    });
    expect([200, 201], JSON.stringify(cust.body)?.slice(0, 400)).toContain(cust.status);
    const caasCustomerId = String(cust.body?._id || cust.body?.data?._id || '');
    expect(caasCustomerId).toBeTruthy();
    const plan = await apiPost(request, tenant.token, '/subscriptions/admin/plans', {
      name: `N1 Plan ${tag}`,
      code: `N1${Date.now().toString(36).toUpperCase()}`,
      tier: 'Economy',
      monthlyFee: 5000,
      includedKmPerMonth: 1000,
      allowedSwapsPerMonth: 2,
      extraKmChargeRate: 15,
      delayFeePerDay: 500,
      securityDeposit: 10000,
      eligibleVehicleClasses: ['car'],
      isActive: true,
    });
    expect([200, 201], JSON.stringify(plan.body)?.slice(0, 400)).toContain(plan.status);
    const planId = String(plan.body?._id || plan.body?.data?._id || '');
    expect(planId).toBeTruthy();
    const assignedSub = await apiPost(request, tenant.token, '/subscriptions/admin/assign', {
      customerId: caasCustomerId,
      planId,
      durationMonths: 1,
      branchId,
    });
    expect([200, 201], JSON.stringify(assignedSub.body)?.slice(0, 500)).toContain(assignedSub.status);
    const subId = String(assignedSub.body?.subscription?._id || assignedSub.body?.subscription?.id || '');
    const subNotif = await waitForNotification(
      request,
      tenant.token,
      'subscription.assigned',
      (row) =>
        (subId && String(row.data?.subscriptionId || '') === subId) ||
        String(row.customerId || '') === caasCustomerId,
    );
    expect(subNotif.channel).toBe('in-app');
    expect(String(subNotif.customerId)).toBe(caasCustomerId);
    expect(subNotif.data.deepLink).toBe('/admin/subscriptions');

    // 6. Manual send accepts previously whitelisted-missing templates and rejects unknown keys
    const whitelisted = [
      'driver.accepted',
      'ride.started',
      'review.requested',
      'quote.sent',
      'refund.requested',
      'inspection.approved',
      'contract.signed',
    ];
    for (const event of whitelisted) {
      const sent = await apiPost(request, tenant.token, '/notifications/send', {
        event,
        title: `N1 ${event} ${tag}`,
        body: 'Whitelist smoke',
        data: { bookingId: 'b1' },
      });
      expect([200, 201], `${event}: ${JSON.stringify(sent.body)?.slice(0, 200)}`).toContain(sent.status);
    }
    const accepted = await waitForNotification(
      request,
      tenant.token,
      'driver.accepted',
      (row) => String(row.title || '') === `N1 driver.accepted ${tag}`,
    );
    expect(accepted.data.deepLink).toBe('/admin/bookings/b1');
    expect(accepted.data.templateKey).toBe('driver.accepted');

    const unknown = await apiPost(request, tenant.token, '/notifications/send', {
      event: 'not.a.real.event',
      title: 'Unknown',
      body: 'Should reject',
    });
    expect(unknown.status).toBe(400);
  });
});
