#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Local Rides Phase 8.5 load/soak harness against a real MongoDB scratch DB.
 *
 * 1. Parallel dispatch/accept race: N rides x M competing offers accepted
 *    concurrently (default 20 rides x 100 offers = 2,000 accepts at concurrency
 *    100; "100x" offers per ride). Asserts exactly one winner per ride, clean
 *    409 conflicts for losers, one active assignment per ride/rider/vehicle,
 *    linked accepted offer, and BUSY availability only for winners.
 * 2. Soak: repeats bounded synthetic race batches for --soak-seconds (default
 *    15s local accelerated run; use --soak-seconds=86400 for a 24h staging
 *    soak), verifies invariants every cycle and deletes each batch to keep the
 *    scratch DB bounded. Reports p50/p95/p99 latency + heap peak.
 *
 * Runs production RideAcceptService + real Mongoose schemas/indexes against an
 * isolated scratch database (dropped at the end unless --keep-db=true or an
 * explicit --uri is supplied). This is a local single-process Mongo run; a
 * deployed multi-replica 24h staging soak remains an ops/staging gate.
 *
 * Usage (after `npm run build` not required; uses ts-node/register):
 *   node scripts/rides-load-soak.js
 *   node scripts/rides-load-soak.js --rides=20 --offers-per-ride=100 --concurrency=100 --soak-seconds=15 --soak-batch=5 --soak-offers-per-ride=10 --soak-interval-ms=200
 *   node scripts/rides-load-soak.js --soak-seconds=86400 --soak-batch=25 --soak-offers-per-ride=20 --soak-interval-ms=1000
 *   node scripts/rides-load-soak.js --uri=mongodb://127.0.0.1:27017/wheelhouse_rides_load_scratch
 *
 * Env equivalents: RIDES_LOAD_RIDES, RIDES_LOAD_OFFERS_PER_RIDE,
 * RIDES_LOAD_CONCURRENCY, RIDES_SOAK_SECONDS, RIDES_SOAK_BATCH,
 * RIDES_SOAK_OFFERS_PER_RIDE, RIDES_SOAK_INTERVAL_MS, RIDES_LOAD_P95_MS,
 * RIDES_LOAD_URI, RIDES_LOAD_BASE_URI.
 * Evidence JSON: backups/rides-load-soak-<timestamp>.json
 * Exit codes: 0 pass, 1 invariant/threshold failure, 2 MongoDB unavailable.
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

// Mongoose's compatibility shim warns every time services pass the legacy
// `new: true` option to findOneAndUpdate; keep harness output readable.
const originalEmitWarning = process.emitWarning.bind(process);
process.emitWarning = (warning, ...args) => {
  const text = typeof warning === 'string' ? warning : String(warning?.message || '');
  if (text.includes('`new` option for `findOneAndUpdate()`')) return;
  return originalEmitWarning(warning, ...args);
};

const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');
const mongoose = require('mongoose');

const { RideSchema } = require('../src/rides/rides/schemas/ride.schema.ts');
const { RideOfferSchema } = require('../src/rides/dispatch/schemas/ride-offer.schema.ts');
const { RideAssignmentSchema } = require('../src/rides/dispatch/schemas/ride-assignment.schema.ts');
const {
  RiderAvailabilitySchema,
} = require('../src/delivery/riders/schemas/rider-availability.schema.ts');
const { RideAcceptService } = require('../src/rides/dispatch/ride-accept.service.ts');
const { RideRiderLockService } = require('../src/rides/dispatch/ride-lock.service.ts');
const {
  RIDE_HARDENING_DEFAULTS,
  evaluateRideRaceInvariants,
  evaluateRideSoakResult,
  resolveRideHardeningPolicy,
  summarizeRideLatencies,
} = require('../src/rides/hardening/rides-hardening.rules.ts');

function argValue(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function intArg(name, envName, fallback, min, max) {
  const raw = argValue(name, process.env[envName] ?? String(fallback));
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(parsed)));
}

function boolArg(name, fallback = false) {
  const raw = String(argValue(name, String(fallback))).trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runPool(items, limit, worker) {
  let next = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, limit), Math.max(1, items.length)) },
    async () => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        await worker(items[index], index);
      }
    },
  );
  await Promise.all(workers);
}

function heapMb() {
  return round2(process.memoryUsage().heapUsed / 1024 / 1024);
}

function errorResponse(error) {
  try {
    return error?.getResponse?.() ?? error?.response ?? {};
  } catch {
    return {};
  }
}

function buildScratchUri() {
  const explicit = String(argValue('uri', '') || process.env.RIDES_LOAD_URI || '').trim();
  if (explicit) return { uri: explicit, createdScratch: false };
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const base = String(
    process.env.RIDES_LOAD_BASE_URI ||
      argValue('base-uri', '') ||
      'mongodb://127.0.0.1:27017',
  )
    .trim()
    .replace(/\/+$/, '');
  return {
    uri: `${base}/wheelhouse_rides_load_${stamp}`,
    createdScratch: true,
  };
}

function buildDriverDocs(companyId, prefix, rideCount, offersPerRide, now) {
  const rides = [];
  const offers = [];
  const availabilities = [];
  const attempts = [];
  for (let r = 0; r < rideCount; r += 1) {
    const rideId = `${prefix}_rd_${r}`;
    rides.push({
      rideId,
      companyId,
      customerId: `${prefix}_cust_${r}`,
      zoneId: 'zone_a',
      vehicleClass: 'BIKE',
      paymentMode: 'online',
      status: 'searching_driver',
      pickup: { lat: 17.44, lng: 78.44, addressLabel: 'Hitech City Gate' },
      drop: { lat: 17.45, lng: 78.46, addressLabel: 'Jubilee Hills' },
      distanceKm: 6,
      durationMin: 10,
      approximate: false,
      fareSnapshot: {
        fareSubtotalPaise: 6600,
        platformFeeChargePaise: 300,
        pickupCompensationPaise: 0,
        totalChargePaise: 6900,
        currency: 'INR',
      },
      assignment: {},
      dispatch: {
        startedAt: now,
        wave: 1,
        offersIssued: offersPerRide,
        zoneSnapshot: {
          zoneId: 'zone_a',
          active: true,
          enabledVehicleClasses: ['BIKE'],
          paymentMethods: ['online', 'cash'],
          permitFlags: { bikeTaxi: true, cab: true },
          cancellationPolicy: {},
          maxRoadKm: 60,
          tier: 'tier_1',
        },
      },
      timeline: [
        { status: 'searching_driver', at: now.toISOString(), actor: { type: 'customer', id: `${prefix}_cust_${r}` } },
      ],
      events: [
        {
          seq: 1,
          rideId,
          type: 'ride.created',
          data: { status: 'searching_driver' },
          sentAt: now.toISOString(),
        },
      ],
      version: 0,
      eventSequence: 1,
    });
    for (let o = 0; o < offersPerRide; o += 1) {
      const riderId = `${prefix}_rider_${r}_${o}`;
      const vehicleId = `${prefix}_veh_${r}_${o}`;
      const offerId = `${prefix}_ro_${r}_${o}`;
      offers.push({
        offerId,
        companyId,
        rideId,
        riderId,
        vehicleId,
        score: 80,
        scoreBreakdown: { score: 80 },
        wave: 1,
        expiresAt: new Date(now.getTime() + 300_000),
        sentAt: now,
        status: 'sent',
        offerSnapshot: { vehicleClass: 'BIKE', paymentMode: 'online' },
        version: 0,
      });
      availabilities.push({
        riderId,
        companyId,
        status: 'ONLINE',
        acceptingJobs: true,
        lastHeartbeatAt: now,
        version: 0,
      });
      attempts.push({ companyId, riderId, offerId, rideId });
    }
  }
  return { rides, offers, availabilities, attempts };
}

async function insertBatch(models, docs) {
  const chunk = 1000;
  for (let i = 0; i < docs.rides.length; i += chunk) {
    await models.Ride.insertMany(docs.rides.slice(i, i + chunk), { ordered: false });
  }
  for (let i = 0; i < docs.offers.length; i += chunk) {
    await models.RideOffer.insertMany(docs.offers.slice(i, i + chunk), { ordered: false });
  }
  for (let i = 0; i < docs.availabilities.length; i += chunk) {
    await models.RiderAvailability.insertMany(docs.availabilities.slice(i, i + chunk), {
      ordered: false,
    });
  }
}

async function deleteCompanyBatch(models, companyId) {
  await Promise.all([
    models.RideAssignment.deleteMany({ companyId }),
    models.RideOffer.deleteMany({ companyId }),
    models.Ride.deleteMany({ companyId }),
    models.RiderAvailability.deleteMany({ companyId }),
  ]);
}

async function fetchBatch(models, companyId) {
  const [rides, offers, assignments, availabilities] = await Promise.all([
    models.Ride.find({ companyId }).lean(),
    models.RideOffer.find({ companyId }).lean(),
    models.RideAssignment.find({ companyId }).lean(),
    models.RiderAvailability.find({ companyId }).lean(),
  ]);
  return {
    rides: rides.map((row) => ({ ...row, companyId: String(row.companyId) })),
    offers: offers.map((row) => ({ ...row, companyId: String(row.companyId) })),
    assignments: assignments.map((row) => ({ ...row, companyId: String(row.companyId) })),
    availabilities: availabilities.map((row) => ({ ...row, companyId: String(row.companyId) })),
  };
}

async function runRaceBatch(options) {
  const {
    models,
    service,
    companyId,
    prefix,
    rideCount,
    offersPerRide,
    concurrency,
    now,
    deleteAfter,
  } = options;
  const docs = buildDriverDocs(companyId, prefix, rideCount, offersPerRide, now);
  await insertBatch(models, docs);
  const latencies = [];
  const conflictCounts = {};
  const unexpectedSamples = [];
  let winners = 0;
  let unexpectedErrors = 0;

  await runPool(docs.attempts, concurrency, async (attempt) => {
    const started = performance.now();
    try {
      const result = await service.acceptOffer({
        companyId: attempt.companyId,
        riderId: attempt.riderId,
        offerId: attempt.offerId,
        now,
        env: {},
      });
      latencies.push(round2(performance.now() - started));
      if (result?.accepted === true) winners += 1;
      else {
        unexpectedErrors += 1;
        if (unexpectedSamples.length < 5) {
          unexpectedSamples.push({ offerId: attempt.offerId, error: 'non_accepted_result' });
        }
      }
    } catch (error) {
      latencies.push(round2(performance.now() - started));
      const response = errorResponse(error);
      const code = String(response.code || error?.name || 'UNKNOWN');
      if (
        error?.status === 409 ||
        ['RIDE_OFFER_ALREADY_TAKEN', 'RIDE_OFFER_EXPIRED', 'RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'RIDE_VEHICLE_ALREADY_ASSIGNED'].includes(
          code,
        )
      ) {
        conflictCounts[code] = (conflictCounts[code] || 0) + 1;
      } else {
        unexpectedErrors += 1;
        if (unexpectedSamples.length < 5) {
          unexpectedSamples.push({
            offerId: attempt.offerId,
            code,
            message: String(error?.message || error).slice(0, 240),
          });
        }
      }
    }
  });

  const snapshot = await fetchBatch(models, companyId);
  const invariants = evaluateRideRaceInvariants(snapshot, {
    requireAssignedRideStatus: true,
    checkAvailability: true,
    requireOfferAssignmentLink: true,
  });
  const finalInvariants = invariants;

  const expectedWinners = rideCount;
  const expectedConflicts = docs.attempts.length - rideCount;
  const conflictTotal = Object.values(conflictCounts).reduce((sum, count) => sum + count, 0);
  const failures = [...finalInvariants.failures];
  if (winners !== expectedWinners) failures.push(`winner_count:${winners}!=${expectedWinners}`);
  if (unexpectedErrors !== 0) failures.push(`unexpected_errors:${unexpectedErrors}`);
  if (conflictTotal !== expectedConflicts) {
    failures.push(`conflict_count:${conflictTotal}!=${expectedConflicts}`);
  }
  if (snapshot.rides.some((ride) => String(ride.status) !== 'driver_assigned')) {
    failures.push('rides_not_all_driver_assigned');
  }
  if (snapshot.assignments.filter((row) => row.isActive === true).length !== expectedWinners) {
    failures.push('active_assignment_count_mismatch');
  }

  if (deleteAfter) await deleteCompanyBatch(models, companyId);

  return {
    companyId,
    rides: rideCount,
    offersPerRide,
    attempts: docs.attempts.length,
    winners,
    expectedWinners,
    conflicts: conflictCounts,
    conflictTotal,
    unexpectedErrors,
    unexpectedSamples,
    latency: summarizeRideLatencies(latencies),
    latencySamples: latencies,
    invariants: finalInvariants,
    failures,
    ok: failures.length === 0,
  };
}

async function main() {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const policy = resolveRideHardeningPolicy(process.env);
  const evidenceDir = path.resolve(process.cwd(), argValue('evidence-dir', 'backups'));
  const { uri, createdScratch } = buildScratchUri();
  const keepDb = boolArg('keep-db', false);

  const rideCount = intArg('rides', 'RIDES_LOAD_RIDES', 20, 1, 500);
  const offersPerRide = intArg(
    'offers-per-ride',
    'RIDES_LOAD_OFFERS_PER_RIDE',
    Math.min(policy.raceMultiplier, RIDE_HARDENING_DEFAULTS.maxRaceMultiplier),
    1,
    500,
  );
  const concurrency = intArg(
    'concurrency',
    'RIDES_LOAD_CONCURRENCY',
    Math.min(100, rideCount * offersPerRide),
    1,
    500,
  );
  const soakSeconds = intArg('soak-seconds', 'RIDES_SOAK_SECONDS', 15, 0, 7 * 86_400);
  const soakBatch = intArg(
    'soak-batch',
    'RIDES_SOAK_BATCH',
    Math.min(5, policy.soakBatch),
    1,
    100,
  );
  const soakOffersPerRide = intArg(
    'soak-offers-per-ride',
    'RIDES_SOAK_OFFERS_PER_RIDE',
    10,
    1,
    500,
  );
  const soakIntervalMs = intArg(
    'soak-interval-ms',
    'RIDES_SOAK_INTERVAL_MS',
    200,
    0,
    60_000,
  );

  let connected = false;
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000 });
    connected = true;
  } catch (error) {
    console.error(`MongoDB unavailable: ${error.message}`);
    process.exit(2);
  }

  let exitCode = 0;
  let report = null;
  try {
    const conn = mongoose.connection;
    const models = {
      Ride: conn.model('RideLoad', RideSchema, 'rides'),
      RideOffer: conn.model('RideOfferLoad', RideOfferSchema, 'ride_offers'),
      RideAssignment: conn.model('RideAssignmentLoad', RideAssignmentSchema, 'ride_assignments'),
      RiderAvailability: conn.model(
        'RiderAvailabilityLoad',
        RiderAvailabilitySchema,
        'rideravailability',
      ),
    };
    await Promise.all([
      models.Ride.createIndexes(),
      models.RideOffer.createIndexes(),
      models.RideAssignment.createIndexes(),
      models.RiderAvailability.createIndexes(),
    ]);

    const locks = new RideRiderLockService(undefined);
    const service = new RideAcceptService(
      models.RideOffer,
      models.RideAssignment,
      models.Ride,
      locks,
      undefined,
      undefined,
      models.RiderAvailability,
    );
    const now = new Date();

    const race = await runRaceBatch({
      models,
      service,
      companyId: 'comp_race',
      prefix: 'load',
      rideCount,
      offersPerRide,
      concurrency,
      now,
      deleteAfter: false,
    });

    let soak = {
      skipped: soakSeconds <= 0,
      elapsedSec: 0,
      targetSec: policy.soakTargetSec,
      cycles: 0,
      jobs: 0,
      attempts: 0,
      invariantFailures: 0,
      errors: 0,
      latency: summarizeRideLatencies([]),
      heapPeakMb: heapMb(),
      evaluation: null,
    };
    if (soakSeconds > 0) {
      const soakStarted = Date.now();
      const soakEnd = soakStarted + soakSeconds * 1000;
      const soakLatencies = [];
      let cycles = 0;
      let jobs = 0;
      let attempts = 0;
      let invariantFailures = 0;
      let errors = 0;
      let heapPeak = heapMb();
      while (cycles === 0 || Date.now() < soakEnd) {
        const cycle = cycles;
        const companyId = `comp_soak_${cycle}_${Date.now()}`;
        const cycleStart = Date.now();
        try {
          const result = await runRaceBatch({
            models,
            service,
            companyId,
            prefix: `soak_${cycle}`,
            rideCount: soakBatch,
            offersPerRide: soakOffersPerRide,
            concurrency: Math.min(concurrency, soakBatch * soakOffersPerRide),
            now: new Date(),
            deleteAfter: true,
          });
          cycles += 1;
          jobs += soakBatch;
          attempts += result.attempts;
          if (!result.ok) invariantFailures += 1;
          if (result.unexpectedErrors > 0) errors += 1;
          // Bound memory for long soaks while preserving representative accept
          // latency samples (first 50k attempts are kept).
          for (const sample of result.latencySamples ?? []) {
            if (soakLatencies.length < 50_000) soakLatencies.push(sample);
          }
          heapPeak = Math.max(heapPeak, heapMb());
        } catch (error) {
          cycles += 1;
          errors += 1;
          if (error?.code !== 11000) {
            // Best-effort cleanup of a failed cycle batch.
            await deleteCompanyBatch(models, companyId).catch(() => undefined);
          }
        }
        if (Date.now() >= soakEnd) break;
        const elapsed = Date.now() - cycleStart;
        const wait = Math.max(0, soakIntervalMs - elapsed);
        if (wait > 0) await sleep(Math.min(wait, Math.max(0, soakEnd - Date.now())));
      }
      const elapsedSec = round2((Date.now() - soakStarted) / 1000);
      const evaluation = evaluateRideSoakResult({
        elapsedSec,
        targetSec: policy.soakTargetSec,
        cycles,
        invariantFailures,
        errors,
        latenciesMs: soakLatencies,
        latencyLimitMs: policy.p95ThresholdMs,
        requireFullTarget: false,
      });
      soak = {
        skipped: false,
        elapsedSec,
        targetSec: policy.soakTargetSec,
        cycles,
        jobs,
        attempts,
        invariantFailures,
        errors,
        latency: evaluation.latency,
        heapPeakMb: heapPeak,
        evaluation,
      };
    }

    const racePassed =
      race.ok &&
      race.latency.p95Ms <= policy.p95ThresholdMs &&
      race.invariants.ok &&
      race.unexpectedErrors === 0;
    if (race.latency.p95Ms > policy.p95ThresholdMs) {
      race.failures.push(`race_p95_over_limit:${race.latency.p95Ms}>${policy.p95ThresholdMs}`);
    }
    const soakPassed = soak.skipped || Boolean(soak.evaluation?.ok);
    const passed = racePassed && soakPassed;
    report = {
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      mode: 'real-mongodb-scratch-single-process',
      database: mongoose.connection.name,
      uriHost: uri.replace(/\/\/[^@/]+@/, '//***@').split('/').slice(0, 3).join('/'),
      createdScratch,
      keptDatabase: keepDb && createdScratch,
      config: {
        rides: rideCount,
        offersPerRide,
        concurrency,
        soakSeconds,
        soakBatch,
        soakOffersPerRide,
        soakIntervalMs,
        p95ThresholdMs: policy.p95ThresholdMs,
        soakTargetSec: policy.soakTargetSec,
      },
      race,
      soak,
      full24hSoakTargetMet: soak.skipped ? false : soak.elapsedSec >= policy.soakTargetSec,
      stagingRequired: soak.skipped || soak.elapsedSec < policy.soakTargetSec,
      passed,
    };
    exitCode = passed ? 0 : 1;
  } catch (error) {
    console.error(error);
    report = {
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      mode: 'real-mongodb-scratch-single-process',
      database: connected ? mongoose.connection.name : null,
      passed: false,
      error: String(error?.message || error),
    };
    exitCode = 1;
  } finally {
    try {
      if (createdScratch && !keepDb) {
        await mongoose.connection.dropDatabase();
      }
    } catch (error) {
      console.warn(`Scratch DB cleanup warning: ${error.message}`);
    }
    try {
      await mongoose.disconnect();
    } catch {
      /* ignore */
    }
  }

  fs.mkdirSync(evidenceDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const out = path.join(evidenceDir, `rides-load-soak-${stamp}.json`);
  fs.writeFileSync(out, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  console.log(`Evidence: ${out}`);
  process.exit(exitCode);
}

main().catch((error) => {
  console.error(error);
  process.exit(2);
});
