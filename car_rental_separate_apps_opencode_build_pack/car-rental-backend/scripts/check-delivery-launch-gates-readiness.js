#!/usr/bin/env node
/**
 * Delivery production launch-gates readiness checklist (Chunk 8.7).
 *
 * Env/reference-only: aggregates Chunk 8.1-8.6 provider/compliance readiness
 * checks with external operational evidence references (HA/DR, backup/restore
 * rehearsal, pen-test closure, UAT sign-off, on-call runbook, rollback
 * rehearsal, staging load/soak, signed launch gate checklist). Never
 * fabricates credentials, drills, findings closure, approvals or sign-off.
 *
 * Usage:
 *   node scripts/check-delivery-launch-gates-readiness.js [--json] [--require-live]
 *
 * Exit: production requires all required checks (launchReady); outside
 * production exits 0 with warnings unless --require-live is passed.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { buildDeliveryLaunchGatesReadiness } = require(
  path.join(ROOT, 'src', 'delivery', 'launch', 'launch-gates.rules.ts'),
);

const asJson = process.argv.includes('--json');
const requireLive = process.argv.includes('--require-live');
const result = buildDeliveryLaunchGatesReadiness({ env: process.env });

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Delivery launch-gates readiness [${result.production ? 'production' : 'non-production'}]`);
  for (const check of result.checks) {
    const status = check.ok ? 'PASS' : check.required ? 'FAIL' : 'WARN';
    console.log(`${status.padEnd(4)} ${check.id.padEnd(28)} ${check.detail}`);
  }
  console.log('');
  console.log(`deliveryEnabled=${result.deliveryEnabled} ok=${result.ok} launchReady=${result.launchReady}`);
  console.log(`Sections: ${JSON.stringify(result.sections)}`);
  for (const blocker of result.blockers) console.error(`BLOCKER  ${blocker}`);
  for (const warning of result.warnings) console.log(`WARNING  ${warning}`);
  console.log(`External evidence refs present: ${JSON.stringify(result.externalEvidence)}`);
  console.log(result.note);
  console.log(
    result.production
      ? result.launchReady
        ? 'Delivery launch-gates readiness OK (env/config refs only; signed owner evidence still required).'
        : 'Delivery launch-gates readiness FAILED (blocked).'
      : 'Non-production checks complete (use --require-live or NODE_ENV=production to enforce).',
  );
}

const failed = result.production ? !result.launchReady : requireLive && !result.launchReady;
process.exit(failed ? 1 : 0);
