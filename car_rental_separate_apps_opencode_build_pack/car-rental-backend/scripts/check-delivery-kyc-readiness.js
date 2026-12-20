#!/usr/bin/env node
/**
 * Delivery KYC/KYB provider readiness checklist (Chunk 8.2).
 *
 * Env-only: validates provider/credential selection (live HTTP provider or
 * manual fallback), webhook secret, manual-fallback SLA ref and provider
 * account ref. Never calls providers or fabricates verification evidence.
 *
 * Usage:
 *   node scripts/check-delivery-kyc-readiness.js [--json] [--require-live]
 *
 * Exit: production requires live provider readiness + external refs; outside
 * production exits 0 with warnings unless --require-live is passed.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { buildDeliveryKycReadiness } = require(
  path.join(ROOT, 'src', 'delivery', 'kyc', 'kyc-readiness.rules.ts'),
);

const asJson = process.argv.includes('--json');
const requireLive = process.argv.includes('--require-live');
const result = buildDeliveryKycReadiness({ env: process.env });

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Delivery KYC readiness [${result.production ? 'production' : 'non-production'}]`);
  for (const check of result.checks) {
    const status = check.ok ? 'PASS' : check.required ? 'FAIL' : 'WARN';
    console.log(`${status.padEnd(4)} ${check.id.padEnd(28)} ${check.detail}`);
  }
  console.log('');
  console.log(`selected=${result.selectedProvider} mode=${result.providerMode} ok=${result.ok} liveVerificationReady=${result.liveVerificationReady}`);
  for (const blocker of result.blockers) console.error(`BLOCKER  ${blocker}`);
  for (const warning of result.warnings) console.log(`WARNING  ${warning}`);
  console.log(`External evidence refs present: ${JSON.stringify(result.externalEvidence)}`);
  console.log(result.note);
  console.log(
    result.production
      ? result.liveVerificationReady
        ? 'Delivery KYC readiness OK (env/config only; live provider verification evidence still required).'
        : 'Delivery KYC readiness FAILED (blocked).'
      : 'Non-production checks complete (use --require-live or NODE_ENV=production to enforce).',
  );
}

const failed = result.production ? !result.liveVerificationReady : requireLive && !result.liveVerificationReady;
process.exit(failed ? 1 : 0);
