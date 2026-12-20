#!/usr/bin/env node
/**
 * Chunk 3.6 dispatch concurrency / race harness (real MongoDB scratch DB).
 *
 * Exercises the production DispatchAcceptService + DeliveryJobStateMachineService
 * + RiderLockService against the real Mongoose schemas/indexes on an isolated
 * throwaway database. Scenarios:
 *   - single_job_race: N riders accept offers for one job simultaneously ->
 *     exactly 1 success, N-1 clean 409 OFFER_ALREADY_TAKEN, zero double-assignment
 *   - same_rider_two_jobs_race: same rider races two jobs -> exactly 1 success
 *   - duplicate_retry_storm: N concurrent duplicate accepts return the same
 *     assignment/lease with exactly 1 original write
 *   - expiry_exact_race: attempts at expiresAt are rejected OFFER_EXPIRED
 *   - expiry_boundary_duel: accept just before expiry races accept at expiry;
 *     invariant holds for either winner (0 or 1 assignment, never orphan)
 *   - job_cancel_vs_accept_race: customer cancel races accept -> deterministic
 *     assigned or cancelled state, never orphan active assignment/accepted offer
 *   - lease_revoke_vs_transition_race: support revoke races rider transition;
 *     old lease is always rejected afterwards
 *   - mixed_batch_load: many jobs x 3 offers accepted concurrently -> one
 *     winner per job, zero duplicate active assignments
 *
 * Usage:
 *   node scripts/verify-dispatch-concurrency.js
 *   node scripts/verify-dispatch-concurrency.js --concurrency=100 --rounds=8 --jobs=25
 *   node scripts/verify-dispatch-concurrency.js --scenarios=single_job_race,mixed_batch_load
 *   node scripts/verify-dispatch-concurrency.js --uri=mongodb://127.0.0.1:27017/scratch_db
 *
 * Prints a JSON summary and exits 0 only when all invariants + the <2 minute
 * budget pass. The database is always dropped at the end.
 */
require('reflect-metadata');
require('ts-node/register/transpile-only');

const assert = require('assert');
const mongoose = require('mongoose');

const { DeliveryJobSchema } = require('../src/delivery/jobs/schemas/delivery-job.schema.ts');
const { DeliveryStopSchema } = require('../src/delivery/jobs/schemas/delivery-stop.schema.ts');
const { DeliveryParcelSchema } = require('../src/delivery/jobs/schemas/delivery-parcel.schema.ts');
const { DeliveryEventSchema } = require('../src/delivery/jobs/schemas/delivery-event.schema.ts');
const { DeliveryOfferSchema } = require('../src/delivery/dispatch/schemas/delivery-offer.schema.ts');
const { DeliveryAssignmentSchema } = require('../src/delivery/dispatch/schemas/delivery-assignment.schema.ts');
const { RiderAvailabilitySchema } = require('../src/delivery/riders/schemas/rider-availability.schema.ts');
const { DeliveryJobStateMachineService } = require('../src/delivery/jobs/delivery-job-state.service.ts');
const { DispatchAcceptService } = require('../src/delivery/dispatch/dispatch-accept.service.ts');
const { RiderLockService } = require('../src/delivery/dispatch/rider-lock.service.ts');
const raceFixtures = require('../src/delivery/dispatch/dispatch-race-fixtures.ts');

const {
  RACE_TIME,
  RACE_DEFAULT_CONCURRENCY,
  RACE_DEFAULT_ROUNDS,
  RACE_DEFAULT_RETRY_CONCURRENCY,
  RACE_DEFAULT_LOAD_JOBS,
  RACE_DEFAULT_LEASE_TTL_SECONDS,
  RACE_TIME_BUDGET_MS,
  RACE_SCENARIOS,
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

function intArg(name, fallback, min, max) {
  const parsed = Number.parseInt(argValue(name, String(fallback)), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

const concurrency = intArg('concurrency', RACE_DEFAULT_CONCURRENCY, 2, 500);
const rounds = intArg('rounds', RACE_DEFAULT_ROUNDS, 1, 50);
const retryConcurrency = intArg('retry-concurrency', RACE_DEFAULT_RETRY_CONCURRENCY, 2, 100);
const loadJobs = intArg('jobs', RACE_DEFAULT_LOAD_JOBS, 1, 100);
const expiryAttempts = Math.min(concurrency, 20);
const selectedScenarios = (() => {
  const raw = argValue('scenarios', 'all');
  if (!raw || raw === 'all') return [...RACE_SCENARIOS];
  const chosen = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  for (const name of chosen) {
    assert(RACE_SCENARIOS.includes(name), `unknown scenario "${name}"`);
  }
  return chosen;
})();
const uri =
  argValue('uri', '') ||
  process.env.DISPATCH_RACE_URI ||
  `mongodb://127.0.0.1:27017/wheelhouse_dispatch_race_${Date.now()}_${Math.random()
    .toString(36)
    .slice(2, 8)}`;

function summarizeOutcomes(results) {
  const fulfilled = [];
  const rejected = [];
  const codes = {};
  for (const result of results) {
    if (result.status === 'fulfilled') {
      fulfilled.push(result.value);
    } else {
      rejected.push(result.reason);
      const code = conflictCode(result.reason) || 'UNKNOWN';
      codes[code] = (codes[code] || 0) + 1;
    }
  }
  return { fulfilled, rejected, codes, fulfilledCount: fulfilled.length, rejectedCount: rejected.length };
}

function percentile(values, pct) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return sorted[index];
}

async function main() {
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  let conn;
  try {
    conn = await mongoose
      .createConnection(uri, { serverSelectionTimeoutMS: 5000 })
      .asPromise();
  } catch (error) {
    const wrapped = new Error(
      `MongoDB unavailable for dispatch race harness (${uri}): ${error && error.message ? error.message : error}`,
    );
    wrapped.code = 'RACE_NO_DB';
    throw wrapped;
  }
  const models = {};
  let summary;
  try {
    const Job = conn.model('RaceDeliveryJob', DeliveryJobSchema);
    const Stop = conn.model('RaceDeliveryStop', DeliveryStopSchema);
    const Parcel = conn.model('RaceDeliveryParcel', DeliveryParcelSchema);
    const Event = conn.model('RaceDeliveryEvent', DeliveryEventSchema);
    const Offer = conn.model('RaceDeliveryOffer', DeliveryOfferSchema);
    const Assignment = conn.model('RaceDeliveryAssignment', DeliveryAssignmentSchema);
    const Availability = conn.model('RaceRiderAvailability', RiderAvailabilitySchema);
    Object.assign(models, { Job, Stop, Parcel, Event, Offer, Assignment, Availability });

    // Create the real manifest indexes (unique partial active assignments, unique offer id, etc.).
    await Promise.all([
      Job.init(),
      Stop.init(),
      Parcel.init(),
      Event.init(),
      Offer.init(),
      Assignment.init(),
      Availability.init(),
    ]);

    const outbox = { enqueue: async () => undefined };
    const audit = { write: async () => undefined };
    const stateService = new DeliveryJobStateMachineService(Job, Stop, Parcel, Event, outbox, audit);
    const lockService = new RiderLockService(undefined);
    const accept = new DispatchAcceptService(
      Offer,
      Assignment,
      Job,
      Availability,
      stateService,
      lockService,
      audit,
      outbox,
    );

    async function loadCompanyState(companyId, jobIds) {
      const jobFilter = jobIds ? { companyId, jobId: { $in: jobIds } } : { companyId };
      const [jobs, offers, assignments, availabilities] = await Promise.all([
        Job.find(jobFilter).lean(),
        Offer.find(jobFilter).lean(),
        Assignment.find(jobFilter).lean(),
        Availability.find({ companyId }).lean(),
      ]);
      const invariants = evaluateRaceInvariants({ assignments, offers, jobs });
      return { jobs, offers, assignments, availabilities, invariants };
    }

    function assertZeroDoubleAssignment(state, label) {
      assert(
        state.invariants.ok,
        `${label}: zero-double-assignment invariant failed: ${JSON.stringify(state.invariants)}`,
      );
    }

    // -----------------------------------------------------------------------
    // 1. N riders race offers for one job (micro-batch job-level first-commit)
    // -----------------------------------------------------------------------
    async function scenarioSingleJobRace() {
      const scenarioStart = Date.now();
      const companyId = 'race_comp_single';
      const jobId = 'job_single';
      const riderIds = Array.from({ length: concurrency }, (_, i) => `r_single_${i}`);
      const offers = riderIds.map((riderId, i) =>
        buildRaceOffer(companyId, jobId, riderId, `off_single_${i}`),
      );
      await Job.create(buildRaceJob(companyId, jobId));
      await Offer.create(offers);
      await Availability.create(riderIds.map((riderId) => buildRaceAvailability(companyId, riderId)));

      const results = await Promise.allSettled(
        offers.map((offer) =>
          accept.acceptOffer({
            companyId,
            offerId: offer.offerId,
            riderId: offer.riderId,
            now: RACE_TIME,
            env: {},
            leaseTtlSeconds: RACE_DEFAULT_LEASE_TTL_SECONDS,
            lockWaitMs: 2000,
            lockPollMs: 5,
          }),
        ),
      );
      const outcomes = summarizeOutcomes(results);
      assert.strictEqual(outcomes.fulfilledCount, 1, `single_job_race: expected 1 winner, got ${outcomes.fulfilledCount}`);
      assert.strictEqual(outcomes.rejectedCount, concurrency - 1);
      for (const err of outcomes.rejected) {
        assert.strictEqual(
          conflictCode(err),
          'OFFER_ALREADY_TAKEN',
          `single_job_race: loser must be OFFER_ALREADY_TAKEN, got ${conflictCode(err)} (${err?.message})`,
        );
      }
      const state = await loadCompanyState(companyId);
      assertZeroDoubleAssignment(state, 'single_job_race');
      assert.strictEqual(state.invariants.activeAssignmentCount, 1);
      assert.strictEqual(state.invariants.acceptedOfferCount, 1);
      const acceptedOffers = state.offers.filter((offer) => offer.status === 'accepted');
      const cancelledOffers = state.offers.filter(
        (offer) => offer.status === 'cancelled' && offer.cancelReason === 'OFFER_ALREADY_TAKEN',
      );
      assert.strictEqual(acceptedOffers.length, 1);
      assert.strictEqual(cancelledOffers.length, concurrency - 1);
      const activeAssignments = state.assignments.filter((assignment) => assignment.isActive === true);
      assert.strictEqual(activeAssignments.length, 1);
      const job = state.jobs[0];
      assert.strictEqual(job.status, 'rider_assigned');
      assert.strictEqual(job.assignment.riderId, activeAssignments[0].riderId);
      assert.strictEqual(job.assignment.assignmentId, activeAssignments[0].assignmentId);
      assert.strictEqual(job.assignment.leaseToken, activeAssignments[0].leaseToken);
      assert.strictEqual(activeAssignments[0].leaseToken, outcomes.fulfilled[0].lease.token);
      const busy = state.availabilities.filter((row) => row.status === 'BUSY');
      const online = state.availabilities.filter((row) => row.status === 'ONLINE');
      assert.strictEqual(busy.length, 1);
      assert.strictEqual(online.length, concurrency - 1);
      assert.strictEqual(busy[0].activeJobId, jobId);
      assert.strictEqual(busy[0].activeAssignmentId, activeAssignments[0].assignmentId);
      return {
        ok: true,
        inputRiders: concurrency,
        winners: outcomes.fulfilledCount,
        losers: outcomes.rejectedCount,
        codes: outcomes.codes,
        activeAssignments: state.invariants.activeAssignmentCount,
        acceptedOffers: acceptedOffers.length,
        cancelledOffers: cancelledOffers.length,
        busyRiders: busy.length,
        onlineRiders: online.length,
        jobStatus: job.status,
        leaseMatches: true,
        durationMs: Date.now() - scenarioStart,
      };
    }

    // -----------------------------------------------------------------------
    // 2. Same rider races two different jobs (rider-level lock + active assignment)
    // -----------------------------------------------------------------------
    async function scenarioSameRiderTwoJobsRace() {
      const scenarioStart = Date.now();
      const companyId = 'race_comp_two_jobs';
      const roundResults = [];
      let allLoserCodes = true;
      for (let round = 0; round < rounds; round += 1) {
        const riderId = `r_two_${round}`;
        const jobA = `job_two_a_${round}`;
        const jobB = `job_two_b_${round}`;
        const offerA = `off_two_a_${round}`;
        const offerB = `off_two_b_${round}`;
        await Job.create([
          buildRaceJob(companyId, jobA),
          buildRaceJob(companyId, jobB),
        ]);
        await Offer.create([
          buildRaceOffer(companyId, jobA, riderId, offerA),
          buildRaceOffer(companyId, jobB, riderId, offerB),
        ]);
        await Availability.create(buildRaceAvailability(companyId, riderId));

        const results = await Promise.allSettled([
          accept.acceptOffer({
            companyId,
            offerId: offerA,
            riderId,
            now: RACE_TIME,
            env: {},
            leaseTtlSeconds: RACE_DEFAULT_LEASE_TTL_SECONDS,
            lockWaitMs: 3000,
            lockPollMs: 5,
          }),
          accept.acceptOffer({
            companyId,
            offerId: offerB,
            riderId,
            now: RACE_TIME,
            env: {},
            leaseTtlSeconds: RACE_DEFAULT_LEASE_TTL_SECONDS,
            lockWaitMs: 3000,
            lockPollMs: 5,
          }),
        ]);
        const outcomes = summarizeOutcomes(results);
        assert.strictEqual(outcomes.fulfilledCount, 1, `same_rider_two_jobs round ${round}: expected 1 winner`);
        assert.strictEqual(outcomes.rejectedCount, 1);
        const loserCode = conflictCode(outcomes.rejected[0]);
        if (loserCode !== 'RIDER_ALREADY_ON_ACTIVE_JOB') allLoserCodes = false;
        assert.strictEqual(
          loserCode,
          'RIDER_ALREADY_ON_ACTIVE_JOB',
          `same_rider_two_jobs round ${round}: expected RIDER_ALREADY_ON_ACTIVE_JOB, got ${loserCode}`,
        );
        const state = await loadCompanyState(companyId, [jobA, jobB]);
        assertZeroDoubleAssignment(state, `same_rider_two_jobs round ${round}`);
        assert.strictEqual(state.invariants.activeAssignmentCount, 1);
        assert.strictEqual(state.invariants.acceptedOfferCount, 1);
        const active = state.assignments.find((assignment) => assignment.isActive === true);
        const winnerJob = state.jobs.find((job) => job.jobId === active.jobId);
        const loserJob = state.jobs.find((job) => job.jobId !== active.jobId);
        assert.strictEqual(active.riderId, riderId);
        assert.strictEqual(winnerJob.status, 'rider_assigned');
        assert.strictEqual(loserJob.status, 'searching_rider');
        const winningOfferId = active.offerId;
        const losingOfferId = winningOfferId === offerA ? offerB : offerA;
        assert.strictEqual(state.offers.find((offer) => offer.offerId === winningOfferId).status, 'accepted');
        assert.strictEqual(state.offers.find((offer) => offer.offerId === losingOfferId).status, 'sent');
        const availability = state.availabilities.find((row) => row.riderId === riderId);
        assert.strictEqual(availability.status, 'BUSY');
        assert.strictEqual(availability.activeJobId, active.jobId);
        assert.strictEqual(availability.activeAssignmentId, active.assignmentId);
        roundResults.push({
          round,
          winnerJobId: active.jobId,
          loserCode,
          assignmentId: active.assignmentId,
        });
      }
      const allState = await loadCompanyState(companyId);
      assertZeroDoubleAssignment(allState, 'same_rider_two_jobs');
      assert.strictEqual(allState.invariants.activeAssignmentCount, rounds);
      assert.strictEqual(allState.invariants.acceptedOfferCount, rounds);
      return {
        ok: true,
        rounds,
        winnersPerRound: roundResults.map(() => 1),
        losersPerRound: roundResults.map(() => 1),
        allLoserCode: allLoserCodes ? 'RIDER_ALREADY_ON_ACTIVE_JOB' : 'UNEXPECTED',
        activeAssignments: allState.invariants.activeAssignmentCount,
        acceptedOffers: allState.invariants.acceptedOfferCount,
        roundSamples: roundResults.slice(0, 3),
        durationMs: Date.now() - scenarioStart,
      };
    }

    // -----------------------------------------------------------------------
    // 3. Duplicate retry storm on one accepted offer
    // -----------------------------------------------------------------------
    async function scenarioDuplicateRetryStorm() {
      const scenarioStart = Date.now();
      const companyId = 'race_comp_retry';
      const jobId = 'job_retry';
      const riderId = 'r_retry';
      const offerId = 'off_retry';
      await Job.create(buildRaceJob(companyId, jobId));
      await Offer.create(buildRaceOffer(companyId, jobId, riderId, offerId));
      await Availability.create(buildRaceAvailability(companyId, riderId));
      const results = await Promise.allSettled(
        Array.from({ length: retryConcurrency }, () =>
          accept.acceptOffer({
            companyId,
            offerId,
            riderId,
            now: RACE_TIME,
            env: {},
            leaseTtlSeconds: RACE_DEFAULT_LEASE_TTL_SECONDS,
            lockWaitMs: 5000,
            lockPollMs: 5,
          }),
        ),
      );
      const outcomes = summarizeOutcomes(results);
      assert.strictEqual(
        outcomes.fulfilledCount,
        retryConcurrency,
        `duplicate_retry_storm: all retries should succeed with replay, got ${JSON.stringify(outcomes.codes)}`,
      );
      const original = outcomes.fulfilled.filter((entry) => entry.replayed === false);
      const replays = outcomes.fulfilled.filter((entry) => entry.replayed === true);
      assert.strictEqual(original.length, 1);
      assert.strictEqual(replays.length, retryConcurrency - 1);
      const assignmentIds = new Set(outcomes.fulfilled.map((entry) => entry.assignment.assignmentId));
      const leaseTokens = new Set(outcomes.fulfilled.map((entry) => entry.lease.token));
      assert.strictEqual(assignmentIds.size, 1);
      assert.strictEqual(leaseTokens.size, 1);
      const state = await loadCompanyState(companyId);
      assertZeroDoubleAssignment(state, 'duplicate_retry_storm');
      assert.strictEqual(state.assignments.length, 1);
      assert.strictEqual(state.invariants.activeAssignmentCount, 1);
      assert.strictEqual(state.invariants.acceptedOfferCount, 1);
      const offer = state.offers.find((row) => row.offerId === offerId);
      const job = state.jobs.find((row) => row.jobId === jobId);
      const eventCount = await Event.countDocuments({ companyId, jobId });
      assert.strictEqual(offer.status, 'accepted');
      assert.strictEqual(offer.version, 1);
      assert.strictEqual(job.status, 'rider_assigned');
      assert.strictEqual(job.version, 1);
      assert.strictEqual(eventCount, 1);
      return {
        ok: true,
        retryConcurrency,
        fulfilled: outcomes.fulfilledCount,
        originalCount: original.length,
        replayedCount: replays.length,
        uniqueAssignmentIds: assignmentIds.size,
        uniqueLeaseTokens: leaseTokens.size,
        assignmentCount: state.assignments.length,
        activeAssignments: state.invariants.activeAssignmentCount,
        acceptedOffers: state.invariants.acceptedOfferCount,
        eventCount,
        offerVersion: offer.version,
        jobVersion: job.version,
        durationMs: Date.now() - scenarioStart,
      };
    }

    // -----------------------------------------------------------------------
    // 4. Expiry exact-timestamp race (server clock decides)
    // -----------------------------------------------------------------------
    async function scenarioExpiryExactRace() {
      const scenarioStart = Date.now();
      const companyId = 'race_comp_expiry';
      const expiryRounds = Math.min(rounds, 5);
      let totalAttempts = 0;
      let totalRejectedExpired = 0;
      for (let round = 0; round < expiryRounds; round += 1) {
        const jobId = `job_exp_${round}`;
        const riderId = `r_exp_${round}`;
        const offerId = `off_exp_${round}`;
        const expiresAt = offsetSeconds(RACE_TIME, 15);
        await Job.create(buildRaceJob(companyId, jobId));
        await Offer.create(buildRaceOffer(companyId, jobId, riderId, offerId, { expiresAt }));
        await Availability.create(buildRaceAvailability(companyId, riderId));
        const results = await Promise.allSettled(
          Array.from({ length: expiryAttempts }, () =>
            accept.acceptOffer({
              companyId,
              offerId,
              riderId,
              now: expiresAt,
              env: {},
              lockWaitMs: 2000,
              lockPollMs: 5,
            }),
          ),
        );
        const outcomes = summarizeOutcomes(results);
        totalAttempts += expiryAttempts;
        totalRejectedExpired += outcomes.codes.OFFER_EXPIRED || 0;
        assert.strictEqual(outcomes.fulfilledCount, 0, `expiry_exact_race round ${round}: no accept at expiry`);
        assert.strictEqual(outcomes.codes.OFFER_EXPIRED, expiryAttempts);
        const state = await loadCompanyState(companyId, [jobId]);
        assertZeroDoubleAssignment(state, `expiry_exact_race round ${round}`);
        assert.strictEqual(state.assignments.length, 0);
        assert.strictEqual(state.invariants.activeAssignmentCount, 0);
        assert.strictEqual(state.invariants.acceptedOfferCount, 0);
        assert.strictEqual(state.jobs[0].status, 'searching_rider');
        assert.strictEqual(state.offers[0].status, 'expired');
        assert.strictEqual(new Date(state.offers[0].expiredAt).getTime(), expiresAt.getTime());
        assert.strictEqual(state.availabilities[0].status, 'ONLINE');
        assert.strictEqual(state.availabilities[0].version, 0);
      }
      const allState = await loadCompanyState(companyId);
      assertZeroDoubleAssignment(allState, 'expiry_exact_race');
      return {
        ok: true,
        rounds: expiryRounds,
        attemptsPerRound: expiryAttempts,
        totalAttempts,
        allRejectedExpired: totalRejectedExpired === totalAttempts,
        activeAssignments: allState.invariants.activeAssignmentCount,
        acceptedOffers: allState.invariants.acceptedOfferCount,
        durationMs: Date.now() - scenarioStart,
      };
    }

    // -----------------------------------------------------------------------
    // 5. Expiry boundary duel: accept at expiresAt-1ms vs exact expiresAt
    // -----------------------------------------------------------------------
    async function scenarioExpiryBoundaryDuel() {
      const scenarioStart = Date.now();
      const companyId = 'race_comp_boundary';
      const duelRounds = Math.min(rounds, 8);
      let acceptedRounds = 0;
      let expiredRounds = 0;
      let replayRounds = 0;
      for (let round = 0; round < duelRounds; round += 1) {
        const jobId = `job_bound_${round}`;
        const riderId = `r_bound_${round}`;
        const offerId = `off_bound_${round}`;
        const expiresAt = offsetSeconds(RACE_TIME, 15);
        const justBefore = new Date(RACE_TIME.getTime() + 14_999);
        await Job.create(buildRaceJob(companyId, jobId));
        await Offer.create(buildRaceOffer(companyId, jobId, riderId, offerId, { expiresAt }));
        await Availability.create(buildRaceAvailability(companyId, riderId));
        const results = await Promise.allSettled([
          accept.acceptOffer({
            companyId,
            offerId,
            riderId,
            now: justBefore,
            env: {},
            leaseTtlSeconds: RACE_DEFAULT_LEASE_TTL_SECONDS,
            lockWaitMs: 2000,
            lockPollMs: 5,
          }),
          accept.acceptOffer({
            companyId,
            offerId,
            riderId,
            now: expiresAt,
            env: {},
            leaseTtlSeconds: RACE_DEFAULT_LEASE_TTL_SECONDS,
            lockWaitMs: 2000,
            lockPollMs: 5,
          }),
        ]);
        const outcomes = summarizeOutcomes(results);
        const state = await loadCompanyState(companyId, [jobId]);
        assertZeroDoubleAssignment(state, `expiry_boundary_duel round ${round}`);
        assert.strictEqual(state.assignments.length, state.offers.filter((o) => o.status === 'accepted').length);
        assert(state.assignments.length <= 1);
        assert(state.offers.filter((o) => o.status === 'accepted').length <= 1);
        if (state.assignments.length === 1) {
          acceptedRounds += 1;
          assert.strictEqual(state.invariants.activeAssignmentCount, 1);
          assert.strictEqual(state.invariants.acceptedOfferCount, 1);
          assert.strictEqual(state.jobs[0].status, 'rider_assigned');
          assert.strictEqual(state.offers[0].status, 'accepted');
          assert.strictEqual(state.availabilities[0].status, 'BUSY');
          assert(outcomes.fulfilledCount >= 1 && outcomes.fulfilledCount <= 2);
          if (outcomes.fulfilledCount === 2) replayRounds += 1;
        } else {
          expiredRounds += 1;
          assert.strictEqual(state.jobs[0].status, 'searching_rider');
          assert.strictEqual(state.availabilities[0].status, 'ONLINE');
          assert.strictEqual(outcomes.fulfilledCount, 0);
          assert.strictEqual(state.offers[0].status, 'expired');
        }
        for (const err of outcomes.rejected) {
          const code = conflictCode(err);
          assert(
            code === 'OFFER_EXPIRED' || code === 'OFFER_ALREADY_TAKEN',
            `expiry_boundary_duel round ${round}: unexpected rejection ${code}`,
          );
        }
      }
      const allState = await loadCompanyState(companyId);
      assertZeroDoubleAssignment(allState, 'expiry_boundary_duel');
      return {
        ok: true,
        rounds: duelRounds,
        acceptedRounds,
        expiredRounds,
        replayRounds,
        activeAssignments: allState.invariants.activeAssignmentCount,
        acceptedOffers: allState.invariants.acceptedOfferCount,
        durationMs: Date.now() - scenarioStart,
      };
    }

    // -----------------------------------------------------------------------
    // 6. Customer cancel vs accept race
    // -----------------------------------------------------------------------
    async function scenarioJobCancelVsAcceptRace() {
      const scenarioStart = Date.now();
      const companyId = 'race_comp_cancel';
      const cancelRounds = Math.min(rounds, 10);
      let acceptWins = 0;
      let cancelWins = 0;
      let allConsistent = true;
      for (let round = 0; round < cancelRounds; round += 1) {
        const jobId = `job_cancel_${round}`;
        const riderId = `r_cancel_${round}`;
        const offerId = `off_cancel_${round}`;
        await Job.create(buildRaceJob(companyId, jobId));
        await Offer.create(buildRaceOffer(companyId, jobId, riderId, offerId));
        await Availability.create(buildRaceAvailability(companyId, riderId));
        const [acceptResult, cancelResult] = await Promise.allSettled([
          accept.acceptOffer({
            companyId,
            offerId,
            riderId,
            now: RACE_TIME,
            env: {},
            leaseTtlSeconds: RACE_DEFAULT_LEASE_TTL_SECONDS,
            lockWaitMs: 2000,
            lockPollMs: 5,
          }),
          stateService.transitionJob({
            jobId,
            companyId,
            from: 'searching_rider',
            to: 'cancelled_by_customer',
            actor: { type: 'customer', id: 'customer_race' },
            reason: 'customer_cancel_race',
            now: RACE_TIME,
          }),
        ]);
        const acceptOk = acceptResult.status === 'fulfilled';
        const cancelOk = cancelResult.status === 'fulfilled';
        const state = await loadCompanyState(companyId, [jobId]);
        const job = state.jobs[0];
        const activeAssignments = state.assignments.filter((assignment) => assignment.isActive === true);
        const acceptedOffers = state.offers.filter((offer) => offer.status === 'accepted');
        const availability = state.availabilities[0];
        let consistent = false;
        if (acceptOk && !cancelOk) {
          consistent =
            job.status === 'rider_assigned' &&
            activeAssignments.length === 1 &&
            acceptedOffers.length === 1 &&
            availability.status === 'BUSY' &&
            state.invariants.ok;
          if (consistent) acceptWins += 1;
        } else if (!acceptOk && cancelOk) {
          consistent =
            job.status === 'cancelled_by_customer' &&
            activeAssignments.length === 0 &&
            acceptedOffers.length === 0 &&
            state.offers[0].status === 'sent' &&
            availability.status === 'ONLINE' &&
            (availability.activeJobId === undefined || availability.activeJobId === null) &&
            state.invariants.ok;
          if (consistent) cancelWins += 1;
        }
        // Zero orphan assignment/accepted offer regardless of outcome.
        const orphanFree =
          state.invariants.ok &&
          activeAssignments.length === acceptedOffers.length &&
          (job.status !== 'cancelled_by_customer' || activeAssignments.length === 0) &&
          (activeAssignments.length === 0 || job.status === 'rider_assigned');
        if (!consistent || !orphanFree) {
          allConsistent = false;
          throw new Error(
            `job_cancel_vs_accept_race round ${round} inconsistent: acceptOk=${acceptOk} cancelOk=${cancelOk} ` +
              `job=${job.status} active=${activeAssignments.length} acceptedOffers=${acceptedOffers.length} ` +
              `offer=${state.offers[0].status} availability=${availability.status} inv=${JSON.stringify(state.invariants)}`,
          );
        }
      }
      const allState = await loadCompanyState(companyId);
      assertZeroDoubleAssignment(allState, 'job_cancel_vs_accept_race');
      assert.strictEqual(allState.invariants.activeAssignmentCount, acceptWins);
      assert.strictEqual(allState.invariants.acceptedOfferCount, acceptWins);
      return {
        ok: true,
        rounds: cancelRounds,
        acceptWins,
        cancelWins,
        allConsistent,
        allRoundOutcomesDeterministic: acceptWins + cancelWins === cancelRounds,
        activeAssignments: allState.invariants.activeAssignmentCount,
        acceptedOffers: allState.invariants.acceptedOfferCount,
        durationMs: Date.now() - scenarioStart,
      };
    }

    // -----------------------------------------------------------------------
    // 7. Support lease revoke vs rider job transition race
    // -----------------------------------------------------------------------
    async function scenarioLeaseRevokeVsTransitionRace() {
      const scenarioStart = Date.now();
      const companyId = 'race_comp_lease';
      const leaseRounds = Math.min(rounds, 10);
      let transitionWins = 0;
      let transitionBlocked = 0;
      let allOldLeaseRejected = true;
      for (let round = 0; round < leaseRounds; round += 1) {
        const jobId = `job_lease_${round}`;
        const riderId = `r_lease_${round}`;
        const offerId = `off_lease_${round}`;
        const transitionAt = offsetSeconds(RACE_TIME, 10);
        await Job.create(buildRaceJob(companyId, jobId));
        await Offer.create(buildRaceOffer(companyId, jobId, riderId, offerId));
        await Availability.create(buildRaceAvailability(companyId, riderId));
        const accepted = await accept.acceptOffer({
          companyId,
          offerId,
          riderId,
          now: RACE_TIME,
          env: {},
          leaseTtlSeconds: RACE_DEFAULT_LEASE_TTL_SECONDS,
        });
        const leaseToken = accepted.lease.token;
        const assignmentId = accepted.assignment.assignmentId;
        const [transitionResult, revokeResult] = await Promise.allSettled([
          stateService.transitionJob({
            jobId,
            companyId,
            from: 'rider_assigned',
            to: 'en_route_pickup',
            actor: { type: 'rider', id: riderId },
            leaseToken,
            now: transitionAt,
          }),
          accept.revokeAssignmentLease({
            companyId,
            assignmentId,
            reason: 'support_reassign_race',
            actor: { type: 'admin', id: 'admin_race' },
            now: transitionAt,
          }),
        ]);
        assert.strictEqual(revokeResult.status, 'fulfilled', `lease race round ${round}: revoke must succeed`);
        if (transitionResult.status === 'fulfilled') {
          transitionWins += 1;
        } else {
          transitionBlocked += 1;
          assert.strictEqual(conflictCode(transitionResult.reason), 'ASSIGNMENT_LEASE_REVOKED');
        }
        const state = await loadCompanyState(companyId, [jobId]);
        assertZeroDoubleAssignment(state, `lease_revoke_vs_transition_race round ${round}`);
        const active = state.assignments.find((assignment) => assignment.isActive === true);
        const job = state.jobs[0];
        assert(active);
        assert.strictEqual(active.leaseRevokedAt instanceof Date || typeof active.leaseRevokedAt === 'string', true);
        assert.strictEqual(
          new Date(active.leaseRevokedAt).getTime(),
          transitionAt.getTime(),
        );
        assert.strictEqual(new Date(job.assignment.leaseRevokedAt).getTime(), transitionAt.getTime());
        assert(
          job.status === 'rider_assigned' || job.status === 'en_route_pickup',
          `lease race round ${round}: surprising job status ${job.status}`,
        );
        assert.strictEqual(job.status === 'en_route_pickup', transitionResult.status === 'fulfilled');
        let oldLeaseRejected = false;
        try {
          await accept.assertAssignmentLease({
            companyId,
            assignmentId,
            jobId,
            leaseToken,
            now: offsetSeconds(RACE_TIME, 11),
          });
        } catch (err) {
          oldLeaseRejected = conflictCode(err) === 'ASSIGNMENT_LEASE_REVOKED';
        }
        if (!oldLeaseRejected) allOldLeaseRejected = false;
        assert.strictEqual(oldLeaseRejected, true);
        // Any further rider mutation with the old lease must be rejected.
        const nextTo = job.status === 'rider_assigned' ? 'en_route_pickup' : 'arrived_pickup';
        let nextRejected = false;
        try {
          await stateService.transitionJob({
            jobId,
            companyId,
            from: job.status,
            to: nextTo,
            actor: { type: 'rider', id: riderId },
            leaseToken,
            now: offsetSeconds(RACE_TIME, 11),
          });
        } catch (err) {
          nextRejected = conflictCode(err) === 'ASSIGNMENT_LEASE_REVOKED';
        }
        assert.strictEqual(nextRejected, true, `lease race round ${round}: old lease mutated job after revoke`);
      }
      const allState = await loadCompanyState(companyId);
      assertZeroDoubleAssignment(allState, 'lease_revoke_vs_transition_race');
      return {
        ok: true,
        rounds: leaseRounds,
        transitionWins,
        transitionBlocked,
        allOldLeaseRejected,
        activeAssignments: allState.invariants.activeAssignmentCount,
        acceptedOffers: allState.invariants.acceptedOfferCount,
        durationMs: Date.now() - scenarioStart,
      };
    }

    // -----------------------------------------------------------------------
    // 8. Mixed micro-batch load: many jobs x 3 offers all racing concurrently
    // -----------------------------------------------------------------------
    async function scenarioMixedBatchLoad() {
      const scenarioStart = Date.now();
      const companyId = 'race_comp_load';
      const offersPerJob = 3;
      const totalOffers = loadJobs * offersPerJob;
      const jobDocs = [];
      const offerDocs = [];
      const availabilityDocs = [];
      for (let j = 0; j < loadJobs; j += 1) {
        const jobId = `job_load_${j}`;
        jobDocs.push(buildRaceJob(companyId, jobId));
        for (let k = 0; k < offersPerJob; k += 1) {
          const riderId = `r_load_${j}_${k}`;
          const offerId = `off_load_${j}_${k}`;
          offerDocs.push(buildRaceOffer(companyId, jobId, riderId, offerId));
          availabilityDocs.push(buildRaceAvailability(companyId, riderId));
        }
      }
      await Job.create(jobDocs);
      await Offer.create(offerDocs);
      await Availability.create(availabilityDocs);

      const latenciesMs = [];
      const startedAtMs = Date.now();
      const results = await Promise.allSettled(
        offerDocs.map(async (offer) => {
          const t0 = Date.now();
          try {
            return await accept.acceptOffer({
              companyId,
              offerId: offer.offerId,
              riderId: offer.riderId,
              now: RACE_TIME,
              env: {},
              leaseTtlSeconds: RACE_DEFAULT_LEASE_TTL_SECONDS,
              lockWaitMs: 3000,
              lockPollMs: 5,
            });
          } finally {
            latenciesMs.push(Date.now() - t0);
          }
        }),
      );
      const outcomes = summarizeOutcomes(results);
      const durationMs = Date.now() - startedAtMs;
      assert.strictEqual(
        outcomes.fulfilledCount,
        loadJobs,
        `mixed_batch_load: expected ${loadJobs} winners, got ${outcomes.fulfilledCount}`,
      );
      assert.strictEqual(outcomes.rejectedCount, totalOffers - loadJobs);
      assert.strictEqual(outcomes.codes.OFFER_ALREADY_TAKEN, totalOffers - loadJobs);
      const state = await loadCompanyState(companyId);
      assertZeroDoubleAssignment(state, 'mixed_batch_load');
      assert.strictEqual(state.invariants.activeAssignmentCount, loadJobs);
      assert.strictEqual(state.invariants.acceptedOfferCount, loadJobs);
      assert.strictEqual(state.invariants.totalActiveAssignmentsPerJobMax, 1);
      assert.strictEqual(state.invariants.totalActiveAssignmentsPerRiderMax, 1);
      const acceptedOffers = state.offers.filter((offer) => offer.status === 'accepted');
      const cancelledOffers = state.offers.filter(
        (offer) => offer.status === 'cancelled' && offer.cancelReason === 'OFFER_ALREADY_TAKEN',
      );
      assert.strictEqual(acceptedOffers.length, loadJobs);
      assert.strictEqual(cancelledOffers.length, loadJobs * (offersPerJob - 1));
      assert(state.jobs.every((job) => job.status === 'rider_assigned'));
      assert.strictEqual(state.availabilities.filter((row) => row.status === 'BUSY').length, loadJobs);
      assert.strictEqual(
        state.availabilities.filter((row) => row.status === 'ONLINE').length,
        loadJobs * (offersPerJob - 1),
      );
      const activeAssignments = state.assignments.filter((assignment) => assignment.isActive === true);
      assert.strictEqual(activeAssignments.length, loadJobs);
      for (const assignment of activeAssignments) {
        const job = state.jobs.find((row) => row.jobId === assignment.jobId);
        assert.strictEqual(job.assignment.assignmentId, assignment.assignmentId);
        assert.strictEqual(job.assignment.leaseToken, assignment.leaseToken);
      }
      return {
        ok: true,
        jobs: loadJobs,
        offersPerJob,
        totalOffers,
        winners: outcomes.fulfilledCount,
        losers: outcomes.rejectedCount,
        codes: outcomes.codes,
        activeAssignments: state.invariants.activeAssignmentCount,
        acceptedOffers: state.invariants.acceptedOfferCount,
        cancelledOffers: cancelledOffers.length,
        busyRiders: loadJobs,
        onlineRiders: loadJobs * (offersPerJob - 1),
        p95Ms: percentile(latenciesMs, 95),
        maxMs: latenciesMs.length ? Math.max(...latenciesMs) : 0,
        durationMs,
      };
    }

    const scenarioFunctions = {
      single_job_race: scenarioSingleJobRace,
      same_rider_two_jobs_race: scenarioSameRiderTwoJobsRace,
      duplicate_retry_storm: scenarioDuplicateRetryStorm,
      expiry_exact_race: scenarioExpiryExactRace,
      expiry_boundary_duel: scenarioExpiryBoundaryDuel,
      job_cancel_vs_accept_race: scenarioJobCancelVsAcceptRace,
      lease_revoke_vs_transition_race: scenarioLeaseRevokeVsTransitionRace,
      mixed_batch_load: scenarioMixedBatchLoad,
    };

    const scenarioSummaries = {};
    for (const name of selectedScenarios) {
      scenarioSummaries[name] = await scenarioFunctions[name]();
    }

    const [allAssignments, allOffers, allJobs, allAvailabilities] = await Promise.all([
      Assignment.find({}).lean(),
      Offer.find({}).lean(),
      Job.find({}).lean(),
      Availability.find({}).lean(),
    ]);
    const globalInvariants = evaluateRaceInvariants({
      assignments: allAssignments,
      offers: allOffers,
      jobs: allJobs,
    });
    assert(
      globalInvariants.ok,
      `global zero-double-assignment invariant failed: ${JSON.stringify(globalInvariants)}`,
    );

    const finishedAt = new Date().toISOString();
    const durationMs = Date.now() - startMs;
    const underTwoMinutes = durationMs < RACE_TIME_BUDGET_MS;
    assert(
      underTwoMinutes,
      `race suite exceeded ${RACE_TIME_BUDGET_MS}ms budget (${durationMs}ms)`,
    );

    summary = {
      result: 'OK',
      mode: 'mongodb',
      database: conn.name,
      startedAt,
      finishedAt,
      durationMs,
      timeBudgetMs: RACE_TIME_BUDGET_MS,
      underTwoMinutes,
      options: {
        concurrency,
        rounds,
        retryConcurrency,
        loadJobs,
        expiryAttempts,
        scenarios: selectedScenarios,
      },
      scenarios: scenarioSummaries,
      invariants: {
        zeroDoubleAssignment: globalInvariants.ok,
        duplicateActiveJobIds: globalInvariants.duplicateActiveJobIds,
        duplicateActiveRiderIds: globalInvariants.duplicateActiveRiderIds,
        orphanAcceptedOfferIds: globalInvariants.orphanAcceptedOfferIds,
        orphanActiveAssignmentIds: globalInvariants.orphanActiveAssignmentIds,
        activeAssignmentsWithoutJob: globalInvariants.activeAssignmentsWithoutJob,
        activeAssignmentCount: globalInvariants.activeAssignmentCount,
        acceptedOfferCount: globalInvariants.acceptedOfferCount,
        maxActiveAssignmentsPerJob: globalInvariants.totalActiveAssignmentsPerJobMax,
        maxActiveAssignmentsPerRider: globalInvariants.totalActiveAssignmentsPerRiderMax,
      },
      collections: {
        jobs: allJobs.length,
        offers: allOffers.length,
        assignments: allAssignments.length,
        activeAssignments: globalInvariants.activeAssignmentCount,
        availabilities: allAvailabilities.length,
        busyRiders: allAvailabilities.filter((row) => row.status === 'BUSY').length,
      },
    };
  } finally {
    try {
      await conn.dropDatabase();
    } catch {
      /* ignore cleanup errors */
    }
    await conn.close().catch(() => undefined);
  }
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  if (err && err.code === 'RACE_NO_DB') {
    console.error('DISPATCH_RACE_NO_DB:', err.message);
    process.exit(2);
  }
  console.error('Dispatch concurrency verification failed:', err && err.stack ? err.stack : err);
  process.exit(1);
});
