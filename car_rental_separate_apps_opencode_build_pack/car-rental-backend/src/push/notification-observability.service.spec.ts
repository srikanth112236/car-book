import { BadRequestException } from '@nestjs/common';
import { createInMemoryModel } from '../rides/rides/ride-test.models';
import { NotificationObservabilityService } from './notification-observability.service';

const NOW = new Date('2026-12-24T10:00:00.000Z');

interface HarnessOptions {
  deliveryModel?: any;
  deviceModel?: any;
}

function buildHarness(options: HarnessOptions = {}) {
  const deliveries = createInMemoryModel({ name: 'notification_deliveries' });
  const devices = createInMemoryModel({ name: 'pushdevices' });
  const deliveryModel = options.deliveryModel ?? deliveries.model;
  const deviceModel = options.deviceModel ?? devices.model;
  const service = new NotificationObservabilityService(
    deliveryModel as any,
    deviceModel as any,
  );
  return { service, deliveries, devices };
}

function delivery(overrides: Record<string, any> = {}) {
  return {
    notificationId: 'ntf_1',
    companyId: 'comp_a',
    channel: 'push',
    event: 'ride.booked',
    audience: 'customer',
    principalId: 'cust_1',
    deviceId: 'dev_1',
    platform: 'android',
    status: 'sent',
    provider: 'fcm_v1',
    providerMessageId: 'projects/x/messages/1',
    attempts: 1,
    sentAt: NOW,
    createdAt: NOW,
    ...overrides,
  };
}

describe('NotificationObservabilityService (Phase 6 admin ops)', () => {
  it('aggregates windowed, tenant-scoped delivery health from notification_deliveries', async () => {
    const h = buildHarness();
    const inWindow = new Date(NOW.getTime() - 10 * 60_000);
    const old = new Date(NOW.getTime() - 90 * 60_000);
    await h.deliveries.model.create(delivery({ notificationId: 'ntf_a', createdAt: inWindow }));
    await h.deliveries.model.create(
      delivery({
        notificationId: 'ntf_a',
        channel: 'inbox',
        deviceId: 'inbox',
        provider: undefined,
        providerMessageId: undefined,
        createdAt: inWindow,
      }),
    );
    await h.deliveries.model.create(
      delivery({
        notificationId: 'ntf_fail',
        event: 'offer.ride_offer',
        audience: 'captain',
        principalId: 'rider_1',
        status: 'failed',
        errorCode: 'INTERNAL',
        reason: 'failed',
        createdAt: new Date(NOW.getTime() - 5 * 60_000),
      }),
    );
    await h.deliveries.model.create(
      delivery({ notificationId: 'ntf_old', createdAt: old, sentAt: old }),
    );
    await h.deliveries.model.create(
      delivery({
        notificationId: 'ntf_other_tenant',
        companyId: 'comp_b',
        createdAt: inWindow,
      }),
    );

    const result = await h.service.getHealth({
      companyId: 'comp_a',
      now: NOW,
      env: { NOTIFICATION_OBS_MIN_SAMPLES: '1' } as NodeJS.ProcessEnv,
    });
    expect(result).toMatchObject({
      companyId: 'comp_a',
      available: true,
      overallStatus: 'critical',
      windowMinutes: 60,
    });
    expect(result.summary).toMatchObject({
      totalDeliveries: 3,
      uniqueNotifications: 2,
      criticalEventFailures: 1,
      push: { total: 2, sent: 1, skipped: 0, failed: 1, dead: 0, providerUnavailable: 0 },
      inbox: { total: 1, sent: 1, skipped: 0, failed: 0, dead: 0 },
    });
    expect(result.rates).toMatchObject({
      pushFailureRate: 0.5,
      pushSuccessRate: 0.5,
    });
    expect(result.alerts.map((alert) => alert.code)).toEqual(
      expect.arrayContaining([
        'notification_push_failure_rate',
        'notification_critical_event_failure',
      ]),
    );
    expect(result.recentFailures).toHaveLength(1);
    expect(result.recentFailures[0]).toMatchObject({
      notificationId: 'ntf_fail',
      event: 'offer.ride_offer',
      audience: 'captain',
      status: 'failed',
      errorCode: 'INTERNAL',
    });
    expect(result.recentFailures[0]).not.toHaveProperty('principalId');

    // Without company scope, all tenants within the window are included.
    const all = await h.service.getHealth({
      now: NOW,
      env: { NOTIFICATION_OBS_MIN_SAMPLES: '1' } as NodeJS.ProcessEnv,
    });
    expect(all.summary.totalDeliveries).toBe(4);
    expect(all.companyId).toBeNull();
  });

  it('caches repeated live health reads for NOTIFICATION_OBS_CACHE_MS and supports refresh/invalidate', async () => {
    const h = buildHarness();
    const liveNow = new Date();
    await h.deliveries.model.create(delivery({ notificationId: 'ntf_1', createdAt: liveNow }));
    const env = { NOTIFICATION_OBS_MIN_SAMPLES: '1' } as NodeJS.ProcessEnv;

    const first = await h.service.getHealth({ companyId: 'comp_a', env });
    expect(first.summary.totalDeliveries).toBe(1);
    await h.deliveries.model.create(delivery({ notificationId: 'ntf_2', createdAt: liveNow }));
    const cached = await h.service.getHealth({ companyId: 'comp_a', env });
    expect(cached.summary.totalDeliveries).toBe(1);
    expect(cached.generatedAt).toBe(first.generatedAt);

    const refreshed = await h.service.getHealth({ companyId: 'comp_a', env, refresh: true });
    expect(refreshed.summary.totalDeliveries).toBe(2);

    h.service.invalidateCache();
    const afterInvalidate = await h.service.getHealth({ companyId: 'comp_a', env });
    expect(afterInvalidate.summary.totalDeliveries).toBe(2);
  });

  it('flags truncation when the bounded row cap is reached and degrades gracefully on query errors', async () => {
    const capped = buildHarness();
    for (let i = 0; i < 101; i += 1) {
      await capped.deliveries.model.create(
        delivery({
          notificationId: `ntf_${i}`,
          createdAt: new Date(NOW.getTime() - i * 1000),
        }),
      );
    }
    const truncated = await capped.service.getHealth({
      now: NOW,
      env: {
        NOTIFICATION_OBS_MIN_SAMPLES: '1',
        NOTIFICATION_OBS_MAX_ROWS: '100',
      } as NodeJS.ProcessEnv,
    });
    expect(truncated.dataQuality).toMatchObject({ truncated: true, rowsConsidered: 100 });
    expect(truncated.alerts.map((alert) => alert.code)).toContain(
      'notification_observability_truncated',
    );

    const broken = buildHarness({
      deliveryModel: {
        find: () => {
          throw new Error('mongo unavailable');
        },
      },
    });
    const unavailable = await broken.service.getHealth({ now: NOW });
    expect(unavailable).toMatchObject({
      available: false,
      overallStatus: 'unknown',
      windowMinutes: 60,
    });
    expect(unavailable.alerts).toEqual([
      expect.objectContaining({
        code: 'notification_observability_unavailable',
        severity: 'warning',
      }),
    ]);
  });

  it('lists/filter/paginate delivery triage rows with sanitized fields and query validation', async () => {
    const h = buildHarness();
    await h.deliveries.model.create(
      delivery({
        notificationId: 'ntf_1',
        event: 'ride.booked',
        status: 'failed',
        errorCode: 'INTERNAL',
        createdAt: new Date('2026-12-24T09:50:00.000Z'),
        pushToken: 'must-not-leak',
      }),
    );
    await h.deliveries.model.create(
      delivery({
        notificationId: 'ntf_2',
        event: 'ride.booked',
        status: 'failed',
        errorCode: 'UNAVAILABLE',
        createdAt: new Date('2026-12-24T09:40:00.000Z'),
      }),
    );
    await h.deliveries.model.create(
      delivery({
        notificationId: 'ntf_3',
        event: 'ride.completed',
        channel: 'inbox',
        deviceId: 'inbox',
        provider: undefined,
        status: 'sent',
        createdAt: new Date('2026-12-24T09:30:00.000Z'),
      }),
    );
    await h.deliveries.model.create(
      delivery({
        notificationId: 'ntf_4',
        companyId: 'comp_b',
        event: 'ride.booked',
        status: 'failed',
        createdAt: new Date('2026-12-24T09:55:00.000Z'),
      }),
    );

    const filtered = await h.service.getDeliveries({
      companyId: 'comp_a',
      event: 'RIDE.BOOKED',
      status: 'failed',
      channel: 'push',
      audience: 'customer',
      limit: '1',
      page: '1',
    });
    expect(filtered).toMatchObject({
      total: 2,
      page: 1,
      limit: 1,
      hasMore: true,
      filters: {
        companyId: 'comp_a',
        event: 'ride.booked',
        status: 'failed',
        channel: 'push',
        audience: 'customer',
      },
    });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.items[0]).toMatchObject({
      notificationId: 'ntf_1',
      companyId: 'comp_a',
      channel: 'push',
      event: 'ride.booked',
      audience: 'customer',
      principalId: 'cust_1',
      deviceId: 'dev_1',
      status: 'failed',
      errorCode: 'INTERNAL',
    });
    expect(filtered.items[0]).not.toHaveProperty('pushToken');

    const page2 = await h.service.getDeliveries({
      companyId: 'comp_a',
      event: 'ride.booked',
      status: 'failed',
      limit: 1,
      page: 2,
    });
    expect(page2.hasMore).toBe(false);
    expect(page2.items.map((item) => item.notificationId)).toEqual(['ntf_2']);

    const byNotification = await h.service.getDeliveries({ notificationId: 'ntf_3' });
    expect(byNotification.total).toBe(1);
    expect(byNotification.items[0]).toMatchObject({
      notificationId: 'ntf_3',
      channel: 'inbox',
      status: 'sent',
    });

    const ranged = await h.service.getDeliveries({
      companyId: 'comp_a',
      since: '2026-12-24T09:45:00.000Z',
      until: '2026-12-24T09:52:00.000Z',
    });
    expect(ranged.items.map((item) => item.notificationId)).toEqual(['ntf_1']);

    for (const bad of [
      { audience: 'driver' },
      { channel: 'whatsapp' },
      { status: 'queued' },
      { since: 'not-a-date' },
      { since: '2026-12-24T10:00:00.000Z', until: '2026-12-24T09:00:00.000Z' },
    ]) {
      await expect(h.service.getDeliveries(bad as any)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    try {
      await h.service.getDeliveries({ status: 'queued' });
    } catch (error: any) {
      expect(error.getResponse()).toMatchObject({
        code: 'NOTIFICATION_OPS_INVALID_QUERY',
      });
    }
  });

  it('summarizes push-device rollout coverage by audience/platform and tolerates missing models/errors', async () => {
    const h = buildHarness();
    await h.devices.model.create({
      companyId: 'comp_a',
      principalType: 'customer',
      platform: 'android',
      status: 'active',
      deviceId: 'dev_a1',
    });
    await h.devices.model.create({
      companyId: 'comp_a',
      principalType: 'customer',
      platform: 'ios',
      status: 'active',
      deviceId: 'dev_a2',
    });
    await h.devices.model.create({
      companyId: 'comp_a',
      principalType: 'captain',
      platform: 'android',
      status: 'active',
      deviceId: 'dev_a3',
    });
    await h.devices.model.create({
      companyId: 'comp_a',
      principalType: 'captain',
      platform: 'ios',
      status: 'invalid',
      deviceId: 'dev_a4',
    });
    await h.devices.model.create({
      companyId: 'comp_b',
      principalType: 'customer',
      platform: 'android',
      status: 'active',
      deviceId: 'dev_b1',
    });

    const env = {
      RIDES_PUSH_ENABLED: 'true',
      FCM_SERVICE_ACCOUNT_JSON: '{"project_id":"demo"}',
      ENGAGEMENT_PUSHES_ENABLED: 'true',
    } as NodeJS.ProcessEnv;
    const rollout = await h.service.getRollout({ companyId: 'comp_a', env });
    expect(rollout).toMatchObject({
      status: 'ready',
      stage: 'full_cadence',
      companyId: 'comp_a',
      devices: {
        total: 4,
        active: 3,
        invalid: 1,
        customer: { active: 2, android: 1, ios: 1 },
        captain: { active: 1, android: 1, ios: 0 },
      },
      gates: {
        readyForTransactionalPush: true,
        readyForFullCadence: true,
        customerDevicesRegistered: true,
        captainDevicesRegistered: true,
      },
    });

    const withoutDevicesModel = new NotificationObservabilityService(
      h.deliveries.model as any,
    );
    const noDevices = await withoutDevicesModel.getRollout({ env });
    expect(noDevices.devices).toBeNull();
    expect(noDevices.gates.customerDevicesRegistered).toBeNull();
    expect(noDevices.checks.find((check) => check.id === 'customer_devices')).toMatchObject({
      status: 'unknown',
    });

    const brokenDevices = new NotificationObservabilityService(
      h.deliveries.model as any,
      {
        find: () => {
          throw new Error('devices unavailable');
        },
      } as any,
    );
    const degraded = await brokenDevices.getRollout({ env });
    expect(degraded.devices).toBeNull();
    expect(degraded.deviceQueryError).toBe('device_query_failed');
  });

  it('supports raw native-collection style models for the ops report CLI and renders Prometheus metrics', async () => {
    const rows = [
      delivery({ notificationId: 'ntf_1', createdAt: new Date('2026-12-24T09:55:00.000Z') }),
      delivery({
        notificationId: 'ntf_2',
        status: 'failed',
        errorCode: 'INTERNAL',
        createdAt: new Date('2026-12-24T09:50:00.000Z'),
      }),
    ];
    const rawDeliveries = {
      find: () => {
        let result = [...rows];
        const cursor: any = {
          sort() {
            return cursor;
          },
          skip(count: number) {
            result = result.slice(count);
            return cursor;
          },
          limit(count: number) {
            result = result.slice(0, count);
            return cursor;
          },
          toArray: async () => result.map((entry) => ({ ...entry })),
        };
        return cursor;
      },
      countDocuments: async () => rows.length,
    };
    const rawDevices = {
      find: () => {
        const cursor: any = {
          sort() {
            return cursor;
          },
          limit() {
            return cursor;
          },
          toArray: async () => [
            {
              companyId: 'comp_a',
              principalType: 'customer',
              platform: 'android',
              status: 'active',
            },
          ],
        };
        return cursor;
      },
    };
    const service = new NotificationObservabilityService(
      rawDeliveries as any,
      rawDevices as any,
    );
    const health = await service.getHealth({
      companyId: 'comp_a',
      now: NOW,
      env: { NOTIFICATION_OBS_MIN_SAMPLES: '1' } as NodeJS.ProcessEnv,
    });
    expect(health.summary).toMatchObject({
      totalDeliveries: 2,
      push: { sent: 1, failed: 1 },
    });
    const list = await service.getDeliveries({ companyId: 'comp_a', limit: 1, page: 2 });
    expect(list).toMatchObject({ total: 2, hasMore: false });
    expect(list.items[0]).toMatchObject({ notificationId: 'ntf_2' });

    const rollout = await service.getRollout({
      companyId: 'comp_a',
      env: { RIDES_PUSH_ENABLED: 'true', FCM_SERVICE_ACCOUNT_JSON: '{}' } as NodeJS.ProcessEnv,
    });
    expect(rollout.devices?.active).toBe(1);

    const prometheus = await service.renderPrometheus({
      companyId: 'comp_a',
      now: NOW,
      env: { NOTIFICATION_OBS_MIN_SAMPLES: '1' } as NodeJS.ProcessEnv,
    });
    expect(prometheus).toContain('car_rental_notification_deliveries_total{channel="push",status="failed"} 1');
    expect(prometheus).toContain('car_rental_notification_observability_available 1');
  });
});
