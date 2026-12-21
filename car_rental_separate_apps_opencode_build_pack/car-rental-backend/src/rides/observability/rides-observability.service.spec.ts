import { matchesFilter } from '../rides/ride-test.models';
import { RidesMetricsService } from './rides-metrics.service';
import { RidesObservabilityService } from './rides-observability.service';

const NOW = new Date('2026-12-21T10:00:00.000Z');

function sortValue(value: any): any {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const parsed = new Date(value).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return value;
}

function sortRows(rows: any[], spec: Record<string, any> | undefined): any[] {
  if (!spec) return rows;
  const [field, dir] = Object.entries(spec)[0] ?? [];
  if (!field) return rows;
  return [...rows].sort((a, b) => {
    const av = sortValue(a?.[field]);
    const bv = sortValue(b?.[field]);
    if (av === bv) return 0;
    if (av === undefined || av === null) return 1;
    if (bv === undefined || bv === null) return -1;
    return (av > bv ? 1 : -1) * (Number(dir) < 0 ? -1 : 1);
  });
}

class FakeCollection {
  rows: any[];
  countCalls = 0;
  findCalls = 0;

  constructor(rows: any[] = []) {
    this.rows = rows;
  }

  async countDocuments(filter: Record<string, any> = {}): Promise<number> {
    this.countCalls += 1;
    return this.rows.filter((row) => matchesFilter(row, filter)).length;
  }

  find(filter: Record<string, any> = {}) {
    this.findCalls += 1;
    let result = this.rows.filter((row) => matchesFilter(row, filter));
    const query: any = {
      sort: (spec: Record<string, any>) => {
        result = sortRows(result, spec);
        return query;
      },
      limit: (count: number) => {
        result = result.slice(0, Math.max(0, Number(count) || 0));
        return query;
      },
      toArray: async () => result.map((row) => ({ ...row })),
      then: (resolve: any, reject: any) => Promise.resolve(result).then(resolve, reject),
    };
    return query;
  }

  async findOne(filter: Record<string, any> = {}, options: Record<string, any> = {}) {
    const matches = sortRows(
      this.rows.filter((row) => matchesFilter(row, filter)),
      options?.sort,
    );
    return matches[0] ? { ...matches[0] } : null;
  }
}

function fakeConnection(seed: Record<string, any[]> = {}) {
  const collections = new Map<string, FakeCollection>();
  const collection = (name: string) => {
    if (!collections.has(name)) collections.set(name, new FakeCollection(seed[name] ?? []));
    return collections.get(name)!;
  };
  const db = { collection };
  return {
    connection: { db } as any,
    collection,
    collections,
  };
}

function seedData() {
  const inside = new Date('2026-12-21T09:50:00.000Z');
  const makeTime = (seconds: number) => new Date(inside.getTime() + seconds * 1000);
  const rides = [
    {
      rideId: 'rd_1',
      companyId: 'comp_a',
      status: 'completed',
      createdAt: inside,
      assignedAt: makeTime(30),
      completedAt: makeTime(500),
      paymentStatus: 'pending',
    },
    {
      rideId: 'rd_2',
      companyId: 'comp_a',
      status: 'driver_assigned',
      createdAt: makeTime(10),
      assignedAt: makeTime(40),
      paymentStatus: 'pending',
    },
    {
      rideId: 'rd_3',
      companyId: 'comp_a',
      status: 'cancelled_by_customer',
      createdAt: makeTime(20),
      assignedAt: makeTime(70),
      cancelledAt: makeTime(90),
      paymentStatus: 'pending',
    },
    {
      rideId: 'rd_4',
      companyId: 'comp_a',
      status: 'searching_driver',
      createdAt: makeTime(30),
      paymentStatus: 'pending',
    },
    {
      rideId: 'rd_old',
      companyId: 'comp_a',
      status: 'completed',
      createdAt: new Date('2026-12-21T07:00:00.000Z'),
      assignedAt: new Date('2026-12-21T07:01:00.000Z'),
      completedAt: new Date('2026-12-21T08:00:00.000Z'),
    },
    {
      rideId: 'rd_other_tenant',
      companyId: 'comp_b',
      status: 'completed',
      createdAt: inside,
      assignedAt: makeTime(30),
      completedAt: makeTime(500),
    },
  ];
  const offers = [
    { offerId: 'ro_1', companyId: 'comp_a', sentAt: inside, status: 'accepted', acceptedAt: makeTime(31) },
    { offerId: 'ro_2', companyId: 'comp_a', sentAt: inside, status: 'accepted', acceptedAt: makeTime(41) },
    { offerId: 'ro_3', companyId: 'comp_a', sentAt: inside, status: 'accepted', acceptedAt: makeTime(71) },
    { offerId: 'ro_4', companyId: 'comp_a', sentAt: inside, status: 'declined', declinedAt: makeTime(25) },
    { offerId: 'ro_5', companyId: 'comp_a', sentAt: inside, status: 'expired', expiredAt: makeTime(45) },
    { offerId: 'ro_6', companyId: 'comp_a', sentAt: inside, status: 'cancelled', cancelledAt: makeTime(72) },
  ];
  const availabilities = [
    {
      riderId: 'rider_1',
      companyId: 'comp_a',
      status: 'ONLINE',
      lastLocationAt: new Date(NOW.getTime() - 10_000),
      lastHeartbeatAt: new Date(NOW.getTime() - 10_000),
      stale: false,
      mockLocationFlagged: false,
    },
    {
      riderId: 'rider_2',
      companyId: 'comp_a',
      status: 'ONLINE',
      lastLocationAt: new Date(NOW.getTime() - 20_000),
      lastHeartbeatAt: new Date(NOW.getTime() - 20_000),
      stale: false,
      mockLocationFlagged: false,
    },
    {
      riderId: 'rider_3',
      companyId: 'comp_a',
      status: 'BUSY',
      lastLocationAt: new Date(NOW.getTime() - 5_000),
      lastHeartbeatAt: new Date(NOW.getTime() - 5_000),
      stale: true,
      mockLocationFlagged: false,
    },
    {
      riderId: 'rider_4',
      companyId: 'comp_a',
      status: 'IDLE',
      lastLocationAt: new Date(NOW.getTime() - 180_000),
      lastHeartbeatAt: new Date(NOW.getTime() - 180_000),
      stale: false,
      mockLocationFlagged: false,
    },
    {
      riderId: 'rider_offline',
      companyId: 'comp_a',
      status: 'OFFLINE',
      lastLocationAt: new Date(NOW.getTime() - 900_000),
      stale: true,
    },
  ];
  const intents = [
    { intentId: 'pi_1', companyId: 'comp_a', status: 'paid', createdAt: inside },
    { intentId: 'pi_2', companyId: 'comp_a', status: 'paid', createdAt: inside },
    { intentId: 'pi_3', companyId: 'comp_a', status: 'paid', createdAt: inside },
    { intentId: 'pi_4', companyId: 'comp_a', status: 'paid', createdAt: inside },
    { intentId: 'pi_5', companyId: 'comp_a', status: 'paid', createdAt: inside },
    { intentId: 'pi_6', companyId: 'comp_a', status: 'failed', createdAt: inside },
    { intentId: 'pi_old', companyId: 'comp_a', status: 'failed', createdAt: new Date('2026-12-21T07:00:00.000Z') },
    { intentId: 'pi_other', companyId: 'comp_b', status: 'failed', createdAt: inside },
  ];
  const webhooks = [
    {
      dedupeKey: 'rides:evt_1',
      companyId: 'comp_a',
      status: 'queued',
      receivedAt: new Date(NOW.getTime() - 120_000),
      createdAt: new Date(NOW.getTime() - 120_000),
    },
    {
      dedupeKey: 'rides:evt_2',
      companyId: 'comp_a',
      status: 'queued',
      receivedAt: new Date(NOW.getTime() - 30_000),
      createdAt: new Date(NOW.getTime() - 30_000),
    },
    {
      dedupeKey: 'rides:evt_3',
      companyId: 'comp_a',
      status: 'processed',
      receivedAt: new Date(NOW.getTime() - 600_000),
      processedAt: new Date(NOW.getTime() - 590_000),
    },
    {
      dedupeKey: 'rides:evt_dead',
      companyId: 'comp_b',
      status: 'dead',
      receivedAt: new Date(NOW.getTime() - 60_000),
    },
  ];
  return {
    rides,
    ride_offers: offers,
    rideravailability: availabilities,
    ride_payment_intents: intents,
    ride_webhook_events: webhooks,
  };
}

describe('RidesMetricsService (Phase 8.6)', () => {
  it('records sanitized counters/gauges/timings and renders Prometheus text', () => {
    const metrics = new RidesMetricsService();
    metrics.inc('rides_dispatch_offers_total', { event: 'sent' }, 2);
    metrics.inc('rides_dispatch_offers_total', { event: 'sent' }, 3);
    metrics.inc('rides_dispatch_offers_total', { event: 'accepted' }, 1);
    metrics.setGauge('rides_queue_depth', 7, { queue: 'payment-webhooks' });
    metrics.observe('rides_dispatch_time_to_assign_ms', 100);
    metrics.observe('rides_dispatch_time_to_assign_ms', 200);
    metrics.observe('rides_dispatch_time_to_assign_ms', 300);
    metrics.observe('rides_dispatch_time_to_assign_ms', 400);

    expect(metrics.counter('rides_dispatch_offers_total', { event: 'sent' })).toBe(5);
    expect(metrics.sumCounter('rides_dispatch_offers_total')).toBe(6);
    expect(metrics.sumCounter('rides_dispatch_offers_total', { event: 'accepted' })).toBe(1);
    expect(metrics.gauge('rides_queue_depth', { queue: 'payment-webhooks' })).toBe(7);
    expect(metrics.timingSummary('rides_dispatch_time_to_assign_ms')).toMatchObject({
      count: 4,
      p50Ms: 200,
      p95Ms: 400,
      maxMs: 400,
    });

    const text = metrics.renderPrometheus();
    expect(text).toContain('# TYPE rides_dispatch_offers_total counter');
    expect(text).toContain('rides_dispatch_offers_total{event="sent"} 5');
    expect(text).toContain('rides_dispatch_offers_total{event="accepted"} 1');
    expect(text).toContain('# TYPE rides_queue_depth gauge');
    expect(text).toContain('rides_queue_depth{queue="payment-webhooks"} 7');
    expect(text).toContain('rides_dispatch_time_to_assign_ms{quantile="0.95"} 400');
    expect(text).toContain('rides_dispatch_time_to_assign_ms_count 4');
    expect(text).toContain('rides_metrics_uptime_seconds');

    metrics.inc('rides_labels_test', { 'bad-key': 'a"b\\c', empty: undefined, none: null }, 1);
    const sanitized = metrics.renderPrometheus();
    expect(sanitized).toContain('rides_labels_test{bad_key="a\\"b\\\\c"} 1');

    const snapshot = metrics.snapshot();
    expect(snapshot.counters.length).toBeGreaterThanOrEqual(3);
    expect(snapshot.instance).toMatch(/^rides-pod-/);
    metrics.reset();
    expect(metrics.counter('rides_dispatch_offers_total')).toBe(0);
    expect(metrics.snapshot().counters).toEqual([]);
  });
});

describe('RidesObservabilityService (Phase 8.6)', () => {
  it('aggregates real collection reads into funnel, rates, stale GPS, payments, webhook lag and zero recon/drift/audit alerts', async () => {
    const fake = fakeConnection(seedData());
    const service = new RidesObservabilityService(fake.connection);
    const result = await service.getCompanyDashboard('comp_a', {
      now: NOW,
      env: {},
      refresh: true,
    });

    expect(result.companyId).toBe('comp_a');
    expect(result.windowMinutes).toBe(60);
    expect(result.summary.dispatch).toMatchObject({
      ridesCreated: 4,
      offersSent: 6,
      offersAccepted: 3,
      offersDeclined: 1,
      offersExpired: 1,
      offersCancelled: 1,
      ridesAssigned: 3,
      ridesCompleted: 1,
      ridesCancelled: 1,
      timeToAssignCount: 3,
      timeToAssignP95Ms: 50_000,
    });
    expect(result.summary.staleGps).toEqual({ totalRiders: 4, staleRiders: 2 });
    expect(result.summary.payment).toEqual({ attempts: 6, paid: 5, failed: 1, pending: 0 });
    expect(result.summary.webhook).toMatchObject({
      queued: 2,
      processing: 0,
      failed: 0,
      deferred: 0,
      dead: 0,
      oldestPendingAgeSec: 120,
      lastProcessedAt: new Date(NOW.getTime() - 590_000).toISOString(),
    });
    expect(result.rates).toEqual({
      matchRate: 0.75,
      acceptRate: 0.5,
      cancelRate: 0.25,
      staleGpsRate: 0.5,
      paymentSuccessRate: 0.8333,
    });
    expect(result.summary.settlement).toMatchObject({
      available: true,
      unexplainedVariancePaise: 0,
      exceptionCount: 0,
    });
    expect(result.summary.ledger).toMatchObject({
      available: true,
      riderDriftCount: 0,
      paymentDriftCount: 0,
    });
    expect(result.summary.audit).toMatchObject({ available: true, valid: true });
    // cancel/stale rates are below minSamples (4 samples < 5) so only the
    // sufficiently sampled payment/webhook signals alert here.
    expect(result.alerts.map((alert) => alert.code).sort()).toEqual([
      'payment_success_low',
      'webhook_lag_high',
    ]);
    expect(result.overallStatus).toBe('warning');
    expect(result.onCall.configured.allRequired).toBe(false);
    expect(result.slos.find((slo) => slo.key === 'dispatch_match_rate')).toMatchObject({
      status: 'unknown',
      current: 0.75,
      sampleSize: 4,
    });
    expect(result.slos.find((slo) => slo.key === 'dispatch_assign_latency_p95')).toMatchObject({
      status: 'unknown',
      current: 50_000,
      sampleSize: 3,
    });
    expect(result.slos.find((slo) => slo.key === 'webhook_lag_seconds')?.status).toBe('warning');
  });

  it('caches tenant snapshots briefly and invalidates/refreshes on request', async () => {
    const fake = fakeConnection(seedData());
    const rows = fake.collection('rides').rows;
    const service = new RidesObservabilityService(fake.connection);
    const env = { RIDES_OBS_CACHE_MS: '60000' };
    const first = await service.getCompanyDashboard('comp_a', { now: NOW, env });
    expect(first.summary.dispatch.ridesCreated).toBe(4);
    rows.push({
      rideId: 'rd_5',
      companyId: 'comp_a',
      status: 'searching_driver',
      createdAt: new Date('2026-12-21T09:55:00.000Z'),
    });
    const cached = await service.getCompanyDashboard('comp_a', { now: NOW, env });
    expect(cached.summary.dispatch.ridesCreated).toBe(4);
    const refreshed = await service.getCompanyDashboard('comp_a', {
      now: NOW,
      env,
      refresh: true,
    });
    expect(refreshed.summary.dispatch.ridesCreated).toBe(5);
    rows.push({
      rideId: 'rd_6',
      companyId: 'comp_a',
      status: 'searching_driver',
      createdAt: new Date('2026-12-21T09:56:00.000Z'),
    });
    service.invalidate('comp_a');
    const afterInvalidate = await service.getCompanyDashboard('comp_a', { now: NOW, env });
    expect(afterInvalidate.summary.dispatch.ridesCreated).toBe(6);
  });

  it('uses injected reconciliation/audit services when present and flags critical drift/variance/audit failure', async () => {
    const fake = fakeConnection({});
    const settlement = {
      buildDailyReport: jest.fn(async () => ({
        date: '2026-12-21',
        unexplainedVariancePaise: 250,
        exceptions: [{ code: 'PROVIDER_AMOUNT_VARIANCE' }],
      })),
    };
    const ledger = {
      reconcileAll: jest.fn(async () => ({ checkedRiders: 10, driftCount: 1 })),
    };
    const payments = {
      reconcileAll: jest.fn(async () => ({ checkedRides: 12, driftCount: 2 })),
    };
    const audit = {
      verifyChainComplete: jest.fn(async () => ({
        valid: false,
        checked: 30,
        brokenAt: 'row_7',
        reason: 'content-hash',
      })),
    };
    const service = new RidesObservabilityService(
      fake.connection,
      audit as any,
      ledger as any,
      settlement as any,
      payments as any,
    );
    const result = await service.getCompanyDashboard('comp_a', { now: NOW, env: {}, refresh: true });
    expect(settlement.buildDailyReport).toHaveBeenCalledWith('comp_a', undefined, { now: NOW });
    expect(ledger.reconcileAll).toHaveBeenCalledWith({ companyId: 'comp_a', now: NOW });
    expect(payments.reconcileAll).toHaveBeenCalledWith({ companyId: 'comp_a', now: NOW });
    expect(audit.verifyChainComplete).toHaveBeenCalledWith('comp_a');
    expect(result.summary.settlement).toMatchObject({
      available: true,
      unexplainedVariancePaise: 250,
      exceptionCount: 1,
      date: '2026-12-21',
    });
    expect(result.summary.ledger).toMatchObject({
      available: true,
      riderDriftCount: 1,
      paymentDriftCount: 2,
      checkedRiders: 10,
      checkedPayments: 12,
    });
    expect(result.summary.audit).toMatchObject({
      available: true,
      valid: false,
      checked: 30,
      reason: 'content-hash:row_7',
    });
    expect(result.alerts.map((alert) => alert.code)).toEqual(
      expect.arrayContaining([
        'settlement_variance_detected',
        'ledger_drift_detected',
        'audit_chain_invalid',
      ]),
    );
    expect(result.overallStatus).toBe('critical');
  });

  it('degrades honestly when the database connection or reconciliation reads are unavailable', async () => {
    const withoutDb = new RidesObservabilityService(undefined);
    const result = await withoutDb.getCompanyDashboard('comp_a', { now: NOW, env: {}, refresh: true });
    expect(result.summary.dispatch.ridesCreated).toBe(0);
    expect(result.alerts.map((alert) => alert.code).sort()).toEqual([
      'audit_chain_unavailable',
      'ledger_reconciliation_unavailable',
      'settlement_reconciliation_unavailable',
    ]);
    expect(result.overallStatus).toBe('warning');

    const fake = fakeConnection({});
    const service = new RidesObservabilityService(
      fake.connection,
      undefined,
      undefined,
      {
        buildDailyReport: jest.fn(async () => {
          throw new Error('settlement rows unavailable');
        }),
      } as any,
      undefined,
    );
    const degraded = await service.getCompanyDashboard('comp_a', { now: NOW, env: {}, refresh: true });
    expect(degraded.summary.settlement).toMatchObject({
      available: false,
      error: 'settlement rows unavailable',
    });
    expect(degraded.alerts.map((alert) => alert.code)).toContain(
      'settlement_reconciliation_unavailable',
    );
  });
});
