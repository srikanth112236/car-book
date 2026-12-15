import { test, expect, type APIRequestContext } from '@playwright/test';
import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiPut,
  loginAs,
  uniqueToken,
} from './helpers';

test.describe.configure({ timeout: 180_000 });

async function findTenantNotification(
  request: APIRequestContext,
  token: string,
  event: string,
  title: string,
): Promise<any | undefined> {
  const res = await apiGet(
    request,
    token,
    `/notifications?event=${encodeURIComponent(event)}&limit=100`,
  );
  const rows = res.body?.data ?? res.body ?? [];
  return (Array.isArray(rows) ? rows : []).find(
    (row: any) => String(row.title || '') === title && row.channel === 'in-app',
  );
}

test.describe('Notification N3 preferences, fan-out metadata and portal routing', () => {
  test('staff notification preference matrix persists channels, categories, quiet hours and drops unknown keys', async ({
    request,
  }) => {
    const staff = await loginAs(request, 'branch');
    const initial = await apiGet(request, staff.token, '/notification-preferences');
    expect(initial.status).toBe(200);
    expect(initial.body?.catalog?.channels?.map((row: any) => row.key)).toEqual([
      'in-app',
      'email',
      'sms',
      'whatsapp',
      'push',
    ]);
    expect(initial.body?.catalog?.categories?.some((row: any) => row.key === 'booking')).toBe(true);
    expect(initial.body?.catalog?.protectedEvents).toContain('driver.sos');

    const updated = await apiPatch(request, staff.token, '/notification-preferences', {
      preferences: {
        emailNotify: false,
        digestMode: 'daily',
        quietHours: {
          enabled: true,
          start: '21:30',
          end: '06:15',
          timezone: 'Asia/Kolkata',
        },
        categories: {
          booking: { sms: false, email: false },
          unknownCategory: { email: false },
        },
        injected: 'ignored',
      },
    });
    expect(updated.status, JSON.stringify(updated.body).slice(0, 300)).toBe(200);
    expect(updated.body?.preferences).toMatchObject({
      emailNotify: false,
      digestMode: 'daily',
      quietHours: { enabled: true, start: '21:30', end: '06:15' },
      categories: { booking: { sms: false, email: false } },
    });
    expect(updated.body?.preferences?.categories?.unknownCategory).toBeUndefined();
    expect(updated.body?.preferences?.injected).toBeUndefined();

    const after = await apiGet(request, staff.token, '/notification-preferences');
    expect(after.body?.preferences).toMatchObject({
      emailNotify: false,
      digestMode: 'daily',
      categories: { booking: { sms: false, email: false } },
    });

    // /users/me keeps accepting the same preference patch shape for compatibility.
    const patchedMe = await apiPatch(request, staff.token, '/users/me', {
      notificationPreferences: { pushNotify: false, marketingNotify: true },
    });
    expect(patchedMe.status, JSON.stringify(patchedMe.body).slice(0, 300)).toBe(200);
    expect(patchedMe.body?.notificationPreferences).toMatchObject({
      pushNotify: false,
      marketingNotify: true,
      emailNotify: false,
    });

    // Restore safe defaults so later suites are unaffected.
    const restored = await apiPatch(request, staff.token, '/notification-preferences', {
      preferences: {
        emailNotify: true,
        smsNotify: true,
        whatsappNotify: true,
        pushNotify: true,
        inAppNotify: true,
        marketingNotify: false,
        transactionalNotify: true,
        dailyDigest: true,
        digestMode: 'instant',
        quietHours: { enabled: false },
        categories: { booking: { sms: true, email: true } },
      },
    });
    expect(restored.status).toBe(200);
    expect(restored.body?.preferences).toMatchObject({
      emailNotify: true,
      digestMode: 'instant',
      quietHours: { enabled: false },
    });
  });

  test('customer portal preference matrix is persisted, sanitized and enforced by delivery', async ({
    request,
  }) => {
    const tenant = await loginAs(request, 'tenant');
    const customer = await loginAs(request, 'customer');
    const customers = await apiGet(request, tenant.token, '/customers?search=srikanth&limit=5');
    const row = (customers.body?.data ?? customers.body ?? [])[0];
    expect(row?._id).toBeTruthy();

    const initial = await apiGet(request, customer.token, '/portal/notification-preferences');
    expect(initial.status, JSON.stringify(initial.body).slice(0, 300)).toBe(200);
    expect(initial.body?.catalog?.channels?.length).toBe(5);
    const originalPreferredClass = initial.body?.preferences?.preferredClass;

    const updated = await apiPatch(
      request,
      customer.token,
      '/portal/notification-preferences',
      {
        preferences: {
          emailNotify: false,
          category: 'ignored-shape',
          categories: { booking: { 'in-app': false, email: false } },
          quietHours: { enabled: true, start: '22:00', end: '07:00', timezone: 'Asia/Kolkata' },
          injected: 'ignored',
        },
      },
    );
    expect(updated.status, JSON.stringify(updated.body).slice(0, 300)).toBe(200);
    expect(updated.body?.preferences).toMatchObject({
      emailNotify: false,
      categories: { booking: { 'in-app': false, email: false } },
      quietHours: { enabled: true, start: '22:00', end: '07:00' },
    });
    expect(updated.body?.preferences?.injected).toBeUndefined();
    expect(updated.body?.preferences?.preferredClass).toBe(originalPreferredClass);

    // Customer opted out of in-app booking events -> direct send is suppressed.
    const suppressedTitle = `N3 suppressed ${uniqueToken('pref')}`;
    const suppressed = await apiPost(request, tenant.token, '/notifications/send', {
      event: 'booking.status_changed',
      channel: 'in-app',
      customerId: String(row._id),
      title: suppressedTitle,
      body: 'Should not be delivered',
    });
    expect([200, 201]).toContain(suppressed.status);
    expect(
      await findTenantNotification(request, tenant.token, 'booking.status_changed', suppressedTitle),
    ).toBeUndefined();

    // Re-enable the category channel and prove delivery resumes.
    const resumed = await apiPatch(
      request,
      customer.token,
      '/portal/notification-preferences',
      { preferences: { categories: { booking: { 'in-app': true } } } },
    );
    expect(resumed.status).toBe(200);
    const deliveredTitle = `N3 delivered ${uniqueToken('pref')}`;
    const delivered = await apiPost(request, tenant.token, '/notifications/send', {
      event: 'booking.status_changed',
      channel: 'in-app',
      customerId: String(row._id),
      title: deliveredTitle,
      body: 'Delivered after opt-in',
    });
    expect([200, 201]).toContain(delivered.status);
    let found: any;
    for (let i = 0; i < 30 && !found; i += 1) {
      found = await findTenantNotification(
        request,
        tenant.token,
        'booking.status_changed',
        deliveredTitle,
      );
      if (!found) await new Promise((resolve) => setTimeout(resolve, 250));
    }
    expect(found?.title).toBe(deliveredTitle);

    // Restore customer notification defaults.
    const restored = await apiPatch(
      request,
      customer.token,
      '/portal/notification-preferences',
      {
        preferences: {
          emailNotify: true,
          marketingNotify: false,
          transactionalNotify: true,
          quietHours: { enabled: false },
          categories: { booking: { 'in-app': true, email: true } },
        },
      },
    );
    expect(restored.status).toBe(200);
  });

  test('DLT and WhatsApp template metadata round-trip through preview and are rejected on wrong channels', async ({
    request,
  }) => {
    const platform = await loginAs(request, 'platform');
    const tenant = await loginAs(request, 'tenant');
    const tag = uniqueToken('n3').replace(/[^a-z0-9]/gi, '').slice(-6).toUpperCase();
    const dltId = `DLT_N3_${tag}`;

    const smsList = await apiGet(
      request,
      platform.token,
      '/superadmin/notification-templates?key=booking.confirmed&channel=sms',
    );
    const smsTemplate = (smsList.body ?? []).find((r: any) => r.key === 'booking.confirmed');
    expect(smsTemplate?._id || smsTemplate?.id).toBeTruthy();
    const smsId = smsTemplate._id || smsTemplate.id;

    const updatedSms = await apiPatch(
      request,
      platform.token,
      `/superadmin/notification-templates/${smsId}`,
      {
        title: `Confirmed {{bookingNumber}} ${tag}`,
        body: 'Booking {{bookingNumber}} confirmed.',
        dltTemplateId: dltId,
      },
    );
    expect(updatedSms.status, JSON.stringify(updatedSms.body).slice(0, 400)).toBe(200);
    expect(updatedSms.body?.dltTemplateId).toBe(dltId);

    const smsPreview = await apiPost(
      request,
      platform.token,
      `/superadmin/notification-templates/${updatedSms.body._id || updatedSms.body.id}/preview`,
      {},
    );
    expect([200, 201]).toContain(smsPreview.status);
    expect(smsPreview.body?.dltTemplateId).toBe(dltId);

    // DLT id is rejected on non-SMS templates.
    const emailList = await apiGet(
      request,
      platform.token,
      '/superadmin/notification-templates?key=booking.confirmed&channel=email',
    );
    const emailTemplate = (emailList.body ?? []).find((r: any) => r.key === 'booking.confirmed');
    const badDlt = await apiPatch(
      request,
      platform.token,
      `/superadmin/notification-templates/${emailTemplate._id || emailTemplate.id}`,
      { dltTemplateId: 'DLT_WRONG_CHANNEL' },
    );
    expect(badDlt.status).toBe(400);

    // Restore platform SMS template default.
    const restoredSms = await apiPost(
      request,
      platform.token,
      `/superadmin/notification-templates/${updatedSms.body._id || updatedSms.body.id}/restore-default`,
      {},
    );
    expect([200, 201]).toContain(restoredSms.status);
    expect(restoredSms.body?.dltTemplateId).toBeFalsy();

    // Tenant WhatsApp override carries template name/language and previews it.
    const savedWa = await apiPut(
      request,
      tenant.token,
      '/settings/notification-templates/booking.confirmed',
      {
        channel: 'whatsapp',
        title: `Booking {{bookingNumber}} ${tag}`,
        body: 'Your booking {{bookingNumber}} is confirmed.',
        whatsappTemplateName: 'booking_confirmed',
        whatsappLanguage: 'en_US',
      },
    );
    expect(savedWa.status, JSON.stringify(savedWa.body).slice(0, 400)).toBe(200);
    expect(savedWa.body?.template).toMatchObject({
      channel: 'whatsapp',
      whatsappTemplateName: 'booking_confirmed',
      whatsappLanguage: 'en_US',
    });
    const waPreview = await apiPost(
      request,
      tenant.token,
      '/settings/notification-templates/booking.confirmed/preview',
      { channel: 'whatsapp' },
    );
    expect([200, 201]).toContain(waPreview.status);
    expect(waPreview.body?.whatsappTemplateName).toBe('booking_confirmed');
    expect(waPreview.body?.whatsappLanguage).toBe('en_US');

    const resetWa = await apiDelete(
      request,
      tenant.token,
      '/settings/notification-templates/booking.confirmed?channel=whatsapp',
    );
    expect(resetWa.status).toBe(200);
  });
});
