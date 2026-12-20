import {
  AcceptLockService,
  buildAcceptLockKey,
  resolveLockDurationMs,
  buildH3CandidateFilter,
  computeWeightedScore,
  createAssignmentLease,
  isDispatchEligible,
  resolveLeaseTtlSeconds,
  resolveWavePolicy,
  validateAssignmentLease,
  type AcceptLockConfig,
  type DispatchEligibilityResult,
} from './index';
import {
  DEFAULT_ACCEPT_LOCK_POLL_MS,
  DEFAULT_ACCEPT_LOCK_TTL_MS,
  DEFAULT_ACCEPT_LOCK_WAIT_MS,
  MAX_ACCEPT_LOCK_POLL_MS,
  MAX_ACCEPT_LOCK_TTL_MS,
  MAX_ACCEPT_LOCK_WAIT_MS,
  MIN_ACCEPT_LOCK_POLL_MS,
  MIN_ACCEPT_LOCK_TTL_MS,
  MIN_ACCEPT_LOCK_WAIT_MS,
  resolveAcceptLockPollMs,
  resolveAcceptLockTtlMs,
  resolveAcceptLockWaitMs,
  riderLockKey,
} from '../../delivery/dispatch/rider-lock.service';
import {
  effectiveDispatchBatchSize,
  getWaveDefinition,
  resolveWaveAtElapsed,
  resolveWaveDispatchPolicy,
} from '../../delivery/dispatch/wave-dispatch-policy';
import { resolveRiderEligibilityPolicy } from '../../delivery/riders/rider-eligibility';
import type { RiderEligibilityResult } from '../../delivery/riders/rider-eligibility';
import {
  buildCandidateBucketFilter,
  scoreRiderMatch,
} from '../../delivery/dispatch/rider-matching-score';
import {
  DEFAULT_ASSIGNMENT_LEASE_TTL_SECONDS,
  MAX_ASSIGNMENT_LEASE_TTL_SECONDS,
  MIN_ASSIGNMENT_LEASE_TTL_SECONDS,
  resolveAssignmentLeaseTtlSeconds,
} from '../../delivery/dispatch/dispatch-accept.service';

const DELIVERY_WAVE_ENV_KEYS = {
  wave1End: 'DELIVERY_DISPATCH_WAVE1_END_SECONDS',
  wave2End: 'DELIVERY_DISPATCH_WAVE2_END_SECONDS',
  wave3End: 'DELIVERY_DISPATCH_WAVE3_END_SECONDS',
  mode: 'DELIVERY_DISPATCH_MODE',
  offerTtlSeconds: 'DELIVERY_DISPATCH_OFFER_TTL_SECONDS',
  microBatchSize: 'DELIVERY_DISPATCH_MICRO_BATCH_SIZE',
  maxCandidates: 'DELIVERY_DISPATCH_MAX_CANDIDATES',
  backhaulCustomerConfirmation: 'DELIVERY_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION',
};

const DELIVERY_LOCK_CONFIG: AcceptLockConfig = {
  keyPrefix: 'lock:rider:',
  subjectLabel: 'riderId',
  ttlEnvKey: 'DELIVERY_ACCEPT_LOCK_TTL_MS',
  waitEnvKey: 'DELIVERY_ACCEPT_LOCK_WAIT_MS',
  defaultTtlMs: DEFAULT_ACCEPT_LOCK_TTL_MS,
  minTtlMs: MIN_ACCEPT_LOCK_TTL_MS,
  maxTtlMs: MAX_ACCEPT_LOCK_TTL_MS,
  defaultWaitMs: DEFAULT_ACCEPT_LOCK_WAIT_MS,
  minWaitMs: MIN_ACCEPT_LOCK_WAIT_MS,
  maxWaitMs: MAX_ACCEPT_LOCK_WAIT_MS,
  defaultPollMs: DEFAULT_ACCEPT_LOCK_POLL_MS,
  minPollMs: MIN_ACCEPT_LOCK_POLL_MS,
  maxPollMs: MAX_ACCEPT_LOCK_POLL_MS,
};

const NOW = new Date('2026-12-20T06:00:00.000Z');

describe('mobility dispatch extraction - delivery regression parity (Phase 2.1)', () => {
  it('generic wave policy resolver matches delivery across env and overrides', () => {
    const cases: Array<{ env: NodeJS.ProcessEnv; overrides: any }> = [
      { env: {}, overrides: {} },
      {
        env: {
          DELIVERY_DISPATCH_MODE: 'micro_batch',
          DELIVERY_DISPATCH_OFFER_TTL_SECONDS: '25',
          DELIVERY_DISPATCH_MICRO_BATCH_SIZE: '3',
          DELIVERY_DISPATCH_MAX_CANDIDATES: '250',
          DELIVERY_DISPATCH_WAVE1_END_SECONDS: '20',
          DELIVERY_DISPATCH_WAVE2_END_SECONDS: '45',
          DELIVERY_DISPATCH_WAVE3_END_SECONDS: '90',
          DELIVERY_BACKHAUL_REQUIRE_CUSTOMER_CONFIRMATION: 'false',
        },
        overrides: {},
      },
      {
        env: { DELIVERY_DISPATCH_MODE: 'sequential' },
        overrides: {
          mode: 'micro_batch',
          offerTtlSeconds: 12,
          microBatchSize: 2,
          maxCandidates: 60,
          waves: [{ wave: 1, radiusKm: 3, maxEtaMin: 10, maxOffers: 2 }],
          allowBackhaul: true,
          backhaulMaxDistanceKm: 1,
          backhaulMaxEtaMin: 5,
          backhaulRequireCustomerConfirmation: false,
        },
      },
    ];
    for (const testCase of cases) {
      const eligibility = resolveRiderEligibilityPolicy({ env: testCase.env });
      const delivery = resolveWaveDispatchPolicy(testCase.env, testCase.overrides);
      const generic = resolveWavePolicy(testCase.env, testCase.overrides, {
        envKeys: DELIVERY_WAVE_ENV_KEYS,
        allowBackhaulDefault: eligibility.allowBatching,
        backhaulMaxDistanceDefault: eligibility.chainMaxDistanceKm,
        backhaulMaxEtaDefault: eligibility.chainMaxEtaMin,
      });
      expect(generic).toEqual(delivery);
      expect(effectiveDispatchBatchSize(generic)).toBe(effectiveDispatchBatchSize(delivery));
      for (const wave of [1, 2, 3, 9]) {
        expect(getWaveDefinition(generic, wave)).toEqual(getWaveDefinition(delivery, wave));
      }
      for (const elapsed of [0, 15, 20, 35, 45, 60, 90, 999]) {
        expect(resolveWaveAtElapsed(elapsed, generic)).toEqual(resolveWaveAtElapsed(elapsed, delivery));
      }
    }
  });

  it('generic accept lock matches delivery key/ttl helpers and memory lock behaviour', async () => {
    for (const env of [{}, { DELIVERY_ACCEPT_LOCK_TTL_MS: '1' }, { DELIVERY_ACCEPT_LOCK_TTL_MS: '999999' }, { DELIVERY_ACCEPT_LOCK_WAIT_MS: '-5' }]) {
      expect(resolveAcceptLockTtlMs(env)).toBe(
        resolveLockDurationMs(env, 'DELIVERY_ACCEPT_LOCK_TTL_MS', undefined, 5000, 500, 60000),
      );
      expect(resolveAcceptLockWaitMs(env)).toBe(
        resolveLockDurationMs(env, 'DELIVERY_ACCEPT_LOCK_WAIT_MS', undefined, 1500, 0, 10000),
      );
    }
    expect(resolveAcceptLockPollMs(999)).toBe(250);
    expect(buildAcceptLockKey('lock:rider:', 'rider_1')).toBe(riderLockKey('rider_1'));
    expect(buildAcceptLockKey('lock:rider:', 'rider_1')).toBe('lock:rider:rider_1');

    const generic = new AcceptLockService(undefined, DELIVERY_LOCK_CONFIG);
    const handle = await generic.acquire('rider_1', { jobId: 'job_1', ttlMs: 5000, waitMs: 0, env: {} });
    expect(handle).toMatchObject({
      key: 'lock:rider:rider_1',
      subjectId: 'rider_1',
      jobId: 'job_1',
      mode: 'memory',
    });
    expect(handle?.value).toMatch(/^job_1:/);
    expect(await generic.acquire('rider_1', { jobId: 'job_2', ttlMs: 5000, waitMs: 0, env: {} })).toBeNull();
    await generic.release(handle);
    const next = await generic.acquire('rider_1', { jobId: 'job_2', ttlMs: 5000, waitMs: 0, env: {} });
    expect(next?.mode).toBe('memory');
    await generic.release(next);
  });

  it('generic lease resolver matches delivery defaults/env/clamps and validators behave', () => {
    for (const env of [{}, { DELIVERY_ASSIGNMENT_LEASE_TTL_SECONDS: '1' }, { DELIVERY_ASSIGNMENT_LEASE_TTL_SECONDS: '999999' }]) {
      expect(
        resolveLeaseTtlSeconds(env, undefined, {
          envKey: 'DELIVERY_ASSIGNMENT_LEASE_TTL_SECONDS',
          defaultSeconds: DEFAULT_ASSIGNMENT_LEASE_TTL_SECONDS,
          minSeconds: MIN_ASSIGNMENT_LEASE_TTL_SECONDS,
          maxSeconds: MAX_ASSIGNMENT_LEASE_TTL_SECONDS,
        }),
      ).toBe(resolveAssignmentLeaseTtlSeconds(env));
    }
    expect(resolveAssignmentLeaseTtlSeconds({}, 600)).toBe(600);

    const lease = createAssignmentLease({ ttlSeconds: 3600, now: NOW });
    expect(lease.token).toMatch(/^lease_[a-f0-9]{48}$/);
    expect(lease.issuedAt).toEqual(NOW);
    expect(lease.expiresAt).toEqual(new Date(NOW.getTime() + 3600 * 1000));
    expect(
      validateAssignmentLease({
        active: true,
        leaseToken: lease.token,
        expectedToken: lease.token,
        leaseIssuedAt: lease.issuedAt,
        leaseExpiresAt: lease.expiresAt,
        now: new Date(NOW.getTime() + 1000),
      }),
    ).toEqual({ valid: true });
    expect(validateAssignmentLease({ active: false, leaseToken: lease.token })).toEqual({ valid: false, reason: 'INACTIVE' });
    expect(
      validateAssignmentLease({ active: true, leaseToken: lease.token, expectedToken: 'other', now: NOW }),
    ).toEqual({ valid: false, reason: 'TOKEN_MISMATCH' });
    expect(
      validateAssignmentLease({ active: true, leaseToken: lease.token, leaseExpiresAt: NOW, now: NOW }),
    ).toEqual({ valid: false, reason: 'EXPIRED' });
    expect(
      validateAssignmentLease({ active: true, leaseToken: lease.token, leaseRevokedAt: NOW, now: NOW }),
    ).toEqual({ valid: false, reason: 'REVOKED' });
  });

  it('generic weighted score math matches delivery scoreRiderMatch output', () => {
    const scored = scoreRiderMatch(
      {
        riderId: 'rider_1',
        rider: { rating: 4.8 },
        availability: {},
        vehicle: {},
        etaToPickupMin: 3,
        distanceKm: 1.2,
        etaApproximate: false,
        etaSource: 'routing-provider',
        headingDeg: 90,
        idleMinutes: 10,
        zoneCompletedJobs: 5,
        staleLocation: false,
        recentCancellations: 0,
        activeWarnings: 0,
        planPriorityWeight: 5,
      },
      {
        jobId: 'job_1',
        companyId: 'comp_a',
        vehicleClass: '2W',
        pickupZoneId: 'zone_a',
        pickupLocation: { lat: 17.44, lng: 78.44 },
      },
      { now: NOW },
    );
    const recomputed = computeWeightedScore(
      scored.components as unknown as Record<string, number>,
      scored.weights as unknown as Record<string, number>,
      { contributionDigits: 4, scoreDigits: 2 },
    );
    expect(recomputed.weightTotal).toBeCloseTo(scored.weightTotal, 3);
    expect(recomputed.rawScore).toBeCloseTo(scored.rawScore, 1);
    for (const key of Object.keys(scored.weightedContributions)) {
      expect(recomputed.weightedContributions[key]).toBeCloseTo((scored.weightedContributions as any)[key], 2);
    }
    expect(computeWeightedScore({ a: 1, b: 0.5 }, { a: 60, b: 40 })).toMatchObject({
      weightTotal: 100,
      weightedRaw: 80,
      rawScore: 80,
      weightedContributions: { a: 60, b: 20 },
    });
  });

  it('generic H3 candidate filter matches delivery buildCandidateBucketFilter exactly', () => {
    const pickup = { lat: 17.44, lng: 78.44 };
    for (const allowBatching of [false, true]) {
      for (const env of [{}, { DELIVERY_HEARTBEAT_MAX_AGE_SECONDS: '60' }]) {
        const delivery = buildCandidateBucketFilter({
          companyId: 'comp_a',
          pickupLocation: pickup,
          radiusKm: 2,
          now: NOW,
          env,
          allowBatching,
        });
        const generic = buildH3CandidateFilter({
          companyId: 'comp_a',
          pickupLocation: pickup,
          radiusKm: 2,
          now: NOW,
          env,
          resolveHeartbeatMaxAgeSec: (e) => resolveRiderEligibilityPolicy({ env: e }).heartbeatMaxAgeSec,
          allowBatching,
          openStatuses: ['ONLINE', 'IDLE'],
          batchingStatuses: ['ONLINE', 'IDLE', 'BUSY'],
          fields: {
            status: 'status',
            acceptingJobs: 'acceptingJobs',
            heartbeat: 'lastHeartbeatAt',
            h3: 'h3r9',
            acceptingJobsValue: true,
          },
          h3Resolution: 9,
        });
        expect(generic).toEqual(delivery);
      }
    }
    expect(() => buildCandidateBucketFilter({ companyId: '', pickupLocation: pickup, radiusKm: 2 })).toThrow(
      'companyId is required',
    );
    expect(() => buildCandidateBucketFilter({ companyId: 'comp_a', pickupLocation: null, radiusKm: 2 })).toThrow(
      'pickupLocation with valid lat/lng is required',
    );
    expect(() => buildCandidateBucketFilter({ companyId: 'comp_a', pickupLocation: pickup, radiusKm: 51 })).toThrow(
      'radiusKm must be between 0 and 50',
    );
  });

  it('delivery eligibility result satisfies the shared dispatch eligibility contract', () => {
    const check: (result: RiderEligibilityResult) => DispatchEligibilityResult = (result) => result;
    expect(typeof check).toBe('function');
    expect(isDispatchEligible({ eligible: true, companyId: 'c', evaluatedAt: NOW.toISOString(), reasonCodes: [], blockingReasons: [], checks: {}, warnings: [] })).toBe(true);
    expect(isDispatchEligible({ eligible: false, companyId: 'c', evaluatedAt: NOW.toISOString(), reasonCodes: ['X'], blockingReasons: [{ code: 'X', category: 'profile', message: 'x' }], checks: {}, warnings: [] })).toBe(false);
  });
});
