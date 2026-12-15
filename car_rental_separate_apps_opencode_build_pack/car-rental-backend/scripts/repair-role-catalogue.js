require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

/**
 * Idempotent role-catalogue + demo identity repair.
 *
 * - Reconciles the tenant role catalogue with the permissions used by the
 *   Nest guards and the front-end route map.
 * - Assigns branch manager / dispatcher / sales / finance identities.
 * - Attaches the Customer portal role to customer logins.
 * - Provisions first-class platform team logins (SuperAdmin, Support, Partner,
 *   Billing Manager) and scopes support engineers to assigned tenants only.
 *
 * Usage: node scripts/repair-role-catalogue.js [companyId]
 */
const COMPANY_ID = process.argv[2] || process.env.SEED_COMPANY_ID || 'comp_demo_seed01';
const DEMO_PASSWORDS = {
  'branch.manager@demo.local': 'VedaBranch#2026!',
  'rahul.sharma@vedasynk.com': 'VedaPlatform#2026!',
  'priya.v@vedasynk.com': 'VedaSupport#2026!',
  'amit.patel@partner.com': 'VedaPartner#2026!',
  'finance@vedasynk.com': 'VedaBilling#2026!',
};
function demoPassword(email, role) {
  if (DEMO_PASSWORDS[email]) return DEMO_PASSWORDS[email];
  if (role === 'DRIVER') return 'VedaDriver#2026!';
  return `Veda${String(role || 'User').replace(/[^A-Za-z]/g, '')}#2026!`;
}

const ROLES = {
  'Admin': { description: 'Company owner with access to every branch', permissions: ['*'] },
  'Branch Manager': {
    description: 'Single-branch operations: bookings, CRM, fleet, dispatch and staff',
    permissions: [
      'bookings.view', 'bookings.create', 'bookings.edit', 'bookings.confirm', 'bookings.cancel',
      'quotes.view', 'quotes.create', 'customers.view', 'customers.create', 'customers.edit',
      'leads.view', 'leads.create', 'leads.edit', 'leads.assign',
      'vehicles.view', 'vehicles.manage', 'drivers.view', 'drivers.manage', 'drivers.assign',
      'rides.view', 'rides.manage', 'payments.view', 'reports.view',
      'inspection.view', 'inspection.manage', 'inspection.verify', 'kyc.view', 'kyc.verify',
      'vehicle.documents', 'notifications.view', 'branches.view',
    ],
  },
  'Fleet Manager': {
    description: 'Fleet, drivers, dispatch and ride operations',
    permissions: [
      'vehicles.view', 'vehicles.manage', 'drivers.view', 'drivers.manage', 'drivers.assign',
      'rides.view', 'rides.manage', 'bookings.view', 'inspection.view', 'inspection.manage',
      'inspection.verify', 'vehicle.documents', 'driver.payroll', 'notifications.view', 'branches.view',
    ],
  },
  'Booking Agent': {
    description: 'Reservations, quotes and customer booking support',
    permissions: [
      'bookings.view', 'bookings.create', 'bookings.edit', 'bookings.confirm', 'bookings.cancel',
      'quotes.view', 'quotes.create', 'customers.view', 'customers.create',
      'vehicles.view', 'drivers.view', 'inspection.view', 'inspection.manage', 'inspection.verify',
      'kyc.view', 'notifications.view', 'branches.view',
    ],
  },
  'Accountant': {
    description: 'Payments, invoices, refunds and financial reporting',
    permissions: [
      'payments.view', 'payments.manage', 'payments.refund',
      'invoices.view', 'invoices.create', 'invoices.manage', 'finance.manage',
      'reports.view', 'reports.export', 'customers.view', 'bookings.view',
      'driver.payroll', 'notifications.view', 'branches.view',
    ],
  },
  'Driver': {
    description: 'Self-scoped driver portal: assigned trips, duty, handover and profile',
    permissions: [
      'bookings.view', 'bookings.edit', 'vehicles.view', 'drivers.view',
      'rides.view', 'rides.manage', 'driver.duty', 'driver.trips', 'driver.handover',
      'inspection.verify', 'notifications.view', 'branches.view',
    ],
  },
  'Sales Executive': {
    description: 'Sales portal: leads, customers, quotes and fleet availability',
    permissions: [
      'leads.view', 'leads.create', 'leads.edit', 'leads.assign',
      'customers.view', 'customers.create', 'customers.edit',
      'bookings.view', 'bookings.create', 'quotes.view', 'quotes.create',
      'vehicles.view', 'drivers.view', 'rides.view',
      'notifications.view', 'branches.view',
    ],
  },
  'Dispatcher': {
    description: 'Live dispatch, driver assignment and ride execution',
    permissions: [
      'bookings.view', 'bookings.edit', 'drivers.view', 'drivers.assign',
      'rides.view', 'rides.manage', 'vehicles.view', 'inspection.view', 'inspection.verify',
      'notifications.view', 'branches.view',
    ],
  },
  'Billing Manager': {
    description: 'SaaS billing, invoices and financial reporting',
    permissions: [
      'payments.view', 'payments.manage', 'invoices.view', 'invoices.create', 'invoices.manage',
      'reports.view', 'reports.export', 'finance.manage', 'notifications.view', 'branches.view',
    ],
  },
  'Customer': {
    description: 'Customer portal only; no staff shell access',
    permissions: ['customer.portal'],
  },
};

const USER_ROLE_RULES = [
  { match: /^demo@gmail\.com$/i, role: 'Admin' },
  { match: /^sales1@/i, role: 'Sales Executive' },
  { match: /^fleet\.manager@/i, role: 'Fleet Manager' },
  { match: /^booking\.agent@/i, role: 'Booking Agent' },
  { match: /^accountant@/i, role: 'Accountant' },
  { match: /^dispatch@/i, role: 'Dispatcher' },
  { match: /^branch\.manager@/i, role: 'Branch Manager' },
];

async function main() {
  await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental');
  const db = mongoose.connection.db;

  const tenant = await db.collection('tenants').findOne({ companyId: COMPANY_ID });
  if (!tenant) throw new Error(`Tenant ${COMPANY_ID} not found`);

  const roleByName = new Map();
  for (const [name, config] of Object.entries(ROLES)) {
    const existing = await db.collection('roles').findOne({ companyId: COMPANY_ID, name });
    if (existing) {
      await db.collection('roles').updateOne(
        { _id: existing._id },
        { $set: { description: config.description, permissions: config.permissions, isSystem: true, updatedAt: new Date() } },
      );
      roleByName.set(name, String(existing._id));
    } else {
      const created = await db.collection('roles').insertOne({
        companyId: COMPANY_ID,
        name,
        description: config.description,
        permissions: config.permissions,
        isSystem: true,
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      roleByName.set(name, String(created.insertedId));
    }
  }
  console.log(`Role catalogue ensured: ${[...roleByName.keys()].join(', ')}`);

  const branches = await db.collection('branches').find({ companyId: COMPANY_ID }).toArray();
  const primaryBranch = branches[0];

  const branchManagerEmail = 'branch.manager@demo.local';
  const branchManager = await db.collection('users').findOne({ companyId: COMPANY_ID, email: branchManagerEmail });
  if (!branchManager) {
    await db.collection('users').insertOne({
      companyId: COMPANY_ID,
      name: 'Meera Branch Manager',
      email: branchManagerEmail,
      phone: '+91 98765 55555',
      passwordHash: await bcrypt.hash(demoPassword(branchManagerEmail, 'Branch Manager'), 10),
      status: 'active',
      role: 'STAFF',
      roleIds: [roleByName.get('Branch Manager')],
      branchIds: primaryBranch ? [String(primaryBranch._id)] : [],
      allBranches: false,
      activeBranchId: primaryBranch ? String(primaryBranch._id) : 'all',
      mustChangePassword: false,
      isTemporaryPassword: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log(`Created branch manager login: ${branchManagerEmail}`);
  }

  const users = await db.collection('users').find({ companyId: COMPANY_ID }).toArray();
  for (const user of users) {
    if ((user.role || '').toUpperCase() === 'CUSTOMER') {
      const customerRoleId = roleByName.get('Customer');
      if (!(user.roleIds || []).map(String).includes(customerRoleId)) {
        await db.collection('users').updateOne(
          { _id: user._id },
          { $set: { roleIds: [customerRoleId], updatedAt: new Date() } },
        );
      }
      continue;
    }

    const rule = USER_ROLE_RULES.find((item) => item.match.test(user.email || ''));
    if (!rule) continue;
    const roleId = roleByName.get(rule.role);
    if (!roleId) continue;
    const patch = { roleIds: [roleId], updatedAt: new Date() };
    if (rule.role === 'Admin') {
      patch.role = 'TENANT_ADMIN';
      patch.allBranches = true;
    }
    if (rule.role === 'Branch Manager') {
      patch.role = 'STAFF';
      patch.branchIds = primaryBranch ? [String(primaryBranch._id)] : [];
      patch.allBranches = false;
      patch.activeBranchId = primaryBranch ? String(primaryBranch._id) : 'all';
    }
    await db.collection('users').updateOne({ _id: user._id }, { $set: patch });
  }

  // ---- Driver portal logins for existing driver records ----
  const driverRoleId = roleByName.get('Driver');
  const drivers = await db.collection('drivers').find({ companyId: COMPANY_ID }).toArray();
  for (const driver of drivers) {
    const email = (driver.email || `${String(driver.phone || '').replace(/\D/g, '').slice(-10)}@driver.local`).toLowerCase();
    const existing = await db.collection('users').findOne({ companyId: COMPANY_ID, email });
    if (existing) continue;
    await db.collection('users').insertOne({
      companyId: COMPANY_ID,
      name: driver.name,
      email,
      phone: driver.phone || '0000000000',
      passwordHash: await bcrypt.hash(demoPassword(email, 'DRIVER'), 10),
      status: 'active',
      role: 'DRIVER',
      roleIds: [driverRoleId],
      branchIds: driver.branchIds || [],
      allBranches: false,
      activeBranchId: driver.branchIds?.[0] || 'all',
      mustChangePassword: false,
      isTemporaryPassword: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log(`Provisioned driver login: ${email}`);
  }

  // ---- Platform team logins ----
  const platformTeam = await db.collection('superadminteams').find({}).toArray();
  const tenantIds = [String(tenant._id), tenant.companyId];
  for (const member of platformTeam) {
    const role = member.role || 'SALES_PARTNER';
    const patch = {
      companyId: 'platform_global',
      name: member.name,
      email: String(member.email).toLowerCase(),
      phone: member.phone || '0000000000',
      status: 'active',
      role,
      roleIds: [],
      branchIds: [],
      allBranches: true,
      activeBranchId: 'all',
      isPlatformSuperAdmin: role === 'SUPERADMIN',
      mustChangePassword: false,
      isTemporaryPassword: false,
      updatedAt: new Date(),
    };
    const existing = await db.collection('users').findOne({ companyId: 'platform_global', email: patch.email });
    if (!existing) {
      await db.collection('users').insertOne({ ...patch, passwordHash: await bcrypt.hash(demoPassword(patch.email, role), 10), createdAt: new Date() });
      console.log(`Provisioned platform login: ${patch.email} (${role})`);
    } else {
      await db.collection('users').updateOne({ _id: existing._id }, { $set: patch });
    }

    if (role === 'SUPPORT_ENGINEER') {
      await db.collection('superadminteams').updateOne(
        { _id: member._id },
        { $set: { assignedTenantIds: tenantIds, updatedAt: new Date() } },
      );
    }
  }

  const billingEmail = 'finance@vedasynk.com';
  let billingTeam = await db.collection('superadminteams').findOne({ email: billingEmail });
  if (!billingTeam) {
    const created = await db.collection('superadminteams').insertOne({
      name: 'Neha Finance',
      email: billingEmail,
      phone: '+91 98765 44444',
      role: 'BILLING_MANAGER',
      promoCode: 'FINANCE10',
      commissionType: 'percentage',
      commissionValue: 0,
      status: 'active',
      assignedTenantIds: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    billingTeam = { _id: created.insertedId };
  }
  const billingUser = await db.collection('users').findOne({ companyId: 'platform_global', email: billingEmail });
  const billingPatch = {
    companyId: 'platform_global',
    name: 'Neha Finance',
    email: billingEmail,
    phone: '+91 98765 44444',
    status: 'active',
    role: 'BILLING_MANAGER',
    roleIds: [],
    branchIds: [],
    allBranches: true,
    activeBranchId: 'all',
    isPlatformSuperAdmin: false,
    mustChangePassword: false,
    isTemporaryPassword: false,
    updatedAt: new Date(),
  };
  if (!billingUser) {
    await db.collection('users').insertOne({ ...billingPatch, passwordHash: await bcrypt.hash(demoPassword(billingEmail, 'BILLING_MANAGER'), 10), createdAt: new Date() });
    console.log(`Provisioned platform login: ${billingEmail} (BILLING_MANAGER)`);
  } else {
    await db.collection('users').updateOne({ _id: billingUser._id }, { $set: billingPatch });
  }

  // One real demo-tenant support ticket so assigned support can exercise the desk.
  const demoSubject = 'Demo tenant onboarding support';
  const existingTicket = await db.collection('supporttickets').findOne({
    companyId: tenant.companyId,
    subject: demoSubject,
  });
  if (!existingTicket) {
    await db.collection('supporttickets').insertOne({
      ticketId: 'TK-DEMO-1001',
      tenantId: tenant.companyId,
      companyId: tenant.companyId,
      tenantName: tenant.name,
      adminEmail: tenant.adminEmail,
      subject: demoSubject,
      description: 'Verify assigned-tenant support scope and tenant isolation.',
      category: 'General',
      priority: 'MEDIUM',
      status: 'open',
      assignedTo: 'Priya Verma',
      comments: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    console.log('Created demo-tenant support ticket TK-DEMO-1001');
  }

  // Keep workspacememberships in sync with the repaired user roleIds/branches;
  // auth resolves active workspace permissions from memberships when present.
  const tenantUsers = await db.collection('users').find({ companyId: COMPANY_ID }).toArray();
  for (const u of tenantUsers) {
    await db.collection('workspacememberships').updateOne(
      { userId: String(u._id), companyId: u.companyId },
      {
        $set: {
          roleIds: (u.roleIds || []).map(String),
          branchIds: (u.branchIds || []).map(String),
          allBranches: Boolean(u.allBranches),
          isOwner: String(u.role || '').toUpperCase() === 'TENANT_ADMIN',
          status: u.status === 'active' ? 'active' : 'disabled',
          updatedAt: new Date(),
        },
        $setOnInsert: {
          accountId: u.accountId ? String(u.accountId) : undefined,
          branchRoleIds: {},
          createdAt: u.createdAt || new Date(),
        },
      },
      { upsert: true },
    );
  }

  console.log(`Done. company=${COMPANY_ID} tenants=${tenant.companyId} branches=${branches.length} memberships=${tenantUsers.length}`);
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error('Role catalogue repair failed:', error);
  process.exit(1);
});



