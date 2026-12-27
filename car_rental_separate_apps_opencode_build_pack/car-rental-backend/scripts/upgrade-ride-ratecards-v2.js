#!/usr/bin/env node
/**
 * Safe versioned upgrade for Local Rides rate cards (Phase 2).
 *
 * Updates active `ride_ratecards` documents to:
 *   - Bike / Scooty / Bike Lite / E-Auto / Auto: perMinPaise = 0, platformFeePaise = 300 (Rs 3)
 *   - Cab Economy / Mini / Prime / SUV:          platformFeePaise = 600 (Rs 6)
 *
 * Never mutates pricing fields on existing versions. Instead, creates a new
 * immutable version (version = maxVersion + 1, active = true) and marks the
 * prior active version inactive (active = false, effectiveTo = now).
 *
 * Usage (dry-run by default):
 *   node scripts/upgrade-ride-ratecards-v2.js <companyId> [--tier=all] [--uri=<mongo-uri>]
 *   node scripts/upgrade-ride-ratecards-v2.js <companyId> --apply [--tier=all] [--uri=<mongo-uri>]
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const schemaModule = require(path.join(ROOT, 'src', 'rides', 'ratecards', 'schemas', 'ride-rate-card.schema.ts'));

const ZERO_PER_MIN_CLASSES = new Set(['SCOOTY', 'BIKE_LITE', 'BIKE', 'E_AUTO', 'AUTO']);
const CAB_CLASSES = new Set(['CAB_ECONOMY', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV']);

const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith('--') && !arg.includes('=')));
const tierArg = args.find((arg) => arg.startsWith('--tier='))?.slice('--tier='.length) || 'all';
const uriArg = args.find((arg) => arg.startsWith('--uri='))?.slice('--uri='.length) || null;
const companyId = args.find((arg) => !arg.startsWith('--')) || '';
const apply = flags.has('--apply');

function resolveUri() {
  if (uriArg) return uriArg;
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const line = fs
      .readFileSync(envFile, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.startsWith('MONGODB_URI='));
    if (line) return line.slice('MONGODB_URI='.length).trim();
  }
  return 'mongodb://localhost:27017/car-rental';
}

function desiredOverrides(doc) {
  const cls = String(doc.vehicleClass || '').toUpperCase();
  const next = {};
  if (ZERO_PER_MIN_CLASSES.has(cls)) {
    if ((doc.perMinPaise ?? 0) !== 0) next.perMinPaise = 0;
    if ((doc.platformFeePaise ?? 300) !== 300) next.platformFeePaise = 300;
  } else if (CAB_CLASSES.has(cls)) {
    if ((doc.platformFeePaise ?? 300) !== 600) next.platformFeePaise = 600;
  }
  return next;
}

async function main() {
  if (!companyId || flags.has('--help') || companyId === 'help') {
    console.log(
      'Usage: node scripts/upgrade-ride-ratecards-v2.js <companyId> [--apply] [--tier=tier_1|tier_2|tier_3|all] [--uri=<mongo-uri>]',
    );
    return companyId || flags.has('--help') ? 0 : 2;
  }
  if (tierArg !== 'all' && !['tier_1', 'tier_2', 'tier_3'].includes(tierArg)) {
    console.error(`Unknown --tier=${tierArg}; expected tier_1, tier_2, tier_3 or all`);
    return 2;
  }

  const filter = { companyId, active: true };
  if (tierArg !== 'all') filter.cityTier = tierArg;

  const conn = await mongoose.createConnection(resolveUri(), { serverSelectionTimeoutMS: 8000 }).asPromise();
  try {
    const Model = conn.model('RideRateCardUpgrade', schemaModule.RideRateCardSchema, 'ride_ratecards');
    const activeCards = await Model.find(filter).sort({ cityTier: 1, vehicleClass: 1 }).lean();

    if (activeCards.length === 0) {
      console.log(`No active rate cards found for companyId=${companyId} (tier=${tierArg}).`);
      return 0;
    }

    let planned = 0;
    let skipped = 0;
    let upgraded = 0;
    const now = new Date();

    for (const card of activeCards) {
      const overrides = desiredOverrides(card);
      const keys = Object.keys(overrides);
      if (keys.length === 0) {
        skipped += 1;
        continue;
      }

      const maxDoc = await Model.findOne({ companyId, rateCardId: card.rateCardId })
        .sort({ version: -1 })
        .select({ version: 1 })
        .lean();
      const nextVersion = (maxDoc?.version ?? card.version ?? 1) + 1;

      const diffParts = keys.map((k) => `${k}: ${card[k]} -> ${overrides[k]}`);
      console.log(
        `  ${apply ? '[APPLY]' : '[DRY-RUN]'} ${card.rateCardId} (${card.cityTier || 'zone'}:${card.vehicleClass}) v${card.version} -> v${nextVersion} | ${diffParts.join(', ')}`,
      );
      planned += 1;

      if (!apply) continue;

      const { _id, __v, createdAt, updatedAt, effectiveTo, ...rest } = card;
      await Model.updateOne(
        { _id: card._id },
        { $set: { active: false, effectiveTo: now, updatedBy: 'script:upgrade-ride-ratecards-v2' } },
      );
      await Model.create({
        ...rest,
        ...overrides,
        version: nextVersion,
        active: true,
        effectiveFrom: now,
        createdBy: 'script:upgrade-ride-ratecards-v2',
        updatedBy: 'script:upgrade-ride-ratecards-v2',
      });
      upgraded += 1;
    }

    console.log(
      `Done (${apply ? 'APPLIED' : 'DRY-RUN'}) for ${companyId}: scanned=${activeCards.length}, planned=${planned}, upgraded=${upgraded}, skipped=${skipped}`,
    );
    if (!apply && planned > 0) {
      console.log('Re-run with --apply to write the new immutable rate-card versions.');
    }
    return 0;
  } finally {
    await conn.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`Rate-card upgrade failed: ${error?.message || error}`);
    process.exit(1);
  });
