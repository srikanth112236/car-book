#!/usr/bin/env node
/**
 * Idempotent delivery pilot seed (Chunk 2.1 / decisions D6 + D10).
 *
 * Seeds the provisional Bengaluru Urban pilot service zone (2W + 3W, maxRoadKm
 * 40, Asia/Kolkata) and provisional pricing rules for 2W/3W. Uses $setOnInsert so
 * reruns never overwrite admin edits. Final pilot city must be confirmed by Ops.
 *
 * Usage:
 *   node scripts/seed-delivery-pilot.js [--uri mongodb://...] [--company-id comp_demo_seed01] [--dry-run]
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const uriArg = args.find((arg) => arg.startsWith('--uri='))?.slice('--uri='.length) ||
  (args.includes('--uri') ? args[args.indexOf('--uri') + 1] : null);
const companyArg = args.find((arg) => arg.startsWith('--company-id='))?.slice('--company-id='.length) ||
  (args.includes('--company-id') ? args[args.indexOf('--company-id') + 1] : null);
const dryRun = args.includes('--dry-run');

function resolveUri() {
  if (uriArg) return uriArg;
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const line = fs.readFileSync(envFile, 'utf8').split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('MONGODB_URI='));
    if (line) return line.slice('MONGODB_URI='.length).trim();
  }
  return 'mongodb://localhost:27017/car-rental';
}

function bengaluruPincodes() {
  const dataFile = path.join(ROOT, 'src', 'marketplace', 'locations', 'data', 'pincodes.json');
  try {
    const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    const rows = Object.values(data.pincodes || {});
    const pins = new Set();
    for (const row of rows) {
      const districts = [row.district, ...(row.districts || [])].filter(Boolean);
      if (row.city === 'Bengaluru' || districts.some((d) => /bengaluru/i.test(String(d)))) {
        if (/^[1-9][0-9]{5}$/.test(String(row.pincode))) pins.add(String(row.pincode));
      }
    }
    if (pins.size > 0) return [...pins].sort();
  } catch {
    /* fall back to minimal known list below */
  }
  return ['560001', '560002', '560003', '560004', '560005', '560011', '560025', '560034', '560066', '560100'];
}

async function main() {
  const uri = resolveUri();
  const companyId = companyArg || process.env.DELIVERY_PILOT_COMPANY_ID || process.env.MARKETPLACE_COMPANY_ID || 'comp_demo_seed01';
  const zoneId = 'zone_blr_pilot';
  const pincodes = bengaluruPincodes();

  const { ServiceZoneSchema } = require(path.join(ROOT, 'src', 'delivery', 'admin', 'schemas', 'service-zone.schema.ts'));
  const { DeliveryPricingRuleSchema } = require(path.join(ROOT, 'src', 'delivery', 'admin', 'schemas', 'delivery-pricing-rule.schema.ts'));

  // Provisional city-boundary polygon around Bengaluru (documented as provisional in D10).
  const polygonGeoJson = {
    type: 'Polygon',
    coordinates: [[[77.45, 12.80], [77.85, 12.80], [77.85, 13.20], [77.45, 13.20], [77.45, 12.80]]],
  };

  const zoneDoc = {
    zoneId,
    companyId,
    name: 'Bengaluru Urban (pilot)',
    city: 'Bengaluru',
    pincodes,
    polygonGeoJson,
    bbox: { minLng: 77.45, minLat: 12.8, maxLng: 77.85, maxLat: 13.2 },
    maxRoadKm: 40,
    vehicleClasses: ['2W', '3W'],
    cutoffTime: '21:00',
    timezone: 'Asia/Kolkata',
    active: true,
    allowApproximateDistance: false,
  };

  const baseRule = {
    zoneId,
    companyId,
    minKm: 1,
    weightSlabs: [
      { upToKg: 2, fee: 0 },
      { upToKg: 5, fee: 20 },
      { upToKg: 10, fee: 45 },
    ],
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
  };

  const rules = [
    { ...baseRule, ruleId: 'rule_blr_pilot_2w', vehicleClass: '2W', baseFare: 30, perKm: 12 },
    { ...baseRule, ruleId: 'rule_blr_pilot_3w', vehicleClass: '3W', baseFare: 50, perKm: 15 },
  ];

  console.log(`Delivery pilot seed (${dryRun ? 'dry-run' : 'apply'})`);
  console.log(`  companyId: ${companyId}`);
  console.log(`  zoneId   : ${zoneId} (${pincodes.length} Bengaluru PINs, 2W + 3W)`);
  console.log(`  rules    : ${rules.map((r) => `${r.ruleId} (${r.vehicleClass})`).join(', ')}`);

  if (dryRun) {
    console.log(JSON.stringify({ zone: zoneDoc, rules }, null, 2));
    return;
  }

  const conn = await mongoose.createConnection(uri, { serverSelectionTimeoutMS: 8000 }).asPromise();
  try {
    const Zone = conn.model('ServiceZone', ServiceZoneSchema, 'servicezones');
    const Rule = conn.model('DeliveryPricingRule', DeliveryPricingRuleSchema, 'deliverypricingrules');
    await Zone.init();
    await Rule.init();

    const zoneResult = await Zone.updateOne(
      { companyId, zoneId },
      { $setOnInsert: zoneDoc },
      { upsert: true },
    );
    const ruleResults = [];
    for (const rule of rules) {
      const result = await Rule.updateOne(
        { companyId, ruleId: rule.ruleId },
        { $setOnInsert: { ...rule, createdBy: 'seed:delivery-pilot' } },
        { upsert: true },
      );
      ruleResults.push({ ruleId: rule.ruleId, inserted: result.upsertedCount === 1 });
    }
    console.log(`  zone: ${zoneResult.upsertedCount === 1 ? 'inserted' : 'already present (kept existing)'}`);
    for (const result of ruleResults) {
      console.log(`  rule ${result.ruleId}: ${result.inserted ? 'inserted' : 'already present (kept existing)'}`);
    }
  } finally {
    await conn.close();
  }
}

main().catch((error) => {
  console.error(`Seed failed: ${error?.message || error}`);
  process.exit(1);
});
