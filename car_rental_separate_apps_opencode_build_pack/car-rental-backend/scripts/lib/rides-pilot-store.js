/**
 * Shared Local Rides pilot-launch Mongo/CLI helpers (Phase 8.8).
 *
 * Read-only loaders + pincode-centroid lookup used by the pilot launch,
 * readiness/ramp and UAT scripts. Callers must register `ts-node/register`
 * before requiring this module (pure launch rules are TypeScript).
 */
require('reflect-metadata');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const CENTROIDS_PATH = path.join(ROOT, 'src', 'delivery', 'geo', 'data', 'pincode-centroids.json');

let cachedCentroids = null;
let cachedRules = null;

function rules() {
  if (!cachedRules) {
    cachedRules = require(path.join(ROOT, 'src', 'rides', 'launch', 'rides-pilot-launch.rules.ts'));
  }
  return cachedRules;
}

function resolveUri(explicitUri) {
  if (explicitUri) return explicitUri;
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
  return 'mongodb://127.0.0.1:27017/car-rental';
}

function loadPincodeLocations() {
  if (!cachedCentroids) {
    const data = JSON.parse(fs.readFileSync(CENTROIDS_PATH, 'utf8'));
    const out = {};
    for (const [pin, record] of Object.entries(data.records || {})) {
      out[pin] = { lat: Number(record.lat), lng: Number(record.lng) };
    }
    cachedCentroids = out;
  }
  return cachedCentroids;
}

function argValue(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  if (found) return found.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith('--')) {
    return process.argv[index + 1];
  }
  return fallback;
}

function hasFlag(name) {
  return process.argv.slice(2).includes(`--${name}`) || String(argValue(name, 'false')).toLowerCase() === 'true';
}

function intArg(name, fallback, min, max) {
  const raw = argValue(name, '');
  if (raw === '' || raw === undefined || raw === null) return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function csvArg(name, fallback) {
  const raw = argValue(name, '');
  if (!raw) return fallback;
  const values = String(raw)
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return values.length ? values : fallback;
}

function parseNowArg(name = 'now') {
  const raw = argValue(name, '');
  if (!raw) return new Date();
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) throw new Error(`Invalid --${name} date: ${raw}`);
  return date;
}

function redactUri(uri) {
  return String(uri || '').replace(/\/\/[^@/]+@/, '//***@');
}

function writeEvidence(evidenceDir, prefix, evidence, root = ROOT) {
  const dir = path.resolve(root, evidenceDir || 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(dir, `${prefix}-${stamp}.json`);
  const payload = { ...evidence, evidenceFile: file };
  fs.writeFileSync(file, JSON.stringify(payload, null, 2));
  return { file, payload };
}

function groupBy(rows, keyFn) {
  const map = new Map();
  for (const row of rows) {
    const key = keyFn(row);
    if (!key) continue;
    const list = map.get(key) || [];
    list.push(row);
    map.set(key, list);
  }
  return map;
}

async function loadCompanySupplyContext(db, companyId) {
  const [riders, vehicles, documents, availabilities] = await Promise.all([
    db.collection('riders').find({ companyId }).toArray(),
    db.collection('ridervehicles').find({ companyId }).toArray(),
    db.collection('riderdocuments').find({ companyId }).toArray(),
    db.collection('rideravailability').find({ companyId }).toArray(),
  ]);
  return {
    companyId,
    riders,
    vehiclesByRider: groupBy(vehicles, (row) => row.riderId),
    documentsByRider: groupBy(documents, (row) => row.riderId),
    availabilityByRider: new Map(availabilities.map((row) => [row.riderId, row])),
  };
}

function pickVehicleForRider(rider, vehicles) {
  const list = Array.isArray(vehicles) ? vehicles : [];
  if (!list.length) return null;
  if (rider?.activeVehicleId) {
    const active = list.find((row) => String(row.vehicleId) === String(rider.activeVehicleId));
    if (active) return active;
  }
  return (
    list.find((row) => String(row.status || 'active') === 'active') ||
    list.find((row) => String(row.status || '') === 'active') ||
    list[0] ||
    null
  );
}

function buildZoneSupplyRows({ zone, context, pincodeLocations, maxPincodeDistanceKm }) {
  const { nearestRidePincode } = rules();
  const pincodes = Array.isArray(zone?.pincodes) ? zone.pincodes.map(String) : [];
  const zoneLocations = {};
  for (const pin of pincodes) {
    if (pincodeLocations[pin]) zoneLocations[pin] = pincodeLocations[pin];
  }
  const rows = [];
  for (const rider of context.riders || []) {
    const riderZones = Array.isArray(rider.zoneIds) ? rider.zoneIds.map(String).filter(Boolean) : [];
    if (riderZones.length > 0 && !riderZones.includes(String(zone.zoneId))) continue;
    const availability = context.availabilityByRider.get(rider.riderId) || null;
    const vehicle = pickVehicleForRider(rider, context.vehiclesByRider.get(rider.riderId));
    const nearest = availability
      ? nearestRidePincode(
          availability.lat,
          availability.lng,
          zoneLocations,
          maxPincodeDistanceKm || 50,
        )
      : null;
    const pincode = nearest?.pincode || (typeof rider.pincode === 'string' ? rider.pincode : undefined);
    const documents = context.documentsByRider.get(rider.riderId) || [];
    const synthetic =
      rider.syntheticSeed === true ||
      availability?.syntheticSeed === true ||
      vehicle?.syntheticSeed === true ||
      String(rider.seedSource || '').startsWith('rides-pilot') ||
      String(availability?.seedSource || '').startsWith('rides-pilot') ||
      String(vehicle?.seedSource || '').startsWith('rides-pilot');
    rows.push({
      riderId: rider.riderId,
      companyId: rider.companyId,
      pincode,
      zoneIds: riderZones,
      riderStatus: rider.status,
      kycStatus: rider.kycStatus,
      documentsVerified: rider.documentsVerified === true,
      documentsExpireAt: rider.documentsExpireAt,
      suspended: rider.suspended === true,
      supportBlocked: rider.supportBlocked === true,
      availabilityStatus: availability?.status,
      acceptingJobs: availability?.acceptingJobs === true,
      lastHeartbeatAt: availability?.lastHeartbeatAt,
      stale: availability?.stale === true,
      mockLocationFlagged: availability?.mockLocationFlagged === true,
      lat: availability?.lat,
      lng: availability?.lng,
      vehicle: vehicle
        ? {
            vehicleId: vehicle.vehicleId,
            vehicleClass: vehicle.vehicleClass,
            status: vehicle.status,
            documentsVerified: vehicle.documentsVerified === true,
            verifiedAt: vehicle.verifiedAt,
            documentsExpireAt: vehicle.documentsExpireAt,
            seats: vehicle.seats,
            isAC: vehicle.isAC === true,
            synthetic: vehicle.syntheticSeed === true,
            seedSource: vehicle.seedSource,
          }
        : null,
      documents: (documents || []).map((doc) => ({
        documentId: doc.documentId,
        type: doc.type,
        status: doc.status,
        expiresAt: doc.expiresAt,
        vehicleId: doc.vehicleId,
        companyId: doc.companyId,
      })),
      synthetic,
      seedSource: rider.seedSource || availability?.seedSource,
    });
  }
  return rows;
}

async function loadZoneContext({ db, companyId, zoneId }) {
  const zone = await db.collection('ridezones').findOne({ companyId, zoneId });
  return zone;
}

module.exports = {
  ROOT,
  argValue,
  hasFlag,
  intArg,
  csvArg,
  parseNowArg,
  resolveUri,
  loadPincodeLocations,
  redactUri,
  writeEvidence,
  loadCompanySupplyContext,
  buildZoneSupplyRows,
  pickVehicleForRider,
  loadZoneContext,
  rules,
};
