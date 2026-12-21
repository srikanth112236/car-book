#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Local Rides Phase 8.5 backup/restore + RTO/RPO drill.
 *
 * Uses isolated scratch databases (never dumps or restores over the app
 * database):
 * 1. Creates a synthetic source DB with all 24 rides collections / 98 indexes
 *    from the locked rides manifest plus seeded rides/offers/assignments docs.
 * 2. Runs `mongodump` into a gzip archive.
 * 3. Runs `mongorestore` into a separate scratch DB with namespace remapping.
 * 4. Verifies collection/document/index parity, key documents and the latest
 *    persisted write timestamp, then checks RTO (incident -> verified restore)
 *    and RPO (backup age + data loss) against policy targets.
 * 5. Drops both scratch DBs and removes the archive unless explicitly kept.
 *
 * Usage:
 *   node scripts/rides-backup-restore-drill.js [--uri=mongodb://host:27017/app] [--keep=true]
 *
 * Env: MONGODB_URI (only the host/base is reused), RIDES_RTO_TARGET_SEC,
 * RIDES_RPO_TARGET_SEC, BACKUP_DIR, KEEP_DRILL.
 * Evidence JSON: backups/rides-backup-restore-drill-<timestamp>.json
 * Exit codes: 0 pass, 1 verification/RTO/RPO failure, 2 MongoDB unavailable.
 */
require('dotenv').config();
require('ts-node/register/transpile-only');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const mongoose = require('mongoose');
const manifest = require('../src/rides/schemas/rides-index-manifest.ts');
const {
  evaluateRideBackupRestoreDrill,
  resolveRideHardeningPolicy,
} = require('../src/rides/hardening/rides-hardening.rules.ts');
const { resolveMongoTool, mongoToolVersion } = require('./lib/mongo-tools');

function argValue(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function envFileValue(key) {
  const envFile = path.join(process.cwd(), '.env');
  if (!fs.existsSync(envFile)) return '';
  const line = fs
    .readFileSync(envFile, 'utf8')
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).trim() : '';
}

function splitMongoUri(raw) {
  const uri = String(raw || '').trim();
  const match = uri.match(/^(mongodb(?:\+srv)?:\/\/[^/?]+)(?:\/([^?]*))?(?:\?.*)?$/);
  if (!match) return { base: uri, database: '' };
  return { base: match[1], database: match[2] || '' };
}

function redactUri(uri) {
  return String(uri || '').replace(/\/\/[^@/]+@/, '//***@');
}

function runTool(tool, args, label) {
  const result = spawnSync(tool, args, { stdio: 'inherit', timeout: 300_000 });
  if (result.error) throw new Error(`${label} failed: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${label} exited with status ${result.status}`);
}

async function collectionMeta(db, name) {
  try {
    const docs = await db.collection(name).countDocuments();
    let indexes = [];
    try {
      indexes = await db.collection(name).indexes();
    } catch {
      indexes = [];
    }
    return {
      docs,
      indexes: indexes
        .filter((index) => index.name !== '_id_')
        .map((index) => ({
          name: String(index.name),
          key: index.key,
          unique: index.unique === true,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  } catch {
    return { docs: 0, indexes: [] };
  }
}

async function inspectDatabase(db, expectedNames) {
  const names = new Set(expectedNames);
  const existing = await db.listCollections({}, { nameOnly: true }).toArray();
  const present = existing
    .map((entry) => entry.name)
    .filter((name) => name && !name.startsWith('system.'));
  const allNames = [...new Set([...expectedNames, ...present])];
  const collections = {};
  let documents = 0;
  let indexes = 0;
  const missingCollections = [];
  for (const name of allNames) {
    if (names.has(name) && !present.includes(name)) {
      missingCollections.push(name);
    }
    const meta = await collectionMeta(db, name);
    collections[name] = {
      docs: meta.docs,
      indexes: meta.indexes.map((index) => index.name),
    };
    documents += meta.docs;
    indexes += meta.indexes.length;
  }
  return {
    names: present,
    collections,
    collectionCount: present.length,
    documentCount: documents,
    indexCount: indexes,
    missingCollections,
  };
}

function compareSnapshots(source, restored) {
  const missingCollections = [...source.missingCollections];
  for (const name of source.names) {
    if (!restored.names.includes(name)) missingCollections.push(name);
  }
  const missingIndexes = [];
  let docsMatch = true;
  for (const name of source.names) {
    const s = source.collections[name] ?? { docs: 0, indexes: [] };
    const r = restored.collections[name] ?? { docs: 0, indexes: [] };
    if (s.docs !== r.docs) docsMatch = false;
    for (const index of s.indexes) {
      if (!r.indexes.includes(index)) missingIndexes.push(`${name}.${index}`);
    }
  }
  return {
    missingCollections: [...new Set(missingCollections)].sort(),
    missingIndexes: [...new Set(missingIndexes)].sort(),
    docsMatch,
  };
}

async function main() {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const policy = resolveRideHardeningPolicy(process.env);
  const keep = String(argValue('keep', process.env.KEEP_DRILL || 'false')).toLowerCase() === 'true';
  const evidenceDir = path.resolve(process.cwd(), argValue('evidence-dir', process.env.BACKUP_DIR || 'backups'));
  const seedRides = Number.parseInt(argValue('rides', '500'), 10) || 500;
  const seedOffers = Number.parseInt(argValue('offers', '1500'), 10) || 1500;
  const seedAssignments = Number.parseInt(argValue('assignments', '250'), 10) || 250;
  const rawUri =
    argValue('uri', '') ||
    process.env.RIDES_DRILL_URI ||
    process.env.MONGODB_URI ||
    envFileValue('MONGODB_URI') ||
    'mongodb://127.0.0.1:27017/car-rental';
  const { base } = splitMongoUri(rawUri);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const suffix = `${Date.now().toString(36)}_${Math.random().toString(16).slice(2, 8)}`;
  const sourceName = `wheelhouse_rides_bk_src_${suffix}`.slice(0, 110);
  const restoreName = `wheelhouse_rides_bk_rst_${suffix}`.slice(0, 110);
  const archive = path.join(evidenceDir, `rides-backup-restore-${stamp}.archive.gz`);
  let sourceDb = null;
  let connected = false;
  let evidence = null;
  let exitCode = 0;

  fs.mkdirSync(evidenceDir, { recursive: true });

  try {
    const sourceUri = `${base}/${sourceName}`;
    await mongoose.connect(sourceUri, { serverSelectionTimeoutMS: 8000 });
    connected = true;
    sourceDb = mongoose.connection.db;
    const client = mongoose.connection.client;

    const specs = manifest.buildRideCollectionSpecs(process.env);
    const expectedNames = specs.map((spec) => spec.name);
    for (const spec of specs) {
      await sourceDb.createCollection(spec.name);
      if (spec.indexes.length > 0) {
        const defs = spec.indexes.map((index) => ({
          key: index.key,
          name: index.name,
          ...(index.unique ? { unique: true } : {}),
          ...(index.partialFilterExpression
            ? { partialFilterExpression: index.partialFilterExpression }
            : {}),
          ...(index.expireAfterSeconds !== undefined
            ? { expireAfterSeconds: index.expireAfterSeconds }
            : {}),
        }));
        await sourceDb.collection(spec.name).createIndexes(defs);
      }
    }

    const seedAt = new Date();
    const rides = Array.from({ length: seedRides }, (_, index) => ({
      rideId: `bk_ride_${index}`,
      companyId: 'comp_backup',
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      status: 'completed',
      updatedAt: seedAt,
      createdAt: new Date(seedAt.getTime() - (seedRides - index) * 1000),
      backupSeq: index,
    }));
    const offers = Array.from({ length: seedOffers }, (_, index) => ({
      offerId: `bk_offer_${index}`,
      companyId: 'comp_backup',
      rideId: `bk_ride_${index % seedRides}`,
      riderId: `bk_rider_${index}`,
      wave: 1,
      status: 'cancelled',
      expiresAt: new Date(seedAt.getTime() + 60_000),
      updatedAt: seedAt,
    }));
    const assignments = Array.from({ length: seedAssignments }, (_, index) => ({
      assignmentId: `bk_asg_${index}`,
      companyId: 'comp_backup',
      rideId: `bk_ride_${index}`,
      riderId: `bk_rider_${index}`,
      vehicleId: `bk_veh_${index}`,
      status: 'cancelled_by_driver',
      isActive: false,
      updatedAt: seedAt,
    }));
    const insertChunks = async (name, rows, size = 1000) => {
      for (let i = 0; i < rows.length; i += size) {
        await sourceDb.collection(name).insertMany(rows.slice(i, i + size), { ordered: false });
      }
    };
    await insertChunks('rides', rides);
    await insertChunks('ride_offers', offers);
    await insertChunks('ride_assignments', assignments);
    const latestSourceWriteAt = seedAt;
    const sourceBefore = await inspectDatabase(sourceDb, expectedNames);
    const sampleRide = await sourceDb.collection('rides').findOne({ rideId: `bk_ride_${seedRides - 1}` });

    const tools = {
      mongodump: mongoToolVersion('mongodump'),
      mongorestore: mongoToolVersion('mongorestore'),
    };
    const mongodump = resolveMongoTool('mongodump');
    const mongorestore = resolveMongoTool('mongorestore');
    runTool(
      mongodump,
      [`--uri=${sourceUri}`, `--archive=${archive}`, '--gzip', '--quiet'],
      'mongodump isolated rides source',
    );
    const backupCompletedAt = new Date();
    const archiveBytes = fs.statSync(archive).size;

    const incidentAt = new Date();
    runTool(
      mongorestore,
      [
        `--uri=${base}`,
        '--gzip',
        `--archive=${archive}`,
        `--nsFrom=${sourceName}.*`,
        `--nsTo=${restoreName}.*`,
        '--drop',
      ],
      'mongorestore isolated rides restore',
    );
    const restoredDb = client.db(restoreName);
    const restored = await inspectDatabase(restoredDb, expectedNames);
    const comparison = compareSnapshots(sourceBefore, restored);
    const restoredLatest = await restoredDb
      .collection('rides')
      .find({})
      .sort({ updatedAt: -1 })
      .limit(1)
      .next();
    const latestRestoredWriteAt = restoredLatest?.updatedAt ?? null;
    const restoredSample = sampleRide
      ? await restoredDb.collection('rides').findOne({ rideId: sampleRide.rideId })
      : null;
    const keyDocumentsVerified = Boolean(
      sampleRide &&
        restoredSample &&
        restoredSample.rideId === sampleRide.rideId &&
        restoredSample.backupSeq === sampleRide.backupSeq &&
        restoredSample.status === sampleRide.status,
    );
    const restoreVerifiedAt = new Date();

    const evaluation = evaluateRideBackupRestoreDrill({
      latestSourceWriteAt,
      latestRestoredWriteAt,
      backupCompletedAt,
      incidentAt,
      restoreVerifiedAt,
      sourceCollections: sourceBefore.collectionCount,
      restoredCollections: restored.collectionCount,
      sourceDocuments: sourceBefore.documentCount,
      restoredDocuments: restored.documentCount,
      sourceIndexes: sourceBefore.indexCount,
      restoredIndexes: restored.indexCount,
      missingCollections: comparison.missingCollections,
      missingIndexes: comparison.missingIndexes,
      keyDocumentsVerified,
      policy,
    });
    const ledger = {
      sourceCollections: sourceBefore.collectionCount,
      restoredCollections: restored.collectionCount,
      sourceDocuments: sourceBefore.documentCount,
      restoredDocuments: restored.documentCount,
      sourceIndexes: sourceBefore.indexCount,
      restoredIndexes: restored.indexCount,
      collectionCountExpected: expectedNames.length,
      seeded: {
        rides: seedRides,
        offers: seedOffers,
        assignments: seedAssignments,
      },
      latestSourceWriteAt: latestSourceWriteAt.toISOString(),
      latestRestoredWriteAt: latestRestoredWriteAt
        ? new Date(latestRestoredWriteAt).toISOString()
        : null,
      keyDocumentsVerified,
      collections: restored.collections,
    };
    evidence = {
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      mode: 'isolated-scratch-mongodump-mongorestore',
      uriHost: redactUri(base),
      sourceDatabase: sourceName,
      restoreDatabase: restoreName,
      archive: path.relative(process.cwd(), archive).replace(/\\/g, '/'),
      archiveBytes,
      toolVersions: tools,
      backupCompletedAt: backupCompletedAt.toISOString(),
      incidentAt: incidentAt.toISOString(),
      restoreVerifiedAt: restoreVerifiedAt.toISOString(),
      policy,
      evaluation,
      ledger,
      keptScratch: keep,
      keptArchive: keep,
      ok: evaluation.ok,
    };
    console.log(
      `[rides-backup] ${evaluation.ok ? 'PASS' : 'FAIL'}: ${ledger.restoredCollections} collections / ${ledger.restoredDocuments} docs / ${ledger.restoredIndexes} indexes restored; RTO ${evaluation.rtoSec}s (<=${policy.rtoTargetSec}s), RPO ${evaluation.rpoSec}s (<=${policy.rpoTargetSec}s), dataLoss ${evaluation.dataLossSec}s`,
    );
    if (!evaluation.ok) console.error(evaluation.failures);
    exitCode = evaluation.ok ? 0 : 1;
  } catch (error) {
    const message = String(error?.message || error);
    console.error(`[rides-backup] FAIL: ${message}`);
    evidence = {
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      mode: 'isolated-scratch-mongodump-mongorestore',
      uriHost: redactUri(base),
      sourceDatabase: sourceName,
      restoreDatabase: restoreName,
      policy,
      ok: false,
      error: message,
    };
    if (/ECONNREFUSED|Server selection timed out|connect ECONNREFUSED/i.test(message)) exitCode = 2;
    else exitCode = 1;
  } finally {
    if (connected) {
      if (!keep) {
        try {
          if (sourceDb) await sourceDb.dropDatabase();
        } catch {
          /* ignore */
        }
        try {
          await mongoose.connection.client.db(restoreName).dropDatabase();
        } catch {
          /* ignore */
        }
      }
      try {
        await mongoose.disconnect();
      } catch {
        /* ignore */
      }
    }
    if (!keep && fs.existsSync(archive)) {
      try {
        fs.unlinkSync(archive);
      } catch {
        /* ignore */
      }
    }
  }

  const out = path.join(evidenceDir, `rides-backup-restore-drill-${stamp}.json`);
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(`[rides-backup] Evidence: ${path.relative(process.cwd(), out).replace(/\\/g, '/')}`);
  process.exit(exitCode);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
