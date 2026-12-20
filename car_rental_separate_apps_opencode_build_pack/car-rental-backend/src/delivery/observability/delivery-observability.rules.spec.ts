import {
  OBSERVABILITY_DEFAULTS,
  OBSERVABILITY_RUNBOOKS,
  OBSERVABILITY_RUNBOOKS_BY_ID,
  emptyTelemetrySummary,
  evaluateDeliveryAlerts,
  evaluateDeliveryObservability,
  evaluateDeliverySlos,
  percentileFromSamples,
  resolveObservabilityPolicy,
  type DeliveryObservabilityInput,
} from './delivery-observability.rules';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const ENV: NodeJS.ProcessEnv = { NODE_ENV: 'test' };

function makeInput(patch: Record<string, any> = {}): DeliveryObservabilityInput {
  const baseTelemetry = emptyTelemetrySummary();
  const telemetryPatch = patch.telemetry ?? {};
  return {
    now: patch.now ?? NOW,
    globalHttp: {
      requests: 500,
      errors: 0,
      errorRate: 0,
      p95Ms: 200,
      avgMs: 80,
      ...(patch.globalHttp ?? {}),
    },
    realtime: {
      emitted: 200,
      acknowledged: 200,
      ackRate: 1,
      p50Ms: 80,
      p95Ms: 300,
      p99Ms: 600,
      sampleSize: 200,
      enoughSamples: true,
      ...(patch.realtime ?? {}),
    },
    telemetry: {
      dispatch: { ...baseTelemetry.dispatch, ...(telemetryPatch.dispatch ?? {}) },
      location: { ...baseTelemetry.location, ...(telemetryPatch.location ?? {}) },
      notifications: { ...baseTelemetry.notifications, ...(telemetryPatch.notifications ?? {}) },
      realtimeGateway: {
        ...baseTelemetry.realtimeGateway,
        ...(telemetryPatch.realtimeGateway ?? {}),
      },
      ledger: { ...baseTelemetry.ledger, ...(telemetryPatch.ledger ?? {}) },
    },
    outbox: {
      pending: 0,
      failed: 0,
      dead: 0,
      published: 25,
      oldestDeadAt: null,
      ...(patch.outbox ?? {}),
    },
    notificationQueue: {
      pendingRetries: 0,
      deadLetters: 0,
      deadLetterEntries: 0,
      ...(patch.notificationQueue ?? {}),
    },
    ...(patch.policy ? { policy: patch.policy } : {}),
  };
}

function alertCodes(input: DeliveryObservabilityInput): string[] {
  return evaluateDeliveryAlerts(input).map((alert) => alert.code);
}

function alertOf(input: DeliveryObservabilityInput, code: string) {
  return evaluateDeliveryAlerts(input).find((alert) => alert.code === code);
}

describe('delivery observability policy + runbooks (Chunk 7.5)', () => {
  it('resolves defaults and clamps env overrides', () => {
    const defaults = resolveObservabilityPolicy({});
    expect(defaults).toEqual(OBSERVABILITY_DEFAULTS);

    const clamped = resolveObservabilityPolicy({
      DELIVERY_OBS_MIN_SAMPLES: '0',
      DELIVERY_SLO_API_AVAILABILITY_PCT: '120',
      DELIVERY_SLO_API_P95_MS: '1',
      DELIVERY_OBS_API_P95_CRITICAL_MS: '999999',
      DELIVERY_OBS_ERROR_RATE_CRITICAL: '5',
      DELIVERY_SLO_ASSIGN_P95_MS: '10',
      DELIVERY_OBS_DISPATCH_P95_CRITICAL_MS: '9999999',
      DELIVERY_SLO_REALTIME_P95_MS: '1',
      DELIVERY_OBS_REALTIME_ACK_RATE_MIN: '2',
      DELIVERY_OBS_REALTIME_ACK_RATE_CRITICAL: '0',
      DELIVERY_OBS_NO_RIDER_RATE_WARN: '-1',
      DELIVERY_OBS_NO_RIDER_RATE_CRITICAL: '2',
      DELIVERY_OBS_STALE_GPS_RATE_WARN: '-2',
      DELIVERY_OBS_PUSH_FAILURE_RATE_WARN: '2',
      DELIVERY_OBS_PUSH_FAILURE_RATE_CRITICAL: '-1',
      DELIVERY_OBS_OUTBOX_PENDING_WARN: '0',
      DELIVERY_SLO_OUTBOX_DEAD_MAX: '5000',
      DELIVERY_OBS_OUTBOX_DEAD_AGE_MINUTES: '0',
      DELIVERY_OBS_NOTIFICATION_RETRY_WARN: '0',
      DELIVERY_SLO_NOTIFICATION_DLQ_MAX: '5000',
    });
    expect(clamped.minSamples).toBe(1);
    expect(clamped.apiAvailabilityPct).toBe(100);
    expect(clamped.apiP95Ms).toBe(50);
    expect(clamped.apiP95CriticalMs).toBe(120_000);
    expect(clamped.errorRateCritical).toBe(1);
    expect(clamped.assignP95Ms).toBe(5000);
    expect(clamped.assignP95CriticalMs).toBe(1_200_000);
    expect(clamped.realtimeP95Ms).toBe(100);
    expect(clamped.realtimeAckRateMin).toBe(1);
    expect(clamped.realtimeAckRateCritical).toBe(0.4);
    expect(clamped.noRiderRateWarn).toBe(0);
    expect(clamped.noRiderRateCritical).toBe(1);
    expect(clamped.staleGpsRateWarn).toBe(0);
    expect(clamped.pushFailureRateWarn).toBe(1);
    expect(clamped.pushFailureRateCritical).toBe(0);
    expect(clamped.outboxPendingWarn).toBe(1);
    expect(clamped.outboxDeadMax).toBe(1000);
    expect(clamped.outboxDeadAgeMinutes).toBe(1);
    expect(clamped.notificationRetryWarn).toBe(1);
    expect(clamped.notificationDlqMax).toBe(1000);
  });

  it('publishes runbooks for every alert code and percentile helper', () => {
    expect(OBSERVABILITY_RUNBOOKS.length).toBeGreaterThanOrEqual(12);
    for (const runbook of OBSERVABILITY_RUNBOOKS) {
      expect(OBSERVABILITY_RUNBOOKS_BY_ID[runbook.id]).toBe(runbook);
      expect(runbook.steps.length).toBeGreaterThanOrEqual(3);
      expect(runbook.summary.length).toBeGreaterThan(10);
    }
    expect(percentileFromSamples([10, 20, 30, 40, 50], 50)).toBe(30);
    expect(percentileFromSamples([10, 20, 30, 40, 50], 95)).toBe(50);
    expect(percentileFromSamples([], 95)).toBe(0);
  });
});

describe('delivery SLO + alert evaluation rules (Chunk 7.5)', () => {
  it('returns a healthy, alert-free dashboard for healthy synthetic telemetry', () => {
    const input = makeInput({
      telemetry: {
        dispatch: {
          jobsCreated: 20,
          timeToAssignCount: 20,
          timeToAssignP95Ms: 45_000,
          timeToFirstOfferCount: 20,
          timeToFirstOfferP95Ms: 4_000,
        },
        notifications: { sent: 20, failed: 0, skipped: 1 },
        location: { total: 40, accepted: 38, rejected: 2, staleRejected: 2 },
      },
    });
    const evaluation = evaluateDeliveryObservability(input);
    expect(evaluation.overallStatus).toBe('healthy');
    expect(evaluation.alerts).toEqual([]);
    expect(evaluation.slos).toHaveLength(10);
    expect(evaluation.slos.every((slo) => slo.ok && slo.status === 'healthy')).toBe(true);
  });

  it('evaluates API availability/latency alerts at warning and critical thresholds', () => {
    const warnError = makeInput({ globalHttp: { requests: 1000, errorRate: 0.002, errors: 2 } });
    expect(alertOf(warnError, 'api_error_budget')).toMatchObject({
      severity: 'warning',
      runbookId: 'api-errors',
    });
    expect(evaluateDeliverySlos(warnError).find((slo) => slo.key === 'api_availability')).toMatchObject({
      ok: false,
      status: 'warning',
      current: 99.8,
      target: 99.9,
    });
    const critError = makeInput({ globalHttp: { requests: 1000, errorRate: 0.02, errors: 20 } });
    expect(alertOf(critError, 'api_error_budget')).toMatchObject({ severity: 'critical' });
    expect(evaluateDeliverySlos(critError).find((slo) => slo.key === 'api_availability')?.status).toBe(
      'breached',
    );
    // Low request sample suppresses noisy availability alerts.
    expect(alertCodes(makeInput({ globalHttp: { requests: 2, errorRate: 0.5, errors: 1 } }))).not.toContain(
      'api_error_budget',
    );

    const warnLatency = makeInput({ globalHttp: { p95Ms: 2000 } });
    expect(alertOf(warnLatency, 'api_latency_high')).toMatchObject({
      severity: 'warning',
      threshold: 1500,
    });
    const critLatency = makeInput({ globalHttp: { p95Ms: 4000 } });
    expect(alertOf(critLatency, 'api_latency_high')).toMatchObject({ severity: 'critical' });
  });

  it('evaluates dispatch assignment latency and no-rider rate alerts', () => {
    const lowSample = makeInput({
      telemetry: { dispatch: { timeToAssignCount: 2, timeToAssignP95Ms: 500_000 } },
    });
    expect(alertCodes(lowSample)).not.toContain('assignment_latency_high');
    expect(evaluateDeliverySlos(lowSample).find((slo) => slo.key === 'assignment_latency_p95')).toMatchObject({
      ok: false,
      status: 'warning',
    });

    const warnAssign = makeInput({
      telemetry: { dispatch: { timeToAssignCount: 20, timeToAssignP95Ms: 100_000 } },
    });
    expect(alertOf(warnAssign, 'assignment_latency_high')).toMatchObject({
      severity: 'warning',
      value: 100_000,
      threshold: 90_000,
      runbookId: 'dispatch-delay',
    });
    const critAssign = makeInput({
      telemetry: { dispatch: { timeToAssignCount: 20, timeToAssignP95Ms: 200_000 } },
    });
    expect(alertOf(critAssign, 'assignment_latency_high')).toMatchObject({ severity: 'critical' });
    expect(
      evaluateDeliverySlos(critAssign).find((slo) => slo.key === 'assignment_latency_p95')?.status,
    ).toBe('breached');

    const warnNoRider = makeInput({
      telemetry: { dispatch: { jobsCreated: 10, noRiderFound: 3 } },
    });
    expect(alertOf(warnNoRider, 'no_rider_rate_high')).toMatchObject({
      severity: 'warning',
      value: 0.3,
      runbookId: 'no-riders-online',
    });
    const critNoRider = makeInput({
      telemetry: { dispatch: { jobsCreated: 10, noRiderFound: 5 } },
    });
    expect(alertOf(critNoRider, 'no_rider_rate_high')).toMatchObject({ severity: 'critical' });
    expect(
      alertCodes(makeInput({ telemetry: { dispatch: { jobsCreated: 3, noRiderFound: 3 } } })),
    ).not.toContain('no_rider_rate_high');
  });

  it('evaluates stale GPS, push failure, and invariant alerts', () => {
    const warnStale = makeInput({
      telemetry: { location: { total: 20, accepted: 15, rejected: 5, staleRejected: 6 } },
    });
    expect(alertOf(warnStale, 'stale_gps_rate_high')).toMatchObject({
      severity: 'warning',
      runbookId: 'stale-gps',
    });
    const critStale = makeInput({
      telemetry: { location: { total: 10, accepted: 4, rejected: 6, staleRejected: 6 } },
    });
    expect(alertOf(critStale, 'stale_gps_rate_high')).toMatchObject({ severity: 'critical' });
    expect(
      alertCodes(
        makeInput({ telemetry: { location: { total: 2, accepted: 0, rejected: 2, staleRejected: 2 } } }),
      ),
    ).not.toContain('stale_gps_rate_high');

    const warnPush = makeInput({
      telemetry: { notifications: { sent: 8, failed: 2, skipped: 5 } },
    });
    expect(alertOf(warnPush, 'push_failure_rate_high')).toMatchObject({
      severity: 'warning',
      value: 0.2,
      runbookId: 'push-failures',
    });
    const critPush = makeInput({
      telemetry: { notifications: { sent: 5, failed: 5 } },
    });
    expect(alertOf(critPush, 'push_failure_rate_high')).toMatchObject({ severity: 'critical' });
    expect(
      alertCodes(makeInput({ telemetry: { notifications: { sent: 1, failed: 2 } } })),
    ).not.toContain('push_failure_rate_high');

    const invariants = makeInput({
      telemetry: { dispatch: { doubleAssignments: 1, invalidTransitions: 2 } },
    });
    expect(alertOf(invariants, 'double_assignment_detected')).toMatchObject({
      severity: 'critical',
      runbookId: 'double-assignment',
    });
    expect(alertOf(invariants, 'invalid_state_transition_detected')).toMatchObject({
      severity: 'critical',
      runbookId: 'stuck-job',
    });
    const sloMap = new Map(evaluateDeliverySlos(invariants).map((slo) => [slo.key, slo]));
    expect(sloMap.get('double_assignment_zero')?.status).toBe('breached');
    expect(sloMap.get('invalid_transition_zero')?.status).toBe('breached');
  });

  it('evaluates realtime ack/latency, outbox, notification DLQ and ledger alerts', () => {
    const realtimeWarn = makeInput({
      realtime: { emitted: 100, acknowledged: 85, ackRate: 0.85, sampleSize: 100, p95Ms: 3000 },
    });
    expect(alertOf(realtimeWarn, 'realtime_ack_rate_low')).toMatchObject({
      severity: 'warning',
      runbookId: 'realtime-outage',
    });
    expect(alertOf(realtimeWarn, 'realtime_latency_high')).toMatchObject({ severity: 'warning' });
    const realtimeCrit = makeInput({
      realtime: { emitted: 100, acknowledged: 70, ackRate: 0.7, sampleSize: 100, p95Ms: 5000 },
    });
    expect(alertOf(realtimeCrit, 'realtime_ack_rate_low')).toMatchObject({ severity: 'critical' });
    expect(alertOf(realtimeCrit, 'realtime_latency_high')).toMatchObject({ severity: 'critical' });
    expect(
      alertCodes(
        makeInput({
          realtime: { emitted: 2, acknowledged: 0, ackRate: 0, sampleSize: 2, p95Ms: 9000 },
        }),
      ),
    ).toEqual([]);

    const outboxIssue = makeInput({
      outbox: {
        pending: 120,
        dead: 1,
        oldestDeadAt: new Date(NOW.getTime() - 45 * 60_000).toISOString(),
      },
    });
    expect(alertOf(outboxIssue, 'outbox_dlq_nonzero')).toMatchObject({
      severity: 'critical',
      runbookId: 'outbox-dlq',
    });
    expect(alertOf(outboxIssue, 'outbox_dlq_nonzero')?.message).toContain('Oldest dead event age');
    expect(alertOf(outboxIssue, 'outbox_backlog_high')).toMatchObject({ severity: 'warning' });
    expect(
      alertOf(makeInput({ outbox: { pending: 600 } }), 'outbox_backlog_high'),
    ).toMatchObject({ severity: 'critical' });

    const queueIssue = makeInput({
      notificationQueue: { pendingRetries: 60, deadLetters: 1, deadLetterEntries: 1 },
    });
    expect(alertOf(queueIssue, 'notification_dlq_nonzero')).toMatchObject({
      severity: 'critical',
      runbookId: 'notification-dlq',
    });
    expect(alertOf(queueIssue, 'notification_retry_backlog')).toMatchObject({ severity: 'warning' });
    expect(
      alertOf(
        makeInput({ notificationQueue: { pendingRetries: 300, deadLetters: 0 } }),
        'notification_retry_backlog',
      ),
    ).toMatchObject({ severity: 'critical' });
    expect(
      evaluateDeliverySlos(queueIssue).find((slo) => slo.key === 'notification_dlq_zero')?.status,
    ).toBe('breached');

    const ledgerIssue = makeInput({
      telemetry: { ledger: { reconciliationMismatches: 2, lastReconciledAt: NOW.toISOString() } },
    });
    expect(alertOf(ledgerIssue, 'ledger_reconciliation_mismatch')).toMatchObject({
      severity: 'critical',
      value: 2,
      runbookId: 'ledger-mismatch',
    });
    const outcome = evaluateDeliveryObservability(ledgerIssue);
    expect(outcome.overallStatus).toBe('critical');
    expect(outcome.alerts.every((alert) => Boolean(OBSERVABILITY_RUNBOOKS_BY_ID[alert.runbookId]))).toBe(
      true,
    );
    expect(outcome.alerts.every((alert) => alert.detectedAt === NOW.toISOString())).toBe(true);
  });
});
