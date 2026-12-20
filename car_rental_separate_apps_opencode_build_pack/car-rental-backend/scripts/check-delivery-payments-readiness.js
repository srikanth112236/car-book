#!/usr/bin/env node
/**
 * Delivery payments/finance readiness checklist (Chunk 8.1).
 *
 * Env-only: validates provider/credential selection, refund capability, COD
 * (when flag-enabled), payout provider state, finance reconciliation/GST
 * approval references and GST invoice math helpers. It never calls providers
 * or fabricates approvals/sandbox evidence.
 *
 * Production requires live provider readiness, live UPI QR/payout providers
 * (when COD is enabled), finance/GST/escrow/refund policy refs and, optionally
 * when `--gst-invoices=<file>` is passed, clean GST invoice math.
 *
 * Usage:
 *   node scripts/check-delivery-payments-readiness.js [--json] [--require-live] [--gst-invoices=<file>] [--out=<file>]
 *
 * Exit: production requires all required checks (liveReady); outside
 * production exits 0 with warnings unless --require-live is passed.
 */
require('dotenv').config();
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { buildDeliveryPaymentsReadiness } = require(
  path.join(ROOT, 'src', 'delivery', 'payments', 'delivery-payments-readiness.rules.ts'),
);

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const requireLive = args.includes('--require-live');

function optionValue(flag) {
  const eq = args.find((arg) => arg.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const index = args.indexOf(flag);
  if (index >= 0 && index + 1 < args.length && !args[index + 1].startsWith('--')) {
    return args[index + 1];
  }
  return undefined;
}

function fail(message) {
  console.error(`Delivery payments readiness error: ${message}`);
  process.exit(1);
}

let gstInvoices;
const gstPath = optionValue('--gst-invoices');
const hasGstFlag = args.some((arg) => arg === '--gst-invoices' || arg.startsWith('--gst-invoices='));
if (hasGstFlag) {
  if (!gstPath) fail('--gst-invoices requires a JSON file path');
  try {
    const parsed = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), gstPath), 'utf8'));
    gstInvoices = Array.isArray(parsed) ? parsed : parsed?.invoices;
    if (!Array.isArray(gstInvoices)) fail('GST invoice file must be a JSON array or { "invoices": [...] }');
  } catch (error) {
    fail(`could not read GST invoice file (${error?.message || 'parse error'})`);
  }
}

const result = buildDeliveryPaymentsReadiness({
  env: process.env,
  ...(gstInvoices ? { gstInvoices } : {}),
});
const outPath = optionValue('--out');
const hasOutFlag = args.some((arg) => arg === '--out' || arg.startsWith('--out='));
if (hasOutFlag) {
  if (!outPath) fail('--out requires a file path');
  fs.mkdirSync(path.dirname(path.resolve(process.cwd(), outPath)), { recursive: true });
  fs.writeFileSync(path.resolve(process.cwd(), outPath), `${JSON.stringify(result, null, 2)}\n`);
}

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Delivery payments readiness [${result.production ? 'production' : 'non-production'}]`);
  for (const check of result.checks) {
    const status = check.ok ? 'PASS' : check.required ? 'FAIL' : 'WARN';
    console.log(`${status.padEnd(4)} ${check.id.padEnd(28)} ${check.detail}`);
  }
  console.log('');
  console.log(`deliveryEnabled=${result.deliveryEnabled} codEnabled=${result.codEnabled} liveReady=${result.liveReady} ok=${result.ok}`);
  for (const blocker of result.blockers) console.error(`BLOCKER  ${blocker}`);
  for (const warning of result.warnings) console.log(`WARNING  ${warning}`);
  console.log(`External evidence refs present: ${JSON.stringify(result.externalEvidence)}`);
  console.log(result.note);
  console.log(
    result.production
      ? result.liveReady
        ? 'Delivery payments readiness OK (env/config only; live sandbox/production provider tests still required).'
        : 'Delivery payments readiness FAILED (blocked).'
      : 'Non-production checks complete (use --require-live or NODE_ENV=production to enforce).',
  );
}

const failed = result.production ? !result.liveReady : requireLive && !result.liveReady;
process.exit(failed ? 1 : 0);
