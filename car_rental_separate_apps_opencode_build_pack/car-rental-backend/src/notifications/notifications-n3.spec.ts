import { BadRequestException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import {
  allowsChannelByPreferences,
  inQuietHours,
  notificationPreferenceCatalog,
  sanitizeNotificationPreferences,
} from './notification-preferences';
import { notificationEventFor } from './notification-events';
import { NotificationTemplateService } from './notification-template.service';

function chain(value: any) {
  return { select: () => ({ lean: async () => value }) };
}

function makeService(options: { customerPrefs?: Record<string, any>; userPrefs?: Record<string, any> } = {}) {
  const model: any = {
    findOne: jest.fn(() => ({ lean: async () => null })),
    create: jest.fn(async (doc: any) => ({ _id: 'notif1', ...doc })),
    findById: jest.fn(async () => null),
  };
  const events: any = { subscribe: jest.fn(() => () => undefined) };
  const providers: any = {};
  for (const channel of ['in-app', 'email', 'sms', 'whatsapp', 'push']) {
    providers[channel] = {
      channel,
      isConfigured: jest.fn(() => channel !== 'push'),
      send: jest.fn(async () => ({ delivered: true })),
    };
  }
  const realtime: any = {
    emitToCompany: jest.fn(),
    emitToUser: jest.fn(),
    emitToCustomerId: jest.fn(),
    disconnectUser: jest.fn(),
  };
  const queue: any = { enabled: true, enqueueNotification: jest.fn(async () => undefined) };
  const drivers: any = { findById: jest.fn(() => chain(null)) };
  const customers: any = {
    findOne: jest.fn((filter: any) =>
      chain(
        String(filter?._id) === '507f1f77bcf86cd799439012'
          ? {
              email: 'customer@example.com',
              phone: '+91 90000 00001',
              userId: '507f1f77bcf86cd799439014',
              preferences: options.customerPrefs || {},
            }
          : null,
      ),
    ),
  };
  const users: any = {
    find: jest.fn(() => chain([])),
    findOne: jest.fn((filter: any) =>
      chain(
        String(filter?._id) === '507f1f77bcf86cd799439013'
          ? {
              email: 'driver@example.com',
              phone: '+91 90000 00002',
              notificationPreferences: options.userPrefs || {},
            }
          : null,
      ),
    ),
  };
  const templateService: any = { renderForEvent: jest.fn(async () => null) };
  const webPush: any = {
    isEnabled: jest.fn(() => true),
    hasActiveSubscription: jest.fn(async () => true),
    sendToUser: jest.fn(async () => ({ enabled: true, sent: 1, pruned: 0, failed: 0 })),
  };
  const svc = new NotificationsService(
    model,
    events,
    providers['in-app'],
    providers.email,
    providers.sms,
    providers.whatsapp,
    providers.push,
    realtime,
    queue,
    drivers,
    customers,
    users,
    templateService,
    webPush,
  );
  svc.onModuleInit();
  return { svc, model, providers, realtime, queue, drivers, customers, users, templateService, webPush };
}

describe('Notification N3 preferences engine', () => {
  it('exposes the full channel/category catalog for preference UIs', () => {
    const catalog = notificationPreferenceCatalog();
    expect(catalog.channels.map((row) => row.key)).toEqual([
      'in-app',
      'email',
      'sms',
      'whatsapp',
      'push',
    ]);
    expect(catalog.categories.find((row) => row.key === 'booking')?.events.length).toBeGreaterThan(0);
    expect(catalog.protectedEvents).toContain('driver.sos');
    expect(catalog.defaults.quietHours.start).toBe('22:00');
  });

  it('applies channel, category, marketing, digest and quiet-hours preferences', () => {
    expect(
      allowsChannelByPreferences(
        { categories: { booking: { email: false } } },
        { channel: 'email', event: 'booking.confirmed' },
      ),
    ).toBe(false);
    expect(
      allowsChannelByPreferences(
        { categories: { booking: { email: false } } },
        { channel: 'sms', event: 'booking.confirmed' },
      ),
    ).toBe(true);
    expect(
      allowsChannelByPreferences(
        { marketingNotify: false },
        { channel: 'email', event: 'marketing.promotional_offer' },
      ),
    ).toBe(false);
    expect(
      allowsChannelByPreferences(
        { transactionalNotify: false },
        { channel: 'email', event: 'booking.confirmed' },
      ),
    ).toBe(false);
    expect(
      allowsChannelByPreferences(
        { transactionalNotify: false },
        { channel: 'email', event: 'driver.sos' },
      ),
    ).toBe(true);
    const quiet = {
      enabled: true,
      start: '22:00',
      end: '07:00',
      timezone: 'Asia/Kolkata',
    };
    const midnightIst = new Date('2026-12-15T18:30:00.000Z'); // 00:00 IST
    expect(inQuietHours(quiet, midnightIst)).toBe(true);
    expect(
      allowsChannelByPreferences(
        { quietHours: quiet },
        { channel: 'email', event: 'booking.confirmed', now: midnightIst },
      ),
    ).toBe(false);
    expect(
      allowsChannelByPreferences(
        { quietHours: quiet },
        { channel: 'in-app', event: 'booking.confirmed', now: midnightIst },
      ),
    ).toBe(true);
    // Critical/security alerts cannot be muted by quiet hours or opt-outs.
    expect(
      allowsChannelByPreferences(
        { quietHours: quiet, emailNotify: false },
        { channel: 'email', event: 'driver.sos', now: midnightIst },
      ),
    ).toBe(true);
  });

  it('sanitizes preference patches and drops unknown keys', () => {
    const next = sanitizeNotificationPreferences(
      {
        emailNotify: false,
        digestMode: 'daily',
        quietHours: { enabled: true, start: '21:30', end: '06:15', timezone: 'Asia/Kolkata' },
        categories: { booking: { sms: false }, unknownCategory: { email: false } },
        __proto__: { polluted: true },
        injected: 'nope',
      },
      {},
    );
    expect(next).toMatchObject({
      emailNotify: false,
      digestMode: 'daily',
      quietHours: { enabled: true, start: '21:30', end: '06:15' },
      categories: { booking: { sms: false } },
    });
    expect(next.categories.unknownCategory).toBeUndefined();
    expect((next as any).injected).toBeUndefined();
    expect(({} as any).polluted).toBeUndefined();
  });
});

describe('Notification N3 multi-channel fan-out', () => {
  const CUSTOMER_ID = '507f1f77bcf86cd799439012';
  const USER_ID = '507f1f77bcf86cd799439013';

  it('routes each audience to in-app, push, sms and email per template channels and preferences', async () => {
    const { svc, templateService } = makeService();
    templateService.renderForEvent.mockImplementation(async (_companyId: string, _key: string, channel: string) => {
      if (channel === 'sms') {
        return {
          title: 'SMS driver assigned',
          body: 'SMS body',
          dltTemplateId: 'DLT_BOOKING_1',
          deepLink: '/admin/bookings/b1',
        };
      }
      if (channel === 'whatsapp') {
        return {
          title: 'WhatsApp title',
          body: 'WhatsApp body',
          whatsappTemplateName: 'booking_update',
          whatsappLanguage: 'en_US',
        };
      }
      if (channel === 'email') {
        return {
          title: 'Email title',
          body: 'Email body',
          htmlBody: '<p>Email body</p>',
          deepLink: '/admin/bookings/b1',
        };
      }
      return { title: 'In-app title', body: 'In-app body', deepLink: '/admin/bookings/b1' };
    });
    const notifySpy = jest.spyOn(svc, 'notify').mockResolvedValue({ _id: 'x' } as any);

    await (svc as any).fromEvent({
      id: 'evt-n3',
      type: 'driver.assigned',
      companyId: 'comp1',
      at: new Date().toISOString(),
      payload: {
        bookingId: 'b1',
        customerId: CUSTOMER_ID,
        driverId: '507f1f77bcf86cd799439011',
        driverUserId: USER_ID,
        summary: 'Driver assigned to BK-1',
      },
    });

    // driver.assigned default channels: in-app, push, sms.
    // Targets: driver user (all 3), customer (all 3), company (in-app only).
    expect(notifySpy).toHaveBeenCalledTimes(7);
    const calls = notifySpy.mock.calls.map((call: any[]) => call[1]);
    expect(calls.filter((row: any) => row.channel === 'in-app')).toHaveLength(3);
    expect(
      calls.find(
        (row: any) => row.channel === 'sms' && row.userId === USER_ID && row.customerId === undefined,
      ),
    ).toMatchObject({
      to: '+91 90000 00002',
      dltTemplateId: 'DLT_BOOKING_1',
      idempotencyKey: `evt:evt-n3:user:${USER_ID}:sms`,
      data: expect.objectContaining({ deepLink: '/admin/bookings/b1' }),
    });
    expect(
      calls.find((row: any) => row.channel === 'sms' && row.customerId === CUSTOMER_ID),
    ).toMatchObject({
      to: '+91 90000 00001',
      idempotencyKey: `evt:evt-n3:customer:${CUSTOMER_ID}:sms`,
    });
    expect(
      calls.find(
        (row: any) => row.channel === 'push' && row.customerId === CUSTOMER_ID,
      ),
    ).toMatchObject({
      userId: '507f1f77bcf86cd799439014',
      idempotencyKey: `evt:evt-n3:customer:${CUSTOMER_ID}:push`,
    });
    expect(
      calls.find((row: any) => row.channel === 'push' && row.userId === USER_ID),
    ).toMatchObject({
      idempotencyKey: `evt:evt-n3:user:${USER_ID}:push`,
    });
  });

  it('skips external channels when preferences opt out or provider is not configured', async () => {
    const { svc, templateService, providers } = makeService({
      customerPrefs: { smsNotify: false, pushNotify: false },
      userPrefs: { smsNotify: false },
    });
    templateService.renderForEvent.mockResolvedValue({ title: 'T', body: 'B' });
    const notifySpy = jest.spyOn(svc, 'notify').mockResolvedValue({ _id: 'x' } as any);
    providers.whatsapp.isConfigured.mockReturnValue(false);

    await (svc as any).fromEvent({
      id: 'evt-pref',
      type: 'driver.assigned',
      companyId: 'comp1',
      at: new Date().toISOString(),
      payload: {
        bookingId: 'b1',
        customerId: CUSTOMER_ID,
        driverId: '507f1f77bcf86cd799439011',
        driverUserId: USER_ID,
      },
    });
    const channels = notifySpy.mock.calls.map((call: any[]) => call[1].channel);
    // Every target opted out of SMS; only the driver still receives Push
    // (customer opted out of Push, company has no user recipient).
    expect(channels).toEqual(['in-app', 'push', 'in-app', 'in-app']);
  });

  it('renders email html and whatsapp template metadata from the resolved template', async () => {
    const { svc, templateService } = makeService();
    templateService.renderForEvent.mockImplementation(async (_companyId: string, _key: string, channel: string) => {
      if (channel === 'whatsapp') {
        return {
          title: 'Booking confirmed',
          body: 'WhatsApp body',
          whatsappTemplateName: 'booking_confirmed',
          whatsappLanguage: 'en_US',
        };
      }
      if (channel === 'email') {
        return {
          title: 'Booking confirmed',
          body: 'Email text',
          htmlBody: '<p>Email HTML</p>',
        };
      }
      return { title: 'Booking confirmed', body: 'Body' };
    });
    const notifySpy = jest.spyOn(svc, 'notify').mockResolvedValue({ _id: 'x' } as any);
    await (svc as any).fromEvent({
      id: 'evt-booking',
      type: 'booking.confirmed',
      companyId: 'comp1',
      at: new Date().toISOString(),
      payload: { bookingId: 'b1', customerId: CUSTOMER_ID, summary: 'Booking confirmed' },
    });
    const calls = notifySpy.mock.calls.map((call: any[]) => call[1]);
    expect(
      calls.find((row: any) => row.channel === 'email' && row.customerId === CUSTOMER_ID),
    ).toMatchObject({
      to: 'customer@example.com',
      htmlBody: '<p>Email HTML</p>',
      idempotencyKey: `evt:evt-booking:customer:${CUSTOMER_ID}:email`,
    });
    expect(
      calls.find((row: any) => row.channel === 'whatsapp' && row.customerId === CUSTOMER_ID),
    ).toMatchObject({
      to: '+91 90000 00001',
      whatsappTemplateName: 'booking_confirmed',
      whatsappLanguage: 'en_US',
    });
  });
});

describe('Notification N3 delivery paths', () => {
  it('delivers push rows through WebPushService and does not emit duplicate socket events', async () => {
    const { svc, model, providers, realtime, webPush } = makeService();
    const notification = (patch: Record<string, any>) => ({
      _id: 'n-push',
      companyId: 'comp1',
      status: 'pending',
      attempts: 0,
      channel: 'push',
      userId: '507f1f77bcf86cd799439013',
      title: 'Driver assigned',
      body: 'Body',
      data: { deepLink: '/admin/bookings/b1' },
      save: jest.fn(async () => undefined),
      ...patch,
    });
    model.findById.mockResolvedValueOnce(
      notification({ event: 'driver.assigned' }),
    );
    await (svc as any).deliver('n-push');
    expect(webPush.sendToUser).toHaveBeenCalledWith(
      'comp1',
      '507f1f77bcf86cd799439013',
      expect.objectContaining({
        title: 'Driver assigned',
        body: 'Body',
        deepLink: '/admin/bookings/b1',
        event: 'driver.assigned',
      }),
    );
    expect(providers.push.send).not.toHaveBeenCalled();
    expect(realtime.emitToUser).not.toHaveBeenCalled();
    expect(realtime.emitToCompany).not.toHaveBeenCalled();
  });

  it('delivers email rows with template metadata and never emits a socket notification', async () => {
    const { svc, model, providers, realtime } = makeService();
    const notification = {
      _id: 'n-email',
      companyId: 'comp1',
      status: 'pending',
      attempts: 0,
      channel: 'email',
      customerId: '507f1f77bcf86cd799439012',
      to: 'customer@example.com',
      event: 'booking.confirmed',
      title: 'Booking confirmed',
      body: 'Email body',
      htmlBody: '<p>Email body</p>',
      data: {},
      save: jest.fn(async () => undefined),
    };
    model.findById.mockResolvedValueOnce(notification);
    await (svc as any).deliver('n-email');
    expect(providers.email.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'customer@example.com',
        html: '<p>Email body</p>',
        title: 'Booking confirmed',
      }),
    );
    expect(notification.status).toBe('sent');
    expect(realtime.emitToCustomerId).not.toHaveBeenCalled();
    expect(realtime.emitToCompany).not.toHaveBeenCalled();
  });

  it('passes DLT and whatsapp template fields to channel providers', async () => {
    const { svc, model, providers } = makeService();
    const smsRow: any = {
      _id: 'n-sms',
      companyId: 'comp1',
      status: 'pending',
      attempts: 0,
      channel: 'sms',
      userId: '507f1f77bcf86cd799439013',
      to: '+91 90000 00002',
      event: 'driver.assigned',
      title: 'SMS title',
      body: 'SMS body',
      dltTemplateId: 'DLT_BOOKING_1',
      data: {},
      save: jest.fn(async () => undefined),
    };
    model.findById.mockResolvedValueOnce(smsRow);
    await (svc as any).deliver('n-sms');
    expect(providers.sms.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: '+91 90000 00002', dltTemplateId: 'DLT_BOOKING_1' }),
    );

    const waRow: any = {
      _id: 'n-wa',
      companyId: 'comp1',
      status: 'pending',
      attempts: 0,
      channel: 'whatsapp',
      customerId: '507f1f77bcf86cd799439012',
      to: '+91 90000 00001',
      event: 'booking.confirmed',
      title: 'WhatsApp title',
      body: 'WhatsApp body',
      whatsappTemplateName: 'booking_confirmed',
      whatsappLanguage: 'en_US',
      data: {},
      save: jest.fn(async () => undefined),
    };
    model.findById.mockResolvedValueOnce(waRow);
    await (svc as any).deliver('n-wa');
    expect(providers.whatsapp.send).toHaveBeenCalledWith(
      expect.objectContaining({
        whatsappTemplateName: 'booking_confirmed',
        whatsappLanguage: 'en_US',
      }),
    );
  });
});

describe('Notification N3 template channel metadata validation', () => {
  const svc: any = new NotificationTemplateService({} as any, {} as any, {} as any);
  const smsDef = notificationEventFor('booking.confirmed')!;

  it('accepts DLT id on SMS templates and WhatsApp template metadata on WhatsApp templates', () => {
    expect(
      svc.validateFields(smsDef, 'sms', {
        title: 'Confirmed',
        body: 'Body',
        dltTemplateId: 'DLT_BOOKING_1',
      }),
    ).toMatchObject({ dltTemplateId: 'DLT_BOOKING_1' });
    expect(
      svc.validateFields(smsDef, 'whatsapp', {
        title: 'Confirmed',
        body: 'Body',
        whatsappTemplateName: 'booking_confirmed',
        whatsappLanguage: 'en_US',
      }),
    ).toMatchObject({
      whatsappTemplateName: 'booking_confirmed',
      whatsappLanguage: 'en_US',
    });
    // Language defaults to en_US when only a template name is supplied.
    expect(
      svc.validateFields(smsDef, 'whatsapp', {
        title: 'Confirmed',
        body: 'Body',
        whatsappTemplateName: 'booking_confirmed',
      }),
    ).toMatchObject({ whatsappTemplateName: 'booking_confirmed', whatsappLanguage: 'en_US' });
  });

  it('rejects template metadata on the wrong channel or with unsafe formats', () => {
    expect(() =>
      svc.validateFields(smsDef, 'email', {
        title: 'Hi',
        body: 'Body',
        dltTemplateId: 'DLT_1',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      svc.validateFields(smsDef, 'sms', {
        title: 'Hi',
        body: 'Body',
        whatsappTemplateName: 'booking_confirmed',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      svc.validateFields(smsDef, 'sms', {
        title: 'Hi',
        body: 'Body',
        dltTemplateId: 'bad id!',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      svc.validateFields(smsDef, 'whatsapp', {
        title: 'Hi',
        body: 'Body',
        whatsappTemplateName: 'Bad-Name',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      svc.validateFields(smsDef, 'whatsapp', {
        title: 'Hi',
        body: 'Body',
        whatsappTemplateName: 'booking_confirmed',
        whatsappLanguage: 'english',
      }),
    ).toThrow(BadRequestException);
  });
});
