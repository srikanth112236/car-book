#!/usr/bin/env node
/* eslint-disable no-undef */
/**
 * Chunk 7.6 synthetic delivery load + soak + reconciliation report harness.
 *
 * Runs the production dispatch accept/state-machine services against a real
 * MongoDB scratch database (isolated throwaway DB, dropped at the end unless
 * an explicit --uri is supplied). Scenarios:
 *   - load: N synthetic zone jobs x 3 offers (default 500; supports 5,000)
 *     racing concurrently with bounded concurrency -> exactly 1 winner/job,
 *     losers get clean 409 OFFER_ALREADY_TAKEN, zero double-assignment
 *   - soak: continuously re-runs synthetic dispatch batches for the configured
 *     duration (default 15s local quick; pass --soak-seconds=1800 for 30m
 *     staging soak), checking invariants every batch and cleaning each batch
 *     from the scratch DB, reporting p50/p95/p99 latency + memory
 *   - reconciliation fixtures: payout batch vs append-only ledger + COD
 *     collection/remittance variance report -> mismatch count = 0; real
 *     OutboxService + DeliveryReconciliationService cooldown replay -> dead
 *     rows replayed and published, fresh dead rows left for next cooldown
 *
 * Usage:
 *   node scripts/delivery-load-soak.js
 *   node scripts/delivery-load-soak.js --jobs=5000 --concurrency=200 --soak-seconds=1800 --soak-batch=25 --soak-interval-ms=1000
 *   node scripts/delivery-load-soak.js --jobs=500 --soak-seconds=15 --soak-batch=10 --soak-interval-ms=100
 *   node scripts/delivery-load-soak.js --uri=mongodb://127.0.0.1:27017/wheelhouse_delivery_load_scratch
 *
 * Env equivalents: DELIVERY_LOAD_JOBS, DELIVERY_LOAD_CONCURRENCY,
 * DELIVERY_SOAK_SECONDS, DELIVERY_SOAK_BATCH, DELIVERY_SOAK_INTERVAL_MS.
 * Evidence JSON: backups/delivery-load-soak-<timestamp>.json
 * Exit codes: 0 pass, 1 invariant/threshold failure, 2 MongoDB unavailable.
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const { DeliveryJobSchema } = require('../src/delivery/jobs/schemas/delivery-job.schema.ts');
const { DeliveryStopSchema } = require('../src/delivery/jobs/schemas/delivery-stop.schema.ts');
const { DeliveryParcelSchema } = require('../src/delivery/jobs/schemas/delivery-parcel.schema.ts');
const { DeliveryEventSchema } = require('../src/delivery/jobs/schemas/delivery-event.schema.ts');
const { DeliveryOfferSchema } = require('../src/delivery/dispatch/schemas/delivery-offer.schema.ts');
const { DeliveryAssignmentSchema } = require('../src/delivery/dispatch/schemas/delivery-assignment.schema.ts');
const { RiderAvailabilitySchema } = require('../src/delivery/riders/schemas/rider-availability.schema.ts');
const { OutboxEventSchema } = require('../src/common/outbox/outbox-event.schema.ts');
const { TenantWebhookSchema } = require('../src/settings/schemas/tenant-webhook.schema.ts');
const { DeliveryJobStateMachineService } = require('../src/delivery/jobs/delivery-job-state.service.ts');
const { DispatchAcceptService } = require('../src/delivery/dispatch/dispatch-accept.service.ts');
const { RiderLockService } = require('../src/delivery/dispatch/rider-lock.service.ts');
const { OutboxService } = require('../src/common/outbox/outbox.service.ts');
const { DeliveryReconciliationService } = require('../src/delivery/reconciliation/delivery-reconciliation.service.ts');
const { reconcilePayoutBatchData } = require('../src/delivery/finance/rider-finance.rules.ts');
const { buildCodVarianceReport } = require('../src/delivery/cod/cod.rules.ts');
const { summarizeCodVarianceReport, summarizePayoutReconciliations } = require('../src/delivery/reconciliation/reconciliation.rules.ts');
const raceFixtures = require('../src/delivery/dispatch/dispatch-race-fixtures.ts');

const {
  RACE_TIME,
  RACE_DEFAULT_LEASE_TTL_SECONDS,
  offsetSeconds,
  buildRaceJob,
  buildRaceOffer,
  buildRaceAvailability,
  evaluateRaceInvariants,
  conflictCode,
} = raceFixtures;

function argValue(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function intArg(name, envName, fallback, min, max) {
  const raw = argValue(name, process.env[envName] ?? String(fallback));
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

const jobs = intArg('jobs', 'DELIVERY_LOAD_JOBS', 500, 1, 5000);
const concurrency = intArg('concurrency', 'DELIVERY_LOAD_CONCURRENCY', 100, 2, 500);
const offersPerJob = intArg('offers-per-job', 'DELIVERY_LOAD_OFFERS_PER_JOB', 3, 1, 5);
const soakSeconds = intArg('soak-seconds', 'DELIVERY_SOAK_SECONDS', 15, 0, 7200);
const soakBatch = intArg('soak-batch', 'DELIVERY_SOAK_BATCH', 10, 1, 200);
const soakIntervalMs = intArg('soak-interval-ms', 'DELIVERY_SOAK_INTERVAL_MS', 200, 0, 60_000);
const p95LimitMs = intArg('p95-ms', 'DELIVERY_LOAD_P95_MS', 5000, 1, 600_000);
const fixtureBatches = intArg('fixture-batches', 'DELIVERY_FIXTURE_BATCHES', 50, 1, 500);
const keepDb = argValue('keep-db', 'false') === 'true';
const explicitUri = argValue('uri', '') || process.env.DELIVERY_LOAD_URI || '';
const uri =
  explicitUri ||
  `mongodb://127.0.0.1:27017/wheelhouse_delivery_load_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;
const createdScratch = !explicitUri;
const evidenceDir = path.resolve(process.cwd(), argValue('evidence-dir', 'backups'));

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function percentile(values, pct) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return round2(sorted[index]);
}

function latencySummary(values) {
  if (!values.length) return { count: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  return {
    count: values.length,
    p50Ms: percentile(values, 50),
    p95Ms: percentile(values, 95),
    p99Ms: percentile(values, 99),
    maxMs: round2(Math.max(...values)),
  };
}

function memoryMb() {
  return round2(process.memoryUsage().heapUsed / 1024 / 1024);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runPool(items, limit, worker) {
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), Math.max(1, items.length)) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      await worker(items[index], index);
    }
  });
  await Promise.all(workers);
}

async function createInChunks(model, docs, size = 1000) {
  for (let i = 0; i < docs.length; i += size) {
    await model.create(docs.slice(i, i + size));
  }
}

function buildPayoutFixture(index) {
  const payoutId = `load_rpay_${index}`;
  const riders = [`load_rider_${index}_a`, `load_rider_${index}_b`];
  const amounts = [100, 50];
  const total = 150;
  const items = riders.map((riderId, i) => ({
    payoutId: `load_rpi_${index}_${i}`,
    itemId: `load_rpi_${index}_${i}`,
    riderId,
    amount: amounts[i],
    status: 'pending',
    ledgerEntryId: `load_rle_${index}_${i}_pay`,
    balanceAfter: 0,
  }));
  const entries = [];
  for (let i = 0; i < riders.length; i += 1) {
    entries.push(
      {
        entryId: `load_rle_${index}_${i}_earn`,
        riderId: riders[i],
        type: 'job_earning',
        referenceType: 'job',
        referenceId: `load_job_${index}_${i}`,
        amount: amounts[i],
        balanceAfter: amounts[i],
      },
      {
        entryId: `load_rle_${index}_${i}_pay`,
        riderId: riders[i],
        type: 'payout',
        referenceType: 'payout_batch',
        referenceId: payoutId,
        amount: -amounts[i],
        balanceAfter: 0,
      },
    );
  }
  const batch = {
    payoutId,
    status: 'pending',
    totalAmount: total,
    riderCount: riders.length,
    periodFrom: new Date('2026-12-01T00:00:00.000Z'),
    periodTo: new Date('2026-12-31T23:59:59.000Z'),
    items,
  };
  const riderBalances = Object.fromEntries(riders.map((riderId) => [riderId, 0]));
  return { batch, entries, riderBalances };
}

function runFixtureReconciliations(now) {
  const payoutReports = [];
  for (let i = 0; i < fixtureBatches; i += 1) {
    const fixture = buildPayoutFixture(i);
    payoutReports.push(
      reconcilePayoutBatchData({
        batch: fixture.batch,
        entries: fixture.entries,
        riderBalances: fixture.riderBalances,
        now,
      }),
    );
  }
  const payoutSummary = summarizePayoutReconciliations(payoutReports, now);

  const collections = [];
  const remittances = [];
  const collectionCount = fixtureBatches * 2;
  for (let i = 0; i < collectionCount; i += 1) {
    const amount = 100 + (i % 7) * 25.5;
    collections.push({
      collectionId: `load_codcol_${i}`,
      companyId: 'load_cod_comp',
      jobId: `load_cod_job_${i}`,
      riderId: `load_cod_rider_${i % 5}`,
      status: 'remitted',
      amountDue: amount,
      amountCollected: amount,
      variance: 0,
      mismatch: false,
      collectedAt: new Date('2026-12-19T09:00:00.000Z'),
      remittedAt: new Date('2026-12-19T11:00:00.000Z'),
    });
  }
  for (let r = 0; r < 5; r += 1) {
    const pieces = collections.filter((row) => row.riderId === `load_cod_rider_${r}`);
    const expected = round2(pieces.reduce((sum, row) => sum + row.amountCollected, 0));
    remittances.push({
      remittanceId: `load_codrem_${r}`,
      companyId: 'load_cod_comp',
      riderId: `load_cod_rider_${r}`,
      periodFrom: new Date('2026-12-19T00:00:00.000Z'),
      periodTo: new Date('2026-12-19T23:59:59.000Z'),
      amount: expected,
      expectedAmount: expected,
      variance: 0,
      collectionCount: pieces.length,
      method: 'bank',
      remittanceRef: `LOAD-COD-REF-${r}`,
      status: 'matched',
    });
  }
  const codReport = buildCodVarianceReport({
    companyId: 'load_cod_comp',
    collections,
    remittances,
    generatedAt: now,
  });
  const codSummary = summarizeCodVarianceReport({ ...codReport, collections, remittances }, now);
  return {
    payout: {
      batches: payoutSummary.batches,
      mismatchBatches: payoutSummary.mismatchBatches,
      matchedBatches: payoutSummary.matchedBatches,
      mismatchCount: payoutSummary.mismatchCount,
    },
    cod: {
      collectionsChecked: codSummary.collectionsChecked,
      remittancesChecked: codSummary.remittancesChecked,
      collectionMismatches: codSummary.collectionMismatches,
      remittanceMismatches: codSummary.remittanceMismatches,
      mismatchCount: codSummary.mismatchCount,
      amountCollected: codSummary.amountCollected,
      remittedAmount: codSummary.remittedAmount,
    },
    mismatchCount: payoutSummary.mismatchCount + codSummary.mismatchCount,
  };
}

async function main() {
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  let conn;
  try {
    conn = await mongoose
      .createConnection(uri, { serverSelectionTimeoutMS: 5000 })
      .asPromise();
  } catch (error) {
    const wrapped = new Error(
      `MongoDB unavailable for delivery load/soak harness (${uri}): ${error?.message || error}`,
    );
    wrapped.code = 'LOAD_NO_DB';
    throw wrapped;
  }

  const models = {};
  let outcome;
  let failure = null;
  try {
    const Job = conn.model('LoadDeliveryJob', DeliveryJobSchema);
    const Stop = conn.model('LoadDeliveryStop', DeliveryStopSchema);
    const Parcel = conn.model('LoadDeliveryParcel', DeliveryParcelSchema);
    const Event = conn.model('LoadDeliveryEvent', DeliveryEventSchema);
    const Offer = conn.model('LoadDeliveryOffer', DeliveryOfferSchema);
    const Assignment = conn.model('LoadDeliveryAssignment', DeliveryAssignmentSchema);
    const Availability = conn.model('LoadRiderAvailability', RiderAvailabilitySchema);
    const OutboxEvent = conn.model('LoadOutboxEvent', OutboxEventSchema);
    const TenantWebhook = conn.model('LoadTenantWebhook', TenantWebhookSchema);
    Object.assign(models, { Job, Stop, Parcel, Event, Offer, Assignment, Availability, OutboxEvent, TenantWebhook });

    await Promise.all([
      Job.init(),
      Stop.init(),
      Parcel.init(),
      Event.init(),
      Offer.init(),
      Assignment.init(),
      Availability.init(),
      OutboxEvent.init(),
      TenantWebhook.init(),
    ]);

    const noopOutbox = { enqueue: async () => undefined };
    const audit = { write: async () => undefined };
    const stateService = new DeliveryJobStateMachineService(Job, Stop, Parcel, Event, noopOutbox, audit);
    const lockService = new RiderLockService(undefined);
    const accept = new DispatchAcceptService(
      Offer,
      Assignment,
      Job,
      Availability,
      stateService,
      lockService,
      audit,
      noopOutbox,
    );

    // ------------------------------------------------------------------
    // 1) Synthetic concurrent zone load: N jobs x offersPerJob riders race
    // ------------------------------------------------------------------
    const loadCompany = 'load_comp';
    const jobDocs = [];
    const offerDocs = [];
    const availabilityDocs = [];
    for (let i = 0; i < jobs; i += 1) {
      const jobId = `load_job_${i}`;
      jobDocs.push(buildRaceJob(loadCompany, jobId, { schedule: { pickupSlotAt: offsetSeconds(RACE_TIME, 1800).toISOString() } }));
      for (let k = 0; k < offersPerJob; k += 1) {
        const riderId = `load_r_${i}_${k}`;
        offerDocs.push(buildRaceOffer(loadCompany, jobId, riderId, `load_off_${i}_${k}`));
        availabilityDocs.push(buildRaceAvailability(loadCompany, riderId));
      }
    }
    const setupStartedMs = Date.now();
    await createInChunks(Job, jobDocs);
    await createInChunks(Offer, offerDocs);
    await createInChunks(Availability, availabilityDocs);
    const setupMs = Date.now() - setupStartedMs;

    const loadLatenciesMs = [];
    const loadCodes = {};
    let loadWinners = 0;
    let loadLosers = 0;
    let loadUnexpected = 0;
    let loadErrors = 0;
    const acceptStartedMs = Date.now();
    await runPool(offerDocs, concurrency, async (offer) => {
      const t0 = Date.now();
      try {
        await accept.acceptOffer({
          companyId: loadCompany,
          offerId: offer.offerId,
          riderId: offer.riderId,
          now: RACE_TIME,
          env: {},
          leaseTtlSeconds: RACE_DEFAULT_LEASE_TTL_SECONDS,
          lockWaitMs: 4000,
          lockPollMs: 5,
        });
        loadWinners += 1;
      } catch (error) {
        const code = conflictCode(error) || 'UNKNOWN';
        loadCodes[code] = (loadCodes[code] || 0) + 1;
        loadLosers += 1;
        if (code !== 'OFFER_ALREADY_TAKEN') loadUnexpected += 1;
      } finally {
        loadLatenciesMs.push(Date.now() - t0);
      }
    });
    const acceptDurationMs = Date.now() - acceptStartedMs;

    const loadState = {
      jobs: await Job.find({ companyId: loadCompany }).lean(),
      offers: await Offer.find({ companyId: loadCompany }).lean(),
      assignments: await Assignment.find({ companyId: loadCompany }).lean(),
    };
    const loadInvariants = evaluateRaceInvariants(loadState);
    const loadDuplicates = loadState.assignments.filter((row) => row.isActive === true).length;
    const loadEvents = await Event.countDocuments({ companyId: loadCompany });
    const loadSummary = {
      jobs,
      offersPerJob,
      totalOffers: offerDocs.length,
      concurrency,
      setupMs,
      durationMs: acceptDurationMs,
      throughputOffersPerSec: round2(offerDocs.length / Math.max(0.001, acceptDurationMs / 1000)),
      winners: loadWinners,
      losers: loadLosers,
      codes: loadCodes,
      unexpectedCodes: loadUnexpected,
      latency: latencySummary(loadLatenciesMs),
      activeAssignments: loadState.assignments.filter((row) => row.isActive === true).length,
      acceptedOffers: loadState.offers.filter((offer) => offer.status === 'accepted').length,
      events: loadEvents,
      invariants: {
        zeroDoubleAssignment: loadInvariants.ok,
        duplicateActiveJobIds: loadInvariants.duplicateActiveJobIds,
        duplicateActiveRiderIds: loadInvariants.duplicateActiveRiderIds,
        orphanAcceptedOfferIds: loadInvariants.orphanAcceptedOfferIds,
        orphanActiveAssignmentIds: loadInvariants.orphanActiveAssignmentIds,
        maxActiveAssignmentsPerJob: loadInvariants.totalActiveAssignmentsPerJobMax,
        maxActiveAssignmentsPerRider: loadInvariants.totalActiveAssignmentsPerRiderMax,
      },
    };
    if (loadWinners !== jobs) loadErrors += 1;
    if (loadLosers !== jobs * (offersPerJob - 1)) loadErrors += 1;
    if (loadUnexpected !== 0) loadErrors += 1;
    if (!loadInvariants.ok) loadErrors += 1;
    if (loadDuplicates !== jobs) loadErrors += 1;
    if (loadSummary.latency.p95Ms > p95LimitMs) loadErrors += 1;

    // ------------------------------------------------------------------
    // 2) Soak: continuous dispatch batches for the configured duration
    // ------------------------------------------------------------------
    let soakSummary = { skipped: true, durationSeconds: soakSeconds, cycles: 0 };
    if (soakSeconds > 0) {
      const soakCompany = 'load_soak_comp';
      const soakStartedMs = Date.now();
      const soakEndMs = soakStartedMs + soakSeconds * 1000;
      const soakLatenciesMs = [];
      const soakCodes = {};
      let cycles = 0;
      let soakJobs = 0;
      let soakWinnersTotal = 0;
      let soakLosersTotal = 0;
      let soakInvariantFailures = 0;
      let soakUnexpectedCodes = 0;
      let soakErrors = 0;
      const memoryStartMb = memoryMb();
      let memoryPeakMb = memoryStartMb;
      let maxCycleMs = 0;

      do {
        const cycleStart = Date.now();
        const cycleJobDocs = [];
        const cycleOfferDocs = [];
        const cycleAvailabilityDocs = [];
        const cycleJobIds = [];
        const cycleRiderIds = [];
        for (let i = 0; i < soakBatch; i += 1) {
          const jobId = `soak_job_${cycles}_${i}`;
          cycleJobIds.push(jobId);
          cycleJobDocs.push(buildRaceJob(soakCompany, jobId));
          for (let k = 0; k < offersPerJob; k += 1) {
            const riderId = `soak_r_${cycles}_${i}_${k}`;
            cycleRiderIds.push(riderId);
            cycleOfferDocs.push(buildRaceOffer(soakCompany, jobId, riderId, `soak_off_${cycles}_${i}_${k}`));
            cycleAvailabilityDocs.push(buildRaceAvailability(soakCompany, riderId));
          }
        }
        let cycleWinners = 0;
        let cycleLosers = 0;
        try {
          await Job.create(cycleJobDocs);
          await Offer.create(cycleOfferDocs);
          await Availability.create(cycleAvailabilityDocs);
          await runPool(cycleOfferDocs, concurrency, async (offer) => {
            const t0 = Date.now();
            try {
              await accept.acceptOffer({
                companyId: soakCompany,
                offerId: offer.offerId,
                riderId: offer.riderId,
                now: RACE_TIME,
                env: {},
                leaseTtlSeconds: RACE_DEFAULT_LEASE_TTL_SECONDS,
                lockWaitMs: 4000,
                lockPollMs: 5,
              });
              cycleWinners += 1;
            } catch (error) {
              const code = conflictCode(error) || 'UNKNOWN';
              soakCodes[code] = (soakCodes[code] || 0) + 1;
              cycleLosers += 1;
              if (code !== 'OFFER_ALREADY_TAKEN') soakUnexpectedCodes += 1;
            } finally {
              if (soakLatenciesMs.length < 100_000) soakLatenciesMs.push(Date.now() - t0);
            }
          });
          const cycleState = {
            jobs: await Job.find({ companyId: soakCompany, jobId: { $in: cycleJobIds } }).lean(),
            offers: await Offer.find({ companyId: soakCompany, jobId: { $in: cycleJobIds } }).lean(),
            assignments: await Assignment.find({ companyId: soakCompany, jobId: { $in: cycleJobIds } }).lean(),
          };
          const cycleInvariants = evaluateRaceInvariants(cycleState);
          if (!cycleInvariants.ok || cycleInvariants.activeAssignmentCount !== soakBatch) {
            soakInvariantFailures += 1;
          }
          if (cycleWinners !== soakBatch || cycleLosers !== soakBatch * (offersPerJob - 1)) {
            soakErrors += 1;
          }
          soakJobs += soakBatch;
          soakWinnersTotal += cycleWinners;
          soakLosersTotal += cycleLosers;
        } finally {
          await Promise.all([
            Job.deleteMany({ companyId: soakCompany, jobId: { $in: cycleJobIds } }),
            Offer.deleteMany({ companyId: soakCompany, jobId: { $in: cycleJobIds } }),
            Assignment.deleteMany({ companyId: soakCompany, jobId: { $in: cycleJobIds } }),
            Event.deleteMany({ companyId: soakCompany, jobId: { $in: cycleJobIds } }),
            Availability.deleteMany({ companyId: soakCompany, riderId: { $in: cycleRiderIds } }),
          ]);
        }
        cycles += 1;
        maxCycleMs = Math.max(maxCycleMs, Date.now() - cycleStart);
        memoryPeakMb = Math.max(memoryPeakMb, memoryMb());
        const remaining = soakEndMs - Date.now();
        if (remaining > 0 && soakIntervalMs > 0) await sleep(Math.min(soakIntervalMs, remaining));
      } while (Date.now() < soakEndMs);

      const soakDurationMs = Date.now() - soakStartedMs;
      soakSummary = {
        skipped: false,
        requestedSeconds: soakSeconds,
        durationMs: soakDurationMs,
        cycles,
        batchSize: soakBatch,
        intervalMs: soakIntervalMs,
        jobs: soakJobs,
        totalOffers: soakJobs * offersPerJob,
        winners: soakWinnersTotal,
        losers: soakLosersTotal,
        codes: soakCodes,
        throughputJobsPerSec: round2(soakJobs / Math.max(0.001, soakDurationMs / 1000)),
        latency: latencySummary(soakLatenciesMs),
        invariantFailures: soakInvariantFailures,
        unexpectedCodes: soakUnexpectedCodes,
        errors: soakErrors,
        maxCycleMs,
        memoryMb: {
          start: memoryStartMb,
          peak: memoryPeakMb,
          end: memoryMb(),
        },
      };
      if (soakInvariantFailures > 0 || soakErrors > 0 || soakUnexpectedCodes > 0) loadErrors += 1;
      if (soakSummary.latency.p95Ms > p95LimitMs) loadErrors += 1;
    }

    // ------------------------------------------------------------------
    // 3) Ledger / COD / payout reconciliation fixtures (mismatch must be 0)
    // ------------------------------------------------------------------
    const now = new Date();
    const fixtures = runFixtureReconciliations(now);

    // ------------------------------------------------------------------
    // 4) Outbox replay job against real OutboxService + model indexes:
    //    cooldown-eligible dead events replay + publish; fresh dead waits.
    // ------------------------------------------------------------------
    const replayCompany = 'load_replay_comp';
    const replayNow = new Date();
    const oldDeadAt = new Date(replayNow.getTime() - 2 * 3600_000);
    const freshDeadAt = new Date(replayNow.getTime() - 5 * 60_000);
    const oldDead = Array.from({ length: 10 }, (_, i) => ({
      eventId: `load_replay_old_${i}`,
      type: 'delivery.load.test',
      companyId: replayCompany,
      payload: { sequence: i },
      status: 'dead',
      attempts: 8,
      availableAt: oldDeadAt,
      deadLetteredAt: oldDeadAt,
      createdAt: oldDeadAt,
      error: 'fixture dead letter',
    }));
    const freshDead = Array.from({ length: 2 }, (_, i) => ({
      eventId: `load_replay_fresh_${i}`,
      type: 'delivery.load.test',
      companyId: replayCompany,
      payload: { sequence: 100 + i },
      status: 'dead',
      attempts: 8,
      availableAt: freshDeadAt,
      deadLetteredAt: freshDeadAt,
      createdAt: freshDeadAt,
      error: 'fresh dead letter within cooldown',
    }));
    await OutboxEvent.create([...oldDead, ...freshDead]);
    await TenantWebhook.create({
      companyId: replayCompany,
      url: 'https://load-harness.invalid/webhook',
      events: ['*'],
      secret: 'load-harness-webhook-secret',
      active: true,
    });
    const outbox = new OutboxService(OutboxEvent, TenantWebhook);
    const reconciliationJob = new DeliveryReconciliationService(outbox);
    const originalFetch = global.fetch;
    let outboxSummary;
    try {
      global.fetch = async () => ({ ok: true, status: 200 });
      const replayResult = await reconciliationJob.runOutboxReplay({
        now: replayNow,
        companyIds: [replayCompany],
        env: {
          DELIVERY_OUTBOX_REPLAY_COOLDOWN_MINUTES: '30',
          DELIVERY_OUTBOX_REPLAY_LIMIT: '100',
        },
      });
      const processResult = await outbox.processBatch(50);
      const stats = await outbox.stats(replayCompany);
      outboxSummary = {
        cooldownMinutes: replayResult.cooldownMinutes,
        eligibleDead: oldDead.length,
        freshDead: freshDead.length,
        replayed: replayResult.replayed,
        published: processResult.published,
        failed: processResult.failed,
        stats: {
          published: stats.published,
          dead: stats.dead,
          pending: stats.pending,
          failed: stats.failed,
        },
        recovered:
          replayResult.replayed === oldDead.length &&
          processResult.published === oldDead.length &&
          processResult.failed === 0 &&
          stats.published === oldDead.length &&
          stats.dead === freshDead.length,
      };
    } finally {
      global.fetch = originalFetch;
    }

    const reconMismatchCount = fixtures.mismatchCount;
    const failures = [];
    if (loadErrors > 0) failures.push('load_or_soak_invariants');
    if (reconMismatchCount !== 0) failures.push('reconciliation_mismatch');
    if (!outboxSummary.recovered) failures.push('outbox_replay');

    outcome = {
      result: failures.length === 0 ? 'OK' : 'FAILED',
      mode: keepDb ? 'mongodb-kept' : 'mongodb-scratch',
      database: conn.name,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startedMs,
      options: {
        jobs,
        offersPerJob,
        concurrency,
        soakSeconds,
        soakBatch,
        soakIntervalMs,
        p95LimitMs,
        fixtureBatches,
      },
      load: loadSummary,
      soak: soakSummary,
      reconciliation: {
        payout: fixtures.payout,
        cod: fixtures.cod,
        mismatchCount: reconMismatchCount,
        passed: reconMismatchCount === 0,
      },
      outboxReplay: outboxSummary,
      failures,
      passed: failures.length === 0,
      node: process.version,
    };

    fs.mkdirSync(evidenceDir, { recursive: true });
    const evidencePath = path.join(
      evidenceDir,
      `delivery-load-soak-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
    );
    outcome.evidence = evidencePath;
    fs.writeFileSync(evidencePath, JSON.stringify(outcome, null, 2));
  } catch (error) {
    failure = error;
  } finally {
    try {
      if (createdScratch && !keepDb) await conn.dropDatabase();
    } catch {
      /* best-effort scratch cleanup */
    }
    try {
      await conn.close();
    } catch {
      /* ignore */
    }
  }

  if (failure) {
    if (failure.code === 'LOAD_NO_DB') {
      console.error(failure.message);
      process.exitCode = 2;
      return;
    }
    throw failure;
  }
  console.log(JSON.stringify(outcome, null, 2));
  assert(outcome.passed, `delivery load/soak failed: ${outcome.failures.join(', ')}`);
  process.exitCode = 0;
}

main().catch((error) => {
  if (error?.code === 'LOAD_NO_DB') {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
