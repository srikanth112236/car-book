#!/usr/bin/env node
/**
 * Delivery maps/routing/geocoding readiness checklist (Chunk 8.3).
 *
 * Env-only: validates live routing/map/geocoding provider selection and
 * credentials, external maps budget approval reference and daily call caps.
 * Never calls providers or fabricates route matrix/ETA evidence or approval.
 *
 * Usage:
 *   node scripts/check-delivery-maps-readiness.js [--json] [--require-live]
 *
 * Exit: production requires all required checks (liveReady); outside
 * production exits 0 with warnings unless --require-live is passed.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { buildDeliveryMapsReadiness } = require(
  path.join(ROOT, 'src', 'delivery', 'providers', 'maps-readiness.rules.ts'),
);

const asJson = process.argv.includes('--json');
const requireLive = process.argv.includes('--require-live');
const result = buildDeliveryMapsReadiness({ env: process.env });

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Delivery maps readiness [${result.production ? 'production' : 'non-production'}]`);
  for (const check of result.checks) {
    const status = check.ok ? 'PASS' : check.required ? 'FAIL' : 'WARN';
    console.log(`${status.padEnd(4)} ${check.id.padEnd(24)} ${check.detail}`);
  }
  console.log('');
  console.log(`deliveryEnabled=${result.deliveryEnabled} budgets=${JSON.stringify(result.budgets)} ok=${result.ok} liveReady=${result.liveReady}`);
  for (const blocker of result.blockers) console.error(`BLOCKER  ${blocker}`);
  for (const warning of result.warnings) console.log(`WARNING  ${warning}`);
  console.log(`External evidence refs present: ${JSON.stringify(result.externalEvidence)}`);
  console.log(result.note);
  console.log(
    result.production
      ? result.liveReady
        ? 'Delivery maps readiness OK (env/config only; live provider route matrix/ETA tests still required).'
        : 'Delivery maps readiness FAILED (blocked).'
      : 'Non-production checks complete (use --require-live or NODE_ENV=production to enforce).',
  );
}

const failed = result.production ? !result.liveReady : requireLive && !result.liveReady;
process.exit(failed ? 1 : 0);
