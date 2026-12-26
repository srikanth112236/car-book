/**
 * Marketplace demo data (dev/staging only).
 *
 * Usage: node scripts/seed-marketplace.js [companyId]
 * Requires MONGODB_URI in .env. Refuses to run against production.
 */
require('dotenv').config();
const mongoose = require('mongoose');

const companyId = process.argv[2] || process.env.SEED_COMPANY_ID || 'comp_demo_seed01';

if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') {
  console.error('Refusing to seed marketplace demo data in production.');
  process.exit(1);
}
if (!process.env.MONGODB_URI) {
  console.error('MONGODB_URI is required.');
  process.exit(1);
}

const now = new Date();
const id = (prefix) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const day = (n) => new Date(now.getTime() + n * 86400000);

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;

  const tenantSeller = {
    sellerId: id('sllr'),
    slug: `demo-fleet-co-${Date.now().toString(36)}`,
    displayName: 'Demo Fleet Co',
    type: 'tenant',
    contactName: 'Fleet Desk',
    phone: '+91 90000 11111',
    email: 'desk@demo-fleet.example',
    ownerCompanyId: companyId,
    tenantId: companyId,
    status: 'approved',
    marketplaceEnabled: true,
    rating: 4.6,
    kycVerifiedAt: now,
    payoutMethod: 'bank',
    vendorUserIds: [],
    createdAt: now,
    updatedAt: now,
  };
  const subSeller = {
    ...tenantSeller,
    sellerId: id('sllr'),
    slug: `demo-sub-vendor-${Date.now().toString(36)}`,
    displayName: 'Demo Sub Vendor',
    type: 'sub_vendor',
    contactName: 'Sub Vendor Desk',
    phone: '+91 90000 11113',
    email: 'desk@subvendor.example',
    parentSellerId: String(tenantSeller._id || tenantSeller.sellerId),
  };
  const independentSeller = {
    ...tenantSeller,
    sellerId: id('sllr'),
    slug: `demo-independent-${Date.now().toString(36)}`,
    displayName: 'Demo Independent Rentals',
    type: 'independent',
    contactName: 'Independent Desk',
    phone: '+91 90000 11114',
    email: 'desk@independent.example',
    tenantId: undefined,
    ownerCompanyId: `comp_independent_${Date.now().toString(36)}`,
  };
  // Owner-operator inside the demo catalog scope so all three operator
  // segments (tenant, sub-vendor, independent) render in the public rails.
  const demoOwnerOperatorSeller = {
    ...tenantSeller,
    sellerId: id('sllr'),
    slug: `demo-owner-operator-${Date.now().toString(36)}`,
    displayName: 'Demo Owner Operator',
    type: 'independent',
    contactName: 'Owner Operator',
    phone: '+91 90000 11115',
    email: 'owner@demo-fleet.example',
  };
  const sellers = [tenantSeller, subSeller, independentSeller, demoOwnerOperatorSeller];
  await db.collection('marketplace_sellers').insertMany(sellers);

  // Vendor login bound to the tenant seller so the vendor portal is testable.
  const bcrypt = require('bcryptjs');
  const vendorEmail = process.env.SEED_VENDOR_EMAIL || 'vendor@demo.local';
  const vendorPassword = process.env.SEED_VENDOR_PASSWORD || 'VedaVendor#2026!';
  const vendorRolePermissions = [
    'bookings.view', 'bookings.edit',
    'vehicles.view',
    'customers.view',
    'marketplace.listings.view', 'marketplace.listings.manage',
    'marketplace.settlements.view',
    'marketplace.disputes.view', 'marketplace.disputes.manage',
    'inspection.view',
    'reports.view',
    'notifications.view', 'branches.view',
  ];
  const vendorRole = await db.collection('roles').findOneAndUpdate(
    { companyId, name: 'Vendor Admin' },
    {
      $set: {
        companyId,
        name: 'Vendor Admin',
        description: 'Marketplace seller owner (seeded)',
        permissions: vendorRolePermissions,
        isSystem: true,
        status: 'active',
        updatedAt: now,
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true, returnDocument: 'after' },
  );
  const vendorRoleId = String(vendorRole.value?._id ?? vendorRole._id);
  const existingVendor = await db.collection('users').findOne({ companyId, email: vendorEmail });
  const vendorUserId = existingVendor
    ? String(existingVendor._id)
    : String(
        (
          await db.collection('users').insertOne({
            companyId,
            name: 'Demo Vendor Admin',
            email: vendorEmail,
            phone: '9000000001',
            passwordHash: await bcrypt.hash(vendorPassword, 10),
            role: 'VENDOR_ADMIN',
            roleIds: [vendorRoleId],
            branchIds: [],
            allBranches: true,
            status: 'active',
            emailVerified: true,
            createdAt: now,
            updatedAt: now,
          })
        ).insertedId,
      );
  await db.collection('users').updateOne(
    { _id: existingVendor?._id ?? new (require('mongoose').Types.ObjectId)(vendorUserId) },
    { $set: { role: 'VENDOR_ADMIN', roleIds: [vendorRoleId], status: 'active' } },
  );
  await db.collection('workspacememberships').updateOne(
    { userId: vendorUserId, companyId },
    {
      $set: {
        userId: vendorUserId,
        companyId,
        roleIds: [vendorRoleId],
        branchIds: [],
        allBranches: true,
        status: 'active',
        isOwner: false,
        updatedAt: now,
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true },
  );
  await db.collection('marketplace_sellers').updateOne(
    { sellerId: tenantSeller.sellerId },
    { $set: { vendorUserIds: [vendorUserId] } },
  );

  // All ten canonical asset classes, each with its own spec fields and rate presets.
  const SEED_CLASSES = {
    car: { specs: { seats: 5, fuelType: 'Petrol', transmission: 'Manual' }, dailyRate: 2500, hourlyRate: 350, weeklyRate: 14000, monthlyRate: 45000, instantBook: true, oneWay: true, oneWayFee: 1500 },
    bike: { specs: { engineCc: 150, fuelType: 'Petrol', transmission: 'Manual', helmetIncluded: true }, dailyRate: 2500, hourlyRate: 250, weeklyRate: 12000, monthlyRate: 40000, instantBook: false, oneWay: true, oneWayFee: 500 },
    threeWheeler: { specs: { seats: 3, fuelType: 'CNG', bodyType: 'Passenger' }, dailyRate: 1200, hourlyRate: 150, weeklyRate: 6500, monthlyRate: 36000, instantBook: false, oneWay: false, oneWayFee: 0 },
    tempo: { specs: { seats: 12, fuelType: 'Diesel', transmission: 'Manual', ac: true }, dailyRate: 4500, hourlyRate: 500, weeklyRate: 24000, monthlyRate: 90000, instantBook: false, oneWay: false, oneWayFee: 0 },
    bus: { specs: { seats: 40, fuelType: 'Diesel', bodyType: 'Staff', ac: true }, dailyRate: 12000, hourlyRate: 1200, weeklyRate: 65000, monthlyRate: 240000, instantBook: true, oneWay: false, oneWayFee: 0 },
    truck: { specs: { tonnage: 7.5, bodyType: 'Open', fuelType: 'Diesel', transmission: 'Manual' }, dailyRate: 6500, hourlyRate: 700, weeklyRate: 36000, monthlyRate: 130000, instantBook: false, oneWay: false, oneWayFee: 0 },
    trailer: { specs: { capacityTons: 20, trailerType: 'Flatbed', axles: 3 }, dailyRate: 5500, hourlyRate: 0, weeklyRate: 30000, monthlyRate: 100000, instantBook: false, oneWay: false, oneWayFee: 0 },
    jcb: { specs: { bucketCapacity: 0.9, maxLiftHeight: 4.2, operatorIncluded: true, attachment: 'Backhoe loader' }, dailyRate: 8000, hourlyRate: 950, weeklyRate: 42000, instantBook: false, oneWay: true, oneWayFee: 0, extra: { withDriver: true } },
    crane: { specs: { boomLength: 24, maxLiftTons: 20, craneType: 'Mobile', operatorIncluded: true }, dailyRate: 14000, hourlyRate: 1800, weeklyRate: 75000, instantBook: false, oneWay: false, oneWayFee: 0, extra: { withDriver: true } },
    equipment: { specs: { attachment: 'Diesel generator 5 kVA', powerRating: '5 kVA', operatorIncluded: false }, dailyRate: 1800, hourlyRate: 250, weeklyRate: 9000, monthlyRate: 40000, instantBook: false, oneWay: false, oneWayFee: 0 },
  };
  const effectiveDailyRate = (rp) => {
    const p = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
    const values = [p(rp.dailyRate), p(rp.weeklyRate) / 7, p(rp.monthlyRate) / 30, p(rp.hourlyRate) * 24].filter((n) => n > 0);
    return values.length ? Math.round(Math.min(...values) * 100) / 100 : undefined;
  };
  const listings = [];
  for (const seller of sellers) {
    for (const [assetClass, preset] of Object.entries(SEED_CLASSES)) {
      const ratePlan = { dailyRate: preset.dailyRate, weeklyRate: preset.weeklyRate, selfDrive: assetClass === 'car' || assetClass === 'bike' };
      if (preset.hourlyRate) ratePlan.hourlyRate = preset.hourlyRate;
      if (preset.monthlyRate) ratePlan.monthlyRate = preset.monthlyRate;
      if (['jcb', 'crane', 'equipment'].includes(assetClass)) ratePlan.withDriver = assetClass !== 'equipment';
      listings.push({
        listingId: id('lst'),
        sellerId: seller.sellerId,
        ownerCompanyId: seller.ownerCompanyId,
        title: `Demo ${assetClass} - ${seller.displayName}`,
        assetClass,
        location: { city: 'Hyderabad', area: 'Hitech City' },
        vehicleSnapshot: {
          make: 'Demo',
          model: assetClass,
          year: 2024,
          registrationNumber: `TS09${assetClass.toUpperCase().slice(0, 2)}${Math.floor(1000 + Math.random() * 8999)}`,
          seats: preset.specs.seats,
          fuelType: preset.specs.fuelType,
          transmission: preset.specs.transmission,
        },
        specs: preset.specs,
        ratePlan,
        effectiveDailyRate: effectiveDailyRate(ratePlan),
        depositAmount: 5000,
        minDuration: 1,
        minHours: 1,
        documents: [
          { type: 'rc', number: 'DEMO-RC', fileId: 'demo' },
          { type: 'insurance', number: 'DEMO-INS', expiry: day(365).toISOString().slice(0, 10), fileId: 'demo' },
        ],
        blockedDates: [],
        instantBook: preset.instantBook,
        oneWay: { enabled: preset.oneWay, flatFee: preset.oneWayFee },
        status: 'live',
        trustFlags: ['verified_seller', 'insured'],
        images: [],
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  await db.collection('marketplace_listings').insertMany(listings);

  await db.collection('marketplace_commission_rules').insertOne({
    ruleId: id('cr'),
    ownerCompanyId: companyId,
    type: 'percent',
    value: 10,
    active: true,
    createdBy: 'seed',
    createdAt: now,
    updatedAt: now,
  });

  const ledger = [
    { type: 'rental', direction: 'credit', amount: 2500 },
    { type: 'tax', direction: 'credit', amount: 450 },
    { type: 'commission', direction: 'debit', amount: 250 },
    { type: 'tax', direction: 'debit', amount: 450 },
  ].map((row) => ({
    ...row,
    entryId: id('le'),
    ownerCompanyId: companyId,
    sellerId: tenantSeller.sellerId,
    bookingId: 'seed-booking-1',
    bookingNumber: 'SEED-BK-1',
    currency: 'INR',
    createdBy: 'seed',
    createdAt: now,
    updatedAt: now,
  }));
  await db.collection('marketplace_ledger_entries').insertMany(ledger);

  await db.collection('settlements').insertOne({
    settlementId: `STL-SEED-${Date.now().toString(36).toUpperCase()}`,
    companyId,
    tenantName: tenantSeller.displayName,
    sellerId: tenantSeller.sellerId,
    grossAmount: 2500,
    platformFee: 250,
    netPayout: 2250,
    status: 'pending',
    entryCount: ledger.length,
    createdAt: now,
    updatedAt: now,
  });

  await db.collection('marketplace_dispute_cases').insertOne({
    caseId: `DC-SEED-${Date.now().toString(36).toUpperCase()}`,
    ownerCompanyId: companyId,
    sellerId: tenantSeller.sellerId,
    bookingId: 'seed-booking-1',
    raisedBy: 'customer',
    raisedById: 'seed-customer',
    type: 'damage',
    status: 'open',
    claimedAmount: 1500,
    description: 'Seed case: minor scratch claimed at return.',
    timeline: [{ at: now, by: 'customer', action: 'opened', note: 'Seed case' }],
    slaDueAt: day(3),
    createdAt: now,
    updatedAt: now,
  });

  console.log(`Seeded ${sellers.length} sellers, ${listings.length} live listings across ${Object.keys(SEED_CLASSES).join('/')}, ledger and settlement for '${companyId}'.`);
  console.log('Demo seller slugs:', sellers.map((s) => s.slug).join(', '));
  console.log(`Vendor login: ${vendorEmail} / ${vendorPassword}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
