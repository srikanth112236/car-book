import { ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { MetricsService } from '../../common/metrics/metrics.service';
import { RealtimeMetricsService } from '../../common/metrics/realtime-metrics.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import type {
  DeliveryAlertDto,
  DeliveryObservabilityDto,
  DeliveryObservabilityRunbookDto,
  DeliverySloStatusDto,
  DeliveryTraceSpanDto,
} from '../contracts/response.dto';
import { RiderPayoutService } from '../finance/rider-payout.service';
import { DeliveryNotificationService } from '../notifications/delivery-notification.service';
import { DeliveryMetricsService } from './delivery-metrics.service';
import {
  OBSERVABILITY_RUNBOOKS,
  OBSERVABILITY_RUNBOOKS_BY_ID,
  emptyTelemetrySummary,
  evaluateDeliveryObservability,
  resolveObservabilityPolicy,
  type DeliveryTelemetrySummary,
  type ObservabilityPolicy,
} from './delivery-observability.rules';
import { DeliveryTracingService } from './delivery-tracing.service';

export interface DeliveryObservabilityOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  traceLimit?: number;
}

const DEFAULT_RECONCILE_CACHE_MS = 30_000;
const MIN_RECONCILE_CACHE_MS = 0;
const MAX_RECONCILE_CACHE_MS = 600_000;

function resolveReconcileCacheMs(env: NodeJS.ProcessEnv): number {
  const raw = env?.DELIVERY_OBS_RECONCILE_CACHE_MS;
  if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_RECONCILE_CACHE_MS;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_RECONCILE_CACHE_MS;
  return Math.min(MAX_RECONCILE_CACHE_MS, Math.max(MIN_RECONCILE_CACHE_MS, parsed));
}

/**
 * Delivery observability dashboard service (Chunk 7.5).
 *
 * Tenant-scoped read-only aggregation of:
 * - global HTTP SLO counters (`MetricsService`) and realtime ack metrics
 *   (`RealtimeMetricsService`);
 * - delivery-domain metrics (`DeliveryMetricsService`): dispatch offers,
 *   assignment latency, invariant counters, location rejects, notification
 *   channels, WS fallback, ledger counters;
 * - live outbox stats, notification retry/DLQ counts, payout reconciliation
 *   mismatches (cached briefly per tenant);
 * - recent sanitized traces filtered to the authenticated tenant.
 *
 * Returns SLO statuses + alert rule results with runbook metadata; never
 * exposes raw PII, request bodies, tokens or other-tenant traces.
 */
@Injectable()
export class DeliveryObservabilityService {
  private readonly logger = new Logger(DeliveryObservabilityService.name);
  private readonly reconcileCache = new Map<
    string,
    { computedAtMs: number; mismatches: number; batches: number; lastReconciledAt: string }
  >();

  constructor(
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly tracing?: DeliveryTracingService,
    @Optional() private readonly globalMetrics?: MetricsService,
    @Optional() private readonly realtimeMetrics?: RealtimeMetricsService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly notifications?: DeliveryNotificationService,
    @Optional() private readonly payouts?: RiderPayoutService,
  ) {}

  private companyId(user: AuthUser): string {
    const companyId = String(user?.companyId ?? '').trim();
    if (!companyId) throw new ForbiddenException('No company scope');
    return companyId;
  }

  private buildTelemetry(): DeliveryTelemetrySummary {
    const telemetry = emptyTelemetrySummary();
    const metrics = this.deliveryMetrics;
    if (!metrics) return telemetry;
    const c = (name: string, labels: Record<string, string | number> = {}) => metrics.counter(name, labels);
    const sum = (name: string, labels: Record<string, string | number> = {}) => metrics.sumCounter(name, labels);

    telemetry.dispatch = {
      offersSent: c('delivery_dispatch_offers_total', { event: 'sent' }),
      offersAccepted: c('delivery_dispatch_offers_total', { event: 'accepted' }),
      offersDeclined: c('delivery_dispatch_offers_total', { event: 'declined' }),
      offersExpired: c('delivery_dispatch_offers_total', { event: 'expired' }),
      offersCancelled: c('delivery_dispatch_offers_total', { event: 'cancelled' }),
      conflicts: sum('delivery_dispatch_conflicts_total'),
      leaseConflicts: c('delivery_invariants_total', { invariant: 'lease_conflict' }),
      doubleAssignments: c('delivery_invariants_total', { invariant: 'double_assignment' }),
      invalidTransitions: c('delivery_invariants_total', { invariant: 'invalid_transition' }),
      jobsCreated: c('delivery_jobs_created_total'),
      noRiderFound: c('delivery_jobs_transitions_total', { to: 'no_rider_found' }),
      timeToFirstOfferP95Ms: metrics.timingSummary('delivery_dispatch_time_to_first_offer_ms').p95Ms,
      timeToFirstOfferCount: metrics.timingSummary('delivery_dispatch_time_to_first_offer_ms').count,
      timeToAssignP95Ms: metrics.timingSummary('delivery_dispatch_time_to_assign_ms').p95Ms,
      timeToAssignCount: metrics.timingSummary('delivery_dispatch_time_to_assign_ms').count,
    };

    const locationTotal = sum('delivery_location_pings_total');
    const locationAccepted = sum('delivery_location_pings_total', { result: 'accepted' });
    const locationRejected = sum('delivery_location_pings_total', { result: 'rejected' });
    telemetry.location = {
      total: locationTotal,
      accepted: locationAccepted,
      rejected: locationRejected,
      staleRejected: sum('delivery_location_pings_total', {
        result: 'rejected',
        reason: 'LOCATION_STALE',
      }),
      spoofedRejected: sum('delivery_location_pings_total', {
        result: 'rejected',
        reason: 'LOCATION_SPOOFED',
      }),
    };

    telemetry.notifications = {
      sent: sum('delivery_notifications_total', { status: 'sent' }),
      failed: sum('delivery_notifications_total', { status: 'failed' }),
      skipped: sum('delivery_notifications_total', { status: 'skipped' }),
      deduped: c('delivery_notifications_deduped_total'),
      retries: c('delivery_notifications_retries_total'),
      deadLettered: c('delivery_notifications_dead_lettered_total'),
    };

    telemetry.realtimeGateway = {
      connections: c('delivery_ws_connections_total', { event: 'connected' }),
      disconnects:
        c('delivery_ws_connections_total', { event: 'disconnected' }) +
        c('delivery_ws_connections_total', { event: 'timeout' }),
      authFailures: c('delivery_ws_connections_total', { event: 'auth_failed' }),
      sseFallbacks: c('delivery_ws_fallbacks_total', { transport: 'sse' }),
      pollFallbacks: c('delivery_ws_fallbacks_total', { transport: 'poll' }),
    };

    telemetry.ledger = {
      entriesCreated: c('delivery_ledger_entries_total', { result: 'created' }),
      duplicateEntries: c('delivery_ledger_entries_total', { result: 'duplicate' }),
      reconciliationMismatches: 0,
      lastReconciledAt: null,
    };
    const socketLatency = metrics.timingSummary('rewards_socket_delivery_latency_ms');
    telemetry.rewards = {
      outboxProcessed:
        sum('rewards_outbox_events_total', { result: 'processed' }) +
        sum('rewards_outbox_events_processed_total'),
      outboxRetry: sum('rewards_outbox_events_total', { result: 'retry' }),
      outboxDeadLetter: sum('rewards_outbox_events_total', { result: 'dead_letter' }),
      outboxLagMs: metrics.gauge('rewards_outbox_lag_ms'),
      outboxPendingEvents: metrics.gauge('rewards_outbox_pending_events'),
      grantFailures: sum('rewards_grant_failures_total'),
      budgetCapHits: sum('rewards_grants_capped_total'),
      grantsCredited: sum('rewards_grants_credited_total'),
      grantsIssued: sum('rewards_grants_issued_total'),
      pushSent: sum('rewards_push_total', { result: 'sent' }),
      pushFailed: sum('rewards_push_total', { result: 'failed' }),
      realtimePublished: sum('rewards_realtime_events_total', { result: 'published' }),
      socketDeliveryP95Ms: socketLatency.p95Ms,
      socketDeliveryCount: socketLatency.count,
    };
    return telemetry;
  }

  private async collectLedgerReconciliation(
    companyId: string,
    user: AuthUser,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<{ mismatches: number; batches: number; lastReconciledAt: string | null }> {
    if (!this.payouts) return { mismatches: 0, batches: 0, lastReconciledAt: null };
    const cacheMs = resolveReconcileCacheMs(env);
    const cached = this.reconcileCache.get(companyId);
    if (cached && cacheMs > 0 && now.getTime() - cached.computedAtMs < cacheMs) {
      return {
        mismatches: cached.mismatches,
        batches: cached.batches,
        lastReconciledAt: cached.lastReconciledAt,
      };
    }
    try {
      const rows = await this.payouts.reconcileAll(user, { page: 1, limit: 100 } as any);
      const list = Array.isArray(rows) ? rows : [];
      const mismatches = list.reduce((acc, row: any) => acc + Math.max(0, Number(row?.mismatchCount) || 0), 0);
      const lastReconciledAt = now.toISOString();
      this.reconcileCache.set(companyId, {
        computedAtMs: now.getTime(),
        mismatches,
        batches: list.length,
        lastReconciledAt,
      });
      return { mismatches, batches: list.length, lastReconciledAt };
    } catch (error: any) {
      this.logger.warn(`ledger reconciliation snapshot failed: ${error?.message || error}`);
      if (cached) {
        return {
          mismatches: cached.mismatches,
          batches: cached.batches,
          lastReconciledAt: cached.lastReconciledAt,
        };
      }
      return { mismatches: 0, batches: 0, lastReconciledAt: null };
    }
  }

  private traceDto(span: any): DeliveryTraceSpanDto {
    return {
      traceId: String(span?.traceId ?? ''),
      spanId: String(span?.spanId ?? ''),
      ...(span?.parentSpanId ? { parentSpanId: String(span.parentSpanId) } : {}),
      name: String(span?.name ?? ''),
      operation: String(span?.operation ?? ''),
      correlationId: String(span?.correlationId ?? ''),
      ...(span?.companyId ? { companyId: String(span.companyId) } : {}),
      startedAt: String(span?.startedAt ?? new Date(0).toISOString()),
      endedAt: String(span?.endedAt ?? new Date(0).toISOString()),
      durationMs: Number(span?.durationMs) || 0,
      status: String(span?.status ?? 'ok'),
      ...(span?.attributes && typeof span.attributes === 'object'
        ? { attributes: { ...span.attributes } }
        : {}),
    };
  }

  private runbooks(): DeliveryObservabilityRunbookDto[] {
    return OBSERVABILITY_RUNBOOKS.map((runbook) => ({
      id: runbook.id,
      title: runbook.title,
      summary: runbook.summary,
      steps: [...runbook.steps],
    }));
  }

  async getDashboard(
    user: AuthUser,
    options: DeliveryObservabilityOptions = {},
  ): Promise<DeliveryObservabilityDto> {
    const companyId = this.companyId(user);
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const policy: ObservabilityPolicy = resolveObservabilityPolicy(env);

    const [httpSnapshot, outboxStats, ledgerReconciliation] = await Promise.all([
      this.globalMetrics ? this.globalMetrics.snapshot().catch(() => null) : Promise.resolve(null),
      this.outbox
        ? this.outbox.stats(companyId).catch((error: any) => {
            this.logger.warn(`outbox stats snapshot failed: ${error?.message || error}`);
            return null;
          })
        : Promise.resolve(null),
      this.collectLedgerReconciliation(companyId, user, now, env),
    ]);

    const globalHttp = {
      requests: Math.max(0, Number(httpSnapshot?.requests) || 0),
      errors: Math.max(0, Number(httpSnapshot?.errors) || 0),
      errorRate: Math.max(0, Number(httpSnapshot?.errorRate) || 0),
      p95Ms: Math.max(0, Number(httpSnapshot?.p95Ms) || 0),
      avgMs: Math.max(0, Number(httpSnapshot?.avgMs) || 0),
    };

    const realtimeRaw: any = this.realtimeMetrics?.snapshot?.() ?? {};
    const realtime = {
      emitted: Math.max(0, Number(realtimeRaw?.emitted) || 0),
      acknowledged: Math.max(0, Number(realtimeRaw?.acknowledged) || 0),
      ackRate: Math.max(0, Number(realtimeRaw?.ackRate) || 0),
      p50Ms: Math.max(0, Number(realtimeRaw?.p50Ms) || 0),
      p95Ms: Math.max(0, Number(realtimeRaw?.p95Ms) || 0),
      p99Ms: Math.max(0, Number(realtimeRaw?.p99Ms) || 0),
      sampleSize: Math.max(0, Number(realtimeRaw?.sampleSize) || 0),
      enoughSamples: Boolean(realtimeRaw?.enoughSamples),
    };

    const outbox = {
      pending: Math.max(0, Number(outboxStats?.pending) || 0),
      failed: Math.max(0, Number(outboxStats?.failed) || 0),
      dead: Math.max(0, Number(outboxStats?.dead) || 0),
      published: Math.max(0, Number(outboxStats?.published) || 0),
      oldestDeadAt: outboxStats?.oldestDeadAt ? String(outboxStats.oldestDeadAt) : null,
      available: Boolean(outboxStats),
    };

    let notificationQueue = {
      pendingRetries: 0,
      deadLetters: 0,
      deadLetterEntries: 0,
      available: false,
    };
    if (this.notifications) {
      try {
        const stats = this.notifications.stats(companyId);
        notificationQueue = {
          pendingRetries: Math.max(0, Number(stats?.pendingRetries) || 0),
          deadLetters: Math.max(0, Number(stats?.deadLetters) || 0),
          deadLetterEntries: Math.max(0, Number(stats?.deadLetterEntries) || 0),
          available: true,
        };
      } catch (error: any) {
        this.logger.warn(`notification queue stats failed: ${error?.message || error}`);
      }
    }

    const telemetry = this.buildTelemetry();
    telemetry.ledger.reconciliationMismatches = ledgerReconciliation.mismatches;
    telemetry.ledger.lastReconciledAt = ledgerReconciliation.lastReconciledAt;

    const evaluation = evaluateDeliveryObservability({
      now,
      globalHttp,
      realtime,
      telemetry,
      outbox,
      notificationQueue,
      policy,
    });

    const alerts: DeliveryAlertDto[] = evaluation.alerts.map((alert) => ({
      ...alert,
      ...(OBSERVABILITY_RUNBOOKS_BY_ID[alert.runbookId]
        ? { runbookTitle: OBSERVABILITY_RUNBOOKS_BY_ID[alert.runbookId].title }
        : {}),
    }));
    const slos: DeliverySloStatusDto[] = evaluation.slos.map((slo) => ({ ...slo }));

    const traceLimit = Math.min(100, Math.max(1, Math.trunc(Number(options.traceLimit ?? 50) || 50)));
    const traces = (this.tracing?.recent({ companyId, limit: traceLimit }) ?? []).map((span) =>
      this.traceDto(span),
    );

    return {
      generatedAt: now.toISOString(),
      instance: this.deliveryMetrics?.instanceId ?? 'unknown',
      overallStatus: evaluation.overallStatus,
      slos,
      alerts,
      runbooks: this.runbooks(),
      telemetry: telemetry as unknown as Record<string, unknown>,
      http: globalHttp,
      realtime,
      outbox,
      ...(telemetry.rewards ? { rewards: telemetry.rewards as unknown as Record<string, unknown> } : {}),
      notifications: {
        pendingRetries: notificationQueue.pendingRetries,
        deadLetters: notificationQueue.deadLetters,
        deadLetterEntries: notificationQueue.deadLetterEntries,
        queueAvailable: notificationQueue.available,
        sent: telemetry.notifications.sent,
        failed: telemetry.notifications.failed,
        skipped: telemetry.notifications.skipped,
        deduped: telemetry.notifications.deduped,
        retries: telemetry.notifications.retries,
        deadLettered: telemetry.notifications.deadLettered,
        ledgerBatchesChecked: ledgerReconciliation.batches,
      },
      traces,
      thresholds: { ...policy } as unknown as Record<string, unknown>,
    };
  }
}
