import { findNotificationEventDefinition } from './notification-event-catalog';

/**
 * Notification delivery observability, alerting, rollout and ops rules
 * (Phase 6, pure).
 *
 * Inputs are bounded, sanitized `notification_deliveries` rows plus optional
 * push-device/presence summaries (never push tokens, raw payloads or PII
 * dumps). The same evaluator powers the admin ops endpoints, the
 * `/health/metrics` + `/health/slo` snapshots, the ops report CLI and tests,
 * so alert thresholds and runbook mappings stay explainable and frozen.
 */

export const NOTIFICATION_OBSERVABILITY_CHANNELS = ['push', 'inbox', 'sms'] as const;
export type NotificationObsChannel = (typeof NOTIFICATION_OBSERVABILITY_CHANNELS)[number];

export const NOTIFICATION_DELIVERY_STATUSES = ['sent', 'skipped', 'failed', 'dead'] as const;
export type NotificationObsStatus = (typeof NOTIFICATION_DELIVERY_STATUSES)[number];

export interface NotificationObservabilityRunbook {
  id: string;
  title: string;
  summary: string;
  steps: string[];
}

export const NOTIFICATION_OBSERVABILITY_RUNBOOKS: NotificationObservabilityRunbook[] = [
  {
    id: 'notification-delivery-health',
    title: 'Mobile push delivery failures / dead tokens',
    summary: 'Push failure rate or dead-token deliveries exceed the alert threshold.',
    steps: [
      'Open GET /api/v1/admin/engagement/notifications/health (or the ops report CLI) and inspect byEvent/byChannel plus recentFailures for the failing event(s) and error codes.',
      'Verify FCM HTTP v1 credentials/readiness (GET /api/v1/admin/engagement/notifications/rollout) and confirm RIDES_PUSH_ENABLED matches the intended rollout stage.',
      'Check invalid/dead tokens: PushDevicesService prunes permanent FCM errors; ask affected customers/captains to reopen the app/re-register if device coverage is low.',
      'Use GET /api/v1/admin/engagement/notifications/deliveries with event/status filters to confirm recovery; re-run the report CLI and verify alerts clear before closing.',
      'Never fabricate a sent status or edit notification_deliveries rows; inbox rows and delivery logs are append-only evidence.',
    ],
  },
  {
    id: 'notification-provider-unavailable',
    title: 'FCM v1 provider unavailable (fail-closed skips)',
    summary: 'Push rows are being skipped with PROVIDER_UNAVAILABLE / fcm_v1_unavailable.',
    steps: [
      'Check rollout endpoint FCM readiness: FCM_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS must be configured with a valid project; RIDES_PUSH_ENABLED gates the transport.',
      'Verify deployment secrets/env on every API pod (no local credentials are committed) and check service-account permissions/API enablement for Firebase Cloud Messaging.',
      'Remember the pipeline fails closed: inbox rows + `notification_deliveries` skipped rows are still written and domain writes never fail; no manual retry flag is required once credentials are fixed.',
      'After fixing credentials, send a controlled test notification or observe the next transactional event; confirm failed/skipped rate returns to zero in health metrics.',
      'Do not disable quiet-hours/preference gates to compensate for a provider outage; critical categories already bypass quiet hours.',
    ],
  },
  {
    id: 'notification-inbox-failures',
    title: 'Unified inbox persistence failures',
    summary: 'Inbox channel deliveries are failing (Mongo/write/reconciliation issue).',
    steps: [
      'Check /api/v1/health/ready and MongoDB health; inbox failures usually indicate database connectivity/write pressure rather than a user preference issue.',
      'Inspect recentFailures and deliveries for channel=inbox, errorCode/reason; verify unique index ux_in_app_notifications_notification_id is intact.',
      'Confirm duplicate-key replays are logged as skipped/duplicate (not failed) and that inbox writes remain idempotent via deterministic notificationId.',
      'After database recovery, verify subsequent inbox deliveries are sent and patients/clients see inbox rows; do not rewrite failed delivery evidence.',
    ],
  },
  {
    id: 'notification-critical-event-failure',
    title: 'Critical notification event failed',
    summary: 'A catalog-critical event (critical=true) has failed/dead delivery rows.',
    steps: [
      'Identify the event, audience, channel and errorCode in health recentFailures / deliveries; critical events include safety, offer and payment-pending alerts.',
      'Check provider availability (FCM) and device coverage for the affected principal; critical events bypass quiet hours but still respect explicit push-category mutes for push (inbox remains).',
      'For safety/offer events verify the parent domain flow recorded the event and that inbox/in-app delivery is present if push failed.',
      'Escalate to on-call/engineering if critical failures persist after provider/device checks; preserve notificationId + provider message/error codes as evidence.',
    ],
  },
  {
    id: 'notification-observability',
    title: 'Notification observability unavailable or truncated',
    summary: 'Delivery aggregation could not query MongoDB or hit the bounded row cap.',
    steps: [
      'Check MongoDB health and the notification_deliveries indexes (ux_notification_deliveries_notification_device_channel, ix_notification_deliveries_company_created, ix_notification_deliveries_event_created).',
      'If the response reports truncated=true, lower NOTIFICATION_OBS_WINDOW_MINUTES or raise NOTIFICATION_OBS_MAX_ROWS conservatively; do not run unbounded collection scans in production.',
      'Unavailable snapshots never throw into health/domain flows; alerts are degraded to warning until the next successful aggregation.',
      'Re-run the ops report CLI after fixing the read path and verify metrics/alert counts recover.',
    ],
  },
  {
    id: 'notification-rollout-preflight',
    title: 'Staged rollout / flag mismatch or missing device coverage',
    summary: 'Feature flags, FCM credentials or registered devices do not match the intended rollout stage.',
    steps: [
      'Open GET /api/v1/admin/engagement/notifications/rollout and review flags, fcm.pushState, scheduler status and device coverage checks.',
      'Keep RIDES_PUSH_ENABLED=false for inbox-only; enable transaction push only after FCM credentials are configured on all pods and at least one customer + captain device is active.',
      'Enable engagement pushes (and daily cadence) only after mobile builds with the unified pushPolicy/background handlers are live; NOTIFICATION_DAILY_PUSHES_ENABLED falls back to ENGAGEMENT_PUSHES_ENABLED when unset.',
      'For rollback set the flag false (no destructive migration); inbox history, preferences and delivery logs remain available.',
      'Confirm checks return ready/degraded as intended and record evidence; live device verification still requires a dev build with real FCM credentials.',
    ],
  },
];

export const NOTIFICATION_OBSERVABILITY_RUNBOOKS_BY_ID: Record<
  string,
  NotificationObservabilityRunbook
> = Object.fromEntries(
  NOTIFICATION_OBSERVABILITY_RUNBOOKS.map((runbook) => [runbook.id, runbook]),
);

export interface NotificationObservabilityPolicy {
  windowMinutes: number;
  minSamples: number;
  maxRows: number;
  cacheMs: number;
  pushFailureWarn: number;
  pushFailureCritical: number;
  providerUnavailableWarn: number;
  providerUnavailableCritical: number;
  inboxFailureWarn: number;
  inboxFailureCritical: number;
  criticalFailureMax: number;
}

export const NOTIFICATION_OBSERVABILITY_DEFAULTS = {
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
} as const;

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  const parsed = new Date(String(value));
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function iso(value: unknown): string | undefined {
  return asDate(value)?.toISOString();
}

function clampNumber(value: number, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function envNumber(
  env: NodeJS.ProcessEnv | undefined,
  key: string,
  fallback: number,
  min: number,
  max: number,
  integer = false,
): number {
  const raw = env?.[key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return clampNumber(integer ? Math.trunc(parsed) : parsed, fallback, min, max);
}

function envFlag(value: unknown): boolean {
  const text = clean(value).toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(text);
}

function envExactTrue(value: unknown): boolean {
  return clean(value).toLowerCase() === 'true';
}

export function resolveNotificationObservabilityPolicy(
  env: NodeJS.ProcessEnv = process.env,
): NotificationObservabilityPolicy {
  const pushFailureWarn = envNumber(
    env,
    'NOTIFICATION_OBS_PUSH_FAILURE_WARN',
    NOTIFICATION_OBSERVABILITY_DEFAULTS.pushFailureWarn,
    0,
    1,
  );
  const pushFailureCriticalRaw = envNumber(
    env,
    'NOTIFICATION_OBS_PUSH_FAILURE_CRITICAL',
    NOTIFICATION_OBSERVABILITY_DEFAULTS.pushFailureCritical,
    0,
    1,
  );
  const providerWarn = envNumber(
    env,
    'NOTIFICATION_OBS_PROVIDER_UNAVAILABLE_WARN',
    NOTIFICATION_OBSERVABILITY_DEFAULTS.providerUnavailableWarn,
    0,
    1,
  );
  const providerCriticalRaw = envNumber(
    env,
    'NOTIFICATION_OBS_PROVIDER_UNAVAILABLE_CRITICAL',
    NOTIFICATION_OBSERVABILITY_DEFAULTS.providerUnavailableCritical,
    0,
    1,
  );
  const inboxWarn = envNumber(
    env,
    'NOTIFICATION_OBS_INBOX_FAILURE_WARN',
    NOTIFICATION_OBSERVABILITY_DEFAULTS.inboxFailureWarn,
    0,
    1,
  );
  const inboxCriticalRaw = envNumber(
    env,
    'NOTIFICATION_OBS_INBOX_FAILURE_CRITICAL',
    NOTIFICATION_OBSERVABILITY_DEFAULTS.inboxFailureCritical,
    0,
    1,
  );
  return {
    windowMinutes: envNumber(
      env,
      'NOTIFICATION_OBS_WINDOW_MINUTES',
      NOTIFICATION_OBSERVABILITY_DEFAULTS.windowMinutes,
      5,
      1440,
    ),
    minSamples: envNumber(
      env,
      'NOTIFICATION_OBS_MIN_SAMPLES',
      NOTIFICATION_OBSERVABILITY_DEFAULTS.minSamples,
      1,
      10_000,
      true,
    ),
    maxRows: envNumber(
      env,
      'NOTIFICATION_OBS_MAX_ROWS',
      NOTIFICATION_OBSERVABILITY_DEFAULTS.maxRows,
      100,
      200_000,
      true,
    ),
    cacheMs: envNumber(
      env,
      'NOTIFICATION_OBS_CACHE_MS',
      NOTIFICATION_OBSERVABILITY_DEFAULTS.cacheMs,
      0,
      300_000,
      true,
    ),
    pushFailureWarn,
    pushFailureCritical: Math.max(pushFailureWarn, pushFailureCriticalRaw),
    providerUnavailableWarn: providerWarn,
    providerUnavailableCritical: Math.max(providerWarn, providerCriticalRaw),
    inboxFailureWarn: inboxWarn,
    inboxFailureCritical: Math.max(inboxWarn, inboxCriticalRaw),
    criticalFailureMax: envNumber(
      env,
      'NOTIFICATION_OBS_CRITICAL_FAILURE_MAX',
      NOTIFICATION_OBSERVABILITY_DEFAULTS.criticalFailureMax,
      0,
      1_000_000,
      true,
    ),
  };
}

export interface NotificationDeliveryRecord {
  notificationId?: string;
  companyId?: string;
  channel?: string;
  event?: string;
  audience?: string;
  principalId?: string;
  deviceId?: string;
  platform?: string;
  status?: string;
  provider?: string;
  providerMessageId?: string;
  errorCode?: string;
  reason?: string;
  attempts?: number;
  lastAttemptAt?: Date | string;
  sentAt?: Date | string;
  createdAt?: Date | string;
}

export interface NotificationChannelCounts {
  total: number;
  sent: number;
  skipped: number;
  failed: number;
  dead: number;
}

export interface NotificationChannelStats extends NotificationChannelCounts {
  channel: string;
  successRatePct: number;
  failureRatePct: number;
  skipRatePct: number;
  topErrors: Array<{ code: string; count: number }>;
  topReasons: Array<{ reason: string; count: number }>;
}

export interface NotificationEventStats {
  event: string;
  audience: string;
  critical: boolean;
  total: number;
  sent: number;
  skipped: number;
  failed: number;
  dead: number;
  failureRatePct: number;
  channels: Record<NotificationObsChannel, NotificationChannelCounts>;
}

export interface NotificationObservabilityAlert {
  code: string;
  severity: 'warning' | 'critical';
  message: string;
  metric: string;
  value: number;
  threshold: number;
  runbookId: string;
  runbookTitle: string;
}

export interface NotificationObservabilitySnapshot {
  generatedAt: string;
  companyId: string | null;
  available: boolean;
  overallStatus: 'healthy' | 'warning' | 'critical' | 'unknown';
  windowMinutes: number;
  windowFrom: string;
  windowTo: string;
  policy: NotificationObservabilityPolicy;
  dataQuality: {
    rowsConsidered: number;
    truncated: boolean;
    minSamples: number;
    pushResultSamples: number;
    inboxResultSamples: number;
    sufficientPushSamples: boolean;
    sufficientInboxSamples: boolean;
  };
  summary: {
    totalDeliveries: number;
    uniqueNotifications: number;
    push: NotificationChannelCounts & { providerUnavailable: number };
    inbox: NotificationChannelCounts;
    sms: NotificationChannelCounts;
    criticalEventFailures: number;
  };
  rates: {
    pushSuccessRate: number;
    pushFailureRate: number;
    providerUnavailableRate: number;
    inboxSuccessRate: number;
    inboxFailureRate: number;
  };
  byChannel: NotificationChannelStats[];
  byEvent: NotificationEventStats[];
  recentFailures: Array<Record<string, any>>;
  alerts: NotificationObservabilityAlert[];
  runbooks: NotificationObservabilityRunbook[];
}

function emptyChannelCounts(): NotificationChannelCounts {
  return { total: 0, sent: 0, skipped: 0, failed: 0, dead: 0 };
}

function pct(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  return Math.round((Math.max(0, numerator) / denominator) * 1000) / 10;
}

function rate(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  return Math.round((Math.max(0, numerator) / denominator) * 10000) / 10000;
}

function normalizeChannel(value: unknown): NotificationObsChannel | string {
  const channel = clean(value).toLowerCase();
  return (NOTIFICATION_OBSERVABILITY_CHANNELS as readonly string[]).includes(channel)
    ? channel
    : channel || 'unknown';
}

function normalizeStatus(value: unknown): NotificationObsStatus | 'other' {
  const status = clean(value).toLowerCase();
  return (NOTIFICATION_DELIVERY_STATUSES as readonly string[]).includes(status)
    ? (status as NotificationObsStatus)
    : 'other';
}

function isProviderUnavailable(row: NotificationDeliveryRecord): boolean {
  if (normalizeChannel(row?.channel) !== 'push') return false;
  if (normalizeStatus(row?.status) !== 'skipped') return false;
  return (
    clean(row?.provider).toLowerCase() === 'fcm_v1_unavailable' ||
    clean(row?.errorCode).toUpperCase() === 'PROVIDER_UNAVAILABLE'
  );
}

function sanitizeRecentFailure(row: NotificationDeliveryRecord): Record<string, any> {
  return {
    notificationId: clean(row?.notificationId),
    ...(clean(row?.companyId) ? { companyId: clean(row.companyId) } : {}),
    event: clean(row?.event),
    audience: clean(row?.audience),
    channel: normalizeChannel(row?.channel),
    deviceId: clean(row?.deviceId),
    ...(clean(row?.platform) ? { platform: clean(row.platform) } : {}),
    status: normalizeStatus(row?.status),
    ...(clean(row?.provider) ? { provider: clean(row.provider) } : {}),
    ...(clean(row?.errorCode) ? { errorCode: clean(row.errorCode) } : {}),
    ...(clean(row?.reason) ? { reason: clean(row.reason) } : {}),
    attempts: Math.max(0, Math.trunc(Number(row?.attempts) || 0)),
    ...(iso(row?.lastAttemptAt) ? { lastAttemptAt: iso(row.lastAttemptAt) } : {}),
    ...(iso(row?.sentAt) ? { sentAt: iso(row.sentAt) } : {}),
    ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
  };
}

function sortedTop(map: Map<string, number>, keyName: string, limit = 5): Array<Record<string, any>> {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([value, count]) => ({ [keyName]: value, count }));
}

function makeAlert(
  code: string,
  severity: 'warning' | 'critical',
  message: string,
  metric: string,
  value: number,
  threshold: number,
  runbookId: string,
): NotificationObservabilityAlert {
  return {
    code,
    severity,
    message,
    metric,
    value,
    threshold,
    runbookId,
    runbookTitle: NOTIFICATION_OBSERVABILITY_RUNBOOKS_BY_ID[runbookId]?.title ?? runbookId,
  };
}

export interface NotificationObservabilityInput {
  companyId?: string;
  rows: NotificationDeliveryRecord[];
  now?: Date | string;
  env?: NodeJS.ProcessEnv;
  windowMinutes?: number;
  truncated?: boolean;
  available?: boolean;
  unavailableReason?: string;
}

export function evaluateNotificationObservability(
  input: NotificationObservabilityInput,
): NotificationObservabilitySnapshot {
  const policy = resolveNotificationObservabilityPolicy(input?.env ?? process.env);
  const windowMinutes = Math.min(
    1440,
    Math.max(
      5,
      Math.trunc(Number(input?.windowMinutes) || policy.windowMinutes || 60),
    ),
  );
  const now = asDate(input?.now) ?? new Date();
  const from = new Date(now.getTime() - windowMinutes * 60_000);
  const companyId = clean(input?.companyId) || null;
  const available = input?.available !== false;
  const allRows = Array.isArray(input?.rows) ? input.rows : [];
  const rows = allRows.filter((row) => {
    if (!row || typeof row !== 'object') return false;
    if (companyId && clean(row.companyId) && clean(row.companyId) !== companyId) return false;
    const at = asDate(row.createdAt) ?? asDate(row.lastAttemptAt) ?? asDate(row.sentAt);
    return Boolean(at && at.getTime() >= from.getTime() && at.getTime() <= now.getTime());
  });

  const channelStats = new Map<
    string,
    NotificationChannelCounts & { errors: Map<string, number>; reasons: Map<string, number> }
  >();
  const ensureChannel = (channel: string) => {
    let entry = channelStats.get(channel);
    if (!entry) {
      entry = { ...emptyChannelCounts(), errors: new Map(), reasons: new Map() };
      channelStats.set(channel, entry);
    }
    return entry;
  };
  for (const channel of NOTIFICATION_OBSERVABILITY_CHANNELS) ensureChannel(channel);

  const eventMap = new Map<
    string,
    {
      event: string;
      audience: string;
      critical: boolean;
      total: number;
      sent: number;
      skipped: number;
      failed: number;
      dead: number;
      channels: Record<NotificationObsChannel, NotificationChannelCounts>;
    }
  >();
  const uniqueNotifications = new Set<string>();
  const recentFailureRows: Array<{ row: NotificationDeliveryRecord; at: Date }> = [];
  let criticalEventFailures = 0;

  for (const raw of rows) {
    const channel = normalizeChannel(raw.channel);
    const status = normalizeStatus(raw.status);
    const event = clean(raw.event).toLowerCase();
    const audience = clean(raw.audience).toLowerCase() || 'unknown';
    const notificationId = clean(raw.notificationId);
    if (notificationId) uniqueNotifications.add(notificationId);

    const channelEntry = ensureChannel(channel);
    channelEntry.total += 1;
    if (status === 'sent') channelEntry.sent += 1;
    else if (status === 'skipped') channelEntry.skipped += 1;
    else if (status === 'failed') channelEntry.failed += 1;
    else if (status === 'dead') channelEntry.dead += 1;

    const errorCode = clean(raw.errorCode);
    if (errorCode && (status === 'failed' || status === 'dead')) {
      channelEntry.errors.set(errorCode, (channelEntry.errors.get(errorCode) ?? 0) + 1);
    }
    const reason = clean(raw.reason);
    if (reason && status !== 'sent') {
      channelEntry.reasons.set(reason, (channelEntry.reasons.get(reason) ?? 0) + 1);
    }

    const def = findNotificationEventDefinition(audience as any, event);
    const critical = def?.critical === true;
    const eventKey = `${audience}|${event}`;
    let eventEntry = eventMap.get(eventKey);
    if (!eventEntry) {
      eventEntry = {
        event,
        audience,
        critical,
        total: 0,
        sent: 0,
        skipped: 0,
        failed: 0,
        dead: 0,
        channels: {
          push: emptyChannelCounts(),
          inbox: emptyChannelCounts(),
          sms: emptyChannelCounts(),
        },
      };
      eventMap.set(eventKey, eventEntry);
    }
    eventEntry.total += 1;
    if (status === 'sent') eventEntry.sent += 1;
    else if (status === 'skipped') eventEntry.skipped += 1;
    else if (status === 'failed') eventEntry.failed += 1;
    else if (status === 'dead') eventEntry.dead += 1;
    if (
      eventEntry.channels[channel as NotificationObsChannel] &&
      status !== 'other'
    ) {
      const bucket = eventEntry.channels[channel as NotificationObsChannel];
      bucket.total += 1;
      bucket[status] += 1;
    }
    if (status === 'failed' || status === 'dead') {
      if (critical) criticalEventFailures += 1;
      recentFailureRows.push({
        row: raw,
        at: asDate(raw.createdAt) ?? asDate(raw.lastAttemptAt) ?? asDate(raw.sentAt) ?? now,
      });
    }
  }

  const pushCounts = ensureChannel('push');
  const inboxCounts = ensureChannel('inbox');
  const smsCounts = ensureChannel('sms');

  let pushProviderUnavailable = 0;
  for (const raw of rows) {
    if (available && isProviderUnavailable(raw)) pushProviderUnavailable += 1;
  }

  const pushResults = pushCounts.sent + pushCounts.failed + pushCounts.dead;
  const pushEligible = pushResults + pushProviderUnavailable;
  const pushFailureRate = rate(pushCounts.failed + pushCounts.dead, pushResults);
  const pushSuccessRate = rate(pushCounts.sent, pushEligible);
  const providerUnavailableRate = rate(pushProviderUnavailable, pushEligible);
  const inboxResults = inboxCounts.sent + inboxCounts.failed + inboxCounts.dead;
  const inboxFailureRate = rate(inboxCounts.failed + inboxCounts.dead, inboxResults);
  const inboxSuccessRate = rate(inboxCounts.sent, inboxResults);

  const byChannel: NotificationChannelStats[] = [
    ...NOTIFICATION_OBSERVABILITY_CHANNELS,
    ...[...channelStats.keys()].filter(
      (channel) => !(NOTIFICATION_OBSERVABILITY_CHANNELS as readonly string[]).includes(channel),
    ),
  ].map((channel) => {
    const entry = ensureChannel(channel);
    const results = entry.sent + entry.failed + entry.dead;
    return {
      channel,
      total: entry.total,
      sent: entry.sent,
      skipped: entry.skipped,
      failed: entry.failed,
      dead: entry.dead,
      successRatePct: pct(entry.sent, results),
      failureRatePct: pct(entry.failed + entry.dead, results),
      skipRatePct: pct(entry.skipped, entry.total),
      topErrors: sortedTop(entry.errors, 'code') as Array<{ code: string; count: number }>,
      topReasons: sortedTop(entry.reasons, 'reason') as Array<{ reason: string; count: number }>,
    };
  });

  const byEvent: NotificationEventStats[] = [...eventMap.values()]
    .sort((a, b) => {
      if (a.critical !== b.critical) return a.critical ? -1 : 1;
      return b.total - a.total || a.event.localeCompare(b.event) || a.audience.localeCompare(b.audience);
    })
    .map((entry) => {
      const results = entry.sent + entry.failed + entry.dead;
      return {
        event: entry.event,
        audience: entry.audience,
        critical: entry.critical,
        total: entry.total,
        sent: entry.sent,
        skipped: entry.skipped,
        failed: entry.failed,
        dead: entry.dead,
        failureRatePct: pct(entry.failed + entry.dead, results),
        channels: entry.channels,
      };
    });

  const recentFailures = recentFailureRows
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 20)
    .map((entry) => sanitizeRecentFailure(entry.row));

  const alerts: NotificationObservabilityAlert[] = [];
  if (!available) {
    alerts.push(
      makeAlert(
        'notification_observability_unavailable',
        'warning',
        `Notification delivery aggregation unavailable${input?.unavailableReason ? `: ${input.unavailableReason}` : ''}`,
        'available',
        0,
        1,
        'notification-observability',
      ),
    );
  } else {
    if (pushResults >= policy.minSamples && pushFailureRate >= policy.pushFailureWarn) {
      const severity =
        pushFailureRate >= policy.pushFailureCritical ? 'critical' : 'warning';
      alerts.push(
        makeAlert(
          'notification_push_failure_rate',
          severity,
          `Push failure rate ${pct(pushCounts.failed + pushCounts.dead, pushResults)}% (${pushCounts.failed + pushCounts.dead}/${pushResults}) exceeds ${severity === 'critical' ? policy.pushFailureCritical : policy.pushFailureWarn}`,
          'pushFailureRate',
          pushFailureRate,
          severity === 'critical' ? policy.pushFailureCritical : policy.pushFailureWarn,
          'notification-delivery-health',
        ),
      );
    }
    if (pushEligible >= policy.minSamples && providerUnavailableRate >= policy.providerUnavailableWarn) {
      const severity =
        providerUnavailableRate >= policy.providerUnavailableCritical ? 'critical' : 'warning';
      alerts.push(
        makeAlert(
          'notification_provider_unavailable',
          severity,
          `FCM provider unavailable for ${pct(pushProviderUnavailable, pushEligible)}% (${pushProviderUnavailable}/${pushEligible}) of push attempts`,
          'providerUnavailableRate',
          providerUnavailableRate,
          severity === 'critical'
            ? policy.providerUnavailableCritical
            : policy.providerUnavailableWarn,
          'notification-provider-unavailable',
        ),
      );
    }
    if (inboxResults >= policy.minSamples && inboxFailureRate >= policy.inboxFailureWarn) {
      const severity =
        inboxFailureRate >= policy.inboxFailureCritical ? 'critical' : 'warning';
      alerts.push(
        makeAlert(
          'notification_inbox_failure_rate',
          severity,
          `Inbox persistence failure rate ${pct(inboxCounts.failed + inboxCounts.dead, inboxResults)}% (${inboxCounts.failed + inboxCounts.dead}/${inboxResults})`,
          'inboxFailureRate',
          inboxFailureRate,
          severity === 'critical' ? policy.inboxFailureCritical : policy.inboxFailureWarn,
          'notification-inbox-failures',
        ),
      );
    }
    if (criticalEventFailures > policy.criticalFailureMax) {
      alerts.push(
        makeAlert(
          'notification_critical_event_failure',
          'critical',
          `${criticalEventFailures} critical event delivery failure(s) (failed/dead) exceed max ${policy.criticalFailureMax}`,
          'criticalEventFailures',
          criticalEventFailures,
          policy.criticalFailureMax,
          'notification-critical-event-failure',
        ),
      );
    }
    if (input?.truncated === true) {
      alerts.push(
        makeAlert(
          'notification_observability_truncated',
          'warning',
          `Delivery rows hit the bounded cap (${policy.maxRows}); aggregate rates are partial for this window`,
          'rowsConsidered',
          rows.length,
          policy.maxRows,
          'notification-observability',
        ),
      );
    }
  }

  const overallStatus: NotificationObservabilitySnapshot['overallStatus'] = !available
    ? 'unknown'
    : alerts.some((alert) => alert.severity === 'critical')
      ? 'critical'
      : alerts.length > 0
        ? 'warning'
        : 'healthy';

  return {
    generatedAt: new Date().toISOString(),
    companyId,
    available,
    overallStatus,
    windowMinutes,
    windowFrom: from.toISOString(),
    windowTo: now.toISOString(),
    policy,
    dataQuality: {
      rowsConsidered: rows.length,
      truncated: input?.truncated === true,
      minSamples: policy.minSamples,
      pushResultSamples: pushResults,
      inboxResultSamples: inboxResults,
      sufficientPushSamples: pushResults >= policy.minSamples,
      sufficientInboxSamples: inboxResults >= policy.minSamples,
    },
    summary: {
      totalDeliveries: rows.length,
      uniqueNotifications: uniqueNotifications.size,
      push: { ...toPublicChannelCounts(pushCounts), providerUnavailable: pushProviderUnavailable },
      inbox: toPublicChannelCounts(inboxCounts),
      sms: toPublicChannelCounts(smsCounts),
      criticalEventFailures,
    },
    rates: {
      pushSuccessRate,
      pushFailureRate,
      providerUnavailableRate,
      inboxSuccessRate,
      inboxFailureRate,
    },
    byChannel,
    byEvent,
    recentFailures,
    alerts,
    runbooks: NOTIFICATION_OBSERVABILITY_RUNBOOKS.map((runbook) => ({
      ...runbook,
      steps: [...runbook.steps],
    })),
  };
}

function toPublicChannelCounts(entry: NotificationChannelCounts): NotificationChannelCounts {
  return {
    total: entry.total,
    sent: entry.sent,
    skipped: entry.skipped,
    failed: entry.failed,
    dead: entry.dead,
  };
}

export function sanitizeNotificationDelivery(
  row: NotificationDeliveryRecord,
): Record<string, any> {
  return {
    notificationId: clean(row?.notificationId),
    ...(clean(row?.companyId) ? { companyId: clean(row.companyId) } : {}),
    channel: normalizeChannel(row?.channel),
    event: clean(row?.event),
    audience: clean(row?.audience),
    ...(clean(row?.principalId) ? { principalId: clean(row.principalId) } : {}),
    deviceId: clean(row?.deviceId),
    ...(clean(row?.platform) ? { platform: clean(row.platform) } : {}),
    status: normalizeStatus(row?.status),
    ...(clean(row?.provider) ? { provider: clean(row.provider) } : {}),
    ...(clean(row?.providerMessageId) ? { providerMessageId: clean(row.providerMessageId) } : {}),
    ...(clean(row?.errorCode) ? { errorCode: clean(row.errorCode) } : {}),
    ...(clean(row?.reason) ? { reason: clean(row.reason) } : {}),
    attempts: Math.max(0, Math.trunc(Number(row?.attempts) || 0)),
    ...(iso(row?.lastAttemptAt) ? { lastAttemptAt: iso(row.lastAttemptAt) } : {}),
    ...(iso(row?.sentAt) ? { sentAt: iso(row.sentAt) } : {}),
    ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
  };
}

// ---------------------------------------------------------------------------
// Rollout status (read-only flags/FCM/device diagnostics)
// ---------------------------------------------------------------------------

export interface NotificationPushDeviceLike {
  companyId?: string;
  principalType?: string;
  platform?: string;
  status?: string;
  pushToken?: string;
}

export interface NotificationDeviceCoverage {
  total: number;
  active: number;
  invalid: number;
  revoked: number;
  other: number;
  customer: { active: number; android: number; ios: number };
  captain: { active: number; android: number; ios: number };
  truncated: boolean;
}

export function summarizePushDevices(
  rows: NotificationPushDeviceLike[],
  truncated = false,
): NotificationDeviceCoverage {
  const out: NotificationDeviceCoverage = {
    total: 0,
    active: 0,
    invalid: 0,
    revoked: 0,
    other: 0,
    customer: { active: 0, android: 0, ios: 0 },
    captain: { active: 0, android: 0, ios: 0 },
    truncated,
  };
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row !== 'object') continue;
    out.total += 1;
    const status = clean(row.status).toLowerCase();
    if (status === 'active') out.active += 1;
    else if (status === 'invalid') out.invalid += 1;
    else if (status === 'revoked') out.revoked += 1;
    else out.other += 1;
    if (status !== 'active') continue;
    const audience = clean(row.principalType).toLowerCase();
    const platform = clean(row.platform).toLowerCase();
    const bucket =
      audience === 'customer'
        ? out.customer
        : audience === 'captain'
          ? out.captain
          : null;
    if (!bucket) continue;
    bucket.active += 1;
    if (platform === 'android') bucket.android += 1;
    else if (platform === 'ios') bucket.ios += 1;
  }
  return out;
}

export interface NotificationRolloutCheck {
  id: string;
  status: 'ready' | 'warning' | 'blocked' | 'off' | 'unknown';
  detail: string;
}

export interface NotificationRolloutStatus {
  generatedAt: string;
  companyId: string | null;
  status: 'ready' | 'degraded' | 'blocked' | 'inbox_only';
  stage:
    | 'inbox_only'
    | 'transactional_push'
    | 'full_cadence'
    | 'partial';
  flags: {
    ridesPushEnabled: boolean;
    engagementPushesEnabled: boolean;
    notificationDailyPushesEnabled: boolean;
    notificationDailyPushesSource: 'explicit' | 'fallback_engagement';
    engagementSmsFallbackEnabled: boolean;
  };
  fcm: {
    credentialsConfigured: boolean;
    credentialsSource: 'inline_json' | 'credentials_file' | 'none';
    projectIdConfigured: boolean;
    pushState: 'disabled' | 'ready' | 'blocked_missing_credentials';
  };
  schedulers: {
    engagementScheduler: 'enabled' | 'disabled';
    dailyScheduler: 'enabled' | 'disabled';
    tickIntervalMs: number;
    windowMinutes: number;
  };
  devices: NotificationDeviceCoverage | null;
  deviceQueryError?: string;
  checks: NotificationRolloutCheck[];
  gates: {
    pushTransportReady: boolean;
    inboxReady: boolean;
    engagementSchedulerEnabled: boolean;
    dailySchedulerEnabled: boolean;
    customerDevicesRegistered: boolean | null;
    captainDevicesRegistered: boolean | null;
    readyForTransactionalPush: boolean;
    readyForEngagementPushes: boolean;
    readyForFullCadence: boolean;
  };
  runbooks: NotificationObservabilityRunbook[];
}

export interface NotificationRolloutInput {
  env?: NodeJS.ProcessEnv;
  companyId?: string | null;
  devices?: NotificationDeviceCoverage | null;
  deviceQueryError?: string;
}

export function buildNotificationRolloutStatus(
  input: NotificationRolloutInput = {},
): NotificationRolloutStatus {
  const env = input.env ?? process.env;
  const ridesPushEnabled = envExactTrue(env?.RIDES_PUSH_ENABLED);
  const engagementPushesEnabled = envFlag(env?.ENGAGEMENT_PUSHES_ENABLED);
  const dailyRaw = clean(env?.NOTIFICATION_DAILY_PUSHES_ENABLED);
  const dailyExplicit = dailyRaw !== '';
  const notificationDailyPushesEnabled = dailyExplicit
    ? envFlag(dailyRaw)
    : engagementPushesEnabled;
  const engagementSmsFallbackEnabled = envFlag(env?.ENGAGEMENT_SMS_FALLBACK_ENABLED);

  const fcmInline = clean(env?.FCM_SERVICE_ACCOUNT_JSON) !== '';
  const fcmFile = clean(env?.GOOGLE_APPLICATION_CREDENTIALS) !== '';
  const credentialsConfigured = fcmInline || fcmFile;
  const credentialsSource = fcmInline
    ? 'inline_json'
    : fcmFile
      ? 'credentials_file'
      : 'none';
  const projectIdConfigured = clean(env?.FCM_PROJECT_ID) !== '' || fcmInline || fcmFile;
  const pushState = !ridesPushEnabled
    ? 'disabled'
    : credentialsConfigured
      ? 'ready'
      : 'blocked_missing_credentials';

  const tickIntervalMs = envNumber(
    env,
    'ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS',
    60_000,
    10_000,
    600_000,
    true,
  );
  const windowMinutes = envNumber(
    env,
    'ENGAGEMENT_SCHEDULER_WINDOW_MINUTES',
    5,
    1,
    30,
    true,
  );

  const devices = input.devices ?? null;
  const customerActive = devices ? devices.customer.active : null;
  const captainActive = devices ? devices.captain.active : null;
  const customerDevicesRegistered = customerActive === null ? null : customerActive > 0;
  const captainDevicesRegistered = captainActive === null ? null : captainActive > 0;

  const checks: NotificationRolloutCheck[] = [];
  checks.push(
    !ridesPushEnabled
      ? {
          id: 'push_transport',
          status: 'off',
          detail: 'RIDES_PUSH_ENABLED=false: pushes skipped fail-closed, inbox rows still written',
        }
      : credentialsConfigured
        ? {
            id: 'push_transport',
            status: 'ready',
            detail: `FCM HTTP v1 enabled (${credentialsSource})`,
          }
        : {
            id: 'push_transport',
            status: 'blocked',
            detail:
              'RIDES_PUSH_ENABLED=true but no FCM credentials configured; pushes fail closed as PROVIDER_UNAVAILABLE',
          },
  );
  checks.push({
    id: 'inbox_pipeline',
    status: 'ready',
    detail: 'Unified NotificationDispatchService writes inbox rows regardless of push flag',
  });
  checks.push(
    engagementPushesEnabled
      ? {
          id: 'engagement_scheduler',
          status: 'ready',
          detail: 'ENGAGEMENT_PUSHES_ENABLED=true (template scheduler + engagement channel router active)',
        }
      : {
          id: 'engagement_scheduler',
          status: 'off',
          detail: 'ENGAGEMENT_PUSHES_ENABLED=false (scheduler no-ops; inbox/preferences/admin remain available)',
        },
  );
  checks.push(
    notificationDailyPushesEnabled
      ? {
          id: 'daily_scheduler',
          status: 'ready',
          detail: `Daily cadence active (${dailyExplicit ? 'explicit NOTIFICATION_DAILY_PUSHES_ENABLED' : 'fallback ENGAGEMENT_PUSHES_ENABLED'})`,
        }
      : {
          id: 'daily_scheduler',
          status: 'off',
          detail: 'Daily cadence disabled',
        },
  );
  if (!devices) {
    checks.push({
      id: 'customer_devices',
      status: 'unknown',
      detail: input.deviceQueryError
        ? `Device coverage unavailable: ${input.deviceQueryError}`
        : 'Device coverage unavailable',
    });
    checks.push({
      id: 'captain_devices',
      status: 'unknown',
      detail: input.deviceQueryError
        ? `Device coverage unavailable: ${input.deviceQueryError}`
        : 'Device coverage unavailable',
    });
  } else {
    checks.push({
      id: 'customer_devices',
      status: devices.customer.active > 0 ? 'ready' : 'warning',
      detail:
        devices.customer.active > 0
          ? `${devices.customer.active} active customer device(s) (${devices.customer.android} android, ${devices.customer.ios} ios)`
          : 'No active customer devices registered yet',
    });
    checks.push({
      id: 'captain_devices',
      status: devices.captain.active > 0 ? 'ready' : 'warning',
      detail:
        devices.captain.active > 0
          ? `${devices.captain.active} active captain device(s) (${devices.captain.android} android, ${devices.captain.ios} ios)`
          : 'No active captain devices registered yet',
    });
  }
  if (engagementSmsFallbackEnabled) {
    checks.push({
      id: 'sms_fallback',
      status: 'warning',
      detail:
        'ENGAGEMENT_SMS_FALLBACK_ENABLED=true: critical-only SMS fallback active; verify provider credentials, DLT templates and budget sign-off',
    });
  } else {
    checks.push({
      id: 'sms_fallback',
      status: 'off',
      detail: 'ENGAGEMENT_SMS_FALLBACK_ENABLED=false',
    });
  }
  if (devices?.truncated) {
    checks.push({
      id: 'device_coverage_truncated',
      status: 'warning',
      detail: 'Push device scan hit the bounded cap; counts may be partial',
    });
  }
  if (input.deviceQueryError) {
    checks.push({
      id: 'device_coverage',
      status: 'warning',
      detail: `Push device coverage unavailable (${input.deviceQueryError})`,
    });
  }

  const stage: NotificationRolloutStatus['stage'] =
    !ridesPushEnabled && !engagementPushesEnabled && !notificationDailyPushesEnabled
      ? 'inbox_only'
      : ridesPushEnabled && !engagementPushesEnabled && !notificationDailyPushesEnabled
        ? 'transactional_push'
        : ridesPushEnabled && engagementPushesEnabled && notificationDailyPushesEnabled
          ? 'full_cadence'
          : 'partial';

  const pushTransportReady = ridesPushEnabled && credentialsConfigured;
  const status: NotificationRolloutStatus['status'] =
    pushState === 'blocked_missing_credentials'
      ? 'blocked'
      : checks.some((check) => check.status === 'blocked')
        ? 'blocked'
        : stage === 'inbox_only'
          ? 'inbox_only'
          : checks.some((check) => check.status === 'warning')
            ? 'degraded'
            : 'ready';

  return {
    generatedAt: new Date().toISOString(),
    companyId: input.companyId ?? null,
    status,
    stage,
    flags: {
      ridesPushEnabled,
      engagementPushesEnabled,
      notificationDailyPushesEnabled,
      notificationDailyPushesSource: dailyExplicit ? 'explicit' : 'fallback_engagement',
      engagementSmsFallbackEnabled,
    },
    fcm: {
      credentialsConfigured,
      credentialsSource,
      projectIdConfigured,
      pushState,
    },
    schedulers: {
      engagementScheduler: engagementPushesEnabled ? 'enabled' : 'disabled',
      dailyScheduler: notificationDailyPushesEnabled ? 'enabled' : 'disabled',
      tickIntervalMs,
      windowMinutes,
    },
    devices,
    ...(input.deviceQueryError ? { deviceQueryError: input.deviceQueryError } : {}),
    checks,
    gates: {
      pushTransportReady,
      inboxReady: true,
      engagementSchedulerEnabled: engagementPushesEnabled,
      dailySchedulerEnabled: notificationDailyPushesEnabled,
      customerDevicesRegistered,
      captainDevicesRegistered,
      readyForTransactionalPush: pushTransportReady,
      readyForEngagementPushes: pushTransportReady && engagementPushesEnabled,
      readyForFullCadence:
        pushTransportReady && engagementPushesEnabled && notificationDailyPushesEnabled,
    },
    runbooks: NOTIFICATION_OBSERVABILITY_RUNBOOKS.filter(
      (runbook) => runbook.id === 'notification-rollout-preflight',
    ).map((runbook) => ({ ...runbook, steps: [...runbook.steps] })),
  };
}

function escapePromLabel(value: string): string {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

/** Prometheus text appended to `GET /health/metrics` for dashboards/alerts. */
export function renderNotificationPrometheus(
  snapshot: NotificationObservabilitySnapshot,
): string {
  const lines: string[] = [];
  lines.push(
    '# HELP car_rental_notification_deliveries_total Notification delivery rows in the observability window by channel and status.',
  );
  lines.push('# TYPE car_rental_notification_deliveries_total counter');
  for (const channel of NOTIFICATION_OBSERVABILITY_CHANNELS) {
    const counts = snapshot.summary[channel];
    const entries: Array<[string, number]> = [
      ['sent', counts.sent],
      ['skipped', counts.skipped],
      ['failed', counts.failed],
      ['dead', counts.dead],
    ];
    for (const [status, value] of entries) {
      lines.push(
        `car_rental_notification_deliveries_total{channel="${channel}",status="${status}"} ${Math.max(0, value)}`,
      );
    }
  }
  lines.push(
    '# HELP car_rental_notification_push_failure_rate Push failed+dead rows divided by push results (excludes provider-unavailable skips).',
  );
  lines.push('# TYPE car_rental_notification_push_failure_rate gauge');
  lines.push(`car_rental_notification_push_failure_rate ${snapshot.rates.pushFailureRate}`);
  lines.push(
    '# HELP car_rental_notification_provider_unavailable_rate FCM provider-unavailable skips divided by push attempts.',
  );
  lines.push('# TYPE car_rental_notification_provider_unavailable_rate gauge');
  lines.push(
    `car_rental_notification_provider_unavailable_rate ${snapshot.rates.providerUnavailableRate}`,
  );
  lines.push(
    '# HELP car_rental_notification_inbox_failure_rate Inbox failed+dead rows divided by inbox results.',
  );
  lines.push('# TYPE car_rental_notification_inbox_failure_rate gauge');
  lines.push(`car_rental_notification_inbox_failure_rate ${snapshot.rates.inboxFailureRate}`);
  lines.push(
    '# HELP car_rental_notification_observability_available 1 when the delivery aggregation query succeeded.',
  );
  lines.push('# TYPE car_rental_notification_observability_available gauge');
  lines.push(
    `car_rental_notification_observability_available ${snapshot.available ? 1 : 0}`,
  );
  lines.push(
    '# HELP car_rental_notification_alerts Active observability alerts by severity and code.',
  );
  lines.push('# TYPE car_rental_notification_alerts gauge');
  if (snapshot.alerts.length === 0) {
    lines.push(
      `car_rental_notification_alerts{severity="none",code="none"} 0`,
    );
  } else {
    for (const alert of snapshot.alerts) {
      lines.push(
        `car_rental_notification_alerts{severity="${escapePromLabel(alert.severity)}",code="${escapePromLabel(alert.code)}"} 1`,
      );
    }
  }
  return lines.join('\n');
}
