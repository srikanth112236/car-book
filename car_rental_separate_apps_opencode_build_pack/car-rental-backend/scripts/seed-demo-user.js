/**
 * Seed Complete Synchronized Dataset for demo@gmail.com (Company: comp_demo_seed01)
 *
 * Ensures all pages & modules (Vehicles, Drivers, Bookings, Rides, Customers, Leads,
 * Quotes, Packages, Invoices, Payments, Discounts, Offers, Rewards, Referrals, CaaS Subscriptions)
 * have rich, interconnected, perfectly synchronized data for the demo owner
 * account. The default local password is VedaOwner#2026! and is overridable
 * with DEMO_ADMIN_PASSWORD.
 */

const fs = require('fs');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

let MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
if (fs.existsSync('.env')) {
  const envContent = fs.readFileSync('.env', 'utf8');
  const found = envContent.split('\n').map(l => l.trim()).find(l => l.startsWith('MONGODB_URI='));
  if (found) MONGODB_URI = found.slice(12).trim();
}

const TARGET_COMPANY_ID = 'comp_demo_seed01';
const ADMIN_EMAIL = 'demo@gmail.com';
const ADMIN_PASSWORD = process.env.DEMO_ADMIN_PASSWORD || 'VedaOwner#2026!';

const CAR_IMAGES = {
  SUV: 'https://images.unsplash.com/photo-1549399542-7e3f8b79c341?auto=format&fit=crop&w=800&q=80',
  SEDAN: 'https://images.unsplash.com/photo-1552519507-da3b142c6e3d?auto=format&fit=crop&w=800&q=80',
  WHITE_EXEC: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=800&q=80',
  BLACK_SPORTS: 'https://images.unsplash.com/photo-1617814076367-b759c7d7e738?auto=format&fit=crop&w=800&q=80',
  HATCHBACK: 'https://images.unsplash.com/photo-1541899481282-d53bffe3c35d?auto=format&fit=crop&w=800&q=80',
  LUXURY: 'https://images.unsplash.com/photo-1563720223185-11003d516935?auto=format&fit=crop&w=800&q=80',
};

async function seedDemoTenant() {
  console.log(`\n=============================================================`);
  console.log(`🚀 STARTING MASTER DEMO SEEDER FOR: [${ADMIN_EMAIL}] (${TARGET_COMPANY_ID})`);
  console.log(`=============================================================\n`);

  await mongoose.connect(MONGODB_URI);
  const db = mongoose.connection.db;
  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 10);
  const now = new Date();

  // 1. TENANT & TENANT ADMIN
  console.log('1. Setting up Tenant & Tenant Admin account (demo@gmail.com)...');
  
  let adminUser = await db.collection('users').findOne({ email: ADMIN_EMAIL });
  const adminUserId = adminUser ? adminUser._id : new mongoose.Types.ObjectId();

  await db.collection('users').updateOne(
    { email: ADMIN_EMAIL },
    {
      $set: {
        companyId: TARGET_COMPANY_ID,
        branchIds: [],
        allBranches: true,
        name: 'Demo Admin',
        email: ADMIN_EMAIL,
        phone: '+91 98765 00001',
        passwordHash,
        status: 'active',
        role: 'TENANT_ADMIN',
        roleIds: [],
        tokenVersion: 1,
        activeBranchId: 'all',
        mustChangePassword: false,
        isTemporaryPassword: false,
        dpdpConsentGiven: true,
        dpdpConsentAt: now,
        failedLoginAttempts: 0,
        isLocked: false,
        updatedAt: now,
      },
      $setOnInsert: { _id: adminUserId, createdAt: now },
    },
    { upsert: true }
  );

  const goldPlan = await db.collection('saasplans').findOne({ code: 'gold_multi' });

  await db.collection('tenants').updateOne(
    { companyId: TARGET_COMPANY_ID },
    {
      $set: {
        name: 'Demo City Rentals & Mobility',
        slug: 'demo-city-rentals',
        companyId: TARGET_COMPANY_ID,
        adminEmail: ADMIN_EMAIL,
        adminUserId: String(adminUserId),
        status: 'active',
        locationAccessMode: 'multi',
        locationLimit: 10,
        trialFeePaid: true,
        onboardingCompleted: true,
        ...(goldPlan ? { currentPlanId: String(goldPlan._id) } : {}),
        featureOverrides: { rewards: true, referrals: true },
        updatedAt: now,
      },
      $setOnInsert: { _id: new mongoose.Types.ObjectId(), createdAt: now },
    },
    { upsert: true }
  );

  // Entitlements come from the assigned plan plus explicit tenant overrides.
  // Legacy feature-flag rows must not be a parallel source of truth.
  await db.collection('featureflags').deleteMany({ companyId: TARGET_COMPANY_ID });

  // 2. COMPANY SETTINGS
  console.log('2. Configuring Company Settings...');
  await db.collection('companysettings').updateOne(
    { companyId: TARGET_COMPANY_ID },
    {
      $set: {
        companyId: TARGET_COMPANY_ID,
        companyName: 'Demo City Rentals & Mobility Services',
        taxId: '36AAACD1234E1Z9',
        taxRate: 18,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        address: 'HSR Layout Sector 1, Outer Ring Road, Bengaluru, Karnataka 560102',
        contactEmail: ADMIN_EMAIL,
        contactPhone: '+91 98765 00001',
        bookingRules: { minAdvanceHours: 2, maxAdvanceDays: 90, cancellationCutoffHours: 6, allowInstantBooking: true },
        cancellationPolicy: { freeCancellationHours: 12, lateCancellationFeePercent: 25, noShowFeePercent: 100 },
        rewardRules: { pointsPer100Spent: 10, pointValueInINR: 0.5, maxRedemptionPercent: 30 },
        referralRules: { referrerPoints: 100, refereePoints: 50, minBookingAmount: 1500 },
        updatedAt: now,
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true }
  );

  // 3. BRANCHES (upsert by name: never delete IDs that users already reference)
  console.log('3. Setting up Branches...');
  const branchDefs = [
    { name: 'HSR Hub', code: 'HSR', city: 'Bengaluru', address: 'Sector 1, HSR Layout, Bengaluru 560102', phone: '+91 98765 10001', isDefault: true },
    { name: 'Koramangala Hub', code: 'KRM', city: 'Bengaluru', address: '80 Feet Road, Koramangala 4th Block, Bengaluru 560034', phone: '+91 98765 10002', isDefault: false },
    { name: 'Hyderabad Central Hub', code: 'HYD', city: 'Hyderabad', address: 'Mindspace Circle, Hitec City, Hyderabad 500081', phone: '+91 98765 10003', isDefault: false },
    { name: 'RGIA Airport Hub', code: 'RGIA', city: 'Hyderabad', address: 'Arrivals Terminal 1 Island, RGIA Shamshabad, Hyderabad 500409', phone: '+91 98765 10004', isDefault: false },
  ];

  const branchIds = [];
  for (const b of branchDefs) {
    let existing = await db.collection('branches').findOne({ companyId: TARGET_COMPANY_ID, name: b.name });
    if (existing) {
      await db.collection('branches').updateOne(
        { _id: existing._id },
        { $set: { ...b, active: true, status: 'active', timezone: 'Asia/Kolkata', updatedAt: now } },
      );
      branchIds.push(String(existing._id));
    } else {
      const res = await db.collection('branches').insertOne({
        _id: new mongoose.Types.ObjectId(),
        companyId: TARGET_COMPANY_ID,
        ...b,
        active: true,
        status: 'active',
        timezone: 'Asia/Kolkata',
        createdAt: now,
        updatedAt: now,
      });
      branchIds.push(String(res.insertedId));
    }
  }
  const defaultBranchId = branchIds[0];

  // 4. ROLES & STAFF
  console.log('4. Setting up Roles & Staff Members...');
  await db.collection('roles').deleteMany({ companyId: TARGET_COMPANY_ID });
  // Mirrors backend `SYSTEM_ROLE_DEFINITIONS` (12 canonical tenant system roles)
  // so a freshly seeded workspace is in sync with GET /marketplace/access-sync
  // and the continuous quality gate passes against a clean database.
  const seedMarketplaceAdmin = [
    'bookings.view', 'bookings.edit', 'vehicles.view', 'customers.view',
    'marketplace.listings.view', 'marketplace.listings.manage', 'marketplace.settlements.view',
    'marketplace.disputes.view', 'marketplace.disputes.manage', 'marketplace.pools.view',
    'marketplace.pools.manage', 'marketplace.oneway.manage', 'inspection.view', 'reports.view',
    'notifications.view', 'branches.view',
  ];
  const seedMarketplaceStaff = [
    'bookings.view', 'bookings.edit', 'vehicles.view',
    'marketplace.listings.view', 'marketplace.listings.manage', 'marketplace.oneway.manage',
    'inspection.view', 'inspection.manage', 'notifications.view', 'branches.view',
  ];
  const roleDefs = [
    { name: 'Admin', description: 'Full access', permissions: ['*'], isSystem: true },
    { name: 'Vendor Admin', description: 'Marketplace seller owner: listings, bookings, payouts and disputes', permissions: seedMarketplaceAdmin, isSystem: true },
    { name: 'Vendor Staff', description: 'Marketplace seller operations: bookings and handover', permissions: seedMarketplaceStaff, isSystem: true },
    { name: 'Customer', description: 'Customer portal and subscription access', permissions: ['customer.portal'], isSystem: true },
    {
      name: 'Driver',
      description: 'Driver / Chauffeur operational access',
      permissions: [
        'bookings.view', 'bookings.edit', 'vehicles.view', 'drivers.view', 'rides.view', 'rides.manage',
        'driver.duty', 'driver.trips', 'driver.handover', 'inspection.verify', 'notifications.view', 'branches.view',
      ],
      isSystem: true,
    },
    {
      name: 'Branch Manager',
      description: 'Single-branch operations: bookings, CRM, fleet, dispatch and staff',
      permissions: [
        'vehicles.view', 'vehicles.manage', 'bookings.view', 'bookings.create', 'bookings.edit', 'bookings.confirm',
        'bookings.cancel', 'quotes.view', 'quotes.create', 'drivers.view', 'drivers.manage', 'drivers.assign',
        'rides.view', 'rides.manage', 'customers.view', 'customers.create', 'customers.edit', 'leads.view',
        'leads.create', 'leads.edit', 'leads.assign', 'payments.view', 'reports.view', 'notifications.view',
        'branches.view', 'inspection.view', 'inspection.manage', 'inspection.verify', 'kyc.view', 'kyc.verify',
        'vehicle.documents',
      ],
      isSystem: true,
    },
    {
      name: 'Fleet Manager',
      description: 'Fleet, drivers, dispatch and ride operations',
      permissions: [
        'vehicles.view', 'vehicles.manage', 'drivers.view', 'drivers.manage', 'drivers.assign', 'rides.view',
        'rides.manage', 'bookings.view', 'notifications.view', 'branches.view', 'inspection.view',
        'inspection.manage', 'inspection.verify', 'vehicle.documents', 'driver.payroll',
      ],
      isSystem: true,
    },
    {
      name: 'Booking Agent',
      description: 'Reservations, quotes and customer booking support',
      permissions: [
        'bookings.view', 'bookings.create', 'bookings.edit', 'bookings.confirm', 'bookings.cancel', 'quotes.view',
        'quotes.create', 'customers.view', 'customers.create', 'vehicles.view', 'drivers.view', 'notifications.view',
        'branches.view', 'inspection.view', 'inspection.manage', 'inspection.verify', 'kyc.view',
      ],
      isSystem: true,
    },
    {
      name: 'Dispatcher',
      description: 'Live dispatch, driver assignment and ride execution',
      permissions: [
        'bookings.view', 'bookings.edit', 'drivers.view', 'drivers.assign', 'rides.view', 'rides.manage',
        'vehicles.view', 'notifications.view', 'branches.view', 'inspection.view', 'inspection.verify',
      ],
      isSystem: true,
    },
    {
      name: 'Accountant',
      description: 'Payments, invoices, refunds and financial reporting',
      permissions: [
        'payments.view', 'payments.manage', 'payments.refund', 'invoices.view', 'invoices.create', 'invoices.manage',
        'reports.view', 'reports.export', 'finance.manage', 'customers.view', 'bookings.view', 'notifications.view',
        'branches.view', 'driver.payroll',
      ],
      isSystem: true,
    },
    {
      name: 'Sales Executive',
      description: 'Sales representative portal: leads, customers, quotes and fleet availability',
      permissions: [
        'leads.view', 'leads.create', 'leads.edit', 'leads.assign', 'customers.view', 'customers.create',
        'customers.edit', 'bookings.view', 'bookings.create', 'quotes.view', 'quotes.create', 'vehicles.view',
        'drivers.view', 'rides.view', 'notifications.view', 'branches.view',
      ],
      isSystem: true,
    },
    {
      name: 'Finance Manager',
      description: 'SaaS billing, invoices and financial reporting',
      permissions: [
        'payments.view', 'payments.manage', 'invoices.view', 'invoices.create', 'invoices.manage', 'reports.view',
        'reports.export', 'finance.manage', 'notifications.view', 'branches.view',
      ],
      isSystem: true,
    },
  ];

  const roleMap = {};
  for (const r of roleDefs) {
    const res = await db.collection('roles').insertOne({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      ...r,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });
    roleMap[r.name] = String(res.insertedId);
  }

  // Update admin user roleIds
  await db.collection('users').updateOne(
    { email: ADMIN_EMAIL },
    { $set: { roleIds: [roleMap['Admin']] } }
  );

  const staffDefs = [
    { name: 'Suresh Sales Executive', email: 'sales1@gmail.com', phone: '+91 98765 20001', role: 'Sales Executive', userRole: 'SALES_EXECUTIVE' },
    { name: 'Kavita Fleet Supervisor', email: 'fleet.manager@demo.local', phone: '+91 98765 20002', role: 'Fleet Manager', userRole: 'STAFF' },
    { name: 'Arun Booking Specialist', email: 'booking.agent@demo.local', phone: '+91 98765 20003', role: 'Booking Agent', userRole: 'STAFF' },
    { name: 'Srinivas Accountant', email: 'accountant@demo.local', phone: '+91 98765 20004', role: 'Accountant', userRole: 'STAFF' },
    { name: 'Manish Dispatcher', email: 'dispatch@demo.local', phone: '+91 98765 20005', role: 'Fleet Manager', userRole: 'STAFF' },
  ];

  const staffUserIds = [];
  for (const s of staffDefs) {
    let u = await db.collection('users').findOne({ companyId: TARGET_COMPANY_ID, email: s.email });
    if (!u) {
      const ins = await db.collection('users').insertOne({
        _id: new mongoose.Types.ObjectId(),
        companyId: TARGET_COMPANY_ID,
        branchIds: [defaultBranchId],
        allBranches: true,
        name: s.name,
        email: s.email,
        phone: s.phone,
        passwordHash,
        status: 'active',
        role: s.userRole,
        roleIds: [roleMap[s.role] || roleMap['Admin']],
        tokenVersion: 1,
        activeBranchId: 'all',
        createdAt: now,
        updatedAt: now,
      });
      staffUserIds.push(String(ins.insertedId));
    } else {
      await db.collection('users').updateOne(
        { _id: u._id },
        { $set: { passwordHash, status: 'active', isLocked: false, updatedAt: now } }
      );
      staffUserIds.push(String(u._id));
    }
  }

  // 5. VEHICLES (20 Vehicles with High-Res Images!)
  console.log('5. Seeding 20 Fleet Vehicles with Main & Gallery Images...');
  await db.collection('vehicles').deleteMany({ companyId: TARGET_COMPANY_ID });

  const vehicleModels = [
    { make: 'Toyota', model: 'Innova Crysta', variant: '2.4 ZX 7S', category: 'SUV', catName: 'Multi-Utility SUV', seats: 7, fuel: 'Diesel', trans: 'Automatic', status: 'Available', reg: 'KA-01-EQ-1001', km: 14200, price: 3500, mainImg: CAR_IMAGES.SUV, images: [CAR_IMAGES.WHITE_EXEC, CAR_IMAGES.SUV] },
    { make: 'Hyundai', model: 'Creta', variant: 'SX (O) 1.5 Petrol', category: 'SUV', catName: 'Compact SUV', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'On Trip', reg: 'KA-01-EQ-1002', km: 22400, price: 2800, mainImg: CAR_IMAGES.WHITE_EXEC, images: [CAR_IMAGES.SUV, CAR_IMAGES.BLACK_SPORTS] },
    { make: 'Mahindra', model: 'XUV700', variant: 'AX7 Luxury AWD', category: 'SUV', catName: 'Premium SUV', seats: 7, fuel: 'Diesel', trans: 'Automatic', status: 'Assigned', reg: 'KA-01-EQ-1003', km: 18600, price: 3800, mainImg: CAR_IMAGES.BLACK_SPORTS, images: [CAR_IMAGES.SUV, CAR_IMAGES.WHITE_EXEC] },
    { make: 'Tata', model: 'Nexon EV', variant: 'Max Empowered+ LR', category: 'Hatchback', catName: 'Electric Vehicle (EV)', seats: 5, fuel: 'Electric', trans: 'Automatic', status: 'Available', reg: 'KA-01-EQ-1004', km: 8400, price: 2400, mainImg: CAR_IMAGES.HATCHBACK, images: [CAR_IMAGES.WHITE_EXEC] },
    { make: 'Honda', model: 'City', variant: 'ZX e:HEV Hybrid', category: 'Sedan', catName: 'Executive Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Reserved', reg: 'KA-01-EQ-1005', km: 16300, price: 2900, mainImg: CAR_IMAGES.SEDAN, images: [CAR_IMAGES.WHITE_EXEC] },
    { make: 'BMW', model: '3 Series', variant: '330Li M Sport', category: 'Luxury', catName: 'Luxury Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Available', reg: 'KA-01-EQ-1006', km: 11200, price: 7500, mainImg: CAR_IMAGES.LUXURY, images: [CAR_IMAGES.BLACK_SPORTS, CAR_IMAGES.WHITE_EXEC] },
    { make: 'Mercedes-Benz', model: 'E-Class', variant: 'E 200 Exclusive', category: 'Luxury', catName: 'Luxury Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'On Trip', reg: 'KA-01-EQ-1007', km: 27500, price: 8900, mainImg: CAR_IMAGES.LUXURY, images: [CAR_IMAGES.WHITE_EXEC] },
    { make: 'Maruti Suzuki', model: 'Dzire', variant: 'ZXi CNG', category: 'Sedan', catName: 'Economy Sedan', seats: 5, fuel: 'CNG', trans: 'Manual', status: 'Available', reg: 'KA-01-EQ-1008', km: 38100, price: 1800, mainImg: CAR_IMAGES.SEDAN, images: [CAR_IMAGES.HATCHBACK] },
    { make: 'MG', model: 'ZS EV', variant: 'Exclusive Pro', category: 'SUV', catName: 'Electric SUV', seats: 5, fuel: 'Electric', trans: 'Automatic', status: 'Maintenance', reg: 'KA-01-EQ-1009', km: 19800, price: 3100, mainImg: CAR_IMAGES.HATCHBACK, images: [CAR_IMAGES.SUV] },
    { make: 'Toyota', model: 'Fortuner', variant: '4x4 AT Diesel', category: 'Luxury', catName: 'Premium SUV', seats: 7, fuel: 'Diesel', trans: 'Automatic', status: 'Assigned', reg: 'KA-01-EQ-1010', km: 31000, price: 6500, mainImg: CAR_IMAGES.SUV, images: [CAR_IMAGES.BLACK_SPORTS] },
    { make: 'Audi', model: 'A6', variant: '45 TFSI Technology', category: 'Luxury', catName: 'Luxury Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Available', reg: 'KA-01-EQ-1011', km: 15400, price: 8200, mainImg: CAR_IMAGES.LUXURY, images: [CAR_IMAGES.SEDAN] },
    { make: 'Kia', model: 'Carens', variant: 'Luxury Plus 1.5 Diesel', category: 'SUV', catName: 'Family MUV', seats: 7, fuel: 'Diesel', trans: 'Automatic', status: 'Available', reg: 'KA-01-EQ-1012', km: 19800, price: 2700, mainImg: CAR_IMAGES.WHITE_EXEC, images: [CAR_IMAGES.SUV] },
    { make: 'Hyundai', model: 'Ioniq 5', variant: 'Long Range RWD', category: 'Luxury', catName: 'Electric Crossover', seats: 5, fuel: 'Electric', trans: 'Automatic', status: 'Reserved', reg: 'KA-01-EQ-1013', km: 7200, price: 6200, mainImg: CAR_IMAGES.BLACK_SPORTS, images: [CAR_IMAGES.HATCHBACK] },
    { make: 'Skoda', model: 'Superb', variant: 'L&K 2.0 TSI', category: 'Sedan', catName: 'Executive Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Available', reg: 'KA-01-EQ-1014', km: 22400, price: 4200, mainImg: CAR_IMAGES.SEDAN, images: [CAR_IMAGES.WHITE_EXEC] },
    { make: 'Maruti Suzuki', model: 'Ertiga', variant: 'ZXi 1.5 Hybrid', category: 'SUV', catName: 'Economy MUV', seats: 7, fuel: 'Petrol', trans: 'Manual', status: 'Available', reg: 'KA-01-EQ-1015', km: 42900, price: 2100, mainImg: CAR_IMAGES.WHITE_EXEC, images: [CAR_IMAGES.HATCHBACK] },
    { make: 'Tata', model: 'Safari', variant: 'Accomplished+ Dark', category: 'SUV', catName: 'Premium SUV', seats: 6, fuel: 'Diesel', trans: 'Automatic', status: 'Available', reg: 'KA-01-EQ-1016', km: 13700, price: 3900, mainImg: CAR_IMAGES.BLACK_SPORTS, images: [CAR_IMAGES.SUV] },
    { make: 'Hyundai', model: 'Verna', variant: '1.5 Turbo DCT', category: 'Sedan', catName: 'Executive Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Available', reg: 'KA-01-EQ-1017', km: 9200, price: 2600, mainImg: CAR_IMAGES.SEDAN, images: [CAR_IMAGES.WHITE_EXEC] },
    { make: 'Mahindra', model: 'Thar', variant: 'LX 4x4 Hard Top', category: 'SUV', catName: 'Off-Road SUV', seats: 4, fuel: 'Diesel', trans: 'Manual', status: 'Available', reg: 'KA-01-EQ-1018', km: 16400, price: 3200, mainImg: CAR_IMAGES.BLACK_SPORTS, images: [CAR_IMAGES.SUV] },
    { make: 'Maruti Suzuki', model: 'Swift', variant: 'ZXi+ AMT', category: 'Hatchback', catName: 'Economy Hatchback', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Available', reg: 'KA-01-EQ-1019', km: 28900, price: 1600, mainImg: CAR_IMAGES.HATCHBACK, images: [CAR_IMAGES.WHITE_EXEC] },
    { make: 'Volkswagen', model: 'Virtus', variant: 'GT 1.5 TSI DSG', category: 'Sedan', catName: 'Performance Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Available', reg: 'KA-01-EQ-1020', km: 10500, price: 3400, mainImg: CAR_IMAGES.SEDAN, images: [CAR_IMAGES.BLACK_SPORTS] },
  ];

  const vehicleIds = [];
  const vehicleDocs = [];
  for (let i = 0; i < vehicleModels.length; i++) {
    const vm = vehicleModels[i];
    const vId = new mongoose.Types.ObjectId();
    vehicleIds.push(String(vId));

    vehicleDocs.push({
      _id: vId,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      registrationNumber: vm.reg,
      make: vm.make,
      model: vm.model,
      variant: vm.variant,
      year: 2024,
      color: ['Pearl White', 'Obsidian Black', 'Titanium Silver', 'Royal Blue'][i % 4],
      fuelType: vm.fuel,
      transmission: vm.trans,
      seats: vm.seats,
      luggageCapacity: vm.seats > 5 ? 4 : 3,
      categoryId: vm.category,
      featureIds: ['AC', 'Bluetooth', 'GPS', 'USB', 'Leather seats', 'Sunroof', 'Dashcam'],
      status: vm.status,
      currentKm: vm.km,
      pricePerDay: vm.price,
      mainImage: vm.mainImg,
      images: vm.images,
      documents: [
        { type: 'Registration Certificate (RC)', expiry: '2034-03-31' },
        { type: 'Comprehensive Insurance', expiry: new Date(Date.now() + 180 * 86400000).toISOString().split('T')[0] },
        { type: 'Pollution Under Control (PUC)', expiry: new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0] },
      ],
      maintenance: [
        { type: 'Regular Maintenance & Engine Oil Flush', date: '2026-07-15', km: vm.km - 3500, cost: 4500, vendor: 'Authorized Service Center' },
      ],
      createdAt: now,
      updatedAt: now,
    });
  }
  await db.collection('vehicles').insertMany(vehicleDocs);
  console.log(`  -> Seeded ${vehicleDocs.length} vehicles with main & sub-images.`);

  // 6. DRIVERS
  console.log('6. Seeding Drivers...');
  await db.collection('drivers').deleteMany({ companyId: TARGET_COMPANY_ID });
  const driverRoster = [
    { name: 'Ramesh Kumar', phone: '+91 98765 50001', email: 'driver1@demo.local', license: 'DL-0920150012341', exp: 8, rating: 4.9, status: 'Available' },
    { name: 'Suresh Reddy', phone: '+91 98765 50002', email: 'driver2@demo.local', license: 'DL-0920160023452', exp: 6, rating: 4.8, status: 'On Duty' },
    { name: 'Mohammad Arif', phone: '+91 98765 50003', email: 'driver3@demo.local', license: 'DL-0920170034563', exp: 10, rating: 5.0, status: 'Assigned' },
    { name: 'Venkat Rao', phone: '+91 98765 50004', email: 'driver4@demo.local', license: 'DL-0920180045674', exp: 5, rating: 4.7, status: 'Available' },
    { name: 'Praveen Nair', phone: '+91 98765 50005', email: 'driver5@demo.local', license: 'DL-0920190056785', exp: 7, rating: 4.9, status: 'On Duty' },
    { name: 'Anand Sharma', phone: '+91 98765 50006', email: 'driver6@demo.local', license: 'DL-0920200067896', exp: 9, rating: 4.8, status: 'Available' },
    { name: 'Rajesh Varma', phone: '+91 98765 50007', email: 'driver7@demo.local', license: 'DL-0920210078907', exp: 4, rating: 4.6, status: 'Off Duty' },
    { name: 'Vijay Krishna', phone: '+91 98765 50008', email: 'driver8@demo.local', license: 'DL-0920220089018', exp: 8, rating: 4.9, status: 'Available' },
  ];

  const driverIds = [];
  const driverDocs = [];
  for (let i = 0; i < driverRoster.length; i++) {
    const d = driverRoster[i];
    const drvId = new mongoose.Types.ObjectId();
    driverIds.push(String(drvId));

    driverDocs.push({
      _id: drvId,
      companyId: TARGET_COMPANY_ID,
      branchIds: [branchIds[i % branchIds.length]],
      branchId: branchIds[i % branchIds.length],
      city: 'Bengaluru',
      name: d.name,
      phone: d.phone,
      email: d.email,
      gender: 'Male',
      address: `Sector ${i + 1}, HSR Layout, Bengaluru`,
      licenseNumber: d.license,
      licenseType: 'Commercial Light & Heavy Vehicle',
      licenseClass: 'MCWG, LMV/HMV',
      licenseExpiry: new Date(Date.now() + 720 * 86400000),
      drivingExperienceYears: d.exp,
      preferredShift: i % 2 === 0 ? 'Day Shift (06:00 - 18:00)' : 'Night Shift (18:00 - 06:00)',
      policeVerificationStatus: 'Cleared ✓',
      backgroundCheckStatus: 'Passed',
      status: d.status,
      availability: d.status === 'Available',
      rating: d.rating,
      payStructure: 'Monthly Base + Trip Batta',
      baseSalary: 22000 + i * 1200,
      hourlyRate: 150,
      bankAccountNumber: `5010045892${10 + i}`,
      ifscCode: 'HDFC0001234',
      createdAt: now,
      updatedAt: now,
    });
  }
  await db.collection('drivers').insertMany(driverDocs);

  // 7. CUSTOMERS (20 Customers)
  console.log('7. Seeding 20 CRM Customers...');
  await db.collection('customers').deleteMany({ companyId: TARGET_COMPANY_ID });
  const customerDefs = [
    { name: 'Karthik Iyer', phone: '+91 98765 60001', email: 'karthik.iyer@gmail.com', city: 'Bengaluru', isCorp: false },
    { name: 'Priya Sharma', phone: '+91 98765 60002', email: 'priya.sharma@yahoo.com', city: 'Bengaluru', isCorp: false },
    { name: 'Vikram Malhotra', phone: '+91 98765 60003', email: 'vikram.malhotra@outlook.com', city: 'Bengaluru', isCorp: false },
    { name: 'Ananya Roy', phone: '+91 98765 60004', email: 'ananya.roy@gmail.com', city: 'Bengaluru', isCorp: false },
    { name: 'Rajesh Khanna', phone: '+91 98765 60005', email: 'rajesh.khanna@gmail.com', city: 'Bengaluru', isCorp: false },
    { name: 'Neha Gupta', phone: '+91 98765 60006', email: 'neha.gupta@rediffmail.com', city: 'Bengaluru', isCorp: false },
    { name: 'Aditya Varma', phone: '+91 98765 60007', email: 'aditya.varma@gmail.com', city: 'Hyderabad', isCorp: false },
    { name: 'Sneha Patil', phone: '+91 98765 60008', email: 'sneha.patil@gmail.com', city: 'Bengaluru', isCorp: false },
    { name: 'Rohan Deshmukh', phone: '+91 98765 60009', email: 'rohan.deshmukh@gmail.com', city: 'Pune', isCorp: false },
    { name: 'Pooja Mehta', phone: '+91 98765 60010', email: 'pooja.mehta@gmail.com', city: 'Bengaluru', isCorp: false },
    { name: 'InfoTech Global Pvt Ltd', phone: '+91 98765 60011', email: 'travel@infotechglobal.com', city: 'Bengaluru', isCorp: true, gst: '29AAACI1234F1Z1' },
    { name: 'CyberCity Ventures LLC', phone: '+91 98765 60012', email: 'procurement@cybercity.io', city: 'Bengaluru', isCorp: true, gst: '29AABCC5678J1Z2' },
    { name: 'Zenith Logistics LLP', phone: '+91 98765 60013', email: 'admin@zenithlogistics.in', city: 'Hyderabad', isCorp: true, gst: '36AACCD9012K1Z3' },
    { name: 'Deccan Pharma Solutions', phone: '+91 98765 60014', email: 'mobility@deccanpharma.com', city: 'Hyderabad', isCorp: true, gst: '36AAEFD3456L1Z4' },
    { name: 'Karnataka Tech Hub', phone: '+91 98765 60015', email: 'admin@k-techhub.org', city: 'Bengaluru', isCorp: true, gst: '29AAGHT7890M1Z5' },
    { name: 'BlueSky Aviation Academy', phone: '+91 98765 60016', email: 'ops@blueskyaviation.in', city: 'Bengaluru', isCorp: true, gst: '29AAJKA2345N1Z6' },
    { name: 'Quantum Consulting Partners', phone: '+91 98765 60017', email: 'billing@quantumconsult.in', city: 'Bengaluru', isCorp: true, gst: '29AAKLM6789P1Z7' },
    { name: 'Nova Fintech Labs', phone: '+91 98765 60018', email: 'facilities@novafintech.com', city: 'Bengaluru', isCorp: true, gst: '29AAMNO0123Q1Z8' },
    { name: 'Paramount Media House', phone: '+91 98765 60019', email: 'production@paramountmedia.in', city: 'Bengaluru', isCorp: true, gst: '29AAPQR4567R1Z9' },
    { name: 'Sunrise Agro Enterprises', phone: '+91 98765 60020', email: 'directors@sunriseagro.in', city: 'Bengaluru', isCorp: true, gst: '29AARST8901S1ZA' },
  ];

  const customerIds = [];
  const customerDocs = [];
  for (let i = 0; i < customerDefs.length; i++) {
    const c = customerDefs[i];
    const custId = new mongoose.Types.ObjectId();
    customerIds.push(String(custId));

    customerDocs.push({
      _id: custId,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      city: c.city,
      customerNumber: `CUST-${String(i + 1).padStart(5, '0')}`,
      name: c.name,
      phone: c.phone,
      email: c.email,
      address: `${c.isCorp ? 'Tech Park Level ' + (i + 1) : 'Apartment ' + (100 + i)}, ${c.city}`,
      tags: c.isCorp ? ['Corporate', 'High-Volume', 'GST Verified'] : ['Retail', 'Frequent Traveler'],
      status: 'active',
      referralCode: `REF${c.name.slice(0, 4).toUpperCase()}${100 + i}`,
      corporateGst: c.isCorp ? { gstin: c.gst, legalName: c.name, tradeName: c.name } : undefined,
      savedKyc: { drivingLicenseNumber: `DL-2020-${String(i + 1).padStart(6, '0')}`, status: 'verified', verifiedAt: now },
      dpdpConsentGiven: true,
      dpdpConsentAt: now,
      createdAt: new Date(Date.now() - (60 - i) * 86400000),
      updatedAt: now,
    });
  }
  await db.collection('customers').insertMany(customerDocs);

  // 8. CRM LEADS, PIPELINE, FOLLOWUPS & ACTIVITIES (24 Leads)
  console.log('8. Seeding 24 Leads, Pipeline & Follow-ups...');
  await db.collection('leads').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('followups').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('leadactivities').deleteMany({ companyId: TARGET_COMPANY_ID });

  const leadStatuses = ['New', 'Contacted', 'Qualified', 'Quote Sent', 'Negotiation', 'Confirmed', 'Lost', 'Cancelled'];
  const leadSources = ['Website', 'Google Ads', 'Walk-in', 'Referral', 'Phone Inquiry', 'Corporate Partner'];
  const leadPriorities = ['low', 'medium', 'high', 'urgent'];

  const leadDocs = [];
  const leadIds = [];
  const followupDocs = [];
  const activityDocs = [];

  for (let i = 0; i < 24; i++) {
    const leadId = new mongoose.Types.ObjectId();
    leadIds.push(String(leadId));
    const cust = customerDefs[i % customerDefs.length];
    const status = leadStatuses[i % leadStatuses.length];
    const priority = leadPriorities[i % leadPriorities.length];
    const source = leadSources[i % leadSources.length];

    leadDocs.push({
      _id: leadId,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      leadNumber: `LD-${String(i + 1).padStart(6, '0')}`,
      source,
      sourceDetails: { campaign: 'City Fleet Mobility 2026', medium: source },
      customerId: customerIds[i % customerIds.length],
      name: cust.name,
      phone: cust.phone,
      email: cust.email,
      city: cust.city,
      pickup: 'Koramangala Hub / Airport Desk',
      drop: 'Central Business District',
      travelDate: new Date(Date.now() + (i - 5) * 86400000),
      pickupTime: '09:00 AM',
      passengers: (i % 4) + 1,
      vehicleCategory: ['SUV', 'Sedan', 'Luxury', 'Hatchback'][i % 4],
      tripType: ['Airport Transfer', 'Daily Rental', 'Outstation', 'Corporate Mobility'][i % 4],
      estimatedValue: 4000 + (i * 3200),
      priority,
      scoreGrade: ['Hot', 'Warm', 'Cold'][i % 3],
      status,
      assignedUserId: staffUserIds[i % staffUserIds.length],
      tags: [priority.toUpperCase(), source],
      notes: `Inquiry for ${cust.name}. Interested in executive chauffeur booking.`,
      lastContactedAt: new Date(Date.now() - (i % 4) * 86400000),
      nextFollowUpAt: new Date(Date.now() + ((i % 4) + 1) * 86400000),
      createdAt: new Date(Date.now() - (30 - i) * 86400000),
      updatedAt: now,
    });

    // Followups
    followupDocs.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      leadId: String(leadId),
      customerId: customerIds[i % customerIds.length],
      assignedUserId: staffUserIds[i % staffUserIds.length],
      dueAt: new Date(Date.now() + ((i % 5) - 2) * 86400000),
      status: i % 3 === 0 ? 'completed' : 'pending',
      note: `Follow-up regarding trip details and quote for LD-${String(i + 1).padStart(6, '0')}`,
      outcome: i % 3 === 0 ? 'call-back' : undefined,
      createdAt: new Date(Date.now() - (20 - i) * 86400000),
      updatedAt: now,
    });

    // Activity log
    activityDocs.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      leadId: String(leadId),
      type: 'status_changed',
      message: `Lead status updated to ${status}`,
      createdBy: staffUserIds[i % staffUserIds.length],
      createdAt: new Date(Date.now() - (15 - i) * 86400000),
    });
  }
  await db.collection('leads').insertMany(leadDocs);
  await db.collection('followups').insertMany(followupDocs);
  await db.collection('leadactivities').insertMany(activityDocs);

  // 9. RENTAL PACKAGES (8 Packages)
  console.log('9. Seeding Rental Packages...');
  await db.collection('rentalpackages').deleteMany({ companyId: TARGET_COMPANY_ID });
  const packageDefs = [
    { name: 'City Express (4 Hrs / 40 Km)', vehicleCategory: 'Sedan', tripType: 'Local', hours: 4, km: 40, basePrice: 1800, extraKmRate: 16, extraHourRate: 200, driverAllowance: 0 },
    { name: 'Full Day Tour (8 Hrs / 80 Km)', vehicleCategory: 'SUV', tripType: 'Local', hours: 8, km: 80, basePrice: 3400, extraKmRate: 20, extraHourRate: 250, driverAllowance: 300 },
    { name: 'Airport Express Transfer', vehicleCategory: 'Sedan', tripType: 'Airport Transfer', hours: 3, km: 45, basePrice: 1500, extraKmRate: 18, extraHourRate: 200, driverAllowance: 0 },
    { name: 'Outstation Gateway (24 Hrs)', vehicleCategory: 'SUV', tripType: 'Outstation', hours: 24, km: 250, basePrice: 4800, extraKmRate: 22, extraHourRate: 300, driverAllowance: 500 },
    { name: 'Weekend Escape (3 Days / 600 Km)', vehicleCategory: 'Luxury', tripType: 'Outstation', hours: 72, km: 600, basePrice: 15500, extraKmRate: 30, extraHourRate: 400, driverAllowance: 1500 },
    { name: 'Corporate Executive (12 Hrs / 120 Km)', vehicleCategory: 'Luxury', tripType: 'Corporate', hours: 12, km: 120, basePrice: 6200, extraKmRate: 32, extraHourRate: 450, driverAllowance: 600 },
    { name: 'EV Green Eco Pass (8 Hrs / 80 Km)', vehicleCategory: 'Hatchback', tripType: 'Local', hours: 8, km: 80, basePrice: 2600, extraKmRate: 15, extraHourRate: 200, driverAllowance: 250 },
    { name: 'Self-Drive 24Hr Freedom Pass', vehicleCategory: 'Sedan', tripType: 'Self-Drive', hours: 24, km: 300, basePrice: 2900, extraKmRate: 16, extraHourRate: 200, driverAllowance: 0 },
  ];

  const packageIds = [];
  const packageDocs = [];
  for (let i = 0; i < packageDefs.length; i++) {
    const pkgId = new mongoose.Types.ObjectId();
    packageIds.push(String(pkgId));
    packageDocs.push({
      _id: pkgId,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      city: 'Bengaluru',
      ...packageDefs[i],
      active: true,
      createdAt: now,
      updatedAt: now,
    });
  }
  await db.collection('rentalpackages').insertMany(packageDocs);

  // 10. QUOTES (16 Quotes)
  console.log('10. Seeding 16 Quotes...');
  await db.collection('quotes').deleteMany({ companyId: TARGET_COMPANY_ID });
  const quoteStatuses = ['Draft', 'Sent', 'Accepted', 'Rejected', 'Expired', 'Converted'];
  const quoteDocs = [];
  const quoteIds = [];

  for (let i = 0; i < 16; i++) {
    const qId = new mongoose.Types.ObjectId();
    quoteIds.push(String(qId));
    const pkg = packageDefs[i % packageDefs.length];
    const subtotal = pkg.basePrice + (i * 180);
    const tax = Math.round(subtotal * 0.18);
    const total = subtotal + tax;

    quoteDocs.push({
      _id: qId,
      quoteNumber: `QT-${String(i + 1).padStart(6, '0')}`,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      customerId: customerIds[i % customerIds.length],
      leadId: leadIds[i % leadIds.length],
      trip: { pickup: 'HSR Hub', drop: 'Bengaluru Airport', pickupDate: new Date(Date.now() + (i * 86400000)).toISOString() },
      vehicleCategory: pkg.vehicleCategory,
      packageId: packageIds[i % packageIds.length],
      withDriver: pkg.tripType !== 'Self-Drive',
      subtotal,
      discount: 0,
      tax,
      total,
      status: quoteStatuses[i % quoteStatuses.length],
      createdAt: new Date(Date.now() - (20 - i) * 86400000),
      updatedAt: now,
    });
  }
  await db.collection('quotes').insertMany(quoteDocs);

  // 11. BOOKINGS (50 Bookings with Contracts & Inspections)
  console.log('11. Seeding 50 Bookings with Contracts & Inspections...');
  await db.collection('bookings').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('rides').deleteMany({ companyId: TARGET_COMPANY_ID });

  const bookingStatuses = [
    'Draft', 'Draft',
    'Pending', 'Pending', 'Pending',
    'Confirmed', 'Confirmed', 'Confirmed', 'Confirmed', 'Confirmed',
    'Driver Assigned', 'Driver Assigned', 'Driver Assigned',
    'Driver Accepted', 'Driver Accepted', 'Driver Accepted',
    'Driver Arrived', 'Driver Arrived',
    'Ride Started', 'Ride Started', 'Ride Started',
    'Ride In Progress', 'Ride In Progress', 'Ride In Progress',
    'Completed', 'Completed', 'Completed', 'Completed', 'Completed',
    'Completed', 'Completed', 'Completed', 'Completed', 'Completed',
    'Completed', 'Completed', 'Completed', 'Completed', 'Completed',
    'Completed', 'Completed', 'Completed', 'Completed',
    'Cancelled', 'Cancelled', 'Cancelled',
    'No Show',
    'Refunded', 'Refunded',
  ];

  const bookingDocs = [];
  const bookingIds = [];
  const rideDocs = [];
  const sampleSignSvg = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><path d="M 10 80 Q 95 10 180 80 T 290 20" stroke="%230f172a" fill="transparent" stroke-width="3"/></svg>`;

  for (let i = 0; i < 50; i++) {
    const bId = new mongoose.Types.ObjectId();
    bookingIds.push(String(bId));
    const bNum = `BK-${String(i + 1).padStart(6, '0')}`;
    const status = bookingStatuses[i % bookingStatuses.length];
    const isSelfDrive = i % 5 === 0;
    const vIdx = i % vehicleIds.length;
    const dIdx = i % driverIds.length;
    const cIdx = i % customerIds.length;
    const pkg = packageDefs[i % packageDefs.length];
    const customer = customerDefs[cIdx];
    const vehicle = vehicleModels[vIdx];

    const fare = Math.round(pkg.basePrice * (1 + (i % 3) * 0.3));
    const tax = Math.round(fare * 0.18);
    const total = fare + tax;

    let paid = 0;
    let balance = total;
    if (['Completed', 'Ride In Progress', 'Ride Started', 'Driver Arrived'].includes(status)) {
      paid = total;
      balance = 0;
    } else if (['Confirmed', 'Driver Assigned', 'Driver Accepted'].includes(status)) {
      paid = Math.round(total * 0.5);
      balance = total - paid;
    } else if (status === 'Refunded') {
      paid = total;
      balance = 0;
    }

    const scheduledDate = new Date(Date.now() + (i - 20) * 86400000);
    const qrPassToken = `QR-${bNum}-${i}8a9`;

    const hasSignedContract = ['Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress', 'Completed'].includes(status);
    const digitalContract = {
      contractNumber: `RA-2026-${bNum}`,
      status: hasSignedContract ? 'Signed' : 'Draft',
      customerName: customer.name,
      customerPhone: customer.phone,
      termsVersion: 'v1.0.2-standard',
      termsAccepted: hasSignedContract,
      signedAt: hasSignedContract ? new Date(scheduledDate.getTime() - 3600000) : undefined,
      signatureDataUrl: hasSignedContract ? sampleSignSvg : undefined,
    };

    const hasPickupHandover = ['Ride Started', 'Ride In Progress', 'Completed'].includes(status);
    const hasReturnHandover = status === 'Completed';

    const pickupHandover = hasPickupHandover ? {
      odometer: 14000 + i * 250,
      fuelLevel: '100% / Full Tank',
      checklist: { tyres: true, lights: true, spareTyre: true, documents: true, cleanInterior: true },
      completedAt: scheduledDate,
      inspectedBy: driverRoster[dIdx].name,
    } : undefined;

    const returnHandover = hasReturnHandover ? {
      odometer: 14000 + i * 250 + 120,
      fuelLevel: '95% / Near Full',
      checklist: { tyres: true, lights: true, spareTyre: true, documents: true, cleanInterior: true },
      completedAt: new Date(scheduledDate.getTime() + 86400000),
      inspectedBy: driverRoster[dIdx].name,
    } : undefined;

    bookingDocs.push({
      _id: bId,
      bookingNumber: bNum,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      customerId: customerIds[cIdx],
      leadId: leadIds[i % leadIds.length],
      quoteId: quoteIds[i % quoteIds.length],
      bookingType: pkg.tripType,
      trip: {
        pickup: 'HSR Hub / Airport Terminal',
        drop: 'Central Business District',
        startDateTime: scheduledDate,
        returnAt: new Date(scheduledDate.getTime() + 86400000),
      },
      vehicleId: vehicleIds[vIdx],
      driverId: isSelfDrive ? undefined : driverIds[dIdx],
      withDriver: !isSelfDrive,
      packageId: packageIds[i % packageDefs.length],
      pricingSnapshot: {
        categoryName: vehicle.catName,
        baseRate: pkg.basePrice,
        days: 1,
        taxes: tax,
        total,
        lineItems: [
          { label: pkg.name, amount: pkg.basePrice },
          { label: 'GST (18%)', amount: tax },
        ],
      },
      paymentSummary: {
        totalAmount: total,
        paid,
        balance,
        deposit: 5000,
        depositStatus: hasReturnHandover ? 'Refunded' : 'Held In Escrow',
      },
      status,
      cancellation: status === 'Cancelled' ? { reason: 'Client requested cancellation', cancelledAt: now } : undefined,
      pickupHandover,
      returnHandover,
      digitalContract,
      qrPassToken,
      notes: `Booking for ${customer.name} - ${vehicle.make} ${vehicle.model} (${vehicle.reg})`,
      scheduledAt: scheduledDate,
      estimatedHours: pkg.hours || 8,
      completedAt: status === 'Completed' ? new Date(scheduledDate.getTime() + 86400000) : undefined,
      createdAt: new Date(Date.now() - (45 - i) * 86400000),
      updatedAt: now,
    });

    // Create a dispatch ride record
    if (!isSelfDrive && ['Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress', 'Completed'].includes(status)) {
      const rideStatusMap = {
        'Confirmed': 'Scheduled',
        'Driver Assigned': 'Scheduled',
        'Driver Accepted': 'Accepted',
        'Driver Arrived': 'Arrived',
        'Ride Started': 'Started',
        'Ride In Progress': 'Started',
        'Completed': 'Completed',
      };
      rideDocs.push({
        _id: new mongoose.Types.ObjectId(),
        rideNumber: `RD-${String(i + 1).padStart(6, '0')}`,
        companyId: TARGET_COMPANY_ID,
        bookingId: String(bId),
        driverId: driverIds[dIdx],
        vehicleId: vehicleIds[vIdx],
        scheduledPickup: scheduledDate,
        actualArrival: ['Driver Arrived', 'Ride Started', 'Ride In Progress', 'Completed'].includes(status) ? scheduledDate : undefined,
        startedAt: ['Ride Started', 'Ride In Progress', 'Completed'].includes(status) ? scheduledDate : undefined,
        endedAt: status === 'Completed' ? new Date(scheduledDate.getTime() + 86400000) : undefined,
        startKm: 14000 + i * 250,
        endKm: status === 'Completed' ? 14000 + i * 250 + 120 : undefined,
        extraKm: 0,
        extraHours: 0,
        toll: 180,
        parking: 100,
        otp: '4821',
        status: rideStatusMap[status] || 'Scheduled',
        createdAt: new Date(Date.now() - (40 - i) * 86400000),
        updatedAt: now,
      });
    }
  }

  await db.collection('bookings').insertMany(bookingDocs);
  if (rideDocs.length > 0) await db.collection('rides').insertMany(rideDocs);

  // 12. FINANCE: 55 INVOICES & 55 PAYMENTS
  console.log('12. Seeding 50 Invoices & 50 Payments...');
  await db.collection('invoices').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('payments').deleteMany({ companyId: TARGET_COMPANY_ID });

  const invoiceStatuses = ['Paid', 'Paid', 'Paid', 'Issued', 'Issued', 'Partially Paid', 'Draft', 'Cancelled'];
  const invoiceDocs = [];

  for (let i = 0; i < 50; i++) {
    const invNum = `INV-${String(i + 1).padStart(6, '0')}`;
    const invStatus = invoiceStatuses[i % invoiceStatuses.length];
    const cust = customerDefs[i % customerDefs.length];

    const subtotal = 2500 + (i * 450);
    const tax = Math.round(subtotal * 0.18);
    const total = subtotal + tax;

    let paid = 0;
    let balance = total;
    if (invStatus === 'Paid') {
      paid = total;
      balance = 0;
    } else if (invStatus === 'Partially Paid') {
      paid = Math.round(total * 0.4);
      balance = total - paid;
    }

    const invDoc = {
      _id: new mongoose.Types.ObjectId(),
      invoiceNumber: invNum,
      companyId: TARGET_COMPANY_ID,
      branchId: bookingDocs[i % bookingDocs.length]?.branchId,
      customerId: customerIds[i % customerIds.length],
      lineItems: [
        { description: 'Premium Vehicle Rental & Mobility Service', hsnSac: '9966', rate: subtotal, qty: 1, amount: subtotal },
        { description: 'CGST @ 9%', amount: Math.round(tax / 2) },
        { description: 'SGST @ 9%', amount: Math.round(tax / 2) },
      ],
      subtotal,
      discount: 0,
      tax,
      total,
      paid,
      balance,
      sacCode: '9966',
      cgst: Math.round(tax / 2),
      sgst: Math.round(tax / 2),
      igst: 0,
      isInterstate: false,
      gstin: cust.gst || '29AAAAA0000A1Z5',
      status: invStatus,
      issuedAt: new Date(Date.now() - (40 - (i % 35)) * 86400000),
      createdBy: staffUserIds[i % staffUserIds.length],
      createdAt: new Date(Date.now() - (40 - (i % 35)) * 86400000),
      updatedAt: now,
    };
    if (i < bookingIds.length) {
      invDoc.bookingId = bookingIds[i];
    }
    invoiceDocs.push(invDoc);
  }
  await db.collection('invoices').insertMany(invoiceDocs);

  // Payments
  const paymentMethods = ['UPI', 'Card', 'NetBanking', 'Cash', 'Razorpay'];
  const paymentStatuses = ['Paid', 'Paid', 'Paid', 'Paid', 'Pending', 'Processing', 'Failed', 'Partially Refunded', 'Refunded'];
  const paymentDocs = [];

  for (let i = 0; i < 50; i++) {
    const payNum = `PAY-${String(i + 1).padStart(6, '0')}`;
    const pStatus = paymentStatuses[i % paymentStatuses.length];
    const method = paymentMethods[i % paymentMethods.length];

    paymentDocs.push({
      _id: new mongoose.Types.ObjectId(),
      paymentNumber: payNum,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      bookingId: bookingIds[i % bookingIds.length],
      customerId: customerIds[i % customerIds.length],
      amount: 2200 + (i * 380),
      currency: 'INR',
      method,
      provider: method === 'Razorpay' ? 'razorpay' : 'bank_gateway',
      providerReference: `pay_rzp_${i}_${Math.random().toString(36).slice(2, 6)}`,
      status: pStatus,
      paidAt: ['Paid', 'Partially Refunded', 'Refunded'].includes(pStatus) ? new Date(Date.now() - (35 - (i % 30)) * 86400000) : undefined,
      notes: `Settlement for booking ${payNum}`,
      createdBy: staffUserIds[i % staffUserIds.length],
      createdAt: new Date(Date.now() - (35 - (i % 30)) * 86400000),
      updatedAt: now,
    });
  }
  await db.collection('payments').insertMany(paymentDocs);

  // 13. DISCOUNTS & OFFERS
  console.log('13. Seeding Coupons & Marketing Offers...');
  await db.collection('discounts').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('offers').deleteMany({ companyId: TARGET_COMPANY_ID });

  const discountDefs = [
    { code: 'WELCOME10', kind: 'percentage', value: 10, minAmount: 2000, maxDiscount: 1000, usageLimit: 500, active: true },
    { code: 'FIRST500', kind: 'fixed', value: 500, minAmount: 3000, usageLimit: 200, active: true },
    { code: 'CORPVIP', kind: 'percentage', value: 15, minAmount: 5000, maxDiscount: 3000, usageLimit: 1000, active: true },
    { code: 'WEEKEND20', kind: 'percentage', value: 20, minAmount: 4000, maxDiscount: 2000, usageLimit: 100, active: true },
    { code: 'EVGREEN', kind: 'fixed', value: 750, minAmount: 2500, usageLimit: 300, active: true },
  ];

  await db.collection('discounts').insertMany(discountDefs.map(d => ({
    _id: new mongoose.Types.ObjectId(),
    companyId: TARGET_COMPANY_ID,
    ...d,
    usedCount: Math.floor(Math.random() * 40) + 5,
    validFrom: new Date(Date.now() - 30 * 86400000),
    validTo: new Date(Date.now() + 180 * 86400000),
    createdAt: now,
    updatedAt: now,
  })));

  await db.collection('offers').insertMany([
    {
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      title: 'Monsoon Highway Getaway Special',
      description: 'Flat 15% discount on all SUV and Luxury bookings above 3 days travel.',
      discount: { percentage: 15, maxDiscount: 3500 },
      validFrom: now,
      validTo: new Date(Date.now() + 60 * 86400000),
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
    {
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      title: 'Airport Express Transfer Flat Rate',
      description: 'Guaranteed Mercedes / BMW airport drops starting at flat ₹2,999.',
      discount: { flatPrice: 2999 },
      validFrom: now,
      validTo: new Date(Date.now() + 90 * 86400000),
      status: 'active',
      createdAt: now,
      updatedAt: now,
    },
  ]);

  // 14. REWARDS & REFERRALS
  console.log('14. Seeding Rewards & Referrals...');
  await db.collection('rewardconfigs').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('rewardaccounts').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('rewardtxns').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('referralconfigs').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('referrals').deleteMany({ companyId: TARGET_COMPANY_ID });

  await db.collection('rewardconfigs').insertOne({
    companyId: TARGET_COMPANY_ID,
    spendRequired: 100,
    pointsEarned: 10,
    valuePerUnit: 0.5,
    maxRedemptionPct: 30,
    active: true,
    createdAt: now,
    updatedAt: now,
  });

  const rewardAccounts = [];
  const rewardTxns = [];
  for (let i = 0; i < customerIds.length; i++) {
    const earned = 600 + i * 200;
    const redeemed = i % 3 === 0 ? 200 : 0;
    const balance = earned - redeemed;

    rewardAccounts.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      customerId: customerIds[i],
      currentBalance: balance,
      lifetimeEarned: earned,
      lifetimeRedeemed: redeemed,
      createdAt: now,
      updatedAt: now,
    });

    rewardTxns.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      customerId: customerIds[i],
      type: 'ride_earned',
      points: earned,
      balanceAfter: earned,
      description: 'Points earned on completed booking ride',
      createdAt: new Date(Date.now() - 10 * 86400000),
    });
  }
  await db.collection('rewardaccounts').insertMany(rewardAccounts);
  await db.collection('rewardtxns').insertMany(rewardTxns);

  await db.collection('referralconfigs').insertOne({
    companyId: TARGET_COMPANY_ID,
    referrerPoints: 100,
    referredPoints: 50,
    minimumBooking: 1500,
    active: true,
    createdAt: now,
    updatedAt: now,
  });

  const referralStages = ['Created', 'SignedUp', 'QualifyingBooking', 'Paid', 'RideCompleted', 'Rewarded'];
  const referralDocs = [];
  for (let i = 0; i < 12; i++) {
    referralDocs.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      referrerCustomerId: customerIds[i % customerIds.length],
      referredCustomerId: customerIds[(i + 4) % customerIds.length],
      code: `REF-DEMO-${1000 + i}`,
      qualifyingBookingId: bookingIds[i % bookingIds.length],
      status: referralStages[i % referralStages.length],
      createdAt: new Date(Date.now() - (20 - i) * 86400000),
      updatedAt: now,
    });
  }
  await db.collection('referrals').insertMany(referralDocs);

  // 15. CAAS SUBSCRIPTIONS (5 Plans & 10 Customer Subscriptions)
  console.log('15. Seeding CaaS Subscription Plans & Active Customer Subscriptions...');
  await db.collection('subscriptionplans').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('customersubscriptions').deleteMany({ companyId: TARGET_COMPANY_ID });

  const planDefs = [
    { name: 'Economy Commuter Smart Pass', code: 'CAAS-ECO', tier: 'Economy', monthlyFee: 24999, includedKmPerMonth: 2000, allowedSwapsPerMonth: 1, extraKmChargeRate: 14, delayFeePerDay: 500, securityDeposit: 15000, eligibleVehicleClasses: ['Hatchback', 'Sedan'], description: 'Daily urban commute with guaranteed replacement.' },
    { name: 'Executive Cruiser Mobility Plan', code: 'CAAS-EXEC', tier: 'Executive', monthlyFee: 44999, includedKmPerMonth: 2500, allowedSwapsPerMonth: 2, extraKmChargeRate: 18, delayFeePerDay: 800, securityDeposit: 25000, eligibleVehicleClasses: ['Sedan', 'SUV'], description: 'Premium sedans and 5-seater SUVs for working executives.' },
    { name: 'EV Green Sustainable Mobility', code: 'CAAS-EV', tier: 'Executive', monthlyFee: 34999, includedKmPerMonth: 2200, allowedSwapsPerMonth: 2, extraKmChargeRate: 15, delayFeePerDay: 700, securityDeposit: 20000, eligibleVehicleClasses: ['Hatchback', 'SUV'], description: 'Zero emission 100% electric fleet subscription.' },
    { name: 'Luxury Elite Limousine Club', code: 'CAAS-LUX', tier: 'Luxury', monthlyFee: 89999, includedKmPerMonth: 3000, allowedSwapsPerMonth: 3, extraKmChargeRate: 35, delayFeePerDay: 1500, securityDeposit: 50000, eligibleVehicleClasses: ['Luxury', 'SUV'], description: 'Unlimited access to BMW, Mercedes, and Audi.' },
    { name: 'Supercar Weekend Syndicate', code: 'CAAS-SUPER', tier: 'Supercar', monthlyFee: 149999, includedKmPerMonth: 1500, allowedSwapsPerMonth: 4, extraKmChargeRate: 60, delayFeePerDay: 3000, securityDeposit: 100000, eligibleVehicleClasses: ['Luxury'], description: 'Weekend performance vehicle access.' },
  ];

  const planDocs = [];
  for (const p of planDefs) {
    const res = await db.collection('subscriptionplans').insertOne({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      ...p,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    planDocs.push({ _id: String(res.insertedId), ...p });
  }

  const subStatuses = ['Active', 'Active', 'Active', 'Active', 'Active', 'PendingSwap', 'PendingConfirmation', 'Paused', 'PendingReturn', 'Closed'];
  const subDocs = [];

  for (let i = 0; i < 10; i++) {
    const cust = customerDefs[i % customerDefs.length];
    const plan = planDocs[i % planDocs.length];
    const veh = vehicleModels[i % vehicleModels.length];

    subDocs.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      customerId: customerIds[i],
      customerName: cust.name,
      customerPhone: cust.phone,
      customerEmail: cust.email,
      planId: plan._id,
      planName: plan.name,
      status: subStatuses[i],
      currentVehicleId: vehicleIds[i % vehicleIds.length],
      currentVehicle: `${veh.make} ${veh.model} (${veh.reg})`,
      swapsUsedThisMonth: i % 2,
      durationMonths: (i % 6) + 1,
      qrPassCode: `CAAS-QR-${cust.phone.slice(-4)}-${i + 1}`,
      qrExpiresAt: new Date(Date.now() + 30 * 86400000),
      kycVerified: true,
      assignedByAdmin: true,
      currentPeriodStart: new Date(Date.now() - 15 * 86400000),
      currentPeriodEnd: new Date(Date.now() + 15 * 86400000),
      autoRenew: true,
      billingType: 'monthly',
      monthlyFee: plan.monthlyFee,
      paymentStatus: 'paid',
      createdAt: new Date(Date.now() - 30 * 86400000),
      updatedAt: now,
    });
  }
  await db.collection('customersubscriptions').insertMany(subDocs);

  // 16. SYNCHRONIZE SEQUENCE COUNTERS
  console.log('16. Synchronizing Sequence Counters...');
  const counterUpdates = [
    { key: `booking:${TARGET_COMPANY_ID}`, seq: 50 },
    { key: `invoice:${TARGET_COMPANY_ID}`, seq: 55 },
    { key: `payment:${TARGET_COMPANY_ID}`, seq: 55 },
    { key: `lead:${TARGET_COMPANY_ID}`, seq: 24 },
    { key: `customer:${TARGET_COMPANY_ID}`, seq: 20 },
    { key: `quote:${TARGET_COMPANY_ID}`, seq: 16 },
    { key: `ride:${TARGET_COMPANY_ID}`, seq: 32 },
  ];

  for (const c of counterUpdates) {
    await db.collection('counters').updateOne(
      { key: c.key },
      { $set: { seq: c.seq, updatedAt: now }, $setOnInsert: { createdAt: now } },
      { upsert: true }
    );
  }

  console.log('\n=============================================================');
  console.log(`🎉 ALL MODULES SEEDED SUCCESSFULLY FOR DEMO ACCOUNT [${ADMIN_EMAIL}]!`);
  console.log(`=============================================================`);
  console.log(`Credentials & Access:`);
  console.log(` • Admin Login:        ${ADMIN_EMAIL}`);
  console.log(` • Password:           ${ADMIN_PASSWORD}`);
  console.log(` • Company ID:         ${TARGET_COMPANY_ID}`);
  console.log(`\nSeeded Data Summary:`);
  console.log(` • Hub Branches:       ${branchDefs.length} Hubs (HSR, Koramangala, Hyderabad, RGIA)`);
  console.log(` • Staff & Drivers:    ${staffDefs.length} Staff + ${driverRoster.length} Professional Drivers`);
  console.log(` • Fleet Vehicles:     ${vehicleDocs.length} Vehicles with High-Res Images & Specs`);
  console.log(` • CRM Customers:      ${customerDocs.length} Customers (Individual & Corporate GST)`);
  console.log(` • CRM Leads:          ${leadDocs.length} Leads across all 8 pipeline stages`);
  console.log(` • Packages & Quotes:  ${packageDocs.length} Packages + ${quoteDocs.length} Quotes`);
  console.log(` • Bookings:           ${bookingDocs.length} Bookings (ALL Flow & Terminal Statuses)`);
  console.log(` • Dispatch Rides:     ${rideDocs.length} Active & Completed Rides`);
  console.log(` • Invoices:           ${invoiceDocs.length} Invoices (Paid, Issued, Partial, Draft)`);
  console.log(` • Payments:           ${paymentDocs.length} Payments (UPI, Card, Razorpay, Cash)`);
  console.log(` • CaaS Subscriptions: ${planDocs.length} Subscription Plans + ${subDocs.length} Active Subscriptions`);
  console.log(` • Marketing:          Coupons, Offers, Loyalty Rewards & Referrals`);
  console.log(`=============================================================\n`);

  await mongoose.disconnect();
}

seedDemoTenant().catch((err) => {
  console.error('\n❌ DEMO SEEDING FAILED WITH ERROR:', err);
  process.exit(1);
});

