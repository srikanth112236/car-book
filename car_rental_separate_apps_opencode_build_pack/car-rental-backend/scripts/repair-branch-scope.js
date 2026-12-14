/**
 * Idempotent multi-branch repair.
 *
 * Fixes legacy/demo data that was created before branch scope became mandatory:
 *  - removes stale user branchIds that no longer exist;
 *  - assigns restricted users without a valid branch to a deterministic default;
 *  - rebuilds branch.assignedStaffIds from the authoritative user membership;
 *  - backfills branchId on invoices, follow-ups, rides, subscriptions, rewards
 *    and referrals from their related record;
 *  - reconciles booking paymentSummary and invoice paid/status from the payment
 *    ledger.
 *
 * Usage:
 *   node scripts/repair-branch-scope.js [companyId]
 *
 * Safe to run repeatedly. It never deletes business records.
 */
const path = require('path');
const { MongoClient, ObjectId } = require('mongodb');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const companyId = process.argv[2] || 'comp_demo_seed01';
const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';

function idOf(value) {
  if (!value) return null;
  return String(value);
}

(async () => {
  const client = new MongoClient(uri);
  await client.connect();
  const db = client.db();
  console.log(`Repairing branch scope for ${companyId}`);

  const branches = await db.collection('branches')
    .find({ companyId, status: { $ne: 'deleted' } })
    .sort({ isDefault: -1, createdAt: 1 })
    .toArray();
  if (!branches.length) throw new Error(`No branches found for ${companyId}`);
  const validBranchIds = new Set(branches.map((b) => String(b._id)));
  const defaultBranchId = String(branches[0]._id);
  console.log(`Branches: ${branches.length}; default: ${branches[0].name} (${defaultBranchId})`);

  const bookings = await db.collection('bookings').find({ companyId }).toArray();
  const bookingById = new Map(bookings.map((b) => [String(b._id), b]));
  const leads = await db.collection('leads').find({ companyId }).toArray();
  const leadById = new Map(leads.map((l) => [String(l._id), l]));
  const customers = await db.collection('customers').find({ companyId }).toArray();
  const customerById = new Map(customers.map((c) => [String(c._id), c]));
  const vehicles = await db.collection('vehicles').find({ companyId }).toArray();
  const vehicleById = new Map(vehicles.map((v) => [String(v._id), v]));
  const quotes = await db.collection('quotes').find({ companyId }).toArray();
  const quoteById = new Map(quotes.map((q) => [String(q._id), q]));
  const packages = await db.collection('rentalpackages').find({ companyId }).toArray();
  const packageById = new Map(packages.map((p) => [String(p._id), p]));

  const pickValid = (...ids) => ids.map(idOf).find((id) => id && validBranchIds.has(id));
  const branchForBooking = (b) =>
    pickValid(
      b && b.branchId,
      b && b.vehicleId && (vehicleById.get(String(b.vehicleId)) || {}).branchId,
      b && b.quoteId && (quoteById.get(String(b.quoteId)) || {}).branchId,
      b && b.packageId && (packageById.get(String(b.packageId)) || {}).branchId,
      b && b.leadId && (leadById.get(String(b.leadId)) || {}).branchId,
      b && b.customerId && (customerById.get(String(b.customerId)) || {}).branchId,
    ) || defaultBranchId;

  // ---- 1. Users -----------------------------------------------------------
  const users = await db.collection('users').find({ companyId }).toArray();
  let usersRepaired = 0;
  for (const user of users) {
    const current = (user.branchIds || []).map(String);
    const invalid = current.filter((id) => !validBranchIds.has(id));
    if (!invalid.length && (user.allBranches || current.length)) continue;

    let next = current.filter((id) => validBranchIds.has(id));
    if (!user.allBranches && next.length === 0) {
      const customer = customerById.get(String(user.customerId || '')) ||
        customers.find((c) => (c.email || '').toLowerCase() === (user.email || '').toLowerCase()) ||
        customers.find((c) => c.phone && user.phone && String(c.phone).includes(String(user.phone).slice(-10)));
      let resolved = customer && pickValid(customer.branchId);
      if (!resolved && customer) {
        const booking = bookings.find((b) => String(b.customerId) === String(customer._id));
        resolved = booking && pickValid(booking.branchId);
      }
      next = [resolved || defaultBranchId];
    }
    if (user.allBranches) next = [];
    const activeBranchId = (!user.allBranches && next.length) ? next[0] : 'all';
    await db.collection('users').updateOne(
      { _id: user._id },
      { $set: { branchIds: next, activeBranchId, allBranches: Boolean(user.allBranches) } },
    );
    usersRepaired++;
  }
  console.log(`Users repaired: ${usersRepaired}`);

  // Rebuild branch.assignedStaffIds from user membership.
  await db.collection('branches').updateMany({ companyId }, { $set: { assignedStaffIds: [] } });
  const repairedUsers = await db.collection('users').find({ companyId, allBranches: false }).toArray();
  for (const branch of branches) {
    const branchId = String(branch._id);
    const staff = repairedUsers
      .filter((u) => u.role !== 'CUSTOMER' && (u.branchIds || []).map(String).includes(branchId))
      .map((u) => String(u._id));
    await db.collection('branches').updateOne(
      { _id: branch._id, companyId },
      { $set: { assignedStaffIds: staff } },
    );
  }

  // ---- 2. Branch backfill -------------------------------------------------
  async function backfill(collection, resolver) {
    const rows = await db.collection(collection).find({ companyId }).toArray();
    let changed = 0;
    for (const row of rows) {
      if (row.branchId && validBranchIds.has(String(row.branchId))) continue;
      const branchId = resolver(row);
      if (!branchId) continue;
      await db.collection(collection).updateOne({ _id: row._id }, { $set: { branchId } });
      changed++;
    }
    console.log(`${collection}: branch backfilled ${changed}/${rows.length}`);
  }

  await backfill('bookings', branchForBooking);
  await backfill('quotes', (q) =>
    pickValid(
      q.leadId && (leadById.get(String(q.leadId)) || {}).branchId,
      q.customerId && (customerById.get(String(q.customerId)) || {}).branchId,
      q.packageId && (packageById.get(String(q.packageId)) || {}).branchId,
    ) || defaultBranchId,
  );
  await backfill('customers', (c) => {
    const lead = leads.find((l) => String(l.customerId) === String(c._id));
    const booking = bookings.find((b) => String(b.customerId) === String(c._id));
    return pickValid(c.branchId, lead && lead.branchId, booking && booking.branchId) || defaultBranchId;
  });
  await backfill('invoices', (row) => {
    const booking = bookingById.get(String(row.bookingId || ''));
    return booking ? branchForBooking(booking) : defaultBranchId;
  });
  await backfill('followups', (row) => {
    const lead = leadById.get(String(row.leadId || ''));
    return lead && pickValid(lead.branchId) ? String(lead.branchId) : defaultBranchId;
  });
  await backfill('rides', (row) => {
    const booking = bookingById.get(String(row.bookingId || ''));
    return booking ? branchForBooking(booking) : defaultBranchId;
  });
  await backfill('payments', (row) => {
    const booking = bookingById.get(String(row.bookingId || ''));
    return booking ? branchForBooking(booking) : defaultBranchId;
  });
  await backfill('customersubscriptions', (row) => {
    const customer = customerById.get(String(row.customerId || ''));
    const vehicle = vehicleById.get(String(row.currentVehicleId || ''));
    return pickValid(row.branchId, customer && customer.branchId, vehicle && vehicle.branchId) || defaultBranchId;
  });
  await backfill('rewardtxns', (row) => {
    const customer = customerById.get(String(row.customerId || ''));
    return pickValid(row.branchId, customer && customer.branchId) || defaultBranchId;
  });
  await backfill('referrals', (row) => {
    const customer = customerById.get(String(row.referrerCustomerId || ''));
    return pickValid(row.branchId, customer && customer.branchId) || defaultBranchId;
  });

  // ---- 3. Finance reconciliation -----------------------------------------
  const payments = await db.collection('payments').find({ companyId }).toArray();
  const paidByBooking = new Map();
  for (const p of payments) {
    const key = String(p.bookingId || '');
    if (!key) continue;
    if (!['Paid', 'Partially Refunded', 'Refunded'].includes(p.status)) continue;
    paidByBooking.set(key, (paidByBooking.get(key) || 0) + Number(p.amount || 0));
  }
  let bookingsReconciled = 0;
  for (const booking of bookings) {
    const total = Number(booking.pricingSnapshot?.total ?? 0);
    const ledgerPaid = Math.max(0, paidByBooking.get(String(booking._id)) || 0);
    const paid = Math.min(total, Math.round(ledgerPaid * 100) / 100);
    const balance = Math.max(0, Math.round((total - paid) * 100) / 100);
    const currentPaid = Number(booking.paymentSummary?.paid ?? 0);
    if (Math.abs(currentPaid - paid) > 0.009) {
      await db.collection('bookings').updateOne(
        { _id: booking._id },
        { $set: { paymentSummary: { paid, balance }, branchId: branchForBooking(booking) } },
      );
      booking.paymentSummary = { paid, balance };
      bookingsReconciled++;
    }
  }
  console.log(`Bookings reconciled from payment ledger: ${bookingsReconciled}`);

  const invoices = await db.collection('invoices').find({ companyId }).toArray();
  let invoicesReconciled = 0;
  for (const invoice of invoices) {
    const booking = bookingById.get(String(invoice.bookingId || ''));
    if (!booking) continue;
    const snap = booking.pricingSnapshot || {};
    const total = Number(snap.total ?? invoice.total ?? 0);
    const subtotal = Number(snap.subtotal ?? invoice.subtotal ?? total);
    const tax = Number(snap.tax ?? invoice.tax ?? 0);
    const discount = Number(snap.discount ?? invoice.discount ?? 0);
    const paid = Math.min(total, Number(booking.paymentSummary?.paid ?? 0));
    const balance = Math.max(0, Math.round((total - paid) * 100) / 100);
    const status = total > 0 && paid >= total ? 'Paid' : paid > 0 ? 'Partially Paid' : 'Issued';
    const branchId = branchForBooking(booking);
    const isInterstate = Boolean(snap.isInterstate);
    const cgst = isInterstate ? 0 : Math.round((tax / 2) * 100) / 100;
    const sgst = isInterstate ? 0 : Math.round((tax / 2) * 100) / 100;
    const igst = isInterstate ? tax : 0;
    const changed =
      String(invoice.branchId || '') !== branchId ||
      Math.abs(Number(invoice.total || 0) - total) > 0.009 ||
      Math.abs(Number(invoice.subtotal || 0) - subtotal) > 0.009 ||
      Math.abs(Number(invoice.tax || 0) - tax) > 0.009 ||
      Math.abs(Number(invoice.paid || 0) - paid) > 0.009 ||
      invoice.status !== status;
    if (changed) {
      await db.collection('invoices').updateOne(
        { _id: invoice._id },
        { $set: { branchId, subtotal, discount, tax, total, paid, balance, status, cgst, sgst, igst, isInterstate } },
      );
      invoicesReconciled++;
    }
  }
  console.log(`Invoices reconciled: ${invoicesReconciled}`);

  // ---- 4. Notifications: backfill branch from linked booking/lead when possible
  const notifications = await db.collection('notifications').find({ companyId }).toArray();
  let notificationCount = 0;
  for (const n of notifications) {
    if (n.branchId && validBranchIds.has(String(n.branchId))) continue;
    const data = n.data || {};
    const booking = data.bookingId && bookingById.get(String(data.bookingId));
    const lead = data.leadId && leadById.get(String(data.leadId));
    const branchId = (booking && branchForBooking(booking)) || (lead && lead.branchId) || undefined;
    if (branchId) {
      await db.collection('notifications').updateOne({ _id: n._id }, { $set: { branchId } });
      notificationCount++;
    }
  }
  console.log(`Notifications backfilled: ${notificationCount}`);

  console.log('Branch scope repair complete.');
  await client.close();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
