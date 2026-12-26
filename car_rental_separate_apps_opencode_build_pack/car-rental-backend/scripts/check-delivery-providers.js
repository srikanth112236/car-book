#!/usr/bin/env node
/**
 * Delivery provider env checklist (Chunk 0.3).
 * Usage: node scripts/check-delivery-providers.js [--json]
 * Exits 1 in production when delivery is disabled or any provider is not ready
 * (dev adapters are never accepted in production). Non-production exits 0 with
 * warnings so developers can see the dev-adapter status.
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const { checkDeliveryProviderEnv } = require(path.join(ROOT, 'src', 'delivery', 'providers', 'delivery-provider-config.ts'));

const asJson = process.argv.includes('--json');
const result = checkDeliveryProviderEnv(process.env);

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Delivery providers [${result.production ? 'production' : 'non-production'}]`);
    console.log('key          env var                       selected      mode         ready  missing');
  for (const status of result.statuses) {
    console.log(
      `${status.key.padEnd(12)} ${status.envVar.padEnd(30)} ${status.selected.padEnd(13)} ${status.mode.padEnd(12)} ${String(status.ready).padEnd(6)} ${status.missingEnv.join(', ') || '-'}`,
    );
  }
  console.log('');
  console.log(`Flags: DELIVERY_ENABLED=${result.flags.deliveryEnabled} DELIVERY_COD_ENABLED=${result.flags.codEnabled} DELIVERY_APPROXIMATE_DISTANCE_ALLOWED=${result.flags.approximateDistanceAllowed}`);
  for (const warning of result.warnings) console.log(`WARN  ${warning}`);
  for (const problem of result.problems) console.error(`FAIL  ${problem}`);
  console.log(result.ok ? 'Env checklist OK.' : 'Env checklist FAILED.');
}

process.exit(result.ok ? 0 : 1);
