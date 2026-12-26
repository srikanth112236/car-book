import { DeliveryObservabilityService } from './delivery-observability.service';
import { DeliveryMetricsService } from './delivery-metrics.service';
import {
  OBSERVABILITY_DEFAULTS,
  emptyTelemetrySummary,
  evaluateDeliveryAlerts,
  resolveObservabilityPolicy,
  type DeliveryObservabilityInput,
} from './delivery-observability.rules';

const NOW = new Date('2026-12-22T10:00:00.000Z');

function inputWithRewards(rewards: Record<string, any>): DeliveryObservabilityInput {
  const telemetry = emptyTelemetrySummary();
  telemetry.rewards = {
    ...telemetry.rewards!,
    ...rewards,
  };
  return {
    now: NOW,
    globalHttp: { requests: 500, errors: 0, errorRate: 0, p95Ms: 200, avgMs: 80 },
    realtime: {
      emitted: 200,
      acknowledged: 200,
      ackRate: 1,
      p50Ms: 80,
      p95Ms: 300,
      p99Ms: 600,
      sampleSize: 200,
      enoughSamples: true,
    },
    telemetry,
    outbox: { pending: 0, failed: 0, dead: 0, published: 25, oldestDeadAt: null },
    notificationQueue: { pendingRetries: 0, deadLetters: 0, deadLetterEntries: 0 },
    policy: resolveObservabilityPolicy({ NODE_ENV: 'test' }),
  };
}

describe('rewards observability rules (Phase 5)', () => {
  it('keeps healthy zero rewards telemetry alert-free', () => {
    const alerts = evaluateDeliveryAlerts(inputWithRewards({}));
    expect(alerts).toEqual([]);
  });

  it('evaluates rewards outbox lag, grant failures, budget caps and socket latency alerts', () => {
    const warnLag = evaluateDeliveryAlerts(
      inputWithRewards({ outboxLagMs: OBSERVABILITY_DEFAULTS.rewardsOutboxLagWarnMs }),
    ).find((alert) => alert.code === 'rewards_outbox_lag_high');
    expect(warnLag).toMatchObject({
      severity: 'warning',
      runbookId: 'rewards-pipeline',
      threshold: OBSERVABILITY_DEFAULTS.rewardsOutboxLagWarnMs,
    });
    const critLag = evaluateDeliveryAlerts(
      inputWithRewards({ outboxLagMs: OBSERVABILITY_DEFAULTS.rewardsOutboxLagWarnMs * 6 }),
    ).find((alert) => alert.code === 'rewards_outbox_lag_high');
    expect(critLag?.severity).toBe('critical');

    const failures = evaluateDeliveryAlerts(inputWithRewards({ grantFailures: 1 })).find(
      (alert) => alert.code === 'rewards_grant_failures',
    );
    expect(failures).toMatchObject({ severity: 'warning', runbookId: 'rewards-pipeline' });
    expect(
      evaluateDeliveryAlerts(inputWithRewards({ grantFailures: 6 })).find(
        (alert) => alert.code === 'rewards_grant_failures',
      )?.severity,
    ).toBe('critical');

    const capped = evaluateDeliveryAlerts(inputWithRewards({ budgetCapHits: 2 })).find(
      (alert) => alert.code === 'rewards_budget_cap_hits',
    );
    expect(capped).toMatchObject({ severity: 'warning', value: 2 });

    // Low sample suppresses socket latency alert.
    expect(
      evaluateDeliveryAlerts(
        inputWithRewards({ socketDeliveryP95Ms: 5000, socketDeliveryCount: 2 }),
      ).some((alert) => alert.code === 'rewards_socket_latency_high'),
    ).toBe(false);
    const socketWarn = evaluateDeliveryAlerts(
      inputWithRewards({ socketDeliveryP95Ms: 3000, socketDeliveryCount: 20 }),
    ).find((alert) => alert.code === 'rewards_socket_latency_high');
    expect(socketWarn).toMatchObject({
      severity: 'warning',
      value: 3000,
      threshold: OBSERVABILITY_DEFAULTS.rewardsSocketLatencyP95Ms,
    });
    expect(
      evaluateDeliveryAlerts(
        inputWithRewards({ socketDeliveryP95Ms: 5000, socketDeliveryCount: 20 }),
      ).find((alert) => alert.code === 'rewards_socket_latency_high')?.severity,
    ).toBe('critical');
  });

  it('surfaces rewards telemetry + alerts in the admin observability dashboard', async () => {
    const metrics = new DeliveryMetricsService();
    metrics.inc('rewards_outbox_events_total', { result: 'processed', type: 'trip.completed' }, 10);
    metrics.inc('rewards_outbox_events_total', { result: 'retry', type: 'trip.completed' }, 2);
    metrics.inc('rewards_outbox_events_total', { result: 'dead_letter', type: 'trip.completed' }, 1);
    metrics.setGauge('rewards_outbox_lag_ms', 120_000);
    metrics.setGauge('rewards_outbox_pending_events', 4);
    metrics.inc('rewards_grant_failures_total', { type: 'trip.completed' }, 1);
    metrics.inc('rewards_grants_capped_total', { rule: 'WEEKLY_100_TRIPS' }, 2);
    metrics.inc('rewards_grants_credited_total', { type: 'bonus_paise' }, 3);
    metrics.inc('rewards_grants_issued_total', { type: 'commission_free_day' }, 1);
    metrics.inc('rewards_push_total', { audience: 'captain', event: 'milestone.unlocked', result: 'sent' }, 2);
    metrics.inc('rewards_push_total', { audience: 'captain', event: 'milestone.unlocked', result: 'failed' }, 1);
    metrics.inc('rewards_realtime_events_total', { audience: 'captain', event: 'milestone.unlocked', result: 'published' }, 5);
    for (let i = 0; i < 20; i += 1) {
      metrics.observe('rewards_socket_delivery_latency_ms', 120 + i * 10, {
        audience: 'captain',
        event: 'milestone.unlocked',
      });
    }
    const service = new DeliveryObservabilityService(
      metrics,
      undefined,
      { snapshot: async () => ({ requests: 500, errors: 0, errorRate: 0, p95Ms: 200, avgMs: 80 }) } as any,
      { snapshot: () => ({ emitted: 200, acknowledged: 200, ackRate: 1, p50Ms: 80, p95Ms: 300, p99Ms: 600, sampleSize: 200, enoughSamples: true }) } as any,
      { stats: async () => ({ pending: 0, failed: 0, dead: 0, published: 10, oldestDeadAt: null }) } as any,
      undefined,
      undefined,
    );
    const dashboard = await service.getDashboard({ companyId: 'comp_a' } as any, { now: NOW, env: { NODE_ENV: 'test' } });
    expect(dashboard.rewards).toMatchObject({
      outboxProcessed: 10,
      outboxRetry: 2,
      outboxDeadLetter: 1,
      outboxLagMs: 120_000,
      outboxPendingEvents: 4,
      grantFailures: 1,
      budgetCapHits: 2,
      grantsCredited: 3,
      grantsIssued: 1,
      pushSent: 2,
      pushFailed: 1,
      realtimePublished: 5,
      socketDeliveryCount: 20,
    });
    expect((dashboard.rewards as any).socketDeliveryP95Ms).toBeGreaterThan(200);
    expect((dashboard.telemetry as any).rewards).toMatchObject({ outboxLagMs: 120_000 });
    const codes = dashboard.alerts.map((alert) => alert.code);
    expect(codes).toEqual(
      expect.arrayContaining([
        'rewards_outbox_lag_high',
        'rewards_grant_failures',
        'rewards_budget_cap_hits',
      ]),
    );
  });
});
