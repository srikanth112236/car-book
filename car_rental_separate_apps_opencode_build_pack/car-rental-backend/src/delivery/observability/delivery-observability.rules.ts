/**
 * Delivery observability + SLO/alert pure rules (Chunk 7.5).
 *
 * Inputs are already-aggregated, tenant-safe telemetry summaries (no PII, no
 * raw labels). The same evaluator powers the admin dashboard API and unit
 * tests; thresholds and runbook ids are frozen here so alerts remain
 * explainable and testable.
 */

export interface ObservabilityRunbook {
  id: string;
  title: string;
  summary: string;
  steps: string[];
}

export const OBSERVABILITY_RUNBOOKS: ObservabilityRunbook[] = [
  {
    id: 'api-errors',
    title: 'API errors / availability degradation',
    summary: 'Delivery API 5xx rate or latency exceeds the SLO target.',
    steps: [
      'Check GET /health/ready and GET /health/slo (or the admin observability dashboard) for the failing scope and status codes.',
      'Correlate X-Correlation-Id values from customer/ops reports and inspect delivery traces/audit logs; confirm tenant scope before any data change.',
      'Verify MongoDB/Redis/queue health and recent deploys; roll back the last deploy or fix the failing dependency.',
      'Confirm provider adapters fail closed (503) rather than faking success; communicate status via the incident channel.',
    ],
  },
  {
    id: 'dispatch-delay',
    title: 'Dispatch / assignment latency high',
    summary: 'Time-to-assign p95 exceeds target; jobs are waiting for a rider.',
    steps: [
      'Open the admin live ops board: check online/idle riders, zone demand heatmap and pending jobs with SLA timers.',
      'Check offer waves, expired/declined offers, stale GPS alerts and open offers stuck for a job.',
      'Re-dispatch or manually reassign via audited admin actions if a job is stuck; verify lease revoke and party notifications.',
      'If a zone has no riders, expand wave radius/escalate to support and consider pausing new bookings in that zone.',
    ],
  },
  {
    id: 'no-riders-online',
    title: 'No-rider rate elevated',
    summary: 'A high share of jobs ended at no_rider_found in the window.',
    steps: [
      'Check whether riders are online/idle in the affected zones and whether availability/eligibility gates are blocking them.',
      'Inspect subscription expiry, KYC/document expiries, cooldowns/penalty holds and stale heartbeat auto-offline sweeps.',
      'Verify push/offer notifications reach riders (push failure alert) and that offer TTLs are not misconfigured.',
      'Contact on-duty riders/support and adjust wave caps or zone availability only with audit.',
    ],
  },
  {
    id: 'stale-gps',
    title: 'Stale GPS / presence rate high',
    summary: 'A high share of rider location pings are rejected as stale.',
    steps: [
      'Check rider app network/battery behavior and the heartbeat/location stale thresholds.',
      'Inspect stale-GPS alerts on the live ops board and confirm affected riders are auto-offlined before reassign.',
      'Verify server time sync and location clock skew; do not weaken spoof/teleport/device guards to mask stale data.',
      'Use controlled reassign with lease revoke if a job is blocked by a stale rider.',
    ],
  },
  {
    id: 'double-assignment',
    title: 'Double-assignment invariant alert (should never fire)',
    summary: 'A job or rider had more than one active assignment.',
    steps: [
      'Treat as a critical safety incident: stop dispatch writes for affected jobs/riders and preserve evidence.',
      'Inspect deliveryassignments unique partial indexes (ux_deliveryassignments_active_job/active_rider) and deployment migration state.',
      'Check Redis lock availability and conditional updates; confirm the active assignment rows and reconcile the job state.',
      'Do not delete audit rows; record incident notes and hotfix before resuming dispatch.',
    ],
  },
  {
    id: 'stuck-job',
    title: 'Invalid state transition / stuck job',
    summary: 'An invalid job state transition was rejected or a job is stuck.',
    steps: [
      'Inspect the job timeline/events (deliveryevents) and current status/version; verify lease token/expiry and assignment state.',
      'Use the audited admin reassign/redispatch path or policy override where allowed; never mutate state directly in the DB.',
      'Check for expired leases, duplicate/expired offers and concurrent mutations in logs/traces.',
      'If a repeated invalid transition suggests a bug, capture correlation IDs and replay in staging before hotfix.',
    ],
  },
  {
    id: 'realtime-outage',
    title: 'Realtime WebSocket/SSE degradation',
    summary: 'Realtime ack rate or latency is outside SLO.',
    steps: [
      'Check /health/ready and the realtime gateway/Redis PubSub health; confirm SSE/poll fallback endpoints are responding.',
      'Look for socket auth failures, reconnect storms, presence timeouts or Redis disconnect logs.',
      'Verify clients can resume from lastSeq via polling fallback; confirm customer tracking page shows reconnecting banner honestly.',
      'Scale API pods/Redis if overloaded; restart the realtime gateway only after confirming fallback works.',
    ],
  },
  {
    id: 'push-failures',
    title: 'Push/notification delivery failures',
    summary: 'Push channel failure rate exceeds threshold.',
    steps: [
      'Check provider status/credentials (web push VAPID, FCM, APNs) and delivery-provider readiness; production adapters must fail closed, not fake sends.',
      'Inspect deliverynotifications metrics/dead letters and pruned invalid device tokens; ask riders to re-register devices if needed.',
      'Confirm SMS/WhatsApp/in-app fallback channels are active for critical events (offers, SOS, handover).',
      'Requeue dead letters only after the provider issue is resolved.',
    ],
  },
  {
    id: 'outbox-dlq',
    title: 'Outbox backlog / dead-letter queue',
    summary: 'Outbox pending events or dead-lettered webhook deliveries need attention.',
    steps: [
      'Inspect outbox stats via admin outbox endpoints and error/deliveryResults for dead rows.',
      'Check tenant webhook endpoints, signatures and network/timeout failures; fix receiver before replaying.',
      'Replay dead events through the audited outbox replay endpoint (`replayAllDead`) once receiver is healthy.',
      'Watch outbox lag return to baseline; never delete unpublished job/ledger events.',
    ],
  },
  {
    id: 'notification-dlq',
    title: 'Notification retry backlog / dead letters',
    summary: 'Delivery notification retries or dead letters exceed threshold.',
    steps: [
      'Inspect DeliveryNotificationService dead letters (listDeadLetters) and retry queue counts.',
      'Fix underlying transport/provider failure; verify provider readiness and device token validity.',
      'Requeue dead letters only after the fix; confirm critical event routes (offers/status/SOS) are delivered.',
      'Check rider inbox dedupe and stale/expired notification suppression remain intact.',
    ],
  },
  {
    id: 'ledger-mismatch',
    title: 'Ledger / payout reconciliation mismatch',
    summary: 'Append-only rider ledger or payout batch reconciliation found a mismatch.',
    steps: [
      'Run GET /admin/rider-payouts/reconciliation and inspect mismatches/matched counts per batch.',
      'Compare payout batch items against riderledgerentries (idempotent payout entries) and rider balances; do not edit/delete ledger rows.',
      'Correct via compensating ledger entries/reversal workflow with audit; preserve batch/evidence.',
      'If mismatch came from duplicate job completion/webhook, check idempotency keys and webhook replay protection.',
    ],
  },
  {
    id: 'rewards-pipeline',
    title: 'Rewards pipeline lag / grant failure / budget cap',
    summary: 'Rewards outbox lag, grant failures, budget caps or socket hint latency need attention.',
    steps: [
      'Inspect rewards outbox counters/gauges (rewards_outbox_events_total, rewards_outbox_lag_ms, rewards_grant_failures_total) and worker logs.',
      'Check the milestone engine/reconciler output and the admin Rewards grants/budget page; confirm no duplicate grants and inspect capped grants for budget cap hits.',
      'For grant failures, verify MongoDB transactions/ledger/credit writes and requeue dead-lettered outbox events only after the fix.',
      'For socket hint latency, verify Redis Pub/Sub health and /rides subject-room connections; clients fall back to REST polling and must refetch snapshots.',
    ],
  },
  {
    id: 'provider-outage',
    title: 'External provider outage (maps/routing/OTP/KYC/payment)',
    summary: 'A provider fails closed and delivery flows degrade.',
    steps: [
      'Check provider readiness (`GET /health/ready`, delivery provider status) and error logs; confirm fail-closed 503 responses rather than fake success.',
      'Check status pages/credentials/quota for the affected provider; rotate keys only via deployment secret store.',
      'For routing outage, keep 40 km road-distance rule fail-closed (ROUTING_UNAVAILABLE); do not enable approximate dispatch.',
      'Communicate degraded capabilities honestly and activate fallback channels where supported (SMS/WhatsApp OTP, manual KYC review).',
    ],
  },
];

export const OBSERVABILITY_RUNBOOKS_BY_ID: Record<string, ObservabilityRunbook> = Object.fromEntries(
  OBSERVABILITY_RUNBOOKS.map((runbook) => [runbook.id, runbook]),
);

export interface ObservabilityPolicy {
  minSamples: number;
  apiAvailabilityPct: number;
  apiP95Ms: number;
  apiP95CriticalMs: number;
  errorRateCritical: number;
  assignP95Ms: number;
  assignP95CriticalMs: number;
  realtimeP95Ms: number;
  realtimeAckRateMin: number;
  realtimeAckRateCritical: number;
  noRiderRateWarn: number;
  noRiderRateCritical: number;
  staleGpsRateWarn: number;
  pushFailureRateWarn: number;
  pushFailureRateCritical: number;
  outboxPendingWarn: number;
  outboxDeadMax: number;
  outboxDeadAgeMinutes: number;
  notificationRetryWarn: number;
  notificationDlqMax: number;
  rewardsOutboxLagWarnMs: number;
  rewardsGrantFailuresWarn: number;
  rewardsBudgetCapHitsWarn: number;
  rewardsSocketLatencyP95Ms: number;
}

export const OBSERVABILITY_DEFAULTS = {
  minSamples: 5,
  apiAvailabilityPct: 99.9,
  apiP95Ms: 1500,
  apiP95CriticalMs: 3000,
  errorRateCritical: 0.01,
  assignP95Ms: 90_000,
  assignP95CriticalMs: 180_000,
  realtimeP95Ms: 2000,
  realtimeAckRateMin: 0.9,
  realtimeAckRateCritical: 0.75,
  noRiderRateWarn: 0.2,
  noRiderRateCritical: 0.4,
  staleGpsRateWarn: 0.25,
  pushFailureRateWarn: 0.1,
  pushFailureRateCritical: 0.5,
  outboxPendingWarn: 100,
  outboxDeadMax: 0,
  outboxDeadAgeMinutes: 15,
  notificationRetryWarn: 50,
  notificationDlqMax: 0,
  rewardsOutboxLagWarnMs: 60_000,
  rewardsGrantFailuresWarn: 1,
  rewardsBudgetCapHitsWarn: 1,
  rewardsSocketLatencyP95Ms: 2000,
} as const;

function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function envNumber(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  return clampNumber(Number.isFinite(parsed) ? parsed : fallback, min, max, fallback);
}

export function resolveObservabilityPolicy(env: NodeJS.ProcessEnv = process.env): ObservabilityPolicy {
  return {
    minSamples: Math.round(envNumber(env, 'DELIVERY_OBS_MIN_SAMPLES', OBSERVABILITY_DEFAULTS.minSamples, 1, 1000)),
    apiAvailabilityPct: envNumber(
      env,
      'DELIVERY_SLO_API_AVAILABILITY_PCT',
      OBSERVABILITY_DEFAULTS.apiAvailabilityPct,
      90,
      100,
    ),
    apiP95Ms: envNumber(env, 'DELIVERY_SLO_API_P95_MS', OBSERVABILITY_DEFAULTS.apiP95Ms, 50, 30_000),
    apiP95CriticalMs: envNumber(
      env,
      'DELIVERY_OBS_API_P95_CRITICAL_MS',
      OBSERVABILITY_DEFAULTS.apiP95CriticalMs,
      100,
      120_000,
    ),
    errorRateCritical: envNumber(
      env,
      'DELIVERY_OBS_ERROR_RATE_CRITICAL',
      OBSERVABILITY_DEFAULTS.errorRateCritical,
      0.0001,
      1,
    ),
    assignP95Ms: envNumber(env, 'DELIVERY_SLO_ASSIGN_P95_MS', OBSERVABILITY_DEFAULTS.assignP95Ms, 5000, 600_000),
    assignP95CriticalMs: envNumber(
      env,
      'DELIVERY_OBS_DISPATCH_P95_CRITICAL_MS',
      OBSERVABILITY_DEFAULTS.assignP95CriticalMs,
      10_000,
      1_200_000,
    ),
    realtimeP95Ms: envNumber(
      env,
      'DELIVERY_SLO_REALTIME_P95_MS',
      OBSERVABILITY_DEFAULTS.realtimeP95Ms,
      100,
      30_000,
    ),
    realtimeAckRateMin: envNumber(
      env,
      'DELIVERY_OBS_REALTIME_ACK_RATE_MIN',
      OBSERVABILITY_DEFAULTS.realtimeAckRateMin,
      0.5,
      1,
    ),
    realtimeAckRateCritical: envNumber(
      env,
      'DELIVERY_OBS_REALTIME_ACK_RATE_CRITICAL',
      OBSERVABILITY_DEFAULTS.realtimeAckRateCritical,
      0.4,
      1,
    ),
    noRiderRateWarn: envNumber(
      env,
      'DELIVERY_OBS_NO_RIDER_RATE_WARN',
      OBSERVABILITY_DEFAULTS.noRiderRateWarn,
      0,
      1,
    ),
    noRiderRateCritical: envNumber(
      env,
      'DELIVERY_OBS_NO_RIDER_RATE_CRITICAL',
      OBSERVABILITY_DEFAULTS.noRiderRateCritical,
      0,
      1,
    ),
    staleGpsRateWarn: envNumber(
      env,
      'DELIVERY_OBS_STALE_GPS_RATE_WARN',
      OBSERVABILITY_DEFAULTS.staleGpsRateWarn,
      0,
      1,
    ),
    pushFailureRateWarn: envNumber(
      env,
      'DELIVERY_OBS_PUSH_FAILURE_RATE_WARN',
      OBSERVABILITY_DEFAULTS.pushFailureRateWarn,
      0,
      1,
    ),
    pushFailureRateCritical: envNumber(
      env,
      'DELIVERY_OBS_PUSH_FAILURE_RATE_CRITICAL',
      OBSERVABILITY_DEFAULTS.pushFailureRateCritical,
      0,
      1,
    ),
    outboxPendingWarn: Math.round(
      envNumber(env, 'DELIVERY_OBS_OUTBOX_PENDING_WARN', OBSERVABILITY_DEFAULTS.outboxPendingWarn, 1, 100_000),
    ),
    outboxDeadMax: Math.round(
      envNumber(env, 'DELIVERY_SLO_OUTBOX_DEAD_MAX', OBSERVABILITY_DEFAULTS.outboxDeadMax, 0, 1000),
    ),
    outboxDeadAgeMinutes: envNumber(
      env,
      'DELIVERY_OBS_OUTBOX_DEAD_AGE_MINUTES',
      OBSERVABILITY_DEFAULTS.outboxDeadAgeMinutes,
      1,
      1440,
    ),
    notificationRetryWarn: Math.round(
      envNumber(env, 'DELIVERY_OBS_NOTIFICATION_RETRY_WARN', OBSERVABILITY_DEFAULTS.notificationRetryWarn, 1, 100_000),
    ),
    notificationDlqMax: Math.round(
      envNumber(env, 'DELIVERY_SLO_NOTIFICATION_DLQ_MAX', OBSERVABILITY_DEFAULTS.notificationDlqMax, 0, 1000),
    ),
    rewardsOutboxLagWarnMs: Math.round(
      envNumber(env, 'REWARDS_OBS_OUTBOX_LAG_WARN_MS', OBSERVABILITY_DEFAULTS.rewardsOutboxLagWarnMs, 1000, 3_600_000),
    ),
    rewardsGrantFailuresWarn: Math.round(
      envNumber(env, 'REWARDS_OBS_GRANT_FAILURES_WARN', OBSERVABILITY_DEFAULTS.rewardsGrantFailuresWarn, 1, 10_000),
    ),
    rewardsBudgetCapHitsWarn: Math.round(
      envNumber(env, 'REWARDS_OBS_BUDGET_CAP_HITS_WARN', OBSERVABILITY_DEFAULTS.rewardsBudgetCapHitsWarn, 1, 10_000),
    ),
    rewardsSocketLatencyP95Ms: envNumber(
      env,
      'REWARDS_OBS_SOCKET_LATENCY_P95_MS',
      OBSERVABILITY_DEFAULTS.rewardsSocketLatencyP95Ms,
      100,
      30_000,
    ),
  };
}

export interface DeliveryTelemetrySummary {
  dispatch: {
    offersSent: number;
    offersAccepted: number;
    offersDeclined: number;
    offersExpired: number;
    offersCancelled: number;
    conflicts: number;
    leaseConflicts: number;
    doubleAssignments: number;
    invalidTransitions: number;
    jobsCreated: number;
    noRiderFound: number;
    timeToFirstOfferP95Ms: number;
    timeToFirstOfferCount: number;
    timeToAssignP95Ms: number;
    timeToAssignCount: number;
  };
  location: {
    total: number;
    accepted: number;
    rejected: number;
    staleRejected: number;
    spoofedRejected: number;
  };
  notifications: {
    sent: number;
    failed: number;
    skipped: number;
    deduped: number;
    retries: number;
    deadLettered: number;
  };
  realtimeGateway: {
    connections: number;
    disconnects: number;
    authFailures: number;
    sseFallbacks: number;
    pollFallbacks: number;
  };
  ledger: {
    entriesCreated: number;
    duplicateEntries: number;
    reconciliationMismatches: number;
    lastReconciledAt: string | null;
  };
  rewards?: {
    outboxProcessed: number;
    outboxRetry: number;
    outboxDeadLetter: number;
    outboxLagMs: number;
    outboxPendingEvents: number;
    grantFailures: number;
    budgetCapHits: number;
    grantsCredited: number;
    grantsIssued: number;
    pushSent: number;
    pushFailed: number;
    realtimePublished: number;
    socketDeliveryP95Ms: number;
    socketDeliveryCount: number;
  };
}

export interface DeliveryObservabilityInput {
  now: Date;
  globalHttp: {
    requests: number;
    errors: number;
    errorRate: number;
    p95Ms: number;
    avgMs: number;
  };
  realtime: {
    emitted: number;
    acknowledged: number;
    ackRate: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
    sampleSize: number;
    enoughSamples: boolean;
  };
  telemetry: DeliveryTelemetrySummary;
  outbox: {
    pending: number;
    failed: number;
    dead: number;
    published: number;
    oldestDeadAt: string | null;
    available?: boolean;
  };
  notificationQueue: {
    pendingRetries: number;
    deadLetters: number;
    deadLetterEntries?: number;
    available?: boolean;
  };
  policy?: ObservabilityPolicy;
}

export type DeliverySloStatus = 'healthy' | 'warning' | 'breached';

export interface DeliverySloResult {
  key: string;
  title: string;
  description: string;
  target: number;
  current: number;
  targetUnit: 'pct' | 'ms' | 'count';
  currentUnit: 'pct' | 'ms' | 'count';
  ok: boolean;
  status: DeliverySloStatus;
}

export interface DeliveryAlertResult {
  code: string;
  severity: 'warning' | 'critical';
  title: string;
  message: string;
  metric: string;
  value: number;
  threshold: number;
  runbookId: string;
  detectedAt: string;
}

export interface DeliveryObservabilityEvaluation {
  overallStatus: 'healthy' | 'warning' | 'critical';
  policy: ObservabilityPolicy;
  slos: DeliverySloResult[];
  alerts: DeliveryAlertResult[];
}

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function percent(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return 0;
  return round((part / total) * 100, 3);
}

function rate(part: number, total: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) return 0;
  return round(part / total, 4);
}

function ageMinutes(iso: string | null | undefined, now: Date): number {
  if (!iso) return 0;
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return 0;
  return Math.max(0, (now.getTime() - at) / 60_000);
}

export function evaluateDeliverySlos(input: DeliveryObservabilityInput): DeliverySloResult[] {
  const policy = input.policy ?? resolveObservabilityPolicy({});
  const http = input.globalHttp;
  const realtime = input.realtime;
  const telemetry = input.telemetry;
  const availabilityPct = http.requests > 0 ? round(Math.max(0, 1 - http.errorRate) * 100, 3) : 100;
  const realtimeAckPct = round(realtime.ackRate * 100, 2);

  const make = (
    key: string,
    title: string,
    description: string,
    target: number,
    current: number,
    targetUnit: DeliverySloResult['targetUnit'],
    ok: boolean,
    hardBreach: boolean,
  ): DeliverySloResult => ({
    key,
    title,
    description,
    target,
    current,
    targetUnit,
    currentUnit: targetUnit,
    ok,
    status: ok ? 'healthy' : hardBreach ? 'breached' : 'warning',
  });

  const assignmentOk = telemetry.dispatch.timeToAssignCount === 0
    ? true
    : telemetry.dispatch.timeToAssignP95Ms <= policy.assignP95Ms;
  const assignmentHardBreach =
    telemetry.dispatch.timeToAssignCount >= policy.minSamples &&
    telemetry.dispatch.timeToAssignP95Ms > policy.assignP95CriticalMs;
  const realtimeP95Ok = !realtime.enoughSamples || realtime.p95Ms <= policy.realtimeP95Ms;
  const realtimeAckOk = !realtime.enoughSamples || realtime.ackRate >= policy.realtimeAckRateMin;
  const realtimeAckHardBreach =
    realtime.sampleSize >= policy.minSamples && realtime.ackRate < policy.realtimeAckRateCritical;

  return [
    make(
      'api_availability',
      'Delivery API availability',
      'Share of delivery API requests that did not return 5xx.',
      policy.apiAvailabilityPct,
      availabilityPct,
      'pct',
      availabilityPct >= policy.apiAvailabilityPct,
      http.errorRate > policy.errorRateCritical,
    ),
    make(
      'api_latency_p95',
      'Delivery API p95 latency',
      'p95 server response time for delivery API routes.',
      policy.apiP95Ms,
      http.p95Ms,
      'ms',
      http.p95Ms <= policy.apiP95Ms,
      http.p95Ms > policy.apiP95CriticalMs,
    ),
    make(
      'assignment_latency_p95',
      'Dispatch assignment p95 latency',
      'Time from job creation to accepted rider assignment.',
      policy.assignP95Ms,
      telemetry.dispatch.timeToAssignP95Ms,
      'ms',
      assignmentOk,
      assignmentHardBreach,
    ),
    make(
      'realtime_latency_p95',
      'Realtime ack latency p95',
      'Server publish -> client ack latency p95.',
      policy.realtimeP95Ms,
      realtime.p95Ms,
      'ms',
      realtimeP95Ok,
      realtime.sampleSize >= policy.minSamples && realtime.p95Ms > policy.realtimeP95Ms * 2,
    ),
    make(
      'realtime_ack_rate',
      'Realtime ack rate',
      'Share of emitted realtime events acknowledged by clients.',
      round(policy.realtimeAckRateMin * 100, 2),
      realtimeAckPct,
      'pct',
      realtimeAckOk,
      realtimeAckHardBreach,
    ),
    make(
      'double_assignment_zero',
      'Double-assignment safety invariant',
      'Active assignments per job/rider must never exceed one.',
      0,
      telemetry.dispatch.doubleAssignments,
      'count',
      telemetry.dispatch.doubleAssignments === 0,
      telemetry.dispatch.doubleAssignments > 0,
    ),
    make(
      'invalid_transition_zero',
      'Invalid job state transitions',
      'Rejected invalid transitions must remain zero in normal operation.',
      0,
      telemetry.dispatch.invalidTransitions,
      'count',
      telemetry.dispatch.invalidTransitions === 0,
      telemetry.dispatch.invalidTransitions > 0,
    ),
    make(
      'outbox_dead_zero',
      'Outbox dead-letter depth',
      'Dead-lettered outbox/webhook events must remain at or below threshold.',
      policy.outboxDeadMax,
      input.outbox.dead,
      'count',
      input.outbox.dead <= policy.outboxDeadMax,
      input.outbox.dead > policy.outboxDeadMax,
    ),
    make(
      'notification_dlq_zero',
      'Notification dead letters',
      'Dead-lettered delivery notification actions must remain at or below threshold.',
      policy.notificationDlqMax,
      input.notificationQueue.deadLetters,
      'count',
      input.notificationQueue.deadLetters <= policy.notificationDlqMax,
      input.notificationQueue.deadLetters > policy.notificationDlqMax,
    ),
    make(
      'ledger_reconciliation_zero',
      'Ledger / payout reconciliation mismatches',
      'Payout batch reconciliation mismatches against append-only ledger entries.',
      0,
      telemetry.ledger.reconciliationMismatches,
      'count',
      telemetry.ledger.reconciliationMismatches === 0,
      telemetry.ledger.reconciliationMismatches > 0,
    ),
  ];
}

export function evaluateDeliveryAlerts(
  input: DeliveryObservabilityInput,
  slos?: DeliverySloResult[],
): DeliveryAlertResult[] {
  const policy = input.policy ?? resolveObservabilityPolicy({});
  const telemetry = input.telemetry;
  const now = input.now;
  const detectedAt = now.toISOString();
  const alerts: DeliveryAlertResult[] = [];
  const push = (
    code: string,
    severity: 'warning' | 'critical',
    title: string,
    message: string,
    metric: string,
    value: number,
    threshold: number,
    runbookId: string,
  ) => {
    if (!OBSERVABILITY_RUNBOOKS_BY_ID[runbookId]) return;
    alerts.push({ code, severity, title, message, metric, value, threshold, runbookId, detectedAt });
  };

  const http = input.globalHttp;
  const availabilityPct = http.requests > 0 ? round(Math.max(0, 1 - http.errorRate) * 100, 3) : 100;
  if (http.requests >= policy.minSamples && availabilityPct < policy.apiAvailabilityPct) {
    push(
      'api_error_budget',
      http.errorRate > policy.errorRateCritical ? 'critical' : 'warning',
      'Delivery API availability below SLO',
      `5xx error rate ${round(http.errorRate * 100, 2)}% (availability ${availabilityPct}%) is below ${policy.apiAvailabilityPct}% target.`,
      'delivery.http.errors',
      round(http.errorRate * 100, 2),
      round((1 - policy.apiAvailabilityPct / 100) * 100, 3),
      'api-errors',
    );
  }
  if (http.p95Ms > policy.apiP95Ms) {
    push(
      'api_latency_high',
      http.p95Ms > policy.apiP95CriticalMs ? 'critical' : 'warning',
      'Delivery API p95 latency high',
      `API p95 ${http.p95Ms}ms exceeds ${policy.apiP95Ms}ms target (critical ${policy.apiP95CriticalMs}ms).`,
      'delivery.http.p95_ms',
      http.p95Ms,
      policy.apiP95Ms,
      'api-errors',
    );
  }
  if (
    telemetry.dispatch.timeToAssignCount >= policy.minSamples &&
    telemetry.dispatch.timeToAssignP95Ms > policy.assignP95Ms
  ) {
    push(
      'assignment_latency_high',
      telemetry.dispatch.timeToAssignP95Ms > policy.assignP95CriticalMs ? 'critical' : 'warning',
      'Dispatch assignment latency high',
      `Time-to-assign p95 ${telemetry.dispatch.timeToAssignP95Ms}ms exceeds ${policy.assignP95Ms}ms (${telemetry.dispatch.timeToAssignCount} samples).`,
      'delivery.dispatch.time_to_assign.p95_ms',
      telemetry.dispatch.timeToAssignP95Ms,
      policy.assignP95Ms,
      'dispatch-delay',
    );
  }
  if (telemetry.dispatch.jobsCreated >= policy.minSamples) {
    const noRiderRate = rate(telemetry.dispatch.noRiderFound, telemetry.dispatch.jobsCreated);
    if (noRiderRate >= policy.noRiderRateWarn) {
      push(
        'no_rider_rate_high',
        noRiderRate >= policy.noRiderRateCritical ? 'critical' : 'warning',
        'No-rider rate elevated',
        `${telemetry.dispatch.noRiderFound}/${telemetry.dispatch.jobsCreated} jobs ended no_rider_found (${round(noRiderRate * 100, 1)}%).`,
        'delivery.dispatch.no_rider_rate',
        noRiderRate,
        policy.noRiderRateWarn,
        'no-riders-online',
      );
    }
  }
  if (telemetry.location.total >= policy.minSamples) {
    const staleRate = rate(telemetry.location.staleRejected, telemetry.location.total);
    if (staleRate >= policy.staleGpsRateWarn) {
      push(
        'stale_gps_rate_high',
        staleRate >= Math.min(1, policy.staleGpsRateWarn * 2) ? 'critical' : 'warning',
        'Stale GPS rate high',
        `${telemetry.location.staleRejected}/${telemetry.location.total} location pings were stale (${round(staleRate * 100, 1)}%).`,
        'delivery.location.stale_rate',
        staleRate,
        policy.staleGpsRateWarn,
        'stale-gps',
      );
    }
  }
  if (telemetry.dispatch.doubleAssignments > 0) {
    push(
      'double_assignment_detected',
      'critical',
      'Double-assignment invariant breached',
      `Observed ${telemetry.dispatch.doubleAssignments} double-assignment invariant violation(s); must be zero.`,
      'delivery.invariants.double_assignment',
      telemetry.dispatch.doubleAssignments,
      0,
      'double-assignment',
    );
  }
  if (telemetry.dispatch.invalidTransitions > 0) {
    push(
      'invalid_state_transition_detected',
      'critical',
      'Invalid delivery state transition detected',
      `Observed ${telemetry.dispatch.invalidTransitions} rejected invalid job state transition(s).`,
      'delivery.invariants.invalid_transition',
      telemetry.dispatch.invalidTransitions,
      0,
      'stuck-job',
    );
  }
  if (input.realtime.sampleSize >= policy.minSamples && input.realtime.emitted >= policy.minSamples) {
    if (input.realtime.ackRate < policy.realtimeAckRateMin) {
      push(
        'realtime_ack_rate_low',
        input.realtime.ackRate < policy.realtimeAckRateCritical ? 'critical' : 'warning',
        'Realtime ack rate below SLO',
        `Realtime ack rate ${round(input.realtime.ackRate * 100, 1)}% is below ${round(policy.realtimeAckRateMin * 100, 1)}% target.`,
        'delivery.realtime.ack_rate',
        input.realtime.ackRate,
        policy.realtimeAckRateMin,
        'realtime-outage',
      );
    }
    if (input.realtime.p95Ms > policy.realtimeP95Ms) {
      push(
        'realtime_latency_high',
        input.realtime.p95Ms > policy.realtimeP95Ms * 2 ? 'critical' : 'warning',
        'Realtime ack latency p95 high',
        `Realtime p95 ${input.realtime.p95Ms}ms exceeds ${policy.realtimeP95Ms}ms target.`,
        'delivery.realtime.p95_ms',
        input.realtime.p95Ms,
        policy.realtimeP95Ms,
        'realtime-outage',
      );
    }
  }
  const attemptedNotifications = telemetry.notifications.sent + telemetry.notifications.failed;
  if (attemptedNotifications >= policy.minSamples) {
    const failureRate = rate(telemetry.notifications.failed, attemptedNotifications);
    if (failureRate >= policy.pushFailureRateWarn) {
      push(
        'push_failure_rate_high',
        failureRate >= policy.pushFailureRateCritical ? 'critical' : 'warning',
        'Notification delivery failure rate high',
        `${telemetry.notifications.failed}/${attemptedNotifications} channel attempts failed (${round(failureRate * 100, 1)}%).`,
        'delivery.notifications.failure_rate',
        failureRate,
        policy.pushFailureRateWarn,
        'push-failures',
      );
    }
  }
  if (input.outbox.dead > policy.outboxDeadMax) {
    const deadAge = ageMinutes(input.outbox.oldestDeadAt, now);
    const ageNote = deadAge > policy.outboxDeadAgeMinutes ? ` Oldest dead event age ${Math.round(deadAge)}m.` : '';
    push(
      'outbox_dlq_nonzero',
      'critical',
      'Outbox dead-letter queue non-empty',
      `${input.outbox.dead} outbox event(s) are dead-lettered (max ${policy.outboxDeadMax}).${ageNote}`,
      'delivery.outbox.dead',
      input.outbox.dead,
      policy.outboxDeadMax,
      'outbox-dlq',
    );
  }
  if (input.outbox.pending >= policy.outboxPendingWarn) {
    push(
      'outbox_backlog_high',
      input.outbox.pending >= policy.outboxPendingWarn * 5 ? 'critical' : 'warning',
      'Outbox backlog high',
      `${input.outbox.pending} outbox events are pending (warning threshold ${policy.outboxPendingWarn}).`,
      'delivery.outbox.pending',
      input.outbox.pending,
      policy.outboxPendingWarn,
      'outbox-dlq',
    );
  }
  if (input.notificationQueue.deadLetters > policy.notificationDlqMax) {
    push(
      'notification_dlq_nonzero',
      'critical',
      'Notification dead letters non-empty',
      `${input.notificationQueue.deadLetters} delivery notification action(s) are dead-lettered (max ${policy.notificationDlqMax}).`,
      'delivery.notifications.dead_letters',
      input.notificationQueue.deadLetters,
      policy.notificationDlqMax,
      'notification-dlq',
    );
  }
  if (input.notificationQueue.pendingRetries >= policy.notificationRetryWarn) {
    push(
      'notification_retry_backlog',
      input.notificationQueue.pendingRetries >= policy.notificationRetryWarn * 5 ? 'critical' : 'warning',
      'Notification retry backlog high',
      `${input.notificationQueue.pendingRetries} notification retry action(s) pending (warning threshold ${policy.notificationRetryWarn}).`,
      'delivery.notifications.pending_retries',
      input.notificationQueue.pendingRetries,
      policy.notificationRetryWarn,
      'notification-dlq',
    );
  }
  if (telemetry.ledger.reconciliationMismatches > 0) {
    push(
      'ledger_reconciliation_mismatch',
      'critical',
      'Ledger / payout reconciliation mismatch',
      `Payout reconciliation found ${telemetry.ledger.reconciliationMismatches} mismatch(es) against the append-only ledger.`,
      'delivery.ledger.reconciliation_mismatches',
      telemetry.ledger.reconciliationMismatches,
      0,
      'ledger-mismatch',
    );
  }
  const rewards = telemetry.rewards;
  if (rewards) {
    if (rewards.outboxLagMs >= policy.rewardsOutboxLagWarnMs) {
      push(
        'rewards_outbox_lag_high',
        rewards.outboxLagMs >= policy.rewardsOutboxLagWarnMs * 5 ? 'critical' : 'warning',
        'Rewards outbox lag high',
        `Oldest pending reward event is ${Math.round(rewards.outboxLagMs / 1000)}s old (threshold ${Math.round(policy.rewardsOutboxLagWarnMs / 1000)}s).`,
        'rewards.outbox.lag_ms',
        rewards.outboxLagMs,
        policy.rewardsOutboxLagWarnMs,
        'rewards-pipeline',
      );
    }
    if (rewards.grantFailures >= policy.rewardsGrantFailuresWarn) {
      push(
        'rewards_grant_failures',
        rewards.grantFailures >= policy.rewardsGrantFailuresWarn * 5 ? 'critical' : 'warning',
        'Rewards grant failures detected',
        `${rewards.grantFailures} reward outbox event(s) failed processing (threshold ${policy.rewardsGrantFailuresWarn}).`,
        'rewards.grants.failures',
        rewards.grantFailures,
        policy.rewardsGrantFailuresWarn,
        'rewards-pipeline',
      );
    }
    if (rewards.budgetCapHits >= policy.rewardsBudgetCapHitsWarn) {
      push(
        'rewards_budget_cap_hits',
        rewards.budgetCapHits >= policy.rewardsBudgetCapHitsWarn * 5 ? 'critical' : 'warning',
        'Rewards monthly budget cap reached',
        `${rewards.budgetCapHits} reward grant(s) were capped by the monthly company budget (threshold ${policy.rewardsBudgetCapHitsWarn}).`,
        'rewards.grants.capped',
        rewards.budgetCapHits,
        policy.rewardsBudgetCapHitsWarn,
        'rewards-pipeline',
      );
    }
    if (
      rewards.socketDeliveryCount >= policy.minSamples &&
      rewards.socketDeliveryP95Ms > policy.rewardsSocketLatencyP95Ms
    ) {
      push(
        'rewards_socket_latency_high',
        rewards.socketDeliveryP95Ms > policy.rewardsSocketLatencyP95Ms * 2 ? 'critical' : 'warning',
        'Rewards socket hint latency high',
        `Reward hint p95 ${rewards.socketDeliveryP95Ms}ms exceeds ${policy.rewardsSocketLatencyP95Ms}ms target (${rewards.socketDeliveryCount} samples).`,
        'rewards.socket.delivery_p95_ms',
        rewards.socketDeliveryP95Ms,
        policy.rewardsSocketLatencyP95Ms,
        'rewards-pipeline',
      );
    }
  }

  const severityRank: Record<DeliveryAlertResult['severity'], number> = { critical: 0, warning: 1 };
  alerts.sort((a, b) => severityRank[a.severity] - severityRank[b.severity] || a.code.localeCompare(b.code));
  return alerts;
}

export function evaluateDeliveryObservability(
  input: DeliveryObservabilityInput,
): DeliveryObservabilityEvaluation {
  const policy = input.policy ?? resolveObservabilityPolicy({});
  const normalizedInput: DeliveryObservabilityInput = { ...input, policy };
  const slos = evaluateDeliverySlos(normalizedInput);
  const alerts = evaluateDeliveryAlerts(normalizedInput, slos);
  const overallStatus: DeliveryObservabilityEvaluation['overallStatus'] = alerts.some(
    (alert) => alert.severity === 'critical',
  ) || slos.some((slo) => slo.status === 'breached')
    ? 'critical'
    : alerts.length > 0 || slos.some((slo) => slo.status === 'warning')
      ? 'warning'
      : 'healthy';
  return { overallStatus, policy, slos, alerts };
}

export function percentileFromSamples(samples: number[], p: number): number {
  if (!samples.length) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return round(sorted[index]);
}

export function emptyTelemetrySummary(): DeliveryTelemetrySummary {
  return {
    dispatch: {
      offersSent: 0,
      offersAccepted: 0,
      offersDeclined: 0,
      offersExpired: 0,
      offersCancelled: 0,
      conflicts: 0,
      leaseConflicts: 0,
      doubleAssignments: 0,
      invalidTransitions: 0,
      jobsCreated: 0,
      noRiderFound: 0,
      timeToFirstOfferP95Ms: 0,
      timeToFirstOfferCount: 0,
      timeToAssignP95Ms: 0,
      timeToAssignCount: 0,
    },
    location: { total: 0, accepted: 0, rejected: 0, staleRejected: 0, spoofedRejected: 0 },
    notifications: { sent: 0, failed: 0, skipped: 0, deduped: 0, retries: 0, deadLettered: 0 },
    realtimeGateway: { connections: 0, disconnects: 0, authFailures: 0, sseFallbacks: 0, pollFallbacks: 0 },
    ledger: { entriesCreated: 0, duplicateEntries: 0, reconciliationMismatches: 0, lastReconciledAt: null },
    rewards: {
      outboxProcessed: 0,
      outboxRetry: 0,
      outboxDeadLetter: 0,
      outboxLagMs: 0,
      outboxPendingEvents: 0,
      grantFailures: 0,
      budgetCapHits: 0,
      grantsCredited: 0,
      grantsIssued: 0,
      pushSent: 0,
      pushFailed: 0,
      realtimePublished: 0,
      socketDeliveryP95Ms: 0,
      socketDeliveryCount: 0,
    },
  };
}
