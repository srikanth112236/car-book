#!/usr/bin/env node
/**
 * Backup / restore / rollback rehearsal without touching the source database.
 *
 * 1. Copies every collection + index from the source DB into a scratch DB.
 * 2. Verifies document counts and index sets.
 * 3. Simulates a failed migration in the scratch DB.
 * 4. Drops the scratch DB, restores from source again (rollback drill).
 * 5. Verifies again, then drops the scratch DB unless KEEP_REHEARSAL=1.
 *
 * Usage: node scripts/rehearse-backup-restore.js
 * Evidence: backups/rehearsal-<timestamp>.json
 */
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');

let uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
if (fs.existsSync('.env')) {
  const env = fs.readFileSync('.env', 'utf8');
  const found = env.split('\n').map((l) => l.trim()).find((l) => l.startsWith('MONGODB_URI='));
  if (found) uri = found.slice('MONGODB_URI='.length).trim();
}

const KEEP = String(process.env.KEEP_REHEARSAL || '') === '1';
const PREFIX = process.env.REHEARSAL_DB_PREFIX || 'car_rental_rehearsal';

function safeIndexOptions(index) {
  const options = {};
  if (index.name && index.name !== '_id_') options.name = index.name;
  if (index.unique) options.unique = true;
  if (index.sparse) options.sparse = true;
  if (index.expireAfterSeconds !== undefined) options.expireAfterSeconds = index.expireAfterSeconds;
  if (index.partialFilterExpression) options.partialFilterExpression = index.partialFilterExpression;
  return options;
}

async function copyDatabase(source, target, sourceName) {
  const collections = await source.listCollections({}, { nameOnly: true }).toArray();
  let totalDocs = 0;
  for (const entry of collections) {
    const name = entry.name;
    if (!name || name.startsWith('system.') || entry.type === 'view') continue;
    try {
      await target.createCollection(name);
    } catch {
      /* already exists in this fresh target */
    }
    const src = source.collection(name);
    const dst = target.collection(name);
    const cursor = src.find({});
    let batch = [];
    let count = 0;
    while (await cursor.hasNext()) {
      batch.push(await cursor.next());
      if (batch.length >= 1000) {
        await dst.insertMany(batch, { ordered: false });
        count += batch.length;
        batch = [];
      }
    }
    if (batch.length) {
      await dst.insertMany(batch, { ordered: false });
      count += batch.length;
    }
    totalDocs += count;

    let indexes = [];
    try {
      indexes = await src.indexes();
    } catch {
      indexes = [];
    }
    for (const index of indexes) {
      if (index.name === '_id_') continue;
      try {
        await dst.createIndex(index.key, safeIndexOptions(index));
      } catch (e) {
        // Duplicate/legacy index definitions should not hide the main rehearsal.
        console.warn(`[WARN] index ${name}.${index.name}: ${e.message}`);
      }
    }
  }
  return { collections: collections.filter((c) => !c.name.startsWith('system.')).length, totalDocs };
}

async function verify(source, target) {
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
      /* ignore missing */
    }
    const missingIndexes = sourceIndexes.filter((i) => !targetIndexes.includes(i));
    const countOk = sourceCount === targetCount;
    const indexesOk = missingIndexes.length === 0;
    if (!countOk || !indexesOk) ok = false;
    rows.push({ collection: name, sourceCount, targetCount, countOk, missingIndexes, indexesOk });
  }
  return { ok, rows };
}

(async () => {
  const startedAt = new Date().toISOString();
  await mongoose.connect(uri);
  const source = mongoose.connection.db;
  const sourceName = mongoose.connection.name;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const scratchName = `${sourceName}_${PREFIX}_${stamp}`.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 120);
  const target = mongoose.connection.client.db(scratchName);

  console.log(`Rehearsal: ${sourceName} → ${scratchName}`);
  const copy1 = await copyDatabase(source, target, sourceName);
  const verify1 = await verify(source, target);
  if (!verify1.ok) throw new Error('First restore verification failed');

  // Simulate a failed migration in the scratch copy only.
  await target.collection('_migration_probe').insertOne({ simulatedFailureAt: new Date(), note: 'phase-6 rollback drill' });
  const probe = await target.collection('_migration_probe').countDocuments();

  // Rollback drill: drop the damaged copy and restore again from source.
  await target.dropDatabase();
  const target2 = mongoose.connection.client.db(scratchName);
  const copy2 = await copyDatabase(source, target2, sourceName);
  const verify2 = await verify(source, target2);
  if (!verify2.ok) throw new Error('Rollback restore verification failed');

  const evidence = {
    startedAt,
    finishedAt: new Date().toISOString(),
    sourceDatabase: sourceName,
    scratchDatabase: scratchName,
    simulateFailureProbe: probe,
    firstCopy: copy1,
    firstVerification: verify1,
    rollbackCopy: copy2,
    rollbackVerification: verify2,
    keptScratch: KEEP,
  };
  const dir = process.env.EVIDENCE_DIR || 'backups';
  fs.mkdirSync(dir, { recursive: true });
  const out = `${dir}/rehearsal-${stamp}.json`;
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(`Restore verified: ${verify1.rows.length} collections, ${verify1.rows.reduce((s, r) => s + r.sourceCount, 0)} docs.`);
  console.log(`Rollback verified: ${verify2.rows.length} collections, ${verify2.rows.reduce((s, r) => s + r.sourceCount, 0)} docs.`);
  console.log(`Evidence: ${out}`);

  if (!KEEP) await target2.dropDatabase();
  await mongoose.disconnect();
  process.exit(0);
})().catch(async (e) => {
  console.error(e);
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
