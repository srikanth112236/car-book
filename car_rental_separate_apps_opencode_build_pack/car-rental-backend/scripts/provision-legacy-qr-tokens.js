/**
 * Provision purpose-bound pickup/return tokens for bookings that only have the
 * legacy single qrPassToken. The legacy token is kept for compatibility.
 *
 * Usage:
 *   node scripts/provision-legacy-qr-tokens.js --company=comp_demo_seed01
 *   node scripts/provision-legacy-qr-tokens.js --company=comp_demo_seed01 --apply
 */
const crypto = require('crypto');
const { MongoClient } = require('mongodb');
const { appendAuditLog } = require('./lib/audit-chain');

const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const apply = process.argv.includes('--apply');
const companyArg = process.argv.find((arg) => arg.startsWith('--company='));
const companyId = companyArg ? companyArg.split('=')[1] : null;
const TERMINAL = ['Completed', 'Cancelled', 'Refunded', 'No Show'];

function token(prefix, bookingNumber) {
  return `${prefix}-${bookingNumber}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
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
      if (TERMINAL.includes(String(booking.status))) continue;
      const pickupRecorded = Boolean(
        booking.pickupHandover?.status ||
          booking.pickupHandover?.completedAt ||
          booking.qrPickupVerifiedAt,
      );
      const returnRecorded = Boolean(
        booking.returnHandover?.status ||
          booking.returnHandover?.completedAt ||
          booking.qrReturnVerifiedAt,
      );
      const set = {};
      if (!booking.qrPickupToken && !pickupRecorded) {
        set.qrPickupToken = token('PU', booking.bookingNumber);
      }
      if (!booking.qrReturnToken && !returnRecorded) {
        set.qrReturnToken = token('RU', booking.bookingNumber);
      }
      if (Object.keys(set).length === 0) continue;
      changes.push({ booking, set });
    }

    console.log(`${changes.length} booking(s) need purpose-bound QR tokens.`);
    for (const change of changes.slice(0, 20)) {
      console.log(
        `${change.booking.bookingNumber}: ${Object.keys(change.set)
          .map((key) => (key === 'qrPickupToken' ? 'pickup' : 'return'))
          .join(', ')}`,
      );
    }
    if (changes.length > 20) console.log(`... and ${changes.length - 20} more.`);

    if (!apply) {
      console.log('Dry run only. Re-run with --apply to write.');
      return;
    }

    for (const change of changes) {
      await db.collection('bookings').updateOne(
        { _id: change.booking._id },
        { $set: change.set },
      );
      await appendAuditLog(db, {
        companyId: change.booking.companyId,
        branchId: change.booking.branchId,
        action: 'booking.qr_tokens.provisioned',
        entity: 'booking',
        entityId: String(change.booking._id),
        before: {
          qrPickupToken: change.booking.qrPickupToken ? 'present' : null,
          qrReturnToken: change.booking.qrReturnToken ? 'present' : null,
        },
        after: {
          pickupProvisioned: Boolean(change.set.qrPickupToken),
          returnProvisioned: Boolean(change.set.qrReturnToken),
          legacyTokenRetained: Boolean(change.booking.qrPassToken),
        },
        at: new Date(),
      });
    }
    console.log(`Provisioned tokens for ${changes.length} booking(s).`);
  } finally {
    await client.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
