/**
 * Deployed-environment read-only verification rules (pure, no I/O).
 *
 * Evaluates probe results collected by scripts/rides-deployed-verification.js
 * against a deployed staging/production base URL: HTTPS/non-local URL, live,
 * readiness, release identity/commit, rides SLO/metrics endpoints, rides public
 * serviceability contract headers, unauthenticated namespace denials and
 * optional authenticated read-only probes. Never creates or fakes probe
 * results; local-fixture mode is explicitly marked and never counts as
 * deployed-environment verification.
 */

export const RIDE_DEPLOYED_VERIFICATION_SCHEMA_VERSION = 'rides-deployed-verification/v1';
export const RIDE_DEPLOYED_VERIFICATION_REQUIRED_PROBES = [
  'health_live',
  'health_ready',
  'health_release',
  'health_slo',
  'health_metrics',
  'public_rides_serviceability',
  'portal_rides_unauthorized',
  'rider_me_unauthorized',
  'admin_rides_live_unauthorized',
] as const;
export const RIDE_DEPLOYED_VERIFICATION_OPTIONAL_PROBES = [
  'rider_me_authenticated',
  'admin_rides_live_authenticated',
] as const;
export const RIDE_DEPLOYED_VERIFICATION_ALLOWED_ENVIRONMENTS = ['staging', 'production'] as const;
export const RIDE_DEPLOYED_VERIFICATION_MAX_LATENCY_MS = 5000;
export const RIDE_DEPLOYED_VERIFICATION_MAX_REPORT_AGE_MINUTES = 10;

export interface RideDeployedProbeInput {
  id?: unknown;
  method?: unknown;
  url?: unknown;
  status?: unknown;
  durationMs?: unknown;
  headers?: unknown;
  json?: unknown;
  text?: unknown;
  error?: unknown;
}

export interface RideDeployedVerificationInput {
  environment?: unknown;
  baseUrl?: unknown;
  checkedAt?: unknown;
  expectedCommit?: unknown;
  expectedVersion?: unknown;
  probes?: unknown;
}

export interface RideDeployedVerificationOptions {
  now?: Date;
  maxLatencyMs?: number;
  maxReportAgeMinutes?: number;
  localFixtureOnly?: boolean;
}

export interface RideDeployedProbeCheck {
  id: string;
  required: boolean;
  skipped?: boolean;
  ok: boolean;
  status: number | null;
  durationMs: number | null;
  issues: string[];
}

export interface RideDeployedVerificationResult {
  schemaVersion: string;
  ok: boolean;
  deployedEnvironmentVerified: boolean;
  localFixtureOnly: boolean;
  blockers: string[];
  checks: RideDeployedProbeCheck[];
  summary: {
    environment: string;
    baseUrl: string;
    expectedCommit: string;
    expectedVersion: string;
    reportedCommit: string | null;
    reportedVersion: string | null;
    checkedAt: string | null;
    requiredProbes: number;
    requiredPassed: number;
    optionalChecked: number;
    localFixtureOnly: boolean;
  };
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clean(value: unknown): string {
  return typeof value === 'string'
    ? value.trim()
    : value === undefined || value === null
      ? ''
      : String(value).trim();
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function normalizeHeaders(raw: unknown): Record<string, string> {
  if (!isPlainObject(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined || value === null) continue;
    out[String(key).trim().toLowerCase()] = Array.isArray(value)
      ? value.map(String).join(', ')
      : String(value);
  }
  return out;
}

function isLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  );
}

function isValidProbeId(value: unknown): value is string {
  const id = clean(value);
  return (
    (RIDE_DEPLOYED_VERIFICATION_REQUIRED_PROBES as readonly string[]).includes(id) ||
    (RIDE_DEPLOYED_VERIFICATION_OPTIONAL_PROBES as readonly string[]).includes(id)
  );
}

export function evaluateRideDeployedProbe(
  probeInput: RideDeployedProbeInput,
  options: { now?: Date; maxLatencyMs?: number; localFixtureOnly?: boolean; environment?: string; expectedCommit?: string; expectedVersion?: string } = {},
): { ok: boolean; issues: string[] } {
  const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const maxLatencyMs =
    Number.isFinite(Number(options.maxLatencyMs)) && Number(options.maxLatencyMs) > 0
      ? Math.trunc(Number(options.maxLatencyMs))
      : RIDE_DEPLOYED_VERIFICATION_MAX_LATENCY_MS;
  const id = clean(probeInput?.id);
  const issues: string[] = [];
  const add = (issue: string) => {
    if (issue && !issues.includes(issue)) issues.push(issue);
  };
  if (!isPlainObject(probeInput)) return { ok: false, issues: ['INVALID_PROBE'] };
  if (clean(probeInput.error)) add('ERROR');
  const status = Number(probeInput.status);
  if (!Number.isFinite(status) || status < 100) add('STATUS_MISSING');
  const durationMs = Number(probeInput.durationMs);
  if (!Number.isFinite(durationMs) || durationMs < 0) add('DURATION_INVALID');
  else if (durationMs > maxLatencyMs) add(`LATENCY_EXCEEDED:${Math.round(durationMs)}>${maxLatencyMs}`);
  const headers = normalizeHeaders(probeInput.headers);
  const json = isPlainObject(probeInput.json) ? probeInput.json : null;
  const text = typeof probeInput.text === 'string' ? probeInput.text : '';
  const requireStatus = (allowed: number[]) => {
    if (Number.isFinite(status) && !allowed.includes(Math.trunc(status))) add(`STATUS:${Math.trunc(status)}`);
  };

  if (id === 'health_live') {
    requireStatus([200]);
    if (!json || json.success !== true || clean(json.status).toLowerCase() !== 'ok') add('NOT_OK');
    const ts = parseDate(json?.timestamp);
    if (!ts || ts.getTime() > now.getTime() + 5 * 60 * 1000 || now.getTime() - ts.getTime() > 5 * 60 * 1000) {
      add('TIMESTAMP_INVALID');
    }
  } else if (id === 'health_ready') {
    requireStatus([200]);
    if (!json || json.ready !== true || json.success === false) add('NOT_READY');
    if (Array.isArray(json?.failedRequired) && json.failedRequired.length > 0) add('FAILED_REQUIRED');
    if (!json || !clean(json.environment)) add('ENVIRONMENT_MISSING');
    else if (clean(json.environment).toLowerCase() !== clean(options.environment).toLowerCase()) {
      add('ENVIRONMENT_MISMATCH');
    }
  } else if (id === 'health_release') {
    requireStatus([200]);
    if (!json) {
      add('BODY_INVALID');
    } else {
      if (json.ready !== true) add('NOT_READY');
      const env = clean(json.environment).toLowerCase();
      if (!env || env !== clean(options.environment).toLowerCase()) add('ENVIRONMENT_MISMATCH');
      const version = clean(json.version);
      const expectedVersion = clean(options.expectedVersion);
      if (!version) add('VERSION_MISSING');
      else if (expectedVersion && version !== expectedVersion) add('VERSION_MISMATCH');
      const commit = clean(json.commit).toLowerCase();
      const expectedCommit = clean(options.expectedCommit).toLowerCase();
      if (!commit) add('COMMIT_MISSING');
      else if (['unknown', 'dev', 'local', 'pending', 'tbd'].includes(commit)) add('COMMIT_UNKNOWN');
      else if (expectedCommit && commit !== expectedCommit) add('COMMIT_MISMATCH');
    }
  } else if (id === 'health_slo') {
    requireStatus([200]);
    if (!json || json.ready !== true) add('NOT_READY');
    const rides = json?.rides;
    if (
      !isPlainObject(rides) ||
      !Array.isArray(rides.counters) ||
      !Array.isArray(rides.gauges) ||
      !Array.isArray(rides.timings) ||
      !clean(rides.generatedAt)
    ) {
      add('RIDES_SNAPSHOT_MISSING');
    }
  } else if (id === 'health_metrics') {
    requireStatus([200]);
    const contentType = clean(headers['content-type']).toLowerCase();
    if (!contentType.includes('text/plain')) add('CONTENT_TYPE_INVALID');
    const cacheControl = clean(headers['cache-control']).toLowerCase();
    if (!cacheControl.includes('no-store')) add('CACHE_CONTROL_INVALID');
    if (!/rides_metrics_uptime_seconds(?:\{|[ \t])/.test(text)) add('RIDES_SERIES_MISSING');
    if (/<html/i.test(text)) add('HTML_INSTEAD_OF_METRICS');
  } else if (id === 'public_rides_serviceability') {
    requireStatus([200]);
    if (clean(headers['x-api-version']) !== '1') add('API_VERSION_MISSING');
    if (!clean(headers['x-correlation-id'])) add('CORRELATION_ID_MISSING');
    if (
      !json ||
      typeof json.serviceable !== 'boolean' ||
      !clean(json.distanceSource) ||
      !Array.isArray(json.enabledVehicleClasses)
    ) {
      add('BODY_INVALID');
    }
  } else if (
    id === 'portal_rides_unauthorized' ||
    id === 'rider_me_unauthorized' ||
    id === 'admin_rides_live_unauthorized'
  ) {
    if (Number.isFinite(status) && !([401, 403].includes(Math.trunc(status)))) {
      add(`NOT_DENIED:${Math.trunc(status)}`);
    }
  } else if (id === 'rider_me_authenticated') {
    requireStatus([200]);
    if (!json || !clean(json.riderId)) add('RIDER_ID_MISSING');
    if (json && clean(json.phoneMasked) && /^\d{10}$/.test(clean(json.phoneMasked))) {
      add('PHONE_NOT_MASKED');
    }
  } else if (id === 'admin_rides_live_authenticated') {
    requireStatus([200]);
    if (json === null && !Array.isArray(probeInput.json)) add('BODY_INVALID');
  } else {
    add('UNKNOWN_PROBE');
  }
  return { ok: issues.length === 0, issues };
}

export function evaluateRideDeployedVerification(
  input: RideDeployedVerificationInput,
  options: RideDeployedVerificationOptions = {},
): RideDeployedVerificationResult {
  const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
  const localFixtureOnly = options.localFixtureOnly === true;
  const maxLatencyMs =
    Number.isFinite(Number(options.maxLatencyMs)) && Number(options.maxLatencyMs) > 0
      ? Math.trunc(Number(options.maxLatencyMs))
      : RIDE_DEPLOYED_VERIFICATION_MAX_LATENCY_MS;
  const maxReportAgeMinutes =
    Number.isFinite(Number(options.maxReportAgeMinutes)) && Number(options.maxReportAgeMinutes) > 0
      ? Math.trunc(Number(options.maxReportAgeMinutes))
      : RIDE_DEPLOYED_VERIFICATION_MAX_REPORT_AGE_MINUTES;
  const blockers: string[] = [];
  const add = (code: string) => {
    if (code && !blockers.includes(code)) blockers.push(code);
  };
  const src = isPlainObject(input) ? input : {};
  const environment = clean(src.environment).toLowerCase();
  const baseUrl = clean(src.baseUrl);
  const expectedCommit = clean(src.expectedCommit);
  const expectedVersion = clean(src.expectedVersion);
  const checkedAt = parseDate(src.checkedAt);
  if (!(RIDE_DEPLOYED_VERIFICATION_ALLOWED_ENVIRONMENTS as readonly string[]).includes(environment)) {
    add('ENVIRONMENT_INVALID');
  }
  if (!expectedCommit || ['unknown', 'pending', 'tbd', 'local', 'dev'].includes(expectedCommit.toLowerCase())) {
    add('EXPECTED_COMMIT_REQUIRED');
  }
  if (!expectedVersion || ['unknown', 'pending', 'tbd', 'local', 'dev'].includes(expectedVersion.toLowerCase())) {
    add('EXPECTED_VERSION_REQUIRED');
  }
  if (!baseUrl) {
    add('BASE_URL_INVALID');
  } else {
    let parsed: URL | null = null;
    try {
      parsed = new URL(baseUrl);
    } catch {
      add('BASE_URL_INVALID');
    }
    if (parsed) {
      if (localFixtureOnly) {
        if (!['http:', 'https:'].includes(parsed.protocol) || !isLocalHostname(parsed.hostname)) {
          add('LOCAL_FIXTURE_REQUIRES_LOCAL_BASE_URL');
        }
      } else {
        if (parsed.protocol !== 'https:') add('BASE_URL_INSECURE');
        if (isLocalHostname(parsed.hostname)) add('BASE_URL_LOCAL_NOT_ALLOWED');
      }
    }
  }
  if (!checkedAt) add('CHECKED_AT_INVALID');
  else if (checkedAt.getTime() > now.getTime() + 5 * 60 * 1000) add('CHECKED_AT_FUTURE');
  else if (now.getTime() - checkedAt.getTime() > maxReportAgeMinutes * 60 * 1000) add('VERIFICATION_REPORT_STALE');

  const probesRaw = Array.isArray(src.probes) ? src.probes : [];
  if (!Array.isArray(src.probes)) add('PROBES_INVALID');
  const byId = new Map<string, RideDeployedProbeInput>();
  for (const raw of probesRaw) {
    if (!isPlainObject(raw)) {
      add('PROBE_ENTRY_INVALID');
      continue;
    }
    const id = clean(raw.id);
    if (!id) {
      add('PROBE_ID_MISSING');
      continue;
    }
    if (!isValidProbeId(id)) {
      add(`PROBE_UNKNOWN:${id}`);
      continue;
    }
    if (byId.has(id)) {
      add(`PROBE_DUPLICATE:${id}`);
      continue;
    }
    byId.set(id, raw);
  }
  const checks: RideDeployedProbeCheck[] = [];
  let requiredPassed = 0;
  let optionalChecked = 0;
  let reportedCommit: string | null = null;
  let reportedVersion: string | null = null;
  for (const id of RIDE_DEPLOYED_VERIFICATION_REQUIRED_PROBES) {
    const raw = byId.get(id);
    if (!raw) {
      add(`PROBE_MISSING:${id}`);
      checks.push({ id, required: true, ok: false, status: null, durationMs: null, issues: ['MISSING'] });
      continue;
    }
    const result = evaluateRideDeployedProbe(raw, {
      now,
      maxLatencyMs,
      localFixtureOnly,
      environment,
      expectedCommit,
      expectedVersion,
    });
    for (const issue of result.issues) add(`PROBE:${id}:${issue}`);
    if (id === 'health_release' && isPlainObject(raw.json)) {
      reportedCommit = clean(raw.json.commit) || reportedCommit;
      reportedVersion = clean(raw.json.version) || reportedVersion;
    }
    checks.push({
      id,
      required: true,
      ok: result.ok,
      status: Number.isFinite(Number(raw.status)) ? Math.trunc(Number(raw.status)) : null,
      durationMs: Number.isFinite(Number(raw.durationMs)) ? Math.round(Number(raw.durationMs)) : null,
      issues: result.issues,
    });
    if (result.ok) requiredPassed += 1;
  }
  for (const id of RIDE_DEPLOYED_VERIFICATION_OPTIONAL_PROBES) {
    const raw = byId.get(id);
    if (!raw) {
      checks.push({ id, required: false, skipped: true, ok: true, status: null, durationMs: null, issues: [] });
      continue;
    }
    optionalChecked += 1;
    const result = evaluateRideDeployedProbe(raw, {
      now,
      maxLatencyMs,
      localFixtureOnly,
      environment,
      expectedCommit,
      expectedVersion,
    });
    for (const issue of result.issues) add(`PROBE:${id}:${issue}`);
    checks.push({
      id,
      required: false,
      ok: result.ok,
      status: Number.isFinite(Number(raw.status)) ? Math.trunc(Number(raw.status)) : null,
      durationMs: Number.isFinite(Number(raw.durationMs)) ? Math.round(Number(raw.durationMs)) : null,
      issues: result.issues,
    });
  }
  const ok = blockers.length === 0;
  return {
    schemaVersion: RIDE_DEPLOYED_VERIFICATION_SCHEMA_VERSION,
    ok,
    deployedEnvironmentVerified: ok && !localFixtureOnly,
    localFixtureOnly,
    blockers,
    checks,
    summary: {
      environment,
      baseUrl,
      expectedCommit,
      expectedVersion,
      reportedCommit,
      reportedVersion,
      checkedAt: checkedAt ? checkedAt.toISOString() : null,
      requiredProbes: RIDE_DEPLOYED_VERIFICATION_REQUIRED_PROBES.length,
      requiredPassed,
      optionalChecked,
      localFixtureOnly,
    },
  };
}
