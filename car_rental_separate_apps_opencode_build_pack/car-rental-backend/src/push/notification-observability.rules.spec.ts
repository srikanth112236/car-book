import {
  NOTIFICATION_OBSERVABILITY_RUNBOOKS,
  NOTIFICATION_OBSERVABILITY_RUNBOOKS_BY_ID,
  buildNotificationRolloutStatus,
  evaluateNotificationObservability,
  renderNotificationPrometheus,
  resolveNotificationObservabilityPolicy,
  sanitizeNotificationDelivery,
  summarizePushDevices,
  type NotificationDeliveryRecord,
} from './notification-observability.rules';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const ENV_SMALL = { NOTIFICATION_OBS_MIN_SAMPLES: '1' } as NodeJS.ProcessEnv;
const ENV_TEN = { NOTIFICATION_OBS_MIN_SAMPLES: '10' } as NodeJS.ProcessEnv;

function row(overrides: Partial<NotificationDeliveryRecord> = {}): NotificationDeliveryRecord {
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
    sentAt: NOW.toISOString(),
    createdAt: NOW.toISOString(),
    ...overrides,
  };
}

function minutesAgo(minutes: number): string {
  return new Date(NOW.getTime() - minutes * 60_000).toISOString();
}

describe('notification observability rules (Phase 6)', () => {
  it('resolves env-clamped policy defaults and thresholds without letting critical go below warn', () => {
    const defaults = resolveNotificationObservabilityPolicy({});
    expect(defaults).toMatchObject({
      windowMinutes: 60,
      minSamples: 10,
      maxRows: 20_000,
      cacheMs: 15_000,
      pushFailureWarn: 0.05,
      pushFailureCritical: 0.2,
      providerUnavailableWarn: 0.25,
      providerUnavailableCritical: 0.75,
      inboxFailureWarn: 0.01,
      inboxFailureCritical: 0.1,
      criticalFailureMax: 0,
    });
    const clamped = resolveNotificationObservabilityPolicy({
      NOTIFICATION_OBS_WINDOW_MINUTES: '1',
      NOTIFICATION_OBS_MIN_SAMPLES: '0',
      NOTIFICATION_OBS_MAX_ROWS: '9999999',
      NOTIFICATION_OBS_CACHE_MS: '-5',
      NOTIFICATION_OBS_PUSH_FAILURE_WARN: '0.6',
      NOTIFICATION_OBS_PUSH_FAILURE_CRITICAL: '0.2',
      NOTIFICATION_OBS_PROVIDER_UNAVAILABLE_WARN: '0.8',
      NOTIFICATION_OBS_PROVIDER_UNAVAILABLE_CRITICAL: '0.1',
      NOTIFICATION_OBS_INBOX_FAILURE_WARN: '0.5',
      NOTIFICATION_OBS_INBOX_FAILURE_CRITICAL: '0.01',
      NOTIFICATION_OBS_CRITICAL_FAILURE_MAX: '3',
    });
    expect(clamped).toMatchObject({
      windowMinutes: 5,
      minSamples: 1,
      maxRows: 200_000,
      cacheMs: 0,
      pushFailureWarn: 0.6,
      pushFailureCritical: 0.6,
      providerUnavailableWarn: 0.8,
      providerUnavailableCritical: 0.8,
      inboxFailureWarn: 0.5,
      inboxFailureCritical: 0.5,
      criticalFailureMax: 3,
    });
    expect(resolveNotificationObservabilityPolicy({ NOTIFICATION_OBS_WINDOW_MINUTES: '9999' }).windowMinutes).toBe(1440);
  });

  it('aggregates healthy deliveries by channel/event, filters the window/company and sorts critical events first', () => {
    const snapshot = evaluateNotificationObservability({
      companyId: 'comp_a',
      now: NOW,
      env: ENV_SMALL,
      rows: [
        row({ notificationId: 'ntf_ride', channel: 'push', event: 'ride.booked', status: 'sent' }),
        row({ notificationId: 'ntf_ride', channel: 'inbox', event: 'ride.booked', status: 'sent', deviceId: 'inbox', provider: undefined }),
        row({
          notificationId: 'ntf_offer',
          channel: 'push',
          event: 'offer.ride_offer',
          audience: 'captain',
          principalId: 'rider_1',
          status: 'sent',
        }),
        row({
          notificationId: 'ntf_offer',
          channel: 'inbox',
          event: 'offer.ride_offer',
          audience: 'captain',
          principalId: 'rider_1',
          status: 'sent',
          deviceId: 'inbox',
          provider: undefined,
        }),
        row({
          notificationId: 'ntf_commute',
          channel: 'sms',
          event: 'commute.morning',
          status: 'sent',
          provider: 'dev-sms',
        }),
        // Outside the 60-minute window: ignored.
        row({ notificationId: 'ntf_old', createdAt: minutesAgo(90), sentAt: minutesAgo(90) }),
        // Other tenant: ignored when company-scoped.
        row({ notificationId: 'ntf_other', companyId: 'comp_b' }),
      ],
    });

    expect(snapshot).toMatchObject({
      companyId: 'comp_a',
      available: true,
      overallStatus: 'healthy',
      windowMinutes: 60,
      alerts: [],
    });
    expect(snapshot.summary).toMatchObject({
      totalDeliveries: 5,
      uniqueNotifications: 3,
      push: { total: 2, sent: 2, skipped: 0, failed: 0, dead: 0, providerUnavailable: 0 },
      inbox: { total: 2, sent: 2, skipped: 0, failed: 0, dead: 0 },
      sms: { total: 1, sent: 1, skipped: 0, failed: 0, dead: 0 },
      criticalEventFailures: 0,
    });
    expect(snapshot.rates).toEqual({
      pushSuccessRate: 1,
      pushFailureRate: 0,
      providerUnavailableRate: 0,
      inboxSuccessRate: 1,
      inboxFailureRate: 0,
    });
    expect(snapshot.byChannel.map((entry) => entry.channel)).toEqual(['push', 'inbox', 'sms']);
    expect(snapshot.byChannel[0]).toMatchObject({
      channel: 'push',
      total: 2,
      sent: 2,
      successRatePct: 100,
      failureRatePct: 0,
      skipRatePct: 0,
    });
    expect(snapshot.byEvent[0]).toMatchObject({
      event: 'offer.ride_offer',
      audience: 'captain',
      critical: true,
      total: 2,
      sent: 2,
      failureRatePct: 0,
      channels: {
        push: { total: 1, sent: 1, skipped: 0, failed: 0, dead: 0 },
        inbox: { total: 1, sent: 1, skipped: 0, failed: 0, dead: 0 },
        sms: { total: 0, sent: 0, skipped: 0, failed: 0, dead: 0 },
      },
    });
    expect(snapshot.byEvent.map((entry) => entry.event)).toEqual([
      'offer.ride_offer',
      'ride.booked',
      'commute.morning',
    ]);
    expect(snapshot.recentFailures).toEqual([]);
  });

  it('raises push failure alerts at warn/critical thresholds only after min samples', () => {
    const env = { NOTIFICATION_OBS_MIN_SAMPLES: '10' } as NodeJS.ProcessEnv;
    const mixed = [
      ...Array.from({ length: 8 }, (_, i) =>
        row({ notificationId: `ntf_ok_${i}`, status: 'sent' }),
      ),
      row({ notificationId: 'ntf_fail', status: 'failed', errorCode: 'INTERNAL', reason: 'failed' }),
      row({ notificationId: 'ntf_dead', status: 'dead', errorCode: 'UNREGISTERED' }),
    ];
    const critical = evaluateNotificationObservability({ now: NOW, env, rows: mixed });
    expect(critical.overallStatus).toBe('critical');
    expect(critical.rates.pushFailureRate).toBe(0.2);
    expect(critical.dataQuality).toMatchObject({
      rowsConsidered: 10,
      pushResultSamples: 10,
      sufficientPushSamples: true,
    });
    expect(critical.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'notification_push_failure_rate',
          severity: 'critical',
          metric: 'pushFailureRate',
          threshold: 0.2,
          runbookId: 'notification-delivery-health',
          runbookTitle: expect.any(String),
        }),
      ]),
    );
    expect(critical.byChannel.find((entry) => entry.channel === 'push')).toMatchObject({
      failureRatePct: 20,
      topErrors: expect.arrayContaining([
        { code: 'INTERNAL', count: 1 },
        { code: 'UNREGISTERED', count: 1 },
      ]),
    });
    expect(critical.recentFailures).toHaveLength(2);
    expect(critical.recentFailures[0]).not.toHaveProperty('principalId');

    // Critical threshold raised => warning at 20%; boundary hit at 10% stays warning.
    const warning = evaluateNotificationObservability({
      now: NOW,
      env: {
        NOTIFICATION_OBS_MIN_SAMPLES: '10',
        NOTIFICATION_OBS_PUSH_FAILURE_CRITICAL: '0.5',
      } as NodeJS.ProcessEnv,
      rows: [
        ...Array.from({ length: 9 }, (_, i) =>
          row({ notificationId: `ntf_ok_${i}`, status: 'sent' }),
        ),
        row({ notificationId: 'ntf_fail', status: 'failed', errorCode: 'INTERNAL' }),
      ],
    });
    expect(warning.overallStatus).toBe('warning');
    expect(warning.alerts).toEqual([
      expect.objectContaining({
        code: 'notification_push_failure_rate',
        severity: 'warning',
        value: 0.1,
        threshold: 0.05,
      }),
    ]);

    // Below min samples: no failure-rate alert.
    const small = evaluateNotificationObservability({
      now: NOW,
      env,
      rows: [
        row({ notificationId: 'ntf_1', status: 'failed' }),
        row({ notificationId: 'ntf_2', status: 'failed' }),
      ],
    });
    expect(small.alerts).toEqual([]);
    expect(small.overallStatus).toBe('healthy');
    expect(small.dataQuality.sufficientPushSamples).toBe(false);
  });

  it('detects FCM provider-unavailable skips separately from failed deliveries', () => {
    const unavailable = row({
      notificationId: 'ntf_unavail',
      channel: 'push',
      status: 'skipped',
      provider: 'fcm_v1_unavailable',
      errorCode: 'PROVIDER_UNAVAILABLE',
      reason: 'skipped',
    });
    const warning = evaluateNotificationObservability({
      now: NOW,
      env: ENV_TEN,
      rows: [
        ...Array.from({ length: 7 }, (_, i) =>
          row({ notificationId: `ntf_ok_${i}`, status: 'sent' }),
        ),
        ...Array.from({ length: 3 }, () => ({ ...unavailable })),
      ],
    });
    expect(warning.summary.push).toMatchObject({ skipped: 3, providerUnavailable: 3 });
    expect(warning.rates).toMatchObject({
      pushFailureRate: 0,
      pushSuccessRate: 0.7,
      providerUnavailableRate: 0.3,
    });
    expect(warning.alerts).toEqual([
      expect.objectContaining({
        code: 'notification_provider_unavailable',
        severity: 'warning',
        runbookId: 'notification-provider-unavailable',
      }),
    ]);

    const critical = evaluateNotificationObservability({
      now: NOW,
      env: ENV_TEN,
      rows: Array.from({ length: 10 }, () => ({ ...unavailable })),
    });
    expect(critical.overallStatus).toBe('critical');
    expect(critical.alerts[0]).toMatchObject({
      code: 'notification_provider_unavailable',
      severity: 'critical',
      value: 1,
      threshold: 0.75,
    });
  });

  it('alerts on inbox failures, critical event failures, truncation and unavailable queries', () => {
    const inboxFailure = evaluateNotificationObservability({
      now: NOW,
      env: ENV_TEN,
      rows: [
        ...Array.from({ length: 9 }, (_, i) =>
          row({
            notificationId: `ntf_inbox_${i}`,
            channel: 'inbox',
            deviceId: 'inbox',
            provider: undefined,
            status: 'sent',
          }),
        ),
        row({
          notificationId: 'ntf_inbox_fail',
          channel: 'inbox',
          deviceId: 'inbox',
          provider: undefined,
          status: 'failed',
          reason: 'persist_failed',
        }),
      ],
    });
    expect(inboxFailure.rates.inboxFailureRate).toBe(0.1);
    expect(inboxFailure.alerts).toEqual([
      expect.objectContaining({
        code: 'notification_inbox_failure_rate',
        severity: 'critical',
        runbookId: 'notification-inbox-failures',
      }),
    ]);

    const criticalEvents = evaluateNotificationObservability({
      now: NOW,
      env: ENV_TEN,
      rows: [
        row({
          notificationId: 'ntf_offer_fail',
          event: 'offer.ride_offer',
          audience: 'captain',
          principalId: 'rider_1',
          status: 'failed',
          errorCode: 'INTERNAL',
          createdAt: minutesAgo(5),
        }),
        row({
          notificationId: 'ntf_sos_fail',
          event: 'safety.sos_triggered',
          audience: 'captain',
          principalId: 'rider_2',
          status: 'dead',
          errorCode: 'UNREGISTERED',
          createdAt: minutesAgo(1),
        }),
      ],
    });
    expect(criticalEvents.summary.criticalEventFailures).toBe(2);
    expect(criticalEvents.overallStatus).toBe('critical');
    expect(criticalEvents.alerts.map((alert) => alert.code)).toEqual([
      'notification_critical_event_failure',
    ]);
    expect(criticalEvents.alerts[0]).toMatchObject({
      severity: 'critical',
      value: 2,
      threshold: 0,
      runbookId: 'notification-critical-event-failure',
    });
    expect(criticalEvents.recentFailures.map((entry) => entry.notificationId)).toEqual([
      'ntf_sos_fail',
      'ntf_offer_fail',
    ]);

    const truncated = evaluateNotificationObservability({
      now: NOW,
      env: ENV_SMALL,
      truncated: true,
      rows: [row({ status: 'sent' })],
    });
    expect(truncated.overallStatus).toBe('warning');
    expect(truncated.dataQuality.truncated).toBe(true);
    expect(truncated.alerts).toEqual([
      expect.objectContaining({
        code: 'notification_observability_truncated',
        runbookId: 'notification-observability',
      }),
    ]);

    const unavailable = evaluateNotificationObservability({
      now: NOW,
      available: false,
      unavailableReason: 'delivery_query_failed',
      rows: [],
    });
    expect(unavailable).toMatchObject({
      available: false,
      overallStatus: 'unknown',
      summary: { totalDeliveries: 0 },
    });
    expect(unavailable.alerts).toEqual([
      expect.objectContaining({
        code: 'notification_observability_unavailable',
        severity: 'warning',
        runbookId: 'notification-observability',
      }),
    ]);
  });

  it('publishes runbooks for every alert runbook id and renders Prometheus text', () => {
    const ids = NOTIFICATION_OBSERVABILITY_RUNBOOKS.map((runbook) => runbook.id);
    expect(ids).toEqual([
      'notification-delivery-health',
      'notification-provider-unavailable',
      'notification-inbox-failures',
      'notification-critical-event-failure',
      'notification-observability',
      'notification-rollout-preflight',
    ]);
    for (const runbook of NOTIFICATION_OBSERVABILITY_RUNBOOKS) {
      expect(NOTIFICATION_OBSERVABILITY_RUNBOOKS_BY_ID[runbook.id]).toBe(runbook);
      expect(runbook.steps.length).toBeGreaterThanOrEqual(3);
    }
    const snapshot = evaluateNotificationObservability({
      now: NOW,
      env: ENV_SMALL,
      rows: [
        row({ notificationId: 'ntf_ok', status: 'sent' }),
        row({ notificationId: 'ntf_sos', event: 'safety.sos_triggered', audience: 'captain', status: 'failed' }),
      ],
    });
    const text = renderNotificationPrometheus(snapshot);
    expect(text).toContain('car_rental_notification_deliveries_total{channel="push",status="sent"} 1');
    expect(text).toContain('car_rental_notification_deliveries_total{channel="push",status="failed"} 1');
    expect(text).toContain('car_rental_notification_deliveries_total{channel="inbox",status="sent"} 0');
    expect(text).toContain('car_rental_notification_push_failure_rate 0.5');
    expect(text).toContain('car_rental_notification_provider_unavailable_rate 0');
    expect(text).toContain('car_rental_notification_inbox_failure_rate 0');
    expect(text).toContain('car_rental_notification_observability_available 1');
    expect(text).toContain(
      'car_rental_notification_alerts{severity="critical",code="notification_critical_event_failure"} 1',
    );

    const healthy = evaluateNotificationObservability({ now: NOW, rows: [] });
    expect(renderNotificationPrometheus(healthy)).toContain(
      'car_rental_notification_alerts{severity="none",code="none"} 0',
    );
  });

  it('sanitizes delivery rows without secrets/tokens', () => {
    const sanitized = sanitizeNotificationDelivery({
      ...row({ notificationId: 'ntf_1', status: 'failed', errorCode: 'INTERNAL' }),
      // Extra unknown/internal fields are dropped by the whitelist.
      ...({ pushToken: 'secret-token', metadata: { secret: true } } as any),
    });
    expect(sanitized).toMatchObject({
      notificationId: 'ntf_1',
      companyId: 'comp_a',
      channel: 'push',
      event: 'ride.booked',
      audience: 'customer',
      principalId: 'cust_1',
      deviceId: 'dev_1',
      platform: 'android',
      status: 'failed',
      provider: 'fcm_v1',
      providerMessageId: 'projects/x/messages/1',
      errorCode: 'INTERNAL',
      attempts: 1,
      sentAt: NOW.toISOString(),
      createdAt: NOW.toISOString(),
    });
    expect(sanitized).not.toHaveProperty('pushToken');
    expect(sanitized).not.toHaveProperty('metadata');
  });

  it('computes rollout stages, FCM readiness, scheduler flags and device coverage checks', () => {
    const offline = buildNotificationRolloutStatus({ env: {} });
    expect(offline).toMatchObject({
      status: 'inbox_only',
      stage: 'inbox_only',
      flags: {
        ridesPushEnabled: false,
        engagementPushesEnabled: false,
        notificationDailyPushesEnabled: false,
        notificationDailyPushesSource: 'fallback_engagement',
        engagementSmsFallbackEnabled: false,
      },
      fcm: {
        credentialsConfigured: false,
        credentialsSource: 'none',
        pushState: 'disabled',
      },
      gates: {
        pushTransportReady: false,
        inboxReady: true,
        readyForTransactionalPush: false,
        readyForEngagementPushes: false,
        readyForFullCadence: false,
      },
    });
    expect(offline.checks.find((check) => check.id === 'push_transport')).toMatchObject({
      status: 'off',
    });

    const missingCreds = buildNotificationRolloutStatus({
      env: { RIDES_PUSH_ENABLED: 'true' } as NodeJS.ProcessEnv,
    });
    expect(missingCreds).toMatchObject({
      status: 'blocked',
      stage: 'transactional_push',
      fcm: { pushState: 'blocked_missing_credentials' },
    });
    expect(missingCreds.checks.find((check) => check.id === 'push_transport')).toMatchObject({
      status: 'blocked',
    });

    const devices = summarizePushDevices([
      { companyId: 'comp_a', principalType: 'customer', platform: 'android', status: 'active' },
      { companyId: 'comp_a', principalType: 'customer', platform: 'ios', status: 'active' },
      { companyId: 'comp_a', principalType: 'captain', platform: 'android', status: 'active' },
      { companyId: 'comp_a', principalType: 'captain', platform: 'ios', status: 'invalid' },
      { companyId: 'comp_a', principalType: 'captain', platform: 'android', status: 'revoked' },
    ]);
    expect(devices).toEqual({
      total: 5,
      active: 3,
      invalid: 1,
      revoked: 1,
      other: 0,
      customer: { active: 2, android: 1, ios: 1 },
      captain: { active: 1, android: 1, ios: 0 },
      truncated: false,
    });

    const full = buildNotificationRolloutStatus({
      env: {
        RIDES_PUSH_ENABLED: 'true',
        FCM_SERVICE_ACCOUNT_JSON: '{"project_id":"demo"}',
        ENGAGEMENT_PUSHES_ENABLED: 'true',
      } as NodeJS.ProcessEnv,
      companyId: 'comp_a',
      devices,
    });
    expect(full).toMatchObject({
      status: 'ready',
      stage: 'full_cadence',
      companyId: 'comp_a',
      flags: {
        ridesPushEnabled: true,
        engagementPushesEnabled: true,
        notificationDailyPushesEnabled: true,
        notificationDailyPushesSource: 'fallback_engagement',
      },
      fcm: {
        credentialsConfigured: true,
        credentialsSource: 'inline_json',
        pushState: 'ready',
      },
      schedulers: {
        engagementScheduler: 'enabled',
        dailyScheduler: 'enabled',
        tickIntervalMs: 60_000,
        windowMinutes: 5,
      },
      gates: {
        pushTransportReady: true,
        readyForTransactionalPush: true,
        readyForEngagementPushes: true,
        readyForFullCadence: true,
        customerDevicesRegistered: true,
        captainDevicesRegistered: true,
      },
    });

    const partial = buildNotificationRolloutStatus({
      env: {
        RIDES_PUSH_ENABLED: 'true',
        GOOGLE_APPLICATION_CREDENTIALS: '/secrets/fcm.json',
        ENGAGEMENT_PUSHES_ENABLED: 'true',
        NOTIFICATION_DAILY_PUSHES_ENABLED: 'false',
        ENGAGEMENT_SMS_FALLBACK_ENABLED: 'true',
      } as NodeJS.ProcessEnv,
      devices: summarizePushDevices([]),
    });
    expect(partial).toMatchObject({
      status: 'degraded',
      stage: 'partial',
      flags: {
        notificationDailyPushesEnabled: false,
        notificationDailyPushesSource: 'explicit',
        engagementSmsFallbackEnabled: true,
      },
      fcm: { credentialsSource: 'credentials_file', pushState: 'ready' },
      gates: { readyForFullCadence: false, customerDevicesRegistered: false },
    });
    expect(partial.checks.find((check) => check.id === 'sms_fallback')).toMatchObject({
      status: 'warning',
    });
    expect(partial.checks.find((check) => check.id === 'customer_devices')).toMatchObject({
      status: 'warning',
    });

    const noDevicesData = buildNotificationRolloutStatus({
      env: {
        RIDES_PUSH_ENABLED: 'true',
        FCM_SERVICE_ACCOUNT_JSON: '{"project_id":"demo"}',
      } as NodeJS.ProcessEnv,
      deviceQueryError: 'device_query_failed',
    });
    expect(noDevicesData.checks.find((check) => check.id === 'customer_devices')).toMatchObject({
      status: 'unknown',
      detail: expect.stringContaining('device_query_failed'),
    });
    expect(noDevicesData.gates.customerDevicesRegistered).toBeNull();
    expect(noDevicesData.runbooks.map((runbook) => runbook.id)).toEqual([
      'notification-rollout-preflight',
    ]);
  });
});
