import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { latLngToCell } from 'h3-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, '../.env');
const env = Object.fromEntries(
  fs.readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l && !l.startsWith('#') && l.includes('='))
    .map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')];
    })
);

const COMPANY_ID = process.env.SEED_COMPANY_ID || 'comp_demo_seed01';
const ZONE_ID = 'zone_515122_core';
const KEEP_ALIVE = process.argv.includes('--keep-alive');

// 16 hubs across pincode 515122 & 50 km radius (centered around 14.011867, 77.6026581)
const HUBS = [
  { name: 'Gondipalli / NH44 (515122)', lat: 14.011867, lng: 77.6026581 },
  { name: 'Penukonda Town (515122)', lat: 14.0826, lng: 77.5944 },
  { name: 'Kia Motors India (515122)', lat: 14.0315, lng: 77.6012 },
  { name: 'Somandepalli (515122)', lat: 13.9896, lng: 77.5968 },
  { name: 'Erramanchi Toll (515122)', lat: 14.0185, lng: 77.6011 },
  { name: 'Gorantla', lat: 13.9868, lng: 77.7712 },
  { name: 'Kothacheruvu', lat: 14.1842, lng: 77.7688 },
  { name: 'Puttaparthi', lat: 14.1652, lng: 77.8118 },
  { name: 'Bukkapatnam', lat: 14.2022, lng: 77.8045 },
  { name: 'Roddam', lat: 14.0938, lng: 77.4192 },
  { name: 'Hindupur', lat: 13.8281, lng: 77.4914 },
  { name: 'Lepakshi', lat: 13.8022, lng: 77.6094 },
  { name: 'Chilamathur', lat: 13.8452, lng: 77.7045 },
  { name: 'Chennekothapalle', lat: 14.2742, lng: 77.6245 },
  { name: 'Ramagiri', lat: 14.2942, lng: 77.4982 },
  { name: 'Dharmavaram', lat: 14.4138, lng: 77.7204 },
];

// Core dense test centers (108 active captains each = 216 total across all 9 vehicle classes)
const DENSE_CENTERS = [
  { name: 'Penukonda Core (515122)', lat: 14.011867, lng: 77.6026581, city: 'Penukonda (515122)' },
  { name: 'Hyderabad Gachibowli (default)', lat: 17.4401, lng: 78.3489, city: 'Hyderabad' },
];

const CLASSES = [
  { vehicleClass: 'SCOOTY', seats: 2, isAC: false, count: 12, prefix: 'SC', capacityKg: 15, capacityCbm: 0.15 },
  { vehicleClass: 'BIKE_LITE', seats: 2, isAC: false, count: 12, prefix: 'BL', capacityKg: 20, capacityCbm: 0.2 },
  { vehicleClass: 'BIKE', seats: 2, isAC: false, count: 12, prefix: 'BK', capacityKg: 25, capacityCbm: 0.25 },
  { vehicleClass: 'E_AUTO', seats: 3, isAC: false, count: 12, prefix: 'EA', capacityKg: 140, capacityCbm: 0.9 },
  { vehicleClass: 'AUTO', seats: 3, isAC: false, count: 12, prefix: 'AU', capacityKg: 150, capacityCbm: 1.0 },
  { vehicleClass: 'CAB_ECONOMY', seats: 4, isAC: true, count: 12, prefix: 'CE', capacityKg: 220, capacityCbm: 1.6 },
  { vehicleClass: 'CAB_MINI', seats: 4, isAC: true, count: 12, prefix: 'CM', capacityKg: 250, capacityCbm: 1.8 },
  { vehicleClass: 'CAB_PRIME', seats: 4, isAC: true, count: 12, prefix: 'CP', capacityKg: 300, capacityCbm: 2.2 },
  { vehicleClass: 'CAB_SUV', seats: 6, isAC: true, count: 12, prefix: 'CS', capacityKg: 450, capacityCbm: 3.5 },
];

const FIRST_NAMES = [
  'Ravi', 'Suresh', 'Mahesh', 'Kiran', 'Venkat', 'Arjun', 'Pradeep', 'Nikhil',
  'Ramesh', 'Karthik', 'Harish', 'Manoj', 'Deepak', 'Sanjay', 'Vijay', 'Rajesh',
];
const LAST_NAMES = [
  'Reddy', 'Rao', 'Naidu', 'Sharma', 'Kumar', 'Goud', 'Varma', 'Murthy',
  'Chowdary', 'Prasad', 'Yadav', 'Patel', 'Nair', 'Singh', 'Raju', 'Babu',
];

function jitter(seed) {
  // Deterministic 0.1..1.5 km scatter around center (stays inside 2 km radar)
  const angle = ((seed * 137.508) % 360) * (Math.PI / 180);
  const r = 0.001 + ((seed % 9) * 0.0014);
  return { dLat: Math.sin(angle) * r, dLng: Math.cos(angle) * r };
}

async function seedAll(db) {
  const now = new Date();
  const expiresAt = new Date('2028-12-31T23:59:59.000Z');
  const riderOps = [];
  const vehicleOps = [];
  const docOps = [];
  const availOps = [];
  const locRows = [];

  let idx = 1;
  for (const center of DENSE_CENTERS) {
    for (const cls of CLASSES) {
      for (let i = 0; i < cls.count; i++) {
        const n = String(idx).padStart(3, '0');
        const riderId = `rider_seed_${n}`;
        const vehicleId = `veh_seed_${n}`;
        const phone = `98888${String(10000 + idx).slice(-5)}`;
        const hub = center;
        const { dLat, dLng } = jitter(idx);
        const lat = Number((hub.lat + dLat).toFixed(6));
        const lng = Number((hub.lng + dLng).toFixed(6));
        const h3r8 = latLngToCell(lat, lng, 8);
        const h3r9 = latLngToCell(lat, lng, 9);
        const fullName = `${FIRST_NAMES[idx % FIRST_NAMES.length]} ${LAST_NAMES[(idx * 3) % LAST_NAMES.length]}`;
        const reg = `TS09${cls.prefix}${String(1000 + idx).slice(-4)}`;

      const aadhaarId = `doc_seed_aadhaar_${n}`;
      const panId = `doc_seed_pan_${n}`;
      const selfieId = `doc_seed_selfie_${n}`;
      const dlId = `doc_seed_dl_${n}`;
      const rcId = `doc_seed_rc_${n}`;
      const insId = `doc_seed_ins_${n}`;
      const pucId = `doc_seed_puc_${n}`;

      riderOps.push({
        updateOne: {
          filter: { companyId: COMPANY_ID, riderId },
          update: {
            $set: {
              companyId: COMPANY_ID,
              riderId,
              phone,
              fullName,
              city: 'Penukonda (515122)',
              emergencyContact: { name: 'Kwiqdo Ops', phone: '9000000001' },
              status: 'active',
              onboardingStatus: 'active',
              kycStatus: 'approved',
              kycVerifiedAt: now,
              documentsVerified: true,
              documentsExpireAt: expiresAt,
              activeVehicleId: vehicleId,
              vehicleClasses: [cls.vehicleClass],
              zoneIds: [ZONE_ID, 'zone_hyd_core'],
              suspended: false,
              supportBlocked: false,
              shiftSelfieVerifiedAt: now,
              shiftSelfieExpiresAt: expiresAt,
              shiftSelfieLastStatus: 'verified',
              rating: Number((4.4 + ((idx % 6) * 0.1)).toFixed(1)),
              ratingCount: 40 + (idx % 120),
              acceptanceRate: 80 + (idx % 19),
              completionRate: 88 + (idx % 12),
              completedJobs: 15 + (idx % 90),
              priorityDispatchWeight: 5 + (idx % 4),
              lastActiveAt: now,
              updatedAt: now,
              opsImport: { source: 'dev-seed-150', hub: hub.name },
            },
            $setOnInsert: { createdAt: now },
          },
          upsert: true,
        },
      });

      vehicleOps.push({
        updateOne: {
          filter: { companyId: COMPANY_ID, vehicleId },
          update: {
            $set: {
              companyId: COMPANY_ID,
              vehicleId,
              riderId,
              vehicleClass: cls.vehicleClass,
              registrationNumber: reg,
              seats: cls.seats,
              isAC: cls.isAC,
              capacityKg: cls.capacityKg,
              capacityCbm: cls.capacityCbm,
              documentsVerified: true,
              documentsExpireAt: expiresAt,
              status: 'active',
              verifiedAt: now,
              documentIds: [rcId, insId, pucId],
              updatedAt: now,
            },
            $setOnInsert: { createdAt: now },
          },
          upsert: true,
        },
      });

      for (const [docId, type, vId, masked] of [
        [aadhaarId, 'aadhaar', undefined, `XXXX****${n}`],
        [panId, 'pan', undefined, `ABCDE****F`],
        [selfieId, 'selfie', undefined, `SELFIE-OK`],
        [dlId, 'driving_licence', undefined, `TS09****${n}`],
        [rcId, 'rc', vehicleId, reg],
        [insId, 'insurance', vehicleId, `INS****${n}`],
        [pucId, 'puc', vehicleId, `PUC****${n}`],
      ]) {
        docOps.push({
          updateOne: {
            filter: { companyId: COMPANY_ID, documentId: docId },
            update: {
              $set: {
                companyId: COMPANY_ID,
                documentId: docId,
                riderId,
                ...(vId ? { vehicleId: vId } : {}),
                type,
                status: 'approved',
                numberMasked: masked,
                fileReference: `dev-seed://${docId}.pdf`,
                expiresAt,
                verifiedAt: now,
                manualReview: false,
                verificationProvider: 'dev',
                uploadedAt: now,
                updatedAt: now,
              },
              $setOnInsert: { createdAt: now },
            },
            upsert: true,
          },
        });
      }

      availOps.push({
        updateOne: {
          filter: { riderId },
          update: {
            $set: {
              companyId: COMPANY_ID,
              riderId,
              status: 'ONLINE',
              acceptingJobs: true,
              stale: false,
              since: now,
              lastHeartbeatAt: now,
              lastLocationAt: now,
              lat,
              lng,
              geo: { type: 'Point', coordinates: [lng, lat] },
              h3r8,
              h3r9,
              accuracyM: 12,
              heading: (idx * 37) % 360,
              updatedAt: now,
            },
            $setOnInsert: { createdAt: now },
          },
          upsert: true,
        },
      });

      locRows.push({
        locationId: `loc_seed_${n}_${now.getTime()}`,
        companyId: COMPANY_ID,
        riderId,
        lat,
        lng,
        accuracyM: 12,
        platform: 'android',
        mockLocationFlagged: false,
        seq: 1,
        accepted: true,
        at: now,
        receivedAt: now,
        createdAt: now,
        updatedAt: now,
      });

        idx++;
      }
    }
  }

  for (const zCompanyId of [COMPANY_ID, 'company_default']) {
    await db.collection('ridezones').updateOne(
      { zoneId: ZONE_ID, companyId: zCompanyId },
      {
        $set: {
          zoneId: ZONE_ID,
          companyId: zCompanyId,
          active: true,
          city: 'Penukonda (515122)',
          name: 'Penukonda 515122 & 50km Radius',
          tier: 'tier_1',
          commissionRuleRef: 'marginal_15_12_10_v1',
          enabledVehicleClasses: [
            'SCOOTY', 'BIKE_LITE', 'BIKE', 'E_AUTO', 'AUTO',
            'CAB_ECONOMY', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV',
          ],
          paymentMethods: ['online', 'company_qr', 'cash'],
          permitFlags: { bikeTaxi: true, auto: true, cab: true },
          fallbackDistanceAllowed: true,
          maxRoadKm: 75,
          pincodes: [
            '515122', '515123', '515133', '515134', '515144',
            '515201', '515231', '515261', '515301', '515331',
            '515341', '515671', '515672', '515101', '515591',
          ],
          bbox: { minLng: 77.05, minLat: 13.45, maxLng: 78.15, maxLat: 14.55 },
          polygonGeoJson: {
            type: 'Polygon',
            coordinates: [[[77.05, 13.45], [78.15, 13.45], [78.15, 14.55], [77.05, 14.55], [77.05, 13.45]]],
          },
          updatedAt: now,
          updatedBy: 'dev-seed',
        },
        $setOnInsert: { createdAt: now, createdBy: 'dev-seed', cancellationPolicy: {}, minimumSupply: {}, serviceHours: {}, supportCoverageWindow: {} },
      },
      { upsert: true }
    );
  }
  await db.collection('riders').updateOne(
    { riderId: 'rider_demo_captain_01' },
    {
      $set: {
        city: 'Penukonda (515122)',
        zoneIds: [ZONE_ID, 'zone_sss_ap', 'zone_hyd_core'],
        updatedAt: now,
      },
    }
  );
  await db.collection('rideravailability').updateOne(
    { riderId: 'rider_demo_captain_01' },
    {
      $set: {
        status: 'ONLINE',
        acceptingJobs: true,
        stale: false,
        lat: 14.011867,
        lng: 77.6026581,
        geo: { type: 'Point', coordinates: [77.6026581, 14.011867] },
        h3r8: latLngToCell(14.011867, 77.6026581, 8),
        h3r9: latLngToCell(14.011867, 77.6026581, 9),
        lastHeartbeatAt: now,
        lastLocationAt: now,
        updatedAt: now,
      },
    }
  );
  await db.collection('riders').bulkWrite(riderOps);
  await db.collection('ridervehicles').bulkWrite(vehicleOps);
  await db.collection('riderdocuments').bulkWrite(docOps);
  await db.collection('rideravailability').bulkWrite(availOps);
  await db.collection('riderlocations').insertMany(locRows);

  console.log(`SEEDED_CAPTAINS=${idx - 1} COMPANY=${COMPANY_ID} HUBS=${HUBS.length} ONLINE=true`);
}

async function refreshHeartbeats(db) {
  const now = new Date();
  const res = await db.collection('rideravailability').updateMany(
    {
      companyId: COMPANY_ID,
      $or: [{ riderId: 'rider_demo_captain_01' }, { riderId: { $regex: '^rider_seed_' } }],
    },
    {
      $set: {
        status: 'ONLINE',
        acceptingJobs: true,
        stale: false,
        lastHeartbeatAt: now,
        lastLocationAt: now,
        updatedAt: now,
      },
      $unset: { autoOfflineFromStatus: 1, offlineAt: 1 },
    }
  );
  console.log(`[HEARTBEAT] refreshed=${res.modifiedCount} at=${now.toISOString()}`);
}

(async () => {
  await mongoose.connect(env.MONGODB_URI || env.MONGO_URI);
  const db = mongoose.connection.db;
  await seedAll(db);
  if (!KEEP_ALIVE) {
    await mongoose.disconnect();
    return;
  }
  console.log('KEEP_ALIVE enabled (20s heartbeat loop). Press Ctrl+C to stop.');
  setInterval(() => {
    refreshHeartbeats(db).catch((e) => console.error('[HEARTBEAT_ERR]', e.message));
  }, 20_000);
})();
