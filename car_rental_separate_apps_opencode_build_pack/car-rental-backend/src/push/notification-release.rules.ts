/**
 * Notification stack release-verification and rollout checklist rules
 * (Phase 7, pure).
 *
 * Combines deterministic local/repository checks (run by
 * `scripts/notifications-release-verification.js`), optional read-only live
 * HTTP probes and explicit external production gates. Nothing here performs
 * I/O or fabricates an external approval; `productionReady` stays false until
 * every required external gate is supplied with a non-empty evidence ref.
 */

export const NOTIFICATION_RELEASE_SCHEMA_VERSION =
  'notifications-release-verification/v1';

export interface NotificationReleaseLocalCheck {
  id: string;
  required: boolean;
  ok: boolean;
  detail: string;
  evidence?: string;
}

export interface NotificationReleaseExternalGateDefinition {
  id: string;
  title: string;
  detail: string;
  requiredForProduction: boolean;
  /** Gate is only required when this env flag is truthy (e.g. SMS fallback). */
  conditionalFlag?: string;
}

export const NOTIFICATION_RELEASE_EXTERNAL_GATES: NotificationReleaseExternalGateDefinition[] = [
  {
    id: 'fcm_live_credentials',
    title: 'Live FCM HTTP v1 credentials configured on deployed pods',
    detail:
      'Deployed rollout endpoint reports fcm.pushState=ready with credentials configured (FCM_SERVICE_ACCOUNT_JSON or GOOGLE_APPLICATION_CREDENTIALS); no secret values stored in evidence.',
    requiredForProduction: true,
  },
  {
    id: 'android_device_e2e',
    title: 'Android real-device push E2E',
    detail:
      'Native development/production build on a physical Android device: permission granted, token registered, foreground/background data-only notifications display exactly once via the app channel, tap deep link/category actions work, inbox/unread refreshes and duplicate system notifications do not appear.',
    requiredForProduction: true,
  },
  {
    id: 'ios_device_e2e',
    title: 'iOS real-device APNs push E2E',
    detail:
      'TestFlight/development build on a physical iPhone: APNs permission prompt, foreground notification handler, background alert, interruption level/category actions, tap deep link, inbox/unread refresh and token registration verified.',
    requiredForProduction: true,
  },
  {
    id: 'preferences_quiet_hours_e2e',
    title: 'Preferences, quiet hours and topic opt-out E2E',
    detail:
      'Toggle customer/captain topic opt-ins and category push/in-app switches on devices; non-critical pushes respect quiet hours (22:00-07:00 IST), critical events bypass quiet hours, muted push still records inbox, and preferences persist across restarts.',
    requiredForProduction: true,
  },
  {
    id: 'staging_rollout_drill',
    title: 'Staging staged-rollout and rollback drill',
    detail:
      'Apply notification_deliveries index migration; exercise inbox_only -> transactional_push -> full_cadence rollout gates via GET /admin/engagement/notifications/rollout; disable flags for rollback and confirm inbox history/logs remain; archive evidence.',
    requiredForProduction: true,
  },
  {
    id: 'deployed_observability_alerts',
    title: 'Deployed Prometheus/Grafana/alerts + admin ops verification',
    detail:
      'Deployed /health/metrics exposes car_rental_notification_* series, dashboards/alerts map to runbook ids, paging/ticket routing is configured, admin ops endpoints return 401/403 unauthenticated and authorized tenant/superadmin scoping is verified.',
    requiredForProduction: true,
  },
  {
    id: 'sms_fallback_provider_signoff',
    title: 'SMS fallback provider, DLT templates and budget sign-off',
    detail:
      'Required only when ENGAGEMENT_SMS_FALLBACK_ENABLED is enabled: live provider credentials, DLT/template approvals, daily cap/monthly budget approval and critical-only fallback evidence.',
    requiredForProduction: true,
    conditionalFlag: 'ENGAGEMENT_SMS_FALLBACK_ENABLED',
  },
  {
    id: 'privacy_legal_signoff',
    title: 'Privacy/DPDP sign-off for notification categories, topics and retention',
    detail:
      'Legal/privacy review of notification purpose-consent mapping, topic/category defaults, delivery-log retention, push-token handling and support access to notification_deliveries; documented approval ref.',
    requiredForProduction: true,
  },
  {
    id: 'oncall_release_signoff',
    title: 'On-call rota and release owner sign-off',
    detail:
      'Staffed on-call rota, alert acknowledgement/escalation refs, release owner/support/finance approval and rollback authority recorded before production enablement.',
    requiredForProduction: true,
  },
  {
    id: 'admin_pwa_ops_panels',
    title: 'Admin PWA notification-ops panels over Phase 6 endpoints (optional follow-up)',
    detail:
      'Optional non-blocking follow-up: add delivery health/triage/rollout panels to the admin PWA; Phase 6 backend endpoints and CLI already cover ops inspection.',
    requiredForProduction: false,
  },
];

export const NOTIFICATION_RELEASE_EXTERNAL_GATES_BY_ID: Record<
  string,
  NotificationReleaseExternalGateDefinition
> = Object.fromEntries(
  NOTIFICATION_RELEASE_EXTERNAL_GATES.map((gate) => [gate.id, gate]),
);

export const NOTIFICATION_LIVE_REQUIRED_PROBE_IDS = [
  'health_live',
  'health_ready',
  'health_slo_notifications',
  'health_metrics_notifications',
  'admin_health_unauthorized',
  'admin_deliveries_unauthorized',
  'admin_rollout_unauthorized',
] as const;

export const NOTIFICATION_LIVE_OPTIONAL_PROBE_IDS = [
  'admin_health_authenticated',
  'admin_deliveries_authenticated',
  'admin_rollout_authenticated',
] as const;

export interface NotificationLiveProbe {
  id: string;
  ok: boolean;
  status?: number;
  durationMs?: number;
  detail?: string;
  summary?: Record<string, any>;
}

export interface NotificationLiveVerificationInput {
  probes: NotificationLiveProbe[];
  baseUrl: string;
  environment: string;
  localFixture?: boolean;
  maxLatencyMs?: number;
}

export interface NotificationLiveVerificationResult {
  ok: boolean;
  localFixtureOnly: boolean;
  deployedEnvironmentVerified: boolean;
  blockers: string[];
  probes: NotificationLiveProbe[];
  summary: {
    requiredTotal: number;
    requiredPassed: number;
    optionalChecked: number;
    optionalPassed: number;
    maxLatencyMs: number;
  };
}

function clean(value: unknown): string {
  return String(value ?? '').trim();
}

function flagEnabled(value: unknown): boolean {
  return ['1', 'true', 'yes', 'on'].includes(clean(value).toLowerCase());
}

function isLocalHostname(hostname: string): boolean {
  const host = clean(hostname).toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  );
}

export function evaluateNotificationLiveProbes(
  input: NotificationLiveVerificationInput,
): NotificationLiveVerificationResult {
  const blockers: string[] = [];
  const localFixtureOnly = input.localFixture === true;
  const environment = clean(input.environment).toLowerCase();
  if (environment !== 'staging' && environment !== 'production') {
    blockers.push('ENVIRONMENT_INVALID');
  }
  try {
    const url = new URL(clean(input.baseUrl));
    if (!localFixtureOnly && url.protocol !== 'https:') {
      blockers.push('BASE_URL_INSECURE');
    }
    if (!localFixtureOnly && isLocalHostname(url.hostname)) {
      blockers.push('BASE_URL_LOCAL_NOT_ALLOWED');
    }
  } catch {
    blockers.push('BASE_URL_INVALID');
  }

  const maxLatencyMs = Math.min(
    60_000,
    Math.max(
      500,
      Math.trunc(Number(input.maxLatencyMs) || 5000),
    ),
  );
  const probes = Array.isArray(input.probes) ? input.probes : [];
  const required = new Set<string>(NOTIFICATION_LIVE_REQUIRED_PROBE_IDS);
  const optional = new Set<string>(NOTIFICATION_LIVE_OPTIONAL_PROBE_IDS);
  const seen = new Map<string, number>();
  for (const probe of probes) {
    const id = clean(probe?.id);
    seen.set(id, (seen.get(id) || 0) + 1);
    if (!required.has(id) && !optional.has(id)) {
      blockers.push(`PROBE_UNKNOWN:${id || 'empty'}`);
    }
  }
  for (const id of NOTIFICATION_LIVE_REQUIRED_PROBE_IDS) {
    const count = seen.get(id) || 0;
    if (count === 0) blockers.push(`PROBE_MISSING:${id}`);
    else if (count > 1) blockers.push(`PROBE_DUPLICATE:${id}`);
  }
  for (const id of NOTIFICATION_LIVE_OPTIONAL_PROBE_IDS) {
    const count = seen.get(id) || 0;
    if (count > 1) blockers.push(`PROBE_DUPLICATE:${id}`);
  }
  let requiredPassed = 0;
  let optionalChecked = 0;
  let optionalPassed = 0;
  for (const probe of probes) {
    const id = clean(probe?.id);
    if (!required.has(id) && !optional.has(id)) continue;
    const isOptional = optional.has(id);
    const duration = Number(probe?.durationMs);
    const tooSlow = Number.isFinite(duration) && duration > maxLatencyMs;
    const ok = probe?.ok === true && !tooSlow;
    if (isOptional) {
      optionalChecked += 1;
      if (!ok) {
        blockers.push(
          tooSlow ? `PROBE_FAILED:${id}:LATENCY` : `PROBE_FAILED:${id}`,
        );
      } else {
        optionalPassed += 1;
      }
      continue;
    }
    if (!ok) {
      blockers.push(
        tooSlow ? `PROBE_FAILED:${id}:LATENCY` : `PROBE_FAILED:${id}`,
      );
    } else {
      requiredPassed += 1;
    }
  }
  const uniqueBlockers = [...new Set(blockers)];
  const ok = uniqueBlockers.length === 0;
  return {
    ok,
    localFixtureOnly,
    deployedEnvironmentVerified: ok && !localFixtureOnly,
    blockers: uniqueBlockers,
    probes: probes.map((probe) => ({ ...probe })),
    summary: {
      requiredTotal: NOTIFICATION_LIVE_REQUIRED_PROBE_IDS.length,
      requiredPassed,
      optionalChecked,
      optionalPassed,
      maxLatencyMs,
    },
  };
}

export interface NotificationReleaseExternalGateEvidence {
  id: string;
  satisfied?: boolean;
  evidenceRef?: string;
}

export interface NotificationReleaseVerificationInput {
  checks: NotificationReleaseLocalCheck[];
  externalGates?: NotificationReleaseExternalGateEvidence[];
  env?: NodeJS.ProcessEnv;
  live?: NotificationLiveVerificationResult | null;
  now?: Date | string;
}

export interface NotificationReleaseGateStatus {
  id: string;
  title: string;
  detail: string;
  required: boolean;
  conditionalFlag?: string;
  satisfied: boolean;
  status: 'satisfied' | 'open' | 'not_required';
  evidenceRef?: string;
}

export interface NotificationReleaseVerificationResult {
  schemaVersion: string;
  generatedAt: string;
  /** Local repository/contract checks passed (and live probes if configured). */
  ok: boolean;
  releaseCandidateReady: boolean;
  productionReady: boolean;
  blockers: string[];
  local: {
    ok: boolean;
    total: number;
    passed: number;
    failed: number;
    checks: NotificationReleaseLocalCheck[];
  };
  external: {
    gates: NotificationReleaseGateStatus[];
    openBlockers: string[];
    productionExternalReady: boolean;
  };
  live: NotificationLiveVerificationResult | null;
  deployedEnvironmentVerified: boolean;
  notes: string[];
}

export function evaluateNotificationReleaseVerification(
  input: NotificationReleaseVerificationInput,
): NotificationReleaseVerificationResult {
  const now = input?.now instanceof Date ? input.now : new Date(input?.now ?? Date.now());
  const generatedAt = Number.isFinite(now.getTime())
    ? now.toISOString()
    : new Date().toISOString();
  const env = input?.env ?? {};
  const checks = Array.isArray(input?.checks) ? input.checks : [];
  const localBlockers: string[] = [];
  const seenChecks = new Set<string>();
  const normalizedChecks: NotificationReleaseLocalCheck[] = [];
  for (const check of checks) {
    if (!check || typeof check !== 'object') continue;
    const id = clean(check.id) || 'unnamed_check';
    if (seenChecks.has(id)) {
      localBlockers.push(`CHECK_DUPLICATE:${id}`);
      continue;
    }
    seenChecks.add(id);
    const normalized: NotificationReleaseLocalCheck = {
      id,
      required: check.required !== false,
      ok: check.ok === true,
      detail: clean(check.detail).slice(0, 600),
      ...(clean(check.evidence) ? { evidence: clean(check.evidence).slice(0, 300) } : {}),
    };
    normalizedChecks.push(normalized);
    if (normalized.required && !normalized.ok) {
      localBlockers.push(`CHECK_FAILED:${id}`);
    }
  }

  const evidenceById = new Map<string, NotificationReleaseExternalGateEvidence>();
  for (const entry of Array.isArray(input?.externalGates) ? input.externalGates : []) {
    if (!entry || typeof entry !== 'object') continue;
    const id = clean((entry as any).id);
    if (!id) continue;
    if (!NOTIFICATION_RELEASE_EXTERNAL_GATES_BY_ID[id]) {
      localBlockers.push(`EXTERNAL_GATE_UNKNOWN:${id}`);
      continue;
    }
    if (evidenceById.has(id)) {
      localBlockers.push(`EXTERNAL_GATE_DUPLICATE:${id}`);
      continue;
    }
    evidenceById.set(id, entry);
  }

  const gates: NotificationReleaseGateStatus[] = [];
  const openBlockers: string[] = [];
  for (const definition of NOTIFICATION_RELEASE_EXTERNAL_GATES) {
    const conditionRequired = definition.conditionalFlag
      ? flagEnabled(env[definition.conditionalFlag])
      : false;
    const required =
      definition.requiredForProduction &&
      (!definition.conditionalFlag || conditionRequired);
    const evidence = evidenceById.get(definition.id);
    const evidenceRef = clean(evidence?.evidenceRef).slice(0, 300);
    const claimedSatisfied = evidence?.satisfied === true;
    const satisfied = claimedSatisfied && evidenceRef !== '';
    if (required) {
      if (!satisfied) {
        openBlockers.push(
          claimedSatisfied && evidenceRef === ''
            ? `EXTERNAL_GATE_UNVERIFIED:${definition.id}`
            : `EXTERNAL_GATE_OPEN:${definition.id}`,
        );
      }
      gates.push({
        id: definition.id,
        title: definition.title,
        detail: definition.detail,
        required: true,
        ...(definition.conditionalFlag
          ? { conditionalFlag: definition.conditionalFlag }
          : {}),
        satisfied,
        status: satisfied ? 'satisfied' : 'open',
        ...(evidenceRef ? { evidenceRef } : {}),
      });
    } else {
      gates.push({
        id: definition.id,
        title: definition.title,
        detail: definition.detail,
        required: false,
        ...(definition.conditionalFlag
          ? { conditionalFlag: definition.conditionalFlag }
          : {}),
        satisfied,
        status: satisfied ? 'satisfied' : 'not_required',
        ...(evidenceRef ? { evidenceRef } : {}),
      });
    }
  }

  const live = input?.live ?? null;
  const liveBlockers: string[] = [];
  if (live && !live.ok) {
    for (const liveBlocker of live.blockers) {
      liveBlockers.push(`LIVE:${liveBlocker}`);
    }
    if (live.blockers.length === 0) liveBlockers.push('LIVE_VERIFICATION_FAILED');
  }
  const blockers = [...new Set([...localBlockers, ...liveBlockers])];
  const localOk = localBlockers.length === 0;
  const liveOk = !live || live.ok;
  const releaseCandidateReady = localOk && liveOk;
  const productionExternalReady = openBlockers.length === 0;
  const failed = normalizedChecks.filter((check) => check.required && !check.ok).length;
  const passed = normalizedChecks.filter((check) => check.ok).length;
  return {
    schemaVersion: NOTIFICATION_RELEASE_SCHEMA_VERSION,
    generatedAt,
    ok: releaseCandidateReady,
    releaseCandidateReady,
    productionReady: releaseCandidateReady && productionExternalReady,
    blockers,
    local: {
      ok: localOk,
      total: normalizedChecks.length,
      passed,
      failed,
      checks: normalizedChecks,
    },
    external: {
      gates,
      openBlockers,
      productionExternalReady,
    },
    live,
    deployedEnvironmentVerified: live?.deployedEnvironmentVerified === true,
    notes: [
      'Local checks verify repository wiring/contracts only; they do not prove a deployed environment.',
      ...(live
        ? live.localFixtureOnly
          ? ['Local fixture probes are disclosed and never count as deployed-environment verification.']
          : []
        : [
            'Live deployed probes were not requested; pass --base-url=<https://host> --environment=staging|production to probe a deployment.',
          ]),
      'External production gates stay OPEN until each required gate is supplied with satisfied=true and a non-empty evidenceRef.',
    ],
  };
}
