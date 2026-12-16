#!/usr/bin/env node
/**
 * Remove accumulated automated-test artifacts from the seeded demo workspace
 * so the visible demo lists stay clean. Only touches `comp_demo_seed01` and
 * preserves the original seeded customers, drivers, hubs and vehicles.
 *
 * Usage:
 *   node scripts/cleanup-demo-test-artifacts.js           # dry-run
 *   node scripts/cleanup-demo-test-artifacts.js --apply   # delete
 */
require('dotenv').config();
const mongoose = require('mongoose');

const APPLY = process.argv.includes('--apply');
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const COMPANY_ID = 'comp_demo_seed01';

const BASE_CUSTOMERS = new Set([
  'Karthik Iyer',
  'Priya Sharma',
  'Vikram Malhotra',
  'Ananya Roy',
  'Rajesh Khanna',
  'Neha Gupta',
  'Aditya Varma',
  'Sneha Patil',
  'Rohan Deshmukh',
  'Pooja Mehta',
  'InfoTech Global Pvt Ltd',
  'CyberCity Ventures LLC',
  'Zenith Logistics LLP',
  'Deccan Pharma Solutions',
  'Karnataka Tech Hub',
  'BlueSky Aviation Academy',
  'Quantum Consulting Partners',
  'Nova Fintech Labs',
  'Paramount Media House',
  'Sunrise Agro Enterprises',
  'Srikanth',
]);
const BASE_DRIVER_EMAILS = new Set(
  Array.from({ length: 8 }, (_, i) => `driver${i + 1}@demo.local`),
);
const BASE_BRANCHES = new Set([
  'HSR Hub',
  'Koramangala Hub',
  'Hyderabad Central Hub',
  'RGIA Airport Hub',
]);
// The original demo fleet was seeded on 2026-11-19. Everything created in
// later test runs is removed from the visible fleet.
const VEHICLE_SEED_CUTOFF = new Date('2026-11-20T00:00:00.000Z');
const TEST_LEAD_NAME = /^(E2E\b|N1\b|N2\b|Outbox\b|Live Browser\b|Live Retest\b|Live E2E\b|Debug\b|Demo\b|Public\b|Assignment\b|Relay\b|Test\b)/i;
const TEST_ISOLATION_TENANT_RE = /^comp_(?:(?:p6|n2)-)?isolation-/i;
const KEEP_TENANT_COMPANY_IDS = new Set([
  'comp_demo_seed01',
  'comp_srikanth_mtvfvgs8',
  'platform_global',
]);

async function main() {
  await mongoose.connect(MONGODB_URI);
  const db = mongoose.connection.db;

  const customers = await db
    .collection('customers')
    .find({ companyId: COMPANY_ID })
    .project({ _id: 1, name: 1, email: 1, phone: 1 })
    .toArray();
  const staleCustomers = customers.filter((c) => !BASE_CUSTOMERS.has(String(c.name || '').trim()));
  const staleCustomerIds = staleCustomers.map((c) => c._id);
  const staleCustomerEmails = staleCustomers.map((c) => String(c.email || '').toLowerCase()).filter(Boolean);
  const staleCustomerPhones = staleCustomers.map((c) => String(c.phone || '')).filter(Boolean);

  const drivers = await db
    .collection('drivers')
    .find({ companyId: COMPANY_ID })
    .project({ _id: 1, name: 1, email: 1, userId: 1 })
    .toArray();
  const staleDrivers = drivers.filter(
    (d) => !BASE_DRIVER_EMAILS.has(String(d.email || '').toLowerCase()),
  );
  const staleDriverIds = staleDrivers.map((d) => d._id);
  const staleDriverUserIds = staleDrivers.map((d) => String(d.userId || '')).filter(Boolean);

  const branches = await db
    .collection('branches')
    .find({ companyId: COMPANY_ID })
    .project({ _id: 1, name: 1 })
    .toArray();
  const staleBranches = branches.filter((b) => !BASE_BRANCHES.has(String(b.name || '').trim()));
  const staleBranchIds = staleBranches.map((b) => b._id);

  const vehicles = await db
    .collection('vehicles')
    .find({ companyId: COMPANY_ID })
    .project({ _id: 1, registrationNumber: 1, createdAt: 1 })
    .toArray();
  const staleVehicles = vehicles.filter(
    (v) => !(v.createdAt instanceof Date) || v.createdAt >= VEHICLE_SEED_CUTOFF,
  );
  const staleVehicleIds = staleVehicles.map((v) => v._id);

  const leads = await db
    .collection('leads')
    .find({ companyId: COMPANY_ID })
    .project({ _id: 1, name: 1 })
    .toArray();
  const staleLeads = leads.filter((l) => TEST_LEAD_NAME.test(String(l.name || '').trim()));
  const staleLeadIds = staleLeads.map((l) => l._id);

  const tenants = await db
    .collection('tenants')
    .find({})
    .project({ _id: 1, name: 1, companyId: 1, adminEmail: 1 })
    .toArray();
  const staleTenants = tenants.filter((t) => !KEEP_TENANT_COMPANY_IDS.has(String(t.companyId || '')));
  const staleTenantCompanyIds = staleTenants.map((t) => String(t.companyId));
  const staleTenantEmails = staleTenants
    .map((t) => String(t.adminEmail || '').toLowerCase())
    .filter(Boolean);

  const staleTestStaff = await db
    .collection('users')
    .find({ companyId: COMPANY_ID, email: /^e2e\.role\.sync\./i })
    .project({ _id: 1 })
    .toArray();
  const staleTestStaffIds = staleTestStaff.map((u) => String(u._id));
  const staleTestRoles = await db
    .collection('roles')
    .find({ companyId: COMPANY_ID, $or: [{ name: /^E2E Role Sync/i }, { name: /Probe Role$/i, status: 'deleted' }] })
    .project({ _id: 1 })
    .toArray();
  const staleTestRoleIds = staleTestRoles.map((r) => r._id);

  // Automated-test inspection templates (e.g. E2E Checklist / E2E Core …).
  const staleTestTemplates = await db
    .collection('inspectiontemplates')
    .find({ companyId: COMPANY_ID, name: /^E2E /i })
    .project({ _id: 1 })
    .toArray();
  const staleTestTemplateIds = staleTestTemplates.map((t) => t._id);

  // Automated rotation tests create temporary tenant API keys. Previous
  // failed runs could leave active keys behind; remove them from the demo DB.
  const staleTestApiKeys = await db
    .collection('tenant-api-keys')
    .find({ companyId: COMPANY_ID, name: /^E2E Rotation /i })
    .project({ _id: 1 })
    .toArray();
  const staleTestApiKeyIds = staleTestApiKeys.map((k) => k._id);

  // Temporary isolation/test tenants are deleted during tests, but the
  // SuperAdmin deletion intentionally retains (and redacts) their audit rows.
  // Those redactions break content hashes for throwaway test tenants, so
  // remove audit rows that belong only to temporary test companies.
  const staleTestAuditFilter = {
    $or: [
      ...(staleTenantCompanyIds.length ? [{ companyId: { $in: staleTenantCompanyIds } }] : []),
      { companyId: { $regex: TEST_ISOLATION_TENANT_RE } },
    ],
  };
  const staleTestAuditCount = await db.collection('auditlogs').countDocuments(staleTestAuditFilter);
  const staleTestAuditLockCount = await db
    .collection('audit_write_locks')
    .countDocuments(staleTestAuditFilter);

  // Bookings store customerId/vehicleId/driverId as strings; match both the
  // ObjectId and string forms so completed lifecycle bookings are caught too.
  const mixedIds = (ids) => ids.flatMap((id) => [id, String(id)]);
  const staleCustomerRefsForBookings = mixedIds(staleCustomerIds);
  const staleVehicleRefsForBookings = mixedIds(staleVehicleIds);
  const staleDriverRefsForBookings = mixedIds(staleDriverIds);
  const bookingOr = [];
  if (staleCustomerRefsForBookings.length) bookingOr.push({ customerId: { $in: staleCustomerRefsForBookings } });
  if (staleVehicleRefsForBookings.length) bookingOr.push({ vehicleId: { $in: staleVehicleRefsForBookings } });
  if (staleDriverRefsForBookings.length) bookingOr.push({ driverId: { $in: staleDriverRefsForBookings } });
  bookingOr.push({ 'cancellation.reason': /^(E2E |e2e |api probe cleanup)/ });
  const staleBookings = await db
    .collection('bookings')
    .find({ companyId: COMPANY_ID, $or: bookingOr })
    .project({ _id: 1 })
    .toArray();
  const staleBookingIds = staleBookings.map((b) => b._id);
  const staleBookingRefs = [...staleBookingIds, ...staleBookings.map((b) => String(b._id))];
  const stalePaymentRows = await db
    .collection('payments')
    .find({ companyId: COMPANY_ID, bookingId: { $in: staleBookingRefs } })
    .project({ _id: 1 })
    .toArray();
  const stalePaymentRefs = stalePaymentRows.flatMap((p) => [p._id, String(p._id)]);
  const stalePaymentCount = stalePaymentRows.length;
  const staleInvoiceCount = await db
    .collection('invoices')
    .countDocuments({ companyId: COMPANY_ID, bookingId: { $in: staleBookingRefs } });
  const staleInspectionCount = await db
    .collection('inspections')
    .countDocuments({ companyId: COMPANY_ID, bookingId: { $in: staleBookingRefs } });
  const staleRefundCount = await db
    .collection('refundrequests')
    .countDocuments({
      companyId: COMPANY_ID,
      $or: [
        { bookingId: { $in: staleBookingRefs } },
        ...(stalePaymentRefs.length ? [{ paymentId: { $in: stalePaymentRefs } }] : []),
      ],
    });
  const staleCreditNoteCount = await db
    .collection('creditnotes')
    .countDocuments({ companyId: COMPANY_ID, bookingId: { $in: staleBookingRefs } });

  const plan = {
    customers: staleCustomers.length,
    drivers: staleDrivers.length,
    branches: staleBranches.length,
    vehicles: staleVehicles.length,
    leads: staleLeads.length,
    testTenants: staleTenants.length,
    testStaff: staleTestStaff.length,
    testRoles: staleTestRoles.length,
    testTemplates: staleTestTemplates.length,
    testApiKeys: staleTestApiKeys.length,
    testAuditLogs: staleTestAuditCount,
    testAuditLocks: staleTestAuditLockCount,
    testBookings: staleBookings.length,
    testPayments: stalePaymentCount,
    testInvoices: staleInvoiceCount,
    testInspections: staleInspectionCount,
    testRefunds: staleRefundCount,
    testCreditNotes: staleCreditNoteCount,
  };
  console.log(`Demo artifact cleanup (${APPLY ? 'APPLY' : 'dry-run'}) for ${COMPANY_ID}`);
  console.log(JSON.stringify(plan));

  if (!APPLY) {
    console.log(
      JSON.stringify({
        sampleCustomers: staleCustomers.slice(0, 8).map((c) => c.name),
        sampleDrivers: staleDrivers.slice(0, 8).map((d) => d.name),
        sampleBranches: staleBranches.slice(0, 8).map((b) => b.name),
        sampleVehicles: staleVehicles.slice(0, 8).map((v) => v.registrationNumber),
        sampleLeads: staleLeads.slice(0, 8).map((l) => l.name),
        sampleTestTenants: staleTenants.slice(0, 8).map((t) => t.name),
      }, null, 2),
    );
    await mongoose.disconnect();
    return;
  }

  if (staleCustomerIds.length) {
    await db.collection('customers').deleteMany({ _id: { $in: staleCustomerIds } });
    const userOr = [];
    if (staleCustomerEmails.length) userOr.push({ email: { $in: staleCustomerEmails } });
    if (staleCustomerPhones.length) userOr.push({ phone: { $in: staleCustomerPhones } });
    if (userOr.length) {
      await db.collection('users').deleteMany({
        companyId: COMPANY_ID,
        role: 'CUSTOMER',
        $or: userOr,
      });
    }
  }
  if (staleDriverIds.length) {
    await db.collection('drivers').deleteMany({ _id: { $in: staleDriverIds } });
    const userOr = [{ driverId: { $in: staleDriverIds.map(String) } }];
    if (staleDriverUserIds.length) userOr.push({ _id: { $in: staleDriverUserIds } });
    for (const d of staleDrivers) {
      if (d.email) userOr.push({ email: String(d.email).toLowerCase() });
    }
    await db.collection('users').deleteMany({
      companyId: COMPANY_ID,
      role: 'DRIVER',
      $or: userOr,
    });
  }
  if (staleBranchIds.length) {
    await db.collection('branches').deleteMany({ _id: { $in: staleBranchIds } });
  }
  if (staleVehicleIds.length) {
    await db.collection('vehicles').deleteMany({ _id: { $in: staleVehicleIds } });
    await db.collection('availability_slots').deleteMany({
      companyId: COMPANY_ID,
      assetId: { $in: staleVehicleIds.map(String) },
    });
  }
  if (staleLeadIds.length) {
    await db.collection('leads').deleteMany({ _id: { $in: staleLeadIds } });
  }
  if (staleTenantCompanyIds.length) {
    await db.collection('tenants').deleteMany({ companyId: { $in: staleTenantCompanyIds } });
    await db.collection('users').deleteMany({ companyId: { $in: staleTenantCompanyIds } });
    await db.collection('roles').deleteMany({ companyId: { $in: staleTenantCompanyIds } });
    await db.collection('workspacememberships').deleteMany({ companyId: { $in: staleTenantCompanyIds } });
    if (staleTenantEmails.length) {
      await db.collection('workspaces').deleteMany({ ownerEmail: { $in: staleTenantEmails } }).catch(() => undefined);
    }
  }

  if (staleTestStaffIds.length) {
    await db.collection('users').deleteMany({ _id: { $in: staleTestStaff.map((u) => u._id) } });
    await db.collection('workspacememberships').deleteMany({ userId: { $in: staleTestStaffIds } });
  }
  if (staleTestRoleIds.length) {
    await db.collection('roles').deleteMany({ _id: { $in: staleTestRoleIds } });
  }
  if (staleTestTemplateIds.length) {
    await db.collection('inspectiontemplates').deleteMany({ _id: { $in: staleTestTemplateIds } });
  }
  if (staleTestApiKeyIds.length) {
    await db.collection('tenant-api-keys').deleteMany({ _id: { $in: staleTestApiKeyIds } });
  }
  if (staleTestAuditCount > 0) {
    await db.collection('auditlogs').deleteMany(staleTestAuditFilter);
  }
  if (staleTestAuditLockCount > 0) {
    await db.collection('audit_write_locks').deleteMany(staleTestAuditFilter);
  }
  if (staleBookingIds.length) {
    await db.collection('payments').deleteMany({
      companyId: COMPANY_ID,
      bookingId: { $in: staleBookingRefs },
    });
    await db.collection('invoices').deleteMany({
      companyId: COMPANY_ID,
      bookingId: { $in: staleBookingRefs },
    });
    await db.collection('refundrequests').deleteMany({
      companyId: COMPANY_ID,
      $or: [
        { bookingId: { $in: staleBookingRefs } },
        ...(stalePaymentRefs.length ? [{ paymentId: { $in: stalePaymentRefs } }] : []),
      ],
    });
    await db.collection('creditnotes').deleteMany({
      companyId: COMPANY_ID,
      bookingId: { $in: staleBookingRefs },
    });
    await db.collection('deposittransactions').deleteMany({
      companyId: COMPANY_ID,
      bookingId: { $in: staleBookingRefs },
    });
    await db.collection('esignenvelopes').deleteMany({
      companyId: COMPANY_ID,
      bookingId: { $in: staleBookingRefs },
    });
    await db.collection('inspections').deleteMany({
      companyId: COMPANY_ID,
      bookingId: { $in: staleBookingRefs },
    });
    await db.collection('rides').deleteMany({
      companyId: COMPANY_ID,
      bookingId: { $in: staleBookingIds.map(String) },
    });
    await db.collection('availability_slots').deleteMany({
      companyId: COMPANY_ID,
      bookingId: { $in: staleBookingIds.map(String) },
    });
    await db.collection('bookings').deleteMany({ _id: { $in: staleBookingIds } });
  }

  console.log(`Removed ${plan.customers} test customer(s), ${plan.drivers} test driver(s), ${plan.branches} test branch(es), ${plan.vehicles} test vehicle(s), ${plan.leads} test lead(s), ${plan.testTenants} test tenant(s), ${plan.testStaff} test staff, ${plan.testRoles} test role(s), ${plan.testTemplates} test template(s), ${plan.testApiKeys} test API key(s), ${plan.testAuditLogs} test audit entr${plan.testAuditLogs === 1 ? 'y' : 'ies'}, ${plan.testAuditLocks} test audit lock(s), ${plan.testBookings} test booking(s), ${plan.testPayments} test payment(s), ${plan.testInvoices} test invoice(s), ${plan.testInspections} test inspection(s), ${plan.testRefunds} test refund(s), ${plan.testCreditNotes} test credit note(s).`);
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
