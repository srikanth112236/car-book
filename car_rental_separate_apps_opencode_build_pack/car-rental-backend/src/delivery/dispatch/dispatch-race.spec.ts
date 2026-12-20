import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  RACE_DEFAULT_CONCURRENCY,
  RACE_DEFAULT_LOAD_JOBS,
  RACE_DEFAULT_RETRY_CONCURRENCY,
  RACE_DEFAULT_ROUNDS,
  RACE_SCENARIOS,
  RACE_TIME_BUDGET_MS,
  buildRaceAvailability,
  buildRaceJob,
  buildRaceOffer,
  conflictCode,
  evaluateRaceInvariants,
  offsetSeconds,
  RACE_TIME,
} from './dispatch-race-fixtures';

// The real race suite runs production services against real MongoDB models and
// indexes in an isolated child process (Jest's VM realm breaks BSON metadata).
// Exit code 2 means MongoDB was unreachable; the pure fixture/invariant checks
// still run below. Any other non-zero exit fails the test (never hidden).
const RACE_SCRIPT = resolve(process.cwd(), 'scripts', 'verify-dispatch-concurrency.js');
let raceRunCache: { ran: boolean; summary: any | null; unavailable: boolean } = {
  ran: false,
  summary: null,
  unavailable: false,
};

function runRaceHarness(): any | null {
  if (raceRunCache.ran) return raceRunCache.summary;
  raceRunCache.ran = true;
  try {
    const output = execFileSync(process.execPath, [RACE_SCRIPT], {
      encoding: 'utf8',
      timeout: 115_000,
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const start = String(output).indexOf('{');
    if (start < 0) throw new Error('race harness did not emit JSON summary');
    raceRunCache.summary = JSON.parse(String(output).slice(start));
    return raceRunCache.summary;
  } catch (error: any) {
    if (error?.status === 2 || /DISPATCH_RACE_NO_DB/.test(String(error?.stderr ?? ''))) {
      raceRunCache.unavailable = true;
      return null;
    }
    const stderr = String(error?.stderr ?? '').trim();
    const stdout = String(error?.stdout ?? '').trim();
    throw new Error(
      `dispatch race harness failed (exit ${error?.status ?? 'unknown'}): ${
        stderr || stdout || error?.message || error
      }`,
    );
  }
}

describe('dispatch race harness fixtures and zero-double-assignment invariant (Chunk 3.6)', () => {
  it('builds deterministic fixtures and detects every double-assignment/orphan violation', () => {
    const job = buildRaceJob('comp_test', 'job_fixture');
    expect(job).toMatchObject({
      jobId: 'job_fixture',
      companyId: 'comp_test',
      status: 'searching_rider',
      vehicleClass: '2W',
      version: 0,
    });
    expect(job.jobNumber).toBe('DEL-RACE-job_fixture');
    const offer = buildRaceOffer('comp_test', 'job_fixture', 'rider_1', 'off_fixture');
    expect(offer).toMatchObject({
      offerId: 'off_fixture',
      companyId: 'comp_test',
      jobId: 'job_fixture',
      riderId: 'rider_1',
      status: 'sent',
      wave: 1,
    });
    expect(offer.expiresAt).toEqual(offsetSeconds(RACE_TIME, 60));
    const availability = buildRaceAvailability('comp_test', 'rider_1');
    expect(availability).toMatchObject({ riderId: 'rider_1', companyId: 'comp_test', status: 'ONLINE', version: 0 });
    expect(RACE_TIME_BUDGET_MS).toBe(120_000);
    expect(RACE_SCENARIOS).toHaveLength(8);
    expect(RACE_DEFAULT_CONCURRENCY).toBe(100);
    expect(RACE_DEFAULT_RETRY_CONCURRENCY).toBe(25);
    expect(RACE_DEFAULT_LOAD_JOBS).toBe(25);
    expect(RACE_DEFAULT_ROUNDS).toBe(8);

    const offers = [
      { offerId: 'off_1', companyId: 'comp_test', jobId: 'job_1', riderId: 'r_1', status: 'accepted' },
      { offerId: 'off_2', companyId: 'comp_test', jobId: 'job_1', riderId: 'r_2', status: 'cancelled' },
    ];
    const assignments = [
      {
        assignmentId: 'asg_1',
        companyId: 'comp_test',
        jobId: 'job_1',
        riderId: 'r_1',
        offerId: 'off_1',
        status: 'accepted',
        isActive: true,
      },
    ];
    const jobs = [{ jobId: 'job_1', companyId: 'comp_test', status: 'rider_assigned' }];
    const ok = evaluateRaceInvariants({ assignments, offers, jobs });
    expect(ok).toMatchObject({
      ok: true,
      activeAssignmentCount: 1,
      acceptedOfferCount: 1,
      duplicateActiveJobIds: [],
      duplicateActiveRiderIds: [],
      orphanAcceptedOfferIds: [],
      orphanActiveAssignmentIds: [],
      activeAssignmentsWithoutJob: [],
      totalActiveAssignmentsPerJobMax: 1,
      totalActiveAssignmentsPerRiderMax: 1,
    });

    // Duplicate active job + rider + orphan accepted offer + orphan active assignment + missing job.
    const broken = evaluateRaceInvariants({
      jobs: [],
      offers: [
        ...offers,
        { offerId: 'off_3', companyId: 'comp_test', jobId: 'job_2', riderId: 'r_3', status: 'accepted' },
      ],
      assignments: [
        ...assignments,
        {
          assignmentId: 'asg_2',
          companyId: 'comp_test',
          jobId: 'job_1',
          riderId: 'r_1',
          offerId: 'off_missing',
          status: 'accepted',
          isActive: true,
        },
      ],
    });
    expect(broken.ok).toBe(false);
    expect(broken.duplicateActiveJobIds).toEqual(['job_1']);
    expect(broken.duplicateActiveRiderIds).toEqual(['r_1']);
    expect(broken.orphanAcceptedOfferIds).toEqual(['off_3']);
    expect(broken.orphanActiveAssignmentIds).toEqual(['asg_2']);
    expect(broken.activeAssignmentsWithoutJob).toEqual(['asg_1', 'asg_2']);
    expect(broken.totalActiveAssignmentsPerJobMax).toBe(2);
    expect(broken.totalActiveAssignmentsPerRiderMax).toBe(2);

    expect(conflictCode({ getResponse: () => ({ code: 'OFFER_ALREADY_TAKEN' }) })).toBe('OFFER_ALREADY_TAKEN');
    expect(conflictCode({ message: '{"code":"RIDER_ALREADY_ON_ACTIVE_JOB"}' })).toBe(
      'RIDER_ALREADY_ON_ACTIVE_JOB',
    );
    expect(conflictCode(new Error('plain'))).toBeNull();
  });
});

describe('dispatch concurrency race suite (Chunk 3.6)', () => {
  it(
    'runs all automated race scenarios with real MongoDB and asserts zero double-assignment under 2 minutes',
    () => {
      const summary = runRaceHarness();
      if (!summary) {
        // Offline environment (no MongoDB): fixture/invariant checks above still
        // passed; the same production services are exercised in-memory by the
        // Chunk 3.5 concurrency spec. Do not silently fail when DB is present.
        expect(raceRunCache.unavailable).toBe(true);
        return;
      }

      expect(summary.result).toBe('OK');
      expect(summary.mode).toBe('mongodb');
      expect(summary.timeBudgetMs).toBe(120_000);
      expect(summary.underTwoMinutes).toBe(true);
      expect(summary.durationMs).toBeLessThan(120_000);
      expect(summary.finishedAt).toBeTruthy();
      expect(summary.database).toMatch(/^wheelhouse_dispatch_race_/);
      expect(summary.options).toMatchObject({
        concurrency: 100,
        rounds: 8,
        retryConcurrency: 25,
        loadJobs: 25,
        expiryAttempts: 20,
        scenarios: [...RACE_SCENARIOS],
      });

      expect(summary.invariants).toMatchObject({
        zeroDoubleAssignment: true,
        duplicateActiveJobIds: [],
        duplicateActiveRiderIds: [],
        orphanAcceptedOfferIds: [],
        orphanActiveAssignmentIds: [],
        activeAssignmentsWithoutJob: [],
        maxActiveAssignmentsPerJob: 1,
        maxActiveAssignmentsPerRider: 1,
      });

      const { scenarios, invariants } = summary;
      expect(Object.keys(scenarios).sort()).toEqual([...RACE_SCENARIOS].sort());

      // 1) 100 riders race offers for the same job -> exactly one winner.
      expect(scenarios.single_job_race).toMatchObject({
        ok: true,
        inputRiders: 100,
        winners: 1,
        losers: 99,
        codes: { OFFER_ALREADY_TAKEN: 99 },
        activeAssignments: 1,
        acceptedOffers: 1,
        cancelledOffers: 99,
        busyRiders: 1,
        onlineRiders: 99,
        jobStatus: 'rider_assigned',
        leaseMatches: true,
      });
      expect(scenarios.single_job_race.durationMs).toBeLessThan(60_000);

      // 2) Same rider races two jobs each round -> one winner, loser code.
      expect(scenarios.same_rider_two_jobs_race).toMatchObject({
        ok: true,
        rounds: 8,
        allLoserCode: 'RIDER_ALREADY_ON_ACTIVE_JOB',
        activeAssignments: 8,
        acceptedOffers: 8,
      });
      expect(scenarios.same_rider_two_jobs_race.winnersPerRound).toEqual(Array(8).fill(1));
      expect(scenarios.same_rider_two_jobs_race.losersPerRound).toEqual(Array(8).fill(1));

      // 3) Duplicate retry storm -> one write, N-1 replays with same lease/assignment.
      expect(scenarios.duplicate_retry_storm).toMatchObject({
        ok: true,
        retryConcurrency: 25,
        fulfilled: 25,
        originalCount: 1,
        replayedCount: 24,
        uniqueAssignmentIds: 1,
        uniqueLeaseTokens: 1,
        assignmentCount: 1,
        eventCount: 1,
        offerVersion: 1,
        jobVersion: 1,
      });

      // 4) Exact expiry attempts all rejected, no assignment.
      expect(scenarios.expiry_exact_race).toMatchObject({
        ok: true,
        rounds: 5,
        attemptsPerRound: 20,
        totalAttempts: 100,
        allRejectedExpired: true,
        activeAssignments: 0,
        acceptedOffers: 0,
      });

      // 5) Boundary duel: either 0 or 1 assignment, never orphan.
      const duel = scenarios.expiry_boundary_duel;
      expect(duel.ok).toBe(true);
      expect(duel.rounds).toBe(8);
      expect(duel.acceptedRounds + duel.expiredRounds).toBe(duel.rounds);
      expect(duel.activeAssignments).toBe(duel.acceptedRounds);
      expect(duel.acceptedOffers).toBe(duel.acceptedRounds);
      expect(duel.replayRounds).toBeGreaterThanOrEqual(0);
      expect(duel.replayRounds).toBeLessThanOrEqual(duel.acceptedRounds);

      // 6) Customer cancel vs accept: deterministic assigned XOR cancelled, zero orphan.
      const cancel = scenarios.job_cancel_vs_accept_race;
      expect(cancel.ok).toBe(true);
      expect(cancel.rounds).toBe(8);
      expect(cancel.acceptWins + cancel.cancelWins).toBe(cancel.rounds);
      expect(cancel.allConsistent).toBe(true);
      expect(cancel.allRoundOutcomesDeterministic).toBe(true);
      expect(cancel.activeAssignments).toBe(cancel.acceptWins);
      expect(cancel.acceptedOffers).toBe(cancel.acceptWins);

      // 7) Lease revoke vs transition race: old lease always rejected afterwards.
      const lease = scenarios.lease_revoke_vs_transition_race;
      expect(lease.ok).toBe(true);
      expect(lease.rounds).toBe(8);
      expect(lease.transitionWins + lease.transitionBlocked).toBe(lease.rounds);
      expect(lease.allOldLeaseRejected).toBe(true);
      expect(lease.activeAssignments).toBe(lease.rounds);
      expect(lease.acceptedOffers).toBe(lease.rounds);

      // 8) Mixed batch load: 25 jobs x 3 offers, one winner per job.
      expect(scenarios.mixed_batch_load).toMatchObject({
        ok: true,
        jobs: 25,
        offersPerJob: 3,
        totalOffers: 75,
        winners: 25,
        losers: 50,
        codes: { OFFER_ALREADY_TAKEN: 50 },
        activeAssignments: 25,
        acceptedOffers: 25,
        cancelledOffers: 50,
        busyRiders: 25,
        onlineRiders: 50,
      });
      expect(scenarios.mixed_batch_load.p95Ms).toBeGreaterThanOrEqual(0);
      expect(scenarios.mixed_batch_load.maxMs).toBeGreaterThanOrEqual(scenarios.mixed_batch_load.p95Ms);
      expect(scenarios.mixed_batch_load.durationMs).toBeLessThan(60_000);

      // Global active-assignment / accepted-offer totals and collection counts.
      const expectedActive =
        scenarios.single_job_race.activeAssignments +
        scenarios.same_rider_two_jobs_race.activeAssignments +
        scenarios.duplicate_retry_storm.activeAssignments +
        scenarios.expiry_exact_race.activeAssignments +
        scenarios.expiry_boundary_duel.activeAssignments +
        scenarios.job_cancel_vs_accept_race.activeAssignments +
        scenarios.lease_revoke_vs_transition_race.activeAssignments +
        scenarios.mixed_batch_load.activeAssignments;
      expect(invariants.activeAssignmentCount).toBe(expectedActive);
      expect(invariants.acceptedOfferCount).toBe(expectedActive);
      expect(summary.collections.activeAssignments).toBe(expectedActive);
      expect(summary.collections.busyRiders).toBe(expectedActive);
      expect(summary.collections.assignments).toBe(expectedActive);
      expect(summary.collections.jobs).toBe(1 + 8 * 2 + 1 + 5 + 8 + 8 + 8 + 25);
      expect(summary.collections.offers).toBe(100 + 8 * 2 + 1 + 5 + 8 + 8 + 8 + 25 * 3);
    },
    120_000,
  );
});
