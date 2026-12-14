/**
 * S3 invariant: a vehicle's operational status must equal what the allocation
 * ledger derives (same rules as AssetAllocationService.statusForActiveAllocations).
 * Manual lifecycle states (Retired, Inactive) are exempt.
 *
 * Usage: node scripts/check-allocation-invariants.js [--company <companyId>] [--fix]
 * Exit code 1 when violations exist (0 after --fix repairs them).
 */
const { MongoClient } = require('mongodb');

const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/car-rental';
const companyArgIndex = process.argv.indexOf('--company');
const companyFilter = companyArgIndex > -1 ? process.argv[companyArgIndex + 1] : undefined;
const LIFECYCLE = new Set(['Retired', 'Inactive']);
const OPERATIONAL_BOOKING_STATUSES = new Set([
  'Driver Assigned', 'Driver Accepted', 'Driver Arrived', 'Ride Started', 'Ride In Progress',
]);

function expectedStatus(rows, now = Date.now()) {
  const current = rows.filter((row) => {
    const start = new Date(row.startAt).getTime();
    const end = new Date(row.endAt).getTime();
    return row.status === 'active' && start <= now && end > now;
  });
  if (current.some((row) => ['maintenance', 'breakdown'].includes(String(row.metadata?.type)) || row.source === 'maintenance')) {
    return 'Maintenance';
  }
  const operationalBooking = rows.find(
    (row) => row.status === 'active' && row.source === 'booking' && OPERATIONAL_BOOKING_STATUSES.has(String(row.metadata?.status || '')),
  );
  if (operationalBooking) {
    const s = String(operationalBooking.metadata?.status || '');
    return ['Ride Started', 'Ride In Progress'].includes(s) ? 'On Trip' : 'Assigned';
  }
  if (current.some((row) => row.source === 'booking')) {
    const s = String(current.find((row) => row.source === 'booking')?.metadata?.status || '');
    return ['Ride Started', 'Ride In Progress'].includes(s) ? 'On Trip' : 'Assigned';
  }
  if (current.some((row) => row.source === 'caas')) return 'Assigned';
  if (current.length > 0) return 'Reserved';
  if (rows.some((row) => row.status === 'active' && new Date(row.startAt).getTime() > now)) return 'Reserved';
  return 'Available';
}

async function main() {
  const client = await MongoClient.connect(uri);
  try {
    const db = client.db();
    const vehicleFilter = { status: { $nin: [...LIFECYCLE] } };
    if (companyFilter) vehicleFilter.companyId = companyFilter;
    const vehicles = await db.collection('vehicles').find(vehicleFilter).project({ companyId: 1, registrationNumber: 1, status: 1 }).toArray();
    const allocations = await db.collection('assetallocations').find({ status: 'active' }).toArray();
    const byAsset = new Map();
    for (const row of allocations) {
      const key = String(row.assetId);
      if (!byAsset.has(key)) byAsset.set(key, []);
      byAsset.get(key).push(row);
    }
    const violations = [];
    for (const vehicle of vehicles) {
      const expected = expectedStatus(byAsset.get(String(vehicle._id)) || []);
      if (String(vehicle.status) !== expected) {
        violations.push({ id: String(vehicle._id), reg: vehicle.registrationNumber, actual: vehicle.status, expected });
      }
    }
    const pairs = {};
    for (const v of violations) {
      const key = `${v.actual} -> ${v.expected}`;
      pairs[key] = (pairs[key] || 0) + 1;
    }
    console.log(`vehicles checked: ${vehicles.length} | active allocations: ${allocations.length} | violations: ${violations.length}`);
    for (const [pair, count] of Object.entries(pairs).sort((a, b) => b[1] - a[1])) console.log(`  ${pair}: ${count}`);
    for (const v of violations.slice(0, 15)) console.log(`  - ${v.reg || v.id}: ${v.actual} -> expected ${v.expected}`);
    if (process.argv.includes('--fix') && violations.length) {
      const { ObjectId } = require('mongodb');
      for (const v of violations) {
        await db.collection('vehicles').updateOne(
          { _id: new ObjectId(v.id), status: { $nin: [...LIFECYCLE] } },
          { $set: { status: v.expected } },
        );
      }
      console.log(`  repaired ${violations.length} vehicle status(es) to the allocation-derived value.`);
    } else if (violations.length) {
      process.exitCode = 1;
    }
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
