#!/usr/bin/env node
/**
 * Realtime browser E2E seed (Chunk E2E). Safe test-only:
 * requires MONGODB_URI DB name containing `_e2e_` and refuses production.
 *
 * Seeds:
 *  - service zones + 2W/3W pricing rules for Bengaluru, Mumbai, New Delhi,
 *    Hyderabad, Pune and Chennai (pincodes/centroids from bundled catalog)
 *  - live marketplace listings for each city
 *  - one approved online-ready rider with docs, vehicle, active plan/subscription
 *  - admin login comes from seed-complete-tenant (comp_demo_seed01)
 */
require('dotenv').config();
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const { latLngToCell } = require('h3-js');
const bcrypt = require('bcryptjs');

const ROOT = path.resolve(__dirname, '..');
const MONGODB_URI = process.env.MONGODB_URI || '';
if (!MONGODB_URI) {
  console.error('MONGODB_URI is required');
  process.exit(1);
}
if (String(process.env.NODE_ENV || '').toLowerCase() === 'production') {
  console.error('Refusing to seed realtime E2E data in production');
  process.exit(1);
}
if (!/_e2e_/i.test(MONGODB_URI)) {
  console.error('Refusing to seed: MONGODB_URI database name must include _e2e_ for isolation');
  process.exit(1);
}

const COMPANY_ID = process.env.E2E_SEED_COMPANY_ID || 'comp_demo_seed01';
const RIDER_PLAN_ID = 'plan_e2e_realtime_weekly';
const RIDERS = [
  {
    riderId: 'rider_e2e_realtime_1',
    phone: '9000000099',
    vehicleId: 'veh_e2e_realtime_1',
    subscriptionId: 'sub_e2e_realtime_1',
    name: 'E2E Realtime Rider One',
    reg: 'KA01E2111',
  },
  {
    riderId: 'rider_e2e_realtime_2',
    phone: '9000000098',
    vehicleId: 'veh_e2e_realtime_2',
    subscriptionId: 'sub_e2e_realtime_2',
    name: 'E2E Realtime Rider Two',
    reg: 'KA02E3112',
  },
  {
    riderId: 'rider_e2e_realtime_3',
    phone: '9000000097',
    vehicleId: 'veh_e2e_realtime_3',
    subscriptionId: 'sub_e2e_realtime_3',
    name: 'E2E Realtime Rider Three',
    reg: 'KA03E4113',
  },
  {
    riderId: 'rider_e2e_realtime_4',
    phone: '9000000096',
    vehicleId: 'veh_e2e_realtime_4',
    subscriptionId: 'sub_e2e_realtime_4',
    name: 'E2E Realtime Rider Four',
    reg: 'KA04E5114',
  },
  {
    riderId: 'rider_e2e_realtime_5',
    phone: '9000000095',
    vehicleId: 'veh_e2e_realtime_5',
    subscriptionId: 'sub_e2e_realtime_5',
    name: 'E2E Realtime Rider Five',
    reg: 'KA05E6115',
  },
  {
    riderId: 'rider_e2e_realtime_6',
    phone: '9000000094',
    vehicleId: 'veh_e2e_realtime_6',
    subscriptionId: 'sub_e2e_realtime_6',
    name: 'E2E Realtime Rider Six',
    reg: 'KA06E7116',
  },
  {
    riderId: 'rider_e2e_realtime_7',
    phone: '9000000093',
    vehicleId: 'veh_e2e_realtime_7',
    subscriptionId: 'sub_e2e_realtime_7',
    name: 'E2E Realtime Rider Seven',
    reg: 'KA07E8117',
  },
  {
    riderId: 'rider_e2e_realtime_8',
    phone: '9000000092',
    vehicleId: 'veh_e2e_realtime_8',
    subscriptionId: 'sub_e2e_realtime_8',
    name: 'E2E Realtime Onboarding Rider',
    reg: 'KA08E9118',
    onboarding: true,
  },
  {
    riderId: 'rider_e2e_realtime_9',
    phone: '9000000091',
    vehicleId: 'veh_e2e_realtime_9',
    subscriptionId: 'sub_e2e_realtime_9',
    name: 'E2E Realtime Push Rider',
    reg: 'KA09F1121',
  },
];

const CITIES = [
  { key: 'bengaluru', city: 'Bengaluru', state: 'Karnataka', stateCode: 'KA', zoneId: 'zone_blr_pilot', existingZone: true, pinA: '560001', pinB: '560034', areaA: 'MG Road', areaB: 'Koramangala', titles: ['E2E Bengaluru Hatchback', 'E2E Bengaluru City Bike', 'E2E Bengaluru Mini Truck'] },
  { key: 'mumbai', city: 'Mumbai', state: 'Maharashtra', stateCode: 'MH', zoneId: 'zone_e2e_mumbai', pinA: '400001', pinB: '400051', areaA: 'Fort', areaB: 'Bandra', titles: ['E2E Mumbai Sedan', 'E2E Mumbai Scooter', 'E2E Mumbai Delivery Van'] },
  { key: 'delhi', city: 'New Delhi', state: 'Delhi', stateCode: 'DL', zoneId: 'zone_e2e_delhi', pinA: '110001', pinB: '110017', areaA: 'Connaught Place', areaB: 'Saket', titles: ['E2E Delhi SUV', 'E2E Delhi Bike', 'E2E Delhi Tempo'] },
  { key: 'hyderabad', city: 'Hyderabad', state: 'Telangana', stateCode: 'TG', zoneId: 'zone_e2e_hyderabad', pinA: '500001', pinB: '500081', areaA: 'Afzalgunj', areaB: 'Gachibowli', titles: ['E2E Hyderabad Hatchback', 'E2E Hyderabad Bike', 'E2E Hyderabad Truck'] },
  { key: 'pune', city: 'Pune', state: 'Maharashtra', stateCode: 'MH', zoneId: 'zone_e2e_pune', pinA: '411001', pinB: '411045', areaA: 'Camp', areaB: 'Baner', titles: ['E2E Pune Sedan', 'E2E Pune Scooter', 'E2E Pune Van'] },
  { key: 'chennai', city: 'Chennai', state: 'Tamil Nadu', stateCode: 'TN', zoneId: 'zone_e2e_chennai', pinA: '600001', pinB: '600040', areaA: 'Parrys', areaB: 'Anna Nagar', titles: ['E2E Chennai Hatchback', 'E2E Chennai Bike', 'E2E Chennai Mini Truck'] },
];

const CENTROIDS = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src', 'delivery', 'geo', 'data', 'pincode-centroids.json'), 'utf8'),
).records;
const PINCODES_CATALOG = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'src', 'marketplace', 'locations', 'data', 'pincodes.json'), 'utf8'),
).pincodes;

function cityPincodes(city, stateCode) {
  const pins = [];
  for (const [pin, row] of Object.entries(PINCODES_CATALOG)) {
    if (String(row.city || '').toLowerCase() === city.toLowerCase() && String(row.stateCode || '') === stateCode) {
      pins.push(pin);
    }
  }
  return [...new Set(pins)].sort();
}

function bboxFor(city) {
  const coords = cityPincodes(city.city, city.stateCode)
    .map((pin) => CENTROIDS[pin])
    .filter(Boolean)
    .map((r) => [r.lng, r.lat]);
  if (!coords.length) return null;
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const [lng, lat] of coords) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  const pad = 0.08;
  minLng -= pad; maxLng += pad; minLat -= pad; maxLat += pad;
  return {
    bbox: { minLng, minLat, maxLng, maxLat },
    polygonGeoJson: {
      type: 'Polygon',
      coordinates: [[[minLng, minLat], [maxLng, minLat], [maxLng, maxLat], [minLng, maxLat], [minLng, minLat]]],
    },
  };
}

function rulesFor(companyId, zoneId, prefix) {
  const base = {
    zoneId,
    companyId,
    minKm: 1,
    weightSlabs: [{ upToKg: 2, fee: 0 }, { upToKg: 5, fee: 20 }, { upToKg: 10, fee: 45 }],
    volumeSlabs: [{ upToKg: 0.05, fee: 0 }, { upToKg: 0.15, fee: 25 }],
    loadingFee: 0,
    helperFee: 50,
    waitingFeePerMin: 2,
    fragileFee: 20,
    coldChainFee: 35,
    nightFee: 25,
    taxPct: 18,
    cancellationPolicy: [
      { stage: 'before_assign', feeType: 'none' },
      { stage: 'after_assign_before_pickup', feeType: 'percent_base', feeValue: 20 },
      { stage: 'after_pickup', feeType: 'not_allowed' },
    ],
    commissionPct: 12,
    active: true,
    createdBy: 'seed:delivery-realtime-e2e',
  };
  return [
    { ...base, ruleId: `rule_${prefix}_2w`, vehicleClass: '2W', baseFare: 30, perKm: 12 },
    { ...base, ruleId: `rule_${prefix}_3w`, vehicleClass: '3W', baseFare: 50, perKm: 15 },
  ];
}

const E2E_CUSTOMER_PASSWORD = 'E2eCustomer#2026';
const E2E_CUSTOMERS = Array.from({ length: 5 }, (_, index) => ({
  email: `e2e.customer${index + 1}@example.test`,
  phone: `900000001${index + 1}`,
  name: `E2E Customer ${index + 1}`,
  customerNumber: `CU-E2E-RT-${String(index + 1).padStart(3, '0')}`,
}));

/**
 * Verified CUSTOMER portal accounts for authenticated delivery booking in
 * realtime E2E (Phase 2 login-to-book). Safe test-only fixture rows.
 */
async function seedE2eCustomers(db, now) {
  const passwordHash = await bcrypt.hash(E2E_CUSTOMER_PASSWORD, 10);
  const customerRole = await db.collection('roles').findOne({
    companyId: COMPANY_ID,
    name: { $regex: /^customer$/i },
    status: { $ne: 'deleted' },
  });
  for (const account of E2E_CUSTOMERS) {
    await db.collection('users').deleteMany({ companyId: COMPANY_ID, email: account.email });
    await db.collection('customers').deleteMany({
      companyId: COMPANY_ID,
      $or: [{ email: account.email }, { phone: account.phone }],
    });
    const customerId = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId();
    await db.collection('customers').insertOne({
      _id: customerId,
      companyId: COMPANY_ID,
      userId: String(userId),
      customerNumber: account.customerNumber,
      name: account.name,
      phone: account.phone,
      email: account.email,
      tags: ['e2e_seed', 'self_signup'],
      status: 'active',
      referralCode: `REF-${account.customerNumber}`,
      dpdpConsentGiven: true,
      dpdpConsentAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await db.collection('users').insertOne({
      _id: userId,
      companyId: COMPANY_ID,
      branchIds: [],
      allBranches: true,
      name: account.name,
      email: account.email,
      phone: account.phone,
      passwordHash,
      role: 'CUSTOMER',
      roleIds: customerRole?._id ? [String(customerRole._id)] : [],
      status: 'active',
      emailVerified: true,
      customerId: String(customerId),
      mustChangePassword: false,
      isTemporaryPassword: false,
      failedLoginAttempts: 0,
      isLocked: false,
      tokenVersion: 0,
      dpdpConsentGiven: true,
      dpdpConsentAt: now,
      createdAt: now,
      updatedAt: now,
    });
  }
}

async function main() {
  await mongoose.connect(MONGODB_URI);
  const db = mongoose.connection.db;
  const now = new Date();
  const future = new Date(now.getTime() + 30 * 86400_000);

  // ---------- 1) Service zones + pricing rules ----------
  for (const city of CITIES) {
    const pins = cityPincodes(city.city, city.stateCode);
    const pincodes = pins.length >= 2 ? pins : [city.pinA, city.pinB];
    const geom = bboxFor(city);
    const zoneDoc = {
      zoneId: city.zoneId,
      companyId: COMPANY_ID,
      name: `${city.city} E2E Zone`,
      city: city.city,
      pincodes,
      maxRoadKm: 40,
      vehicleClasses: ['2W', '3W'],
      cutoffTime: '21:00',
      timezone: 'Asia/Kolkata',
      active: true,
      allowApproximateDistance: false,
      ...(geom ?? {}),
    };
    await db.collection('servicezones').updateOne(
      { companyId: COMPANY_ID, zoneId: city.zoneId },
      {
        $set: zoneDoc,
        $setOnInsert: { createdAt: now },
      },
      { upsert: true },
    );
    const prefix = city.existingZone ? 'blr_pilot' : `e2e_${city.key}`;
    if (!city.existingZone) {
      for (const rule of rulesFor(COMPANY_ID, city.zoneId, prefix)) {
        await db.collection('deliverypricingrules').updateOne(
          { companyId: COMPANY_ID, ruleId: rule.ruleId },
          { $set: { ...rule, updatedAt: now }, $setOnInsert: { createdAt: now } },
          { upsert: true },
        );
      }
    }
  }

  // ---------- 2) Multi-city marketplace listings ----------
  let seller = await db.collection('marketplace_sellers').findOne({
    ownerCompanyId: COMPANY_ID,
    status: 'approved',
    marketplaceEnabled: true,
  });
  if (!seller) {
    const sellerId = 'sllr_e2e_realtime_1';
    seller = {
      sellerId,
      slug: 'e2e-realtime-fleet',
      displayName: 'E2E Realtime Fleet',
      type: 'tenant',
      contactName: 'E2E Fleet Desk',
      phone: '+91 90000 22222',
      email: 'e2e-fleet@example.test',
      ownerCompanyId: COMPANY_ID,
      tenantId: COMPANY_ID,
      status: 'approved',
      marketplaceEnabled: true,
      rating: 4.8,
      kycVerifiedAt: now,
      payoutMethod: 'bank',
      createdAt: now,
      updatedAt: now,
    };
    await db.collection('marketplace_sellers').insertOne(seller);
  }

  const listingTemplates = [
    { assetClass: 'car', label: 'Hatchback', specs: { seats: 5, fuelType: 'Petrol', transmission: 'Manual' }, dailyRate: 2300 },
    { assetClass: 'bike', label: 'City Bike', specs: { engineCc: 150, fuelType: 'Petrol', transmission: 'Manual' }, dailyRate: 850 },
    { assetClass: 'truck', label: 'Mini Truck', specs: { tonnage: 1.5, bodyType: 'Open', fuelType: 'Diesel', transmission: 'Manual' }, dailyRate: 4200 },
  ];

  const insertedListingIds = [];
  for (const city of CITIES) {
    const pinARec = CENTROIDS[city.pinA];
    for (let index = 0; index < 3; index += 1) {
      const template = listingTemplates[index];
      const listingId = `lst_e2e_${city.key}_${index + 1}`;
      const lat = pinARec?.lat ?? 0;
      const lng = pinARec?.lng ?? 0;
      const doc = {
        listingId,
        sellerId: seller.sellerId,
        ownerCompanyId: COMPANY_ID,
        branchId: undefined,
        title: `E2E ${city.city} ${template.label} ${index + 1}`,
        description: `Seeded realtime E2E ${template.label} in ${city.areaA}, ${city.city}.`,
        assetClass: template.assetClass,
        location: {
          city: city.city,
          state: city.state,
          stateCode: city.stateCode,
          country: 'India',
          area: city.areaA,
          pincode: city.pinA,
          lat,
          lng,
        },
        lat,
        lng,
        geo: { type: 'Point', coordinates: [lng, lat] },
        h3r8: latLngToCell(lat, lng, 8),
        h3r9: latLngToCell(lat, lng, 9),
        geoSource: 'e2e-seed',
        geoPrecision: 'post-office',
        geoAccuracyKm: 1,
        vehicleSnapshot: {
          make: 'E2E',
          model: `${city.city}-${index + 1}`,
          year: 2025,
          registrationNumber: `E2E${city.stateCode}${index + 1000}`,
          seats: template.specs.seats,
          fuelType: template.specs.fuelType,
          transmission: template.specs.transmission,
        },
        specs: template.specs,
        images: [],
        ratePlan: {
          dailyRate: template.dailyRate,
          weeklyRate: template.dailyRate * 6,
          monthlyRate: template.dailyRate * 22,
          hourlyRate: Math.round(template.dailyRate / 8),
          selfDrive: template.assetClass !== 'truck',
        },
        effectiveDailyRate: template.dailyRate,
        depositAmount: index === 1 ? 0 : 3000,
        minDuration: 1,
        minHours: 1,
        blockedDates: [],
        documents: [
          { type: 'rc', number: 'E2E-RC', fileId: 'e2e-doc' },
          { type: 'insurance', number: 'E2E-INS', expiry: future.toISOString().slice(0, 10), fileId: 'e2e-doc' },
        ],
        status: 'live',
        instantBook: index === 0,
        oneWay: { enabled: template.assetClass !== 'truck', flatFee: template.assetClass === 'car' ? 1200 : 400 },
        trustFlags: ['verified_seller', 'insured'],
        stats: { views: 0, bookings: 0, rating: 4.8, ratingCount: 5 },
        createdBy: 'seed:delivery-realtime-e2e',
        createdAt: now,
        updatedAt: now,
      };
      await db.collection('marketplace_listings').replaceOne(
        { listingId },
        doc,
        { upsert: true },
      );
      insertedListingIds.push(listingId);
    }
  }

  // ---------- 3) Rider accounts + docs + vehicles + plan + subscriptions ----------
  const riderIds = RIDERS.map((rider) => rider.riderId);
  // Reset previous seed runs for these riders so repeat runs are deterministic.
  await db.collection('deliveryoffers').updateMany(
    { companyId: COMPANY_ID, riderId: { $in: riderIds }, status: 'sent' },
    { $set: { status: 'cancelled', cancelledAt: now, cancelReason: 'e2e_seed_reset' } },
  );
  await db.collection('deliveryassignments').updateMany(
    { companyId: COMPANY_ID, riderId: { $in: riderIds }, isActive: true },
    { $set: { isActive: false, status: 'released', releasedAt: now, releaseReason: 'e2e_seed_reset' } },
  );
  await db.collection('riderdocuments').deleteMany({ companyId: COMPANY_ID, riderId: { $in: riderIds } });
  await db.collection('ridervehicles').deleteMany({ companyId: COMPANY_ID, riderId: { $in: riderIds } });
  await db.collection('ridersubscriptions').deleteMany({ companyId: COMPANY_ID, riderId: { $in: riderIds } });

  const kycTypes = ['aadhaar', 'pan', 'driving_licence', 'selfie'];
  const vehicleTypes = ['rc', 'insurance', 'puc'];
  const startsAt = new Date(now.getTime() - 3600_000);
  const endsAt = new Date(now.getTime() + 7 * 86400_000);

  const planDoc = {
    planId: RIDER_PLAN_ID,
    companyId: COMPANY_ID,
    code: 'E2E_WEEKLY',
    name: 'E2E Weekly Plan',
    durationType: 'weekly',
    durationHours: 168,
    price: 499,
    gstPct: 18,
    vehicleClasses: ['2W', '3W'],
    zoneIds: [],
    jobQuotaFairUse: 1000,
    commissionRate: 12,
    priorityDispatchWeight: 5,
    autoRenewAllowed: false,
    gracePeriodHours: 24,
    refundPolicy: 'E2E seeded plan; no real payment.',
    active: true,
    createdBy: 'seed:delivery-realtime-e2e',
    updatedAt: now,
  };
  await db.collection('riderplans').updateOne(
    { companyId: COMPANY_ID, planId: RIDER_PLAN_ID },
    { $set: planDoc, $setOnInsert: { createdAt: now } },
    { upsert: true },
  );

  const riderDocs = [];
  for (let riderIndex = 0; riderIndex < RIDERS.length; riderIndex += 1) {
    const rider = RIDERS[riderIndex];
    const key = `r${riderIndex + 1}`;
    const riderDoc = {
      riderId: rider.riderId,
      companyId: COMPANY_ID,
      phone: rider.phone,
      phoneVerifiedAt: now,
      fullName: rider.name,
      email: `e2e.rider.${riderIndex + 1}@example.test`,
      city: 'Bengaluru',
      emergencyContact: { name: 'Ravi E2E', phone: '9000000022' },
      status: rider.onboarding ? 'pending_kyc' : 'active',
      onboardingStatus: rider.onboarding ? 'pending_kyc' : 'active',
      kycStatus: rider.onboarding ? 'pending' : 'approved',
      kycVerifiedAt: rider.onboarding ? undefined : now,
      documentsVerified: !rider.onboarding,
      documentsExpireAt: rider.onboarding ? undefined : future,
      activeVehicleId: rider.onboarding ? undefined : rider.vehicleId,
      vehicleClasses: rider.onboarding ? [] : ['2W', '3W'],
      zoneIds: CITIES.map((city) => city.zoneId),
      suspended: false,
      supportBlocked: false,
      subscriptionStatus: 'active',
      subscriptionPlanCode: 'E2E_WEEKLY',
      subscriptionExpiresAt: new Date(now.getTime() + 7 * 86400_000),
      jobQuotaFairUse: 1000,
      jobsUsedInPeriod: 0,
      usageCountedJobIds: [],
      priorityDispatchWeight: 5,
      rating: 4.8,
      ratingCount: 20,
      acceptanceRate: 95,
      completionRate: 98,
      completedJobs: 20,
      cancelledJobs: 0,
      recentCancellations: 0,
      activeWarnings: 0,
      zoneJobCounts: { zone_blr_pilot: 10 },
      ledgerBalance: 0,
      lifetimeEarnings: 0,
      lifetimePenalties: 0,
      totalPaidOut: 0,
      payoutMethod: 'bank',
      payoutDestinationMasked: 'XXXXXX4321',
      shiftSelfieVerifiedAt: new Date(now.getTime() - 60_000),
      shiftSelfieExpiresAt: new Date(now.getTime() + 8 * 3600_000),
      shiftSelfieLastStatus: 'verified',
      updatedAt: now,
    };
    for (const key of Object.keys(riderDoc)) {
      if (riderDoc[key] === undefined) delete riderDoc[key];
    }
    await db.collection('riders').updateOne(
      { companyId: COMPANY_ID, riderId: rider.riderId },
      {
        $set: riderDoc,
        $setOnInsert: { createdAt: now },
        $unset: {
          authOtpRequestId: 1,
          authOtpHash: 1,
          authOtpExpiresAt: 1,
          authOtpAttempts: 1,
          authOtpDeviceId: 1,
          authOtpChannel: 1,
          authOtpSentAt: 1,
          authOtpLastRequestAt: 1,
          authOtpConsumedAt: 1,
          authLastDeviceId: 1,
          ...(rider.onboarding
            ? { activeVehicleId: 1, kycVerifiedAt: 1, documentsExpireAt: 1 }
            : {}),
        },
      },
      { upsert: true },
    );
    riderDocs.push({ rider, riderDoc });

    if (!rider.onboarding) {
      for (const type of kycTypes) {
        await db.collection('riderdocuments').insertOne({
          documentId: `rdoc_e2e_${key}_${type}`,
          riderId: rider.riderId,
          companyId: COMPANY_ID,
          type,
          status: 'verified',
          numberMasked: 'XXXXXX1234',
          fileReference: `e2e/kyc/${key}/${type}.jpg`,
          expiresAt: future,
          verifiedAt: now,
          uploadedAt: now,
          verificationProvider: 'e2e-seed',
          createdAt: now,
        });
      }
      for (const type of vehicleTypes) {
        await db.collection('riderdocuments').insertOne({
          documentId: `rdoc_e2e_veh_${key}_${type}`,
          riderId: rider.riderId,
          companyId: COMPANY_ID,
          vehicleId: rider.vehicleId,
          type,
          status: 'verified',
          numberMasked: 'XXXXXX5678',
          fileReference: `e2e/vehicle/${key}/${type}.jpg`,
          expiresAt: future,
          verifiedAt: now,
          uploadedAt: now,
          verificationProvider: 'e2e-seed',
          createdAt: now,
        });
      }
      await db.collection('ridervehicles').insertOne({
        vehicleId: rider.vehicleId,
        riderId: rider.riderId,
        companyId: COMPANY_ID,
        vehicleClass: '2W',
        registrationNumber: rider.reg,
        capacityKg: 25,
        capacityCbm: 0.5,
        make: 'E2E',
        model: 'Rider Bike',
        status: 'active',
        documentIds: vehicleTypes.map((type) => `rdoc_e2e_veh_${key}_${type}`),
        verifiedAt: now,
        updatedAt: now,
        createdAt: now,
      });
    }
    await db.collection('ridersubscriptions').insertOne({
      subscriptionId: rider.subscriptionId,
      riderId: rider.riderId,
      companyId: COMPANY_ID,
      planId: RIDER_PLAN_ID,
      planCode: 'E2E_WEEKLY',
      planName: 'E2E Weekly Plan',
      durationType: 'weekly',
      durationHours: 168,
      status: 'active',
      startsAt,
      endsAt,
      graceEndsAt: new Date(endsAt.getTime() + 24 * 3600_000),
      autoRenew: false,
      autoRenewAllowed: false,
      jobsUsed: 0,
      jobQuotaFairUse: 1000,
      vehicleClasses: ['2W', '3W'],
      zoneIds: [],
      commissionRate: 12,
      priorityDispatchWeight: 5,
      price: 499,
      gstPct: 18,
      taxAmount: 89.82,
      totalAmount: 588.82,
      gracePeriodHours: 24,
      refundPolicy: 'E2E seeded plan; no real payment.',
      paymentStatus: 'paid',
      provider: 'e2e-seed',
      gateway: 'dev',
      paymentReference: 'e2e-seed-subscription',
      disclosure: 'E2E seeded subscription; no real payment was charged.',
      devMode: true,
      live: false,
      activatedAt: startsAt,
      renewalCount: 0,
      cancelAtPeriodEnd: false,
      processedWebhookEvents: [],
      countedJobIds: [],
      updatedAt: now,
      createdAt: now,
    });

    // Ensure riders are offline at seed time; tests go online with real geolocation.
    await db.collection('rideravailability').updateOne(
      { companyId: COMPANY_ID, riderId: rider.riderId },
      {
        $set: {
          riderId: rider.riderId,
          companyId: COMPANY_ID,
          status: 'OFFLINE',
          acceptingJobs: false,
          stale: false,
          mockLocationFlagged: false,
          updatedAt: now,
        },
        $unset: {
          activeJobId: 1,
          activeAssignmentId: 1,
          geo: 1,
          h3r8: 1,
          h3r9: 1,
          lastHeartbeatAt: 1,
          lastLocationAt: 1,
          accuracyM: 1,
          lastSeq: 1,
          lastDeviceId: 1,
          offlineAt: 1,
          autoOfflineFromStatus: 1,
          sosRaisedAt: 1,
          sosActiveUntil: 1,
          sosEventId: 1,
          sosJobId: 1,
          sosZoneIds: 1,
        },
        $setOnInsert: { since: now, version: 0, createdAt: now },
      },
      { upsert: true },
    );
  }

  await seedE2eCustomers(db, now);

  console.log(JSON.stringify({
    ok: true,
    companyId: COMPANY_ID,
    customers: E2E_CUSTOMERS.map((account) => ({
      email: account.email,
      phone: account.phone,
      name: account.name,
    })),
    riderId: riderDocs[0].rider.riderId,
    riderPhone: riderDocs[0].rider.phone,
    riderName: riderDocs[0].riderDoc.fullName,
    vehicleId: riderDocs[0].rider.vehicleId,
    riders: riderDocs.map(({ rider, riderDoc }) => ({
      riderId: rider.riderId,
      phone: rider.phone,
      name: riderDoc.fullName,
      vehicleId: rider.vehicleId,
    })),
    cities: CITIES.map((city) => ({
      city: city.city,
      zoneId: city.zoneId,
      pinA: city.pinA,
      pinB: city.pinB,
      areaA: city.areaA,
      areaB: city.areaB,
    })),
    seededListings: insertedListingIds.length,
  }, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
