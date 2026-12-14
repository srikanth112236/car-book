/**
 * Remove a handover created during verification/testing and restore the
 * booking to its pre-test state. This is intentionally narrow: it only accepts
 * a single submitted pickup inspection for a booking that has not started.
 *
 * Usage:
 *   node scripts/cleanup-verification-handover.js --booking=BK-000166
 *   node scripts/cleanup-verification-handover.js --booking=BK-000166 --apply
 */
const { MongoClient } = require('mongodb');
const { appendAuditLog } = require('./lib/audit-chain');

const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const apply = process.argv.includes('--apply');
const bookingArg = process.argv.find((arg) => arg.startsWith('--booking='));
const companyArg = process.argv.find((arg) => arg.startsWith('--company='));
const bookingNumber = bookingArg ? bookingArg.split('=')[1] : null;
const companyId = companyArg ? companyArg.split('=')[1] : null;

(async () => {
  if (!bookingNumber) throw new Error('Pass --booking=BK-000166');
  const client = await MongoClient.connect(uri);
  try {
    const db = client.db();
    const matches = await db
      .collection('bookings')
      .find({ bookingNumber, ...(companyId ? { companyId } : {}) })
      .toArray();
    if (matches.length > 1) {
      throw new Error(
        `Booking number ${bookingNumber} exists in ${matches.length} tenants. Re-run with --company=<companyId>.`,
      );
    }
    const booking = matches[0];
    if (!booking) throw new Error(`Booking ${bookingNumber} not found`);
    if (!booking.pickupHandover?.inspectionId) {
      console.log(`${bookingNumber}: no submitted pickup inspection. Nothing to clean.`);
      return;
    }
    if (['Ride Started', 'Ride In Progress', 'Completed', 'Cancelled', 'Refunded'].includes(String(booking.status))) {
      throw new Error(`${bookingNumber} is ${booking.status}; refusing to remove handover data from a started or closed booking.`);
    }
    const inspectionId = booking.pickupHandover.inspectionId;
    const inspectionFilter = require('mongodb').ObjectId.isValid(inspectionId)
      ? { _id: new (require('mongodb').ObjectId)(inspectionId), companyId: booking.companyId }
      : { _id: inspectionId, companyId: booking.companyId };
    const inspection = await db.collection('inspections').findOne(inspectionFilter);
    if (!inspection) throw new Error('Referenced inspection was not found');
    if (inspection.type !== 'pickup' || inspection.status !== 'submitted') {
      throw new Error(`Inspection is ${inspection.type}/${inspection.status}; only a submitted pickup can be cleaned up.`);
    }

    console.log(`${bookingNumber}: will remove inspection ${inspection._id} and restore status Confirmed.`);
    console.log('  pickupHandover:', JSON.stringify(booking.pickupHandover));
    console.log('  qrPickupVerifiedAt:', booking.qrPickupVerifiedAt || null);
    if (!apply) {
      console.log('Dry run only. Re-run with --apply to write.');
      return;
    }

    await db.collection('inspections').deleteOne({ _id: inspection._id });
    await db.collection('bookings').updateOne(
      { _id: booking._id },
      {
        $set: { status: 'Confirmed' },
        $unset: { pickupHandover: '', qrPickupVerifiedAt: '' },
      },
    );
    await appendAuditLog(db, {
      companyId: booking.companyId,
      branchId: booking.branchId,
      action: 'booking.handover.test_cleanup',
      entity: 'booking',
      entityId: String(booking._id),
      before: {
        status: booking.status,
        pickupHandover: booking.pickupHandover,
        qrPickupVerifiedAt: booking.qrPickupVerifiedAt || null,
      },
      after: { status: 'Confirmed', pickupHandover: null, qrPickupVerifiedAt: null },
      at: new Date(),
    });
    console.log(`${bookingNumber}: cleaned up.`);
  } finally {
    await client.close();
  }
})().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
