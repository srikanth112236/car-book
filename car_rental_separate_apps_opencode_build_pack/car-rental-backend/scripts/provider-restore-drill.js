#!/usr/bin/env node
/**
 * E5 provider-native backup/restore drill.
 *
 * 1. Runs `mongodump` against MONGODB_URI into a gzip archive.
 * 2. Runs `mongorestore` into an isolated scratch database using
 *    `--nsFrom=<source>.* --nsTo=<scratch>.*`.
 * 3. Verifies collection counts, index names, key collection counts and the
 *    latest booking document.
 * 4. Drops the scratch DB and removes the archive unless explicitly kept.
 *
 * This script never restores over the source database. For Atlas, the same
 * drill can run against a staging cluster; Atlas Cloud Backup remains the
 * primary provider recovery mechanism.
 *
 * Usage:
 *   node scripts/provider-restore-drill.js
 *
 * Optional:
 *   MONGODB_URI=...
 *   BACKUP_DIR=backups
 *   RESTORE_DB_PREFIX=car_rental_restore
 *   KEEP_SCRATCH=1
 *   KEEP_ARCHIVE=1
 *
 * Evidence: backups/provider-restore-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const mongoose = require('mongoose');
const { resolveMongoTool, mongoToolVersion } = require('./lib/mongo-tools');

const uri = String(process.env.MONGODB_URI || '').trim();
if (!uri) {
  console.error('MONGODB_URI is required');
  process.exit(1);
}

const KEEP_SCRATCH = String(process.env.KEEP_SCRATCH || '') === '1';
const KEEP_ARCHIVE = String(process.env.KEEP_ARCHIVE || '') === '1';
const BACKUP_DIR = process.env.BACKUP_DIR || path.resolve(process.cwd(), 'backups');
const PREFIX = process.env.RESTORE_DB_PREFIX || 'car_rental_restore';

function runTool(tool, args, label) {
  console.log(`[E5] ${label}`);
  const result = spawnSync(tool, args, { stdio: 'inherit' });
  if (result.error) throw new Error(`${label} failed: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${label} exited with status ${result.status}`);
}

async function verify(source, target, sourceName) {
  const collections = await source.listCollections({}, { nameOnly: true }).toArray();
  const rows = [];
  let ok = true;

  for (const entry of collections) {
    const name = entry.name;
    if (!name || name.startsWith('system.') || entry.type === 'view') continue;

    const sourceCount = await source.collection(name).countDocuments();
    const targetCount = await target.collection(name).countDocuments();

    let sourceIndexes = [];
    let targetIndexes = [];
    try {
      sourceIndexes = (await source.collection(name).indexes()).map((i) => i.name).sort();
      targetIndexes = (await target.collection(name).indexes()).map((i) => i.name).sort();
    } catch {
      /* missing collection/indexes are handled below */
    }

    const missingIndexes = sourceIndexes.filter((i) => !targetIndexes.includes(i));
    const countOk = sourceCount === targetCount;
    const indexesOk = missingIndexes.length === 0 && targetIndexes.length > 0;
    if (!countOk || !indexesOk) ok = false;

    rows.push({
      collection: name,
      sourceCount,
      targetCount,
      countOk,
      sourceIndexes: sourceIndexes.length,
      targetIndexes: targetIndexes.length,
      missingIndexes,
      indexesOk,
    });
  }

  const keyCollections = ['bookings', 'payments', 'customers', 'vehicles'];
  const keys = {};
  for (const name of keyCollections) {
    const sourceCount = await source.collection(name).countDocuments().catch(() => 0);
    const targetCount = await target.collection(name).countDocuments().catch(() => 0);
    keys[name] = { sourceCount, targetCount, ok: sourceCount === targetCount };
    if (sourceCount !== targetCount) ok = false;
  }

  let latestBooking = null;
  const latest = await source.collection('bookings').findOne({}, { sort: { createdAt: -1 } }).catch(() => null);
  if (latest) {
    const restored = await target.collection('bookings').findOne({ _id: latest._id }).catch(() => null);
    latestBooking = {
      id: String(latest._id),
      foundAfterRestore: Boolean(restored),
    };
    if (!restored) ok = false;
  }

  return {
    ok,
    sourceName,
    collectionCount: rows.length,
    documentCount: rows.reduce((sum, row) => sum + row.sourceCount, 0),
    keys,
    latestBooking,
    rows,
  };
}

async function main() {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const stamp = startedAt.replace(/[:.]/g, '-');
  const scratchName = `${PREFIX}_${stamp}`.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 120);
  const archive = path.join(BACKUP_DIR, `provider-restore-${stamp}.archive.gz`);
  let sourceName = '';
  let scratchDb = null;
  let evidence = null;
  let exitCode = 0;

  fs.mkdirSync(BACKUP_DIR, { recursive: true });

  try {
    const mongodump = resolveMongoTool('mongodump');
    const mongorestore = resolveMongoTool('mongorestore');
    const tools = {
      mongodump: mongoToolVersion('mongodump'),
      mongorestore: mongoToolVersion('mongorestore'),
    };

    await mongoose.connect(uri);
    sourceName = mongoose.connection.name;
    if (!sourceName) throw new Error('MONGODB_URI does not include a database name');
    if (scratchName === sourceName) throw new Error('Refusing to restore over the source database');

    const source = mongoose.connection.db;
    scratchDb = mongoose.connection.client.db(scratchName);
    const sourceBefore = await verify(source, source, sourceName);

    runTool(
      mongodump,
      [`--uri=${uri}`, `--archive=${archive}`, '--gzip', '--quiet'],
      'mongodump source database',
    );
    const archiveSize = fs.statSync(archive).size;

    runTool(
      mongorestore,
      [
        `--uri=${uri}`,
        '--gzip',
        `--archive=${archive}`,
        `--nsFrom=${sourceName}.*`,
        `--nsTo=${scratchName}.*`,
        '--drop',
        '--quiet',
      ],
      `mongorestore into isolated database ${scratchName}`,
    );

    scratchDb = mongoose.connection.client.db(scratchName);
    const restored = await verify(source, scratchDb, sourceName);
    if (!restored.ok) throw new Error('Restored database verification failed');

    evidence = {
      gate: 'E5',
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      sourceDatabase: sourceName,
      scratchDatabase: scratchName,
      archive: path.relative(process.cwd(), archive).replace(/\\/g, '/'),
      archiveBytes: archiveSize,
      toolVersions: tools,
      sourceBefore: {
        collectionCount: sourceBefore.collectionCount,
        documentCount: sourceBefore.documentCount,
      },
      restored,
      keptScratch: KEEP_SCRATCH,
      keptArchive: KEEP_ARCHIVE,
      ok: true,
    };
    console.log(
      `[E5] PASS: ${restored.collectionCount} collections / ${restored.documentCount} docs restored and verified`,
    );
  } catch (error) {
    exitCode = 1;
    evidence = {
      gate: 'E5',
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      sourceDatabase: sourceName || null,
      scratchDatabase: scratchName,
      archive: fs.existsSync(archive) ? path.relative(process.cwd(), archive).replace(/\\/g, '/') : null,
      ok: false,
      error: error.message,
    };
    console.error(`[E5] FAIL: ${error.message}`);
  } finally {
    try {
      if (scratchDb && !KEEP_SCRATCH) await scratchDb.dropDatabase();
    } catch (error) {
      console.warn(`[E5] scratch cleanup warning: ${error.message}`);
    }
    if (!KEEP_ARCHIVE && fs.existsSync(archive)) {
      try {
        fs.unlinkSync(archive);
      } catch (error) {
        console.warn(`[E5] archive cleanup warning: ${error.message}`);
      }
    }
    try {
      await mongoose.disconnect();
    } catch {
      /* ignore */
    }
    const out = path.join(BACKUP_DIR, `provider-restore-${stamp}.json`);
    fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
    console.log(`[E5] Evidence: ${path.relative(process.cwd(), out).replace(/\\/g, '/')}`);
  }

  process.exit(exitCode);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
