#!/usr/bin/env node
/**
 * Delivery push + SMS/WhatsApp DLT readiness checklist (Chunk 8.4).
 *
 * Env-only: validates live OTP provider, live push provider/transports, live
 * HTTP SMS/WhatsApp fallback transport, DLT/WhatsApp template IDs and external
 * approval refs. Never calls providers or fabricates DLT/device receipts.
 *
 * Usage:
 *   node scripts/check-delivery-messaging-readiness.js [--json] [--require-live]
 *
 * Exit: production requires all required checks (liveReady); outside
 * production exits 0 with warnings unless --require-live is passed.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { buildDeliveryMessagingReadiness } = require(
  path.join(ROOT, 'src', 'delivery', 'providers', 'messaging-readiness.rules.ts'),
);

const asJson = process.argv.includes('--json');
const requireLive = process.argv.includes('--require-live');
const result = buildDeliveryMessagingReadiness({ env: process.env });

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Delivery messaging readiness [${result.production ? 'production' : 'non-production'}]`);
  for (const check of result.checks) {
    const status = check.ok ? 'PASS' : check.required ? 'FAIL' : 'WARN';
    console.log(`${status.padEnd(4)} ${check.id.padEnd(26)} ${check.detail}`);
  }
  console.log('');
  console.log(`deliveryEnabled=${result.deliveryEnabled} ok=${result.ok} liveReady=${result.liveReady}`);
  for (const blocker of result.blockers) console.error(`BLOCKER  ${blocker}`);
  for (const warning of result.warnings) console.log(`WARNING  ${warning}`);
  console.log(`External evidence refs present: ${JSON.stringify(result.externalEvidence)}`);
  console.log(result.note);
  console.log(
    result.production
      ? result.liveReady
        ? 'Delivery messaging readiness OK (env/config only; real-device push/OTP delivery evidence still required).'
        : 'Delivery messaging readiness FAILED (blocked).'
      : 'Non-production checks complete (use --require-live or NODE_ENV=production to enforce).',
  );
}

const failed = result.production ? !result.liveReady : requireLive && !result.liveReady;
process.exit(failed ? 1 : 0);
