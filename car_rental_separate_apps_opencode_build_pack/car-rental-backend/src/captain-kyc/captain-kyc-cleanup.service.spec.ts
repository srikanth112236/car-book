import { Logger } from '@nestjs/common';
import { MAINTENANCE_JOBS } from '../common/scheduler/maintenance-jobs';
import { SchedulerService } from '../common/scheduler/scheduler.service';
import {
  CAPTAIN_KYC_CLEANUP_JOB,
  CaptainKycCleanupService,
} from './captain-kyc-cleanup.service';

const NOW = new Date('2026-12-23T10:00:00.000Z');
const PAST = new Date(NOW.getTime() - 86_400_000);
const FUTURE = new Date(NOW.getTime() + 86_400_000);

function comparable(value: any): any {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const parsed = new Date(value).getTime();
    if (Number.isFinite(parsed)) return parsed;
  }
  return value;
}

function matches(doc: any, filter: Record<string, any> = {}): boolean {
  for (const [key, expected] of Object.entries(filter)) {
    const actual = doc[key];
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      if ('$in' in expected) {
        if (!expected.$in.some((entry: any) => comparable(entry) === comparable(actual))) return false;
      }
      if ('$ne' in expected && comparable(actual) === comparable(expected.$ne)) return false;
      if ('$lte' in expected) {
        if (actual === undefined || actual === null || comparable(actual) > comparable(expected.$lte)) {
          return false;
        }
      }
      if ('$lt' in expected) {
        if (actual === undefined || actual === null || comparable(actual) >= comparable(expected.$lt)) {
          return false;
        }
      }
      continue;
    }
    if (comparable(actual) !== comparable(expected)) return false;
  }
  return true;
}

function createCleanupModel(seed: any[] = []) {
  const docs = seed.map((row, index) => ({ _id: row._id ?? `doc_${index}`, ...row }));
  const model: any = {
    find: jest.fn((filter: any) => {
      let limit = Number.POSITIVE_INFINITY;
      const chain: any = {
        select: () => chain,
        limit: (value: number) => {
          limit = value;
          return chain;
        },
        lean: async () =>
          docs
            .filter((doc) => matches(doc, filter))
            .slice(0, limit)
            .map((doc) => ({ ...doc })),
      };
      return chain;
    }),
    deleteMany: jest.fn(async (filter: any) => {
      const before = docs.length;
      for (let index = docs.length - 1; index >= 0; index -= 1) {
        if (matches(docs[index], filter)) docs.splice(index, 1);
      }
      return { deletedCount: before - docs.length };
    }),
  };
  return { model, docs };
}

describe('CaptainKycCleanupService — TTL cleanup (C4.4–C4.5)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('purges only expired non-verified KYC records and leaves active verified records untouched', async () => {
    const rawIdentifiers = ['cap_secret', 'hash_dl_secret', '******1234'];
    const { model, docs } = createCleanupModel([
      {
        recordId: 'rec_expired_unverified',
        companyId: 'comp_1',
        captainId: 'cap_secret',
        status: 'unverified',
        identityVerified: false,
        bankVerified: false,
        expiresAt: PAST,
        dlHash: 'hash_dl_secret',
        dlMasked: '******1234',
      },
      {
        recordId: 'rec_expired_review',
        companyId: 'comp_1',
        captainId: 'cap_2',
        status: 'needs_review',
        identityVerified: false,
        bankVerified: false,
        expiresAt: PAST,
      },
      {
        recordId: 'rec_expired_rejected',
        companyId: 'comp_1',
        captainId: 'cap_3',
        status: 'rejected',
        identityVerified: false,
        bankVerified: false,
        expiresAt: PAST,
      },
      {
        recordId: 'rec_future',
        companyId: 'comp_1',
        captainId: 'cap_4',
        status: 'unverified',
        identityVerified: false,
        bankVerified: false,
        expiresAt: FUTURE,
      },
      {
        recordId: 'rec_verified',
        companyId: 'comp_1',
        captainId: 'cap_verified',
        status: 'identity_verified',
        identityVerified: true,
        bankVerified: true,
        expiresAt: null,
      },
      {
        recordId: 'rec_verified_stale_expiry',
        companyId: 'comp_1',
        captainId: 'cap_verified_stale',
        status: 'identity_verified',
        identityVerified: true,
        bankVerified: false,
        expiresAt: PAST,
      },
      {
        recordId: 'rec_guard_identity_flag',
        companyId: 'comp_1',
        captainId: 'cap_guard_1',
        status: 'unverified',
        identityVerified: true,
        bankVerified: false,
        expiresAt: PAST,
      },
      {
        recordId: 'rec_guard_bank_flag',
        companyId: 'comp_1',
        captainId: 'cap_guard_2',
        status: 'unverified',
        identityVerified: false,
        bankVerified: true,
        expiresAt: PAST,
      },
    ]);
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const service = new CaptainKycCleanupService(model as any);

    const result = await service.cleanupExpiredUnverifiedKyc({
      now: NOW,
      env: { CAPTAIN_KYC_CLEANUP_BATCH_SIZE: '50' },
    });

    expect(result).toMatchObject({
      job: CAPTAIN_KYC_CLEANUP_JOB,
      purged: 3,
      batches: 1,
      checkedAt: NOW.toISOString(),
    });
    expect(docs.map((doc) => doc.recordId).sort()).toEqual(
      [
        'rec_future',
        'rec_verified',
        'rec_verified_stale_expiry',
        'rec_guard_identity_flag',
        'rec_guard_bank_flag',
      ].sort(),
    );

    const logs = logSpy.mock.calls.map((args) => args.join(' ')).join('\n');
    expect(logs).toContain('purged 3');
    expect(logs).toMatch(/batch/);
    for (const raw of rawIdentifiers) {
      expect(logs).not.toContain(raw);
    }
  });

  it('respects batch size and maxBatches bounds', async () => {
    const seed = [1, 2, 3].map((index) => ({
      recordId: `rec_${index}`,
      companyId: 'comp_1',
      captainId: `cap_${index}`,
      status: 'unverified',
      identityVerified: false,
      bankVerified: false,
      expiresAt: PAST,
    }));
    const { model, docs } = createCleanupModel(seed);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const service = new CaptainKycCleanupService(model as any);

    const first = await service.cleanupExpiredUnverifiedKyc({
      now: NOW,
      batchSize: 2,
      maxBatches: 1,
    });
    expect(first).toMatchObject({ purged: 2, batches: 1 });
    expect(docs).toHaveLength(1);

    const second = await service.cleanupExpiredUnverifiedKyc({
      now: NOW,
      batchSize: 2,
      maxBatches: 5,
    });
    expect(second).toMatchObject({ purged: 1, batches: 1 });
    expect(docs).toHaveLength(0);

    const empty = await service.cleanupExpiredUnverifiedKyc({ now: NOW });
    expect(empty).toMatchObject({ purged: 0, batches: 0 });
  });

  it('emits safe cleanup counters including zero-purge runs', async () => {
    const seed = [
      {
        recordId: 'rec_metrics',
        companyId: 'comp_1',
        captainId: 'cap_metrics_secret',
        status: 'unverified',
        identityVerified: false,
        bankVerified: false,
        expiresAt: PAST,
      },
    ];
    const { model } = createCleanupModel(seed);
    const metrics = { inc: jest.fn() };
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const service = new CaptainKycCleanupService(model as any, metrics as any);

    const first = await service.cleanupExpiredUnverifiedKyc({ now: NOW });
    expect(first.purged).toBe(1);
    expect(metrics.inc).toHaveBeenCalledWith(
      'captain_kyc_cleanup_purged_total',
      { job: 'captain-kyc-cleanup' },
      1,
    );
    expect(metrics.inc).toHaveBeenCalledWith('captain_kyc_cleanup_runs_total', {
      job: 'captain-kyc-cleanup',
    });
    const metricJson = JSON.stringify(metrics.inc.mock.calls);
    expect(metricJson).not.toContain('cap_metrics_secret');

    await service.cleanupExpiredUnverifiedKyc({ now: NOW });
    expect(metrics.inc).toHaveBeenCalledWith(
      'captain_kyc_cleanup_purged_total',
      { job: 'captain-kyc-cleanup' },
      0,
    );
  });

  it('is registered in the maintenance job registry and callable via SchedulerService.runJob', async () => {
    const job = MAINTENANCE_JOBS.find((entry) => entry.name === 'captain-kyc-cleanup');
    expect(job).toBeDefined();
    expect(job!.every).toBeGreaterThan(0);
    expect(job!.description.toLowerCase()).toMatch(/(captain|pilot) kyc/);

    const cleanup = {
      cleanupExpiredUnverifiedKyc: jest.fn(async () => ({
        job: 'captain-kyc-cleanup',
        purged: 4,
        batches: 1,
        checkedAt: NOW.toISOString(),
      })),
    };
    const scheduler: any = Object.create(SchedulerService.prototype);
    scheduler.captainKycCleanup = cleanup;
    scheduler.logger = { warn: jest.fn(), error: jest.fn(), log: jest.fn() };
    scheduler.conn = undefined;

    const result = await scheduler.runJob('captain-kyc-cleanup');
    expect(cleanup.cleanupExpiredUnverifiedKyc).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ purged: 4 });
  });
});
