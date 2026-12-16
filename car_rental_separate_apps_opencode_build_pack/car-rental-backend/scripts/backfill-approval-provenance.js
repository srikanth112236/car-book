#!/usr/bin/env node
/**
 * Backfill maker-checker provenance on legacy inspection damage claims.
 *
 * Claims auto-proposed from a staff inspection used to be stored without
 * `proposedBy`. Approval endpoints already fall back to `submittedById`, but
 * persisting the explicit proposer keeps reports/UI/audit queries consistent.
 *
 * Usage:
 *   node scripts/backfill-approval-provenance.js            # dry-run
 *   node scripts/backfill-approval-provenance.js --apply
 */
require('dotenv').config();
const mongoose = require('mongoose');

const APPLY = process.argv.includes('--apply');
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';

async function main() {
  await mongoose.connect(MONGODB_URI);
  const db = mongoose.connection.db;

  const rows = await db
    .collection('inspections')
    .find({
      'damageClaim.status': { $in: ['proposed', 'approved', 'billed', 'rejected'] },
      $or: [{ 'damageClaim.proposedBy': { $exists: false } }, { 'damageClaim.proposedBy': null }],
      submittedById: { $exists: true, $ne: null },
    })
    .project({ _id: 1, companyId: 1, submittedById: 1 })
    .toArray();

  console.log(`Approval provenance backfill (${APPLY ? 'APPLY' : 'dry-run'}): ${rows.length} inspection(s)`);
  if (!APPLY || rows.length === 0) {
    await mongoose.disconnect();
    return;
  }

  let updated = 0;
  for (const row of rows) {
    const res = await db.collection('inspections').updateOne(
      { _id: row._id, 'damageClaim.proposedBy': null },
      { $set: { 'damageClaim.proposedBy': row.submittedById } },
    ).catch(() => ({ modifiedCount: 0 }));
    updated += res.modifiedCount || 0;
  }
  console.log(`Backfilled proposedBy on ${updated} inspection damage claim(s).`);
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
