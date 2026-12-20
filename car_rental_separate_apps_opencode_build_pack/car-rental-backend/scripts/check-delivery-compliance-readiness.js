#!/usr/bin/env node
/**
 * Delivery legal / compliance / insurance readiness checklist (Chunk 8.6).
 *
 * Env-only: validates external policy/sign-off references for goods-in-transit
 * insurance, prohibited items, liability terms, DPDP/data retention, rider
 * contractor terms, GST invoicing approval (shared Chunk 8.1) and consolidated
 * Legal sign-off. Never fabricates approvals/policies or contacts providers.
 *
 * Usage:
 *   node scripts/check-delivery-compliance-readiness.js [--json] [--require-live]
 *
 * Exit: production requires all required checks (legalReady); outside
 * production exits 0 with warnings unless --require-live is passed.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { buildDeliveryComplianceReadiness } = require(
  path.join(ROOT, 'src', 'delivery', 'compliance', 'compliance-readiness.rules.ts'),
);

const asJson = process.argv.includes('--json');
const requireLive = process.argv.includes('--require-live');
const result = buildDeliveryComplianceReadiness({ env: process.env });

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Delivery compliance readiness [${result.production ? 'production' : 'non-production'}]`);
  for (const check of result.checks) {
    const status = check.ok ? 'PASS' : check.required ? 'FAIL' : 'WARN';
    console.log(`${status.padEnd(4)} ${check.id.padEnd(28)} ${check.detail}`);
  }
  console.log('');
  console.log(`deliveryEnabled=${result.deliveryEnabled} ok=${result.ok} legalReady=${result.legalReady}`);
  for (const blocker of result.blockers) console.error(`BLOCKER  ${blocker}`);
  for (const warning of result.warnings) console.log(`WARNING  ${warning}`);
  console.log(`External evidence refs present: ${JSON.stringify(result.externalEvidence)}`);
  console.log(result.note);
  console.log(
    result.production
      ? result.legalReady
        ? 'Delivery compliance readiness OK (env/config only; signed legal/insurance documents still required).'
        : 'Delivery compliance readiness FAILED (blocked).'
      : 'Non-production checks complete (use --require-live or NODE_ENV=production to enforce).',
  );
}

const failed = result.production ? !result.legalReady : requireLive && !result.legalReady;
process.exit(failed ? 1 : 0);
