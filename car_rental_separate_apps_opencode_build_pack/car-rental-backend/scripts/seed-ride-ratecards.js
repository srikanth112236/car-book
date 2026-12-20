#!/usr/bin/env node
/**
 * Seeds Tier 1/2/3 version-1 Local Rides rate-card presets (Phase 1.2).
 *
 * Usage:
 *   node scripts/seed-ride-ratecards.js <companyId> [--tier=tier_1|tier_2|tier_3|all]
 *        [--uri=<mongo-uri>] [--dry-run]
 *
 * Idempotent: upserts deterministic rateCardId `rc_<tier>_<class>` v1 only via
 * `$setOnInsert`, so admin-created newer versions and edited v1 records are
 * never overwritten. Never deletes anything.
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const presets = require(path.join(ROOT, 'src', 'rides', 'ratecards', 'ride-ratecard-presets.ts'));
const schemaModule = require(path.join(ROOT, 'src', 'rides', 'ratecards', 'schemas', 'ride-rate-card.schema.ts'));

const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith('--') && !arg.includes('=')));
const tierArg = args.find((arg) => arg.startsWith('--tier='))?.slice('--tier='.length) || 'all';
const uriArg = args.find((arg) => arg.startsWith('--uri='))?.slice('--uri='.length) || null;
const companyId = args.find((arg) => !arg.startsWith('--')) || '';

function resolveUri() {
  if (uriArg) return uriArg;
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const line = fs.readFileSync(envFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('MONGODB_URI='));
    if (line) return line.slice('MONGODB_URI='.length).trim();
  }
  return 'mongodb://localhost:27017/car-rental';
}

async function main() {
  if (!companyId || flags.has('--help') || companyId === 'help') {
    console.log(
      'Usage: node scripts/seed-ride-ratecards.js <companyId> [--tier=tier_1|tier_2|tier_3|all] [--uri=<mongo-uri>] [--dry-run]',
    );
    return companyId || flags.has('--help') ? 0 : 2;
  }
  if (tierArg !== 'all' && !['tier_1', 'tier_2', 'tier_3'].includes(tierArg)) {
    console.error(`Unknown --tier=${tierArg}; expected tier_1, tier_2, tier_3 or all`);
    return 2;
  }
  const records = presets.buildRateCardSeedRecords({ companyId, tier: tierArg });
  if (flags.has('--dry-run')) {
    console.log(`Dry-run: ${records.length} rate-card preset records for ${companyId} (tier=${tierArg})`);
    for (const record of records) {
      console.log(
        `  - ${record.rateCardId} v${record.version} ${record.cityTier} ${record.vehicleClass} base=${record.baseFarePaise} perKm=${record.perKmPaise} min=${record.minFarePaise}`,
      );
    }
    return 0;
  }

  const conn = await mongoose.createConnection(resolveUri(), { serverSelectionTimeoutMS: 8000 }).asPromise();
  try {
    const Model = conn.model('RideRateCardSeed', schemaModule.RideRateCardSchema, 'ride_ratecards');
    let inserted = 0;
    let existing = 0;
    for (const record of records) {
      const result = await Model.updateOne(
        { companyId: record.companyId, rateCardId: record.rateCardId, version: record.version },
        { $setOnInsert: record },
        { upsert: true },
      );
      if (result.upsertedCount > 0) inserted += 1;
      else existing += 1;
    }
    console.log(`Seeded rate-card presets for ${companyId} (tier=${tierArg}): inserted=${inserted}, existing=${existing}`);
    return 0;
  } finally {
    await conn.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`Rate-card seed failed: ${error?.message || error}`);
    process.exit(1);
  });
