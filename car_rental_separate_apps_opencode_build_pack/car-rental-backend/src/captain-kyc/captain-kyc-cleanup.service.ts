import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { DeliveryMetricsService } from '../delivery/observability/delivery-metrics.service';
import { resolveCaptainKycCleanupBatchSize } from './captain-kyc.constants';
import {
  CaptainKycRecord,
  type CaptainKycRecordDocument,
} from './schemas/captain-kyc-record.schema';

export const CAPTAIN_KYC_CLEANUP_JOB = 'captain-kyc-cleanup' as const;

/** Non-verified KYC statuses eligible for TTL purge once `expiresAt` passes. */
export const CAPTAIN_KYC_CLEANUP_STATUSES = ['unverified', 'needs_review', 'rejected'] as const;

export interface CaptainKycCleanupOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  batchSize?: number;
  maxBatches?: number;
}

export interface CaptainKycCleanupResult {
  job: typeof CAPTAIN_KYC_CLEANUP_JOB;
  purged: number;
  batches: number;
  checkedAt: string;
}

/**
 * Automated TTL cleanup for unverified/abandoned captain KYC records.
 *
 * Deletes only records past `expiresAt` that never progressed to
 * `identity_verified` / `bank_verified`; active verified records are always
 * excluded. Purges in bounded batches and logs only the count (no PII).
 */
@Injectable()
export class CaptainKycCleanupService {
  private readonly logger = new Logger(CaptainKycCleanupService.name);

  constructor(
    @InjectModel(CaptainKycRecord.name)
    private readonly records: Model<CaptainKycRecordDocument>,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
  ) {}

  buildExpiredUnverifiedFilter(now: Date): Record<string, any> {
    return {
      status: { $in: [...CAPTAIN_KYC_CLEANUP_STATUSES] },
      identityVerified: { $ne: true },
      bankVerified: { $ne: true },
      expiresAt: { $lte: now },
    };
  }

  async cleanupExpiredUnverifiedKyc(
    options: CaptainKycCleanupOptions = {},
  ): Promise<CaptainKycCleanupResult> {
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime())
        ? options.now
        : new Date();
    const env = options.env ?? process.env;
    const configuredBatch = resolveCaptainKycCleanupBatchSize(env);
    const requestedBatch = Number(options.batchSize);
    const batchSize =
      Number.isFinite(requestedBatch) && requestedBatch > 0
        ? Math.min(5000, Math.max(1, Math.trunc(requestedBatch)))
        : configuredBatch;
    const requestedMax = Number(options.maxBatches);
    const maxBatches =
      Number.isFinite(requestedMax) && requestedMax > 0
        ? Math.min(10_000, Math.trunc(requestedMax))
        : 1000;
    const filter = this.buildExpiredUnverifiedFilter(now);

    let purged = 0;
    let batches = 0;
    for (let index = 0; index < maxBatches; index += 1) {
      const rows: any[] = await this.records
        .find(filter)
        .select('_id')
        .limit(batchSize)
        .lean();
      if (!Array.isArray(rows) || rows.length === 0) break;
      const ids = rows
        .map((row) => row?._id)
        .filter((id) => id !== undefined && id !== null);
      if (ids.length === 0) break;
      const result: any = await this.records.deleteMany({
        ...filter,
        _id: { $in: ids },
      });
      const deleted = Number(result?.deletedCount ?? 0);
      batches += 1;
      purged += deleted;
      if (deleted === 0 || rows.length < batchSize) break;
    }

    // Log counts only — never record ids, hashes, masks or identifiers.
    this.deliveryMetrics?.inc('captain_kyc_cleanup_purged_total', { job: CAPTAIN_KYC_CLEANUP_JOB }, purged);
    this.deliveryMetrics?.inc('captain_kyc_cleanup_runs_total', { job: CAPTAIN_KYC_CLEANUP_JOB });
    this.logger.log(
      `pilot KYC TTL cleanup purged ${purged} expired unverified record(s) in ${batches} batch(es)`,
    );
    return {
      job: CAPTAIN_KYC_CLEANUP_JOB,
      purged,
      batches,
      checkedAt: now.toISOString(),
    };
  }
}
