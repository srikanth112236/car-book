/**
 * Reconcile booking.paymentSummary against the payments ledger.
 *
 * Usage:
 *   node scripts/reconcile-payment-summaries.js --company=comp_demo_seed01
 *   node scripts/reconcile-payment-summaries.js --company=comp_demo_seed01 --apply
 */
const { MongoClient } = require('mongodb');
const { appendAuditLog } = require('./lib/audit-chain');

const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const apply = process.argv.includes('--apply');
const companyArg = process.argv.find((arg) => arg.startsWith('--company='));
const companyId = companyArg ? companyArg.split('=')[1] : null;

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function netPaid(payments) {
  let paid = 0;
  for (const payment of payments) {
    const amount = Number(payment.amount) || 0;
    if (payment.status === 'Paid') paid += amount;
    else if (payment.status === 'Partially Refunded') {
      paid += Math.max(0, amount - (Number(payment.refundedAmount) || 0));
    }
  }
  return round2(paid);
}

(async () => {
  const client = await MongoClient.connect(uri);
  try {
    const db = client.db();
    const filter = companyId ? { companyId } : {};
    const bookings = await db.collection('bookings').find(filter).toArray();
    const changes = [];

    for (const booking of bookings) {
      const payments = await db
        .collection('payments')
        .find({ companyId: booking.companyId, bookingId: String(booking._id) })
        .toArray();
      const total = round2(
        booking.pricingSnapshot?.total ??
          booking.paymentSummary?.totalAmount ??
          netPaid(payments),
      );
      const paid = netPaid(payments);
      const balance = Math.max(0, round2(total - paid));
      const current = booking.paymentSummary || {};
      const totalAmount = round2(current.totalAmount ?? total);
      const currentPaid = round2(current.paid ?? 0);
      const currentBalance = round2(current.balance ?? 0);

      if (
        Math.abs(totalAmount - total) < 0.5 &&
        Math.abs(currentPaid - paid) < 0.5 &&
        Math.abs(currentBalance - balance) < 0.5
      ) {
        continue;
      }

      changes.push({
        booking,
        total,
        paid,
        balance,
        before: {
          totalAmount,
          paid: currentPaid,
          balance: currentBalance,
          ledgerPayments: payments.length,
        },
        after: {
          totalAmount: total,
          paid,
          balance,
          ledgerPayments: payments.length,
        },
      });
    }

    console.log(`${changes.length} booking(s) need reconciliation.`);
    for (const change of changes.slice(0, 30)) {
      console.log(
        `${change.booking.bookingNumber}: total ${change.before.totalAmount} -> ${change.after.totalAmount}, paid ${change.before.paid} -> ${change.after.paid}, balance ${change.before.balance} -> ${change.after.balance}`,
      );
    }
    if (changes.length > 30) console.log(`... and ${changes.length - 30} more.`);

    if (!apply) {
      console.log('Dry run only. Re-run with --apply to write.');
      return;
    }

    for (const change of changes) {
      await db.collection('bookings').updateOne(
        { _id: change.booking._id },
        {
          $set: {
            'paymentSummary.totalAmount': change.total,
            'paymentSummary.paid': change.paid,
            'paymentSummary.balance': change.balance,
          },
        },
      );
      await appendAuditLog(db, {
        companyId: change.booking.companyId,
        branchId: change.booking.branchId,
        action: 'booking.payment_summary.reconciled',
        entity: 'booking',
        entityId: String(change.booking._id),
        before: change.before,
        after: change.after,
        at: new Date(),
      });
    }
    console.log(`Reconciled ${changes.length} booking(s).`);
  } finally {
    await client.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
