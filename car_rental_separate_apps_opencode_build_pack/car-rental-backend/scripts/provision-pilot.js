#!/usr/bin/env node
/**
 * Provision or top up one pilot tenant.
 *
 * Idempotent: only inserts missing rows, never overwrites existing data.
 *
 * Usage:
 *   PILOT_COMPANY_ID=comp_pilot \
 *   PILOT_VEHICLES=15 PILOT_DRIVERS=8 PILOT_CUSTOMERS=30 \
 *   node scripts/provision-pilot.js
 *
 * Optional:
 *   PILOT_BRANCH_ID=<id>       use a specific branch
 *   PILOT_DRIVER_PASSWORD=...  default PilotDriver@123
 *   PILOT_CUSTOMER_PASSWORD=... default PilotCustomer@123
 *   PILOT_DRY_RUN=true         report what would be created
 */
require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const COMPANY_ID = String(process.env.PILOT_COMPANY_ID || '').trim();
const DRY_RUN = String(process.env.PILOT_DRY_RUN || '').toLowerCase() === 'true';

const DRIVER_ROLE_PERMS = [
  'bookings.view', 'bookings.edit', 'vehicles.view', 'drivers.view',
  'rides.view', 'rides.manage', 'driver.duty', 'driver.trips',
  'driver.handover', 'inspection.verify', 'notifications.view', 'branches.view',
];
const CUSTOMER_ROLE_PERMS = ['customer.portal'];

function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function companySuffix(companyId) {
  return String(companyId).replace(/[^a-zA-Z0-9]/g, '').slice(-6) || 'pilot';
}

function phoneFor(offset) {
  return `9${String(700000000 + offset).slice(-9)}`;
}

async function ensureRole(db, companyId, name, permissions) {
  const existing = await db.collection('roles').findOne({ companyId, name });
  if (existing) return existing;
  const doc = {
    companyId,
    name,
    description: name === 'Driver' ? 'Driver / Chauffeur operational access' : 'Customer portal access',
    permissions,
    isSystem: true,
    status: 'active',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  if (DRY_RUN) return { _id: new mongoose.Types.ObjectId(), ...doc, dryRun: true };
  const result = await db.collection('roles').insertOne(doc);
  return { _id: result.insertedId, ...doc };
}

async function main() {
  if (!COMPANY_ID) throw new Error('PILOT_COMPANY_ID is required');
  const targetVehicles = clamp(process.env.PILOT_VEHICLES || 15, 10, 20);
  const targetDrivers = clamp(process.env.PILOT_DRIVERS || 8, 5, 10);
  const targetCustomers = clamp(process.env.PILOT_CUSTOMERS || 30, 20, 50);
  const driverPassword = process.env.PILOT_DRIVER_PASSWORD || 'PilotDriver@123';
  const customerPassword = process.env.PILOT_CUSTOMER_PASSWORD || 'PilotCustomer@123';

  await mongoose.connect(MONGODB_URI);
  const db = mongoose.connection.db;

  const tenant = await db.collection('tenants').findOne({ companyId: COMPANY_ID });
  if (!tenant) {
    throw new Error(`Tenant ${COMPANY_ID} not found. Create the tenant first, then run this script.`);
  }

  let branch = process.env.PILOT_BRANCH_ID
    ? await db.collection('branches').findOne({ _id: new mongoose.Types.ObjectId(process.env.PILOT_BRANCH_ID), companyId: COMPANY_ID })
    : await db.collection('branches').findOne({ companyId: COMPANY_ID, status: { $ne: 'deleted' }, active: true });
  if (!branch && !DRY_RUN) {
    const doc = {
      companyId: COMPANY_ID,
      name: 'Pilot Hub',
      code: `PILOT-${companySuffix(COMPANY_ID)}`,
      city: 'Pilot City',
      active: true,
      isDefault: true,
      status: 'active',
      timezone: 'Asia/Kolkata',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const inserted = await db.collection('branches').insertOne(doc);
    branch = { _id: inserted.insertedId, ...doc };
  }
  if (!branch) throw new Error('No active branch found and dry-run did not create one');
  const branchId = String(branch._id);

  const driverRole = await ensureRole(db, COMPANY_ID, 'Driver', DRIVER_ROLE_PERMS);
  const customerRole = await ensureRole(db, COMPANY_ID, 'Customer', CUSTOMER_ROLE_PERMS);

  const driverHash = await bcrypt.hash(driverPassword, 10);
  const customerHash = await bcrypt.hash(customerPassword, 10);
  const now = new Date();
  const suffix = companySuffix(COMPANY_ID);
  const created = { vehicles: 0, drivers: 0, customers: 0, packages: 0 };

  // ---- Vehicles ----
  const vehicleCount = await db.collection('vehicles').countDocuments({ companyId: COMPANY_ID });
  for (let i = vehicleCount; i < targetVehicles; i += 1) {
    const registrationNumber = `PILOT-${suffix}-${String(i + 1).padStart(3, '0')}`;
    const exists = await db.collection('vehicles').findOne({ companyId: COMPANY_ID, registrationNumber });
    if (exists) continue;
    if (!DRY_RUN) {
      await db.collection('vehicles').insertOne({
        companyId: COMPANY_ID,
        branchId,
        registrationNumber,
        assetClass: 'car',
        assetType: 'Sedan',
        ownership: 'owned',
        status: 'Available',
        make: 'Maruti',
        model: 'Ciaz',
        variant: 'Pilot',
        year: 2024,
        color: 'White',
        fuelType: 'Petrol',
        transmission: 'Manual',
        seats: 5,
        pricePerDay: 2800,
        currentKm: 10000 + i * 150,
        featureIds: [],
        documents: [],
        maintenance: [],
        lifecycle: [],
        createdAt: now,
        updatedAt: now,
      });
    }
    created.vehicles += 1;
  }

  // ---- Drivers ----
  const driverCount = await db.collection('drivers').countDocuments({
    companyId: COMPANY_ID,
    status: { $ne: 'deleted' },
  });
  for (let i = driverCount; i < targetDrivers; i += 1) {
    const email = `pilot.driver.${i + 1}.${suffix}@example.com`.toLowerCase();
    const phone = phoneFor(i + 1);
    const existingUser = await db.collection('users').findOne({ companyId: COMPANY_ID, email });
    if (existingUser) continue;
    if (DRY_RUN) {
      created.drivers += 1;
      continue;
    }
    const userId = new mongoose.Types.ObjectId();
    const driverId = new mongoose.Types.ObjectId();
    await db.collection('users').insertOne({
      _id: userId,
      companyId: COMPANY_ID,
      branchIds: [branchId],
      allBranches: false,
      activeBranchId: branchId,
      name: `Pilot Driver ${i + 1}`,
      email,
      phone,
      passwordHash: driverHash,
      status: 'active',
      role: 'DRIVER',
      roleIds: [String(driverRole._id)],
      driverId: String(driverId),
      mustChangePassword: false,
      isTemporaryPassword: false,
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    await db.collection('drivers').insertOne({
      _id: driverId,
      companyId: COMPANY_ID,
      userId: String(userId),
      branchId,
      branchIds: [branchId],
      city: branch.city || 'Pilot City',
      name: `Pilot Driver ${i + 1}`,
      phone,
      email,
      status: 'Available',
      availability: true,
      rating: 4.8,
      licenseNumber: `PILOT-DL-${suffix}-${i + 1}`,
      licenseType: 'LMV',
      licenseExpiry: new Date(Date.now() + 365 * 86400000),
      drivingExperienceYears: 5,
      preferredShift: 'Day Shift',
      maxDutyHours: 10,
      documents: [],
      createdAt: now,
      updatedAt: now,
    });
    created.drivers += 1;
  }

  // ---- Customers ----
  const customerCount = await db.collection('customers').countDocuments({ companyId: COMPANY_ID });
  for (let i = customerCount; i < targetCustomers; i += 1) {
    const email = `pilot.customer.${i + 1}.${suffix}@example.com`.toLowerCase();
    const phone = phoneFor(1000 + i + 1);
    const customerNumber = `PILOT-C-${suffix}-${String(i + 1).padStart(4, '0')}`;
    const exists = await db.collection('customers').findOne({ companyId: COMPANY_ID, customerNumber });
    if (exists) continue;
    if (DRY_RUN) {
      created.customers += 1;
      continue;
    }
    const userId = new mongoose.Types.ObjectId();
    const customerId = new mongoose.Types.ObjectId();
    await db.collection('users').insertOne({
      _id: userId,
      companyId: COMPANY_ID,
      branchIds: [],
      allBranches: true,
      name: `Pilot Customer ${i + 1}`,
      email,
      phone,
      passwordHash: customerHash,
      status: 'active',
      role: 'CUSTOMER',
      roleIds: [String(customerRole._id)],
      customerId: String(customerId),
      mustChangePassword: false,
      isTemporaryPassword: false,
      emailVerified: true,
      dpdpConsentGiven: true,
      dpdpConsentAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await db.collection('customers').insertOne({
      _id: customerId,
      companyId: COMPANY_ID,
      userId: String(userId),
      branchId,
      customerNumber,
      name: `Pilot Customer ${i + 1}`,
      phone,
      email,
      status: 'active',
      tags: ['pilot'],
      referralCode: `PILOT-${suffix}-${i + 1}`,
      dpdpConsentGiven: true,
      dpdpConsentAt: now,
      createdAt: now,
      updatedAt: now,
    });
    created.customers += 1;
  }

  // ---- Package ----
  let pkg = await db.collection('rentalpackages').findOne({ companyId: COMPANY_ID, active: true });
  if (!pkg && !DRY_RUN) {
    const doc = {
      companyId: COMPANY_ID,
      branchId,
      name: `Pilot Package ${suffix}`,
      vehicleCategory: 'Sedan',
      assetClass: 'car',
      rateUnit: 'hour',
      tripType: 'local',
      hours: 8,
      km: 80,
      basePrice: 2500,
      extraKmRate: 12,
      extraHourRate: 150,
      driverAllowance: 500,
      driverPerDay: 500,
      perStopFee: 0,
      routeKmRate: 0,
      securityDeposit: 2000,
      active: true,
      createdAt: now,
      updatedAt: now,
    };
    const inserted = await db.collection('rentalpackages').insertOne(doc);
    pkg = { _id: inserted.insertedId, ...doc };
    created.packages += 1;
  }

  const summary = {
    checkedAt: new Date().toISOString(),
    companyId: COMPANY_ID,
    branchId,
    packageId: pkg?._id ? String(pkg._id) : null,
    dryRun: DRY_RUN,
    targets: { vehicles: targetVehicles, drivers: targetDrivers, customers: targetCustomers },
    created,
    credentials: {
      drivers: { emailPattern: `pilot.driver.*.${suffix}@example.com`, password: driverPassword },
      customers: { emailPattern: `pilot.customer.*.${suffix}@example.com`, password: customerPassword },
    },
  };
  console.log(JSON.stringify(summary, null, 2));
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
