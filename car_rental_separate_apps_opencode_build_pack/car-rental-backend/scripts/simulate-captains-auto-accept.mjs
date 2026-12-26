/**
 * Standalone Dev Test Layer — Nearest-Captain Auto-Accept Simulator
 *
 * Does NOT modify any production code.
 * - Watches Mongo `ride_offers` (status: 'sent') created when you book a ride in the customer app.
 * - Computes real Haversine distance (meters) from pickup to each offered seeded captain.
 * - Also evaluates near-drop eligibility: if a captain has an `in_progress` ride with
 *   remaining distance to drop <= `--near-drop-km` (default 2 km), marks them eligible
 *   for chained/back-to-back ride acceptance testing.
 * - Picks the nearest eligible captain (preferring exact distance in meters) and calls
 *   the real `POST /api/v1/rider/rides/offers/:offerId/accept` endpoint after a short delay.
 *
 * Usage:
 *   node scripts/simulate-captains-auto-accept.mjs
 *   node scripts/simulate-captains-auto-accept.mjs --accept-delay-ms=2500 --near-drop-km=2
 *   node scripts/simulate-captains-auto-accept.mjs --max-radius-m=1500
 *   node scripts/simulate-captains-auto-accept.mjs --dry-run
 *   node scripts/simulate-captains-auto-accept.mjs --no-heartbeat
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.resolve(__dirname, '../.env');

function loadEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l && !l.startsWith('#') && l.includes('='))
      .map((l) => {
        const i = l.indexOf('=');
        return [
          l.slice(0, i).trim(),
          l.slice(i + 1).trim().replace(/^['"]|['"]$/g, ''),
        ];
      }),
  );
}

const env = loadEnv(envPath);
const args = process.argv.slice(2);

function getArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const DRY_RUN = args.includes('--dry-run');
const NO_HEARTBEAT = args.includes('--no-heartbeat');
const COMPANY_ID = getArg('company', process.env.SEED_COMPANY_ID || 'comp_demo_seed01');
const API_BASE = getArg('api', `http://127.0.0.1:${env.PORT || '4100'}/api/v1`).replace(/\/+$/, '');
const POLL_MS = Math.max(500, Number(getArg('poll-ms', '1500')) || 1500);
const ACCEPT_DELAY_MS = Math.max(0, Number(getArg('accept-delay-ms', '2000')) || 2000);
const MAX_RADIUS_M = Number(getArg('max-radius-m', '0')) || 0; // 0 = no extra cap beyond dispatch wave
const NEAR_DROP_KM = Math.max(0.1, Number(getArg('near-drop-km', '2')) || 2);
const ONLY_SEEDED = !args.includes('--include-real');
const JWT_SECRET =
  env.JWT_ACCESS_SECRET ||
  process.env.JWT_ACCESS_SECRET ||
  'wheelhouse-dev-secret-change-me';

const handledOffers = new Set();
const attemptedRides = new Set();
const inFlightRides = new Set();

function haversineMeters(lat1, lng1, lat2, lng2) {
  if (
    !Number.isFinite(lat1) ||
    !Number.isFinite(lng1) ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lng2)
  ) {
    return null;
  }
  const R = 6_371_000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function b64url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function signRiderToken(riderId, companyId) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(
    JSON.stringify({
      sub: riderId,
      riderId,
      companyId,
      kind: 'rider',
      role: 'rider',
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const data = `${header}.${payload}`;
  const sig = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(data)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${data}.${sig}`;
}

function formatDist(meters) {
  if (meters === null || meters === undefined) return 'n/a';
  if (meters < 1000) return `${meters}m`;
  return `${(meters / 1000).toFixed(2)}km`;
}

async function printFleetSummary(db) {
  const avail = await db
    .collection('rideravailability')
    .find({
      companyId: COMPANY_ID,
      status: 'ONLINE',
      ...(ONLY_SEEDED
        ? { $or: [{ riderId: 'rider_demo_captain_01' }, { riderId: { $regex: '^rider_seed_' } }] }
        : {}),
    })
    .toArray();

  const riders = await db
    .collection('riders')
    .find({
      companyId: COMPANY_ID,
      riderId: { $in: avail.map((a) => a.riderId) },
    })
    .project({ riderId: 1, fullName: 1, vehicleClasses: 1 })
    .toArray();

  const byClass = {};
  for (const r of riders) {
    const cls = Array.isArray(r.vehicleClasses) ? r.vehicleClasses[0] : 'UNKNOWN';
    byClass[cls] = (byClass[cls] || 0) + 1;
  }

  console.log('\n============================================================');
  console.log(' Kwiqdo Auto-Accept Pilot Simulator (DEV TEST LAYER)');
  console.log('============================================================');
  console.log(` Company       : ${COMPANY_ID}`);
  console.log(` API           : ${API_BASE}`);
  console.log(` Online pool   : ${avail.length} pilots (${ONLY_SEEDED ? 'seeded only' : 'all'})`);
  console.log(` Accept delay  : ${ACCEPT_DELAY_MS}ms (so you see radar reach live)`);
  console.log(` Near-drop rule: <= ${NEAR_DROP_KM} km to active drop eligible`);
  console.log(` Radius cap    : ${MAX_RADIUS_M > 0 ? `${MAX_RADIUS_M}m` : 'none (uses dispatch wave)'}`);
  console.log(` Mode          : ${DRY_RUN ? 'DRY RUN (log only)' : 'LIVE AUTO-ACCEPT'}`);
  console.log(` Heartbeats    : ${NO_HEARTBEAT ? 'off' : 'on (20s)'}`);
  console.log(` By class      : ${Object.entries(byClass).map(([k, v]) => `${k}=${v}`).join(' ')}`);
  console.log('============================================================');
  console.log(' Waiting for ride offers... Book a ride in the app now.\n');
}

async function refreshHeartbeats(db) {
  const now = new Date();
  await db.collection('rideravailability').updateMany(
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
    },
  );
}

async function getActiveTripRemainingKm(db, riderIds) {
  if (!riderIds.length) return new Map();
  const assignments = await db
    .collection('ride_assignments')
    .find({
      companyId: COMPANY_ID,
      riderId: { $in: riderIds },
      status: { $in: ['assigned', 'en_route_pickup', 'arrived_pickup', 'in_progress'] },
    })
    .toArray();

  const rideIds = assignments.map((a) => a.rideId).filter(Boolean);
  if (!rideIds.length) return new Map();

  const rides = await db
    .collection('rides')
    .find({ companyId: COMPANY_ID, rideId: { $in: rideIds } })
    .project({ rideId: 1, status: 1, drop: 1 })
    .toArray();
  const rideMap = new Map(rides.map((r) => [r.rideId, r]));

  const avails = await db
    .collection('rideravailability')
    .find({ companyId: COMPANY_ID, riderId: { $in: assignments.map((a) => a.riderId) } })
    .project({ riderId: 1, lat: 1, lng: 1 })
    .toArray();
  const availMap = new Map(avails.map((a) => [a.riderId, a]));

  const result = new Map();
  for (const a of assignments) {
    const ride = rideMap.get(a.rideId);
    const av = availMap.get(a.riderId);
    if (!ride || !av) continue;
    const dropLat = Number(ride.drop?.lat);
    const dropLng = Number(ride.drop?.lng);
    const curLat = Number(av.lat);
    const curLng = Number(av.lng);
    const remMeters = haversineMeters(curLat, curLng, dropLat, dropLng);
    result.set(a.riderId, {
      rideId: ride.rideId,
      status: ride.status,
      remainingKm: remMeters !== null ? remMeters / 1000 : null,
    });
  }
  return result;
}

async function acceptOfferViaApi(offerId, riderId) {
  const token = signRiderToken(riderId, COMPANY_ID);
  const res = await fetch(`${API_BASE}/rider/rides/offers/${encodeURIComponent(offerId)}/accept`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': `sim-accept-${offerId}`,
    },
  });
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { ok: res.ok, status: res.status, body };
}

async function pollOffers(db) {
  const now = new Date();
  const offers = await db
    .collection('ride_offers')
    .find({
      status: 'sent',
      expiresAt: { $gt: now },
      ...(ONLY_SEEDED
        ? { $or: [{ riderId: 'rider_demo_captain_01' }, { riderId: { $regex: '^rider_seed_' } }] }
        : {}),
    })
    .sort({ createdAt: 1 })
    .limit(100)
    .toArray();

  if (!offers.length) return;

  // Group fresh offers by rideId
  const byRide = new Map();
  for (const offer of offers) {
    if (handledOffers.has(offer.offerId)) continue;
    if (attemptedRides.has(offer.rideId) || inFlightRides.has(offer.rideId)) continue;
    const list = byRide.get(offer.rideId) || [];
    list.push(offer);
    byRide.set(offer.rideId, list);
  }

  for (const [rideId, rideOffers] of byRide.entries()) {
    const ride = await db.collection('rides').findOne({ rideId });
    if (!ride || ride.status !== 'searching_driver') {
      rideOffers.forEach((o) => handledOffers.add(o.offerId));
      continue;
    }

    const pickupLat = Number(ride.pickup?.lat);
    const pickupLng = Number(ride.pickup?.lng);
    const riderIds = [...new Set(rideOffers.map((o) => o.riderId))];

    const [avails, riders, activeTrips] = await Promise.all([
      db
        .collection('rideravailability')
        .find({ companyId: COMPANY_ID, riderId: { $in: riderIds } })
        .project({ riderId: 1, lat: 1, lng: 1, status: 1 })
        .toArray(),
      db
        .collection('riders')
        .find({ companyId: COMPANY_ID, riderId: { $in: riderIds } })
        .project({ riderId: 1, fullName: 1, vehicleClasses: 1 })
        .toArray(),
      getActiveTripRemainingKm(db, riderIds),
    ]);

    const availMap = new Map(avails.map((a) => [a.riderId, a]));
    const riderMap = new Map(riders.map((r) => [r.riderId, r]));

    const candidates = rideOffers
      .map((offer) => {
        const av = availMap.get(offer.riderId);
        const r = riderMap.get(offer.riderId);
        const distM = av ? haversineMeters(pickupLat, pickupLng, Number(av.lat), Number(av.lng)) : null;
        const activeTrip = activeTrips.get(offer.riderId) || null;
        const nearDropEligible =
          Boolean(activeTrip) &&
          activeTrip.status === 'in_progress' &&
          activeTrip.remainingKm !== null &&
          activeTrip.remainingKm <= NEAR_DROP_KM;

        const eligible =
          (!activeTrip || nearDropEligible) &&
          (MAX_RADIUS_M <= 0 || (distM !== null && distM <= MAX_RADIUS_M));

        return {
          offer,
          riderId: offer.riderId,
          fullName: r?.fullName || offer.riderId,
          vehicleClass: (r?.vehicleClasses && r.vehicleClasses[0]) || ride.vehicleClass,
          distM,
          activeTrip,
          nearDropEligible,
          eligible,
          mode: activeTrip ? `near-drop(${activeTrip.remainingKm?.toFixed(2) ?? '?'}km left)` : 'free',
        };
      })
      .sort((a, b) => (a.distM ?? 9_999_999) - (b.distM ?? 9_999_999));

    const ts = new Date().toLocaleTimeString();
    console.log(
      `[${ts}] [OFFER] ride=${rideId} class=${ride.vehicleClass} wave=${rideOffers[0].wave} offers=${candidates.length}`,
    );
    for (const c of candidates.slice(0, 6)) {
      const flag = c.eligible ? 'ELIGIBLE' : 'SKIP';
      console.log(
        `   - ${c.riderId} (${c.fullName}) ${c.vehicleClass} dist=${formatDist(c.distM)} mode=${c.mode} [${flag}]`,
      );
    }
    if (candidates.length > 6) {
      console.log(`   ... +${candidates.length - 6} more offered pilots`);
    }

    const winner = candidates.find((c) => c.eligible);
    if (!winner) {
      console.log(`   -> No eligible pilot within rule (waiting for next wave)\n`);
      continue;
    }

    if (DRY_RUN) {
      rideOffers.forEach((o) => handledOffers.add(o.offerId));
      console.log(
        `   -> [DRY-RUN] Would accept via ${winner.riderId} (${winner.fullName}) at ${formatDist(winner.distM)} [${winner.mode}]\n`,
      );
      continue;
    }

    inFlightRides.add(rideId);
    console.log(
      `   -> Selected ${winner.riderId} (${winner.fullName}) at ${formatDist(winner.distM)} [${winner.mode}]. Accepting in ${ACCEPT_DELAY_MS}ms...`,
    );

    setTimeout(async () => {
      try {
        const result = await acceptOfferViaApi(winner.offer.offerId, winner.riderId);
        if (result.ok) {
          attemptedRides.add(rideId);
          rideOffers.forEach((o) => handledOffers.add(o.offerId));
          console.log(
            `[${new Date().toLocaleTimeString()}] [ACCEPTED] ride=${rideId} pilot=${winner.riderId} (${winner.fullName}) class=${winner.vehicleClass} dist=${formatDist(winner.distM)} mode=${winner.mode} HTTP=${result.status}\n`,
          );
        } else {
          handledOffers.add(winner.offer.offerId);
          const msg = result.body?.message || result.body?.code || 'rejected';
          console.log(
            `[${new Date().toLocaleTimeString()}] [REJECTED] ride=${rideId} pilot=${winner.riderId} HTTP=${result.status} reason=${msg}\n`,
          );
        }
      } catch (err) {
        console.error(`[ACCEPT_ERR] ride=${rideId} pilot=${winner.riderId}`, err.message);
      } finally {
        inFlightRides.delete(rideId);
      }
    }, ACCEPT_DELAY_MS);
  }
}

async function main() {
  const mongoUri = env.MONGODB_URI || env.MONGO_URI;
  if (!mongoUri) {
    throw new Error('MONGODB_URI missing in car-rental-backend/.env');
  }
  await mongoose.connect(mongoUri);
  const db = mongoose.connection.db;

  await printFleetSummary(db);

  if (!NO_HEARTBEAT) {
    await refreshHeartbeats(db);
    setInterval(() => {
      refreshHeartbeats(db).catch((e) => console.error('[HEARTBEAT_ERR]', e.message));
    }, 20_000);
  }

  let polling = false;
  const tick = async () => {
    if (polling) return;
    polling = true;
    try {
      await pollOffers(db);
    } catch (err) {
      console.error('[POLL_ERR]', err.message);
    } finally {
      polling = false;
    }
  };

  await tick();
  setInterval(tick, POLL_MS);
}

main().catch((err) => {
  console.error('[SIM_FATAL]', err);
  process.exit(1);
});
