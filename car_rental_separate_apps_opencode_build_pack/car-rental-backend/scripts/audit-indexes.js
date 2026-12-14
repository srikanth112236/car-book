#!/usr/bin/env node
/**
 * Index audit for production-critical collections.
 *
 * Usage: node scripts/audit-indexes.js
 * Exit code 1 when a required compound index is missing.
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

const REQUIRED = {
  vehicles: [
    { companyId: 1, registrationNumber: 1 },
    { companyId: 1, branchId: 1, status: 1 },
    { companyId: 1, assetClass: 1, status: 1 },
  ],
  branchconfigs: [{ companyId: 1, branchId: 1 }],
  branchtransferrequests: [
    { companyId: 1, requestNumber: 1 },
    { companyId: 1, status: 1, requestedAt: -1 },
  ],
  bookings: [
    { companyId: 1, bookingNumber: 1 },
    { companyId: 1, branchId: 1, status: 1, scheduledAt: 1 },
    { companyId: 1, vehicleId: 1, scheduledAt: 1 },
    { companyId: 1, driverId: 1, scheduledAt: 1 },
  ],
  availability_slots: [
    { companyId: 1, assetType: 1, assetId: 1, startAt: 1 },
    { bookingId: 1 },
    { status: 1, expiresAt: 1 },
  ],
  drivers: [
    { companyId: 1, phone: 1 },
    { companyId: 1, branchId: 1, status: 1 },
    { companyId: 1, branchIds: 1, status: 1 },
  ],
  maintenanceorders: [
    { companyId: 1, vehicleId: 1, createdAt: -1 },
    { companyId: 1, status: 1 },
  ],
  maintenanceplans: [
    { companyId: 1, vehicleId: 1, active: 1 },
    { companyId: 1, branchId: 1, nextDueAt: 1 },
  ],
  fuellogs: [
    { companyId: 1, vehicleId: 1, date: -1 },
    { companyId: 1, branchId: 1, date: -1 },
  ],
  tyres: [
    { companyId: 1, vehicleId: 1, status: 1 },
    { companyId: 1, serial: 1 },
  ],
  vehicleincidents: [
    { companyId: 1, status: 1, reportedAt: -1 },
    { companyId: 1, vehicleId: 1, reportedAt: -1 },
  ],
  telematicspositions: [
    { companyId: 1, vehicleId: 1, at: -1 },
    { at: 1 },
  ],
  expenses: [
    { companyId: 1, date: -1 },
    { companyId: 1, vehicleId: 1, date: -1 },
    { companyId: 1, category: 1 },
  ],
  auditlogs: [
    { companyId: 1, entity: 1, createdAt: -1 },
    { companyId: 1, action: 1, createdAt: -1 },
    { companyId: 1, branchId: 1, at: -1 },
  ],
  pilotuatsignoffs: [
    { companyId: 1, pilotId: 1, role: 1 },
    { companyId: 1, pilotId: 1, signedAt: -1 },
  ],
  exportjobs: [
    { companyId: 1, exportNumber: 1 },
    { companyId: 1, createdAt: -1 },
    { companyId: 1, branchId: 1, createdAt: -1 },
  ],
  tenantcustomdiscounts: [{ companyId: 1 }],
  revenuesnapshots: [{ period: 1 }],
  upload_sessions: [{ expiresAt: 1 }],
};

function keyOf(index) {
  return JSON.stringify(index.key);
}

(async () => {
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  let missing = 0;
  const evidence = { uri: uri.replace(/\/\/([^:]+):[^@]+@/, '//$1:***@'), checkedAt: new Date().toISOString(), missing: [], collections: {} };

  for (const [collection, required] of Object.entries(REQUIRED)) {
    let indexes = [];
    try {
      indexes = await db.collection(collection).indexes();
    } catch {
      indexes = [];
    }
    const keys = new Set(indexes.map(keyOf));
    const absent = required.filter((idx) => !keys.has(keyOf({ key: idx })));
    evidence.collections[collection] = {
      present: indexes.map((i) => ({
        name: i.name,
        key: i.key,
        unique: Boolean(i.unique),
        expireAfterSeconds: i.expireAfterSeconds ?? null,
      })),
      missing: absent,
    };
    if (absent.length) {
      missing += absent.length;
      console.error(`[MISSING] ${collection}: ${absent.map((i) => JSON.stringify(i)).join(' | ')}`);
    } else {
      console.log(`[OK] ${collection}: ${required.length} required index(es) present`);
    }
  }

  const uniqueRequired = {
    availability_slots: 'uniq_company_asset_start',
    tenantcustomdiscounts: 'companyId_1',
    revenuesnapshots: 'period_1',
  };
  for (const [collection, indexName] of Object.entries(uniqueRequired)) {
    const found = evidence.collections[collection]?.present?.find((i) => i.name === indexName);
    if (!found?.unique) {
      missing += 1;
      console.error(`[MISSING] ${collection}: ${indexName} must exist and be unique`);
    }
  }

  const ttlRequired = { upload_sessions: { name: 'expiresAt_1', seconds: 0 } };
  for (const [collection, requirement] of Object.entries(ttlRequired)) {
    const found = evidence.collections[collection]?.present?.find((i) => i.name === requirement.name);
    if (found?.expireAfterSeconds !== requirement.seconds) {
      missing += 1;
      console.error(`[MISSING] ${collection}: ${requirement.name} must exist with TTL ${requirement.seconds}s`);
    }
  }

  evidence.missingCount = missing;
  const dir = process.env.EVIDENCE_DIR || 'backups';
  fs.mkdirSync(dir, { recursive: true });
  const out = `${dir}/index-audit-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
  console.log(`\nEvidence: ${out}`);
  await mongoose.disconnect();
  process.exit(missing ? 1 : 0);
})().catch(async (e) => {
  console.error(e);
  try {
    await mongoose.disconnect();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
