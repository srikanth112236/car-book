/**
 * One-time repair for legacy audit rows whose stored hash or chain link does
 * not match the current canonical format.
 *
 * Usage:
 *   node scripts/repair-audit-chain.js            # dry run, prints findings
 *   node scripts/repair-audit-chain.js --apply    # rewrites legacy hashes
 *
 * The original hash and previousHash are preserved on each row as
 * legacyHash / legacyPreviousHash. A final audit.chain.repaired entry records
 * the repair itself, so the change is visible in the audit history.
 */
const { MongoClient } = require('mongodb');
const crypto = require('crypto');

const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const apply = process.argv.includes('--apply');
const force = process.argv.includes('--force');

function canonical(row, previousHash) {
  return JSON.stringify({
    companyId: row.companyId,
    branchId: row.branchId,
    actorId: row.actorId,
    action: row.action,
    entity: row.entity,
    entityId: row.entityId,
    before: row.before,
    after: row.after,
    at: new Date(row.at).toISOString(),
    previousHash: previousHash || null,
  });
}

function rowHash(row, previousHash) {
  return crypto.createHash('sha256').update(canonical(row, previousHash)).digest('hex');
}

function verifyStrict(rows) {
  let previousHash = null;
  let checked = 0;
  for (const row of rows) {
    const expected = rowHash(row, row.previousHash || null);
    if (row.hash !== expected) {
      return { valid: false, checked, brokenAt: String(row._id), reason: 'content-hash' };
    }
    if ((row.previousHash || null) !== previousHash) {
      return { valid: false, checked, brokenAt: String(row._id), reason: 'chain-link' };
    }
    previousHash = row.hash;
    checked += 1;
  }
  return { valid: true, checked };
}

async function main() {
  const client = await MongoClient.connect(uri);
  try {
    const db = client.db();
    const logs = db.collection('auditlogs');
    const companies = await logs.distinct('companyId', { hash: { $exists: true } });
    let changedTotal = 0;

    for (const companyId of companies) {
      const rows = await logs
        .find({ companyId, hash: { $exists: true } })
        .sort({ createdAt: 1, _id: 1 })
        .toArray();
      if (!rows.length) continue;
      const before = verifyStrict(rows);
      if (before.valid && !force) {
        console.log(`${companyId}: already valid (${before.checked} hashed entries)`);
        continue;
      }

      console.log(
        `${companyId}: ${rows.length} hashed entries; current chain ${
          before.valid ? 'valid' : `invalid at ${before.brokenAt} (${before.reason})`
        }`,
      );

      const now = new Date();
      const operations = [];
      let previousHash = null;
      let repaired = 0;
      for (const row of rows) {
        const nextHash = rowHash(row, previousHash);
        if (row.hash !== nextHash || (row.previousHash || null) !== previousHash) {
          operations.push({
            updateOne: {
              filter: { _id: row._id },
              update: {
                $set: {
                  previousHash,
                  hash: nextHash,
                  legacyHash: row.legacyHash || row.hash,
                  legacyPreviousHash:
                    row.legacyPreviousHash !== undefined
                      ? row.legacyPreviousHash
                      : row.previousHash || null,
                  chainRepairedAt: now,
                  chainRepairNote:
                    'Legacy hash regenerated because it did not match the stored audit content.',
                },
              },
            },
          });
          repaired += 1;
        }
        previousHash = nextHash;
      }

      if (!apply) {
        console.log(`  would repair ${repaired} row(s). Re-run with --apply to write.`);
        continue;
      }

      if (repaired === 0) {
        console.log('  no rows needed repair; no repair marker written.');
        continue;
      }

      if (operations.length) {
        for (let index = 0; index < operations.length; index += 500) {
          await logs.bulkWrite(operations.slice(index, index + 500), { ordered: true });
        }
      }
      changedTotal += repaired;

      const repairEntry = {
        companyId,
        actorId: null,
        action: 'audit.chain.repaired',
        entity: 'audit_log',
        before: { repairedRows: repaired, ordering: 'createdAt ascending, _id ascending' },
        after: {
          repairedRows: repaired,
          note:
            'Legacy audit hashes were regenerated because the stored hash or previousHash did not match the stored content. Original values are kept in legacyHash and legacyPreviousHash.',
        },
        at: new Date(),
        createdAt: new Date(),
        previousHash,
      };
      repairEntry.hash = rowHash(repairEntry, previousHash);
      await logs.insertOne(repairEntry);

      const afterRows = await logs
        .find({ companyId, hash: { $exists: true } })
        .sort({ createdAt: 1, _id: 1 })
        .toArray();
      const after = verifyStrict(afterRows);
      console.log(
        `  repaired ${repaired} row(s); verification: ${after.valid ? `valid (${after.checked} entries)` : `INVALID at ${after.brokenAt} (${after.reason})`}`,
      );
    }

    console.log(apply ? `Done. Repaired ${changedTotal} row(s).` : 'Dry run only. No rows changed.');
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
