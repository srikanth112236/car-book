#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Local Rides Phase 8.6 observability/SLO dashboard and alert report CLI.
 *
 * Read-only: aggregates a tenant's dispatch funnel, match/accept/cancel rates,
 * stale GPS, payment success, webhook lag/DLQ backlog, daily settlement
 * variance, ledger drift and audit chain status from MongoDB; evaluates the
 * pure SLO/alert/runbook rules and prints a dashboard summary (or JSON).
 *
 * Usage:
 *   node scripts/rides-observability-report.js [--company=comp_a] [--window-minutes=60]
 *   node scripts/rides-observability-report.js --json --fail-on-warning
 *   node scripts/rides-observability-report.js --uri=mongodb://127.0.0.1:27017/car-rental --company=comp_a
 *
 * Env equivalents: MONGODB_URI, RIDES_OBS_COMPANY, RIDES_OBS_WINDOW_MINUTES,
 * RIDES_OBS_* / RIDES_SLO_* thresholds, RIDES_ONCALL_* references.
 * Evidence JSON: backups/rides-observability-<timestamp>.json
 * Exit codes: 0 no critical (and no warning with --fail-on-warning),
 * 1 critical (or warning with --fail-on-warning), 2 MongoDB unavailable.
 */
require('dotenv').config();
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const { RidesObservabilityService } = require('../src/rides/observability/rides-observability.service.ts');
const {
  resolveRidesObservabilityPolicy,
  resolveRidesOnCallPolicy,
} = require('../src/rides/observability/rides-observability.rules.ts');

function argValue(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function hasFlag(name) {
  return process.argv.slice(2).includes(`--${name}`) || argValue(name, 'false') === 'true';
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

async function main() {
  const startedAt = new Date();
  const uri =
    argValue('uri', '') ||
    process.env.MONGODB_URI ||
    envFileValue('MONGODB_URI') ||
    'mongodb://127.0.0.1:27017/car-rental';
  const evidenceDir = path.resolve(process.cwd(), argValue('evidence-dir', 'backups'));
  const windowArg = argValue(
    'window-minutes',
    process.env.RIDES_OBS_WINDOW_MINUTES || String(resolveRidesObservabilityPolicy(process.env).windowMinutes),
  );
  const env = { ...process.env, RIDES_OBS_WINDOW_MINUTES: String(windowArg) };
  const policy = resolveRidesObservabilityPolicy(env);
  const onCall = resolveRidesOnCallPolicy(env);
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
  } catch (error) {
    console.error(`MongoDB unavailable: ${error.message}`);
    process.exit(2);
  }

  try {
    const db = mongoose.connection.db;
    let companies = [];
    const explicitCompany = String(argValue('company', process.env.RIDES_OBS_COMPANY || '')).trim();
    if (explicitCompany) {
      companies = [explicitCompany];
    } else {
      const fromRides = await db.collection('rides').distinct('companyId').catch(() => []);
      const fromIntents = await db
        .collection('ride_payment_intents')
        .distinct('companyId')
        .catch(() => []);
      const fromWebhooks = await db
        .collection('ride_webhook_events')
        .distinct('companyId')
        .catch(() => []);
      companies = [
        ...new Set(
          [...fromRides, ...fromIntents, ...fromWebhooks]
            .map((value) => String(value ?? '').trim())
            .filter(Boolean),
        ),
      ].sort();
    }

    const service = new RidesObservabilityService(mongoose.connection);
    const results = [];
    for (const companyId of companies) {
      results.push(
        await service.getCompanyDashboard(companyId, {
          now: startedAt,
          env,
          windowMinutes: policy.windowMinutes,
          refresh: true,
        }),
      );
    }

    const worst =
      results.some((row) => row.overallStatus === 'critical')
        ? 'critical'
        : results.some((row) => row.overallStatus === 'warning')
          ? 'warning'
          : results.length
            ? 'healthy'
            : 'healthy';
    const evidence = {
      generatedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      uriHost: redactUri(uri),
      companies: results.map((row) => row.companyId),
      overallStatus: worst,
      policy,
      onCall,
      results,
      note:
        results.length === 0
          ? 'No tenant with ride/payment/webhook data found; supply --company=<companyId> or seed data.'
          : 'Read-only local Mongo snapshot; alerts are not paged until a paging provider/integration is configured externally.',
    };
    fs.mkdirSync(evidenceDir, { recursive: true });
    const stamp = startedAt.toISOString().replace(/[:.]/g, '-');
    const out = path.join(evidenceDir, `rides-observability-${stamp}.json`);
    fs.writeFileSync(out, JSON.stringify(evidence, null, 2));

    if (hasFlag('json')) {
      console.log(JSON.stringify(evidence, null, 2));
    } else {
      console.log(`Rides observability report @ ${evidence.generatedAt}`);
      console.log(
        `Window ${policy.windowMinutes}m | overall=${worst} | on-call refs configured=${onCall.configured.allRequired}`,
      );
      if (!onCall.configured.allRequired) {
        console.log(
          'On-call warning: RIDES_ONCALL_PRIMARY_REF / SECONDARY_REF / INCIDENT_COMMANDER_REF / PAGING_PROVIDER_REF not all set; alerts are local/report-only until configured.',
        );
      }
      if (!results.length) console.log(evidence.note);
      for (const row of results) {
        const s = row.summary;
        const d = s.dispatch;
        console.log(
          `\n[${row.companyId}] ${row.overallStatus.toUpperCase()} | rides=${d.ridesCreated} assigned=${d.ridesAssigned} completed=${d.ridesCompleted} cancelled=${d.ridesCancelled} | offers=${d.offersSent} accepted=${d.offersAccepted}`,
        );
        console.log(
          `  rates: match=${(row.rates.matchRate * 100).toFixed(1)}% accept=${(row.rates.acceptRate * 100).toFixed(1)}% cancel=${(row.rates.cancelRate * 100).toFixed(1)}% staleGps=${(row.rates.staleGpsRate * 100).toFixed(1)}% paymentSuccess=${(row.rates.paymentSuccessRate * 100).toFixed(1)}%`,
        );
        console.log(
          `  timeToAssign p95=${d.timeToAssignP95Ms}ms (${d.timeToAssignCount} samples) | payments=${s.payment.attempts} paid=${s.payment.paid} failed=${s.payment.failed} pending=${s.payment.pending}`,
        );
        console.log(
          `  webhooks: queued=${s.webhook.queued} processing=${s.webhook.processing} failed=${s.webhook.failed} deferred=${s.webhook.deferred} dead=${s.webhook.dead} oldestLag=${s.webhook.oldestPendingAgeSec ?? 'none'}s`,
        );
        console.log(
          `  settlement variance=${s.settlement.available ? `${s.settlement.unexplainedVariancePaise} paise / ${s.settlement.exceptionCount} exception(s)` : 'unavailable'} | ledger drift rider=${s.ledger.riderDriftCount} payment=${s.ledger.paymentDriftCount} | audit chain=${s.audit.valid === null ? 'unknown' : s.audit.valid ? 'valid' : 'INVALID'}`,
        );
        if (row.alerts.length) {
          for (const alert of row.alerts) {
            console.log(
              `  ALERT [${alert.severity}] ${alert.code}: ${alert.message} (runbook: ${alert.runbookId} - ${alert.runbookTitle})`,
            );
          }
        } else {
          console.log('  alerts: none');
        }
      }
    }
    console.log(`Evidence: ${out}`);

    const failOnWarning = hasFlag('fail-on-warning');
    const failed =
      worst === 'critical' ||
      (failOnWarning && worst === 'warning') ||
      (failOnWarning && !onCall.configured.allRequired);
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
