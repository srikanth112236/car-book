#!/usr/bin/env node
/**
 * Read-only Pilot Unit-Economics & Phase 6 (Pass) Go/No-Go Gate Report.
 *
 * Queries immutable `ride_financials` rows for a company (and optional window)
 * and summarizes per-category customer fare, pilot earnings, platform take,
 * estimated PG cost, milestone-qualifying share, and payment mix.
 *
 * Usage:
 *   node scripts/rides-unit-economics-report.js <companyId> [--days=30] [--uri=<mongo-uri>]
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith('--') && !arg.includes('=')));
const daysArg = Number(args.find((arg) => arg.startsWith('--days='))?.slice('--days='.length) || 30);
const uriArg = args.find((arg) => arg.startsWith('--uri='))?.slice('--uri='.length) || null;
const companyId = args.find((arg) => !arg.startsWith('--')) || '';

const FLOOR_BY_CATEGORY = { bike: 4000, auto: 6000, cab: 20000 };
const BIKE_CLASSES = new Set(['SCOOTY', 'BIKE_LITE', 'BIKE']);
const AUTO_CLASSES = new Set(['E_AUTO', 'AUTO']);
const EST_PG_BPS_ONLINE_FALLBACK = 100; // Conservative blended 1% (0% UPI / ~2% card)

function categoryOf(vehicleClass) {
  const cls = String(vehicleClass || '').toUpperCase();
  if (BIKE_CLASSES.has(cls)) return 'bike';
  if (AUTO_CLASSES.has(cls)) return 'auto';
  return 'cab';
}

function resolveUri() {
  if (uriArg) return uriArg;
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const line = fs
      .readFileSync(envFile, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.startsWith('MONGODB_URI='));
    if (line) return line.slice('MONGODB_URI='.length).trim();
  }
  return 'mongodb://localhost:27017/car-rental';
}

function fmtRs(paise) {
  return `₹${(paise / 100).toFixed(2)}`;
}

async function main() {
  if (!companyId || flags.has('--help') || companyId === 'help') {
    console.log('Usage: node scripts/rides-unit-economics-report.js <companyId> [--days=30] [--uri=<mongo-uri>]');
    return companyId || flags.has('--help') ? 0 : 2;
  }
  const days = Number.isFinite(daysArg) && daysArg > 0 ? Math.min(365, Math.trunc(daysArg)) : 30;
  const since = new Date(Date.now() - days * 86_400_000);

  const conn = await mongoose.createConnection(resolveUri(), { serverSelectionTimeoutMS: 8000 }).asPromise();
  try {
    const col = conn.db.collection('ride_financials');
    const rows = await col
      .find(
        { companyId, completedAt: { $gte: since } },
        {
          projection: {
            vehicleClass: 1,
            fareSubtotalPaise: 1,
            commissionPaise: 1,
            riderFareNetPaise: 1,
            platformFeeChargePaise: 1,
            totalChargePaise: 1,
            paymentMode: 1,
            passApplied: 1,
            slabNumber: 1,
          },
        },
      )
      .toArray();

    console.log(`=== Kwiqdo Pilot Unit-Economics Report (${companyId}, last ${days}d) ===`);
    console.log(`Completed rides: ${rows.length}`);
    if (rows.length === 0) {
      console.log('Gate verdict: HOLD (need 500+ completed rides before enabling Customer Pass).');
      return 0;
    }

    const buckets = {
      bike: [],
      auto: [],
      cab: [],
    };
    const modeCounts = {};
    let passCount = 0;

    for (const r of rows) {
      buckets[categoryOf(r.vehicleClass)].push(r);
      const mode = String(r.paymentMode || 'unknown').toLowerCase();
      modeCounts[mode] = (modeCounts[mode] || 0) + 1;
      if (r.passApplied) passCount += 1;
    }

    let allCategoriesPositive = true;
    for (const cat of ['bike', 'auto', 'cab']) {
      const list = buckets[cat];
      if (list.length === 0) {
        console.log(`\n[${cat.toUpperCase()}] 0 rides`);
        continue;
      }
      const n = list.length;
      const sum = (fn) => list.reduce((acc, r) => acc + (Number(fn(r)) || 0), 0);
      const avgFare = sum((r) => r.totalChargePaise) / n;
      const avgPilot = sum((r) => r.riderFareNetPaise) / n;
      const avgComm = sum((r) => r.commissionPaise) / n;
      const avgFee = sum((r) => r.platformFeeChargePaise) / n;
      const avgEstPg =
        sum((r) =>
          String(r.paymentMode || '').toLowerCase() === 'online'
            ? Math.round(((Number(r.totalChargePaise) || 0) * EST_PG_BPS_ONLINE_FALLBACK) / 10_000)
            : 0,
        ) / n;
      const avgNet = avgComm + avgFee - avgEstPg;
      const qualifying = list.filter((r) => (Number(r.fareSubtotalPaise) || 0) >= FLOOR_BY_CATEGORY[cat]).length;
      const qualPct = ((qualifying / n) * 100).toFixed(1);
      if (avgNet <= 0) allCategoriesPositive = false;

      console.log(`\n[${cat.toUpperCase()}] ${n} rides | Qualifying (>= ${fmtRs(FLOOR_BY_CATEGORY[cat])}): ${qualPct}%`);
      console.log(`  Avg customer fare: ${fmtRs(avgFare)} | Avg pilot net: ${fmtRs(avgPilot)}`);
      console.log(
        `  Platform gross: ${fmtRs(avgComm + avgFee)} (comm ${fmtRs(avgComm)} + fee ${fmtRs(avgFee)}) | Est. PG: -${fmtRs(avgEstPg)} | Est. net/ride: ${fmtRs(avgNet)}`,
      );
    }

    console.log('\n[PAYMENT MIX]');
    for (const [mode, count] of Object.entries(modeCounts)) {
      console.log(`  ${mode}: ${count} (${((count / rows.length) * 100).toFixed(1)}%)`);
    }
    console.log(`  passApplied rides: ${passCount}`);

    const sampleGate = rows.length >= 500;
    console.log('\n=== Phase 6 (Customer Pass) Go/No-Go Gate ===');
    console.log(`  [${sampleGate ? 'PASS' : 'HOLD'}] Sample size >= 500 rides (current: ${rows.length})`);
    console.log(`  [${allCategoriesPositive ? 'PASS' : 'HOLD'}] Est. net contribution > ₹0 across active categories`);
    console.log(`  Verdict: ${sampleGate && allCategoriesPositive ? 'GO (safe to pilot Pass at 10% cohort)' : 'HOLD (keep RIDES_PASS_ENABLED=false)'}`);
    return 0;
  } finally {
    await conn.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    console.error(`Unit-economics report failed: ${error?.message || error}`);
    process.exit(1);
  });
