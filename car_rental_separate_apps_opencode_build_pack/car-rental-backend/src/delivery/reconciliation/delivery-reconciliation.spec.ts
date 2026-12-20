import 'reflect-metadata';
import { buildCodVarianceReport } from '../cod/cod.rules';
import { reconcilePayoutBatchData } from '../finance/rider-finance.rules';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { DeliveryReconciliationService } from './delivery-reconciliation.service';
import {
  OUTBOX_REPLAY_DEFAULT_COOLDOWN_MINUTES,
  outboxReplayCutoff,
  resolveOutboxReplayPolicy,
  summarizeCodVarianceReport,
  summarizePayoutReconciliations,
} from './reconciliation.rules';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const COMPANY_IDS = ['comp_a', 'comp_b'];

function payoutFixture(companyId: string, riderSuffix = '1') {
  const payoutId = `rpay_${companyId}_${riderSuffix}`;
  const riderId = `rider_${companyId}_${riderSuffix}`;
  const batch = {
    payoutId,
    status: 'pending',
    totalAmount: 100,
    riderCount: 1,
    periodFrom: new Date('2026-12-01T00:00:00.000Z'),
    periodTo: new Date('2026-12-31T23:59:59.000Z'),
    items: [
      {
        payoutId: `rpi_${companyId}_${riderSuffix}`,
        itemId: `rpi_${companyId}_${riderSuffix}`,
        riderId,
        amount: 100,
        status: 'pending',
        ledgerEntryId: `rle_${companyId}_${riderSuffix}`,
        balanceAfter: 0,
      },
    ],
  };
  const entries = [
    {
      entryId: `rle_${companyId}_${riderSuffix}`,
      riderId,
      type: 'payout',
      referenceType: 'payout_batch',
      referenceId: payoutId,
      amount: -100,
      balanceAfter: 0,
    },
    {
      entryId: `rle_${companyId}_${riderSuffix}_earn`,
      riderId,
      type: 'job_earning',
      referenceType: 'job',
      referenceId: `job_${companyId}`,
      amount: 100,
      balanceAfter: 100,
    },
  ];
  return { batch, entries, riderBalances: { [riderId]: 0 } };
}

function codFixture(companyId: string) {
  const collections = [
    {
      collectionId: `codcol_${companyId}_1`,
      companyId,
      jobId: `job_${companyId}_1`,
      riderId: `rider_${companyId}`,
      status: 'remitted',
      amountDue: 245.5,
      amountCollected: 245.5,
      variance: 0,
      mismatch: false,
      collectedAt: new Date('2026-12-19T09:00:00.000Z'),
      remittedAt: new Date('2026-12-19T11:00:00.000Z'),
    },
    {
      collectionId: `codcol_${companyId}_2`,
      companyId,
      jobId: `job_${companyId}_2`,
      riderId: `rider_${companyId}`,
      status: 'pending',
      amountDue: 120,
      amountCollected: 0,
      variance: 0,
      mismatch: false,
    },
  ];
  const remittances = [
    {
      remittanceId: `codrem_${companyId}_1`,
      companyId,
      riderId: `rider_${companyId}`,
      periodFrom: new Date('2026-12-19T00:00:00.000Z'),
      periodTo: new Date('2026-12-19T23:59:59.000Z'),
      amount: 245.5,
      expectedAmount: 245.5,
      variance: 0,
      collectionCount: 1,
      method: 'bank',
      remittanceRef: `REF-${companyId}-1`,
      status: 'matched',
    },
  ];
  const report = buildCodVarianceReport({ companyId, collections, remittances, generatedAt: NOW });
  return { ...report, collections, remittances };
}

function makeService(overrides: Record<string, any> = {}) {
  const metrics = new DeliveryMetricsService();
  const audit = { write: jest.fn(async () => undefined) };
  const defaults = {
    outbox: {
      deadCompanyIds: jest.fn(async () => COMPANY_IDS),
      replayDeadBefore: jest.fn(async (companyId: string) => ({
        replayed: companyId === 'comp_a' ? 2 : 1,
        scanned: companyId === 'comp_a' ? 2 : 1,
      })),
    },
    payouts: {
      reconcileAll: jest.fn(async (user: any) => {
        if (user.companyId === 'comp_a') {
          const fixture = payoutFixture('comp_a');
          return [
            reconcilePayoutBatchData({
              batch: fixture.batch,
              entries: fixture.entries,
              riderBalances: fixture.riderBalances,
              now: NOW,
            }),
          ];
        }
        return [];
      }),
    },
    cod: {
      getVarianceReport: jest.fn(async (user: any) => codFixture(user.companyId)),
    },
    metrics,
    audit,
  };
  const deps = { ...defaults, ...overrides };
  const service = new DeliveryReconciliationService(
    deps.outbox as any,
    deps.payouts as any,
    deps.cod as any,
    deps.metrics as any,
    deps.audit as any,
    undefined,
  );
  return { service, metrics, audit, ...deps };
}

describe('delivery reconciliation rules (Chunk 7.6)', () => {
  it('resolves clamped outbox replay policy and cooldown cutoff', () => {
    expect(resolveOutboxReplayPolicy({})).toEqual({ cooldownMinutes: 30, limit: 25 });
    expect(resolveOutboxReplayPolicy({ DELIVERY_OUTBOX_REPLAY_COOLDOWN_MINUTES: '1', DELIVERY_OUTBOX_REPLAY_LIMIT: '0' })).toEqual({
      cooldownMinutes: 5,
      limit: 1,
    });
    expect(resolveOutboxReplayPolicy({ DELIVERY_OUTBOX_REPLAY_COOLDOWN_MINUTES: '99999', DELIVERY_OUTBOX_REPLAY_LIMIT: '500' })).toEqual({
      cooldownMinutes: 1440,
      limit: 100,
    });
    expect(resolveOutboxReplayPolicy({ DELIVERY_OUTBOX_REPLAY_COOLDOWN_MINUTES: 'nope' }).cooldownMinutes).toBe(
      OUTBOX_REPLAY_DEFAULT_COOLDOWN_MINUTES,
    );
    const cutoff = outboxReplayCutoff(NOW, { cooldownMinutes: 30, limit: 25 });
    expect(cutoff.toISOString()).toBe('2026-12-20T09:30:00.000Z');
  });

  it('summarizes zero-mismatch payout and COD fixtures deterministically', () => {
    const payoutRows = COMPANY_IDS.map((companyId) => {
      const fixture = payoutFixture(companyId);
      return reconcilePayoutBatchData({
        batch: fixture.batch,
        entries: fixture.entries,
        riderBalances: fixture.riderBalances,
        now: NOW,
      });
    });
    expect(summarizePayoutReconciliations(payoutRows, NOW)).toMatchObject({
      batches: 2,
      mismatchBatches: 0,
      matchedBatches: 2,
      mismatchCount: 0,
      checkedAt: NOW.toISOString(),
    });

    const report = codFixture('comp_a');
    expect(summarizeCodVarianceReport(report, NOW)).toMatchObject({
      collectionsChecked: 2,
      remittancesChecked: 1,
      collectionMismatches: 0,
      remittanceMismatches: 0,
      mismatchCount: 0,
      amountCollected: 245.5,
      remittedAmount: 245.5,
      unremittedAmount: 0,
    });

    // Sanity check: a tampered ledger/COD fixture is detected, not masked.
    const tamperedPayout = payoutFixture('comp_a');
    const badPayout = reconcilePayoutBatchData({
      batch: { ...tamperedPayout.batch, totalAmount: 110 },
      entries: tamperedPayout.entries.map((entry) =>
        entry.type === 'payout' ? { ...entry, amount: -90 } : entry,
      ),
      riderBalances: { rider_comp_a_1: 10 },
      now: NOW,
    });
    expect(summarizePayoutReconciliations([badPayout], NOW).mismatchCount).toBeGreaterThan(0);

    const badReport = buildCodVarianceReport({
      companyId: 'comp_a',
      collections: [
        {
          collectionId: 'codcol_bad',
          companyId: 'comp_a',
          jobId: 'job_bad',
          riderId: 'rider_comp_a',
          status: 'collected',
          amountDue: 100,
          amountCollected: 90,
          variance: -10,
          mismatch: true,
        },
      ],
      remittances: [
        {
          remittanceId: 'codrem_bad',
          companyId: 'comp_a',
          riderId: 'rider_comp_a',
          amount: 80,
          expectedAmount: 90,
          variance: -10,
          status: 'variance',
        },
      ],
      generatedAt: NOW,
    });
    const badSummary = summarizeCodVarianceReport(
      {
        ...badReport,
        remittances: [
          {
            remittanceId: 'codrem_bad',
            riderId: 'rider_comp_a',
            amount: 80,
            expectedAmount: 90,
            variance: -10,
            status: 'variance',
          },
        ],
      },
      NOW,
    );
    expect(badSummary.collectionMismatches).toBe(1);
    expect(badSummary.remittanceMismatches).toBe(1);
    expect(badSummary.mismatchCount).toBe(2);
  });
});

describe('DeliveryReconciliationService jobs (Chunk 7.6)', () => {
  it('replays cooldown-eligible dead outbox rows for every tenant and audits per tenant', async () => {
    const h = makeService();
    const env: NodeJS.ProcessEnv = {
      DELIVERY_OUTBOX_REPLAY_COOLDOWN_MINUTES: '15',
      DELIVERY_OUTBOX_REPLAY_LIMIT: '7',
    };
    const summary = await h.service.runOutboxReplay({ now: NOW, env });
    expect(summary).toMatchObject({
      job: 'delivery-outbox-replay',
      cooldownMinutes: 15,
      limitPerCompany: 7,
      companies: 2,
      replayed: 3,
      errors: 0,
      cutoff: '2026-12-20T09:45:00.000Z',
      checkedAt: NOW.toISOString(),
    });
    expect(h.outbox.deadCompanyIds).toHaveBeenCalledWith(new Date('2026-12-20T09:45:00.000Z'));
    expect(h.outbox.replayDeadBefore).toHaveBeenCalledWith(
      'comp_a',
      new Date('2026-12-20T09:45:00.000Z'),
      7,
    );
    expect(h.outbox.replayDeadBefore).toHaveBeenCalledWith(
      'comp_b',
      new Date('2026-12-20T09:45:00.000Z'),
      7,
    );
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        action: 'delivery.outbox.replay_job',
        after: expect.objectContaining({ replayed: 2 }),
      }),
    );
    expect(h.metrics.counter('delivery_reconciliation_runs_total', { job: 'outbox', result: 'recovered' })).toBe(1);
  });

  it('isolates a failing tenant during outbox replay and continues remaining tenants', async () => {
    const replayDeadBefore = jest
      .fn()
      .mockRejectedValueOnce(new Error('mongo busy'))
      .mockResolvedValueOnce({ replayed: 1, scanned: 1 });
    const h = makeService({
      outbox: { deadCompanyIds: jest.fn(async () => COMPANY_IDS), replayDeadBefore },
    });
    const summary = await h.service.runOutboxReplay({ now: NOW, env: {} });
    expect(summary).toMatchObject({ companies: 2, replayed: 1, errors: 1 });
    expect(replayDeadBefore).toHaveBeenCalledTimes(2);
    expect(h.metrics.counter('delivery_reconciliation_runs_total', { job: 'outbox', result: 'error' })).toBe(1);
  });

  it('reconciles payout batches per tenant with zero mismatches on clean fixtures', async () => {
    const reconcileAll = jest.fn(async (user: any, query: any) => {
      if (query.page > 1) return [];
      if (user.companyId === 'comp_a') {
        const p1 = payoutFixture('comp_a', '1');
        const p2 = payoutFixture('comp_a', '2');
        return [p1, p2].map((fixture) =>
          reconcilePayoutBatchData({
            batch: fixture.batch,
            entries: fixture.entries,
            riderBalances: fixture.riderBalances,
            now: NOW,
          }),
        );
      }
      const fixture = payoutFixture('comp_b');
      return [
        reconcilePayoutBatchData({
          batch: fixture.batch,
          entries: fixture.entries,
          riderBalances: fixture.riderBalances,
          now: NOW,
        }),
      ];
    });
    const h = makeService({ payouts: { reconcileAll } });
    const summary = await h.service.runPayoutReconciliation({
      now: NOW,
      companyIds: COMPANY_IDS,
    });
    expect(summary).toMatchObject({
      job: 'delivery-payout-reconcile',
      companies: 2,
      batches: 3,
      mismatchBatches: 0,
      matchedBatches: 3,
      mismatchCount: 0,
      errors: 0,
      checkedAt: NOW.toISOString(),
    });
    expect(reconcileAll).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'comp_a', sub: 'scheduler' }),
      { page: 1, limit: 100 },
    );
    expect(reconcileAll).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: 'comp_b', sub: 'scheduler' }),
      { page: 1, limit: 100 },
    );
    expect(h.audit.write).not.toHaveBeenCalled();
    expect(h.metrics.counter('delivery_reconciliation_runs_total', { job: 'payout', result: 'ok' })).toBe(1);
    expect(h.metrics.counter('delivery_reconciliation_mismatches_total', { domain: 'payout' })).toBe(0);
  });

  it('paginates payout reconciliation and reports mismatches only for the affected tenant', async () => {
    const reconcileAll = jest.fn(async (user: any, query: any) => {
      if (user.companyId !== 'comp_a') return [];
      if (query.page === 1) {
        return [
          { batchId: 'b1', balanced: true, mismatchCount: 0 },
          { batchId: 'b2', balanced: true, mismatchCount: 0 },
        ];
      }
      if (query.page === 2) {
        const fixture = payoutFixture('comp_a');
        return [
          reconcilePayoutBatchData({
            batch: { ...fixture.batch, totalAmount: 110 },
            entries: fixture.entries,
            riderBalances: { rider_comp_a_1: 5 },
            now: NOW,
          }),
        ];
      }
      return [];
    });
    const h = makeService({ payouts: { reconcileAll } });
    const summary = await h.service.runPayoutReconciliation({
      now: NOW,
      companyIds: ['comp_a', 'comp_b'],
      pageLimit: 2,
    });
    expect(summary).toMatchObject({
      companies: 2,
      batches: 3,
      mismatchBatches: 1,
      matchedBatches: 2,
      errors: 0,
    });
    expect(summary.mismatchCount).toBeGreaterThan(0);
    expect(reconcileAll).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'comp_a' }), {
      page: 2,
      limit: 2,
    });
    expect(reconcileAll).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'comp_b' }), {
      page: 1,
      limit: 2,
    });
    expect(h.audit.write).toHaveBeenCalledTimes(1);
    expect(h.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        action: 'delivery.payout.reconcile_mismatch',
      }),
    );
    expect(h.metrics.counter('delivery_reconciliation_runs_total', { job: 'payout', result: 'mismatch' })).toBe(1);
    expect(h.metrics.counter('delivery_reconciliation_mismatches_total', { domain: 'payout' })).toBe(
      summary.mismatchCount,
    );
  });

  it('skips COD reconciliation when COD is disabled (D7 default) without querying reports', async () => {
    const h = makeService();
    const summary = await h.service.runCodReconciliation({
      now: NOW,
      env: { NODE_ENV: 'test' },
      companyIds: COMPANY_IDS,
    });
    expect(summary).toMatchObject({
      job: 'delivery-cod-reconcile',
      enabled: false,
      skipped: true,
      companies: 0,
      mismatchCount: 0,
      errors: 0,
    });
    expect(h.cod.getVarianceReport).not.toHaveBeenCalled();
    expect(h.metrics.counter('delivery_reconciliation_runs_total', { job: 'cod', result: 'skipped' })).toBe(1);
  });

  it('reconciles COD fixtures with zero mismatches when enabled and isolates tenant errors', async () => {
    const getVarianceReport = jest.fn(async (user: any) => {
      if (user.companyId === 'comp_a') return codFixture('comp_a');
      if (user.companyId === 'comp_b') return codFixture('comp_b');
      throw new Error('tenant db error');
    });
    const h = makeService({ cod: { getVarianceReport } });
    const env: NodeJS.ProcessEnv = { NODE_ENV: 'test', DELIVERY_COD_ENABLED: 'true' };
    const summary = await h.service.runCodReconciliation({
      now: NOW,
      env,
      companyIds: ['comp_a', 'comp_b', 'comp_broken'],
    });
    expect(summary).toMatchObject({
      job: 'delivery-cod-reconcile',
      enabled: true,
      skipped: false,
      companies: 3,
      collectionsChecked: 4,
      remittancesChecked: 2,
      collectionMismatches: 0,
      remittanceMismatches: 0,
      mismatchCount: 0,
      amountCollected: 491,
      remittedAmount: 491,
      unremittedAmount: 0,
      errors: 1,
      checkedAt: NOW.toISOString(),
    });
    expect(h.metrics.counter('delivery_reconciliation_runs_total', { job: 'cod', result: 'error' })).toBe(1);
    expect(h.audit.write).not.toHaveBeenCalled();

    // Tampered remittance variance raises mismatch counters/audit.
    const bad = makeService({
      cod: {
        getVarianceReport: jest.fn(async () => {
          const base = codFixture('comp_a');
          const badRemit = { ...base.remittances[0], amount: 200, variance: -45.5, status: 'variance' };
          const report = buildCodVarianceReport({
            companyId: 'comp_a',
            collections: base.collections,
            remittances: [badRemit],
            generatedAt: NOW,
          });
          return { ...report, collections: base.collections, remittances: [badRemit] };
        }),
      },
    });
    const mismatchSummary = await bad.service.runCodReconciliation({
      now: NOW,
      env,
      companyIds: ['comp_a'],
    });
    expect(mismatchSummary).toMatchObject({
      remittanceMismatches: 1,
      mismatchCount: 1,
      errors: 0,
    });
    expect(bad.audit.write).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'comp_a',
        action: 'delivery.cod.reconcile_mismatch',
      }),
    );
    expect(bad.metrics.counter('delivery_reconciliation_runs_total', { job: 'cod', result: 'mismatch' })).toBe(1);
  });

  it('registers all reconciliation jobs in the shared maintenance registry', () => {
    // Keep the wiring contract close to the job implementations.
    const { MAINTENANCE_JOBS, MAINTENANCE_JOB_NAMES } = require('../../common/scheduler/maintenance-jobs');
    for (const name of ['delivery-outbox-replay', 'delivery-payout-reconcile', 'delivery-cod-reconcile']) {
      expect(MAINTENANCE_JOB_NAMES).toContain(name);
      expect(MAINTENANCE_JOBS.find((job: any) => job.name === name)?.every).toBeGreaterThan(0);
    }
  });
});
