#!/usr/bin/env node
/**
 * Seeds one demo asset per class for UAT (cars, bike, bus, truck, JCB, crane).
 * Additive: upserts by companyId + registrationNumber. Does not touch other data.
 *
 * Usage: node scripts/seed-fleet-classes.js [companyId]
 */
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');

let uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
if (fs.existsSync('.env')) {
  const env = fs.readFileSync('.env', 'utf8');
  const found = env.split('\n').map((l) => l.trim()).find((l) => l.startsWith('MONGODB_URI='));
  if (found) uri = found.slice('MONGODB_URI='.length).trim();
}

const COMPANY = process.argv[2] || 'comp_demo_seed01';
const future = (days) => new Date(Date.now() + days * 86400000);

function compliance(days = 200) {
  return {
    rc: { number: 'RC-DEMO', validTo: future(days) },
    insurance: { provider: 'Demo Insurance', policyNo: 'POL-DEMO', validTo: future(days), idv: 500000 },
    puc: { number: 'PUC-DEMO', validTo: future(90) },
    fitness: { number: 'FIT-DEMO', validTo: future(days) },
    permits: [
      { type: 'contract', number: 'PERM-C', validTo: future(days) },
      { type: 'national', number: 'PERM-N', validTo: future(days) },
      { type: 'road_move', number: 'PERM-R', validTo: future(days) },
    ],
    speed_governor: { number: 'GOV-DEMO', validTo: future(days) },
    gpsDevice: { imei: 'DEMO-GPS-1', provider: 'Demo Telematics', validTo: future(days) },
    operator_cert: { number: 'OP-DEMO', validTo: future(days) },
    rigger_cert: { number: 'RIG-DEMO', validTo: future(days) },
    site_safety: { number: 'SITE-DEMO', validTo: future(days) },
  };
}

const ASSETS = [
  {
    registrationNumber: 'TS09CLASS1',
    assetClass: 'car',
    assetType: 'SUV',
    meterType: 'km',
    attrs: { seats: 7, fuelType: 'Diesel', transmission: 'Automatic', ac: true, luggage: 4, selfDrive: true },
    compliance: compliance(),
    pricePerDay: 4500,
  },
  {
    registrationNumber: 'TS09CLASS2',
    assetClass: 'bike',
    assetType: 'Scooter',
    meterType: 'km',
    attrs: { cc: 150, helmetCount: 2, licenceClass: 'MCWG', topBox: true, kmCapPerDay: 120 },
    compliance: compliance(),
    pricePerDay: 700,
  },
  {
    registrationNumber: 'KA01CLASS3',
    assetClass: 'tempo',
    assetType: 'Traveller',
    meterType: 'km',
    attrs: { seats: 12, ac: true, luggage: 10, permitType: 'contract', driverBadgeRequired: true },
    compliance: compliance(),
    pricePerDay: 6500,
  },
  {
    registrationNumber: 'KA01CLASS4',
    assetClass: 'bus',
    assetType: 'Coach',
    meterType: 'km',
    attrs: { seats: 32, seatLayout: '2x2', ac: true, permitType: 'contract', gps: true, speedGovernor: true, conductorRequired: true },
    compliance: compliance(),
    pricePerDay: 18000,
  },
  {
    registrationNumber: 'MH12CLASS5',
    assetClass: 'truck',
    assetType: 'Haulage',
    meterType: 'km',
    attrs: { tonnage: 16, bodyType: 'Open', axles: 3, payloadKg: 16000, permitType: 'national', goodsType: 'General' },
    compliance: compliance(),
    pricePerDay: 12000,
  },
  {
    registrationNumber: 'MH12CLASS6',
    assetClass: 'jcb',
    assetType: 'Backhoe',
    meterType: 'hours',
    attrs: { operatingWeightT: 8, bucketCapacityM3: 0.8, diggingDepthM: 5.5, attachments: ['bucket', 'breaker'], siteRequired: true },
    compliance: compliance(),
    pricePerDay: 9000,
  },
  {
    registrationNumber: 'MH12CLASS7',
    assetClass: 'crane',
    assetType: 'Mobile crane',
    meterType: 'hours',
    attrs: { liftingCapacityT: 25, boomLengthM: 30, radiusM: 8, loadChart: '25T @ 8m', roadMovePermit: true, crewRequired: true },
    compliance: compliance(),
    pricePerDay: 20000,
  },
];

(async () => {
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const branch = await db.collection('branches').findOne({ companyId: COMPANY, isDefault: true }) ||
    await db.collection('branches').findOne({ companyId: COMPANY });
  const branchId = branch ? String(branch._id) : undefined;
  let created = 0;
  let updated = 0;
  for (const asset of ASSETS) {
    const res = await db.collection('vehicles').updateOne(
      { companyId: COMPANY, registrationNumber: asset.registrationNumber },
      {
        $set: { ...asset, companyId: COMPANY, branchId, status: 'Available', updatedAt: new Date() },
        $setOnInsert: { createdAt: new Date(), featureIds: [], documents: [], maintenance: [] },
      },
      { upsert: true },
    );
    if (res.upsertedCount) created++;
    else updated++;
  }
  console.log(`Fleet classes seeded for ${COMPANY}: ${created} created, ${updated} updated (branch ${branchId || 'none'}).`);
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
