#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Phase 6 notification observability / rollout report CLI.
 *
 * Read-only: aggregates `notification_deliveries` (+ `pushdevices` coverage)
 * for the notification delivery pipeline, evaluates delivery-health alerts,
 * rollout readiness and runbooks, prints a dashboard summary (or JSON) and
 * writes evidence JSON. Never mutates data or sends notifications.
 *
 * Usage:
 *   node scripts/notifications-observability-report.js
 *   node scripts/notifications-observability-report.js --company=comp_demo_seed01
 *   node scripts/notifications-observability-report.js --window-minutes=60 --json
 *   node scripts/notifications-observability-report.js --json --fail-on-warning
 *   node scripts/notifications-observability-report.js --uri=mongodb://127.0.0.1:27017/car-rental
 *
 * Env: MONGODB_URI, NOTIFICATION_OBS_COMPANY, NOTIFICATION_OBS_* thresholds.
 * Evidence: backups/notifications-observability-<timestamp>.json
 * Exit codes: 0 healthy (or warning without --fail-on-warning), 1 critical
 * (or warning/blocked with --fail-on-warning), 2 MongoDB unavailable.
 */
require('dotenv').config({ quiet: true });
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const {
  NotificationObservabilityService,
} = require('../src/push/notification-observability.service.ts');
const {
  resolveNotificationObservabilityPolicy,
} = require('../src/push/notification-observability.rules.ts');

function argValue(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function hasFlag(name) {
  return process.argv.slice(2).includes(`--${name}`);
}

function envFileValue(key) {
  const envFile = path.join(process.cwd(), '.env');
  if (!fs.existsSync(envFile)) return '';
  const line = fs
    .readFileSync(envFile, 'utf8')
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).trim() : '';
}

function redactUri(uri) {
  return String(uri || '').replace(/\/\/[^@/]+@/, '//***@');
}

function pct(value) {
  return `${(Number(value || 0) * 100).toFixed(1)}%`;
}

async function distinctCompanies(db) {
  const sources = [
    db.collection('notification_deliveries').distinct('companyId').catch(() => []),
    db.collection('pushdevices').distinct('companyId').catch(() => []),
  ];
  const [deliveries, devices] = await Promise.all(sources);
  return [
    ...new Set(
      [...deliveries, ...devices]
        .map((value) => String(value ?? '').trim())
        .filter(Boolean),
    ),
  ].sort();
}

async function main() {
  const startedAt = new Date();
  const uri =
    argValue('uri', '') ||
    process.env.MONGODB_URI ||
    envFileValue('MONGODB_URI') ||
    'mongodb://127.0.0.1:27017/car-rental';
  const evidenceDir = path.resolve(process.cwd(), argValue('evidence-dir', 'backups'));
  const policy = resolveNotificationObservabilityPolicy(process.env);
  const windowMinutes = argValue(
    'window-minutes',
    process.env.NOTIFICATION_OBS_WINDOW_MINUTES || String(policy.windowMinutes),
  );
  const env = { ...process.env, NOTIFICATION_OBS_WINDOW_MINUTES: String(windowMinutes) };

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  } catch (error) {
    console.error(`MongoDB unavailable: ${error.message}`);
    process.exit(2);
  }

  try {
    const db = mongoose.connection.db;
    const explicitCompany = String(
      argValue('company', process.env.NOTIFICATION_OBS_COMPANY || ''),
    ).trim();
    const companies = explicitCompany ? [explicitCompany] : await distinctCompanies(db);

    const service = new NotificationObservabilityService(
      db.collection('notification_deliveries'),
      db.collection('pushdevices'),
    );

    const results = [];
    for (const companyId of companies) {
      const health = await service.getHealth({
        companyId,
        now: startedAt,
        env,
        windowMinutes: Number(windowMinutes),
        refresh: true,
      });
      const rollout = await service.getRollout({ companyId, env });
      results.push({ companyId, health, rollout });
    }

    const worst = results.some(
      (entry) =>
        entry.health.overallStatus === 'critical' || entry.rollout.status === 'blocked',
    )
      ? 'critical'
      : results.some(
            (entry) =>
              entry.health.overallStatus === 'warning' ||
              entry.health.overallStatus === 'unknown' ||
              entry.rollout.status === 'degraded',
          )
        ? 'warning'
        : 'healthy';

    const evidence = {
      generatedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      uriHost: redactUri(uri),
      companies,
      overallStatus: worst,
      policy: resolveNotificationObservabilityPolicy(env),
      results,
      note:
        results.length === 0
          ? 'No company with notification_deliveries/pushdevices data found; supply --company=<companyId> or generate notifications first.'
          : 'Read-only local Mongo snapshot; alerts are local/report-only until wired to an external paging provider.',
    };
    fs.mkdirSync(evidenceDir, { recursive: true });
    const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
    const out = path.join(evidenceDir, `notifications-observability-${stamp}.json`);
    fs.writeFileSync(out, JSON.stringify(evidence, null, 2));

    if (hasFlag('json')) {
      console.log(JSON.stringify(evidence, null, 2));
    } else {
      console.log(`Notifications observability report @ ${evidence.generatedAt}`);
      console.log(
        `Window ${windowMinutes}m | overall=${worst} | companies=${companies.length} | thresholds: pushFailure warn=${policy.pushFailureWarn} crit=${policy.pushFailureCritical}, providerUnavailable warn=${policy.providerUnavailableWarn} crit=${policy.providerUnavailableCritical}, minSamples=${policy.minSamples}`,
      );
      if (!results.length) console.log(evidence.note);
      for (const entry of results) {
        const h = entry.health;
        const r = entry.rollout;
        console.log(
          `\n[${entry.companyId}] health=${h.overallStatus.toUpperCase()} rollout=${r.status}(${r.stage}) | deliveries=${h.summary.totalDeliveries} unique=${h.summary.uniqueNotifications}`,
        );
        console.log(
          `  push: sent=${h.summary.push.sent} failed=${h.summary.push.failed} dead=${h.summary.push.dead} skipped=${h.summary.push.skipped} providerUnavailable=${h.summary.push.providerUnavailable} | inbox: sent=${h.summary.inbox.sent} failed=${h.summary.inbox.failed} | sms: sent=${h.summary.sms.sent}`,
        );
        console.log(
          `  rates: pushSuccess=${pct(h.rates.pushSuccessRate)} pushFailure=${pct(h.rates.pushFailureRate)} providerUnavailable=${pct(h.rates.providerUnavailableRate)} inboxFailure=${pct(h.rates.inboxFailureRate)} | criticalEventFailures=${h.summary.criticalEventFailures}`,
        );
        console.log(
          `  flags: ridesPush=${r.flags.ridesPushEnabled} engagement=${r.flags.engagementPushesEnabled} daily=${r.flags.notificationDailyPushesEnabled}(${r.flags.notificationDailyPushesSource}) smsFallback=${r.flags.engagementSmsFallbackEnabled} | fcm=${r.fcm.pushState} | devices=${r.devices ? `${r.devices.active} active (${r.devices.customer.active} customer / ${r.devices.captain.active} captain)` : 'unavailable'}`,
        );
        if (h.alerts.length) {
          for (const alert of h.alerts) {
            console.log(
              `  ALERT [${alert.severity}] ${alert.code}: ${alert.message} (runbook: ${alert.runbookId} - ${alert.runbookTitle})`,
            );
          }
        } else {
          console.log('  alerts: none');
        }
        const attention = r.checks.filter((check) =>
          ['blocked', 'warning', 'unknown'].includes(check.status),
        );
        if (attention.length) {
          for (const check of attention) {
            console.log(`  ROLLOUT [${check.status}] ${check.id}: ${check.detail}`);
          }
        }
      }
    }
    console.log(`Evidence: ${out}`);

    const failOnWarning = hasFlag('fail-on-warning');
    const failed =
      worst === 'critical' || (failOnWarning && worst === 'warning');
    await mongoose.disconnect().catch(() => undefined);
    process.exit(failed ? 1 : 0);
  } catch (error) {
    console.error(error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
