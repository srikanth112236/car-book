import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { DeliveryAssignment, DeliveryAssignmentDocument } from '../dispatch/schemas/delivery-assignment.schema';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { pickBestSubscription } from '../riders/rider-eligibility.service';
import {
  evaluateFairUseUsage,
  evaluateInFlightCompletion,
  type FairUseUsage,
  type InFlightCompletionResult,
} from '../riders/rider-fair-use.rules';
import { Rider, RiderDocument } from '../riders/schemas/rider.schema';
import {
  RiderSubscription,
  RiderSubscriptionDocument,
} from '../riders/schemas/rider-subscription.schema';

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function cleanId(value: unknown, label: string): string {
  const id = String(value ?? '').trim();
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

export interface AssertInFlightCompletionInput {
  companyId: string;
  jobId: string;
  riderId: string;
  job?: Record<string, any> | null;
  assignment?: Record<string, any> | null;
}

export interface RecordJobUsageInput {
  companyId: string;
  jobId: string;
  riderId: string;
  completedAt?: Date;
  session?: ClientSession;
}

export interface RecordJobUsageResult {
  counted: boolean;
  alreadyCounted: boolean;
  source: 'subscription' | 'rider_snapshot' | 'none';
  subscriptionId?: string;
  jobsUsed: number;
  jobQuotaFairUse?: number;
  fairUse: FairUseUsage;
}

/**
 * Chunk 5.7 fair-use usage counter + in-flight completion guard.
 *
 * - Usage is recorded once per completed job (`delivered`) on the rider's
 *   authoritative subscription row (`jobsUsed`) and mirrored to the rider
 *   snapshot (`jobsUsedInPeriod`). Idempotency is enforced with
 *   `countedJobIds` / `usageCountedJobIds` keyed by `jobId`.
 * - When no subscription row exists (legacy snapshot-only riders) the rider
 *   snapshot counter is incremented once per job.
 * - In-flight completion deliberately does NOT load or check subscription
 *   status, window or quota. An active assigned job may finish after plan
 *   expiry; the dispatch gate blocks only new offers.
 */
@Injectable()
export class DeliveryUsageService {
  private readonly logger = new Logger(DeliveryUsageService.name);

  constructor(
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @InjectModel(RiderSubscription.name)
    private readonly subscriptions: Model<RiderSubscriptionDocument>,
    @InjectModel(DeliveryJob.name) private readonly jobs: Model<DeliveryJobDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async findLean(
    model: any,
    filter: Record<string, any>,
    session?: ClientSession,
  ): Promise<any> {
    let query: any = model.findOne(filter);
    if (session && query && typeof query.session === 'function') query = query.session(session);
    if (query && typeof query.lean === 'function') query = query.lean();
    return await query;
  }

  private async findManyLean(
    model: any,
    filter: Record<string, any>,
    session?: ClientSession,
  ): Promise<any[]> {
    let query: any = model.find(filter);
    if (session && query && typeof query.session === 'function') query = query.session(session);
    if (query && typeof query.lean === 'function') query = query.lean();
    const rows = await query;
    return Array.isArray(rows) ? rows : [];
  }

  private async findOneAndUpdate(
    model: any,
    filter: Record<string, any>,
    update: Record<string, any>,
    session?: ClientSession,
  ): Promise<any> {
    const updated = await model.findOneAndUpdate(
      filter,
      update,
      { new: true, ...(session ? { session } : {}) },
    );
    return plain(updated);
  }

  private async updateOne(
    model: any,
    filter: Record<string, any>,
    update: Record<string, any>,
    session?: ClientSession,
  ): Promise<void> {
    if (session) await model.updateOne(filter, update, { session });
    else await model.updateOne(filter, update);
  }

  private async writeAudit(entry: {
    companyId: string;
    actorId?: string;
    action: string;
    entity: string;
    entityId: string;
    before?: Record<string, any>;
    after: Record<string, any>;
  }): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`usage audit write failed: ${error?.message || error}`);
    }
  }

  /**
   * In-flight completion rule: allowed only for the rider holding the active
   * assignment on an in-flight job. Subscription status/expiry and fair-use
   * quota are intentionally not consulted.
   */
  async assertInFlightCompletionAllowed(
    input: AssertInFlightCompletionInput,
  ): Promise<InFlightCompletionResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('Completion check input is required');
    }
    const companyId = cleanId(input.companyId, 'companyId');
    const jobId = cleanId(input.jobId, 'jobId');
    const riderId = cleanId(input.riderId, 'riderId');

    const job =
      input.job !== undefined
        ? input.job
        : plain(await this.findLean(this.jobs, { companyId, jobId }));
    if (!job) {
      throw new NotFoundException({
        code: 'JOB_NOT_FOUND',
        message: 'Delivery job not found',
        jobId,
      });
    }

    let assignment = input.assignment;
    if (assignment === undefined) {
      assignment = plain(
        await this.findLean(this.assignments, { companyId, jobId, riderId, isActive: true }),
      );
      if (!assignment) {
        assignment =
          plain(await this.findLean(this.assignments, { companyId, jobId, isActive: true })) ??
          plain(await this.findLean(this.assignments, { companyId, riderId, isActive: true }));
      }
    }

    const result = evaluateInFlightCompletion({
      job,
      assignment: assignment ?? null,
      riderId,
      jobId,
    });
    if (!result.allowed) {
      throw new ConflictException({
        code: 'IN_FLIGHT_COMPLETION_NOT_ALLOWED',
        message: `Delivery job ${jobId} cannot be completed by rider ${riderId}: ${result.reasonCodes.join(', ')}`,
        statusCode: 409,
        jobId,
        riderId,
        reasonCodes: result.reasonCodes,
        blockingReasons: result.reasonCodes.map((code) => ({
          code,
          message:
            code === 'JOB_ALREADY_COMPLETED'
              ? 'Job is already completed'
              : code === 'JOB_NOT_IN_FLIGHT'
                ? 'Job is not in an in-flight status'
                : code === 'NO_ACTIVE_ASSIGNMENT'
                  ? 'No active assignment exists for this job/rider'
                  : code === 'ASSIGNMENT_RIDER_MISMATCH'
                    ? 'Active assignment belongs to another rider'
                    : code === 'ASSIGNMENT_JOB_MISMATCH'
                      ? 'Assignment belongs to another job'
                      : 'In-flight completion is not allowed',
        })),
        subscriptionChecked: false,
        quotaChecked: false,
      });
    }
    return result;
  }

  async getFairUseForRider(
    companyId: string,
    riderId: string,
  ): Promise<FairUseUsage & { source: 'subscription' | 'rider_snapshot' | 'none'; subscriptionId?: string }> {
    const company = cleanId(companyId, 'companyId');
    const rider = cleanId(riderId, 'riderId');
    const subscriptionRows = await this.findManyLean(this.subscriptions, {
      companyId: company,
      riderId: rider,
    });
    const best = pickBestSubscription(subscriptionRows);
    if (best) {
      return {
        ...evaluateFairUseUsage(best),
        source: 'subscription',
        ...(best.subscriptionId ? { subscriptionId: String(best.subscriptionId) } : {}),
      };
    }
    const riderRow = plain(await this.findLean(this.riders, { companyId: company, riderId: rider }));
    if (riderRow) {
      return {
        ...evaluateFairUseUsage(riderRow),
        source: 'rider_snapshot',
      };
    }
    return {
      ...evaluateFairUseUsage({}),
      source: 'none',
    };
  }

  /**
   * Record one completed job against the rider's fair-use usage. Idempotent
   * per `(companyId, jobId)`; safe to call with a job transition session.
   */
  async recordJobCompletionUsage(input: RecordJobUsageInput): Promise<RecordJobUsageResult> {
    if (!input || typeof input !== 'object') {
      throw new BadRequestException('Usage input is required');
    }
    const companyId = cleanId(input.companyId, 'companyId');
    const jobId = cleanId(input.jobId, 'jobId');
    const riderId = cleanId(input.riderId, 'riderId');
    const completedAt =
      input.completedAt instanceof Date && Number.isFinite(input.completedAt.getTime())
        ? input.completedAt
        : new Date();
    const session = input.session;

    const subscriptionRows = await this.findManyLean(
      this.subscriptions,
      { companyId, riderId },
      session,
    );
    const best = pickBestSubscription(subscriptionRows);

    if (best) {
      const subscriptionId = String(best.subscriptionId);
      const updated = await this.findOneAndUpdate(
        this.subscriptions,
        {
          companyId,
          riderId,
          subscriptionId,
          countedJobIds: { $ne: jobId },
        },
        {
          $inc: { jobsUsed: 1 },
          $addToSet: { countedJobIds: jobId },
          $set: { lastJobCompletedAt: completedAt },
        },
        session,
      );
      if (updated) {
        const jobsUsed = Math.max(0, Number(updated.jobsUsed ?? 0));
        await this.updateOne(
          this.riders,
          { companyId, riderId },
          {
            $set: {
              jobsUsedInPeriod: jobsUsed,
              lastJobCompletedAt: completedAt,
            },
            $addToSet: { usageCountedJobIds: jobId },
          },
          session,
        );
        const fairUse = evaluateFairUseUsage(updated);
        await this.writeAudit({
          companyId,
          actorId: riderId,
          action: 'delivery.rider.usage.recorded',
          entity: 'delivery.riderSubscription',
          entityId: subscriptionId,
          before: { jobsUsed: Math.max(0, jobsUsed - 1) },
          after: {
            jobId,
            riderId,
            subscriptionId,
            source: 'subscription',
            jobsUsed,
            ...(updated.jobQuotaFairUse !== undefined && updated.jobQuotaFairUse !== null
              ? { jobQuotaFairUse: Number(updated.jobQuotaFairUse) }
              : {}),
            fairUseExhausted: fairUse.exhausted,
            fairUseOverLimit: fairUse.overLimit,
            completedAt: completedAt.toISOString(),
          },
        });
        return {
          counted: true,
          alreadyCounted: false,
          source: 'subscription',
          subscriptionId,
          jobsUsed,
          ...(updated.jobQuotaFairUse !== undefined && updated.jobQuotaFairUse !== null
            ? { jobQuotaFairUse: Number(updated.jobQuotaFairUse) }
            : {}),
          fairUse,
        };
      }

      const fresh = plain(
        await this.findLean(
          this.subscriptions,
          { companyId, riderId, subscriptionId },
          session,
        ),
      );
      if (fresh) {
        const alreadyCounted =
          Array.isArray(fresh.countedJobIds) &&
          fresh.countedJobIds.map(String).includes(jobId);
        return {
          counted: false,
          alreadyCounted,
          source: 'subscription',
          subscriptionId,
          jobsUsed: Math.max(0, Number(fresh.jobsUsed ?? 0)),
          ...(fresh.jobQuotaFairUse !== undefined && fresh.jobQuotaFairUse !== null
            ? { jobQuotaFairUse: Number(fresh.jobQuotaFairUse) }
            : {}),
          fairUse: evaluateFairUseUsage(fresh),
        };
      }
      // Subscription row disappeared between read and update; fall through to
      // the rider snapshot fallback.
    }

    const riderUpdated = await this.findOneAndUpdate(
      this.riders,
      {
        companyId,
        riderId,
        usageCountedJobIds: { $ne: jobId },
      },
      {
        $inc: { jobsUsedInPeriod: 1 },
        $addToSet: { usageCountedJobIds: jobId },
        $set: { lastJobCompletedAt: completedAt },
      },
      session,
    );
    if (riderUpdated) {
      const jobsUsed = Math.max(0, Number(riderUpdated.jobsUsedInPeriod ?? 0));
      const fairUse = evaluateFairUseUsage({
        jobsUsed,
        jobQuotaFairUse: riderUpdated.jobQuotaFairUse,
      });
      await this.writeAudit({
        companyId,
        actorId: riderId,
        action: 'delivery.rider.usage.recorded',
        entity: 'delivery.rider',
        entityId: riderId,
        before: { jobsUsedInPeriod: Math.max(0, jobsUsed - 1) },
        after: {
          jobId,
          riderId,
          source: 'rider_snapshot',
          jobsUsedInPeriod: jobsUsed,
          ...(riderUpdated.jobQuotaFairUse !== undefined &&
          riderUpdated.jobQuotaFairUse !== null
            ? { jobQuotaFairUse: Number(riderUpdated.jobQuotaFairUse) }
            : {}),
          fairUseExhausted: fairUse.exhausted,
          fairUseOverLimit: fairUse.overLimit,
          completedAt: completedAt.toISOString(),
        },
      });
      return {
        counted: true,
        alreadyCounted: false,
        source: 'rider_snapshot',
        jobsUsed,
        ...(riderUpdated.jobQuotaFairUse !== undefined &&
        riderUpdated.jobQuotaFairUse !== null
          ? { jobQuotaFairUse: Number(riderUpdated.jobQuotaFairUse) }
          : {}),
        fairUse,
      };
    }

    const riderRow = plain(await this.findLean(this.riders, { companyId, riderId }, session));
    if (!riderRow) {
      return {
        counted: false,
        alreadyCounted: false,
        source: 'none',
        jobsUsed: 0,
        fairUse: evaluateFairUseUsage({}),
      };
    }
    const alreadyCounted =
      Array.isArray(riderRow.usageCountedJobIds) &&
      riderRow.usageCountedJobIds.map(String).includes(jobId);
    const jobsUsed = Math.max(0, Number(riderRow.jobsUsedInPeriod ?? 0));
    return {
      counted: false,
      alreadyCounted,
      source: 'rider_snapshot',
      jobsUsed,
      ...(riderRow.jobQuotaFairUse !== undefined && riderRow.jobQuotaFairUse !== null
        ? { jobQuotaFairUse: Number(riderRow.jobQuotaFairUse) }
        : {}),
      fairUse: evaluateFairUseUsage({
        jobsUsed,
        jobQuotaFairUse: riderRow.jobQuotaFairUse,
      }),
    };
  }
}
