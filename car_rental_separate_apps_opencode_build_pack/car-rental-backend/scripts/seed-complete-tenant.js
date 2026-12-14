/**
 * Seed Complete Tenant Dataset
 * Comprehensive script to seed a full, realistic, interconnected dataset for a single tenant admin.
 *
 * Target: comp_srikanth_mtvfvgs8 (admin: srikanth1@gmail.com)
 * Supports passing TARGET_COMPANY_ID via environment variable or CLI argument.
 */

const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const TARGET_COMPANY_ID = process.env.TARGET_COMPANY_ID || process.argv[2] || 'comp_srikanth_mtvfvgs8';
const DEFAULT_ADMIN_EMAIL = 'srikanth1@gmail.com';
const DEFAULT_PASSWORD = 'Admin@123';

const ALL_PERMISSIONS = [
  'leads.view', 'leads.create', 'leads.edit', 'leads.assign',
  'customers.view', 'customers.create', 'customers.edit',
  'bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.confirm',
  'quotes.view', 'quotes.create',
  'vehicles.view', 'vehicles.manage',
  'drivers.view', 'drivers.manage', 'drivers.assign',
  'driver.duty', 'driver.trips', 'driver.handover',
  'rides.view', 'rides.manage',
  'payments.view', 'payments.manage', 'payments.refund',
  'subscriptions.view', 'subscriptions.manage',
  'invoices.view', 'invoices.create',
  'discounts.manage', 'offers.manage',
  'rewards.view', 'rewards.manage',
  'referrals.view', 'referrals.manage',
  'notifications.view', 'notifications.manage',
  'reports.view', 'reports.export',
  'settings.manage', 'features.manage',
  'ai.use',
  'users.view', 'users.manage',
  'roles.view', 'roles.manage',
];

async function runSeeder() {
  console.log(`\n=============================================================`);
  console.log(`🚀 STARTING TENANT SEEDER FOR COMPANY: [${TARGET_COMPANY_ID}]`);
  console.log(`=============================================================\n`);

  await mongoose.connect(MONGODB_URI);
  const db = mongoose.connection.db;
  const passwordHash = await bcrypt.hash(DEFAULT_PASSWORD, 10);

  // -------------------------------------------------------------
  // 1. TENANT & TENANT ADMIN
  // -------------------------------------------------------------
  console.log('1. Configuring Tenant & Tenant Admin...');
  let tenant = await db.collection('tenants').findOne({ companyId: TARGET_COMPANY_ID });
  let adminUser = await db.collection('users').findOne({ companyId: TARGET_COMPANY_ID, role: 'TENANT_ADMIN' });

  const adminUserId = adminUser ? adminUser._id : new mongoose.Types.ObjectId();

  if (!adminUser) {
    adminUser = {
      _id: adminUserId,
      companyId: TARGET_COMPANY_ID,
      branchIds: [],
      allBranches: true,
      name: 'Srikanth Admin',
      email: DEFAULT_ADMIN_EMAIL,
      phone: '+91 98480 12345',
      passwordHash,
      status: 'active',
      role: 'TENANT_ADMIN',
      tokenVersion: 0,
      activeBranchId: 'all',
      mustChangePassword: false,
      isTemporaryPassword: false,
      dpdpConsentGiven: true,
      dpdpConsentAt: new Date(),
      failedLoginAttempts: 0,
      isLocked: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await db.collection('users').insertOne(adminUser);
    console.log(`  -> Created new tenant admin: ${DEFAULT_ADMIN_EMAIL}`);
  } else {
    await db.collection('users').updateOne(
      { _id: adminUser._id },
      {
        $set: {
          status: 'active',
          isLocked: false,
          failedLoginAttempts: 0,
          allBranches: true,
          activeBranchId: 'all',
          passwordHash,
          updatedAt: new Date(),
        },
      }
    );
    console.log(`  -> Updated existing tenant admin: ${adminUser.email}`);
  }

  if (!tenant) {
    tenant = {
      _id: new mongoose.Types.ObjectId(),
      name: 'Srikanth Premier Fleet & Rentals',
      slug: TARGET_COMPANY_ID.replace('comp_', ''),
      companyId: TARGET_COMPANY_ID,
      adminEmail: adminUser.email,
      adminUserId: String(adminUser._id),
      status: 'active',
      locationAccessMode: 'multi',
      locationLimit: 5,
      trialFeePaid: true,
      onboardingCompleted: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await db.collection('tenants').insertOne(tenant);
    console.log(`  -> Created tenant record for ${TARGET_COMPANY_ID}`);
  } else {
    await db.collection('tenants').updateOne(
      { _id: tenant._id },
      {
        $set: {
          status: 'active',
          trialFeePaid: true,
          onboardingCompleted: true,
          locationAccessMode: 'multi',
          locationLimit: 5,
          updatedAt: new Date(),
        },
      }
    );
    console.log(`  -> Activated tenant ${tenant.name} (${TARGET_COMPANY_ID})`);
  }

  // Trial tenants have no paid plan yet: seed every premium feature so the
  // entitlement resolver has a source (same defaults as full plans).
  const trialFlags = [
    'crmBookings', 'assetClasses10', 'compliance', 'rateCardsAvailability',
    'dispatchDriverDuty', 'customerPortal', 'onlinePayments', 'gstInvoices',
    'eInvoiceEway', 'whatsappSms', 'apiWebhooks', 'multiBranch',
    'customBranding', 'rewards', 'referrals',
  ];
  for (const key of trialFlags) {
    await db.collection('featureflags').updateOne(
      { companyId: TARGET_COMPANY_ID, key },
      {
        $set: { enabled: true, reason: 'seed default', updatedAt: new Date() },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true }
    );
  }

  // -------------------------------------------------------------
  // 2. COMPANY SETTINGS
  // -------------------------------------------------------------
  console.log('2. Configuring Company Settings...');
  await db.collection('companysettings').updateOne(
    { companyId: TARGET_COMPANY_ID },
    {
      $set: {
        companyId: TARGET_COMPANY_ID,
        companyName: 'Srikanth Premier Fleet & Mobility',
        taxId: '36AAAAA0000A1Z5',
        taxRate: 18,
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        address: 'Road No. 36, Jubilee Hills, Hyderabad, Telangana 500033',
        contactEmail: adminUser.email,
        contactPhone: '+91 98480 12345',
        bookingRules: {
          minAdvanceHours: 2,
          maxAdvanceDays: 90,
          cancellationCutoffHours: 6,
          allowInstantBooking: true,
        },
        cancellationPolicy: {
          freeCancellationHours: 12,
          lateCancellationFeePercent: 25,
          noShowFeePercent: 100,
        },
        rewardRules: {
          pointsPer100Spent: 10,
          pointValueInINR: 0.5,
          maxRedemptionPercent: 30,
        },
        referralRules: {
          referrerPoints: 100,
          refereePoints: 50,
          minBookingAmount: 1500,
        },
        updatedAt: new Date(),
      },
      $setOnInsert: { createdAt: new Date() },
    },
    { upsert: true }
  );

  // -------------------------------------------------------------
  // 3. BRANCHES / HUBS
  // -------------------------------------------------------------
  console.log('3. Setting up Branches...');
  const branchDefs = [
    {
      name: 'Hyderabad Central Hub - Hitec City',
      code: 'HYD-HTC',
      city: 'Hyderabad',
      address: 'Plot 12, Mindspace Circle, Hitec City, Hyderabad 500081',
      phone: '+91 98480 20001',
      email: 'hitecsurface@tenant.local',
      isDefault: true,
    },
    {
      name: 'RGIA Airport Hub - Terminal 1',
      code: 'HYD-RGIA',
      city: 'Hyderabad',
      address: 'Arrivals Ground Transportation Island, RGIA Shamshabad, Hyderabad 500409',
      phone: '+91 98480 20002',
      email: 'airport@tenant.local',
      isDefault: false,
    },
    {
      name: 'Jubilee Hills Luxury Desk',
      code: 'HYD-JBH',
      city: 'Hyderabad',
      address: 'Road No 36, Beside Metro Pillar 1680, Jubilee Hills, Hyderabad 500033',
      phone: '+91 98480 20003',
      email: 'jubilee@tenant.local',
      isDefault: false,
    },
  ];

  const branchIds = [];
  for (const b of branchDefs) {
    let existing = await db.collection('branches').findOne({ companyId: TARGET_COMPANY_ID, name: b.name });
    if (!existing) {
      const inserted = await db.collection('branches').insertOne({
        _id: new mongoose.Types.ObjectId(),
        companyId: TARGET_COMPANY_ID,
        ...b,
        active: true,
        status: 'active',
        timezone: 'Asia/Kolkata',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      branchIds.push(String(inserted.insertedId));
    } else {
      branchIds.push(String(existing._id));
    }
  }
  const defaultBranchId = branchIds[0];

  // -------------------------------------------------------------
  // 4. ROLES & TEAM USERS (RBAC)
  // -------------------------------------------------------------
  console.log('4. Setting up Roles & Permissions...');
  const roleDefs = [
    {
      name: 'Admin',
      description: 'Super Administrator with unrestricted access across all tenant features',
      permissions: ['*'],
      isSystem: true,
    },
    {
      name: 'Fleet Manager',
      description: 'Fleet maintenance, live tracking, telematics, and vehicle documentation',
      permissions: [
        'vehicles.view', 'vehicles.manage', 'drivers.view', 'drivers.manage',
        'rides.view', 'rides.manage', 'bookings.view', 'reports.view'
      ],
      isSystem: false,
    },
    {
      name: 'Booking Agent',
      description: 'Reservation desk, quotes generation, customer onboarding & contracts',
      permissions: [
        'bookings.view', 'bookings.create', 'bookings.edit', 'bookings.confirm',
        'quotes.view', 'quotes.create', 'customers.view', 'customers.create'
      ],
      isSystem: false,
    },
    {
      name: 'Accountant',
      description: 'Invoicing, payment reconciliation, GST reports & refunds ledger',
      permissions: [
        'payments.view', 'payments.manage', 'payments.refund', 'invoices.view',
        'invoices.create', 'finance.manage', 'reports.view', 'customers.view', 'bookings.view'
      ],
      isSystem: false,
    },
    {
      name: 'Driver',
      description: 'Chauffeur duties, trip execution, vehicle inspection & digital checklists',
      permissions: [
        'bookings.view', 'drivers.view', 'driver.duty', 'driver.trips',
        'driver.handover', 'notifications.view'
      ],
      isSystem: true,
    },
    {
      name: 'CRM Sales Lead',
      description: 'Lead generation, sales pipeline progression, calls & follow-ups',
      permissions: [
        'leads.view', 'leads.create', 'leads.edit', 'leads.assign',
        'customers.view', 'customers.create', 'quotes.view', 'quotes.create'
      ],
      isSystem: false,
    },
    {
      name: 'Sales Executive',
      description: 'Dedicated Sales Executive Portal: personal leads, pipeline, quotes, and fleet availability',
      permissions: [
        'leads.view', 'leads.edit', 'bookings.view', 'quotes.view',
        'vehicles.view', 'drivers.view', 'rides.view', 'notifications.view'
      ],
      isSystem: true,
    },
    {
      name: 'Operations Dispatcher',
      description: 'Real-time booking dispatch, driver-vehicle assignment & shift control',
      permissions: [
        'bookings.view', 'bookings.edit', 'rides.view', 'rides.manage',
        'drivers.view', 'drivers.assign', 'vehicles.view', 'vehicles.manage'
      ],
      isSystem: false,
    },
  ];

  const roleMap = {};
  for (const r of roleDefs) {
    let existing = await db.collection('roles').findOne({ companyId: TARGET_COMPANY_ID, name: r.name });
    if (!existing) {
      const res = await db.collection('roles').insertOne({
        _id: new mongoose.Types.ObjectId(),
        companyId: TARGET_COMPANY_ID,
        ...r,
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      roleMap[r.name] = String(res.insertedId);
    } else {
      await db.collection('roles').updateOne(
        { _id: existing._id },
        { $set: { permissions: r.permissions, updatedAt: new Date() } }
      );
      roleMap[r.name] = String(existing._id);
    }
  }

  // Update admin user roleIds
  await db.collection('users').updateOne(
    { _id: adminUser._id },
    { $set: { roleIds: [roleMap['Admin']] } }
  );

  // Seed staff members
  const staffDefs = [
    { name: 'Suresh Sales Executive', email: 'sales1@gmail.com', phone: '+91 98480 30001', role: 'Sales Executive', userRole: 'SALES_EXECUTIVE' },
    { name: 'Kavita Fleet Supervisor', email: 'fleet.manager@tenant.local', phone: '+91 98480 30002', role: 'Fleet Manager', userRole: 'STAFF' },
    { name: 'Arun Booking Specialist', email: 'booking.agent@tenant.local', phone: '+91 98480 30003', role: 'Booking Agent', userRole: 'STAFF' },
    { name: 'Srinivas Finance Officer', email: 'accountant@tenant.local', phone: '+91 98480 30004', role: 'Accountant', userRole: 'STAFF' },
    { name: 'Manish Dispatch Controller', email: 'dispatch@tenant.local', phone: '+91 98480 30005', role: 'Operations Dispatcher', userRole: 'STAFF' },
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
        tokenVersion: 0,
        activeBranchId: 'all',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      staffUserIds.push(String(ins.insertedId));
    } else {
      await db.collection('users').updateOne(
        { _id: u._id },
        {
          $set: {
            name: s.name,
            passwordHash,
            role: s.userRole,
            roleIds: [roleMap[s.role] || roleMap['Admin']],
            status: 'active',
            isLocked: false,
            failedLoginAttempts: 0,
            updatedAt: new Date(),
          },
        }
      );
      staffUserIds.push(String(u._id));
    }
  }

  // -------------------------------------------------------------
  // 5. FLEET - CATEGORIES & 16 VEHICLES
  // -------------------------------------------------------------
  console.log('5. Seeding Fleet Vehicles...');
  // Clean existing vehicles for this tenant to avoid duplicate registration conflicts
  await db.collection('vehicles').deleteMany({ companyId: TARGET_COMPANY_ID });

  const vehicleModels = [
    { make: 'Hyundai', model: 'Creta', variant: 'SX (O) 1.5 Petrol', category: 'cat-suv', catName: 'Premium SUV', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Available', reg: 'TS-09-EA-1001', km: 14200 },
    { make: 'Toyota', model: 'Innova Crysta', variant: '2.4 ZX 7S', category: 'cat-muv', catName: 'Multi-Utility Van', seats: 7, fuel: 'Diesel', trans: 'Automatic', status: 'Assigned', reg: 'TS-09-EA-1002', km: 38400 },
    { make: 'Mahindra', model: 'XUV700', variant: 'AX7 Luxury Pack AWD', category: 'cat-suv', catName: 'Premium SUV', seats: 7, fuel: 'Diesel', trans: 'Automatic', status: 'On Trip', reg: 'TS-09-EA-1003', km: 21600 },
    { make: 'Tata', model: 'Nexon EV', variant: 'Max Empowered+ LR', category: 'cat-ev', catName: 'Electric Vehicle (EV)', seats: 5, fuel: 'Electric', trans: 'Automatic', status: 'Available', reg: 'TS-09-EA-1004', km: 9400 },
    { make: 'Honda', model: 'City', variant: 'ZX e:HEV Hybrid', category: 'cat-sedan', catName: 'Executive Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Reserved', reg: 'TS-09-EA-1005', km: 18300 },
    { make: 'BMW', model: '3 Series', variant: '330Li M Sport Gran Limousine', category: 'cat-luxury', catName: 'Luxury Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Available', reg: 'TS-09-EA-1006', km: 11200 },
    { make: 'Mercedes-Benz', model: 'E-Class', variant: 'E 200 Exclusive', category: 'cat-luxury', catName: 'Luxury Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'On Trip', reg: 'TS-09-EA-1007', km: 27500 },
    { make: 'Maruti Suzuki', model: 'Dzire', variant: 'ZXi CNG', category: 'cat-sedan', catName: 'Economy Sedan', seats: 5, fuel: 'CNG', trans: 'Manual', status: 'Available', reg: 'TS-09-EA-1008', km: 42100 },
    { make: 'MG', model: 'ZS EV', variant: 'Exclusive Pro', category: 'cat-ev', catName: 'Electric Vehicle (EV)', seats: 5, fuel: 'Electric', trans: 'Automatic', status: 'Maintenance', reg: 'TS-09-EA-1009', km: 16800 },
    { make: 'Toyota', model: 'Fortuner', variant: '4x4 AT Diesel', category: 'cat-suv', catName: 'Premium SUV', seats: 7, fuel: 'Diesel', trans: 'Automatic', status: 'Assigned', reg: 'TS-09-EA-1010', km: 31000 },
    { make: 'Audi', model: 'A6', variant: '45 TFSI Technology', category: 'cat-luxury', catName: 'Luxury Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Available', reg: 'TS-09-EA-1011', km: 15400 },
    { make: 'Kia', model: 'Carens', variant: 'Luxury Plus 1.5 Diesel', category: 'cat-muv', catName: 'Multi-Utility Van', seats: 7, fuel: 'Diesel', trans: 'Automatic', status: 'Available', reg: 'TS-09-EA-1012', km: 19800 },
    { make: 'Hyundai', model: 'Ioniq 5', variant: 'Long Range RWD', category: 'cat-ev', catName: 'Electric Vehicle (EV)', seats: 5, fuel: 'Electric', trans: 'Automatic', status: 'Reserved', reg: 'TS-09-EA-1013', km: 7200 },
    { make: 'Skoda', model: 'Superb', variant: 'Laurin & Klement 2.0 TSI', category: 'cat-luxury', catName: 'Luxury Sedan', seats: 5, fuel: 'Petrol', trans: 'Automatic', status: 'Available', reg: 'TS-09-EA-1014', km: 22400 },
    { make: 'Maruti Suzuki', model: 'Ertiga', variant: 'ZXi 1.5 Smart Hybrid', category: 'cat-muv', catName: 'Multi-Utility Van', seats: 7, fuel: 'Petrol', trans: 'Manual', status: 'Inactive', reg: 'TS-09-EA-1015', km: 48900 },
    { make: 'Tata', model: 'Safari', variant: 'Accomplished+ 6S Dark', category: 'cat-suv', catName: 'Premium SUV', seats: 6, fuel: 'Diesel', trans: 'Automatic', status: 'Available', reg: 'TS-09-EA-1016', km: 13700 },
  ];

  const vehicleIds = [];
  const vehicleDocs = [];
  for (let i = 0; i < vehicleModels.length; i++) {
    const vm = vehicleModels[i];
    const vId = new mongoose.Types.ObjectId();
    vehicleIds.push(String(vId));

    // Expiry date staggered (some within 30 days for Documents desk)
    const isExpiringSoon = i === 0 || i === 4;
    const insuranceExpiry = isExpiringSoon
      ? new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0]
      : new Date(Date.now() + 240 * 86400000).toISOString().split('T')[0];

    vehicleDocs.push({
      _id: vId,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      registrationNumber: vm.reg,
      make: vm.make,
      model: vm.model,
      variant: vm.variant,
      year: 2024,
      color: ['Pearl White', 'Obsidian Black', 'Titanium Grey', 'Royal Blue'][i % 4],
      fuelType: vm.fuel,
      transmission: vm.trans,
      seats: vm.seats,
      luggageCapacity: vm.seats > 5 ? 4 : 3,
      categoryId: vm.category,
      featureIds: ['feat-gps', 'feat-sunroof', 'feat-dashcam', 'feat-bluetooth', 'feat-leather'],
      status: vm.status,
      currentKm: vm.km,
      documents: [
        { type: 'Registration Certificate (RC)', expiry: '2034-03-31', fileUrl: '/uploads/sample-rc.pdf' },
        { type: 'Comprehensive Insurance', expiry: insuranceExpiry, fileUrl: '/uploads/sample-insurance.pdf' },
        { type: 'Pollution Under Control (PUC)', expiry: new Date(Date.now() + 25 * 86400000).toISOString().split('T')[0], fileUrl: '/uploads/sample-puc.pdf' },
        { type: 'Commercial Fitness Permit', expiry: '2028-09-30', fileUrl: '/uploads/sample-fitness.pdf' },
      ],
      maintenance: [
        { type: 'Regular Service & Engine Oil Flush', date: '2026-07-15', odometer: vm.km - 4000, cost: 4800, vendor: 'Authorized Service Hub' },
        { type: 'Wheel Alignment & Balancing', date: '2026-08-20', odometer: vm.km - 1000, cost: 1500, vendor: 'Speedy Tyres' },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }
  await db.collection('vehicles').insertMany(vehicleDocs);
  console.log(`  -> Seeded ${vehicleDocs.length} vehicles.`);

  // -------------------------------------------------------------
  // 6. FLEET - DRIVERS & DRIVER USER ACCOUNTS
  // -------------------------------------------------------------
  console.log('6. Seeding Drivers...');
  await db.collection('drivers').deleteMany({ companyId: TARGET_COMPANY_ID });

  const driverRoster = [
    { name: 'Ramesh Kumar', phone: '+91 98480 50001', email: 'ramesh.driver@tenant.local', license: 'DL-0920150012341', exp: 8, rating: 4.9, status: 'Available' },
    { name: 'Suresh Reddy', phone: '+91 98480 50002', email: 'suresh.driver@tenant.local', license: 'DL-0920160023452', exp: 6, rating: 4.8, status: 'On Duty' },
    { name: 'Mohammad Arif', phone: '+91 98480 50003', email: 'arif.driver@tenant.local', license: 'DL-0920170034563', exp: 10, rating: 5.0, status: 'Assigned' },
    { name: 'Venkat Rao', phone: '+91 98480 50004', email: 'venkat.driver@tenant.local', license: 'DL-0920180045674', exp: 5, rating: 4.7, status: 'Available' },
    { name: 'Praveen Nair', phone: '+91 98480 50005', email: 'praveen.driver@tenant.local', license: 'DL-0920190056785', exp: 7, rating: 4.9, status: 'On Duty' },
    { name: 'Anand Sharma', phone: '+91 98480 50006', email: 'anand.driver@tenant.local', license: 'DL-0920200067896', exp: 9, rating: 4.8, status: 'Available' },
    { name: 'Rajesh Varma', phone: '+91 98480 50007', email: 'rajesh.driver@tenant.local', license: 'DL-0920210078907', exp: 4, rating: 4.6, status: 'Off Duty' },
    { name: 'Vijay Krishna', phone: '+91 98480 50008', email: 'vijay.driver@tenant.local', license: 'DL-0920220089018', exp: 8, rating: 4.9, status: 'Available' },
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
      city: 'Hyderabad',
      name: d.name,
      phone: d.phone,
      email: d.email,
      gender: 'Male',
      address: `House No. ${10 + i}/B, Madhapur, Hyderabad`,
      licenseNumber: d.license,
      licenseType: 'Commercial Heavy & Light (LMV/HMV)',
      licenseExpiry: new Date(Date.now() + 720 * 86400000),
      drivingExperienceYears: d.exp,
      preferredShift: i % 2 === 0 ? 'Day Shift (06:00 - 18:00)' : 'Night Shift (18:00 - 06:00)',
      policeVerificationStatus: 'Cleared ✓',
      backgroundCheckStatus: 'Passed',
      status: d.status,
      availability: d.status === 'Available',
      rating: d.rating,
      payStructure: 'Monthly Base + Batta Allowance',
      baseSalary: 22000 + i * 1500,
      hourlyRate: 150,
      bankAccountNumber: `5010045892${10 + i}`,
      ifscCode: 'HDFC0001234',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Also ensure driver login account
    await db.collection('users').updateOne(
      { companyId: TARGET_COMPANY_ID, email: d.email },
      {
        $set: {
          name: d.name,
          phone: d.phone,
          passwordHash,
          status: 'active',
          role: 'DRIVER',
          roleIds: [roleMap['Driver']],
          tokenVersion: 0,
          branchIds: [branchIds[i % branchIds.length]],
          allBranches: true,
          updatedAt: new Date(),
        },
        $setOnInsert: { _id: new mongoose.Types.ObjectId(), createdAt: new Date() },
      },
      { upsert: true }
    );
  }
  await db.collection('drivers').insertMany(driverDocs);
  console.log(`  -> Seeded ${driverDocs.length} drivers.`);

  // -------------------------------------------------------------
  // 7. CRM - CUSTOMERS (20 Customers: Individual & Corporate)
  // -------------------------------------------------------------
  console.log('7. Seeding CRM Customers...');
  await db.collection('customers').deleteMany({ companyId: TARGET_COMPANY_ID });

  const customerDefs = [
    { name: 'Karthik Iyer', phone: '+91 98481 00001', email: 'karthik.iyer@gmail.com', city: 'Hyderabad', isCorp: false },
    { name: 'Priya Sharma', phone: '+91 98481 00002', email: 'priya.sharma@yahoo.com', city: 'Hyderabad', isCorp: false },
    { name: 'Vikram Malhotra', phone: '+91 98481 00003', email: 'vikram.malhotra@outlook.com', city: 'Hyderabad', isCorp: false },
    { name: 'Ananya Roy', phone: '+91 98481 00004', email: 'ananya.roy@gmail.com', city: 'Hyderabad', isCorp: false },
    { name: 'Rajesh Khanna', phone: '+91 98481 00005', email: 'rajesh.khanna@gmail.com', city: 'Hyderabad', isCorp: false },
    { name: 'Neha Gupta', phone: '+91 98481 00006', email: 'neha.gupta@rediffmail.com', city: 'Hyderabad', isCorp: false },
    { name: 'Aditya Varma', phone: '+91 98481 00007', email: 'aditya.varma@gmail.com', city: 'Hyderabad', isCorp: false },
    { name: 'Sneha Patil', phone: '+91 98481 00008', email: 'sneha.patil@gmail.com', city: 'Hyderabad', isCorp: false },
    { name: 'Rohan Deshmukh', phone: '+91 98481 00009', email: 'rohan.deshmukh@gmail.com', city: 'Hyderabad', isCorp: false },
    { name: 'Pooja Mehta', phone: '+91 98481 00010', email: 'pooja.mehta@gmail.com', city: 'Hyderabad', isCorp: false },
    { name: 'InfoTech Global Pvt Ltd', phone: '+91 98481 00011', email: 'travel@infotechglobal.com', city: 'Hyderabad', isCorp: true, gst: '36AAACI1234F1Z1' },
    { name: 'CyberCity Ventures LLC', phone: '+91 98481 00012', email: 'procurement@cybercity.io', city: 'Hyderabad', isCorp: true, gst: '36AABCC5678J1Z2' },
    { name: 'Zenith Logistics LLP', phone: '+91 98481 00013', email: 'admin@zenithlogistics.in', city: 'Hyderabad', isCorp: true, gst: '36AACCD9012K1Z3' },
    { name: 'Deccan Pharma Solutions', phone: '+91 98481 00014', email: 'mobility@deccanpharma.com', city: 'Hyderabad', isCorp: true, gst: '36AAEFD3456L1Z4' },
    { name: 'Telangana Tech Hub', phone: '+91 98481 00015', email: 'admin@t-techhub.org', city: 'Hyderabad', isCorp: true, gst: '36AAGHT7890M1Z5' },
    { name: 'BlueSky Aviation Academy', phone: '+91 98481 00016', email: 'ops@blueskyaviation.in', city: 'Hyderabad', isCorp: true, gst: '36AAJKA2345N1Z6' },
    { name: 'Quantum Consulting Partners', phone: '+91 98481 00017', email: 'billing@quantumconsult.in', city: 'Hyderabad', isCorp: true, gst: '36AAKLM6789P1Z7' },
    { name: 'Nova Fintech Labs', phone: '+91 98481 00018', email: 'facilities@novafintech.com', city: 'Hyderabad', isCorp: true, gst: '36AAMNO0123Q1Z8' },
    { name: 'Paramount Media House', phone: '+91 98481 00019', email: 'production@paramountmedia.in', city: 'Hyderabad', isCorp: true, gst: '36AAPQR4567R1Z9' },
    { name: 'Sunrise Agro Enterprises', phone: '+91 98481 00020', email: 'directors@sunriseagro.in', city: 'Hyderabad', isCorp: true, gst: '36AARST8901S1ZA' },
  ];

  const customerIds = [];
  const customerDocs = [];
  for (let i = 0; i < customerDefs.length; i++) {
    const c = customerDefs[i];
    const custId = new mongoose.Types.ObjectId();
    customerIds.push(String(custId));
    const custNum = `CUST-${String(i + 1).padStart(5, '0')}`;

    customerDocs.push({
      _id: custId,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      city: c.city,
      customerNumber: custNum,
      name: c.name,
      phone: c.phone,
      email: c.email,
      address: `${c.isCorp ? 'Cyber Towers Level ' + (i + 1) : 'Flat ' + (100 + i) + ', Fortune Towers'}, Hitec City, Hyderabad`,
      tags: c.isCorp ? ['Corporate', 'High-Volume', 'GST Verified'] : ['Retail', 'Frequent Traveler'],
      status: 'active',
      referralCode: `REF${c.name.slice(0, 4).toUpperCase()}${100 + i}`,
      corporateGst: c.isCorp ? { gstin: c.gst, legalName: c.name, tradeName: c.name } : undefined,
      savedKyc: {
        drivingLicenseNumber: `DL-TS-2018-${String(i + 1).padStart(7, '0')}`,
        aadhaarMasked: `XXXX-XXXX-${String(1000 + i).slice(-4)}`,
        status: 'verified',
        verifiedAt: new Date(),
      },
      dpdpConsentGiven: true,
      dpdpConsentAt: new Date(),
      createdAt: new Date(Date.now() - (60 - i) * 86400000),
      updatedAt: new Date(),
    });
  }
  await db.collection('customers').insertMany(customerDocs);
  console.log(`  -> Seeded ${customerDocs.length} customers.`);

  // -------------------------------------------------------------
  // 8. CRM - 22 LEADS & PIPELINE & FOLLOW-UPS & ACTIVITIES
  // -------------------------------------------------------------
  console.log('8. Seeding CRM Leads, Pipeline & Follow-ups...');
  await db.collection('leads').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('followups').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('leadactivities').deleteMany({ companyId: TARGET_COMPANY_ID });

  const leadStatuses = ['New', 'Contacted', 'Qualified', 'Quote Sent', 'Negotiation', 'Confirmed', 'Lost', 'Cancelled'];
  const leadSources = ['website', 'google_ads', 'walk_in', 'referral', 'phone_inquiry', 'corporate_partner', 'social_media'];
  const leadPriorities = ['low', 'medium', 'high', 'urgent'];

  const leadDocs = [];
  const leadIds = [];
  const followupDocs = [];
  const activityDocs = [];

  for (let i = 0; i < 22; i++) {
    const leadId = new mongoose.Types.ObjectId();
    leadIds.push(String(leadId));
    const leadNum = `LD-${String(i + 1).padStart(6, '0')}`;
    const cust = customerDefs[i % customerDefs.length];
    const status = leadStatuses[i % leadStatuses.length];
    const priority = leadPriorities[i % leadPriorities.length];
    const source = leadSources[i % leadSources.length];
    const estVal = 3500 + ((i * 3700) % 65000);

    leadDocs.push({
      _id: leadId,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      leadNumber: leadNum,
      source,
      sourceDetails: { campaign: 'Hyderabad Luxury Fleet 2026', medium: source },
      customerId: customerIds[i % customerIds.length],
      name: cust.name,
      phone: cust.phone,
      email: cust.email,
      pickup: 'RGIA Airport Terminal Desk',
      drop: 'Financial District, Gachibowli',
      travelDate: new Date(Date.now() + (i - 5) * 86400000),
      pickupTime: '10:30 AM',
      passengers: (i % 5) + 1,
      vehicleCategory: ['Premium SUV', 'Executive Sedan', 'Luxury Sedan', 'Multi-Utility Van'][i % 4],
      tripType: ['Airport Transfer', 'Daily Rental', 'Outstation', 'Corporate Mobility'][i % 4],
      estimatedValue: estVal,
      priority,
      status,
      assignedUserId: i % 2 === 0 ? staffUserIds[0] : staffUserIds[i % staffUserIds.length],
      tags: [priority.toUpperCase(), source],
      notes: `Prospective booking inquiry for ${cust.name}. Interested in premium chauffeur experience.`,
      lastContactedAt: new Date(Date.now() - (i % 4) * 86400000),
      nextFollowUpAt: new Date(Date.now() + ((i % 3) - 1) * 86400000),
      lostReason: status === 'Lost' ? 'Competitor offered lower rate' : undefined,
      createdAt: new Date(Date.now() - (30 - i) * 86400000),
      updatedAt: new Date(),
    });

    // Follow-ups for every lead
    const fuStatus = i % 4 === 0 ? 'pending' : (i % 4 === 1 ? 'completed' : (i % 4 === 2 ? 'rescheduled' : 'pending'));
    followupDocs.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      leadId: String(leadId),
      customerId: customerIds[i % customerIds.length],
      assignedUserId: i % 2 === 0 ? staffUserIds[0] : staffUserIds[i % staffUserIds.length],
      dueAt: new Date(Date.now() + ((i % 5) - 2) * 86400000),
      status: fuStatus,
      note: `Follow-up call regarding trip itinerary and vehicle selection for ${leadNum}.`,
      outcome: fuStatus === 'completed' ? ['connected', 'quote-requested', 'confirmed'][i % 3] : undefined,
      completedAt: fuStatus === 'completed' ? new Date() : undefined,
      completedBy: fuStatus === 'completed' ? staffUserIds[i % staffUserIds.length] : undefined,
      createdAt: new Date(Date.now() - (25 - i) * 86400000),
      updatedAt: new Date(),
    });

    // Activity timeline
    activityDocs.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      leadId: String(leadId),
      type: 'status_changed',
      message: `Lead status updated to ${status}`,
      meta: { newStatus: status, priority },
      createdBy: staffUserIds[i % staffUserIds.length],
      createdAt: new Date(Date.now() - (20 - i) * 86400000),
    });
    activityDocs.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      leadId: String(leadId),
      type: 'call_logged',
      message: `Outbound discussion with ${cust.name}`,
      meta: { durationSec: 180 + i * 20 },
      createdBy: staffUserIds[i % staffUserIds.length],
      createdAt: new Date(Date.now() - (15 - i) * 86400000),
    });
  }

  await db.collection('leads').insertMany(leadDocs);
  await db.collection('followups').insertMany(followupDocs);
  await db.collection('leadactivities').insertMany(activityDocs);
  console.log(`  -> Seeded ${leadDocs.length} leads across all statuses.`);
  console.log(`  -> Seeded ${followupDocs.length} follow-ups & ${activityDocs.length} lead activities.`);

  // -------------------------------------------------------------
  // 9. PACKAGES & PLANS
  // -------------------------------------------------------------
  console.log('9. Seeding Rental Packages...');
  await db.collection('rentalpackages').deleteMany({ companyId: TARGET_COMPANY_ID });

  const packageDefs = [
    { name: 'Local City Express (4 Hrs / 40 Km)', vehicleCategory: 'Executive Sedan', tripType: 'Local', hours: 4, km: 40, basePrice: 1800, extraKmRate: 18, extraHourRate: 200, driverAllowance: 0 },
    { name: 'Full Day City Tour (8 Hrs / 80 Km)', vehicleCategory: 'Premium SUV', tripType: 'Local', hours: 8, km: 80, basePrice: 3200, extraKmRate: 20, extraHourRate: 250, driverAllowance: 300 },
    { name: 'Airport Shuttle Direct (RGIA Hub)', vehicleCategory: 'Executive Sedan', tripType: 'Airport Transfer', hours: 3, km: 45, basePrice: 1400, extraKmRate: 18, extraHourRate: 200, driverAllowance: 0 },
    { name: 'Outstation Intercity Gateway (Roundtrip)', vehicleCategory: 'Premium SUV', tripType: 'Outstation', hours: 24, km: 250, basePrice: 4500, extraKmRate: 22, extraHourRate: 300, driverAllowance: 500, driverPerDay: 500 },
    { name: 'Weekend Leisure Escape (3 Days / 600 Km)', vehicleCategory: 'Luxury Sedan', tripType: 'Outstation', hours: 72, km: 600, basePrice: 14500, extraKmRate: 28, extraHourRate: 400, driverAllowance: 1500, driverPerDay: 500 },
    { name: 'Corporate Chauffeur Dedicated (12 Hrs / 120 Km)', vehicleCategory: 'Luxury Sedan', tripType: 'Corporate', hours: 12, km: 120, basePrice: 5800, extraKmRate: 30, extraHourRate: 400, driverAllowance: 600 },
    { name: 'Self-Drive 24 Hr Freedom Unlimited', vehicleCategory: 'Executive Sedan', tripType: 'Self-Drive', hours: 24, km: 300, basePrice: 2800, extraKmRate: 16, extraHourRate: 200, driverAllowance: 0 },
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
      city: 'Hyderabad',
      ...packageDefs[i],
      active: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }
  await db.collection('rentalpackages').insertMany(packageDocs);
  console.log(`  -> Seeded ${packageDocs.length} rental packages.`);

  // -------------------------------------------------------------
  // 10. QUOTES (15 Quotes)
  // -------------------------------------------------------------
  console.log('10. Seeding Quotes...');
  await db.collection('quotes').deleteMany({ companyId: TARGET_COMPANY_ID });

  const quoteStatuses = ['Draft', 'Sent', 'Accepted', 'Rejected', 'Expired', 'Converted'];
  const quoteDocs = [];
  const quoteIds = [];

  for (let i = 0; i < 15; i++) {
    const qId = new mongoose.Types.ObjectId();
    quoteIds.push(String(qId));
    const quoteNum = `QT-${String(i + 1).padStart(6, '0')}`;
    const qStatus = quoteStatuses[i % quoteStatuses.length];
    const pkg = packageDefs[i % packageDefs.length];
    const subtotal = pkg.basePrice + (i * 200);
    const tax = Math.round(subtotal * 0.18);
    const total = subtotal + tax;

    quoteDocs.push({
      _id: qId,
      quoteNumber: quoteNum,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      customerId: customerIds[i % customerIds.length],
      leadId: leadIds[i % leadIds.length],
      trip: {
        pickup: 'RGIA Airport Hub',
        drop: 'Hitec City Mindspace',
        pickupDate: new Date(Date.now() + (i * 86400000)).toISOString(),
        returnDate: new Date(Date.now() + (i * 86400000) + 86400000).toISOString(),
      },
      vehicleCategory: pkg.vehicleCategory,
      packageId: packageIds[i % packageIds.length],
      withDriver: pkg.tripType !== 'Self-Drive',
      lineItems: [
        { label: pkg.name, amount: pkg.basePrice },
        { label: 'Driver Bata & Fuel Surcharge', amount: pkg.driverAllowance || 0 },
        { label: 'GST (18%)', amount: tax },
      ],
      subtotal,
      discount: 0,
      tax,
      total,
      validityUntil: new Date(Date.now() + 14 * 86400000),
      status: qStatus,
      createdAt: new Date(Date.now() - (20 - i) * 86400000),
      updatedAt: new Date(),
    });
  }
  await db.collection('quotes').insertMany(quoteDocs);
  console.log(`  -> Seeded ${quoteDocs.length} quotes.`);

  // -------------------------------------------------------------
  // 11. 50 BOOKINGS (All Statuses, Contracts, Handover/Inspection)
  // -------------------------------------------------------------
  console.log('11. Seeding 50 Bookings with Contracts & Handover Inspections...');
  await db.collection('bookings').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('rides').deleteMany({ companyId: TARGET_COMPANY_ID });

  const bookingStatuses = [
    // 50 total records evenly distributed
    'Draft', 'Draft', 'Draft',
    'Pending', 'Pending', 'Pending', 'Pending',
    'Confirmed', 'Confirmed', 'Confirmed', 'Confirmed', 'Confirmed', 'Confirmed',
    'Driver Assigned', 'Driver Assigned', 'Driver Assigned', 'Driver Assigned',
    'Driver Accepted', 'Driver Accepted', 'Driver Accepted', 'Driver Accepted',
    'Driver Arrived', 'Driver Arrived', 'Driver Arrived',
    'Ride Started', 'Ride Started', 'Ride Started', 'Ride Started',
    'Ride In Progress', 'Ride In Progress', 'Ride In Progress', 'Ride In Progress',
    'Completed', 'Completed', 'Completed', 'Completed', 'Completed',
    'Completed', 'Completed', 'Completed', 'Completed', 'Completed',
    'Completed', 'Completed', 'Completed', 'Completed',
    'Cancelled', 'Cancelled', 'Cancelled', 'Cancelled',
    'No Show', 'No Show',
    'Refunded', 'Refunded',
  ]; // Length 54 -> will truncate or use 50 exact

  const bookingDocs = [];
  const bookingIds = [];
  const rideDocs = [];

  const sampleSignSvg = `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><path d="M 10 80 Q 95 10 180 80 T 290 20" stroke="%230f172a" fill="transparent" stroke-width="3"/></svg>`;

  for (let i = 0; i < 50; i++) {
    const bId = new mongoose.Types.ObjectId();
    bookingIds.push(String(bId));
    const bNum = `BK-${String(i + 1).padStart(6, '0')}`;
    const status = bookingStatuses[i % bookingStatuses.length];
    const isSelfDrive = i % 4 === 0;
    const vIdx = i % vehicleIds.length;
    const dIdx = i % driverIds.length;
    const cIdx = i % customerIds.length;
    const pkgIdx = i % packageDefs.length;
    const pkg = packageDefs[pkgIdx];
    const customer = customerDefs[cIdx];
    const driver = driverRoster[dIdx];
    const vehicle = vehicleModels[vIdx];

    const fare = Math.round(pkg.basePrice * (1 + (i % 3) * 0.4));
    const tax = Math.round(fare * 0.18);
    const total = fare + tax;

    let paid = 0;
    let balance = total;
    if (['Completed', 'Ride In Progress', 'Ride Started', 'Driver Arrived'].includes(status)) {
      paid = total;
      balance = 0;
    } else if (['Confirmed', 'Driver Assigned', 'Driver Accepted'].includes(status)) {
      paid = Math.round(total * 0.5); // 50% advance
      balance = total - paid;
    } else if (['Refunded'].includes(status)) {
      paid = total;
      balance = 0;
    }

    const scheduledDate = new Date(Date.now() + (i - 20) * 86400000);
    const hmac = crypto.createHmac('sha256', process.env.JWT_ACCESS_SECRET || 'wh-handshake-secret')
      .update(`${TARGET_COMPANY_ID}:${bNum}:${i}`)
      .digest('hex')
      .substring(0, 16);
    const qrPassToken = `QR-${bNum}-${hmac}`;

    // Contract state
    const hasSignedContract = ['Confirmed', 'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress', 'Completed'].includes(status);
    const digitalContract = {
      contractNumber: `RA-2026-${bNum}`,
      status: hasSignedContract ? 'Signed' : 'Draft',
      customerName: customer.name,
      customerPhone: customer.phone,
      termsVersion: 'v1.0.2-standard',
      termsAccepted: hasSignedContract,
      signedAt: hasSignedContract ? new Date(scheduledDate.getTime() - 3600000) : undefined,
      signedIp: '122.175.45.102',
      signatureDataUrl: hasSignedContract ? sampleSignSvg : undefined,
    };

    // Handover checklist
    const hasPickupHandover = ['Ride Started', 'Ride In Progress', 'Completed'].includes(status);
    const hasReturnHandover = status === 'Completed';

    const pickupHandover = hasPickupHandover ? {
      odometer: 14000 + i * 250,
      fuelLevel: '100% / Full Tank',
      checklist: { tyres: true, lights: true, spareTyre: true, documents: true, cleanInterior: true },
      damages: i % 3 === 0 ? ['Minor stone chip on front bumper'] : [],
      notes: 'Vehicle inspected and keys handed over in pristine condition.',
      completedAt: scheduledDate,
      inspectedBy: driver.name,
    } : undefined;

    const returnHandover = hasReturnHandover ? {
      odometer: 14000 + i * 250 + 120,
      fuelLevel: '95% / Near Full',
      checklist: { tyres: true, lights: true, spareTyre: true, documents: true, cleanInterior: true },
      damages: i % 3 === 0 ? ['Minor stone chip on front bumper'] : [],
      notes: 'Vehicle returned safely with zero new damages. Escrow security deposit cleared.',
      completedAt: new Date(scheduledDate.getTime() + 86400000),
      inspectedBy: driver.name,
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
        pickup: 'RGIA Shamshabad Airport Hub',
        drop: 'Hitec City Mindspace Circle',
        pickupAddress: 'Terminal 1 Arrivals Island, Shamshabad, Hyderabad',
        dropAddress: 'Building 12B, Mindspace, Madhapur, Hyderabad',
        startDateTime: scheduledDate,
        returnAt: new Date(scheduledDate.getTime() + 86400000),
      },
      vehicleId: vehicleIds[vIdx],
      driverId: isSelfDrive ? undefined : driverIds[dIdx],
      withDriver: !isSelfDrive,
      packageId: packageIds[pkgIdx],
      pricingSnapshot: {
        categoryName: vehicle.catName,
        baseRate: pkg.basePrice,
        days: 1,
        taxes: tax,
        discount: 0,
        total,
        lineItems: [
          { label: pkg.name, amount: pkg.basePrice },
          { label: 'GST (18%)', amount: tax },
        ],
      },
      discountSnapshot: { discount: 0 },
      paymentSummary: {
        totalAmount: total,
        paid,
        balance,
        deposit: 5000,
        depositStatus: hasReturnHandover ? 'Refunded' : 'Held In Escrow',
      },
      status,
      cancellation: status === 'Cancelled' ? { reason: 'Client schedule change', cancelledAt: new Date(), by: 'Customer' } : undefined,
      pickupHandover,
      returnHandover,
      digitalContract,
      qrPassToken,
      notes: `Booking for ${customer.name} - ${vehicle.make} ${vehicle.model} (${vehicle.reg})`,
      scheduledAt: scheduledDate,
      estimatedHours: pkg.hours || 8,
      completedAt: status === 'Completed' ? new Date(scheduledDate.getTime() + 86400000) : undefined,
      createdAt: new Date(Date.now() - (45 - i) * 86400000),
      updatedAt: new Date(),
    });

    // Create a dispatch ride record for chauffeur bookings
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
        updatedAt: new Date(),
      });
    }
  }

  await db.collection('bookings').insertMany(bookingDocs);
  if (rideDocs.length > 0) {
    await db.collection('rides').insertMany(rideDocs);
  }
  console.log(`  -> Seeded ${bookingDocs.length} bookings covering ALL flow & terminal statuses.`);
  console.log(`  -> Seeded ${rideDocs.length} dispatch rides.`);

  // -------------------------------------------------------------
  // 12. FINANCE: 55 INVOICES & 55 PAYMENTS (Exceeding 50 records)
  // -------------------------------------------------------------
  console.log('12. Seeding 55 Invoices & 55 Payments...');
  await db.collection('invoices').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('payments').deleteMany({ companyId: TARGET_COMPANY_ID });

  const invoiceStatuses = ['Paid', 'Paid', 'Paid', 'Issued', 'Issued', 'Partially Paid', 'Draft', 'Cancelled'];
  const invoiceDocs = [];

  for (let i = 0; i < 50; i++) {
    const invNum = `INV-${String(i + 1).padStart(6, '0')}`;
    const invStatus = invoiceStatuses[i % invoiceStatuses.length];
    const bId = bookingIds[i];
    const cId = customerIds[i % customerIds.length];
    const cust = customerDefs[i % customerDefs.length];

    const subtotal = 2500 + (i * 450);
    const tax = Math.round(subtotal * 0.18);
    const total = subtotal + tax;
    const cgst = Math.round(tax / 2);
    const sgst = Math.round(tax / 2);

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
      customerId: cId,
      lineItems: [
        { description: 'Premium Vehicle Rental Service', hsnSac: '9966', rate: subtotal, qty: 1, amount: subtotal },
        { description: 'CGST @ 9%', amount: cgst },
        { description: 'SGST @ 9%', amount: sgst },
      ],
      subtotal,
      discount: 0,
      tax,
      total,
      paid,
      balance,
      sacCode: '9966',
      cgst,
      sgst,
      igst: 0,
      isInterstate: false,
      gstin: cust.gst || '36AAAAA0000A1Z5',
      status: invStatus,
      issuedAt: new Date(Date.now() - (40 - (i % 35)) * 86400000),
      createdBy: staffUserIds[i % staffUserIds.length],
      createdAt: new Date(Date.now() - (40 - (i % 35)) * 86400000),
      updatedAt: new Date(),
    };
    if (bId) {
      invDoc.bookingId = bId;
    }
    invoiceDocs.push(invDoc);
  }
  await db.collection('invoices').insertMany(invoiceDocs);
  console.log(`  -> Seeded ${invoiceDocs.length} invoices across all billing statuses.`);

  // Payments
  const paymentMethods = ['UPI', 'Card', 'NetBanking', 'Cash', 'Razorpay', 'BankTransfer'];
  const paymentStatuses = ['Paid', 'Paid', 'Paid', 'Paid', 'Pending', 'Processing', 'Failed', 'Partially Refunded', 'Refunded'];
  const paymentDocs = [];

  for (let i = 0; i < 55; i++) {
    const payNum = `PAY-${String(i + 1).padStart(6, '0')}`;
    const pStatus = paymentStatuses[i % paymentStatuses.length];
    const method = paymentMethods[i % paymentMethods.length];
    const bId = bookingIds[i % bookingIds.length];
    const cId = customerIds[i % customerIds.length];
    const amount = 2200 + (i * 380);

    paymentDocs.push({
      _id: new mongoose.Types.ObjectId(),
      paymentNumber: payNum,
      companyId: TARGET_COMPANY_ID,
      branchId: branchIds[i % branchIds.length],
      bookingId: bId,
      customerId: cId,
      amount,
      currency: 'INR',
      method,
      provider: method === 'Razorpay' ? 'razorpay' : (method === 'UPI' ? 'npci_upi' : 'bank_gateway'),
      providerReference: `pay_rzp_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 6)}`,
      idempotencyKey: `idemp_${payNum}_${i}`,
      status: pStatus,
      paidAt: ['Paid', 'Partially Refunded', 'Refunded'].includes(pStatus) ? new Date(Date.now() - (35 - (i % 30)) * 86400000) : undefined,
      notes: `Settlement for booking and security deposit ledger item ${payNum}`,
      createdBy: staffUserIds[i % staffUserIds.length],
      createdAt: new Date(Date.now() - (35 - (i % 30)) * 86400000),
      updatedAt: new Date(),
    });
  }
  await db.collection('payments').insertMany(paymentDocs);
  console.log(`  -> Seeded ${paymentDocs.length} payments across all payment modes & statuses.`);

  // -------------------------------------------------------------
  // 13. FINANCE: DISCOUNTS & OFFERS
  // -------------------------------------------------------------
  console.log('13. Seeding Discounts & Marketing Offers...');
  await db.collection('discounts').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('offers').deleteMany({ companyId: TARGET_COMPANY_ID });

  const discountDefs = [
    { code: 'WELCOME10', kind: 'percentage', value: 10, minAmount: 2000, maxDiscount: 1000, usageLimit: 500, active: true },
    { code: 'FIRST500', kind: 'fixed', value: 500, minAmount: 3000, usageLimit: 200, active: true },
    { code: 'CORPVIP', kind: 'percentage', value: 15, minAmount: 5000, maxDiscount: 3000, usageLimit: 1000, active: true },
    { code: 'WEEKEND20', kind: 'percentage', value: 20, minAmount: 4000, maxDiscount: 2000, usageLimit: 100, active: true },
    { code: 'EVGREEN', kind: 'fixed', value: 750, minAmount: 2500, usageLimit: 300, active: true },
    { code: 'SUMMERDRIVE', kind: 'percentage', value: 12, minAmount: 3500, maxDiscount: 1500, usageLimit: 400, active: true },
  ];

  const discountDocs = discountDefs.map(d => ({
    _id: new mongoose.Types.ObjectId(),
    companyId: TARGET_COMPANY_ID,
    ...d,
    usedCount: Math.floor(Math.random() * 45) + 5,
    validFrom: new Date(Date.now() - 30 * 86400000),
    validTo: new Date(Date.now() + 180 * 86400000),
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  await db.collection('discounts').insertMany(discountDocs);

  const offerDocs = [
    {
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      title: 'Monsoon Highway Getaway Special',
      description: 'Flat 15% discount on all SUV and Luxury bookings above 3 days travel.',
      discount: { percentage: 15, maxDiscount: 3500 },
      validFrom: new Date(),
      validTo: new Date(Date.now() + 60 * 86400000),
      status: 'active',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      title: 'Airport Express Transfer Flat Rate',
      description: 'Guaranteed Mercedes / BMW airport drops starting at flat ₹2,999.',
      discount: { flatPrice: 2999 },
      validFrom: new Date(),
      validTo: new Date(Date.now() + 90 * 86400000),
      status: 'active',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    {
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      title: 'CaaS Annual Lease Sign-up Bonus',
      description: 'Zero security deposit and 1 month free vehicle swap for annual subscriptions.',
      discount: { freeMonths: 1, zeroDeposit: true },
      validFrom: new Date(),
      validTo: new Date(Date.now() + 120 * 86400000),
      status: 'active',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  ];
  await db.collection('offers').insertMany(offerDocs);
  console.log(`  -> Seeded ${discountDocs.length} coupons & ${offerDocs.length} promotional offers.`);

  // -------------------------------------------------------------
  // 14. MARKETING: REWARDS & REFERRALS
  // -------------------------------------------------------------
  console.log('14. Seeding Rewards & Referrals...');
  await db.collection('rewardconfigs').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('rewardaccounts').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('rewardtxns').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('referralconfigs').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('referrals').deleteMany({ companyId: TARGET_COMPANY_ID });

  // Reward Config
  await db.collection('rewardconfigs').insertOne({
    companyId: TARGET_COMPANY_ID,
    spendRequired: 100,
    pointsEarned: 10,
    valuePerUnit: 0.5,
    maxRedemptionPct: 30,
    active: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  // Reward Accounts for each customer
  const rewardAccounts = [];
  const rewardTxns = [];
  for (let i = 0; i < customerIds.length; i++) {
    const earned = 500 + i * 250;
    const redeemed = i % 3 === 0 ? 200 : 0;
    const balance = earned - redeemed;

    rewardAccounts.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      customerId: customerIds[i],
      currentBalance: balance,
      lifetimeEarned: earned,
      lifetimeRedeemed: redeemed,
      createdAt: new Date(),
      updatedAt: new Date(),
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

    if (redeemed > 0) {
      rewardTxns.push({
        _id: new mongoose.Types.ObjectId(),
        companyId: TARGET_COMPANY_ID,
        customerId: customerIds[i],
        type: 'redeemed',
        points: -redeemed,
        balanceAfter: balance,
        description: 'Redeemed points against booking invoice discount',
        createdAt: new Date(Date.now() - 2 * 86400000),
      });
    }
  }
  await db.collection('rewardaccounts').insertMany(rewardAccounts);
  await db.collection('rewardtxns').insertMany(rewardTxns);

  // Referral Config & Referrals
  await db.collection('referralconfigs').insertOne({
    companyId: TARGET_COMPANY_ID,
    referrerPoints: 100,
    referredPoints: 50,
    minimumBooking: 1500,
    active: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const referralStages = ['Created', 'SignedUp', 'QualifyingBooking', 'Paid', 'RideCompleted', 'Rewarded'];
  const referralDocs = [];
  for (let i = 0; i < 10; i++) {
    referralDocs.push({
      _id: new mongoose.Types.ObjectId(),
      companyId: TARGET_COMPANY_ID,
      referrerCustomerId: customerIds[i % customerIds.length],
      referredCustomerId: customerIds[(i + 5) % customerIds.length],
      code: `REF-SRI-${1000 + i}`,
      qualifyingBookingId: bookingIds[i % bookingIds.length],
      status: referralStages[i % referralStages.length],
      createdAt: new Date(Date.now() - (20 - i) * 86400000),
      updatedAt: new Date(),
    });
  }
  await db.collection('referrals').insertMany(referralDocs);
  console.log(`  -> Seeded ${rewardAccounts.length} loyalty accounts, ${rewardTxns.length} txns, and ${referralDocs.length} referrals.`);

  // Reports must show REAL operational data only. Every collection reseeded
  // above is wiped-then-inserted, so stamp the whole set as demo seed rows.
  for (const col of ['customers', 'leads', 'bookings', 'rides', 'payments', 'rewardtxns', 'referrals']) {
    await db.collection(col).updateMany({ companyId: TARGET_COMPANY_ID }, { $set: { demoSeed: true } });
  }
  console.log('  -> Stamped demoSeed on transactional seed rows (excluded from reports).');

  // -------------------------------------------------------------
  // 15. CAAS SUBSCRIPTIONS (5 Plans & 10 Customer Subscriptions)
  // -------------------------------------------------------------
  console.log('15. Seeding CaaS Subscription Plans & Active Customer Subscriptions...');
  await db.collection('subscriptionplans').deleteMany({ companyId: TARGET_COMPANY_ID });
  await db.collection('customersubscriptions').deleteMany({ companyId: TARGET_COMPANY_ID });

  const planDefs = [
    {
      name: 'Economy Commuter Smart Pass',
      code: 'CAAS-ECO',
      tier: 'Economy',
      monthlyFee: 24999,
      includedKmPerMonth: 2000,
      allowedSwapsPerMonth: 1,
      extraKmChargeRate: 14,
      delayFeePerDay: 500,
      securityDeposit: 15000,
      eligibleVehicleClasses: ['Economy Sedan', 'Economy Hatchback'],
      description: 'Ideal for daily urban commute with guaranteed car replacement and maintenance included.',
    },
    {
      name: 'Executive Cruiser Mobility Plan',
      code: 'CAAS-EXEC',
      tier: 'Executive',
      monthlyFee: 44999,
      includedKmPerMonth: 2500,
      allowedSwapsPerMonth: 2,
      extraKmChargeRate: 18,
      delayFeePerDay: 800,
      securityDeposit: 25000,
      eligibleVehicleClasses: ['Executive Sedan', 'Premium SUV'],
      description: 'Premium sedans and 5-seater SUVs for working executives and business founders.',
    },
    {
      name: 'EV Green Sustainable Mobility',
      code: 'CAAS-EV',
      tier: 'Executive',
      monthlyFee: 34999,
      includedKmPerMonth: 2200,
      allowedSwapsPerMonth: 2,
      extraKmChargeRate: 15,
      delayFeePerDay: 700,
      securityDeposit: 20000,
      eligibleVehicleClasses: ['Electric Vehicle (EV)'],
      description: 'Zero emission, 100% electric fleet subscription with complimentary fast-charging credits.',
    },
    {
      name: 'Luxury Elite Limousine Club',
      code: 'CAAS-LUX',
      tier: 'Luxury',
      monthlyFee: 89999,
      includedKmPerMonth: 3000,
      allowedSwapsPerMonth: 3,
      extraKmChargeRate: 35,
      delayFeePerDay: 1500,
      securityDeposit: 50000,
      eligibleVehicleClasses: ['Luxury Sedan', 'Premium SUV'],
      description: 'Unlimited access to BMW, Mercedes, and Audi with doorstep concierge delivery and airport valet.',
    },
    {
      name: 'Supercar Weekend Syndicate',
      code: 'CAAS-SUPER',
      tier: 'Supercar',
      monthlyFee: 149999,
      includedKmPerMonth: 1500,
      allowedSwapsPerMonth: 4,
      extraKmChargeRate: 60,
      delayFeePerDay: 3000,
      securityDeposit: 100000,
      eligibleVehicleClasses: ['Luxury Sedan'],
      description: 'Ultra-exclusive weekend performance vehicle access with VIP track day privileges.',
    },
  ];

  const planDocs = [];
  const planIds = [];
  for (const p of planDefs) {
    const pId = new mongoose.Types.ObjectId();
    planIds.push(String(pId));
    planDocs.push({
      _id: pId,
      companyId: TARGET_COMPANY_ID,
      ...p,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }
  await db.collection('subscriptionplans').insertMany(planDocs);

  // Customer Subscriptions
  const subStatuses = ['Active', 'Active', 'Active', 'Active', 'Active', 'PendingSwap', 'PendingConfirmation', 'Paused', 'PendingReturn', 'Closed'];
  const subDocs = [];

  for (let i = 0; i < 10; i++) {
    const subId = new mongoose.Types.ObjectId();
    const cust = customerDefs[i % customerDefs.length];
    const plan = planDocs[i % planDocs.length];
    const veh = vehicleModels[i % vehicleModels.length];
    const status = subStatuses[i];

    const qrPassCode = `CAAS-QR-${cust.phone.slice(-4)}-${i + 1}`;

    subDocs.push({
      _id: subId,
      companyId: TARGET_COMPANY_ID,
      customerId: customerIds[i],
      customerName: cust.name,
      customerPhone: cust.phone,
      customerEmail: cust.email,
      planId: String(plan._id),
      planName: plan.name,
      status,
      currentVehicleId: vehicleIds[i % vehicleIds.length],
      currentVehicle: `${veh.make} ${veh.model} (${veh.reg})`,
      swapsUsedThisMonth: i % 2,
      durationMonths: (i % 6) + 1,
      qrPassCode,
      qrExpiresAt: new Date(Date.now() + 30 * 86400000),
      kycVerified: true,
      assignedByAdmin: true,
      currentPeriodStart: new Date(Date.now() - 15 * 86400000),
      currentPeriodEnd: new Date(Date.now() + 15 * 86400000),
      autoRenew: true,
      billingType: 'monthly',
      monthlyFee: plan.monthlyFee,
      paymentStatus: 'paid',
      swapHistory: i === 5 ? [
        {
          requestedAt: new Date(Date.now() - 2 * 86400000),
          fromVehicleId: vehicleIds[0],
          toVehicleId: vehicleIds[2],
          status: 'Pending',
          notes: 'Customer requested upgrade to 7-seater SUV for family vacation',
        }
      ] : [],
      pickupHandover: {
        odometer: 12000 + i * 500,
        fuelLevel: '100% / Full',
        checklist: { tyres: true, lights: true, documents: true, spareTyre: true, cleanInterior: true },
        verifiedAt: new Date(Date.now() - 15 * 86400000),
      },
      agreementSummary: {
        contractNumber: `CAAS-AGR-2026-${String(i + 1).padStart(4, '0')}`,
        signedAt: new Date(Date.now() - 15 * 86400000),
        status: 'Active',
      },
      createdAt: new Date(Date.now() - 30 * 86400000),
      updatedAt: new Date(),
    });
  }
  await db.collection('customersubscriptions').insertMany(subDocs);
  console.log(`  -> Seeded ${planDocs.length} CaaS plans & ${subDocs.length} customer subscriptions.`);

  // -------------------------------------------------------------
  // 16. SYNCHRONIZE SEQUENCE COUNTERS
  // -------------------------------------------------------------
  console.log('16. Synchronizing Sequence Counters...');
  const counterUpdates = [
    { key: `booking:${TARGET_COMPANY_ID}`, seq: 50 },
    { key: `invoice:${TARGET_COMPANY_ID}`, seq: 50 },
    { key: `payment:${TARGET_COMPANY_ID}`, seq: 55 },
    { key: `lead:${TARGET_COMPANY_ID}`, seq: 22 },
    { key: `customer:${TARGET_COMPANY_ID}`, seq: 20 },
    { key: `quote:${TARGET_COMPANY_ID}`, seq: 15 },
    { key: `ride:${TARGET_COMPANY_ID}`, seq: 30 },
  ];

  for (const c of counterUpdates) {
    await db.collection('counters').updateOne(
      { key: c.key },
      { $set: { seq: c.seq, updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } },
      { upsert: true }
    );
  }
  console.log('  -> Counters updated so UI creates next sequential items smoothly.');

  console.log('\n=============================================================');
  console.log(`🎉 ALL MODULES SEEDED SUCCESSFULLY FOR TENANT [${TARGET_COMPANY_ID}]!`);
  console.log(`=============================================================`);
  console.log(`Summary of Created Data:`);
  console.log(` • Tenant Admin:       ${adminUser.email} (Password: ${DEFAULT_PASSWORD})`);
  console.log(` • Staff & Drivers:     ${staffDefs.length} Staff + ${driverRoster.length} Professional Chauffeurs`);
  console.log(` • Roles & Branches:    ${roleDefs.length} Roles + ${branchDefs.length} Physical Hubs`);
  console.log(` • Fleet Vehicles:      ${vehicleDocs.length} Vehicles across 6 Categories`);
  console.log(` • CRM Leads:           ${leadDocs.length} Leads (All 8 Statuses + Pipeline + Follow-ups)`);
  console.log(` • CRM Customers:       ${customerDocs.length} Customers (Individual + Corporate GST)`);
  console.log(` • Packages & Quotes:   ${packageDocs.length} Packages + ${quoteDocs.length} Quotes`);
  console.log(` • Bookings (Target):   ${bookingDocs.length} Bookings (ALL statuses + E-Contracts + Inspections)`);
  console.log(` • Invoices (Target):   ${invoiceDocs.length} Invoices (All statuses: Paid, Issued, Partial)`);
  console.log(` • Payments (Target):   ${paymentDocs.length} Payments (All modes: UPI, Card, NetBanking, Razorpay)`);
  console.log(` • CaaS Subscriptions:  ${planDocs.length} Plans + ${subDocs.length} Active Subscriptions`);
  console.log(` • Marketing:           Loyalty Rewards Engine + 10 Referral Trackers`);
  console.log(`=============================================================\n`);

  await mongoose.disconnect();
}

runSeeder().catch((err) => {
  console.error('\n❌ SEEDING FAILED WITH ERROR:', err);
  process.exit(1);
});
