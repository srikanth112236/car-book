#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Local Rides deployed-environment read-only verification CLI.
 *
 * Probes a deployed staging/production API and validates live/readiness,
 * release identity (version/commit/environment), rides SLO snapshot/metrics,
 * public rides serviceability contract headers, unauthenticated namespace
 * denials and optional authenticated read-only endpoints. Writes evidence JSON.
 *
 * Safety:
 *   - read-only GET/POST serviceability (no state mutation) probes only;
 *   - never prints or stores tokens/secrets;
 *   - requires HTTPS + non-local host + expected commit/version unless
 *     --local-fixture (explicitly marked fixture-only, never counted as
 *     deployed verification);
 *   - never invents probe results or approves deployment by itself.
 *
 * Usage:
 *   node scripts/rides-deployed-verification.js \
 *     --base-url=https://api.staging.example.com --environment=staging \
 *     --expected-commit=<sha> --expected-version=<version> \
 *     [--metrics-token=...] [--admin-token=...] [--rider-token=...] [--json]
 *
 * Env tokens: METRICS_TOKEN, RIDES_DEPLOY_METRICS_TOKEN, RIDES_DEPLOY_ADMIN_TOKEN,
 * RIDES_DEPLOY_RIDER_TOKEN.
 * Exit: 0 verification ok; 1 checks failed/blockers; 2 usage/IO/setup error.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const path = require('path');
const { ROOT, argValue, hasFlag, parseNowArg, writeEvidence } = require('./lib/rides-pilot-store');
const {
  RIDE_DEPLOYED_VERIFICATION_SCHEMA_VERSION,
  evaluateRideDeployedVerification,
} = require(path.join(
  ROOT,
  'src',
  'rides',
  'security',
  'rides-deployed-verification.rules.ts',
));

function clean(value) {
  return typeof value === 'string'
    ? value.trim()
    : value === undefined || value === null
      ? ''
      : String(value).trim();
}

function normalizeApiBase(rawBase) {
  const url = new URL(rawBase);
  const pathname = url.pathname.replace(/\/+$/, '');
  let apiPath;
  if (!pathname || pathname === '/') apiPath = '/api/v1';
  else if (pathname.endsWith('/api/v1')) apiPath = pathname;
  else apiPath = `${pathname}/api/v1`;
  return { origin: url.origin, apiBase: `${url.origin}${apiPath}`, baseUrl: clean(rawBase) };
}

async function runProbe({
  id,
  method,
  apiBase,
  path: probePath,
  body,
  headers = {},
  timeoutMs,
}) {
  const url = `${apiBase}${probePath}`;
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      signal: controller.signal,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...headers,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text().catch(() => '');
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    const selectedHeaders = {};
    for (const name of [
      'content-type',
      'cache-control',
      'x-api-version',
      'x-correlation-id',
      'retry-after',
    ]) {
      const value = res.headers.get(name);
      if (value) selectedHeaders[name] = value;
    }
    return {
      id,
      method,
      path: probePath,
      status: res.status,
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      headers: selectedHeaders,
      ...(json !== undefined ? { json } : {}),
      text,
      ...(text.length > 64_000 ? { textTruncated: true } : {}),
    };
  } catch (error) {
    return {
      id,
      method,
      path: probePath,
      status: 0,
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      headers: {},
      error:
        error?.name === 'AbortError'
          ? `TIMEOUT_${timeoutMs}MS`
          : String(error?.message || error).slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
  }
}

function sanitizeJsonForEvidence(id, value) {
  if (!value || typeof value !== 'object') return value;
  const pick = (obj, keys) => {
    const out = {};
    for (const key of keys) {
      if (obj[key] !== undefined) out[key] = obj[key];
    }
    return out;
  };
  if (id === 'health_live') return pick(value, ['success', 'status', 'timestamp']);
  if (id === 'health_ready') {
    return {
      ...pick(value, ['success', 'ready', 'environment', 'timestamp']),
      ...(Array.isArray(value.failedRequired) ? { failedRequired: value.failedRequired } : {}),
      ...(Array.isArray(value.warnings) ? { warningsCount: value.warnings.length } : {}),
    };
  }
  if (id === 'health_release') {
    return pick(value, [
      'version',
      'commit',
      'environment',
      'ready',
      'failedRequired',
      'warnings',
      'timestamp',
    ]);
  }
  if (id === 'health_slo') {
    const rides = value.rides;
    return {
      ready: typeof value.ready === 'boolean' ? value.ready : undefined,
      ...(rides && typeof rides === 'object'
        ? {
            rides: {
              generatedAt: rides.generatedAt,
              instancePresent: Boolean(rides.instance),
              countersCount: Array.isArray(rides.counters) ? rides.counters.length : null,
              gaugesCount: Array.isArray(rides.gauges) ? rides.gauges.length : null,
              timingsCount: Array.isArray(rides.timings) ? rides.timings.length : null,
            },
          }
        : {}),
    };
  }
  if (id === 'public_rides_serviceability') {
    return pick(value, [
      'serviceable',
      'zoneId',
      'reasonCode',
      'distanceKm',
      'durationMin',
      'distanceSource',
      'approximate',
      'currency',
      'enabledVehicleClasses',
    ]);
  }
  if (id === 'rider_me_authenticated') {
    return {
      riderIdPresent: Boolean(String(value.riderId || '').trim()),
      phoneMaskedFormatOk:
        typeof value.phoneMasked === 'string' && !/^\d{10}$/.test(value.phoneMasked),
    };
  }
  if (id === 'admin_rides_live_authenticated') {
    if (Array.isArray(value)) return { bodyType: 'array', count: value.length };
    return {
      keys: Object.keys(value).slice(0, 20),
      ...(Array.isArray(value.rides) ? { ridesCount: value.rides.length } : {}),
      generatedAt: typeof value.generatedAt === 'string' ? value.generatedAt : undefined,
    };
  }
  // Unauthenticated denial probes and unknown shapes: do not persist response bodies.
  return { keys: Object.keys(value).slice(0, 20) };
}

function sanitizeProbe(probe) {
  const { text, json, ...rest } = probe;
  const safe = { ...rest };
  if (json !== undefined) safe.json = sanitizeJsonForEvidence(probe.id, json);
  if (typeof text === 'string') {
    safe.textLength = text.length;
    safe.containsRidesUptimeGauge = /rides_metrics_uptime_seconds(?:\{|[ \t])/.test(text);
  }
  return safe;
}

async function main() {
  const baseUrlArg = clean(
    argValue('base-url', '') || process.env.RIDES_DEPLOY_BASE_URL || '',
  );
  const environment = clean(
    argValue('environment', '') || process.env.RIDES_DEPLOY_ENVIRONMENT || '',
  ).toLowerCase();
  if (!baseUrlArg) {
    console.error(
      '--base-url=<https://deployed-host> (or RIDES_DEPLOY_BASE_URL) is required',
    );
    process.exitCode = 2;
    return;
  }
  if (!['staging', 'production'].includes(environment)) {
    console.error(
      '--environment=staging|production (or RIDES_DEPLOY_ENVIRONMENT) is required',
    );
    process.exitCode = 2;
    return;
  }
  let normalized;
  try {
    normalized = normalizeApiBase(baseUrlArg);
  } catch (error) {
    console.error(`Invalid --base-url: ${error?.message || error}`);
    process.exitCode = 2;
    return;
  }
  const now = parseNowArg();
  const localFixtureOnly = hasFlag('local-fixture');
  const timeoutRaw = Number.parseInt(
    clean(argValue('timeout-ms', '') || process.env.RIDES_DEPLOY_TIMEOUT_MS || '10000'),
    10,
  );
  const timeoutMs = Number.isFinite(timeoutRaw) && timeoutRaw >= 500 ? Math.min(120_000, timeoutRaw) : 10_000;
  const maxLatencyRaw = Number.parseInt(
    clean(argValue('max-latency-ms', '') || process.env.RIDES_DEPLOY_MAX_LATENCY_MS || '5000'),
    10,
  );
  const maxLatencyMs = Number.isFinite(maxLatencyRaw) && maxLatencyRaw >= 50 ? maxLatencyRaw : 5000;
  const expectedCommit = clean(
    argValue('expected-commit', '') ||
      process.env.RIDES_DEPLOY_EXPECTED_COMMIT ||
      '',
  );
  const expectedVersion = clean(
    argValue('expected-version', '') ||
      process.env.RIDES_DEPLOY_EXPECTED_VERSION ||
      '',
  );
  const metricsToken = clean(
    argValue('metrics-token', '') ||
      process.env.RIDES_DEPLOY_METRICS_TOKEN ||
      process.env.METRICS_TOKEN ||
      '',
  );
  const adminToken = clean(argValue('admin-token', '') || process.env.RIDES_DEPLOY_ADMIN_TOKEN || '');
  const riderToken = clean(argValue('rider-token', '') || process.env.RIDES_DEPLOY_RIDER_TOKEN || '');
  const metricsHeaders = metricsToken ? { 'x-metrics-token': metricsToken } : {};
  const probes = [];
  const probe = (id, method, probePath, opts = {}) =>
    runProbe({
      id,
      method,
      apiBase: normalized.apiBase,
      path: probePath,
      timeoutMs,
      ...opts,
    });

  probes.push(await probe('health_live', 'GET', '/health'));
  probes.push(await probe('health_ready', 'GET', '/health/ready'));
  probes.push(await probe('health_release', 'GET', '/health/release', { headers: metricsHeaders }));
  probes.push(await probe('health_slo', 'GET', '/health/slo', { headers: metricsHeaders }));
  probes.push(await probe('health_metrics', 'GET', '/health/metrics', { headers: metricsHeaders }));
  probes.push(
    await probe('public_rides_serviceability', 'POST', '/public/rides/serviceability', {
      body: {
        pickup: { lat: 17.4400, lng: 78.4900 },
        drop: { lat: 17.4483, lng: 78.3915 },
        vehicleClass: 'BIKE',
      },
    }),
  );
  probes.push(await probe('portal_rides_unauthorized', 'GET', '/portal/rides'));
  probes.push(await probe('rider_me_unauthorized', 'GET', '/rider/me'));
  probes.push(await probe('admin_rides_live_unauthorized', 'GET', '/admin/rides/live'));
  if (riderToken) {
    probes.push(
      await probe('rider_me_authenticated', 'GET', '/rider/me', {
        headers: { authorization: `Bearer ${riderToken}` },
      }),
    );
  }
  if (adminToken) {
    probes.push(
      await probe('admin_rides_live_authenticated', 'GET', '/admin/rides/live', {
        headers: { authorization: `Bearer ${adminToken}` },
      }),
    );
  }

  const evaluation = evaluateRideDeployedVerification(
    {
      environment,
      baseUrl: normalized.baseUrl,
      checkedAt: now.toISOString(),
      expectedCommit,
      expectedVersion,
      probes,
    },
    { now, maxLatencyMs, localFixtureOnly },
  );
  const evidenceDir = path.resolve(ROOT, argValue('evidence-dir', 'backups'));
  const result = {
    gate: 'RIDES-DEPLOYED-VERIFICATION',
    schemaVersion: RIDE_DEPLOYED_VERIFICATION_SCHEMA_VERSION,
    generatedAt: now.toISOString(),
    target: {
      baseUrl: normalized.baseUrl,
      apiBase: normalized.apiBase,
      environment,
    },
    localFixtureOnly,
    metricsTokenConfigured: Boolean(metricsToken),
    authenticatedProbes: {
      rider: Boolean(riderToken),
      admin: Boolean(adminToken),
    },
    ...evaluation,
    probes: probes.map(sanitizeProbe),
    note: localFixtureOnly
      ? 'LOCAL FIXTURE ONLY: this run validates the verification tool against a local fixture and is NOT deployed-environment verification.'
      : 'Read-only deployed-environment probe report. Passing this CLI does not replace human UAT sign-off, external approvals or deployed backup/soak/rollback/chaos drills; no state was mutated.',
  };
  const { file } = writeEvidence(evidenceDir, 'rides-deployed-verification', result);
  if (hasFlag('json')) {
    console.log(JSON.stringify({ ...result, evidenceFile: file }, null, 2));
  } else {
    console.log(
      `Rides deployed verification @ ${result.generatedAt} env=${environment} baseUrl=${normalized.baseUrl}`,
    );
    console.log(
      `  ok=${evaluation.ok} deployedEnvironmentVerified=${evaluation.deployedEnvironmentVerified} localFixtureOnly=${localFixtureOnly} requiredPassed=${evaluation.summary.requiredPassed}/${evaluation.summary.requiredProbes}`,
    );
    for (const check of evaluation.checks) {
      const label = check.skipped ? 'SKIPPED' : check.ok ? 'PASS' : 'FAIL';
      console.log(
        `  [${label}] ${check.id} status=${check.status ?? 'n/a'} durationMs=${check.durationMs ?? 'n/a'}${check.issues.length ? ` issues=${check.issues.join(',')}` : ''}`,
      );
    }
    if (evaluation.blockers.length) console.log(`  blockers: ${evaluation.blockers.join(', ')}`);
    console.log(`Evidence: ${file}`);
  }
  process.exitCode = evaluation.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(`rides-deployed-verification failed: ${error?.message || error}`);
  process.exitCode = 2;
});
