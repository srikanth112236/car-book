#!/usr/bin/env node
/**
 * Repair index options that Mongoose cannot change in place.
 *
 * Removing a duplicate `@Prop({ index: true })` stops the startup warning, but
 * an index already created with the old (non-unique / non-TTL) options stays
 * that way in MongoDB. This script recreates only the three affected indexes.
 *
 * Usage:
 *   node scripts/sync-index-options.js           # dry-run
 *   node scripts/sync-index-options.js --apply   # drop + recreate
 */
require('dotenv').config();
const mongoose = require('mongoose');

const APPLY = process.argv.includes('--apply');
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';

const TARGETS = [
  {
    collection: 'tenantcustomdiscounts',
    index: 'companyId_1',
    key: { companyId: 1 },
    options: { unique: true, name: 'companyId_1' },
  },
  {
    collection: 'revenuesnapshots',
    index: 'period_1',
    key: { period: 1 },
    options: { unique: true, name: 'period_1' },
  },
  {
    collection: 'upload_sessions',
    index: 'expiresAt_1',
    key: { expiresAt: 1 },
    options: { expireAfterSeconds: 0, name: 'expiresAt_1' },
  },
];

function matches(existing, target) {
  if (!existing) return false;
  if (Boolean(existing.unique) !== Boolean(target.options.unique)) return false;
  if ((existing.expireAfterSeconds ?? null) !== (target.options.expireAfterSeconds ?? null)) return false;
  return true;
}

async function main() {
  await mongoose.connect(MONGODB_URI);
  const db = mongoose.connection.db;
  console.log(`Index option sync (${APPLY ? 'APPLY' : 'dry-run'}) on ${MONGODB_URI.replace(/\/\/([^:]+):[^@]+@/, '//$1:***@')}`);

  let changed = 0;
  for (const target of TARGETS) {
    const collection = db.collection(target.collection);
    const indexes = await collection.indexes().catch(() => []);
    const existing = indexes.find((index) => index.name === target.index);
    if (matches(existing, target)) {
      console.log(`[OK] ${target.collection}.${target.index}`);
      continue;
    }
    changed += 1;
    const current = existing
      ? `unique=${Boolean(existing.unique)} ttl=${existing.expireAfterSeconds ?? 'none'}`
      : 'missing';
    const desired = `unique=${Boolean(target.options.unique)} ttl=${target.options.expireAfterSeconds ?? 'none'}`;
    if (!APPLY) {
      console.log(`[WOULD FIX] ${target.collection}.${target.index} (${current} -> ${desired})`);
      continue;
    }
    if (existing) await collection.dropIndex(target.index);
    await collection.createIndex(target.key, target.options);
    console.log(`[FIXED] ${target.collection}.${target.index} (${current} -> ${desired})`);
  }

  console.log(
    changed === 0
      ? 'All target indexes already have the schema options.'
      : APPLY
        ? `${changed} index(es) repaired.`
        : `${changed} index(es) need repair; re-run with --apply.`,
  );
  await mongoose.disconnect();
  process.exit(changed && !APPLY ? 2 : 0);
}

main().catch(async (error) => {
  console.error(error.message);
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
