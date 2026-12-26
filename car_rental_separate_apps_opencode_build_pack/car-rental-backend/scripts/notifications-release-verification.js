#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Phase 7 notification stack release verification & checklist CLI.
 *
 * Runs deterministic repository/contract checks (catalog freeze/parity, app
 * background push handlers + unified inbox cleanup, backend wiring, admin ops
 * routes/permissions, schema/manifest indexes, env/docs/ops tooling) and
 * optionally probes a deployed API (read-only GETs) and merges explicit
 * external production-gate evidence. Writes evidence JSON; never fabricates
 * external approvals or tokens.
 *
 * Safety:
 *   - static checks are read-only;
 *   - live probes are GET-only, never print/store tokens, and unsafe/local
 *     base URLs are rejected unless --local-fixture (fixture mode never counts
 *     as deployed-environment verification);
 *   - external gates must include satisfied=true + non-empty evidenceRef.
 *
 * Usage:
 *   node scripts/notifications-release-verification.js
 *   node scripts/notifications-release-verification.js --json
 *   node scripts/notifications-release-verification.js \
 *     --base-url=https://api.staging.example.com --environment=staging \
 *     --metrics-token=$env:METRICS_TOKEN --admin-token=$env:NOTIFICATIONS_VERIFY_ADMIN_TOKEN
 *   node scripts/notifications-release-verification.js \
 *     --external-evidence=backups/notifications-external-gates.json --require-external
 *
 * Env: NOTIFICATIONS_VERIFY_BASE_URL, NOTIFICATIONS_VERIFY_ENVIRONMENT,
 * NOTIFICATIONS_VERIFY_METRICS_TOKEN / METRICS_TOKEN,
 * NOTIFICATIONS_VERIFY_ADMIN_TOKEN.
 * Evidence: backups/notifications-release-verification-<timestamp>.json
 * Exit codes: 0 gate passed; 1 local/live/required-external gate failed;
 * 2 usage/setup/IO error.
 */
require('dotenv').config({ quiet: true });
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');

const BACKEND_ROOT = path.resolve(__dirname, '..');
const PACK_ROOT = path.resolve(BACKEND_ROOT, '..');
const {
  NOTIFICATION_RELEASE_EXTERNAL_GATES,
  evaluateNotificationLiveProbes,
  evaluateNotificationReleaseVerification,
} = require(path.join(BACKEND_ROOT, 'src/push/notification-release.rules.ts'));

function clean(value) {
  return String(value ?? '').trim();
}

function argValue(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function hasFlag(name) {
  return process.argv.slice(2).includes(`--${name}`);
}

function readFile(file) {
  try {
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  } catch {
    return '';
  }
}

function walkFiles(dir, extensions, out = []) {
  if (!fs.existsSync(dir)) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.expo') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, extensions, out);
    else if (extensions.includes(path.extname(entry.name))) out.push(full);
  }
  return out;
}

function runCheck(id, required, fn) {
  try {
    const result = fn();
    const ok = result === true || Boolean(result && result.ok === true);
    return {
      id,
      required,
      ok,
      detail: String((result && result.detail) || (ok ? 'passed' : 'failed')).slice(0, 600),
      ...(result && result.evidence ? { evidence: String(result.evidence).slice(0, 300) } : {}),
    };
  } catch (error) {
    return {
      id,
      required,
      ok: false,
      detail: String(error && error.message ? error.message : error).slice(0, 600),
    };
  }
}

function checkCatalogContract() {
  const catalog = require(path.join(
    BACKEND_ROOT,
    'src/push/notification-event-catalog.ts',
  ));
  const problems = catalog.validateNotificationEventCatalog();
  const total = catalog.NOTIFICATION_EVENT_CATALOG.length;
  const customer = catalog.listNotificationEventsForAudience('customer').length;
  const captain = catalog.listNotificationEventsForAudience('captain').length;
  const ok =
    problems.length === 0 && total === 86 && customer === 51 && captain === 35;
  return {
    ok,
    detail: `${total} events (${customer} customer / ${captain} captain); validation problems=${problems.length}`,
    evidence: problems.slice(0, 3).join('; '),
  };
}

function checkAppPushPolicyParity() {
  const mobile = path.join(PACK_ROOT, 'car-rental-mobile');
  const captain = path.join(PACK_ROOT, 'car-rental-captain');
  const mobilePolicy = readFile(path.join(mobile, 'src/lib/pushPolicy.ts'));
  const captainPolicy = readFile(path.join(captain, 'src/lib/pushPolicy.ts'));
  const files = [
    path.join(mobile, 'src/lib/notification-prefs-rules.ts'),
    path.join(captain, 'src/lib/notification-prefs-rules.ts'),
    path.join(mobile, 'src/lib/notification-catalog-parity.test.mjs'),
    path.join(captain, 'src/lib/notification-catalog-parity.test.mjs'),
    path.join(mobile, 'src/lib/pushPolicy.test.mjs'),
    path.join(captain, 'src/lib/pushPolicy.test.mjs'),
  ];
  const missing = files.filter((file) => !fs.existsSync(file));
  const identical =
    mobilePolicy.length > 0 && mobilePolicy === captainPolicy;
  return {
    ok: identical && missing.length === 0,
    detail: `pushPolicy byte-identical=${identical} (${mobilePolicy.length} bytes); missing parity/pref files=${missing.length}`,
    evidence: missing.map((file) => path.basename(file)).join(', '),
  };
}

function checkAppBackgroundHandlers() {
  const apps = [
    {
      name: 'customer',
      root: path.join(PACK_ROOT, 'car-rental-mobile'),
      channel: 'CUSTOMER_ALERT_CHANNEL_ID',
    },
    {
      name: 'captain',
      root: path.join(PACK_ROOT, 'car-rental-captain'),
      channel: 'CAPTAIN_ALERT_CHANNEL_ID',
    },
  ];
  const problems = [];
  for (const app of apps) {
    const push = readFile(path.join(app.root, 'src/lib/push.ts'));
    const layout = readFile(path.join(app.root, 'src/app/_layout.tsx'));
    if (!push.includes('registerBackgroundPushHandler')) {
      problems.push(`${app.name}:missing_registerBackgroundPushHandler`);
    }
    if (!push.includes('setBackgroundMessageHandler')) {
      problems.push(`${app.name}:missing_setBackgroundMessageHandler`);
    }
    if (!push.includes('scheduleNotificationAsync')) {
      problems.push(`${app.name}:missing_presenter`);
    }
    if (!push.includes(app.channel) || !push.includes('channelId:')) {
      problems.push(`${app.name}:missing_android_channel`);
    }
    if (!layout.includes('registerBackgroundPushHandler()')) {
      problems.push(`${app.name}:background_handler_not_registered_at_boot`);
    }
  }
  return {
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? 'customer + captain background FCM handlers/channel/presenter registered at boot'
        : `problems: ${problems.join(', ')}`,
  };
}

function checkAppUnifiedInboxCleanup() {
  const legacyPatterns = [
    '/rider/notifications',
    '/rider/notification-preferences',
    '/portal/notification-preferences',
  ];
  const apps = [
    { name: 'customer', root: path.join(PACK_ROOT, 'car-rental-mobile') },
    { name: 'captain', root: path.join(PACK_ROOT, 'car-rental-captain') },
  ];
  const problems = [];
  for (const app of apps) {
    const srcRoot = path.join(app.root, 'src');
    const files = walkFiles(srcRoot, ['.ts', '.tsx']);
    for (const file of files) {
      const content = readFile(file);
      for (const pattern of legacyPatterns) {
        if (content.includes(pattern)) {
          problems.push(
            `${app.name}:${path.relative(app.root, file).replace(/\\/g, '/')}:${pattern}`,
          );
        }
      }
    }
    const inbox = readFile(path.join(srcRoot, 'app/inbox.tsx'));
    const engagement = readFile(path.join(srcRoot, 'lib/engagement.ts'));
    if (!inbox.includes('../lib/engagement') || !engagement.includes('/notifications/inbox')) {
      problems.push(`${app.name}:inbox_not_unified`);
    }
    const rewardsSync = readFile(path.join(srcRoot, 'lib/rewardsSync.ts'));
    if (!rewardsSync.includes('inbox.updated')) {
      problems.push(`${app.name}:rewardsSync_missing_inbox_updated`);
    }
  }
  return {
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? 'both apps use unified /notifications/* inbox/preferences, no legacy endpoints, inbox.updated invalidation present'
        : `problems: ${problems.slice(0, 6).join(', ')}`,
  };
}

function checkBackendPipelineWiring() {
  const files = {
    pushModule: path.join(BACKEND_ROOT, 'src/push/push.module.ts'),
    dispatch: path.join(BACKEND_ROOT, 'src/push/notification-dispatch.service.ts'),
    firebase: path.join(BACKEND_ROOT, 'src/push/firebase-push.provider.ts'),
    observability: path.join(BACKEND_ROOT, 'src/push/notification-observability.service.ts'),
    dailyScheduler: path.join(
      BACKEND_ROOT,
      'src/rides/engagement/notification-daily-scheduler.service.ts',
    ),
    rideDispatcher: path.join(
      BACKEND_ROOT,
      'src/rides/notifications/ride-push-dispatcher.service.ts',
    ),
  };
  const contents = Object.fromEntries(
    Object.entries(files).map(([key, file]) => [key, readFile(file)]),
  );
  const problems = [];
  if (!contents.pushModule.includes('NotificationDispatchService'))
    problems.push('pushModule:missing_dispatch');
  if (!contents.pushModule.includes('NotificationObservabilityService'))
    problems.push('pushModule:missing_observability');
  if (!contents.dispatch.includes('dispatch(') || !contents.dispatch.includes('NotificationDispatchResult'))
    problems.push('dispatch:missing_pipeline');
  if (!contents.firebase.includes('RIDES_PUSH_ENABLED') || !contents.firebase.includes('FCM_SERVICE_ACCOUNT_JSON'))
    problems.push('firebase:missing_flag_or_credentials');
  if (!contents.observability.includes('getHealth(') || !contents.observability.includes('getRollout('))
    problems.push('observability:missing_methods');
  if (!contents.dailyScheduler.includes('runTick('))
    problems.push('dailyScheduler:missing_runTick');
  if (!contents.rideDispatcher.includes('NotificationDispatchService'))
    problems.push('rideDispatcher:missing_unified_dispatch');
  return {
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? 'unified dispatch/FCM/ride dispatcher/daily scheduler/observability wiring present'
        : `problems: ${problems.join(', ')}`,
  };
}

function checkBackendAdminOpsRoutes() {
  const { PATH_METADATA, METHOD_METADATA } = require('@nestjs/common/constants');
  const { RequestMethod } = require('@nestjs/common');
  const { PERMISSIONS_KEY } = require(path.join(
    BACKEND_ROOT,
    'src/common/decorators/auth.decorators.ts',
  ));
  const controllerModule = require(path.join(
    BACKEND_ROOT,
    'src/rides/engagement/admin-notification-ops.controller.ts',
  ));
  const ControllerClass = controllerModule.AdminNotificationOpsController;
  const proto = ControllerClass.prototype;
  const basePath = Reflect.getMetadata(PATH_METADATA, ControllerClass);
  const permissions = Reflect.getMetadata(PERMISSIONS_KEY, ControllerClass) || [];
  const routes = ['health', 'deliveries', 'rollout'];
  const problems = [];
  if (basePath !== 'admin/engagement/notifications') {
    problems.push(`base_path=${String(basePath)}`);
  }
  if (!permissions.includes('notifications.manage')) {
    problems.push('missing_permission:notifications.manage');
  }
  for (const route of routes) {
    if (typeof proto[route] !== 'function') problems.push(`missing_method:${route}`);
    else {
      if (Reflect.getMetadata(PATH_METADATA, proto[route]) !== route) {
        problems.push(`route_path:${route}`);
      }
      if (Reflect.getMetadata(METHOD_METADATA, proto[route]) !== RequestMethod.GET) {
        problems.push(`route_method:${route}`);
      }
    }
  }
  const healthController = readFile(path.join(BACKEND_ROOT, 'src/health/health.controller.ts'));
  const healthModule = readFile(path.join(BACKEND_ROOT, 'src/health/health.module.ts'));
  if (
    !healthController.includes('notificationOps') ||
    !healthController.includes('renderPrometheus') ||
    !healthController.includes('{ notifications }')
  ) {
    problems.push('health_controller_not_wired');
  }
  if (!healthModule.includes('PushModule')) problems.push('health_module_missing_push');
  return {
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? 'GET /admin/engagement/notifications/{health,deliveries,rollout} wired with notifications.manage; health metrics/slo notification hooks present'
        : `problems: ${problems.join(', ')}`,
  };
}

function checkSchemaManifestSync() {
  const { NotificationDeliverySchema } = require(path.join(
    BACKEND_ROOT,
    'src/push/schemas/notification-delivery.schema.ts',
  ));
  const expected = [
    'ux_notification_deliveries_notification_device_channel',
    'ix_notification_deliveries_company_created',
    'ix_notification_deliveries_event_created',
    'ix_notification_deliveries_created',
  ];
  const schemaNames = new Set(
    (NotificationDeliverySchema.indexes() || [])
      .map(([, options]) => options && options.name)
      .filter(Boolean),
  );
  const manifest = readFile(path.join(BACKEND_ROOT, 'src/rides/schemas/rides-index-manifest.ts'));
  const missing = expected.filter((name) => !schemaNames.has(name) || !manifest.includes(name));
  const collection = NotificationDeliverySchema.get('collection');
  return {
    ok: collection === 'notification_deliveries' && missing.length === 0,
    detail: `collection=${String(collection)}; indexes=${schemaNames.size}; missing manifest/schema sync=${missing.length}`,
    evidence: missing.join(', '),
  };
}

function checkEnvAndFlagsDocumented() {
  const requiredKeys = [
    'RIDES_PUSH_ENABLED',
    'FCM_SERVICE_ACCOUNT_JSON',
    'FCM_PROJECT_ID',
    'GOOGLE_APPLICATION_CREDENTIALS',
    'ENGAGEMENT_PUSHES_ENABLED',
    'ENGAGEMENT_SMS_FALLBACK_ENABLED',
    'ENGAGEMENT_SCHEDULER_TICK_INTERVAL_MS',
    'ENGAGEMENT_SCHEDULER_WINDOW_MINUTES',
    'NOTIFICATION_DAILY_PUSHES_ENABLED',
    'NOTIFICATION_OBS_WINDOW_MINUTES',
    'NOTIFICATION_OBS_MIN_SAMPLES',
    'NOTIFICATION_OBS_MAX_ROWS',
    'NOTIFICATION_OBS_CACHE_MS',
    'NOTIFICATION_OBS_PUSH_FAILURE_WARN',
    'NOTIFICATION_OBS_PUSH_FAILURE_CRITICAL',
    'NOTIFICATION_OBS_PROVIDER_UNAVAILABLE_WARN',
    'NOTIFICATION_OBS_PROVIDER_UNAVAILABLE_CRITICAL',
    'NOTIFICATION_OBS_INBOX_FAILURE_WARN',
    'NOTIFICATION_OBS_INBOX_FAILURE_CRITICAL',
    'NOTIFICATION_OBS_CRITICAL_FAILURE_MAX',
  ];
  const envText = readFile(path.join(BACKEND_ROOT, '.env.example'));
  const active = new Map();
  for (const rawLine of envText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) active.set(match[1], match[2].trim());
  }
  const missing = requiredKeys.filter((key) => !active.has(key));
  const pushDefaultOff = active.get('RIDES_PUSH_ENABLED') === 'false';
  const engagementDefaultOff =
    active.get('ENGAGEMENT_PUSHES_ENABLED') === 'false' &&
    active.get('ENGAGEMENT_SMS_FALLBACK_ENABLED') === 'false';
  return {
    ok: missing.length === 0 && pushDefaultOff && engagementDefaultOff,
    detail: `.env.example keys=${active.size}; missing=${missing.length}; safe defaults (RIDES_PUSH_ENABLED=false, engagement flags=false)=${pushDefaultOff && engagementDefaultOff}`,
    evidence: missing.join(', '),
  };
}

function checkDocsAndOpsTooling() {
  const files = {
    pipeline: path.join(PACK_ROOT, 'docs/rides/NOTIFICATIONS-PUSH-PIPELINE.md'),
    catalog: path.join(PACK_ROOT, 'docs/rides/NOTIFICATION-EVENT-CATALOG.md'),
    checklist: path.join(PACK_ROOT, 'docs/rides/NOTIFICATIONS-RELEASE-CHECKLIST.md'),
    apiContracts: path.join(PACK_ROOT, 'docs/rides/API-CONTRACTS.md'),
    rbacFlags: path.join(PACK_ROOT, 'docs/rides/RBAC-AND-FLAGS.md'),
    opsCli: path.join(BACKEND_ROOT, 'scripts/notifications-observability-report.js'),
    verifyCli: path.join(BACKEND_ROOT, 'scripts/notifications-release-verification.js'),
  };
  const text = Object.fromEntries(
    Object.entries(files).map(([key, file]) => [key, readFile(file)]),
  );
  const problems = [];
  for (const [key, content] of Object.entries(text)) {
    if (!content.trim()) problems.push(`empty:${key}`);
  }
  if (!text.catalog.includes('86 events')) problems.push('catalog_doc_86_events');
  if (!text.pipeline.includes('Phase 6') || !text.pipeline.includes('Phase 7'))
    problems.push('pipeline_doc_phases');
  if (
    !text.checklist.includes('Release checklist') &&
    !text.checklist.toLowerCase().includes('release checklist')
  ) {
    problems.push('checklist_doc_heading');
  }
  if (!text.apiContracts.includes('admin/engagement/notifications/health'))
    problems.push('api_contracts_missing_routes');
  if (!text.rbacFlags.includes('admin/engagement/notifications/{health,deliveries,rollout}'))
    problems.push('rbac_flags_missing_routes');
  let pkg = {};
  try {
    pkg = JSON.parse(readFile(path.join(BACKEND_ROOT, 'package.json')) || '{}');
  } catch {
    problems.push('package_json_unreadable');
  }
  const scripts = pkg.scripts || {};
  if (!scripts['notifications:obs']) problems.push('package_script_notifications:obs');
  if (!scripts['notifications:verify']) problems.push('package_script_notifications:verify');
  return {
    ok: problems.length === 0,
    detail:
      problems.length === 0
        ? 'pipeline/catalog/checklist/API/RBAC docs + ops/verify CLIs + npm scripts present'
        : `problems: ${problems.join(', ')}`,
  };
}

function collectStaticChecks() {
  return [
    runCheck('catalog_contract', true, checkCatalogContract),
    runCheck('app_push_policy_parity', true, checkAppPushPolicyParity),
    runCheck('app_background_push_handlers', true, checkAppBackgroundHandlers),
    runCheck('app_unified_inbox_cleanup', true, checkAppUnifiedInboxCleanup),
    runCheck('backend_pipeline_wiring', true, checkBackendPipelineWiring),
    runCheck('backend_admin_ops_routes', true, checkBackendAdminOpsRoutes),
    runCheck('backend_schema_manifest_sync', true, checkSchemaManifestSync),
    runCheck('env_and_flags_documented', true, checkEnvAndFlagsDocumented),
    runCheck('docs_and_ops_tooling', true, checkDocsAndOpsTooling),
  ];
}

function normalizeApiBase(rawBase) {
  const url = new URL(rawBase);
  const pathname = url.pathname.replace(/\/+$/, '');
  let apiPath;
  if (!pathname || pathname === '/') apiPath = '/api/v1';
  else if (pathname.endsWith('/api/v1')) apiPath = pathname;
  else apiPath = `${pathname}/api/v1`;
  return { origin: url.origin, apiBase: `${url.origin}${apiPath}` };
}

function redactUri(uri) {
  return String(uri || '').replace(/\/\/[^@/]+@/, '//***@');
}

async function httpGet(url, { headers = {}, timeoutMs = 10_000 } = {}) {
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const text = await res.text().catch(() => '');
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    return {
      status: res.status,
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      contentType: String(res.headers.get('content-type') || ''),
      cacheControl: String(res.headers.get('cache-control') || ''),
      text,
      json,
    };
  } catch (error) {
    return {
      status: 0,
      durationMs: Math.round((performance.now() - started) * 100) / 100,
      contentType: '',
      cacheControl: '',
      text: '',
      json: undefined,
      error:
        error && error.name === 'AbortError'
          ? `TIMEOUT_${timeoutMs}MS`
          : String(error && error.message ? error.message : error).slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runLiveProbes(options) {
  const { apiBase, metricsToken, adminToken, timeoutMs } = options;
  const probes = [];
  const record = (id, probe, ok, detail, summary = {}) => {
    probes.push({
      id,
      ok: Boolean(ok),
      status: probe.status,
      durationMs: probe.durationMs,
      ...(probe.error ? { detail: probe.error } : detail ? { detail } : {}),
      summary,
    });
  };

  const health = await httpGet(`${apiBase}/health`, { timeoutMs });
  record(
    'health_live',
    health,
    health.status === 200 &&
      Boolean(health.json?.success === true || health.json?.status === 'ok'),
    'GET /health',
    {
      status: health.json?.status ?? null,
      success: health.json?.success ?? null,
    },
  );

  const ready = await httpGet(`${apiBase}/health/ready`, { timeoutMs });
  record(
    'health_ready',
    ready,
    ready.status === 200 &&
      ready.json?.ready === true &&
      !(Array.isArray(ready.json?.failedRequired) && ready.json.failedRequired.length > 0),
    'GET /health/ready',
    {
      ready: ready.json?.ready ?? null,
      environment: ready.json?.environment ?? null,
      failedRequiredCount: Array.isArray(ready.json?.failedRequired)
        ? ready.json.failedRequired.length
        : null,
    },
  );

  const slo = await httpGet(`${apiBase}/health/slo`, { timeoutMs });
  const notes = slo.json?.notifications;
  record(
    'health_slo_notifications',
    slo,
    slo.status === 200 &&
      Boolean(notes && typeof notes === 'object') &&
      typeof notes.overallStatus === 'string' &&
      Array.isArray(notes.alerts),
    'GET /health/slo notifications snapshot',
    notes && typeof notes === 'object'
      ? {
          overallStatus: notes.overallStatus ?? null,
          available: notes.available ?? null,
          alertCount: Array.isArray(notes.alerts) ? notes.alerts.length : null,
          windowMinutes: notes.windowMinutes ?? null,
          totalDeliveries: notes.summary?.totalDeliveries ?? null,
        }
      : {},
  );

  const metricsHeaders = metricsToken ? { 'x-metrics-token': metricsToken } : {};
  const metrics = await httpGet(`${apiBase}/health/metrics`, {
    headers: metricsHeaders,
    timeoutMs,
  });
  const metricsHasDelivery = metrics.text.includes(
    'car_rental_notification_deliveries_total{',
  );
  const metricsHasAvailability = metrics.text.includes(
    'car_rental_notification_observability_available',
  );
  record(
    'health_metrics_notifications',
    metrics,
    metrics.status === 200 &&
      metrics.contentType.includes('text/plain') &&
      metricsHasDelivery &&
      metricsHasAvailability,
    'GET /health/metrics notification series',
    {
      containsDeliverySeries: metricsHasDelivery,
      containsAvailability: metricsHasAvailability,
      textLength: metrics.text.length,
    },
  );

  const unauthorizedPaths = [
    ['admin_health_unauthorized', '/admin/engagement/notifications/health'],
    ['admin_deliveries_unauthorized', '/admin/engagement/notifications/deliveries?limit=5'],
    ['admin_rollout_unauthorized', '/admin/engagement/notifications/rollout'],
  ];
  for (const [id, endpoint] of unauthorizedPaths) {
    const probe = await httpGet(`${apiBase}${endpoint}`, { timeoutMs });
    record(
      id,
      probe,
      probe.status === 401 || probe.status === 403,
      `GET ${endpoint} unauthenticated denial`,
      { status: probe.status },
    );
  }

  if (adminToken) {
    const authHeaders = { authorization: `Bearer ${adminToken}` };
    const adminHealth = await httpGet(
      `${apiBase}/admin/engagement/notifications/health`,
      { headers: authHeaders, timeoutMs },
    );
    record(
      'admin_health_authenticated',
      adminHealth,
      adminHealth.status === 200 &&
        Boolean(adminHealth.json && typeof adminHealth.json === 'object') &&
        typeof adminHealth.json.overallStatus === 'string' &&
        Boolean(adminHealth.json.summary) &&
        Array.isArray(adminHealth.json.alerts),
      'GET /admin/engagement/notifications/health authenticated',
      adminHealth.json && typeof adminHealth.json === 'object'
        ? {
            overallStatus: adminHealth.json.overallStatus ?? null,
            totalDeliveries: adminHealth.json.summary?.totalDeliveries ?? null,
            alertCount: Array.isArray(adminHealth.json.alerts)
              ? adminHealth.json.alerts.length
              : null,
          }
        : {},
    );

    const adminDeliveries = await httpGet(
      `${apiBase}/admin/engagement/notifications/deliveries?limit=5`,
      { headers: authHeaders, timeoutMs },
    );
    record(
      'admin_deliveries_authenticated',
      adminDeliveries,
      adminDeliveries.status === 200 &&
        Array.isArray(adminDeliveries.json?.items) &&
        typeof adminDeliveries.json?.total === 'number',
      'GET /admin/engagement/notifications/deliveries authenticated',
      adminDeliveries.json && typeof adminDeliveries.json === 'object'
        ? {
            total: adminDeliveries.json.total ?? null,
            itemCount: Array.isArray(adminDeliveries.json.items)
              ? adminDeliveries.json.items.length
              : null,
            page: adminDeliveries.json.page ?? null,
            limit: adminDeliveries.json.limit ?? null,
          }
        : {},
    );

    const adminRollout = await httpGet(
      `${apiBase}/admin/engagement/notifications/rollout`,
      { headers: authHeaders, timeoutMs },
    );
    record(
      'admin_rollout_authenticated',
      adminRollout,
      adminRollout.status === 200 &&
        Boolean(adminRollout.json?.flags) &&
        Boolean(adminRollout.json?.fcm) &&
        Boolean(adminRollout.json?.gates),
      'GET /admin/engagement/notifications/rollout authenticated',
      adminRollout.json && typeof adminRollout.json === 'object'
        ? {
            status: adminRollout.json.status ?? null,
            stage: adminRollout.json.stage ?? null,
            pushState: adminRollout.json.fcm?.pushState ?? null,
            ridesPushEnabled: adminRollout.json.flags?.ridesPushEnabled ?? null,
            engagementPushesEnabled:
              adminRollout.json.flags?.engagementPushesEnabled ?? null,
            notificationDailyPushesEnabled:
              adminRollout.json.flags?.notificationDailyPushesEnabled ?? null,
            activeDevices: adminRollout.json.devices?.active ?? null,
            gates: adminRollout.json.gates ?? null,
          }
        : {},
    );
  }

  return probes;
}

function loadExternalEvidence(fileInput) {
  if (!fileInput) return [];
  const file = path.resolve(process.cwd(), fileInput);
  let parsed;
  try {
    const rawText = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    parsed = JSON.parse(rawText);
  } catch (error) {
    const wrapped = new Error(
      `Unable to read external gate evidence ${fileInput}: ${error?.message || error}`,
    );
    wrapped.usage = true;
    throw wrapped;
  }
  const raw = parsed && typeof parsed === 'object' ? parsed.gates ?? parsed : [];
  const entries = [];
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      entries.push({
        id: clean(entry.id),
        satisfied: entry.satisfied === true,
        evidenceRef: clean(entry.evidenceRef ?? entry.ref ?? ''),
      });
    }
    return entries;
  }
  if (raw && typeof raw === 'object') {
    for (const [id, value] of Object.entries(raw)) {
      if (!value || typeof value !== 'object') continue;
      entries.push({
        id: clean(id),
        satisfied: value.satisfied === true,
        evidenceRef: clean(value.evidenceRef ?? value.ref ?? ''),
      });
    }
  }
  return entries;
}

function printReport(evidence, evidenceFile) {
  console.log(`Notifications release verification @ ${evidence.generatedAt}`);
  console.log(
    `Local gate: ${evidence.local.ok ? 'PASS' : 'FAIL'} (${evidence.local.passed}/${evidence.local.total} checks passed, ${evidence.local.failed} failed)`,
  );
  for (const check of evidence.local.checks) {
    const marker = check.ok ? 'PASS' : check.required ? 'FAIL' : 'WARN';
    console.log(`  [${marker}] ${check.id}: ${check.detail}`);
  }
  if (evidence.live) {
    console.log(
      `Live probes: ${evidence.live.ok ? 'PASS' : 'FAIL'} (${evidence.live.summary.requiredPassed}/${evidence.live.summary.requiredTotal} required, optional checked=${evidence.live.summary.optionalChecked} passed=${evidence.live.summary.optionalPassed}, localFixtureOnly=${evidence.live.localFixtureOnly}, deployedEnvironmentVerified=${evidence.live.deployedEnvironmentVerified})`,
    );
    if (evidence.live.blockers.length) {
      console.log(`  live blockers: ${evidence.live.blockers.join(', ')}`);
    }
  } else {
    console.log('Live probes: NOT RUN (pass --base-url=<https://host> --environment=staging|production)');
  }
  console.log(
    `External production gates: ${evidence.external.openBlockers.length === 0 ? 'SATISFIED' : `OPEN (${evidence.external.openBlockers.length} required)`}`,
  );
  for (const gate of evidence.external.gates) {
    const marker =
      gate.status === 'satisfied'
        ? 'SATISFIED'
        : gate.status === 'open'
          ? 'OPEN'
          : 'N/A';
    console.log(
      `  [${marker}] ${gate.id}${gate.required ? '' : ' (optional)'}: ${gate.title}${gate.evidenceRef ? ` — evidenceRef=${gate.evidenceRef}` : ''}`,
    );
  }
  console.log(
    `Release candidate ready: ${evidence.releaseCandidateReady ? 'YES' : 'NO'} | productionReady: ${evidence.productionReady ? 'YES' : 'NO'}`,
  );
  if (evidence.blockers.length) {
    console.log(`Blockers: ${evidence.blockers.join(', ')}`);
  }
  console.log(`Evidence: ${evidenceFile}`);
}

async function main() {
  const startedAt = new Date();
  const baseUrlArg = clean(
    argValue('base-url', '') || process.env.NOTIFICATIONS_VERIFY_BASE_URL || '',
  );
  const environment = clean(
    argValue('environment', '') || process.env.NOTIFICATIONS_VERIFY_ENVIRONMENT || '',
  ).toLowerCase();
  const localFixture = hasFlag('local-fixture');
  const requireLive = hasFlag('require-live');
  const requireExternal = hasFlag('require-external');
  const evidenceDir = path.resolve(
    process.cwd(),
    argValue('evidence-dir', 'backups'),
  );
  const timeoutRaw = Number.parseInt(
    clean(argValue('timeout-ms', '') || process.env.NOTIFICATIONS_VERIFY_TIMEOUT_MS || '10000'),
    10,
  );
  const timeoutMs =
    Number.isFinite(timeoutRaw) && timeoutRaw >= 500
      ? Math.min(120_000, timeoutRaw)
      : 10_000;
  const maxLatencyRaw = Number.parseInt(
    clean(
      argValue('max-latency-ms', '') ||
        process.env.NOTIFICATIONS_VERIFY_MAX_LATENCY_MS ||
        '5000',
    ),
    10,
  );
  const maxLatencyMs =
    Number.isFinite(maxLatencyRaw) && maxLatencyRaw >= 500 ? maxLatencyRaw : 5000;

  if (requireLive && !baseUrlArg) {
    console.error(
      '--require-live requires --base-url=<https://deployed-host> (or NOTIFICATIONS_VERIFY_BASE_URL)',
    );
    process.exitCode = 2;
    return;
  }
  if (baseUrlArg && !['staging', 'production'].includes(environment)) {
    console.error(
      '--environment=staging|production is required when probing a deployed API',
    );
    process.exitCode = 2;
    return;
  }

  const checks = collectStaticChecks();

  let live = null;
  let normalizedTarget = null;
  if (baseUrlArg) {
    let normalized;
    try {
      normalized = normalizeApiBase(baseUrlArg);
    } catch (error) {
      console.error(`Invalid --base-url: ${error?.message || error}`);
      process.exitCode = 2;
      return;
    }
    normalizedTarget = normalized;
    const metricsToken = clean(
      argValue('metrics-token', '') ||
        process.env.NOTIFICATIONS_VERIFY_METRICS_TOKEN ||
        process.env.METRICS_TOKEN ||
        '',
    );
    const adminToken = clean(
      argValue('admin-token', '') ||
        process.env.NOTIFICATIONS_VERIFY_ADMIN_TOKEN ||
        '',
    );
    const probes = await runLiveProbes({
      apiBase: normalized.apiBase,
      metricsToken,
      adminToken,
      timeoutMs,
    });
    live = evaluateNotificationLiveProbes({
      probes,
      baseUrl: baseUrlArg,
      environment,
      localFixture,
      maxLatencyMs,
    });
  }

  let externalGates = [];
  try {
    externalGates = loadExternalEvidence(argValue('external-evidence', ''));
  } catch (error) {
    console.error(error?.message || error);
    process.exitCode = 2;
    return;
  }

  const result = evaluateNotificationReleaseVerification({
    checks,
    externalGates,
    env: process.env,
    live,
    now: startedAt,
  });
  const evidence = {
    ...result,
    target: baseUrlArg && normalizedTarget
      ? {
          baseUrl: redactUri(normalizedTarget.apiBase),
          environment,
          localFixtureOnly: localFixture,
        }
      : null,
    envSummary: {
      ridesPushEnabled: clean(process.env.RIDES_PUSH_ENABLED).toLowerCase() === 'true',
      engagementPushesEnabled: ['1', 'true', 'yes', 'on'].includes(
        clean(process.env.ENGAGEMENT_PUSHES_ENABLED).toLowerCase(),
      ),
      notificationDailyPushesEnabledRaw: clean(
        process.env.NOTIFICATION_DAILY_PUSHES_ENABLED,
      ),
      engagementSmsFallbackEnabled: ['1', 'true', 'yes', 'on'].includes(
        clean(process.env.ENGAGEMENT_SMS_FALLBACK_ENABLED).toLowerCase(),
      ),
      fcmCredentialsConfigured: Boolean(
        clean(process.env.FCM_SERVICE_ACCOUNT_JSON) ||
          clean(process.env.GOOGLE_APPLICATION_CREDENTIALS),
      ),
    },
    externalGateCatalog: NOTIFICATION_RELEASE_EXTERNAL_GATES.map((gate) => ({
      id: gate.id,
      title: gate.title,
      requiredForProduction: gate.requiredForProduction,
      ...(gate.conditionalFlag ? { conditionalFlag: gate.conditionalFlag } : {}),
    })),
  };

  fs.mkdirSync(evidenceDir, { recursive: true });
  const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
  const evidenceFile = path.join(
    evidenceDir,
    `notifications-release-verification-${stamp}.json`,
  );
  fs.writeFileSync(evidenceFile, JSON.stringify(evidence, null, 2));

  if (hasFlag('json')) {
    console.log(JSON.stringify({ ...evidence, evidenceFile }, null, 2));
  } else {
    printReport(evidence, evidenceFile);
  }

  const failed =
    !result.ok ||
    (requireExternal && !result.productionReady) ||
    (requireLive && !result.deployedEnvironmentVerified);
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 2;
});
