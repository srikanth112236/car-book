#!/usr/bin/env node
/**
 * Delivery + Rider platform data/index migration runner (Chunk 0.4).
 *
 * Usage:
 *   node scripts/delivery-migrations.js plan
 *   node scripts/delivery-migrations.js rollback-check
 *   node scripts/delivery-migrations.js dry-run [--uri <mongo-uri>]
 *   node scripts/delivery-migrations.js up      [--uri <mongo-uri>]
 *   node scripts/delivery-migrations.js verify  [--uri <mongo-uri>]
 *   node scripts/delivery-migrations.js down    [--uri <mongo-uri>] --confirm
 *
 * Defaults to MONGODB_URI (or .env) but NEVER drops data without --confirm.
 * Collection/index specs come from src/delivery/schemas/delivery-index-manifest.ts.
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const manifest = require(path.join(ROOT, 'src', 'delivery', 'schemas', 'delivery-index-manifest.ts'));

const args = process.argv.slice(2);
const command = args.find((arg) => !arg.startsWith('--'));
const flags = new Set(args.filter((arg) => arg.startsWith('--') && !arg.startsWith('--uri')));
const uriArg = args.find((arg) => arg.startsWith('--uri='))?.slice('--uri='.length) || null;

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

function checksum(specs) {
  return crypto.createHash('sha256').update(JSON.stringify(specs)).digest('hex');
}

function printPlan() {
  const specs = manifest.buildDeliveryCollectionSpecs(process.env);
  const ops = manifest.buildDeliveryMigrationOps(process.env);
  const indexes = specs.reduce((sum, spec) => sum + spec.indexes.length, 0);
  console.log(`Migration: ${manifest.DELIVERY_MIGRATION_ID}`);
  console.log(`Collections: ${specs.length}, indexes: ${indexes}, ops: ${ops.length}`);
  for (const spec of specs) {
    console.log(`\n[${spec.domain}] ${spec.name} (tenantScoped=${spec.tenantScoped})`);
    for (const index of spec.indexes) {
      const bits = [
        index.unique ? 'UNIQUE' : null,
        index.partialFilterExpression ? `PARTIAL ${JSON.stringify(index.partialFilterExpression)}` : null,
        index.expireAfterSeconds !== undefined ? `TTL ${index.expireAfterSeconds}s` : null,
      ].filter(Boolean).join(' ');
      console.log(`  - ${index.name} ${JSON.stringify(index.key)}${bits ? ` [${bits}]` : ''}`);
    }
  }
  return specs;
}

function bigintSafe(value) {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? Number(v) : v)));
}

function directionMatches(actual, expected) {
  const a = Number(actual);
  const e = Number(expected);
  if (Number.isFinite(a) && Number.isFinite(e)) return a === e;
  return String(actual) === String(expected);
}

function keyMatches(actualKey, specKey) {
  const a = Object.entries(actualKey || {});
  const s = Object.entries(specKey || {});
  if (a.length !== s.length) return false;
  return s.every(([field, dir], i) => a[i][0] === field && directionMatches(a[i][1], dir));
}

function indexMatches(actual, spec) {
  if (!keyMatches(actual.key, spec.key)) return false;
  if (Boolean(spec.unique) !== Boolean(actual.unique)) return false;
  if (spec.partialFilterExpression) {
    if (JSON.stringify(bigintSafe(actual.partialFilterExpression || null)) !== JSON.stringify(spec.partialFilterExpression)) return false;
  } else if (actual.partialFilterExpression) {
    return false;
  }
  if (spec.expireAfterSeconds !== undefined) {
    if (Number(actual.expireAfterSeconds) !== Number(spec.expireAfterSeconds)) return false;
  } else if (actual.expireAfterSeconds !== undefined) {
    return false;
  }
  return true;
}

async function withDb(uri, fn) {
  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 8000 }).asPromise();
  try {
    return await fn(conn.db);
  } finally {
    await conn.close();
  }
}

async function existingCollections(db) {
  const rows = await db.listCollections({}, { nameOnly: true }).toArray();
  return new Set(rows.map((row) => row.name));
}

async function existingIndexes(db, collectionName) {
  try {
    return await db.collection(collectionName).indexes();
  } catch (error) {
    if (error?.code === 26 || /ns does not exist/i.test(String(error?.message || ''))) return [];
    throw error;
  }
}

async function dryRun(db) {
  const specs = manifest.buildDeliveryCollectionSpecs(process.env);
  const info = await db.admin().command({ buildInfo: 1 });
  const cols = await existingCollections(db);
  const conflicts = [];
  let pendingCollections = 0;
  let pendingIndexes = 0;
  let existingIndexCount = 0;
  for (const spec of specs) {
    if (!cols.has(spec.name)) {
      pendingCollections += 1;
    } else {
      const indexes = await existingIndexes(db, spec.name);
      for (const indexSpec of spec.indexes) {
        const found = indexes.find((idx) => idx.name === indexSpec.name);
        if (!found) pendingIndexes += 1;
        else if (!indexMatches(found, indexSpec)) conflicts.push(`${spec.name}.${indexSpec.name} exists with a different definition`);
        else existingIndexCount += 1;
      }
    }
    if (!cols.has(spec.name)) pendingIndexes += spec.indexes.length;
  }
  console.log(`MongoDB ${info.version} | collections to create: ${pendingCollections}, indexes to create: ${pendingIndexes}, indexes already matching: ${existingIndexCount}`);
  if (conflicts.length) {
    console.error('Conflicts:');
    for (const conflict of conflicts) console.error(`  - ${conflict}`);
    return 1;
  }
  console.log('Dry-run OK: no writes performed, no index definition conflicts.');
  return 0;
}

async function up(db) {
  const specs = manifest.buildDeliveryCollectionSpecs(process.env);
  const startedAt = new Date();
  const cols = await existingCollections(db);
  const createdCollections = [];
  for (const spec of specs) {
    if (!cols.has(spec.name)) {
      await db.createCollection(spec.name);
      createdCollections.push(spec.name);
    }
  }
  for (const spec of specs) {
    if (!spec.indexes.length) continue;
    const defs = spec.indexes.map((index) => ({
      key: index.key,
      name: index.name,
      ...(index.unique ? { unique: true } : {}),
      ...(index.partialFilterExpression ? { partialFilterExpression: index.partialFilterExpression } : {}),
      ...(index.expireAfterSeconds !== undefined ? { expireAfterSeconds: index.expireAfterSeconds } : {}),
    }));
    await db.collection(spec.name).createIndexes(defs);
  }
  // Union createdCollections across re-runs so an idempotent second `up` never
  // forgets which collections this migration originally created (rollback).
  await db.collection('deliverymigrations').updateOne(
    { migrationId: manifest.DELIVERY_MIGRATION_ID },
    {
      $set: {
        migrationId: manifest.DELIVERY_MIGRATION_ID,
        appliedAt: startedAt,
        updatedAt: new Date(),
        checksum: checksum(specs),
      },
      $addToSet: { createdCollections: { $each: createdCollections } },
      $setOnInsert: { createdAt: startedAt },
    },
    { upsert: true },
  );
  const totalIndexes = specs.reduce((sum, spec) => sum + spec.indexes.length, 0);
  console.log(`UP applied: ${specs.length} collections ensured (${createdCollections.length} created), ${totalIndexes} indexes ensured.`);
  return 0;
}

async function verify(db) {
  const specs = manifest.buildDeliveryCollectionSpecs(process.env);
  const cols = await existingCollections(db);
  const problems = [];
  for (const spec of specs) {
    if (!cols.has(spec.name)) {
      problems.push(`missing collection ${spec.name}`);
      continue;
    }
    const actualIndexes = await existingIndexes(db, spec.name);
    for (const indexSpec of spec.indexes) {
      const found = actualIndexes.find((idx) => idx.name === indexSpec.name);
      if (!found) {
        problems.push(`missing index ${spec.name}.${indexSpec.name}`);
      } else if (!indexMatches(found, indexSpec)) {
        problems.push(`index mismatch ${spec.name}.${indexSpec.name}: actual=${JSON.stringify(found)}`);
      }
    }
  }
  if (problems.length) {
    console.error(`VERIFY failed with ${problems.length} problem(s):`);
    for (const problem of problems.slice(0, 50)) console.error(`  - ${problem}`);
    return 1;
  }
  const indexCount = specs.reduce((sum, spec) => sum + spec.indexes.length, 0);
  console.log(`VERIFY OK: ${specs.length} collections and ${indexCount} indexes match the manifest (incl. unique partial assignment/subscription indexes + location TTL).`);
  return 0;
}

async function down(db) {
  if (!flags.has('--confirm')) {
    console.error('Refusing to roll back without --confirm. Re-run with: node scripts/delivery-migrations.js down --confirm');
    return 2;
  }
  const specs = manifest.buildDeliveryCollectionSpecs(process.env);
  const cols = await existingCollections(db);
  const record = await db.collection('deliverymigrations').findOne({ migrationId: manifest.DELIVERY_MIGRATION_ID });
  let droppedIndexes = 0;
  for (const spec of specs) {
    if (!cols.has(spec.name)) continue;
    for (const index of spec.indexes) {
      try {
        await db.collection(spec.name).dropIndex(index.name);
        droppedIndexes += 1;
      } catch (error) {
        if (error?.code === 27 || error?.code === 26 || /index not found|ns does not exist/i.test(String(error?.message || ''))) continue;
        throw error;
      }
    }
  }
  const created = Array.isArray(record?.createdCollections) ? record.createdCollections : [];
  let droppedCollections = 0;
  for (const name of created) {
    if (!cols.has(name)) continue;
    await db.collection(name).drop();
    droppedCollections += 1;
  }
  await db.collection('deliverymigrations').deleteOne({ migrationId: manifest.DELIVERY_MIGRATION_ID });
  console.log(`DOWN rolled back: ${droppedIndexes} indexes dropped, ${droppedCollections} migration-created collections dropped (pre-existing collections kept).`);
  return 0;
}

function rollbackCheck() {
  const ops = manifest.buildDeliveryMigrationOps(process.env);
  const problems = [];
  for (const op of ops) {
    if (!op.rollback || !op.rollback.action) problems.push(`${op.action} ${op.collection} missing rollback`);
    if (op.action === 'createCollection' && op.rollback?.action !== 'dropCollection') problems.push(`createCollection ${op.collection} rollback must be dropCollection`);
    if (op.action === 'createIndex' && (op.rollback?.action !== 'dropIndex' || op.rollback.indexName !== op.name)) problems.push(`createIndex ${op.collection}.${op.name} rollback must drop the same index`);
  }
  if (problems.length) {
    console.error('Rollback check failed:');
    for (const problem of problems) console.error(`  - ${problem}`);
    return 1;
  }
  console.log(`Rollback check OK: all ${ops.length} migration ops declare a matching rollback action.`);
  return 0;
}

async function main() {
  if (!command || flags.has('--help') || command === 'help') {
    console.log('Usage: node scripts/delivery-migrations.js <plan|rollback-check|dry-run|up|verify|down> [--uri=<uri>] [--confirm]');
    return command ? 0 : 2;
  }
  if (command === 'plan') {
    printPlan();
    return 0;
  }
  if (command === 'rollback-check') {
    return rollbackCheck();
  }
  if (!['dry-run', 'up', 'verify', 'down'].includes(command)) {
    console.error(`Unknown command: ${command}`);
    return 2;
  }
  const uri = resolveUri();
  return withDb(uri, async (db) => {
    if (command === 'dry-run') return dryRun(db);
    if (command === 'up') return up(db);
    if (command === 'verify') return verify(db);
    return down(db);
  });
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`Migration command failed: ${error?.message || error}`);
    process.exit(1);
  });
