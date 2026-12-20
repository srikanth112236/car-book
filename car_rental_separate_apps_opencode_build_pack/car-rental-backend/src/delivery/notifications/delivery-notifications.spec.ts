import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import {
  DELIVERY_NOTIFICATION_EVENTS,
  DELIVERY_NOTIFICATION_MATRIX,
  deliveryNotificationAudiences,
  resolveDeliveryNotificationRoute,
  resolveDeliveryNotificationRoutes,
} from './delivery-notification-matrix';
import { DeliveryDeviceController } from './delivery-device.controller';
import { DeliveryDeviceService } from './delivery-device.service';
import {
  DELIVERY_MESSAGING_TRANSPORT,
  DevDeliveryMessagingTransport,
  UnavailableDeliveryMessagingTransport,
  createDeliveryMessagingTransport,
} from './delivery-messaging.transport';
import {
  DeliveryNotificationService,
  resolveDeliveryNotificationMaxAttempts,
  resolveDeliveryNotificationRetryBackoffMs,
} from './delivery-notification.service';
import { RiderDeviceSchema } from '../riders/schemas/rider-device.schema';
import { DevPushProvider } from '../providers/dev-push.provider';

const NOW = new Date('2026-12-19T10:00:00.000Z');
const ENV = { NODE_ENV: 'test' } as NodeJS.ProcessEnv;

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map(clone) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) out[key] = clone(item);
    return out as T;
  }
  return value;
}

function matchValue(actual: any, expected: any): boolean {
  if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
    for (const [op, value] of Object.entries(expected)) {
      if (op === '$exists') {
        if ((actual !== undefined) !== Boolean(value)) return false;
      } else if (op === '$in') {
        if (!(value as any[]).some((entry) => String(entry) === String(actual))) return false;
      } else if (op === '$nin') {
        if ((value as any[]).some((entry) => entry === null || entry === undefined ? actual === null || actual === undefined : String(entry) === String(actual))) {
          return false;
        }
      } else {
        return false;
      }
    }
    return true;
  }
  return String(actual ?? '') === String(expected ?? '');
}

function matches(doc: any, filter: any): boolean {
  return Object.entries(filter ?? {}).every(([key, value]) => matchValue(doc?.[key], value));
}

function applyUpdate(doc: any, update: any): void {
  for (const [key, value] of Object.entries(update?.$set ?? {})) doc[key] = clone(value);
  for (const key of Object.keys(update?.$unset ?? {})) delete doc[key];
  for (const [key, value] of Object.entries(update?.$inc ?? {})) {
    doc[key] = Number(doc[key] ?? 0) + Number(value);
  }
}

class FakeDeviceModel {
  rows: any[];
  updateCalls: any[] = [];

  constructor(rows: any[] = []) {
    this.rows = rows.map(clone);
  }

  findOne(filter: any) {
    const row = this.rows.find((entry) => matches(entry, filter));
    return { lean: async () => (row ? clone(row) : null) };
  }

  find(filter: any) {
    const rows = this.rows.filter((entry) => matches(entry, filter));
    const query: any = {
      sort: () => query,
      lean: async () => rows.map(clone),
    };
    return query;
  }

  async findOneAndUpdate(filter: any, update: any, options: any = {}) {
    let row = this.rows.find((entry) => matches(entry, filter));
    if (!row) {
      if (!options?.upsert) return null;
      row = {};
      for (const [key, value] of Object.entries(filter ?? {})) {
        if (!key.startsWith('$')) row[key] = clone(value);
      }
      applyUpdate(row, { $set: update?.$setOnInsert ?? {} });
      this.rows.push(row);
    }
    applyUpdate(row, update);
    return clone(row);
  }

  async updateOne(filter: any, update: any) {
    this.updateCalls.push({ filter: clone(filter), update: clone(update) });
    const row = this.rows.find((entry) => matches(entry, filter));
    if (!row) return { matchedCount: 0, modifiedCount: 0 };
    applyUpdate(row, update);
    return { matchedCount: 1, modifiedCount: 1 };
  }
}

function deviceRow(overrides: Record<string, any> = {}) {
  return {
    companyId: 'comp_a',
    riderId: 'rider_1',
    deviceId: 'dev_1',
    platform: 'pwa',
    status: 'active',
    pushStatus: 'active',
    pushSubscription: 'https://push.example/sub-1',
    appVersion: '1.0.0',
    lastSeenAt: NOW,
    ...overrides,
  };
}

function makeDeviceHarness(seed: any[] = [deviceRow()]) {
  const model = new FakeDeviceModel(seed);
  const audit = { write: jest.fn(async () => undefined) };
  const service = new DeliveryDeviceService(model as any, audit as any);
  return { model, audit, service };
}

function makeNotificationHarness(options: { devices?: any[]; pushSend?: jest.Mock } = {}) {
  const device = makeDeviceHarness(options.devices ?? [deviceRow()]);
  const pushSend =
    options.pushSend ??
    jest.fn(async () => ({
      delivered: true,
      provider: 'dev-push',
      messageId: 'dev-push-1',
      devMode: true,
    }));
  const providers = {
    push: { name: 'dev-push', live: false, devMode: true, send: pushSend },
  };
  const messaging = new DevDeliveryMessagingTransport();
  const realtime = {
    publishToRider: jest.fn(async (..._args: any[]) => ({})),
    publishToJob: jest.fn(async (..._args: any[]) => ({})),
    publishToZone: jest.fn(async (..._args: any[]) => ({})),
  };
  const service = new DeliveryNotificationService(
    providers as any,
    device.service,
    messaging,
    realtime as any,
  );
  return { service, device, messaging, realtime, pushSend };
}

function riderInput(overrides: Record<string, any> = {}) {
  return {
    companyId: 'comp_a',
    event: 'delivery.rider.assigned',
    notificationId: 'ntf_1',
    eventSeq: 1,
    payload: { jobId: 'job_1', trackingToken: 'trk_1' },
    recipient: { audience: 'rider' as const, riderId: 'rider_1' },
    ...overrides,
  };
}

describe('delivery notification matrix (Chunk 4.5)', () => {
  it('defines unique event keys, valid channels and a route for every listed audience', () => {
    const keys = DELIVERY_NOTIFICATION_EVENTS.map((def) => def.key);
    expect(new Set(keys).size).toBe(keys.length);
    const validAudiences = new Set(['customer', 'rider', 'admin']);
    const validChannels = new Set(['in_app', 'ws', 'push', 'sms', 'whatsapp']);
    for (const def of DELIVERY_NOTIFICATION_EVENTS) {
      expect(DELIVERY_NOTIFICATION_MATRIX[def.key]).toBe(def);
      expect(def.title.trim().length).toBeGreaterThan(0);
      expect(def.description.trim().length).toBeGreaterThan(0);
      const audiences = Object.keys(def.rules);
      expect(audiences.length).toBeGreaterThan(0);
      for (const audience of audiences) {
        expect(validAudiences.has(audience)).toBe(true);
        const rule = (def.rules as any)[audience];
        expect(rule.channels.length).toBeGreaterThan(0);
        for (const channel of [...rule.channels, ...(rule.optionalChannels ?? [])]) {
          expect(validChannels.has(channel)).toBe(true);
        }
      }
      const resolved = resolveDeliveryNotificationRoutes(def.key, { jobId: 'job_1' });
      expect(resolved.map((route) => route.audience).sort()).toEqual([...audiences].sort());
      expect(deliveryNotificationAudiences(def.key).sort()).toEqual([...audiences].sort());
    }
    expect(() => resolveDeliveryNotificationRoutes('unknown.event')).toThrow(BadRequestException);
    expect(resolveDeliveryNotificationRoute('delivery.job.booked', 'rider')).toBeNull();
  });

  it('matches the Plan 8.5 transport matrix per event', () => {
    const channels = (event: string, audience: any) =>
      resolveDeliveryNotificationRoute(event, audience, {
        jobId: 'job_1',
        trackingToken: 'trk_1',
        offerId: 'off_1',
        invoiceId: 'inv_1',
      });

    expect(channels('delivery.job.booked', 'customer')).toMatchObject({
      channels: ['ws', 'in_app'],
      priority: 'normal',
      deepLink: '/delivery/track/trk_1',
    });
    expect(channels('delivery.offer.received', 'rider')).toMatchObject({
      channels: ['push', 'ws', 'in_app'],
      priority: 'critical',
      pushDataOnly: true,
      sound: true,
      ttlSec: 60,
      deepLink: '/rider/offers/off_1',
    });
    expect(channels('delivery.offer.closed', 'rider')?.channels).toEqual(['ws', 'in_app']);
    expect(channels('delivery.rider.assigned', 'customer')).toMatchObject({
      channels: ['push', 'ws'],
      priority: 'high',
      deepLink: '/delivery/track/trk_1',
    });
    expect(channels('delivery.rider.assigned', 'rider')).toMatchObject({
      channels: ['push', 'ws'],
      optionalChannels: ['sms'],
      deepLink: '/rider/jobs/job_1',
    });
    for (const event of ['delivery.job.en_route_pickup', 'delivery.job.arrived_pickup']) {
      expect(channels(event, 'customer')?.channels).toEqual(['ws', 'push']);
      expect(channels(event, 'rider')?.channels).toEqual(['push', 'ws']);
    }
    for (const event of ['delivery.job.picked_up', 'delivery.job.in_transit']) {
      expect(channels(event, 'customer')?.channels).toEqual(['push', 'ws']);
    }
    expect(channels('delivery.job.arrived_drop', 'rider')?.channels).toEqual(['push', 'ws']);
    expect(channels('delivery.job.delivered', 'customer')?.channels).toEqual(['push', 'ws']);
    expect(channels('delivery.job.delivered', 'rider')?.channels).toEqual(['push', 'ws']);
    expect(channels('delivery.job.no_rider_found', 'customer')?.channels).toEqual(['push', 'ws']);
    expect(channels('delivery.job.no_rider_found', 'admin')?.channels).toEqual(['push', 'ws']);
    expect(channels('delivery.rider.subscription_expiring', 'rider')?.channels).toEqual([
      'push',
      'ws',
      'in_app',
    ]);
    expect(channels('delivery.rider.subscription_expired', 'rider')?.channels).toEqual([
      'push',
      'ws',
      'in_app',
    ]);
    expect(channels('delivery.rider.document_expiring', 'rider')?.channels).toEqual(['push', 'in_app']);
    expect(channels('delivery.otp.fallback', 'customer')?.channels).toEqual(['sms', 'whatsapp']);
    expect(channels('delivery.otp.fallback', 'rider')?.channels).toEqual(['sms', 'whatsapp']);
    expect(channels('delivery.payment.success', 'rider')).toMatchObject({
      channels: ['push', 'ws'],
      deepLink: '/rider/invoices/inv_1',
    });
    expect(channels('delivery.payment.failed', 'rider')?.priority).toBe('high');
    expect(channels('delivery.job.reassigned', 'customer')?.channels).toEqual(['push', 'ws']);
    expect(channels('delivery.job.redispatched', 'customer')?.channels).toEqual(['push', 'ws']);
  });
});

describe('rider device token store (Chunk 4.5)', () => {
  it('upserts devices, stores push tokens, prunes invalid tokens and keeps device rows', async () => {
    const h = makeDeviceHarness([]);
    const noPush = await h.service.register(
      { companyId: 'comp_a', riderId: 'rider_1' },
      { deviceId: 'dev_a', platform: 'pwa', appVersion: '1.0.0' },
      { now: NOW },
    );
    expect(noPush).toMatchObject({
      deviceId: 'dev_a',
      platform: 'pwa',
      status: 'active',
      pushStatus: 'none',
      pushEnabled: false,
      appVersion: '1.0.0',
    });
    expect(await h.service.listActivePushDevices('comp_a', 'rider_1')).toEqual([]);

    const withPush = await h.service.register(
      { companyId: 'comp_a', riderId: 'rider_1' },
      { deviceId: 'dev_b', platform: 'android', pushSubscription: 'https://push.example/b' },
      { now: NOW },
    );
    expect(withPush).toMatchObject({
      deviceId: 'dev_b',
      platform: 'android',
      status: 'active',
      pushStatus: 'active',
      pushEnabled: true,
    });
    expect(await h.service.listActivePushDevices('comp_a', 'rider_1')).toEqual([
      expect.objectContaining({
        deviceId: 'dev_b',
        riderId: 'rider_1',
        pushSubscription: 'https://push.example/b',
      }),
    ]);

    // Re-register same device updates token, no duplicate row.
    const updated = await h.service.register(
      { companyId: 'comp_a', riderId: 'rider_1' },
      { deviceId: 'dev_b', platform: 'android', pushSubscription: 'https://push.example/b2', appVersion: '2.0' },
      { now: NOW },
    );
    expect(updated).toMatchObject({ deviceId: 'dev_b', pushEnabled: true, appVersion: '2.0' });
    expect(h.model.rows.filter((row) => row.deviceId === 'dev_b')).toHaveLength(1);
    expect((await h.service.listActivePushDevices('comp_a', 'rider_1'))[0].pushSubscription).toBe(
      'https://push.example/b2',
    );

    const pruned = await h.service.markPushInvalid('comp_a', 'rider_1', 'dev_b', 'provider_410', {
      now: NOW,
    });
    expect(pruned).toBe(true);
    const row = h.model.rows.find((entry) => entry.deviceId === 'dev_b');
    expect(row.pushStatus).toBe('invalid');
    expect(row.pushSubscription).toBeUndefined();
    expect(row.pushInvalidatedAt).toEqual(NOW);
    expect(row.invalidReason).toBe('provider_410');
    expect(await h.service.listActivePushDevices('comp_a', 'rider_1')).toEqual([]);
    expect(await h.service.listForRider('comp_a', 'rider_1')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ deviceId: 'dev_b', pushStatus: 'invalid', pushEnabled: false }),
      ]),
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'delivery.rider.push_token_pruned',
        entity: 'rider.device',
        entityId: 'dev_b',
      }),
    );

    // Re-register with a fresh token reactivates push.
    const reenabled = await h.service.register(
      { companyId: 'comp_a', riderId: 'rider_1' },
      { deviceId: 'dev_b', platform: 'android', pushSubscription: 'https://push.example/b3' },
      { now: NOW },
    );
    expect(reenabled).toMatchObject({ pushStatus: 'active', pushEnabled: true });
    expect((await h.service.listActivePushDevices('comp_a', 'rider_1')).map((d) => d.deviceId)).toEqual([
      'dev_b',
    ]);

    expect(await h.service.revoke('comp_a', 'rider_1', 'dev_b', 'user_logout', { now: NOW })).toBe(true);
    expect(h.model.rows.find((entry) => entry.deviceId === 'dev_b')).toMatchObject({
      status: 'revoked',
      pushStatus: 'none',
      revokedAt: NOW,
    });
    await expect(
      h.service.register({ companyId: 'comp_a', riderId: 'rider_1' }, { deviceId: 'x', platform: 'pwa' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('declares the manifest device indexes and routes through the rider device controller', async () => {
    const indexes = RiderDeviceSchema.indexes();
    expect(
      indexes.find(([, options]) => options?.name === 'ux_riderdevices_rider_device')?.[1],
    ).toMatchObject({ unique: true });
    expect(indexes.find(([, options]) => options?.name === 'ux_riderdevices_rider_device')?.[0]).toEqual({
      riderId: 1,
      deviceId: 1,
    });
    expect(indexes.find(([, options]) => options?.name === 'ix_riderdevices_rider_status')?.[0]).toEqual({
      riderId: 1,
      status: 1,
    });

    const service = {
      register: jest.fn(async () => ({
        deviceId: 'dev_1',
        platform: 'pwa',
        status: 'active',
        pushStatus: 'active',
        pushEnabled: true,
      })),
    };
    const controller = new DeliveryDeviceController(service as any);
    const actor = { companyId: 'comp_a', riderId: 'rider_1' };
    const dto = { deviceId: 'dev_1', platform: 'pwa' as const, pushSubscription: 'https://push.example/1' };
    await expect(controller.register(actor, dto as any)).resolves.toEqual({
      ok: true,
      id: 'dev_1',
      status: 'active',
      message: 'Device registered with push (pwa)',
    });
    expect(service.register).toHaveBeenCalledWith(actor, dto);
  });
});

describe('delivery notification dispatch, pruning, dedupe and DLQ (Chunk 4.5)', () => {
  it('dispatches rider push + realtime with dedupe, optional SMS fallback and event metadata', async () => {
    const h = makeNotificationHarness();
    const result = await h.service.dispatch(
      riderInput({
        event: 'delivery.rider.assigned',
        payload: { jobId: 'job_1', trackingToken: 'trk_1' },
      }),
      { now: NOW, env: ENV },
    );
    expect(result).toMatchObject({
      notificationId: 'ntf_1',
      event: 'delivery.rider.assigned',
      eventSeq: 1,
      audience: 'rider',
      duplicate: false,
      deliveredChannels: ['push', 'ws'],
      failedChannels: [],
      skippedChannels: [],
    });
    expect(h.pushSend).toHaveBeenCalledTimes(1);
    expect(h.pushSend).toHaveBeenCalledWith(
      expect.objectContaining({
        endpoint: 'https://push.example/sub-1',
        title: 'Rider assigned',
        event: 'delivery.rider.assigned',
        notificationId: 'ntf_1',
        eventSeq: 1,
        transport: 'webpush',
        data: expect.objectContaining({
          jobId: 'job_1',
          deepLink: '/rider/jobs/job_1',
          deviceId: 'dev_1',
          platform: 'pwa',
          notificationId: 'ntf_1',
          eventSeq: '1',
        }),
      }),
    );
    expect(h.realtime.publishToRider).toHaveBeenCalledWith(
      'rider_1',
      'delivery:notification',
      expect.objectContaining({
        notificationId: 'ntf_1',
        eventSeq: 1,
        title: 'Rider assigned',
        deepLink: '/rider/jobs/job_1',
      }),
    );
    expect(h.messaging.recent()).toEqual([]); // SMS is optional and not attempted by default.

    const optional = await h.service.dispatch(
      riderInput({
        notificationId: 'ntf_optional',
        eventSeq: 2,
        includeOptionalChannels: true,
        recipient: { audience: 'rider', riderId: 'rider_1', phone: '9876543210' },
      }),
      { now: NOW, env: ENV },
    );
    expect(optional.deliveredChannels).toEqual(['push', 'ws', 'sms']);
    expect(h.messaging.recent()).toHaveLength(1);
    expect(h.messaging.recent()[0]).toMatchObject({
      channel: 'sms',
      to: '9876543210',
      notificationId: 'ntf_optional',
      eventSeq: 2,
      title: 'Rider assigned',
    });

    // Duplicate notificationId is dropped without resending any channel.
    const callsBefore = h.pushSend.mock.calls.length;
    const realtimeBefore = h.realtime.publishToRider.mock.calls.length;
    const duplicate = await h.service.dispatch(
      riderInput({ notificationId: 'ntf_optional', eventSeq: 2 }),
      { now: NOW, env: ENV },
    );
    expect(duplicate).toMatchObject({ duplicate: true, channels: [], deliveredChannels: [] });
    expect(h.pushSend).toHaveBeenCalledTimes(callsBefore);
    expect(h.realtime.publishToRider).toHaveBeenCalledTimes(realtimeBefore);
    expect(h.service.getDeliveryState('comp_a', 'ntf_1')).toMatchObject({
      event: 'delivery.rider.assigned',
      status: 'sent',
    });
  });

  it('applies offer critical payload flags + TTL and customer realtime without leaking idle push', async () => {
    const h = makeNotificationHarness();
    const offer = await h.service.dispatch(
      {
        companyId: 'comp_a',
        event: 'delivery.offer.received',
        notificationId: 'ntf_offer',
        eventSeq: 7,
        payload: { offerId: 'off_1', jobId: 'job_1', fare: 120, expiresAt: new Date(NOW.getTime() + 30_000).toISOString() },
        recipient: { audience: 'rider', riderId: 'rider_1' },
      },
      { now: NOW, env: ENV },
    );
    expect(offer.deliveredChannels).toEqual(['push', 'ws', 'in_app']);
    expect(h.pushSend).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'New delivery offer',
        data: expect.objectContaining({
          pushDataOnly: 'true',
          sound: 'true',
          expiresAt: new Date(NOW.getTime() + 30_000).toISOString(),
          deepLink: '/rider/offers/off_1',
        }),
      }),
    );

    const customer = await h.service.dispatch(
      {
        companyId: 'comp_a',
        event: 'delivery.job.delivered',
        notificationId: 'ntf_delivered',
        eventSeq: 9,
        payload: { jobId: 'job_1', trackingToken: 'trk_1' },
        recipient: { audience: 'customer', customerId: 'cust_1', phone: '9876543210' },
      },
      { now: NOW, env: ENV },
    );
    // Customer push has no rider-device store target -> honest skip; WS reaches job room.
    expect(customer.deliveredChannels).toEqual(['ws']);
    expect(customer.skippedChannels).toEqual(['push']);
    expect(h.realtime.publishToJob).toHaveBeenCalledWith(
      'job_1',
      'delivery:notification',
      expect.objectContaining({
        notificationId: 'ntf_delivered',
        event: 'delivery.job.delivered',
        eventSeq: 9,
        deepLink: '/delivery/track/trk_1',
      }),
    );
  });

  it('routes push to Web Push/FCM/APNs transports by bound device platform and anchors dev provider results', async () => {
    const h = makeNotificationHarness({
      devices: [
        deviceRow({ deviceId: 'dev_pwa', platform: 'pwa', pushSubscription: 'https://push.example/pwa' }),
        deviceRow({ deviceId: 'dev_android', platform: 'android', pushSubscription: 'https://push.example/android' }),
        deviceRow({ deviceId: 'dev_ios', platform: 'ios', pushSubscription: 'https://push.example/ios' }),
      ],
    });
    const result = await h.service.dispatch(
      riderInput({ notificationId: 'ntf_platforms', eventSeq: 3 }),
      { now: NOW, env: ENV },
    );
    expect(result.deliveredChannels).toEqual(['push', 'ws']);
    expect(h.pushSend.mock.calls.map((call: any[]) => [call[0].data.deviceId, call[0].transport])).toEqual([
      ['dev_pwa', 'webpush'],
      ['dev_android', 'fcm'],
      ['dev_ios', 'apns'],
    ]);
    expect(result.channels.filter((c) => c.channel === 'push')).toHaveLength(3);
    expect(result.channels.filter((c) => c.channel === 'push').map((c) => c.transport)).toEqual([
      'webpush',
      'fcm',
      'apns',
    ]);

    // Real dev provider routes to its dev-apns transport and records the payload.
    const devProvider = new DevPushProvider();
    const devService = new DeliveryNotificationService(
      { push: devProvider } as any,
      makeDeviceHarness([
        deviceRow({ deviceId: 'dev_ios_real', platform: 'ios', pushSubscription: 'https://push.example/real-ios' }),
      ]).service,
      new DevDeliveryMessagingTransport(),
      { publishToRider: jest.fn(async () => ({})) } as any,
    );
    const delivered = await devService.dispatch(
      riderInput({ notificationId: 'ntf_dev_apns', eventSeq: 4 }),
      { now: NOW, env: ENV },
    );
    expect(delivered.deliveredChannels).toEqual(['push', 'ws']);
    expect(delivered.channels.find((c) => c.channel === 'push')).toMatchObject({
      status: 'sent',
      provider: 'dev-apns',
      transport: 'apns',
      deviceId: 'dev_ios_real',
    });
    expect(devProvider.recent()).toEqual([
      expect.objectContaining({
        endpoint: 'https://push.example/real-ios',
        transport: 'apns',
        notificationId: 'ntf_dev_apns',
      }),
    ]);
  });

  it('prunes invalid device tokens on provider feedback and dead-letters permanent failures without retry', async () => {
    const invalidHarness = makeNotificationHarness({
      devices: [
        deviceRow({
          deviceId: 'dev_invalid',
          pushSubscription: 'https://push.example/invalid-token-device',
        }),
      ],
      pushSend: jest.fn(async () => ({
        delivered: false,
        provider: 'dev-push',
        messageId: 'dev-push-invalid',
        devMode: true,
        invalidToken: true,
      })),
    });
    const result = await invalidHarness.service.dispatch(
      riderInput({ recipient: { audience: 'rider', riderId: 'rider_1', deviceId: 'dev_invalid' } }),
      { now: NOW, env: ENV },
    );
    expect(result.failedChannels).toEqual(['push']);
    expect(result.channels.find((channel) => channel.channel === 'push')).toMatchObject({
      status: 'failed',
      deviceId: 'dev_invalid',
      error: 'invalid_token',
      pruned: true,
      retryScheduled: false,
      deadLetterId: expect.any(String),
    });
    expect(result.deliveredChannels).toEqual(['ws']);
    expect(invalidHarness.device.model.rows[0]).toMatchObject({
      deviceId: 'dev_invalid',
      pushStatus: 'invalid',
      invalidReason: 'provider_invalid_token',
    });
    expect(invalidHarness.device.model.rows[0].pushSubscription).toBeUndefined();
    expect(invalidHarness.device.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'delivery.rider.push_token_pruned' }),
    );
    expect(invalidHarness.service.getPendingRetryCount()).toBe(0);
    expect(invalidHarness.service.listDeadLetters()).toEqual([
      expect.objectContaining({
        notificationId: 'ntf_1',
        channel: 'push',
        deviceId: 'dev_invalid',
        reason: 'permanent_failure',
        attempts: 1,
      }),
    ]);

    // Next notification sees no active push device and skips push.
    const next = await invalidHarness.service.dispatch(
      riderInput({ notificationId: 'ntf_2', eventSeq: 2 }),
      { now: NOW, env: ENV },
    );
    expect(next.skippedChannels).toEqual(['push']);

    // Invalid SMS recipient from dev messaging transport fails permanently too.
    const smsHarness = makeNotificationHarness({ devices: [] });
    const sms = await smsHarness.service.dispatch(
      {
        companyId: 'comp_a',
        event: 'delivery.otp.fallback',
        notificationId: 'ntf_otp',
        eventSeq: 4,
        recipient: { audience: 'customer', customerId: 'cust_1', phone: 'invalid-phone' },
      },
      { now: NOW, env: ENV },
    );
    expect(sms.failedChannels).toEqual(['sms', 'whatsapp']);
    expect(sms.channels.find((c) => c.channel === 'sms')).toMatchObject({
      status: 'failed',
      error: 'invalid_recipient',
      pruned: true,
      retryScheduled: false,
    });
    expect(smsHarness.messaging.recent()).toEqual([]);
    expect(smsHarness.service.listDeadLetters()).toHaveLength(2);
  });

  it('retries transient failures with backoff, moves exhausted attempts to DLQ and supports requeue replay', async () => {
    const pushSend = jest.fn(async () => ({
      delivered: false,
      provider: 'dev-push',
      messageId: 'dev-push-retry',
      devMode: true,
    }));
    const h = makeNotificationHarness({ pushSend });
    const env = {
      ...ENV,
      DELIVERY_NOTIFICATION_MAX_ATTEMPTS: '2',
      DELIVERY_NOTIFICATION_RETRY_BACKOFF_MS: '1000',
    };
    const first = await h.service.dispatch(
      riderInput({ recipient: { audience: 'rider', riderId: 'rider_1', deviceId: 'dev_1' } }),
      { now: NOW, env },
    );
    expect(first.failedChannels).toEqual(['push']);
    expect(first.channels.find((c) => c.channel === 'push')).toMatchObject({
      status: 'failed',
      error: 'not_delivered',
      retryScheduled: true,
    });
    expect(h.service.getPendingRetryCount()).toBe(1);
    expect(await h.service.processDueRetries({ now: new Date(NOW.getTime() + 999), env })).toEqual({
      processed: 0,
      delivered: 0,
      retried: 0,
      deadLettered: 0,
    });

    const second = await h.service.processDueRetries({
      now: new Date(NOW.getTime() + 1_000),
      env,
    });
    expect(second).toEqual({ processed: 1, delivered: 0, retried: 0, deadLettered: 1 });
    expect(h.service.getPendingRetryCount()).toBe(0);
    const deadLetters = h.service.listDeadLetters();
    expect(deadLetters).toHaveLength(1);
    expect(deadLetters[0]).toMatchObject({
      notificationId: 'ntf_1',
      event: 'delivery.rider.assigned',
      channel: 'push',
      deviceId: 'dev_1',
      attempts: 2,
      reason: 'max_attempts_exhausted',
    });
    expect(pushSend).toHaveBeenCalledTimes(2);

    // Requeue the dead letter and deliver on the next attempt.
    pushSend.mockResolvedValueOnce({
      delivered: true,
      provider: 'dev-push',
      messageId: 'dev-push-ok',
      devMode: true,
    });
    expect(h.service.requeueDeadLetter(deadLetters[0].id, { now: new Date(NOW.getTime() + 2_000) })).toBe(
      true,
    );
    expect(h.service.listDeadLetters()).toHaveLength(0);
    expect(h.service.getPendingRetryCount()).toBe(1);
    const replay = await h.service.processDueRetries({
      now: new Date(NOW.getTime() + 2_000),
      env,
    });
    expect(replay).toEqual({ processed: 1, delivered: 1, retried: 0, deadLettered: 0 });
    expect(h.service.getPendingRetryCount()).toBe(0);
    expect(pushSend).toHaveBeenCalledTimes(3);
    // Dedupe still blocks a second external dispatch for the same notificationId.
    const duplicate = await h.service.dispatch(riderInput(), { now: NOW, env });
    expect(duplicate.duplicate).toBe(true);
  });

  it('resolves retry config clamps and fails closed for production messaging transport', async () => {
    expect(resolveDeliveryNotificationMaxAttempts({})).toBe(3);
    expect(resolveDeliveryNotificationMaxAttempts({ DELIVERY_NOTIFICATION_MAX_ATTEMPTS: '0' })).toBe(1);
    expect(resolveDeliveryNotificationMaxAttempts({ DELIVERY_NOTIFICATION_MAX_ATTEMPTS: '99' })).toBe(10);
    expect(resolveDeliveryNotificationRetryBackoffMs({})).toBe(5_000);
    expect(resolveDeliveryNotificationRetryBackoffMs({ DELIVERY_NOTIFICATION_RETRY_BACKOFF_MS: '-5' })).toBe(0);
    expect(resolveDeliveryNotificationRetryBackoffMs({ DELIVERY_NOTIFICATION_RETRY_BACKOFF_MS: '99999999' })).toBe(
      600_000,
    );

    const dev = createDeliveryMessagingTransport({ NODE_ENV: 'test' });
    expect(dev).toBeInstanceOf(DevDeliveryMessagingTransport);
    const prod = createDeliveryMessagingTransport({ NODE_ENV: 'production' });
    expect(prod).toBeInstanceOf(UnavailableDeliveryMessagingTransport);
    await expect(
      prod.send({ channel: 'sms', to: '9876543210', title: 'x', notificationId: 'n' }),
    ).rejects.toThrow(/not configured/i);
  });

  it('exposes the messaging transport token module export', () => {
    expect(typeof DELIVERY_MESSAGING_TRANSPORT).toBe('symbol');
  });
});
