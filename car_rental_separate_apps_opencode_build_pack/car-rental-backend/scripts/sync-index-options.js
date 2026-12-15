#!/usr/bin/env node
/**
 * Repair index options that Mongoose cannot change in place.
 *
 * Removing a duplicate `@Prop({ index: true })` stops the startup warning, but
 * an index already created with the old (non-unique / non-TTL) options stays
 * that way in MongoDB. This script also repairs compound unique indexes that
 * used `sparse` when they need a partial filter expression: `companyId` is
 * always present, so a sparse compound index still indexes missing optional
 * keys as null and rejects the second row without a value.
 *
 * Usage:
 *   node scripts/sync-index-options.js           # dry-run
 *   node scripts/sync-index-options.js --apply   # drop + recreate
 */
require('dotenv').config();
const mongoose = require('mongoose');

const APPLY = process.argv.includes('--apply');
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const STRING_ONLY = { $type: 'string' };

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
  {
    collection: 'payments',
    index: 'companyId_1_idempotencyKey_1',
    key: { companyId: 1, idempotencyKey: 1 },
    options: {
      unique: true,
      name: 'companyId_1_idempotencyKey_1',
      partialFilterExpression: { idempotencyKey: STRING_ONLY },
    },
  },
  {
    collection: 'payments',
    index: 'companyId_1_providerReference_1',
    key: { companyId: 1, providerReference: 1 },
    options: {
      unique: true,
      name: 'companyId_1_providerReference_1',
      partialFilterExpression: { providerReference: STRING_ONLY },
    },
  },
  {
    collection: 'payments',
    index: 'companyId_1_refundRequestId_1',
    key: { companyId: 1, refundRequestId: 1 },
    options: {
      unique: true,
      name: 'companyId_1_refundRequestId_1',
      partialFilterExpression: { refundRequestId: STRING_ONLY },
    },
  },
  {
    collection: 'refundrequests',
    index: 'companyId_1_idempotencyKey_1',
    key: { companyId: 1, idempotencyKey: 1 },
    options: {
      unique: true,
      name: 'companyId_1_idempotencyKey_1',
      partialFilterExpression: { idempotencyKey: STRING_ONLY },
    },
  },
  {
    collection: 'refundrequests',
    index: 'companyId_1_providerRefundId_1',
    key: { companyId: 1, providerRefundId: 1 },
    options: {
      unique: true,
      name: 'companyId_1_providerRefundId_1',
      partialFilterExpression: { providerRefundId: STRING_ONLY },
    },
  },
  {
    collection: 'invoices',
    index: 'companyId_1_bookingId_1',
    key: { companyId: 1, bookingId: 1 },
    options: {
      unique: true,
      name: 'companyId_1_bookingId_1',
      partialFilterExpression: { bookingId: STRING_ONLY },
    },
  },
  {
    collection: 'saasinvoices',
    index: 'companyId_1_paymentId_1',
    key: { companyId: 1, paymentId: 1 },
    options: {
      unique: true,
      name: 'companyId_1_paymentId_1',
      partialFilterExpression: { paymentId: STRING_ONLY },
    },
  },
];

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable(value[key])]),
    );
  }
  return value;
}

function matches(existing, target) {
  if (!existing) return false;
  if (Boolean(existing.unique) !== Boolean(target.options.unique)) return false;
  if ((existing.expireAfterSeconds ?? null) !== (target.options.expireAfterSeconds ?? null)) return false;
  if (Boolean(existing.sparse) !== Boolean(target.options.sparse)) return false;
  const existingPartial = existing.partialFilterExpression ?? null;
  const targetPartial = target.options.partialFilterExpression ?? null;
  return JSON.stringify(stable(existingPartial)) === JSON.stringify(stable(targetPartial));
}

function describe(index) {
  if (!index) return 'missing';
  return `unique=${Boolean(index.unique)} sparse=${Boolean(index.sparse)} ttl=${index.expireAfterSeconds ?? 'none'} partial=${JSON.stringify(index.partialFilterExpression ?? null)}`;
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
    const current = describe(existing);
    const desired = describe({ ...target.options, name: target.index });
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
