import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { DeliveryMetricsService } from './delivery-metrics.service';
import { DeliveryTracingService } from './delivery-tracing.service';
import {
  DeliveryObservabilityInterceptor,
  normalizeDeliveryRoute,
  resolveDeliveryScope,
} from './delivery-observability.interceptor';
import { DeliveryObservabilityService } from './delivery-observability.service';
import { OBSERVABILITY_RUNBOOKS } from './delivery-observability.rules';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const ADMIN_A = {
  sub: 'admin_a',
  id: 'admin_a',
  companyId: 'comp_a',
  role: 'TENANT_ADMIN',
  permissions: ['*'],
} as any;
const ADMIN_B = {
  sub: 'admin_b',
  id: 'admin_b',
  companyId: 'comp_b',
  role: 'TENANT_ADMIN',
  permissions: ['*'],
} as any;

function httpContext(req: any, res: any): any {
  return {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
  };
}

describe('DeliveryMetricsService (Chunk 7.5)', () => {
  it('records low-cardinality counters, gauges and bounded timing summaries with Prometheus rendering', () => {
    const metrics = new DeliveryMetricsService();
    expect(metrics.instanceId).toBeTruthy();
    metrics.inc('delivery_dispatch_offers_total', { event: 'sent' }, 2);
    metrics.inc('delivery_dispatch_offers_total', { event: 'sent' });
    metrics.inc('delivery_dispatch_offers_total', { event: 'declined' });
    expect(metrics.counter('delivery_dispatch_offers_total', { event: 'sent' })).toBe(3);
    expect(metrics.sumCounter('delivery_dispatch_offers_total')).toBe(4);
    expect(metrics.sumCounter('delivery_dispatch_offers_total', { event: 'declined' })).toBe(1);
    expect(metrics.sumCounter('delivery_dispatch_offers_total', { event: 'expired' })).toBe(0);

    metrics.setGauge('delivery_ledger_reconciliation_mismatches_total', 2);
    expect(metrics.gauge('delivery_ledger_reconciliation_mismatches_total')).toBe(2);
    metrics.setGauge('delivery_ledger_reconciliation_mismatches_total', 1);
    expect(metrics.gauge('delivery_ledger_reconciliation_mismatches_total')).toBe(1);

    for (const value of [100, 200, 300, 400, 500]) {
      metrics.observe('delivery_dispatch_time_to_assign_ms', value);
    }
    metrics.observe('delivery_http_request_duration_ms', 25, { scope: 'admin', method: 'GET' });
    const timing = metrics.timingSummary('delivery_dispatch_time_to_assign_ms');
    expect(timing).toMatchObject({ count: 5, sumMs: 1500, avgMs: 300, p50Ms: 300, p95Ms: 500, maxMs: 500 });
    expect(metrics.timingSummary('delivery_dispatch_time_to_assign_ms', { missing: '1' }).count).toBe(0);

    const snapshot = metrics.snapshot();
    expect(snapshot.counters).toHaveLength(2);
    expect(snapshot.gauges).toHaveLength(1);
    expect(snapshot.timings).toHaveLength(2);

    const text = metrics.renderPrometheus();
    expect(text).toContain('# TYPE delivery_dispatch_offers_total counter');
    expect(text).toContain('delivery_dispatch_offers_total{event="sent"} 3');
    expect(text).toContain('# TYPE delivery_ledger_reconciliation_mismatches_total gauge');
    expect(text).toContain('delivery_ledger_reconciliation_mismatches_total 1');
    expect(text).toContain('# TYPE delivery_dispatch_time_to_assign_ms summary');
    expect(text).toContain('delivery_dispatch_time_to_assign_ms{quantile="0.95"} 500');
    expect(text).toContain('delivery_dispatch_time_to_assign_ms_sum 1500');
    expect(text).toContain('delivery_dispatch_time_to_assign_ms_count 5');
    expect(text).toContain('delivery_http_request_duration_ms{method="GET",scope="admin",quantile="0.5"} 25');
    expect(text).toContain('delivery_metrics_uptime_seconds{instance=');

    metrics.reset();
    expect(metrics.snapshot()).toMatchObject({ counters: [], gauges: [], timings: [] });
  });
});

describe('DeliveryTracingService (Chunk 7.5)', () => {
  const previousMax = process.env.DELIVERY_TRACE_MAX_SPANS;
  afterEach(() => {
    if (previousMax === undefined) delete process.env.DELIVERY_TRACE_MAX_SPANS;
    else process.env.DELIVERY_TRACE_MAX_SPANS = previousMax;
  });

  it('creates correlation-linked spans, sanitizes PII/secret attributes and tenant-scopes recent reads', () => {
    const tracing = new DeliveryTracingService();
    const handle = tracing.startSpan({
      name: 'delivery.http',
      operation: 'GET /api/v1/admin/delivery/observability',
      traceId: 'corr-123',
      companyId: 'comp_a',
      now: NOW,
      attributes: {
        method: 'GET',
        route: '/api/v1/admin/delivery/observability',
        phone: '9876543210',
        email: 'asha@example.com',
        token: 'secret-token',
        address: '1 Main Street',
        nested: { raw: '9876543210' },
        retry: 2,
        cached: false,
      },
    });
    const span = tracing.finishSpan(handle, {
      status: 'ok',
      durationMs: 42,
      attributes: { status: 200, jobId: 'job_1', otp: '123456' },
      now: new Date(NOW.getTime() + 42),
    });
    expect(span).toMatchObject({
      traceId: 'corr-123',
      correlationId: 'corr-123',
      name: 'delivery.http',
      operation: 'GET /api/v1/admin/delivery/observability',
      companyId: 'comp_a',
      startedAt: NOW.toISOString(),
      durationMs: 42,
      status: 'ok',
    });
    expect(span.spanId).toMatch(/^sp_[a-f0-9]{12}$/);
    expect(span.attributes).toEqual({
      method: 'GET',
      route: '/api/v1/admin/delivery/observability',
      retry: 2,
      cached: false,
      status: 200,
      jobId: 'job_1',
    });
    expect(JSON.stringify(span)).not.toContain('9876543210');
    expect(JSON.stringify(span)).not.toContain('asha@example.com');
    expect(JSON.stringify(span)).not.toContain('secret-token');
    expect(JSON.stringify(span)).not.toContain('Main Street');
    expect(JSON.stringify(span)).not.toContain('123456');

    tracing.recordSpan({
      traceId: 'corr-old',
      name: 'delivery.http',
      operation: 'POST /book',
      companyId: 'comp_a',
      startedAt: new Date(NOW.getTime() - 5000),
      durationMs: 10,
    });
    tracing.recordSpan({
      traceId: 'corr-other',
      name: 'delivery.http',
      operation: 'GET /other',
      companyId: 'comp_b',
      startedAt: new Date(NOW.getTime() + 1000),
      durationMs: 15,
      status: 'error',
      attributes: { scope: 'rider' },
    });

    const tenantA = tracing.recent({ companyId: 'comp_a', limit: 10 });
    expect(tenantA.map((entry) => entry.traceId)).toEqual(['corr-123', 'corr-old']);
    expect(tracing.recent({ companyId: 'comp_a', limit: 1 }).map((entry) => entry.traceId)).toEqual([
      'corr-123',
    ]);
    expect(tracing.recent({ companyId: 'comp_b' })[0].traceId).toBe('corr-other');
    expect(tracing.recent({ limit: 10 })).toHaveLength(3);
    expect(tracing.stats()).toMatchObject({ stored: 3, totalRecorded: 3, dropped: 0 });
    tracing.reset();
    expect(tracing.recent()).toEqual([]);
  });

  it('bounds stored spans and tracks drops', () => {
    process.env.DELIVERY_TRACE_MAX_SPANS = '50';
    const tracing = new DeliveryTracingService();
    for (let i = 0; i < 55; i += 1) {
      tracing.recordSpan({
        traceId: `trace_${i}`,
        name: 'delivery.http',
        operation: 'GET /x',
        companyId: 'comp_a',
        startedAt: new Date(NOW.getTime() + i),
        durationMs: 1,
      });
    }
    expect(tracing.stats()).toEqual({ stored: 50, maxSpans: 50, totalRecorded: 55, dropped: 5 });
    const recent = tracing.recent({ companyId: 'comp_a', limit: 100 });
    expect(recent).toHaveLength(50);
    expect(recent[0].traceId).toBe('trace_54');
    expect(recent[recent.length - 1].traceId).toBe('trace_5');
  });
});

describe('DeliveryObservabilityInterceptor (Chunk 7.5)', () => {
  it('classifies delivery scopes and sanitizes route templates', () => {
    expect(resolveDeliveryScope('/api/v1/public/marketplace/delivery/quote')).toBe('public');
    expect(resolveDeliveryScope('/api/v1/rider/jobs/active')).toBe('rider');
    expect(resolveDeliveryScope('/api/v1/admin/delivery/observability')).toBe('admin');
    expect(resolveDeliveryScope('/api/v1/admin/riders/rider_1')).toBe('admin');
    expect(resolveDeliveryScope('/api/v1/seller/delivery/jobs')).toBe('seller');
    expect(resolveDeliveryScope('/webhook/delivery/payment')).toBe('webhook');
    expect(resolveDeliveryScope('/api/v1/vehicles')).toBeNull();
    expect(
      normalizeDeliveryRoute('/api/v1/public/marketplace/delivery/track/super-secret.token.sig?x=1'),
    ).toBe('/api/v1/public/marketplace/delivery/track/:token');
    expect(normalizeDeliveryRoute('/api/v1/rider/jobs/1234567890/pickup-verify')).toBe(
      '/api/v1/rider/jobs/:id/pickup-verify',
    );
    expect(
      normalizeDeliveryRoute('/ignored/raw', '/api/v1/rider/jobs/:id/pickup-verify'),
    ).toBe('/api/v1/rider/jobs/:id/pickup-verify');
  });

  it('records HTTP metrics + one sanitized trace using X-Correlation-Id for delivery routes only', async () => {
    const metrics = new DeliveryMetricsService();
    const tracing = new DeliveryTracingService();
    const interceptor = new DeliveryObservabilityInterceptor(metrics, tracing);

    const req: any = {
      method: 'GET',
      originalUrl: '/api/v1/admin/delivery/observability?foo=bar',
      headers: { 'x-correlation-id': 'corr-admin-1' },
      user: { companyId: 'comp_a' },
      route: { path: '/api/v1/admin/delivery/observability' },
    };
    const res: any = { statusCode: 200, setHeader: jest.fn() };
    const result = await lastValueFrom(
      interceptor.intercept(httpContext(req, res), { handle: () => of({ ok: true }) }),
    );
    expect(result).toEqual({ ok: true });
    expect(req.correlationId).toBe('corr-admin-1');
    expect(res.setHeader).toHaveBeenCalledWith('x-correlation-id', 'corr-admin-1');
    expect(
      metrics.counter('delivery_http_requests_total', {
        scope: 'admin',
        method: 'GET',
        status: '200',
        status_class: '2xx',
      }),
    ).toBe(1);
    expect(
      metrics.timingSummary('delivery_http_request_duration_ms', { scope: 'admin', method: 'GET' }).count,
    ).toBe(1);
    const spans = tracing.recent({ companyId: 'comp_a' });
    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({
      traceId: 'corr-admin-1',
      correlationId: 'corr-admin-1',
      name: 'delivery.http',
      operation: 'GET /api/v1/admin/delivery/observability',
      companyId: 'comp_a',
      status: 'ok',
      attributes: {
        method: 'GET',
        route: '/api/v1/admin/delivery/observability',
        scope: 'admin',
        status: 200,
        status_class: '2xx',
      },
    });

    // Non-delivery routes are untouched.
    const ignoredReq: any = { method: 'GET', originalUrl: '/api/v1/vehicles', headers: {} };
    const ignoredRes: any = { statusCode: 200, setHeader: jest.fn() };
    await lastValueFrom(
      interceptor.intercept(httpContext(ignoredReq, ignoredRes), { handle: () => of({ ok: true }) }),
    );
    expect(ignoredReq.correlationId).toBeUndefined();
    expect(ignoredRes.setHeader).not.toHaveBeenCalled();
    expect(tracing.stats().totalRecorded).toBe(1);
    expect(metrics.sumCounter('delivery_http_requests_total')).toBe(1);
  });

  it('never leaks tracking tokens into trace route labels and ties response companyId to the span', async () => {
    const metrics = new DeliveryMetricsService();
    const tracing = new DeliveryTracingService();
    const interceptor = new DeliveryObservabilityInterceptor(metrics, tracing);
    const req: any = {
      method: 'GET',
      originalUrl: '/api/v1/public/marketplace/delivery/track/super-secret.token.sig?lastSeq=2',
      headers: {},
      query: { lastSeq: '2' },
    };
    const res: any = { statusCode: 200, setHeader: jest.fn() };
    await lastValueFrom(
      interceptor.intercept(httpContext(req, res), { handle: () => of({ jobId: 'job_1', companyId: 'comp_a' }) }),
    );
    const [headerName, headerValue] = res.setHeader.mock.calls.find(
      (call: any[]) => call[0] === 'x-correlation-id',
    ) as [string, string];
    expect(headerName).toBe('x-correlation-id');
    expect(headerValue).toBe(req.correlationId);
    const spans = tracing.recent({ companyId: 'comp_a' });
    expect(spans).toHaveLength(1);
    expect(spans[0].operation).toBe('GET /api/v1/public/marketplace/delivery/track/:token');
    expect(spans[0].attributes?.route).toBe('/api/v1/public/marketplace/delivery/track/:token');
    expect(JSON.stringify(spans)).not.toContain('super-secret');
    expect(JSON.stringify(spans)).not.toContain('token.sig');
    expect(metrics.counter('delivery_http_requests_total', { scope: 'public', method: 'GET', status: '200', status_class: '2xx' })).toBe(1);
  });

  it('marks 5xx spans/errors and still emits metrics when the handler throws', async () => {
    const metrics = new DeliveryMetricsService();
    const tracing = new DeliveryTracingService();
    const interceptor = new DeliveryObservabilityInterceptor(metrics, tracing);
    const req: any = {
      method: 'GET',
      originalUrl: '/api/v1/rider/jobs/job_1',
      headers: { 'x-correlation-id': 'corr-rider-err' },
      deliveryRider: { companyId: 'comp_a' },
    };
    const res: any = { statusCode: 500, setHeader: jest.fn() };
    await expect(
      lastValueFrom(
        interceptor.intercept(httpContext(req, res), {
          handle: () => throwError(() => new Error('boom')),
        }),
      ),
    ).rejects.toThrow('boom');
    expect(
      metrics.counter('delivery_http_requests_total', {
        scope: 'rider',
        method: 'GET',
        status: '500',
        status_class: '5xx',
      }),
    ).toBe(1);
    expect(
      metrics.counter('delivery_api_errors_total', {
        scope: 'rider',
        status_class: '5xx',
        error_kind: 'server',
      }),
    ).toBe(1);
    expect(tracing.recent({ companyId: 'comp_a' })[0]).toMatchObject({
      status: 'error',
      operation: 'GET /api/v1/rider/jobs/job_1',
    });

    // Observability failures are swallowed and never convert a successful handler result.
    const failingMetrics: any = {
      inc: jest.fn(() => {
        throw new Error('metrics down');
      }),
      observe: jest.fn(),
    };
    const resilient = new DeliveryObservabilityInterceptor(failingMetrics, undefined);
    const okReq: any = {
      method: 'POST',
      originalUrl: '/api/v1/public/marketplace/delivery/book',
      headers: { 'x-correlation-id': 'corr-book-1' },
      query: { companyId: 'comp_a' },
    };
    const okRes: any = { statusCode: 201, setHeader: jest.fn() };
    await expect(
      lastValueFrom(resilient.intercept(httpContext(okReq, okRes), { handle: () => of({ jobId: 'job_1' }) })),
    ).resolves.toEqual({ jobId: 'job_1' });
  });
});

function makeService(overrides: any = {}) {
  const deliveryMetrics = overrides.deliveryMetrics ?? new DeliveryMetricsService();
  const tracing = overrides.tracing ?? new DeliveryTracingService();
  const globalMetrics =
    overrides.globalMetrics ??
    { snapshot: jest.fn(async () => ({ requests: 500, errors: 0, errorRate: 0, p95Ms: 200, avgMs: 80 })) };
  const realtimeMetrics =
    overrides.realtimeMetrics ??
    {
      snapshot: jest.fn(() => ({
        emitted: 200,
        acknowledged: 200,
        ackRate: 1,
        p50Ms: 80,
        p95Ms: 300,
        p99Ms: 600,
        sampleSize: 200,
        enoughSamples: true,
      })),
    };
  const outbox =
    overrides.outbox ??
    { stats: jest.fn(async (companyId: string) => ({ pending: 0, failed: 0, dead: 0, published: 5, oldestDeadAt: null, companyId })) };
  const notifications =
    overrides.notifications ??
    { stats: jest.fn((companyId: string) => ({ pendingRetries: 0, deadLetters: 0, deadLetterEntries: 0, companyId })) };
  const payouts = overrides.payouts ?? { reconcileAll: jest.fn(async () => []) };
  const service = new DeliveryObservabilityService(
    deliveryMetrics,
    tracing,
    globalMetrics,
    realtimeMetrics,
    outbox,
    notifications,
    payouts,
  );
  return { service, deliveryMetrics, tracing, globalMetrics, realtimeMetrics, outbox, notifications, payouts };
}

describe('DeliveryObservabilityService (Chunk 7.5)', () => {
  it('returns tenant-scoped healthy SLO dashboard with synthetic telemetry and masked traces', async () => {
    const deliveryMetrics = new DeliveryMetricsService();
    const tracing = new DeliveryTracingService();
    deliveryMetrics.inc('delivery_jobs_created_total', {}, 5);
    deliveryMetrics.inc('delivery_jobs_transitions_total', { to: 'delivered' }, 5);
    deliveryMetrics.inc('delivery_dispatch_offers_total', { event: 'sent' }, 5);
    deliveryMetrics.inc('delivery_dispatch_offers_total', { event: 'accepted' }, 4);
    deliveryMetrics.inc('delivery_dispatch_offers_total', { event: 'declined' }, 1);
    deliveryMetrics.inc('delivery_dispatch_conflicts_total', { code: 'OFFER_ALREADY_TAKEN' }, 2);
    for (let i = 0; i < 5; i += 1) {
      deliveryMetrics.observe('delivery_dispatch_time_to_first_offer_ms', 2000);
      deliveryMetrics.observe('delivery_dispatch_time_to_assign_ms', 30000);
      deliveryMetrics.inc('delivery_location_pings_total', { result: 'accepted', reason: 'none' });
    }
    deliveryMetrics.inc('delivery_notifications_total', { channel: 'push', status: 'sent' }, 10);
    deliveryMetrics.inc('delivery_ws_connections_total', { event: 'connected' }, 5);
    deliveryMetrics.inc('delivery_ws_fallbacks_total', { transport: 'poll' }, 2);
    deliveryMetrics.inc('delivery_ws_fallbacks_total', { transport: 'sse' }, 1);
    deliveryMetrics.inc('delivery_ledger_entries_total', { result: 'created' }, 3);
    deliveryMetrics.inc('delivery_ledger_entries_total', { result: 'duplicate' }, 1);

    tracing.recordSpan({
      traceId: 'trace-a',
      companyId: 'comp_a',
      name: 'delivery.http',
      operation: 'GET /api/v1/admin/delivery/observability',
      startedAt: new Date(NOW.getTime() - 1000),
      durationMs: 12,
      attributes: { method: 'GET', route: '/api/v1/admin/delivery/observability', phone: '9876543210', token: 'secret' },
    });
    tracing.recordSpan({
      traceId: 'trace-b',
      companyId: 'comp_b',
      name: 'delivery.http',
      operation: 'GET /api/v1/rider/jobs/active',
      startedAt: NOW,
      durationMs: 20,
    });

    const { service, outbox, notifications, payouts } = makeService({ deliveryMetrics, tracing });
    const dashboard = await service.getDashboard(ADMIN_A, { now: NOW, env: { NODE_ENV: 'test' }, traceLimit: 10 });

    expect(dashboard.overallStatus).toBe('healthy');
    expect(dashboard.alerts).toEqual([]);
    expect(dashboard.slos).toHaveLength(10);
    expect(dashboard.slos.every((slo) => slo.ok && slo.status === 'healthy')).toBe(true);
    expect(dashboard.runbooks).toHaveLength(OBSERVABILITY_RUNBOOKS.length);
    expect(dashboard.runbooks.every((runbook) => runbook.steps.length >= 3)).toBe(true);
    expect(dashboard.telemetry).toMatchObject({
      dispatch: {
        offersSent: 5,
        offersAccepted: 4,
        offersDeclined: 1,
        conflicts: 2,
        jobsCreated: 5,
        timeToAssignCount: 5,
        timeToAssignP95Ms: 30000,
      },
      location: { total: 5, accepted: 5, rejected: 0, staleRejected: 0 },
      notifications: { sent: 10, failed: 0, skipped: 0, deduped: 0, retries: 0, deadLettered: 0 },
      realtimeGateway: { connections: 5, disconnects: 0, authFailures: 0, pollFallbacks: 2, sseFallbacks: 1 },
      ledger: {
        entriesCreated: 3,
        duplicateEntries: 1,
        reconciliationMismatches: 0,
        lastReconciledAt: NOW.toISOString(),
      },
    });
    expect(dashboard.outbox).toMatchObject({ pending: 0, dead: 0, published: 5, available: true });
    expect(dashboard.notifications).toMatchObject({
      pendingRetries: 0,
      deadLetters: 0,
      sent: 10,
      failed: 0,
      queueAvailable: true,
      ledgerBatchesChecked: 0,
    });
    expect(outbox.stats).toHaveBeenCalledWith('comp_a');
    expect(notifications.stats).toHaveBeenCalledWith('comp_a');
    expect(payouts.reconcileAll).toHaveBeenCalledWith(ADMIN_A, { page: 1, limit: 100 });
    expect(dashboard.traces).toHaveLength(1);
    expect(dashboard.traces[0]).toMatchObject({ traceId: 'trace-a', companyId: 'comp_a' });
    expect(JSON.stringify(dashboard)).not.toContain('trace-b');
    expect(JSON.stringify(dashboard)).not.toContain('9876543210');
    expect(JSON.stringify(dashboard.traces)).not.toContain('secret');
    expect(dashboard.thresholds).toMatchObject({ apiAvailabilityPct: 99.9, assignP95Ms: 90000 });
  });

  it('fires SLO/alert thresholds for synthetic dispatch/realtime/push/outbox/ledger incidents', async () => {
    const deliveryMetrics = new DeliveryMetricsService();
    const tracing = new DeliveryTracingService();
    deliveryMetrics.inc('delivery_jobs_created_total', {}, 10);
    deliveryMetrics.inc('delivery_jobs_transitions_total', { to: 'no_rider_found' }, 5);
    deliveryMetrics.inc('delivery_invariants_total', { invariant: 'double_assignment' }, 1);
    deliveryMetrics.inc('delivery_invariants_total', { invariant: 'invalid_transition' }, 2);
    for (let i = 0; i < 10; i += 1) {
      deliveryMetrics.observe('delivery_dispatch_time_to_assign_ms', 300000);
      deliveryMetrics.inc('delivery_location_pings_total', { result: 'accepted', reason: 'none' });
    }
    deliveryMetrics.inc('delivery_location_pings_total', { result: 'rejected', reason: 'LOCATION_STALE' }, 6);
    deliveryMetrics.inc('delivery_notifications_total', { channel: 'push', status: 'sent' }, 5);
    deliveryMetrics.inc('delivery_notifications_total', { channel: 'push', status: 'failed' }, 5);
    deliveryMetrics.inc('delivery_notifications_dead_lettered_total', {}, 2);
    deliveryMetrics.inc('delivery_notifications_retries_total', {}, 3);
    deliveryMetrics.inc('delivery_ws_connections_total', { event: 'connected' }, 4);
    deliveryMetrics.inc('delivery_ws_connections_total', { event: 'auth_failed' }, 1);
    deliveryMetrics.inc('delivery_ws_fallbacks_total', { transport: 'sse' }, 1);
    deliveryMetrics.inc('delivery_ledger_entries_total', { result: 'created' }, 6);
    tracing.recordSpan({
      traceId: 'trace-crit',
      companyId: 'comp_a',
      name: 'delivery.http',
      operation: 'POST /api/v1/public/marketplace/delivery/book',
      startedAt: NOW,
      durationMs: 5000,
      status: 'error',
    });

    const { service } = makeService({
      deliveryMetrics,
      tracing,
      globalMetrics: {
        snapshot: jest.fn(async () => ({
          requests: 20,
          errors: 1,
          errorRate: 0.05,
          p95Ms: 5000,
          avgMs: 350,
        })),
      },
      realtimeMetrics: {
        snapshot: jest.fn(() => ({
          emitted: 20,
          acknowledged: 14,
          ackRate: 0.7,
          p50Ms: 1000,
          p95Ms: 5000,
          p99Ms: 6000,
          sampleSize: 14,
          enoughSamples: true,
        })),
      },
      outbox: {
        stats: jest.fn(async () => ({
          pending: 150,
          failed: 3,
          dead: 2,
          published: 10,
          oldestDeadAt: new Date(NOW.getTime() - 45 * 60_000).toISOString(),
        })),
      },
      notifications: {
        stats: jest.fn(() => ({ pendingRetries: 60, deadLetters: 1, deadLetterEntries: 1 })),
      },
      payouts: { reconcileAll: jest.fn(async () => [{ mismatchCount: 2, batchId: 'pb_1' }]) },
    });

    const dashboard = await service.getDashboard(ADMIN_A, {
      now: NOW,
      env: { NODE_ENV: 'test', DELIVERY_OBS_MIN_SAMPLES: '5' },
      traceLimit: 10,
    });

    expect(dashboard.overallStatus).toBe('critical');
    const codes = dashboard.alerts.map((alert) => alert.code);
    for (const expected of [
      'api_error_budget',
      'api_latency_high',
      'assignment_latency_high',
      'no_rider_rate_high',
      'stale_gps_rate_high',
      'realtime_ack_rate_low',
      'realtime_latency_high',
      'push_failure_rate_high',
      'double_assignment_detected',
      'invalid_state_transition_detected',
      'outbox_dlq_nonzero',
      'outbox_backlog_high',
      'notification_dlq_nonzero',
      'notification_retry_backlog',
      'ledger_reconciliation_mismatch',
    ]) {
      expect(codes).toContain(expected);
    }
    for (const alert of dashboard.alerts) {
      expect(alert.runbookTitle).toBeTruthy();
      expect(alert.detectedAt).toBe(NOW.toISOString());
    }
    expect(dashboard.alerts[0].severity).toBe('critical');
    expect(dashboard.slos.find((slo) => slo.key === 'double_assignment_zero')).toMatchObject({
      ok: false,
      status: 'breached',
      current: 1,
    });
    expect(dashboard.slos.find((slo) => slo.key === 'ledger_reconciliation_zero')).toMatchObject({
      ok: false,
      status: 'breached',
      current: 2,
    });
    expect(dashboard.outbox).toMatchObject({ pending: 150, dead: 2, available: true });
    expect(dashboard.notifications).toMatchObject({
      pendingRetries: 60,
      deadLetters: 1,
      sent: 5,
      failed: 5,
      deadLettered: 2,
      ledgerBatchesChecked: 1,
    });
    expect(dashboard.telemetry).toMatchObject({
      dispatch: {
        jobsCreated: 10,
        noRiderFound: 5,
        doubleAssignments: 1,
        invalidTransitions: 2,
        timeToAssignCount: 10,
        timeToAssignP95Ms: 300000,
      },
      location: { total: 16, accepted: 10, rejected: 6, staleRejected: 6 },
      ledger: { reconciliationMismatches: 2, lastReconciledAt: NOW.toISOString() },
    });
    expect(dashboard.traces).toHaveLength(1);
  });

  it('caches tenant payout reconciliation, isolates tenants, and degrades gracefully on stats failures', async () => {
    const payouts = { reconcileAll: jest.fn(async () => [{ mismatchCount: 1 }]) };
    const outbox = jest.fn(async (companyId: string) => ({
      pending: companyId === 'comp_a' ? 0 : 0,
      failed: 0,
      dead: 0,
      published: 2,
      oldestDeadAt: null,
    }));
    const notifications = { stats: jest.fn(() => ({ pendingRetries: 0, deadLetters: 0, deadLetterEntries: 0 })) };
    const { service } = makeService({
      payouts,
      outbox: { stats: outbox },
      notifications,
      tracing: new DeliveryTracingService(),
    });
    const env = {
      NODE_ENV: 'test',
      DELIVERY_OBS_RECONCILE_CACHE_MS: '60000',
    };
    const first = await service.getDashboard(ADMIN_A, { now: NOW, env });
    expect(first.telemetry.ledger).toMatchObject({ reconciliationMismatches: 1 });
    expect(payouts.reconcileAll).toHaveBeenCalledTimes(1);
    const second = await service.getDashboard(ADMIN_A, {
      now: new Date(NOW.getTime() + 30_000),
      env,
    });
    expect(second.telemetry.ledger).toMatchObject({ reconciliationMismatches: 1 });
    expect(payouts.reconcileAll).toHaveBeenCalledTimes(1);
    const third = await service.getDashboard(ADMIN_A, {
      now: new Date(NOW.getTime() + 61_000),
      env,
    });
    expect(third.telemetry.ledger).toMatchObject({
      reconciliationMismatches: 1,
      lastReconciledAt: new Date(NOW.getTime() + 61_000).toISOString(),
    });
    expect(payouts.reconcileAll).toHaveBeenCalledTimes(2);

    await service.getDashboard(ADMIN_B, { now: NOW, env });
    expect(outbox).toHaveBeenLastCalledWith('comp_b');
    expect(notifications.stats).toHaveBeenLastCalledWith('comp_b');
    expect(payouts.reconcileAll).toHaveBeenLastCalledWith(ADMIN_B, { page: 1, limit: 100 });

    const failing = makeService({
      outbox: { stats: jest.fn(async () => { throw new Error('outbox db down'); }) },
      notifications: { stats: jest.fn(() => { throw new Error('queue down'); }) },
      payouts: { reconcileAll: jest.fn(async () => { throw new Error('payout db down'); }) },
    });
    const degraded = await failing.service.getDashboard(ADMIN_A, {
      now: NOW,
      env: { NODE_ENV: 'test', DELIVERY_OBS_RECONCILE_CACHE_MS: '0' },
    });
    expect(degraded.outbox).toMatchObject({ pending: 0, dead: 0, available: false });
    expect(degraded.notifications).toMatchObject({ queueAvailable: false });
    expect(degraded.telemetry.ledger).toMatchObject({ reconciliationMismatches: 0, lastReconciledAt: null });
    expect(degraded.overallStatus).toBe('healthy');

    const anonymous = makeService();
    await expect(anonymous.service.getDashboard({ sub: 'x' } as any)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
