/**
 * Export the legacy hash mapping created by the audit chain repair.
 *
 * Usage:
 *   node scripts/export-audit-repair-report.js
 *   node scripts/export-audit-repair-report.js --company=comp_demo_seed01 --out=docs/audit-repair-report.json
 */
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');

const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const companyArg = process.argv.find((arg) => arg.startsWith('--company='));
const outArg = process.argv.find((arg) => arg.startsWith('--out='));
const companyId = companyArg ? companyArg.split('=')[1] : null;
const outPath = path.resolve(
  outArg ? outArg.split('=')[1] : `docs/audit-repair-report-${new Date().toISOString().slice(0, 10)}.json`,
);

(async () => {
  const client = await MongoClient.connect(uri);
  try {
    const db = client.db();
    const filter = { legacyHash: { $exists: true }, ...(companyId ? { companyId } : {}) };
    const rows = await db
      .collection('auditlogs')
      .find(filter)
      .project({
        companyId: 1,
        action: 1,
        entity: 1,
        entityId: 1,
        at: 1,
        hash: 1,
        previousHash: 1,
        legacyHash: 1,
        legacyPreviousHash: 1,
        chainRepairedAt: 1,
        chainRepairNote: 1,
      })
      .sort({ createdAt: 1, _id: 1 })
      .toArray();
    const payload = {
      generatedAt: new Date().toISOString(),
      companyId: companyId || 'all',
      rows: rows.map((row) => ({
        id: String(row._id),
        companyId: row.companyId,
        action: row.action,
        entity: row.entity,
        entityId: row.entityId,
        at: row.at,
        currentHash: row.hash,
        currentPreviousHash: row.previousHash || null,
        legacyHash: row.legacyHash,
        legacyPreviousHash: row.legacyPreviousHash ?? null,
        repairedAt: row.chainRepairedAt,
        note: row.chainRepairNote,
      })),
    };
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2));
    console.log(`Exported ${payload.rows.length} repaired row(s) to ${outPath}`);
  } finally {
    await client.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
