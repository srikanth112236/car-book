/**
 * Read-only full-chain audit verification.
 *
 * Usage:
 *   node scripts/verify-audit-chain.js
 *   node scripts/verify-audit-chain.js --company=comp_demo_seed01
 */
const { MongoClient } = require('mongodb');
const { verifyAuditChain } = require('./lib/audit-chain');

const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const companyArg = process.argv.find((arg) => arg.startsWith('--company='));
const companyId = companyArg ? companyArg.split('=')[1] : null;

(async () => {
  const client = await MongoClient.connect(uri);
  try {
    const db = client.db();
    const companies = companyId
      ? [companyId]
      : await db.collection('auditlogs').distinct('companyId', { hash: { $exists: true } });
    let failed = 0;
    for (const company of companies) {
      const rows = await db
        .collection('auditlogs')
        .find({ companyId: company, hash: { $exists: true } })
        .sort({ createdAt: 1, _id: 1 })
        .toArray();
      const result = verifyAuditChain(rows);
      if (!result.valid) failed += 1;
      console.log(
        result.valid
          ? `${company}: valid (${result.checked} entries)`
          : `${company}: INVALID at ${result.brokenAt} (${result.reason}) after ${result.checked} entries`,
      );
    }
    if (failed) process.exitCode = 1;
  } finally {
    await client.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
