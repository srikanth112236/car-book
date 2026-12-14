/**
 * Backfill searchText on historical audit rows. This does not change hashes.
 *
 * Usage:
 *   node scripts/backfill-audit-search.js --company=comp_demo_seed01
 *   node scripts/backfill-audit-search.js --company=comp_demo_seed01 --apply
 */
const { MongoClient } = require('mongodb');

const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const apply = process.argv.includes('--apply');
const companyArg = process.argv.find((arg) => arg.startsWith('--company='));
const companyId = companyArg ? companyArg.split('=')[1] : null;

function searchText(row) {
  const parts = [row.action, row.entity, row.entityId].filter(Boolean).map(String);
  for (const value of [row.before, row.after]) {
    if (!value || typeof value !== 'object') continue;
    for (const [key, item] of Object.entries(value)) {
      if (/^\$|^_/.test(key) || key === 'passwordHash' || key === 'token') continue;
      if (item === undefined || item === null) continue;
      if (typeof item === 'object') {
        try {
          parts.push(`${key}: ${JSON.stringify(item).slice(0, 400)}`);
        } catch {}
      } else {
        parts.push(`${key}: ${String(item).slice(0, 200)}`);
      }
    }
  }
  return parts.join(' ').slice(0, 6000);
}

(async () => {
  const client = await MongoClient.connect(uri);
  try {
    const db = client.db();
    const filter = { searchText: { $exists: false }, ...(companyId ? { companyId } : {}) };
    const rows = await db.collection('auditlogs').find(filter).toArray();
    console.log(`${rows.length} audit row(s) need search text.`);
    if (!apply) {
      console.log('Dry run only. Re-run with --apply to write.');
      return;
    }
    let updated = 0;
    for (let index = 0; index < rows.length; index += 500) {
      await db.collection('auditlogs').bulkWrite(
        rows.slice(index, index + 500).map((row) => ({
          updateOne: {
            filter: { _id: row._id },
            update: { $set: { searchText: searchText(row) } },
          },
        })),
        { ordered: false },
      );
      updated += Math.min(500, rows.length - index);
    }
    console.log(`Backfilled search text for ${updated} row(s).`);
  } finally {
    await client.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
