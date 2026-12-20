#!/usr/bin/env node
/**
 * Local Rides ledger vs materialized balance reconciliation job (Phase 3.6).
 *
 * Compares append-only `mobility_ledger_entries` sums against
 * `rider_compliance_states` (`payablePaise`, `duesPaise`, `signedBalancePaise`).
 * Read-only: never mutates ledger entries or materialized balances.
 *
 * Usage:
 *   node scripts/rides-reconcile-ledger.js
 *   node scripts/rides-reconcile-ledger.js --company=comp_demo
 *   node scripts/rides-reconcile-ledger.js --company=comp_demo --json
 *
 * Exit code: 0 when driftCount=0, 1 when drift is detected (safe for CI/cron).
 */
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const companyArg = args.find((arg) => arg.startsWith('--company='));
const companyId = companyArg ? companyArg.slice('--company='.length).trim() : '';
const asJson = args.includes('--json');

function resolveUri() {
  if (process.env.MONGODB_URI) return process.env.MONGODB_URI;
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    const line = fs
      .readFileSync(envFile, 'utf8')
      .split(/\r?\n/)
      .map((entry) => entry.trim())
      .find((entry) => entry.startsWith('MONGODB_URI='));
    if (line) return line.slice('MONGODB_URI='.length).trim();
  }
  return 'mongodb://localhost:27017/car-rental';
}

function nonNegInt(value) {
  const num = Number(value);
  return Number.isSafeInteger(num) && num >= 0 ? num : 0;
}

function signedInt(value) {
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : 0;
}

function keyOf(company, rider) {
  return `${company}\u0000${rider}`;
}

(async () => {
  const client = await MongoClient.connect(resolveUri(), { serverSelectionTimeoutMS: 8000 });
  try {
    const db = client.db();
    const filter = companyId ? { companyId } : {};
    const states = await db
      .collection('rider_compliance_states')
      .find(filter)
      .project({ companyId: 1, riderId: 1, payablePaise: 1, duesPaise: 1, signedBalancePaise: 1 })
      .limit(100000)
      .toArray();
    const entries = await db
      .collection('mobility_ledger_entries')
      .find(filter)
      .project({ companyId: 1, riderId: 1, amountPaise: 1 })
      .limit(500000)
      .toArray();

    const stateByKey = new Map();
    for (const row of states) {
      if (!row?.companyId || !row?.riderId) continue;
      stateByKey.set(keyOf(String(row.companyId), String(row.riderId)), row);
    }
    const sums = new Map();
    for (const entry of entries) {
      if (!entry?.companyId || !entry?.riderId) continue;
      const company = String(entry.companyId);
      const rider = String(entry.riderId);
      const key = keyOf(company, rider);
      const agg = sums.get(key) || { companyId: company, riderId: rider, entryCount: 0, credits: 0, debits: 0, net: 0 };
      const amount = signedInt(entry.amountPaise);
      agg.entryCount += 1;
      if (amount > 0) agg.credits += amount;
      else if (amount < 0) agg.debits += -amount;
      agg.net += amount;
      sums.set(key, agg);
    }
    const keys = new Set([...stateByKey.keys(), ...sums.keys()]);
    const rows = [];
    for (const key of keys) {
      const state = stateByKey.get(key);
      const agg = sums.get(key);
      const payablePaise = nonNegInt(state?.payablePaise);
      const duesPaise = nonNegInt(state?.duesPaise);
      const signedBalancePaise =
        state?.signedBalancePaise !== undefined && state?.signedBalancePaise !== null
          ? signedInt(state.signedBalancePaise)
          : payablePaise - duesPaise;
      const net = signedInt(agg?.net || 0);
      const ledgerPayable = net > 0 ? net : 0;
      const ledgerDues = net < 0 ? -net : 0;
      const driftPayablePaise = payablePaise - ledgerPayable;
      const driftDuesPaise = duesPaise - ledgerDues;
      const driftSignedBalancePaise = signedBalancePaise - net;
      rows.push({
        companyId: String(state?.companyId || agg?.companyId || ''),
        riderId: String(state?.riderId || agg?.riderId || ''),
        materialized: { payablePaise, duesPaise, signedBalancePaise },
        ledger: {
          entryCount: nonNegInt(agg?.entryCount || 0),
          totalCreditsPaise: nonNegInt(agg?.credits || 0),
          totalDebitsPaise: nonNegInt(agg?.debits || 0),
          netSignedPaise: net,
          payablePaise: ledgerPayable,
          duesPaise: ledgerDues,
        },
        driftPayablePaise,
        driftDuesPaise,
        driftSignedBalancePaise,
        matches: driftPayablePaise === 0 && driftDuesPaise === 0 && driftSignedBalancePaise === 0,
      });
    }
    rows.sort((a, b) => a.companyId.localeCompare(b.companyId) || a.riderId.localeCompare(b.riderId));
    const driftRiders = rows.filter((row) => !row.matches);
    const report = {
      generatedAt: new Date().toISOString(),
      ...(companyId ? { companyId } : {}),
      checkedRiders: rows.length,
      matchedCount: rows.length - driftRiders.length,
      driftCount: driftRiders.length,
      totalDriftPayablePaise: driftRiders.reduce((sum, row) => sum + row.driftPayablePaise, 0),
      totalDriftDuesPaise: driftRiders.reduce((sum, row) => sum + row.driftDuesPaise, 0),
      totalDriftSignedBalancePaise: driftRiders.reduce((sum, row) => sum + row.driftSignedBalancePaise, 0),
      matches: driftRiders.length === 0,
      driftRiders,
    };
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(
        `Rides ledger reconciliation: checked=${report.checkedRiders} matched=${report.matchedCount} drift=${report.driftCount} totalDriftPayable=${report.totalDriftPayablePaise} totalDriftDues=${report.totalDriftDuesPaise}`,
      );
      for (const drift of driftRiders.slice(0, 50)) {
        console.log(
          `- ${drift.companyId}/${drift.riderId}: materialized(payable=${drift.materialized.payablePaise}, dues=${drift.materialized.duesPaise}, signed=${drift.materialized.signedBalancePaise}) ledger(net=${drift.ledger.netSignedPaise}, entries=${drift.ledger.entryCount}) drift(payable=${drift.driftPayablePaise}, dues=${drift.driftDuesPaise}, signed=${drift.driftSignedBalancePaise})`,
        );
      }
      if (driftRiders.length > 50) console.log(`... and ${driftRiders.length - 50} more drifting rider(s)`);
    }
    if (report.driftCount > 0) process.exitCode = 1;
  } finally {
    await client.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
