import {
  RIDES_OBSERVABILITY_RUNBOOKS,
  RIDES_OBSERVABILITY_RUNBOOKS_BY_ID,
  RIDES_ONCALL_RUNBOOK_ID,
  evaluateRidesObservability,
  resolveRidesObservabilityPolicy,
  resolveRidesOnCallPolicy,
  type RidesObservabilityInput,
} from './rides-observability.rules';

const NOW = new Date('2026-12-21T10:00:00.000Z');

function healthyInput(overrides: Partial<RidesObservabilityInput> = {}): RidesObservabilityInput {
  return {
    generatedAt: NOW.toISOString(),
    companyId: 'comp_a',
    dispatch: {
      ridesCreated: 100,
      offersSent: 200,
      offersAccepted: 100,
      offersDeclined: 40,
      offersExpired: 30,
      offersCancelled: 30,
      ridesAssigned: 90,
      ridesCompleted: 80,
      ridesCancelled: 10,
      timeToAssignP95Ms: 20_000,
      timeToAssignCount: 20,
    },
    staleGps: { totalRiders: 100, staleRiders: 5 },
    payment: { attempts: 100, paid: 98, failed: 1, pending: 1 },
    webhook: {
      queued: 0,
      processing: 0,
      failed: 0,
      deferred: 0,
      dead: 0,
      oldestPendingAgeSec: null,
      lastProcessedAt: NOW.toISOString(),
    },
    settlement: { available: true, unexplainedVariancePaise: 0, exceptionCount: 0, date: '2026-12-21' },
    ledger: {
      available: true,
      riderDriftCount: 0,
      paymentDriftCount: 0,
      checkedRiders: 50,
      checkedPayments: 40,
    },
    audit: {
      available: true,
      valid: true,
      checked: 500,
      checkedAt: NOW.toISOString(),
    },
    ...overrides,
  };
}

function alertCodes(input: Partial<RidesObservabilityInput>, env: Record<string, string> = {}) {
  return evaluateRidesObservability(healthyInput(input), { now: NOW, env }).alerts.map(
    (alert) => alert.code,
  );
}

describe('rides observability rules (Phase 8.6)', () => {
  it('resolves defaults/clamps for SLO, window, cache and on-call references without fabricating contacts', () => {
    const policy = resolveRidesObservabilityPolicy({});
    expect(policy).toMatchObject({
      windowMinutes: 60,
      minSamples: 5,
      matchRateWarn: 0.75,
      matchRateCritical: 0.5,
      acceptRateWarn: 0.25,
      acceptRateCritical: 0.1,
      cancelRateWarn: 0.2,
      cancelRateCritical: 0.35,
      staleGpsRateWarn: 0.25,
      staleGpsRateCritical: 0.5,
      paymentSuccessWarn: 0.9,
      paymentSuccessCritical: 0.75,
      assignP95WarnMs: 90_000,
      assignP95CriticalMs: 180_000,
      webhookLagWarnSec: 60,
      webhookLagCriticalSec: 300,
      webhookDeadMax: 0,
      webhookBacklogWarn: 100,
      settlementVarianceMaxPaise: 0,
      ledgerDriftMax: 0,
      auditChainRequired: true,
      cacheMs: 15_000,
    });
    const clamped = resolveRidesObservabilityPolicy({
      RIDES_OBS_WINDOW_MINUTES: '1',
      RIDES_OBS_MIN_SAMPLES: '99999',
      RIDES_SLO_MATCH_RATE: '0.9',
      RIDES_OBS_MATCH_RATE_CRITICAL: '0.95',
      RIDES_SLO_ACCEPT_RATE: '0.5',
      RIDES_OBS_ACCEPT_RATE_CRITICAL: '0.8',
      RIDES_SLO_CANCEL_RATE_WARN: '0.9',
      RIDES_SLO_CANCEL_RATE_CRITICAL: '0.2',
      RIDES_SLO_STALE_GPS_RATE_WARN: '-1',
      RIDES_OBS_STALE_GPS_RATE_CRITICAL: '5',
      RIDES_OBS_WEBHOOK_BACKLOG_WARN: '0',
      RIDES_OBS_CACHE_MS: '9999999',
      RIDES_OBS_AUDIT_CHAIN_REQUIRED: 'false',
    });
    expect(clamped).toMatchObject({
      windowMinutes: 5,
      minSamples: 1_000,
      matchRateWarn: 0.9,
      matchRateCritical: 0.9,
      acceptRateWarn: 0.5,
      acceptRateCritical: 0.5,
      cancelRateWarn: 0.2,
      cancelRateCritical: 0.2,
      staleGpsRateWarn: 0,
      staleGpsRateCritical: 1,
      webhookBacklogWarn: 1,
      cacheMs: 300_000,
      auditChainRequired: false,
    });
    expect(resolveRidesObservabilityPolicy({ RIDES_OBS_WINDOW_MINUTES: '99999' }).windowMinutes).toBe(1_440);
    expect(
      resolveRidesObservabilityPolicy({ RIDES_SLO_CANCEL_RATE_WARN: '0.4' }).cancelRateWarn,
    ).toBe(0.35);

    const unconfigured = resolveRidesOnCallPolicy({});
    expect(unconfigured).toMatchObject({
      primaryRef: null,
      secondaryRef: null,
      incidentCommanderRef: null,
      pagingProviderRef: null,
      ackTargetMin: 5,
      escalationMin: 10,
      criticalPagesImmediately: true,
      warningTicketOnly: true,
      runbookId: RIDES_ONCALL_RUNBOOK_ID,
      configured: {
        primary: false,
        secondary: false,
        incidentCommander: false,
        pagingProvider: false,
        allRequired: false,
      },
    });
    const configured = resolveRidesOnCallPolicy({
      RIDES_ONCALL_PRIMARY_REF: 'pager:primary-rota',
      RIDES_ONCALL_SECONDARY_REF: 'pager:secondary-rota',
      RIDES_ONCALL_INCIDENT_COMMANDER_REF: 'pager:incident-commander',
      RIDES_ONCALL_PAGING_PROVIDER_REF: 'paging-provider-ref',
      RIDES_ONCALL_ACK_TARGET_MIN: '99',
      RIDES_ONCALL_ESCALATION_MIN: '15',
    });
    expect(configured).toMatchObject({
      primaryRef: 'pager:primary-rota',
      ackTargetMin: 15,
      escalationMin: 15,
      configured: {
        primary: true,
        secondary: true,
        incidentCommander: true,
        pagingProvider: true,
        allRequired: true,
      },
    });
  });

  it('publishes runbooks covering every requested metric domain and on-call escalation', () => {
    const ids = RIDES_OBSERVABILITY_RUNBOOKS.map((runbook) => runbook.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'dispatch-funnel',
        'match-rate-low',
        'accept-rate-low',
        'cancel-rate-high',
        'stale-gps',
        'payment-success-low',
        'webhook-lag',
        'settlement-variance',
        'ledger-drift',
        'audit-chain',
        RIDES_ONCALL_RUNBOOK_ID,
      ]),
    );
    for (const runbook of RIDES_OBSERVABILITY_RUNBOOKS) {
      expect(runbook.title.length).toBeGreaterThan(4);
      expect(runbook.summary.length).toBeGreaterThan(10);
      expect(runbook.steps.length).toBeGreaterThanOrEqual(3);
      expect(RIDES_OBSERVABILITY_RUNBOOKS_BY_ID[runbook.id]).toBe(runbook);
    }
    const oncall = RIDES_OBSERVABILITY_RUNBOOKS_BY_ID[RIDES_ONCALL_RUNBOOK_ID];
    expect(oncall.steps.join(' ')).toMatch(/primary on-call/i);
    expect(oncall.steps.join(' ')).toMatch(/secondary on-call/i);
    expect(oncall.steps.join(' ')).toMatch(/incident commander/i);
  });

  it('evaluates a healthy tenant snapshot to all-green SLOs without alerts', () => {
    const result = evaluateRidesObservability(healthyInput(), { now: NOW, env: {} });
    expect(result.overallStatus).toBe('healthy');
    expect(result.alerts).toEqual([]);
    expect(result.rates).toEqual({
      matchRate: 0.9,
      acceptRate: 0.5,
      cancelRate: 0.1,
      staleGpsRate: 0.05,
      paymentSuccessRate: 0.98,
    });
    expect(result.slos).toHaveLength(11);
    expect(result.slos.every((slo) => slo.status === 'healthy' && slo.ok)).toBe(true);
    expect(result.slos.map((slo) => slo.key)).toEqual([
      'dispatch_match_rate',
      'offer_accept_rate',
      'ride_cancel_rate',
      'stale_gps_rate',
      'payment_success_rate',
      'dispatch_assign_latency_p95',
      'webhook_lag_seconds',
      'webhook_dead_letters_zero',
      'settlement_variance_zero',
      'ledger_drift_zero',
      'audit_chain_valid',
    ]);
    expect(result.runbooks).toHaveLength(RIDES_OBSERVABILITY_RUNBOOKS.length);
    expect(result.onCall.configured.allRequired).toBe(false);
  });

  it('suppresses rate alerts below minSamples and fires warning/critical thresholds above it', () => {
    expect(
      alertCodes({
        dispatch: {
          ...healthyInput().dispatch,
          ridesCreated: 3,
          ridesAssigned: 0,
          offersSent: 2,
          offersAccepted: 0,
        },
        staleGps: { totalRiders: 2, staleRiders: 2 },
        payment: { attempts: 2, paid: 0, failed: 2, pending: 0 },
      }),
    ).toEqual([]);

    expect(
      alertCodes({
        dispatch: { ...healthyInput().dispatch, ridesCreated: 20, ridesAssigned: 12 },
      }),
    ).toContain('match_rate_low');
    const matchCritical = evaluateRidesObservability(
      healthyInput({
        dispatch: { ...healthyInput().dispatch, ridesCreated: 20, ridesAssigned: 4 },
      }),
      { now: NOW },
    );
    expect(matchCritical.alerts.find((a) => a.code === 'match_rate_low')).toMatchObject({
      severity: 'critical',
      runbookId: 'match-rate-low',
    });
    expect(
      alertCodes({
        dispatch: { ...healthyInput().dispatch, offersSent: 20, offersAccepted: 3 },
      }),
    ).toContain('accept_rate_low');
    expect(
      alertCodes({
        dispatch: { ...healthyInput().dispatch, offersSent: 20, offersAccepted: 0 },
      }),
    ).toContain('accept_rate_low');
    expect(
      alertCodes({
        dispatch: { ...healthyInput().dispatch, ridesCreated: 20, ridesCancelled: 5 },
      }),
    ).toContain('cancel_rate_high');
    expect(
      alertCodes({
        dispatch: { ...healthyInput().dispatch, ridesCreated: 20, ridesCancelled: 9 },
      }),
    ).toContain('cancel_rate_high');
    expect(
      alertCodes({
        staleGps: { totalRiders: 20, staleRiders: 7 },
      }),
    ).toContain('stale_gps_rate_high');
    expect(
      alertCodes({
        staleGps: { totalRiders: 20, staleRiders: 12 },
      }),
    ).toContain('stale_gps_rate_high');
    expect(
      alertCodes({
        payment: { attempts: 20, paid: 17, failed: 2, pending: 1 },
      }),
    ).toContain('payment_success_low');
    expect(
      alertCodes({
        payment: { attempts: 20, paid: 10, failed: 8, pending: 2 },
      }),
    ).toContain('payment_success_low');
    expect(
      alertCodes({
        dispatch: {
          ...healthyInput().dispatch,
          timeToAssignP95Ms: 120_000,
          timeToAssignCount: 20,
        },
      }),
    ).toContain('assignment_p95_high');
    expect(
      alertCodes({
        dispatch: {
          ...healthyInput().dispatch,
          timeToAssignP95Ms: 200_000,
          timeToAssignCount: 20,
        },
      }),
    ).toContain('assignment_p95_high');
  });

  it('fires webhook lag/backlog/DLQ, settlement variance, ledger drift, audit chain and unavailable alerts', () => {
    expect(
      alertCodes({
        webhook: {
          queued: 3,
          processing: 1,
          failed: 0,
          deferred: 0,
          dead: 0,
          oldestPendingAgeSec: 120,
        },
      }),
    ).toEqual(expect.arrayContaining(['webhook_lag_high']));
    const webhookCritical = evaluateRidesObservability(
      healthyInput({
        webhook: {
          queued: 100,
          processing: 1,
          failed: 5,
          deferred: 0,
          dead: 2,
          oldestPendingAgeSec: 600,
        },
      }),
      { now: NOW },
    );
    expect(webhookCritical.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'webhook_lag_high', severity: 'critical', runbookId: 'webhook-lag' }),
        expect.objectContaining({ code: 'webhook_dlq_nonzero', severity: 'critical' }),
        expect.objectContaining({ code: 'webhook_backlog_high', severity: 'warning' }),
      ]),
    );
    expect(webhookCritical.overallStatus).toBe('critical');

    const recon = evaluateRidesObservability(
      healthyInput({
        settlement: { available: true, unexplainedVariancePaise: 250, exceptionCount: 2 },
        ledger: {
          available: true,
          riderDriftCount: 1,
          paymentDriftCount: 2,
          checkedRiders: 10,
          checkedPayments: 10,
        },
        audit: { available: true, valid: false, checked: 30, reason: 'content-hash:row_1' },
      }),
      { now: NOW },
    );
    expect(recon.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'settlement_variance_detected', severity: 'critical', runbookId: 'settlement-variance' }),
        expect.objectContaining({ code: 'ledger_drift_detected', severity: 'critical', runbookId: 'ledger-drift' }),
        expect.objectContaining({ code: 'audit_chain_invalid', severity: 'critical', runbookId: 'audit-chain' }),
      ]),
    );
    expect(recon.slos.find((slo) => slo.key === 'settlement_variance_zero')?.status).toBe('breached');
    expect(recon.slos.find((slo) => slo.key === 'ledger_drift_zero')?.status).toBe('breached');
    expect(recon.slos.find((slo) => slo.key === 'audit_chain_valid')?.status).toBe('breached');

    const unavailable = evaluateRidesObservability(
      healthyInput({
        settlement: { available: false, unexplainedVariancePaise: 0, exceptionCount: 0, error: 'db down' },
        ledger: {
          available: false,
          riderDriftCount: 0,
          paymentDriftCount: 0,
          checkedRiders: 0,
          checkedPayments: 0,
        },
        audit: { available: false, valid: null, checked: 0 },
      }),
      { now: NOW },
    );
    expect(unavailable.alerts.map((alert) => alert.code).sort()).toEqual([
      'audit_chain_unavailable',
      'ledger_reconciliation_unavailable',
      'settlement_reconciliation_unavailable',
    ]);
    expect(unavailable.overallStatus).toBe('warning');
    expect(
      evaluateRidesObservability(
        healthyInput({ audit: { available: false, valid: null, checked: 0 } }),
        { now: NOW, env: { RIDES_OBS_AUDIT_CHAIN_REQUIRED: 'false' } },
      ).alerts.map((alert) => alert.code),
    ).not.toContain('audit_chain_unavailable');
  });
});
