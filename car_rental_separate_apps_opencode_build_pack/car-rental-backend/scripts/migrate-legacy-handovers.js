/**
 * Mark historical handovers that have readings but no approval state.
 * They are not retro-approved; they become explicit legacy records.
 *
 * Usage:
 *   node scripts/migrate-legacy-handovers.js --company=comp_demo_seed01
 *   node scripts/migrate-legacy-handovers.js --company=comp_demo_seed01 --apply
 */
const { MongoClient } = require('mongodb');
const { appendAuditLog } = require('./lib/audit-chain');

const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const apply = process.argv.includes('--apply');
const companyArg = process.argv.find((arg) => arg.startsWith('--company='));
const companyId = companyArg ? companyArg.split('=')[1] : null;

function isLegacy(handover) {
  return Boolean(
    handover &&
      !handover.status &&
      (handover.completedAt || handover.inspectedBy || handover.odometer != null || handover.odometerKm != null),
  );
}

(async () => {
  const client = await MongoClient.connect(uri);
  try {
    const db = client.db();
    const bookings = await db
      .collection('bookings')
      .find(companyId ? { companyId } : {})
      .toArray();
    const changes = [];
    for (const booking of bookings) {
      for (const type of ['pickupHandover', 'returnHandover']) {
        const handover = booking[type];
        if (!isLegacy(handover)) continue;
        changes.push({ booking, type, handover });
      }
    }

    console.log(`${changes.length} legacy handover record(s) found.`);
    for (const change of changes.slice(0, 20)) {
      console.log(
        `${change.booking.bookingNumber} ${change.type}: recorded ${change.handover.completedAt || 'no completedAt'}`,
      );
    }
    if (changes.length > 20) console.log(`... and ${changes.length - 20} more.`);

    if (!apply) {
      console.log('Dry run only. Re-run with --apply to write.');
      return;
    }

    for (const change of changes) {
      const at = change.handover.completedAt ? new Date(change.handover.completedAt) : new Date();
      await db.collection('bookings').updateOne(
        { _id: change.booking._id },
        {
          $set: {
            [`${change.type}.status`]: 'recorded_legacy',
            [`${change.type}.source`]: 'legacy_import',
            [`${change.type}.legacyRecorded`]: true,
            [`${change.type}.legacyRecordedAt`]: at,
            [`${change.type}.legacyNote`]:
              'Historical handover imported without an approval record. Not retro-approved.',
          },
        },
      );
      await appendAuditLog(db, {
        companyId: change.booking.companyId,
        branchId: change.booking.branchId,
        action: 'booking.handover.legacy_recorded',
        entity: 'booking',
        entityId: String(change.booking._id),
        before: { type: change.type, status: change.handover.status || null },
        after: {
          type: change.type,
          status: 'recorded_legacy',
          source: 'legacy_import',
          completedAt: change.handover.completedAt || null,
        },
        at: new Date(),
      });
    }
    console.log(`Marked ${changes.length} legacy handover record(s).`);
  } finally {
    await client.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
