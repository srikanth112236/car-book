/**
 * Local Rides Phase 8.6 observability, SLO and alerting rules (pure).
 *
 * Inputs are bounded aggregate summaries (never PII/raw payloads). The same
 * evaluator powers the health snapshot extension, the tenant/global CLI
 * report and unit tests; thresholds and runbook mappings live here so alerts
 * stay explainable and configurable.
 */

export interface RidesObservabilityRunbook {
  id: string;
  title: string;
  summary: string;
  steps: string[];
}

export const RIDES_OBSERVABILITY_RUNBOOKS: RidesObservabilityRunbook[] = [
  {
    id: 'dispatch-funnel',
    title: 'Dispatch funnel drop / rides not progressing',
    summary: 'Rides are not moving from created -> offers -> assigned -> completed.',
    steps: [
      'Inspect GET /health/ready, GET /health/slo and GET /health/metrics (rides_* series) plus the latest rides observability report for the tenant/window.',
      'Check rides in searching_driver with zero offers and dispatch.skip reasons; verify zone config, permit flags, eligible supply and stale GPS exclusions.',
      'Check RidesBackbone worker health/DLQ (scripts/rides-backbone-dlq.js stats) and delayed offer_expiry/waiting_tick promotion when the worker role is degraded.',
      'Never fabricate supply/ETAs; escalate to the on-call runbook if the funnel does not recover after zone/provider checks.',
    ],
  },
  {
    id: 'match-rate-low',
    title: 'Match rate below SLO',
    summary: 'Assigned rides divided by created rides is below target.',
    steps: [
      'Compare created vs assigned counts in the window and check whether the drop is zone/city-specific (filter the report by tenant window and live ops board).',
      'Verify online/eligible riders, offer wave caps, offer TTL/expiry settings and whether accept requests are failing compliance/eligibility gates.',
      'Check provider/Redis/Mongo health and recent deploys; confirm no outage/fault is suppressing dispatch or presence.',
      'If supply is genuinely short, escalate to Ops for rider outreach/zone supply actions; do not lower eligibility/safety gates to force matches.',
    ],
  },
  {
    id: 'accept-rate-low',
    title: 'Offer accept rate below SLO',
    summary: 'Accepted offers divided by sent offers is below target.',
    steps: [
      'Check offer counts (sent/accepted/declined/expired/cancelled) and p95 time-to-assign; look for wave TTLs that expire before riders respond.',
      'Inspect rider offer delivery/realtime/push health and stale/offline rider counts; verify riders are receiving full-screen offers.',
      'Check compliance blockers/cooldown/dues caps and concurrent accept conflicts; confirm cleanup of losing offers is working.',
      'Escalate to Ops for rider support/outreach; never auto-accept or fake acceptance.',
    ],
  },
  {
    id: 'cancel-rate-high',
    title: 'Ride cancel rate above SLO',
    summary: 'Cancelled rides divided by created rides is above target.',
    steps: [
      'Break down cancellations by actor/reason (customer, driver, no-show, dispatch exhaustion) and zone; compare with arrival/waiting SLA and ETA accuracy.',
      'Check for provider/deploy incidents, stale GPS or driver-side app failures correlated with the spike.',
      'Review cancellation fee/policy snapshots and refunds are server-derived and audited; do not waive/alter fees manually outside audited workflows.',
      'Open an incident if cancellations are caused by a platform defect; route policy/fraud concerns to Ops.',
    ],
  },
  {
    id: 'stale-gps',
    title: 'Stale GPS / presence rate high',
    summary: 'Share of riders with stale/mock/missing recent location exceeds target.',
    steps: [
      'Check rider app network/foreground GPS permissions and Redis presence health (rides:presence:* keys); verify heartbeat/location TTLs and server clock skew.',
      'Inspect RIDE_STALE_LOCATION_SECONDS and the live ops stale rider list; confirm stale riders are excluded from eligible dispatch, not silently matched.',
      'Do not fabricate heartbeat/location data or weaken spoof/accuracy/teleport guards to hide stale GPS.',
      'Refer persistent device/network issues to Ops/support; reassign blocked rides through audited ops actions.',
    ],
  },
  {
    id: 'payment-success-low',
    title: 'Payment success rate low / provider failures',
    summary: 'Paid payment intents divided by attempted payment intents is below target.',
    steps: [
      'Check payment intent status counts (pending/paid/failed/cancelled/expired) and gateway/provider availability; confirm production provider config fails closed with 503 rather than marking paid.',
      'Inspect recent webhook events (queued/processing/failed/dead) and replay only after the underlying provider/verification issue is fixed.',
      'Verify amount/order/currency validation and that dev adapters never claim live payment; do not manually mark rides paid.',
      'For live gateway outage, follow provider incident/status process and communicate pending-payment guidance to support.',
    ],
  },
  {
    id: 'webhook-lag',
    title: 'Payment/settlement webhook lag or DLQ backlog',
    summary: 'Oldest queued/processing webhook is older than target or dead-letter rows exist.',
    steps: [
      'Inspect queue counts by status and oldest receivedAt age (ride_webhook_events); check worker poll interval, lock timeout and retry/defer backoff.',
      'Check error reasons: signature/payload validation (permanent), amount/order/currency mismatch, out-of-order deferrals, provider/reconciliation failures.',
      'Use node scripts/rides-replay-webhooks.js (inspect first, replay specific dead/all-dead only after receiver/service health is restored).',
      'Watch lag and dead count return to zero; never delete webhook history or fabricate processed status.',
    ],
  },
  {
    id: 'settlement-variance',
    title: 'Settlement variance / reconciliation mismatch',
    summary: 'Daily provider report vs transfer vs financial vs ledger vs bank credit reconciliation is not zero.',
    steps: [
      'Run the daily reconciliation report/exception queue for the affected IST date and inspect variance rows and exception codes (provider/bank import, transfers, financials, ledger).',
      'Check whether provider report or bank credit import is missing/late/incomplete before treating it as a loss; verify provider references and amounts.',
      'Correct via compensating audited settlement/ledger workflows; never edit/delete append-only ledger or reconciliation rows.',
      'Freeze payouts for unexplained variances and escalate to Finance/Ops incident owner.',
    ],
  },
  {
    id: 'ledger-drift',
    title: 'Ledger drift detected',
    summary: 'Materialized rider balances or payment completion postings disagree with append-only ledger entries.',
    steps: [
      'Run rider ledger reconciliation and payment reconciliation for the tenant; compare materialized payable/dues/signed balance vs summed entries and completion posting counts/types.',
      'Inspect duplicate/missing ledger entries or completion financial snapshots; check idempotent completion/webhook replay behavior.',
      'Correct only through compensating ledger/reversal workflows with audit; never mutate or delete ledger entries.',
      'Freeze affected payouts/settlements and escalate to Finance/Ops; treat repeated drift as a critical correctness incident.',
    ],
  },
  {
    id: 'audit-chain',
    title: 'Audit chain invalid or unavailable',
    summary: 'Hash-chain verification failed or the audit chain status could not be read.',
    steps: [
      'Verify the company audit chain using AuditLogService.verifyChainComplete / scripts/verify-audit-chain.js and inspect the first broken row reason (content-hash vs chain-link).',
      'Check for concurrent multi-replica audit writes, failed lock acquisition, DB restore/replay or manual DB edits around the break timestamp.',
      'Preserve evidence and stop further writes only if necessary; engage security/engineering lead for a repair plan (never silently rewrite hashes).',
      'Record incident notes and follow legal/DPDP evidence requirements for audit integrity.',
    ],
  },
  {
    id: 'on-call-escalation',
    title: 'On-call escalation and incident command',
    summary: 'Standard escalation path for critical/warning alerts and unresolved incidents.',
    steps: [
      'Acknowledge critical pages within RIDES_ONCALL_ACK_TARGET_MIN (default 5 min) in the configured paging provider; warnings create a ticket/queue item for triage.',
      'Critical alerts page the primary on-call immediately; if not acknowledged within RIDES_ONCALL_ESCALATION_MIN (default 10 min), escalate to secondary on-call then incident commander.',
      'Confirm tenant/zone scope, blast radius, payment/ledger/audit safety impact and customer communication need; assign an incident lead and scribe.',
      'Use the matching metric runbook for mitigation, preserve logs/correlation IDs/traces, roll back recent deploys/flags when indicated, and record timeline in the incident log.',
      'Do not close critical incidents without verifying SLOs/alerts recovered, no fabricated data/state exists and follow-up actions are owned.',
    ],
  },
];

export const RIDES_OBSERVABILITY_RUNBOOKS_BY_ID: Record<string, RidesObservabilityRunbook> = Object.fromEntries(
  RIDES_OBSERVABILITY_RUNBOOKS.map((runbook) => [runbook.id, runbook]),
);

export const RIDES_ONCALL_RUNBOOK_ID = 'on-call-escalation';

export const RIDES_OBSERVABILITY_DEFAULTS = {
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
  ackTargetMin: 5,
  escalationMin: 10,
  cacheMs: 15_000,
} as const;

function envRaw(env: NodeJS.ProcessEnv | undefined, key: string): string | undefined {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
  return String(raw).trim();
}

function envNumber(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = envRaw(env, key);
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function envInt(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = envRaw(env, key);
  if (raw === undefined) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function envBool(env: NodeJS.ProcessEnv | undefined, key: string, fallback: boolean): boolean {
  const raw = envRaw(env, key);
  if (raw === undefined) return fallback;
  const lower = raw.toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(lower)) return true;
  if (['0', 'false', 'no', 'off'].includes(lower)) return false;
  return fallback;
}

function cleanRef(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > 240) return null;
  return text;
}

export interface RidesObservabilityPolicy {
  windowMinutes: number;
  minSamples: number;
  matchRateWarn: number;
  matchRateCritical: number;
  acceptRateWarn: number;
  acceptRateCritical: number;
  cancelRateWarn: number;
  cancelRateCritical: number;
  staleGpsRateWarn: number;
  staleGpsRateCritical: number;
  paymentSuccessWarn: number;
  paymentSuccessCritical: number;
  assignP95WarnMs: number;
  assignP95CriticalMs: number;
  webhookLagWarnSec: number;
  webhookLagCriticalSec: number;
  webhookDeadMax: number;
  webhookBacklogWarn: number;
  settlementVarianceMaxPaise: number;
  ledgerDriftMax: number;
  auditChainRequired: boolean;
  cacheMs: number;
}

export function resolveRidesObservabilityPolicy(
  env: NodeJS.ProcessEnv = process.env,
): RidesObservabilityPolicy {
  const matchWarn = envNumber(
    env,
    'RIDES_SLO_MATCH_RATE',
    RIDES_OBSERVABILITY_DEFAULTS.matchRateWarn,
    0,
    1,
  );
  const acceptWarn = envNumber(
    env,
    'RIDES_SLO_ACCEPT_RATE',
    RIDES_OBSERVABILITY_DEFAULTS.acceptRateWarn,
    0,
    1,
  );
  const cancelCritical = envNumber(
    env,
    'RIDES_SLO_CANCEL_RATE_CRITICAL',
    RIDES_OBSERVABILITY_DEFAULTS.cancelRateCritical,
    0,
    1,
  );
  return {
    windowMinutes: envInt(
      env,
      'RIDES_OBS_WINDOW_MINUTES',
      RIDES_OBSERVABILITY_DEFAULTS.windowMinutes,
      5,
      1_440,
    ),
    minSamples: envInt(env, 'RIDES_OBS_MIN_SAMPLES', RIDES_OBSERVABILITY_DEFAULTS.minSamples, 1, 1_000),
    matchRateWarn: matchWarn,
    matchRateCritical: Math.min(
      matchWarn,
      envNumber(
        env,
        'RIDES_OBS_MATCH_RATE_CRITICAL',
        Math.min(RIDES_OBSERVABILITY_DEFAULTS.matchRateCritical, matchWarn),
        0,
        1,
      ),
    ),
    acceptRateWarn: acceptWarn,
    acceptRateCritical: Math.min(
      acceptWarn,
      envNumber(
        env,
        'RIDES_OBS_ACCEPT_RATE_CRITICAL',
        Math.min(RIDES_OBSERVABILITY_DEFAULTS.acceptRateCritical, acceptWarn),
        0,
        1,
      ),
    ),
    cancelRateWarn: Math.min(
      cancelCritical,
      envNumber(
        env,
        'RIDES_SLO_CANCEL_RATE_WARN',
        Math.min(RIDES_OBSERVABILITY_DEFAULTS.cancelRateWarn, cancelCritical),
        0,
        1,
      ),
    ),
    cancelRateCritical: cancelCritical,
    staleGpsRateWarn: Math.min(
      envNumber(
        env,
        'RIDES_SLO_STALE_GPS_RATE_WARN',
        RIDES_OBSERVABILITY_DEFAULTS.staleGpsRateWarn,
        0,
        1,
      ),
      1,
    ),
    staleGpsRateCritical: envNumber(
      env,
      'RIDES_OBS_STALE_GPS_RATE_CRITICAL',
      RIDES_OBSERVABILITY_DEFAULTS.staleGpsRateCritical,
      0,
      1,
    ),
    paymentSuccessWarn: envNumber(
      env,
      'RIDES_SLO_PAYMENT_SUCCESS_RATE',
      RIDES_OBSERVABILITY_DEFAULTS.paymentSuccessWarn,
      0,
      1,
    ),
    paymentSuccessCritical: envNumber(
      env,
      'RIDES_OBS_PAYMENT_SUCCESS_CRITICAL',
      RIDES_OBSERVABILITY_DEFAULTS.paymentSuccessCritical,
      0,
      1,
    ),
    assignP95WarnMs: envNumber(
      env,
      'RIDES_SLO_ASSIGN_P95_MS',
      RIDES_OBSERVABILITY_DEFAULTS.assignP95WarnMs,
      1_000,
      600_000,
    ),
    assignP95CriticalMs: envNumber(
      env,
      'RIDES_OBS_ASSIGN_P95_CRITICAL_MS',
      RIDES_OBSERVABILITY_DEFAULTS.assignP95CriticalMs,
      1_000,
      1_200_000,
    ),
    webhookLagWarnSec: envNumber(
      env,
      'RIDES_SLO_WEBHOOK_LAG_SEC',
      RIDES_OBSERVABILITY_DEFAULTS.webhookLagWarnSec,
      5,
      86_400,
    ),
    webhookLagCriticalSec: envNumber(
      env,
      'RIDES_OBS_WEBHOOK_LAG_CRITICAL_SEC',
      RIDES_OBSERVABILITY_DEFAULTS.webhookLagCriticalSec,
      5,
      172_800,
    ),
    webhookDeadMax: envInt(
      env,
      'RIDES_SLO_WEBHOOK_DEAD_MAX',
      RIDES_OBSERVABILITY_DEFAULTS.webhookDeadMax,
      0,
      10_000,
    ),
    webhookBacklogWarn: envInt(
      env,
      'RIDES_OBS_WEBHOOK_BACKLOG_WARN',
      RIDES_OBSERVABILITY_DEFAULTS.webhookBacklogWarn,
      1,
      1_000_000,
    ),
    settlementVarianceMaxPaise: envInt(
      env,
      'RIDES_SLO_SETTLEMENT_VARIANCE_PAISE',
      RIDES_OBSERVABILITY_DEFAULTS.settlementVarianceMaxPaise,
      0,
      1_000_000_000,
    ),
    ledgerDriftMax: envInt(
      env,
      'RIDES_SLO_LEDGER_DRIFT_MAX',
      RIDES_OBSERVABILITY_DEFAULTS.ledgerDriftMax,
      0,
      1_000_000,
    ),
    auditChainRequired: envBool(
      env,
      'RIDES_OBS_AUDIT_CHAIN_REQUIRED',
      RIDES_OBSERVABILITY_DEFAULTS.auditChainRequired,
    ),
    cacheMs: envInt(env, 'RIDES_OBS_CACHE_MS', RIDES_OBSERVABILITY_DEFAULTS.cacheMs, 0, 300_000),
  };
}

export interface RidesOnCallPolicy {
  primaryRef: string | null;
  secondaryRef: string | null;
  incidentCommanderRef: string | null;
  pagingProviderRef: string | null;
  ackTargetMin: number;
  escalationMin: number;
  criticalPagesImmediately: boolean;
  warningTicketOnly: boolean;
  configured: {
    primary: boolean;
    secondary: boolean;
    incidentCommander: boolean;
    pagingProvider: boolean;
    allRequired: boolean;
  };
  runbookId: string;
}

/** Resolve role-based on-call refs; never fabricate names/phone numbers. */
export function resolveRidesOnCallPolicy(env: NodeJS.ProcessEnv = process.env): RidesOnCallPolicy {
  const primaryRef = cleanRef(env?.RIDES_ONCALL_PRIMARY_REF);
  const secondaryRef = cleanRef(env?.RIDES_ONCALL_SECONDARY_REF);
  const incidentCommanderRef = cleanRef(env?.RIDES_ONCALL_INCIDENT_COMMANDER_REF);
  const pagingProviderRef = cleanRef(env?.RIDES_ONCALL_PAGING_PROVIDER_REF);
  const configured = {
    primary: Boolean(primaryRef),
    secondary: Boolean(secondaryRef),
    incidentCommander: Boolean(incidentCommanderRef),
    pagingProvider: Boolean(pagingProviderRef),
    allRequired: Boolean(primaryRef && secondaryRef && incidentCommanderRef && pagingProviderRef),
  };
  const escalationDefault = envInt(
    env,
    'RIDES_ONCALL_ESCALATION_MIN',
    RIDES_OBSERVABILITY_DEFAULTS.escalationMin,
    1,
    120,
  );
  const ackTargetMin = Math.min(
    escalationDefault,
    envInt(
      env,
      'RIDES_ONCALL_ACK_TARGET_MIN',
      RIDES_OBSERVABILITY_DEFAULTS.ackTargetMin,
      1,
      60,
    ),
  );
  return {
    primaryRef,
    secondaryRef,
    incidentCommanderRef,
    pagingProviderRef,
    ackTargetMin,
    escalationMin: escalationDefault,
    criticalPagesImmediately: true,
    warningTicketOnly: true,
    configured,
    runbookId: RIDES_ONCALL_RUNBOOK_ID,
  };
}

export interface RidesDispatchFunnelMetrics {
  ridesCreated: number;
  offersSent: number;
  offersAccepted: number;
  offersDeclined: number;
  offersExpired: number;
  offersCancelled: number;
  ridesAssigned: number;
  ridesCompleted: number;
  ridesCancelled: number;
  timeToAssignP95Ms: number;
  timeToAssignCount: number;
}

export interface RidesStaleGpsMetrics {
  totalRiders: number;
  staleRiders: number;
}

export interface RidesPaymentMetrics {
  attempts: number;
  paid: number;
  failed: number;
  pending: number;
}

export interface RidesWebhookMetrics {
  queued: number;
  processing: number;
  failed: number;
  deferred: number;
  dead: number;
  oldestPendingAgeSec: number | null;
  lastProcessedAt?: string | null;
}

export interface RidesSettlementMetrics {
  available: boolean;
  unexplainedVariancePaise: number;
  exceptionCount: number;
  date?: string;
  error?: string;
}

export interface RidesLedgerMetrics {
  available: boolean;
  riderDriftCount: number;
  paymentDriftCount: number;
  checkedRiders: number;
  checkedPayments: number;
  error?: string;
}

export interface RidesAuditChainMetrics {
  available: boolean;
  valid: boolean | null;
  checked: number;
  checkedAt?: string | null;
  reason?: string;
  error?: string;
}

export interface RidesObservabilityInput {
  generatedAt?: string;
  companyId?: string;
  windowMinutes?: number;
  dispatch: RidesDispatchFunnelMetrics;
  staleGps: RidesStaleGpsMetrics;
  payment: RidesPaymentMetrics;
  webhook: RidesWebhookMetrics;
  settlement: RidesSettlementMetrics;
  ledger: RidesLedgerMetrics;
  audit: RidesAuditChainMetrics;
}

export interface RidesObservabilityRates {
  matchRate: number;
  acceptRate: number;
  cancelRate: number;
  staleGpsRate: number;
  paymentSuccessRate: number;
}

export interface RidesSloStatus {
  key: string;
  title: string;
  description: string;
  target: string;
  current: number | string | boolean | null;
  unit: string;
  status: 'healthy' | 'warning' | 'breached' | 'unknown';
  ok: boolean;
  sampleSize: number;
  runbookId: string;
}

export interface RidesObservabilityAlert {
  code: string;
  severity: 'warning' | 'critical';
  title: string;
  message: string;
  metric: string;
  value: number | string | boolean | null;
  threshold: number | string | boolean | null;
  runbookId: string;
  runbookTitle: string;
  detectedAt: string;
}

export interface RidesObservabilityResult {
  generatedAt: string;
  companyId?: string;
  windowMinutes: number;
  overallStatus: 'healthy' | 'warning' | 'critical';
  policy: RidesObservabilityPolicy;
  onCall: RidesOnCallPolicy;
  rates: RidesObservabilityRates;
  slos: RidesSloStatus[];
  alerts: RidesObservabilityAlert[];
  runbooks: RidesObservabilityRunbook[];
  summary: RidesObservabilityInput;
}

function nonNeg(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function ratio(numerator: number, denominator: number): number {
  if (!denominator) return 0;
  return Math.round((nonNeg(numerator) / nonNeg(denominator)) * 10000) / 10000;
}

function round2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function emptyInput(nowIso: string): RidesObservabilityInput {
  return {
    generatedAt: nowIso,
    dispatch: {
      ridesCreated: 0,
      offersSent: 0,
      offersAccepted: 0,
      offersDeclined: 0,
      offersExpired: 0,
      offersCancelled: 0,
      ridesAssigned: 0,
      ridesCompleted: 0,
      ridesCancelled: 0,
      timeToAssignP95Ms: 0,
      timeToAssignCount: 0,
    },
    staleGps: { totalRiders: 0, staleRiders: 0 },
    payment: { attempts: 0, paid: 0, failed: 0, pending: 0 },
    webhook: {
      queued: 0,
      processing: 0,
      failed: 0,
      deferred: 0,
      dead: 0,
      oldestPendingAgeSec: null,
      lastProcessedAt: null,
    },
    settlement: { available: false, unexplainedVariancePaise: 0, exceptionCount: 0 },
    ledger: {
      available: false,
      riderDriftCount: 0,
      paymentDriftCount: 0,
      checkedRiders: 0,
      checkedPayments: 0,
    },
    audit: { available: false, valid: null, checked: 0, checkedAt: null },
  };
}

export { emptyInput as emptyRidesObservabilityInput };

export function evaluateRidesObservability(
  input: Partial<RidesObservabilityInput> | null | undefined,
  options: { env?: NodeJS.ProcessEnv; policy?: RidesObservabilityPolicy; now?: Date } = {},
): RidesObservabilityResult {
  const env = options.env ?? process.env;
  const policy = options.policy ?? resolveRidesObservabilityPolicy(env);
  const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const base = emptyInput(now.toISOString());
  const raw = (input ?? {}) as Partial<RidesObservabilityInput>;
  const dispatch: RidesDispatchFunnelMetrics = {
    ridesCreated: nonNeg(raw.dispatch?.ridesCreated),
    offersSent: nonNeg(raw.dispatch?.offersSent),
    offersAccepted: nonNeg(raw.dispatch?.offersAccepted),
    offersDeclined: nonNeg(raw.dispatch?.offersDeclined),
    offersExpired: nonNeg(raw.dispatch?.offersExpired),
    offersCancelled: nonNeg(raw.dispatch?.offersCancelled),
    ridesAssigned: nonNeg(raw.dispatch?.ridesAssigned),
    ridesCompleted: nonNeg(raw.dispatch?.ridesCompleted),
    ridesCancelled: nonNeg(raw.dispatch?.ridesCancelled),
    timeToAssignP95Ms: nonNeg(raw.dispatch?.timeToAssignP95Ms),
    timeToAssignCount: nonNeg(raw.dispatch?.timeToAssignCount),
  };
  const staleGps: RidesStaleGpsMetrics = {
    totalRiders: nonNeg(raw.staleGps?.totalRiders),
    staleRiders: nonNeg(raw.staleGps?.staleRiders),
  };
  const payment: RidesPaymentMetrics = {
    attempts: nonNeg(raw.payment?.attempts),
    paid: nonNeg(raw.payment?.paid),
    failed: nonNeg(raw.payment?.failed),
    pending: nonNeg(raw.payment?.pending),
  };
  const webhook: RidesWebhookMetrics = {
    queued: nonNeg(raw.webhook?.queued),
    processing: nonNeg(raw.webhook?.processing),
    failed: nonNeg(raw.webhook?.failed),
    deferred: nonNeg(raw.webhook?.deferred),
    dead: nonNeg(raw.webhook?.dead),
    oldestPendingAgeSec:
      raw.webhook?.oldestPendingAgeSec === null || raw.webhook?.oldestPendingAgeSec === undefined
        ? null
        : round2(nonNeg(raw.webhook.oldestPendingAgeSec)),
    ...(raw.webhook?.lastProcessedAt ? { lastProcessedAt: raw.webhook.lastProcessedAt } : {}),
  };
  const settlement: RidesSettlementMetrics = {
    available: raw.settlement?.available === true,
    unexplainedVariancePaise: nonNeg(raw.settlement?.unexplainedVariancePaise),
    exceptionCount: nonNeg(raw.settlement?.exceptionCount),
    ...(raw.settlement?.date ? { date: raw.settlement.date } : {}),
    ...(raw.settlement?.error ? { error: raw.settlement.error } : {}),
  };
  const ledger: RidesLedgerMetrics = {
    available: raw.ledger?.available === true,
    riderDriftCount: nonNeg(raw.ledger?.riderDriftCount),
    paymentDriftCount: nonNeg(raw.ledger?.paymentDriftCount),
    checkedRiders: nonNeg(raw.ledger?.checkedRiders),
    checkedPayments: nonNeg(raw.ledger?.checkedPayments),
    ...(raw.ledger?.error ? { error: raw.ledger.error } : {}),
  };
  const audit: RidesAuditChainMetrics = {
    available: raw.audit?.available === true,
    valid: raw.audit?.valid === true ? true : raw.audit?.valid === false ? false : null,
    checked: nonNeg(raw.audit?.checked),
    ...(raw.audit?.checkedAt ? { checkedAt: raw.audit.checkedAt } : {}),
    ...(raw.audit?.reason ? { reason: raw.audit.reason } : {}),
    ...(raw.audit?.error ? { error: raw.audit.error } : {}),
  };

  const rates: RidesObservabilityRates = {
    matchRate: ratio(dispatch.ridesAssigned, dispatch.ridesCreated),
    acceptRate: ratio(dispatch.offersAccepted, dispatch.offersSent),
    cancelRate: ratio(dispatch.ridesCancelled, dispatch.ridesCreated),
    staleGpsRate: ratio(staleGps.staleRiders, staleGps.totalRiders),
    paymentSuccessRate: ratio(payment.paid, payment.attempts),
  };
  const alerts: RidesObservabilityAlert[] = [];
  const nowIso = now.toISOString();
  const pushAlert = (
    code: string,
    severity: 'warning' | 'critical',
    title: string,
    message: string,
    metric: string,
    value: number | string | boolean | null,
    threshold: number | string | boolean | null,
    runbookId: string,
  ) => {
    alerts.push({
      code,
      severity,
      title,
      message,
      metric,
      value,
      threshold,
      runbookId,
      runbookTitle: RIDES_OBSERVABILITY_RUNBOOKS_BY_ID[runbookId]?.title ?? runbookId,
      detectedAt: nowIso,
    });
  };

  const slos: RidesSloStatus[] = [];
  const addSlo = (
    key: string,
    title: string,
    description: string,
    target: string,
    current: number | string | boolean | null,
    unit: string,
    status: RidesSloStatus['status'],
    sampleSize: number,
    runbookId: string,
  ) => {
    slos.push({
      key,
      title,
      description,
      target,
      current,
      unit,
      status,
      ok: status === 'healthy',
      sampleSize,
      runbookId,
    });
  };

  const matchStatus: RidesSloStatus['status'] =
    dispatch.ridesCreated < policy.minSamples
      ? 'unknown'
      : rates.matchRate < policy.matchRateCritical
        ? 'breached'
        : rates.matchRate < policy.matchRateWarn
          ? 'warning'
          : 'healthy';
  addSlo(
    'dispatch_match_rate',
    'Dispatch match rate',
    'Assigned rides / created rides in the window.',
    `>= ${policy.matchRateWarn} (critical < ${policy.matchRateCritical})`,
    rates.matchRate,
    'ratio',
    matchStatus,
    dispatch.ridesCreated,
    'match-rate-low',
  );
  if (matchStatus === 'breached' || matchStatus === 'warning') {
    pushAlert(
      'match_rate_low',
      matchStatus === 'breached' ? 'critical' : 'warning',
      'Match rate below SLO',
      `Match rate ${(rates.matchRate * 100).toFixed(1)}% (${dispatch.ridesAssigned}/${dispatch.ridesCreated}) is below ${policy.matchRateWarn * 100}% target.`,
      'match_rate',
      rates.matchRate,
      matchStatus === 'breached' ? policy.matchRateCritical : policy.matchRateWarn,
      'match-rate-low',
    );
  }

  const acceptStatus: RidesSloStatus['status'] =
    dispatch.offersSent < policy.minSamples
      ? 'unknown'
      : rates.acceptRate < policy.acceptRateCritical
        ? 'breached'
        : rates.acceptRate < policy.acceptRateWarn
          ? 'warning'
          : 'healthy';
  addSlo(
    'offer_accept_rate',
    'Offer accept rate',
    'Accepted offers / sent offers in the window.',
    `>= ${policy.acceptRateWarn} (critical < ${policy.acceptRateCritical})`,
    rates.acceptRate,
    'ratio',
    acceptStatus,
    dispatch.offersSent,
    'accept-rate-low',
  );
  if (acceptStatus === 'breached' || acceptStatus === 'warning') {
    pushAlert(
      'accept_rate_low',
      acceptStatus === 'breached' ? 'critical' : 'warning',
      'Offer accept rate below SLO',
      `Accept rate ${(rates.acceptRate * 100).toFixed(1)}% (${dispatch.offersAccepted}/${dispatch.offersSent}) is below ${policy.acceptRateWarn * 100}% target.`,
      'accept_rate',
      rates.acceptRate,
      acceptStatus === 'breached' ? policy.acceptRateCritical : policy.acceptRateWarn,
      'accept-rate-low',
    );
  }

  const cancelStatus: RidesSloStatus['status'] =
    dispatch.ridesCreated < policy.minSamples
      ? 'unknown'
      : rates.cancelRate > policy.cancelRateCritical
        ? 'breached'
        : rates.cancelRate > policy.cancelRateWarn
          ? 'warning'
          : 'healthy';
  addSlo(
    'ride_cancel_rate',
    'Ride cancel rate',
    'Cancelled rides / created rides in the window.',
    `<= ${policy.cancelRateWarn} (critical > ${policy.cancelRateCritical})`,
    rates.cancelRate,
    'ratio',
    cancelStatus,
    dispatch.ridesCreated,
    'cancel-rate-high',
  );
  if (cancelStatus === 'breached' || cancelStatus === 'warning') {
    pushAlert(
      'cancel_rate_high',
      cancelStatus === 'breached' ? 'critical' : 'warning',
      'Ride cancel rate above SLO',
      `Cancel rate ${(rates.cancelRate * 100).toFixed(1)}% (${dispatch.ridesCancelled}/${dispatch.ridesCreated}) exceeds ${policy.cancelRateWarn * 100}% target.`,
      'cancel_rate',
      rates.cancelRate,
      cancelStatus === 'breached' ? policy.cancelRateCritical : policy.cancelRateWarn,
      'cancel-rate-high',
    );
  }

  const staleStatus: RidesSloStatus['status'] =
    staleGps.totalRiders < policy.minSamples
      ? 'unknown'
      : rates.staleGpsRate > policy.staleGpsRateCritical
        ? 'breached'
        : rates.staleGpsRate > policy.staleGpsRateWarn
          ? 'warning'
          : 'healthy';
  addSlo(
    'stale_gps_rate',
    'Stale GPS rate',
    'Stale/mock/missing-location riders / known rider presence rows.',
    `<= ${policy.staleGpsRateWarn} (critical > ${policy.staleGpsRateCritical})`,
    rates.staleGpsRate,
    'ratio',
    staleStatus,
    staleGps.totalRiders,
    'stale-gps',
  );
  if (staleStatus === 'breached' || staleStatus === 'warning') {
    pushAlert(
      'stale_gps_rate_high',
      staleStatus === 'breached' ? 'critical' : 'warning',
      'Stale GPS rate above SLO',
      `Stale GPS rate ${(rates.staleGpsRate * 100).toFixed(1)}% (${staleGps.staleRiders}/${staleGps.totalRiders}) exceeds ${policy.staleGpsRateWarn * 100}% target.`,
      'stale_gps_rate',
      rates.staleGpsRate,
      staleStatus === 'breached' ? policy.staleGpsRateCritical : policy.staleGpsRateWarn,
      'stale-gps',
    );
  }

  const paymentStatus: RidesSloStatus['status'] =
    payment.attempts < policy.minSamples
      ? 'unknown'
      : rates.paymentSuccessRate < policy.paymentSuccessCritical
        ? 'breached'
        : rates.paymentSuccessRate < policy.paymentSuccessWarn
          ? 'warning'
          : 'healthy';
  addSlo(
    'payment_success_rate',
    'Payment success rate',
    'Paid payment intents / attempted payment intents in the window.',
    `>= ${policy.paymentSuccessWarn} (critical < ${policy.paymentSuccessCritical})`,
    rates.paymentSuccessRate,
    'ratio',
    paymentStatus,
    payment.attempts,
    'payment-success-low',
  );
  if (paymentStatus === 'breached' || paymentStatus === 'warning') {
    pushAlert(
      'payment_success_low',
      paymentStatus === 'breached' ? 'critical' : 'warning',
      'Payment success rate below SLO',
      `Payment success ${(rates.paymentSuccessRate * 100).toFixed(1)}% (${payment.paid}/${payment.attempts}) is below ${policy.paymentSuccessWarn * 100}% target.`,
      'payment_success_rate',
      rates.paymentSuccessRate,
      paymentStatus === 'breached'
        ? policy.paymentSuccessCritical
        : policy.paymentSuccessWarn,
      'payment-success-low',
    );
  }

  const assignStatus: RidesSloStatus['status'] =
    dispatch.timeToAssignCount < policy.minSamples
      ? 'unknown'
      : dispatch.timeToAssignP95Ms > policy.assignP95CriticalMs
        ? 'breached'
        : dispatch.timeToAssignP95Ms > policy.assignP95WarnMs
          ? 'warning'
          : 'healthy';
  addSlo(
    'dispatch_assign_latency_p95',
    'Time-to-assign p95',
    'Ride created -> driver assigned p95 latency.',
    `<= ${policy.assignP95WarnMs}ms (critical > ${policy.assignP95CriticalMs}ms)`,
    dispatch.timeToAssignP95Ms,
    'ms',
    assignStatus,
    dispatch.timeToAssignCount,
    'dispatch-funnel',
  );
  if (assignStatus === 'breached' || assignStatus === 'warning') {
    pushAlert(
      'assignment_p95_high',
      assignStatus === 'breached' ? 'critical' : 'warning',
      'Dispatch assignment p95 latency high',
      `Time-to-assign p95 ${dispatch.timeToAssignP95Ms}ms exceeds ${policy.assignP95WarnMs}ms target.`,
      'time_to_assign_p95_ms',
      dispatch.timeToAssignP95Ms,
      assignStatus === 'breached' ? policy.assignP95CriticalMs : policy.assignP95WarnMs,
      'dispatch-funnel',
    );
  }

  const oldestLag = webhook.oldestPendingAgeSec ?? 0;
  const webhookLagStatus: RidesSloStatus['status'] =
    webhook.oldestPendingAgeSec === null
      ? 'healthy'
      : oldestLag > policy.webhookLagCriticalSec
        ? 'breached'
        : oldestLag > policy.webhookLagWarnSec
          ? 'warning'
          : 'healthy';
  addSlo(
    'webhook_lag_seconds',
    'Webhook processing lag',
    'Age of the oldest queued/processing/failed/deferred webhook row.',
    `<= ${policy.webhookLagWarnSec}s (critical > ${policy.webhookLagCriticalSec}s)`,
    oldestLag,
    'seconds',
    webhookLagStatus,
    webhook.queued + webhook.processing + webhook.failed + webhook.deferred,
    'webhook-lag',
  );
  if (webhookLagStatus === 'breached' || webhookLagStatus === 'warning') {
    pushAlert(
      'webhook_lag_high',
      webhookLagStatus === 'breached' ? 'critical' : 'warning',
      'Webhook lag high',
      `Oldest pending webhook is ${oldestLag}s old (target <= ${policy.webhookLagWarnSec}s).`,
      'webhook_lag_seconds',
      oldestLag,
      webhookLagStatus === 'breached'
        ? policy.webhookLagCriticalSec
        : policy.webhookLagWarnSec,
      'webhook-lag',
    );
  }

  const webhookDeadStatus: RidesSloStatus['status'] =
    webhook.dead > policy.webhookDeadMax ? 'breached' : 'healthy';
  addSlo(
    'webhook_dead_letters_zero',
    'Webhook dead-letter queue zero',
    'Dead-lettered payment/settlement webhook rows.',
    `<= ${policy.webhookDeadMax}`,
    webhook.dead,
    'count',
    webhookDeadStatus,
    webhook.dead,
    'webhook-lag',
  );
  if (webhookDeadStatus === 'breached') {
    pushAlert(
      'webhook_dlq_nonzero',
      'critical',
      'Webhook dead-letter rows exist',
      `${webhook.dead} dead-lettered webhook event(s) require inspection/replay.`,
      'webhook_dead',
      webhook.dead,
      policy.webhookDeadMax,
      'webhook-lag',
    );
  }
  const webhookBacklog = webhook.queued + webhook.processing + webhook.failed + webhook.deferred;
  if (webhookBacklog >= policy.webhookBacklogWarn) {
    pushAlert(
      'webhook_backlog_high',
      'warning',
      'Webhook backlog high',
      `${webhookBacklog} pending webhook rows exceed backlog warning threshold ${policy.webhookBacklogWarn}.`,
      'webhook_backlog',
      webhookBacklog,
      policy.webhookBacklogWarn,
      'webhook-lag',
    );
  }

  const settlementStatus: RidesSloStatus['status'] = !settlement.available
    ? 'unknown'
    : settlement.unexplainedVariancePaise > policy.settlementVarianceMaxPaise
      ? 'breached'
      : 'healthy';
  addSlo(
    'settlement_variance_zero',
    'Settlement variance zero',
    'Daily provider/financial/transfer/ledger/bank reconciliation unexplained variance.',
    `<= ${policy.settlementVarianceMaxPaise} paise`,
    settlement.unexplainedVariancePaise,
    'paise',
    settlementStatus,
    settlement.exceptionCount,
    'settlement-variance',
  );
  if (settlementStatus === 'breached') {
    pushAlert(
      'settlement_variance_detected',
      'critical',
      'Settlement reconciliation variance detected',
      `Unexplained settlement variance ${settlement.unexplainedVariancePaise} paise with ${settlement.exceptionCount} exception(s).`,
      'settlement_unexplained_variance_paise',
      settlement.unexplainedVariancePaise,
      policy.settlementVarianceMaxPaise,
      'settlement-variance',
    );
  }

  const ledgerDriftTotal = ledger.riderDriftCount + ledger.paymentDriftCount;
  const ledgerStatus: RidesSloStatus['status'] = !ledger.available
    ? 'unknown'
    : ledgerDriftTotal > policy.ledgerDriftMax
      ? 'breached'
      : 'healthy';
  addSlo(
    'ledger_drift_zero',
    'Ledger drift zero',
    'Rider materialized balance drift + payment completion ledger drift.',
    `<= ${policy.ledgerDriftMax}`,
    ledgerDriftTotal,
    'count',
    ledgerStatus,
    ledger.checkedRiders + ledger.checkedPayments,
    'ledger-drift',
  );
  if (ledgerStatus === 'breached') {
    pushAlert(
      'ledger_drift_detected',
      'critical',
      'Ledger drift detected',
      `Ledger drift found: rider=${ledger.riderDriftCount}, payment=${ledger.paymentDriftCount}.`,
      'ledger_drift_count',
      ledgerDriftTotal,
      policy.ledgerDriftMax,
      'ledger-drift',
    );
  }

  const auditStatus: RidesSloStatus['status'] = !audit.available
    ? 'unknown'
    : audit.valid === false
      ? 'breached'
      : audit.valid === true
        ? 'healthy'
        : 'unknown';
  addSlo(
    'audit_chain_valid',
    'Audit hash chain valid',
    'Tenant audit log hash-chain verification.',
    'valid=true',
    audit.valid,
    'boolean',
    auditStatus,
    audit.checked,
    'audit-chain',
  );
  if (auditStatus === 'breached') {
    pushAlert(
      'audit_chain_invalid',
      'critical',
      'Audit chain invalid',
      `Audit hash chain verification failed${audit.reason ? ` (${audit.reason})` : ''} after ${audit.checked} entries.`,
      'audit_chain_valid',
      false,
      true,
      'audit-chain',
    );
  } else if (policy.auditChainRequired && !audit.available) {
    pushAlert(
      'audit_chain_unavailable',
      'warning',
      'Audit chain status unavailable',
      `Audit chain verification could not be read${audit.error ? `: ${audit.error}` : ''}.`,
      'audit_chain_available',
      false,
      true,
      'audit-chain',
    );
  }

  if (!settlement.available) {
    pushAlert(
      'settlement_reconciliation_unavailable',
      'warning',
      'Settlement reconciliation unavailable',
      `Settlement reconciliation snapshot could not be read${settlement.error ? `: ${settlement.error}` : ''}.`,
      'settlement_available',
      false,
      true,
      'settlement-variance',
    );
  }
  if (!ledger.available) {
    pushAlert(
      'ledger_reconciliation_unavailable',
      'warning',
      'Ledger reconciliation unavailable',
      `Ledger reconciliation snapshot could not be read${ledger.error ? `: ${ledger.error}` : ''}.`,
      'ledger_available',
      false,
      true,
      'ledger-drift',
    );
  }

  const overallStatus: RidesObservabilityResult['overallStatus'] = alerts.some(
    (alert) => alert.severity === 'critical',
  )
    ? 'critical'
    : alerts.length > 0
      ? 'warning'
      : 'healthy';

  return {
    generatedAt: raw.generatedAt || nowIso,
    ...(raw.companyId ? { companyId: raw.companyId } : {}),
    windowMinutes: policy.windowMinutes,
    overallStatus,
    policy,
    onCall: resolveRidesOnCallPolicy(env),
    rates,
    slos,
    alerts,
    runbooks: RIDES_OBSERVABILITY_RUNBOOKS.map((runbook) => ({
      ...runbook,
      steps: [...runbook.steps],
    })),
    summary: {
      generatedAt: nowIso,
      ...(raw.companyId ? { companyId: raw.companyId } : {}),
      dispatch,
      staleGps,
      payment,
      webhook,
      settlement,
      ledger,
      audit,
    },
  };
}
