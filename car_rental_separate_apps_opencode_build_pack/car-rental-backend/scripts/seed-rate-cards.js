#!/usr/bin/env node
/**
 * Seeds demo rate cards for every fleet class (Phase 3 UAT).
 * Additive: upserts by companyId + branchId + assetClass + name.
 *
 * Usage: node scripts/seed-rate-cards.js [companyId]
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

const rule = (unit, baseRate, extra = {}) => ({
  unit,
  baseRate,
  minUnits: 0,
  includedUnits: 0,
  extraKmRate: 0,
  extraHourRate: 0,
  overtimeRate: 0,
  nightHalt: 0,
  driverBatta: 0,
  mobilisation: 0,
  permitFee: 0,
  ...extra,
});

const CARDS = [
  {
    assetClass: 'car',
    name: 'Demo car — daily self-drive',
    rules: [
      rule('day', 2500, { includedUnits: 300, extraKmRate: 12, minUnits: 1 }),
      rule('hour', 350, { minUnits: 4, extraHourRate: 300 }),
    ],
  },
  {
    assetClass: 'bike',
    name: 'Demo bike — daily',
    rules: [
      rule('day', 600, { includedUnits: 120, extraKmRate: 6, minUnits: 1 }),
      rule('hour', 100, { minUnits: 4 }),
    ],
  },
  {
    assetClass: 'tempo',
    name: 'Demo tempo — day + batta',
    rules: [
      rule('day', 5500, { includedUnits: 250, extraKmRate: 18, driverBatta: 600, minUnits: 1 }),
      rule('km', 22, { minUnits: 150, driverBatta: 600 }),
    ],
  },
  {
    assetClass: 'bus',
    name: 'Demo bus — contract day',
    rules: [
      rule('day', 16000, { includedUnits: 300, extraKmRate: 28, driverBatta: 900, minUnits: 1 }),
      rule('km', 32, { minUnits: 250, driverBatta: 900 }),
    ],
  },
  {
    assetClass: 'truck',
    name: 'Demo truck — trip / ton',
    rules: [
      rule('trip', 9000, { includedUnits: 250, extraKmRate: 25, driverBatta: 800, minUnits: 1 }),
      rule('ton', 850, { minUnits: 9, driverBatta: 800 }),
    ],
  },
  {
    assetClass: 'jcb',
    name: 'Demo JCB — hourly + mobilisation',
    rules: [
      rule('hour', 1200, { minUnits: 4, mobilisation: 2500, driverBatta: 700 }),
      rule('day', 8500, { minUnits: 1, mobilisation: 2500, driverBatta: 700 }),
    ],
  },
  {
    assetClass: 'crane',
    name: 'Demo crane — lift / hourly',
    rules: [
      rule('hour', 2500, { minUnits: 4, mobilisation: 5000, driverBatta: 1200 }),
      rule('lift', 12000, { minUnits: 1, mobilisation: 5000, driverBatta: 1200 }),
    ],
  },
];

(async () => {
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const branch =
    (await db.collection('branches').findOne({ companyId: COMPANY, isDefault: true })) ||
    (await db.collection('branches').findOne({ companyId: COMPANY }));
  const branchId = branch ? String(branch._id) : undefined;

  let created = 0;
  let updated = 0;
  for (const card of CARDS) {
    const res = await db.collection('ratecards').updateOne(
      { companyId: COMPANY, branchId, assetClass: card.assetClass, name: card.name },
      {
        $set: {
          ...card,
          companyId: COMPANY,
          branchId,
          active: true,
          taxInclusive: false,
          updatedAt: new Date(),
        },
        $setOnInsert: { createdAt: new Date(), createdBy: 'seed' },
      },
      { upsert: true },
    );
    if (res.upsertedCount) created++;
    else updated++;
  }

  console.log(
    `Rate cards seeded for ${COMPANY}: ${created} created, ${updated} updated (branch ${branchId || 'none'}).`,
  );
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
