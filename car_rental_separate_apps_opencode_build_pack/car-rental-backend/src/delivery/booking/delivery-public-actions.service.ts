import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { DeliveryActionAckDto } from '../contracts/common.dto';
import type {
  DeliveryBookingResponseDto,
  DeliveryCancelDto,
  DeliveryProofVerifyDto,
  DeliveryRateDto,
} from '../contracts/delivery.dto';
import type { DeliveryProofVerifyResultDto } from '../contracts/response.dto';
import { calculateCancellationFee } from '../policy/delivery-edge-case-policy';
import { validateDeliveryJobOtpCode } from '../jobs/delivery-job-otp';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { DeliveryJob, type DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import {
  DeliveryAssignment,
  type DeliveryAssignmentDocument,
} from '../dispatch/schemas/delivery-assignment.schema';
import {
  RiderAvailability,
  type RiderAvailabilityDocument,
} from '../riders/schemas/rider-availability.schema';
import { Rider, type RiderDocument } from '../riders/schemas/rider.schema';
import { DeliveryTrackingService, buildTrackingRealtimePatch } from '../tracking/delivery-tracking.service';
import { buildDeliveryTrackingUrl } from '../tracking/delivery-tracking-token.service';
import { HandoverOtpService } from '../otp/handover-otp.service';
import { WaveDispatchService } from '../dispatch/wave-dispatch.service';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import { MilestoneOutboxService } from '../rewards/milestone-outbox.service';
import {
  MILESTONE_OUTBOX_TYPES,
  deterministicOutboxEventId,
} from '../rewards/milestone-engine.rules';

const CANCEL_REASONS = ['changed_plan', 'wrong_address', 'no_longer_needed', 'found_other', 'other'] as const;
const BEFORE_ASSIGN_STATUSES = ['booked', 'searching_rider', 'no_rider_found'];
const AFTER_ASSIGN_BEFORE_PICKUP_STATUSES = ['rider_assigned', 'en_route_pickup', 'arrived_pickup'];
const AFTER_PICKUP_STATUSES = ['picked_up', 'in_transit', 'arrived_drop', 'rto_in_progress', 'rto_completed', 'disputed'];

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function iso(value: unknown, fallback: Date = new Date()): string {
  const date = value instanceof Date ? value : value ? new Date(String(value)) : fallback;
  return Number.isFinite(date.getTime()) ? date.toISOString() : fallback.toISOString();
}

function cancelStageForStatus(
  status: string,
): 'before_assign' | 'after_assign_before_pickup' | 'after_pickup' | null {
  if (BEFORE_ASSIGN_STATUSES.includes(status)) return 'before_assign';
  if (AFTER_ASSIGN_BEFORE_PICKUP_STATUSES.includes(status)) return 'after_assign_before_pickup';
  if (AFTER_PICKUP_STATUSES.includes(status)) return 'after_pickup';
  return null;
}

function cancelledAssignmentSnapshot(base: any, now: Date): Record<string, any> {
  const next: Record<string, any> = { ...(base && typeof base === 'object' ? base : {}) };
  delete next.leaseToken;
  delete next.leaseIssuedAt;
  delete next.leaseExpiresAt;
  delete next.leaseRevokedAt;
  delete next.leaseRevokedBy;
  delete next.leaseRevokeReason;
  return {
    ...next,
    status: 'cancelled',
    isActive: false,
    endedAt: now,
    cancellationReason: 'cancelled_by_customer',
  };
}

export interface PublicBookingActionOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

/**
 * Public customer booking actions (Chunk 6.8): cancel, handover OTP proof
 * check and rating. All three require the job-scoped tracking token in
 * `?token=` and the route id must match the token's job (jobId or jobNumber);
 * invalid/expired/revoked/mismatched tokens are rejected without mutation.
 * Raw tokens are never persisted or returned in responses beyond the caller's
 * own request token being echoed in the tracking URL.
 */
@Injectable()
export class DeliveryPublicActionsService {
  private readonly logger = new Logger(DeliveryPublicActionsService.name);

  constructor(
    @InjectModel(DeliveryJob.name) private readonly jobsModel: Model<DeliveryJobDocument>,
    @InjectModel(Rider.name) private readonly ridersModel: Model<RiderDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignmentsModel: Model<DeliveryAssignmentDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilitiesModel: Model<RiderAvailabilityDocument>,
    private readonly jobsState: DeliveryJobStateMachineService,
    private readonly tracking: DeliveryTrackingService,
    private readonly otp: HandoverOtpService,
    @Optional() private readonly wave?: WaveDispatchService,
    @Optional() private readonly realtime?: DeliveryRealtimeGateway,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly milestoneOutbox?: MilestoneOutboxService,
  ) {}

  private async authorize(
    token: string | undefined,
    bookingIdInput: string,
    options: PublicBookingActionOptions,
  ): Promise<{ job: any; rawToken: string }> {
    const bookingId = String(bookingIdInput ?? '').trim();
    if (!bookingId) throw new BadRequestException('booking id is required');
    const rawToken = String(token ?? '').trim();
    if (!rawToken) {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_REQUIRED',
        message: 'A tracking token is required for public booking actions',
      });
    }
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    let authorized: { payload: any; job: any };
    try {
      authorized = await this.tracking.authorize(rawToken, { now, env: options.env ?? process.env });
    } catch (error: any) {
      if (error instanceof NotFoundException) throw error;
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_INVALID',
        message: 'Invalid or expired tracking token',
      });
    }
    const job = authorized.job;
    if (String(job.jobId) !== bookingId && String(job.jobNumber) !== bookingId) {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_INVALID',
        message: 'Tracking token does not match this booking',
      });
    }
    return { job, rawToken };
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
      this.logger.warn(`public booking action audit write failed: ${error?.message || error}`);
    }
  }

  private buildResponse(
    job: any,
    rawToken: string,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): DeliveryBookingResponseDto {
    const payment = job?.payment && typeof job.payment === 'object' ? job.payment : {};
    const pricing = job?.pricingSnapshot && typeof job.pricingSnapshot === 'object' ? job.pricingSnapshot : {};
    const payload: Record<string, any> = {
      jobId: String(job.jobId),
      jobNumber: String(job.jobNumber),
      status: String(job.status ?? 'booked'),
      quoteId: String(job.quoteId ?? pricing.quoteId ?? ''),
      total: Number(pricing.total ?? payment.amount ?? 0),
      paymentStatus: String(payment.status ?? 'pending'),
      pickupOtpRequired: true,
      dropOtpRequired: true,
      trackingToken: rawToken,
      trackingUrl: buildDeliveryTrackingUrl(rawToken, env),
      createdAt: iso(job.createdAt, now),
      paymentDisclosure: payment.disclosure,
      payment: {
        intentId: payment.intentId,
        provider: payment.provider,
        providerOrderId: payment.providerOrderId,
        amount: payment.amount ?? Number(pricing.total ?? 0),
        amountPaise: payment.amountPaise,
        currency: payment.currency ?? 'INR',
        mode: payment.mode ?? 'prepaid',
        status: payment.status ?? 'pending',
        devMode: Boolean(payment.devMode),
        live: Boolean(payment.live),
        disclosure: payment.disclosure,
      },
      ...(job.cancellation && typeof job.cancellation === 'object'
        ? { cancellation: job.cancellation }
        : {}),
      ...(job.rating !== undefined && job.rating !== null
        ? {
            rating: Number(job.rating),
            ...(job.ratedAt ? { ratedAt: iso(job.ratedAt, now) } : {}),
          }
        : {}),
    };
    return payload as DeliveryBookingResponseDto;
  }

  private async cleanupCancelledJob(
    job: any,
    assignmentSource: Record<string, any>,
    now: Date,
  ): Promise<void> {
    const companyId = String(job.companyId);
    const jobId = String(job.jobId);
    if (this.wave) {
      try {
        await this.wave.cancelOpenOffersForJob({
          companyId,
          jobId,
          reason: 'cancelled_by_customer',
          now,
          actor: { type: 'customer', ...(job.customerId ? { id: String(job.customerId) } : {}) },
        } as any);
      } catch (error: any) {
        this.logger.warn(`cancel open offers failed for ${jobId}: ${error?.message || error}`);
      }
    }
    const riderId = String(assignmentSource?.riderId ?? '').trim();
    if (!riderId) return;
    try {
      await this.assignmentsModel.updateMany(
        { companyId, jobId, isActive: true },
        {
          $set: {
            status: 'cancelled',
            isActive: false,
            endedAt: now,
            reassignmentReason: 'cancelled_by_customer',
          },
        } as any,
      );
    } catch (error: any) {
      this.logger.warn(`cancel assignment update failed for ${jobId}: ${error?.message || error}`);
    }
    try {
      const availability: any = plain(
        await this.availabilitiesModel.findOne({ companyId, riderId }).lean(),
      );
      if (!availability) return;
      const matchesJob =
        String(availability.activeJobId ?? '') === jobId ||
        (assignmentSource.assignmentId &&
          String(availability.activeAssignmentId ?? '') === String(assignmentSource.assignmentId));
      if (!matchesJob) return;
      const accepting = availability.acceptingJobs === true;
      const nextStatus = accepting
        ? 'IDLE'
        : availability.pausedAt || availability.pausedFromStatus === 'PAUSED'
          ? 'PAUSED'
          : 'OFFLINE';
      await this.availabilitiesModel.updateOne(
        { companyId, riderId },
        {
          $set: { status: nextStatus },
          $unset: { activeJobId: 1, activeAssignmentId: 1 },
          $inc: { version: 1 },
        } as any,
      );
    } catch (error: any) {
      this.logger.warn(`cancel availability release failed for ${riderId}: ${error?.message || error}`);
    }
  }

  async cancelBooking(
    bookingIdInput: string,
    token: string | undefined,
    dto: DeliveryCancelDto | Record<string, any>,
    options: PublicBookingActionOptions = {},
  ): Promise<DeliveryBookingResponseDto> {
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const { job, rawToken } = await this.authorize(token, bookingIdInput, options);
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('Cancellation request body is required');
    }
    const reason = String((dto as any).reason ?? '').trim() as (typeof CANCEL_REASONS)[number];
    if (!(CANCEL_REASONS as readonly string[]).includes(reason)) {
      throw new BadRequestException(`reason must be one of ${CANCEL_REASONS.join(', ')}`);
    }
    const noteRaw =
      (dto as any).note === undefined || (dto as any).note === null
        ? ''
        : String((dto as any).note).trim();
    if (noteRaw.length > 500) throw new BadRequestException('note must be at most 500 characters');
    const note = noteRaw || undefined;

    const jobId = String(job.jobId);
    const companyId = String(job.companyId);
    const status = String(job.status ?? '');
    const stage = cancelStageForStatus(status);
    if (!stage) {
      throw new ConflictException({
        code: status === 'cancelled_by_customer' ? 'JOB_ALREADY_CANCELLED' : 'JOB_NOT_CANCELLABLE',
        message: `Booking cannot be cancelled from status '${status}'`,
        statusCode: 409,
        jobId,
        status,
      });
    }
    const feeCalc = calculateCancellationFee(job.pricingSnapshot, stage);
    if (feeCalc.notAllowed || stage === 'after_pickup') {
      throw new ConflictException({
        code: 'CANCELLATION_NOT_ALLOWED',
        message: `Customer cancellation is not allowed at stage '${stage}'`,
        statusCode: 409,
        jobId,
        status,
        stage,
      });
    }
    const rawTotal = Number(job.pricingSnapshot?.total ?? job.payment?.amount ?? 0);
    const totalAmount = round2(Number.isFinite(rawTotal) && rawTotal > 0 ? rawTotal : 0);
    const refundableAmount = round2(Math.max(0, totalAmount - feeCalc.fee));
    const cancellation: Record<string, any> = {
      cancelledAt: now.toISOString(),
      cancelledBy: 'customer',
      reason,
      ...(note ? { note } : {}),
      stage,
      totalAmount,
      cancellationFee: feeCalc.fee,
      feeBreakdown: feeCalc,
      refundableAmount,
      paymentStatus: String(job.payment?.status ?? 'pending'),
      refundExecution: 'not_executed',
      refundDisclosure:
        'Cancellation fee and refund eligibility snapshot only; no payment refund was executed by this endpoint.',
    };
    const assignmentSource =
      job.assignment && typeof job.assignment === 'object' ? (job.assignment as Record<string, any>) : {};
    const patch: Record<string, any> = { cancellation };
    if (assignmentSource.riderId || assignmentSource.assignmentId) {
      patch.assignment = cancelledAssignmentSnapshot(assignmentSource, now);
    }
    // The job state machine validates the assignment lease on every transition
    // from an assigned state; the customer cancelling through the verified
    // tracking token must present the current assignment lease snapshot.
    const cancellationLeaseToken = String(assignmentSource.leaseToken ?? '').trim();
    const updated = await this.jobsState.transitionJob({
      jobId,
      companyId,
      from: status as any,
      to: 'cancelled_by_customer',
      actor: { type: 'customer', ...(job.customerId ? { id: String(job.customerId) } : {}) },
      reason: `customer_cancelled:${reason}`,
      ...(note ? { note } : {}),
      ...(cancellationLeaseToken ? { leaseToken: cancellationLeaseToken } : {}),
      patch,
      payload: {
        stage,
        reason,
        cancellationFee: feeCalc.fee,
        refundableAmount,
        refundExecution: 'not_executed',
      },
      now,
    });

    await this.cleanupCancelledJob(job, assignmentSource, now);

    if (this.realtime) {
      try {
        const tracking = buildTrackingRealtimePatch(
          {
            ...(plain(updated) ?? job),
            status: 'cancelled_by_customer',
            cancellation,
          },
          now,
        );
        await this.realtime.publishToJob(jobId, 'job:state_changed', {
          jobId,
          prevState: status,
          nextState: 'cancelled_by_customer',
          status: 'cancelled_by_customer',
          reason,
          ...(updated?.eventSequence ? { seq: Number(updated.eventSequence) } : {}),
          version: Number(updated?.version ?? Number(job.version ?? 0) + 1),
          ts: now.toISOString(),
          tracking,
          ...(tracking.rider ? { rider: tracking.rider } : {}),
        });
      } catch (error: any) {
        this.logger.warn(`cancel realtime publish failed for ${jobId}: ${error?.message || error}`);
      }
    }

    await this.writeAudit({
      companyId,
      actorId: job.customerId ? String(job.customerId) : undefined,
      action: 'delivery.job.cancelled_by_customer',
      entity: 'delivery.job',
      entityId: jobId,
      before: { status },
      after: {
        status: 'cancelled_by_customer',
        stage,
        reason,
        cancellationFee: feeCalc.fee,
        refundableAmount,
        refundExecution: 'not_executed',
      },
    });

    const responseJob = updated
      ? { ...(plain(updated) ?? updated), cancellation }
      : { ...job, status: 'cancelled_by_customer', cancellation };
    return this.buildResponse(responseJob, rawToken, now, env);
  }

  async verifyProof(
    bookingIdInput: string,
    token: string | undefined,
    dto: DeliveryProofVerifyDto | Record<string, any>,
    options: PublicBookingActionOptions = {},
  ): Promise<DeliveryProofVerifyResultDto> {
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const { job } = await this.authorize(token, bookingIdInput, options);
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('Proof verification payload is required');
    }
    const stageRaw = String((dto as any).stage ?? '').trim();
    if (stageRaw !== 'pickup' && stageRaw !== 'drop') {
      throw new BadRequestException("stage must be 'pickup' or 'drop'");
    }
    const stage = stageRaw as 'pickup' | 'drop';
    const otp = validateDeliveryJobOtpCode((dto as any).otp);
    const photoRaw = (dto as any).photoIds;
    let photoIds: string[] = [];
    if (photoRaw !== undefined && photoRaw !== null) {
      if (!Array.isArray(photoRaw)) throw new BadRequestException('photoIds must be an array');
      if (photoRaw.length > 8) throw new BadRequestException('photoIds must contain at most 8 entries');
      photoIds = photoRaw.map((entry: any) => {
        const value = String(entry ?? '').trim();
        if (!value || value.length > 300) throw new BadRequestException('photoIds entries must be 1-300 characters');
        return value;
      });
    }
    const signatureRaw =
      (dto as any).signatureId === undefined || (dto as any).signatureId === null
        ? ''
        : String((dto as any).signatureId).trim();
    if (signatureRaw.length > 300) throw new BadRequestException('signatureId must be at most 300 characters');
    const geoRaw = (dto as any).geo;
    let geo: { lat: number; lng: number } | undefined;
    if (geoRaw !== undefined && geoRaw !== null) {
      if (typeof geoRaw !== 'object' || Array.isArray(geoRaw)) {
        throw new BadRequestException('geo must be an object with lat and lng');
      }
      const lat = Number((geoRaw as any).lat);
      const lng = Number((geoRaw as any).lng);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        throw new BadRequestException('geo lat/lng are invalid');
      }
      geo = { lat, lng };
    }

    const jobId = String(job.jobId);
    const companyId = String(job.companyId);
    const status = String(job.status ?? '');
    const consumedField = stage === 'pickup' ? 'pickupOtpConsumedAt' : 'dropOtpConsumedAt';
    if (job[consumedField]) {
      throw new ConflictException({
        code: `${stage === 'pickup' ? 'PICKUP' : 'DROP'}_OTP_ALREADY_USED`,
        message: `${stage === 'pickup' ? 'Pickup' : 'Drop'} OTP has already been used`,
        statusCode: 409,
        jobId,
        stage,
      });
    }
    const expectedStatus = stage === 'pickup' ? 'arrived_pickup' : 'arrived_drop';
    if (status !== expectedStatus) {
      throw new ConflictException({
        code: 'INVALID_JOB_STATUS',
        message: `${stage === 'pickup' ? 'Pickup' : 'Drop'} OTP verification requires status '${expectedStatus}' (current '${status}')`,
        statusCode: 409,
        jobId,
        status,
        expectedStatus,
      });
    }

    const checked = await this.otp.verifyWithoutConsume({
      companyId,
      jobId,
      stage,
      otp,
      now,
      env,
    });

    await this.writeAudit({
      companyId,
      actorId: job.customerId ? String(job.customerId) : 'customer',
      action: 'delivery.proof.customer_otp_verified',
      entity: 'delivery.job',
      entityId: jobId,
      after: {
        stage,
        jobId,
        verifiedAt: checked.verifiedAt.toISOString(),
        consumed: false,
        photoCount: photoIds.length,
        hasSignature: Boolean(signatureRaw),
        hasGeo: Boolean(geo),
      },
    });

    return {
      verified: true,
      stage,
      jobStatus: status,
      message: 'Handover OTP verified (customer proof check; handover status unchanged)',
    };
  }

  private async updateRiderRating(
    companyId: string,
    riderId: string,
    rating: number,
  ): Promise<void> {
    try {
      const rider: any = plain(await this.ridersModel.findOne({ companyId, riderId }).lean());
      if (!rider) return;
      const priorCount = Math.max(0, Number(rider.ratingCount) || 0);
      const priorRatingRaw = Number(rider.rating);
      const priorRating = Number.isFinite(priorRatingRaw) ? priorRatingRaw : 0;
      const nextCount = priorCount + 1;
      const nextRating = round2((priorRating * priorCount + rating) / nextCount);
      await this.ridersModel.updateOne(
        { companyId, riderId },
        { $set: { rating: nextRating, ratingCount: nextCount } },
      );
    } catch (error: any) {
      this.logger.warn(`rider rating aggregate update failed for ${riderId}: ${error?.message || error}`);
    }
  }

  async rateBooking(
    bookingIdInput: string,
    token: string | undefined,
    dto: DeliveryRateDto | Record<string, any>,
    options: PublicBookingActionOptions = {},
  ): Promise<DeliveryActionAckDto> {
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const { job } = await this.authorize(token, bookingIdInput, options);
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('Rating request body is required');
    }
    const rating = Number((dto as any).rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new BadRequestException('rating must be an integer between 1 and 5');
    }
    const commentRaw =
      (dto as any).comment === undefined || (dto as any).comment === null
        ? ''
        : String((dto as any).comment).trim();
    if (commentRaw.length > 1000) throw new BadRequestException('comment must be at most 1000 characters');
    const comment = commentRaw || undefined;
    const tagsRaw = (dto as any).tags;
    let tags: string[] = [];
    if (tagsRaw !== undefined && tagsRaw !== null) {
      if (!Array.isArray(tagsRaw)) throw new BadRequestException('tags must be an array');
      if (tagsRaw.length > 10) throw new BadRequestException('tags must contain at most 10 entries');
      tags = tagsRaw.map((entry: any) => {
        const value = String(entry ?? '').trim();
        if (!value || value.length > 40) throw new BadRequestException('tags entries must be 1-40 characters');
        return value;
      });
      tags = [...new Set(tags)];
    }

    const jobId = String(job.jobId);
    const companyId = String(job.companyId);
    const status = String(job.status ?? '');
    if (status !== 'delivered' && status !== 'closed') {
      throw new ConflictException({
        code: 'JOB_NOT_RATEABLE',
        message: `Rating requires a completed delivery (current status '${status}')`,
        statusCode: 409,
        jobId,
        status,
      });
    }
    if (job.rating !== undefined && job.rating !== null) {
      throw new ConflictException({
        code: 'JOB_ALREADY_RATED',
        message: 'This delivery has already been rated',
        statusCode: 409,
        jobId,
        status,
      });
    }

    const set: Record<string, any> = { rating, ratedAt: now, updatedAt: now };
    if (comment) set.ratingComment = comment;
    if (tags.length) set.ratingTags = tags;
    const updatedRaw = await this.jobsModel.findOneAndUpdate(
      {
        companyId,
        jobId,
        status: { $in: ['delivered', 'closed'] },
        rating: { $exists: false },
      },
      { $set: set },
      { new: true },
    );
    if (!updatedRaw) {
      const current: any = plain(await this.jobsModel.findOne({ companyId, jobId }).lean());
      if (current?.rating !== undefined && current?.rating !== null) {
        throw new ConflictException({
          code: 'JOB_ALREADY_RATED',
          message: 'This delivery has already been rated',
          statusCode: 409,
          jobId,
          status: String(current.status ?? status),
        });
      }
      throw new ConflictException({
        code: 'JOB_NOT_RATEABLE',
        message: 'Rating could not be recorded for this booking',
        statusCode: 409,
        jobId,
        status,
      });
    }
    const updated = plain(updatedRaw) ?? updatedRaw;

    const riderId = String(job.assignment?.riderId ?? '').trim();
    if (riderId) await this.updateRiderRating(companyId, riderId, rating);

    if (riderId && this.milestoneOutbox) {
      const timeline = Array.isArray(job.timeline) ? job.timeline : [];
      let deliveredAt: Date | undefined;
      for (let i = timeline.length - 1; i >= 0; i -= 1) {
        if (String(timeline[i]?.status ?? '') === 'delivered') {
          const at = timeline[i]?.at ? new Date(timeline[i].at) : null;
          if (at && Number.isFinite(at.getTime())) {
            deliveredAt = at;
            break;
          }
        }
      }
      if (!deliveredAt) {
        const fallback = job.updatedAt ? new Date(job.updatedAt) : null;
        if (fallback && Number.isFinite(fallback.getTime())) deliveredAt = fallback;
      }
      try {
        await this.milestoneOutbox.appendEvent({
          eventId: deterministicOutboxEventId({
            type: MILESTONE_OUTBOX_TYPES.ratingSubmitted,
            companyId,
            subjectKey: `job:${jobId}`,
          }),
          companyId,
          type: MILESTONE_OUTBOX_TYPES.ratingSubmitted,
          payload: {
            jobId,
            riderId,
            ...(job.customerId ? { customerId: String(job.customerId) } : {}),
            service: 'delivery',
            rating,
            ratedAt: now.toISOString(),
            ...(deliveredAt ? { completedAt: deliveredAt.toISOString() } : {}),
          },
          now,
        });
      } catch {
        /* rating is recorded; reconciler recomputes canonical progress */
      }
    }

    await this.writeAudit({
      companyId,
      actorId: job.customerId ? String(job.customerId) : 'customer',
      action: 'delivery.job.rated',
      entity: 'delivery.job',
      entityId: jobId,
      before: { status },
      after: {
        status: String(updated.status ?? status),
        rating,
        hasComment: Boolean(comment),
        tagCount: tags.length,
      },
    });

    if (this.realtime) {
      try {
        const tracking = buildTrackingRealtimePatch(updated, now);
        await this.realtime.publishToJob(jobId, 'tracking:updated', {
          jobId,
          status: String(updated.status ?? status),
          rating,
          ts: now.toISOString(),
          tracking,
          ...(tracking.rider ? { rider: tracking.rider } : {}),
        });
      } catch (error: any) {
        this.logger.warn(`rating realtime publish failed for ${jobId}: ${error?.message || error}`);
      }
    }

    return {
      ok: true,
      id: jobId,
      status: String(updated.status ?? status),
      message: 'Rating submitted',
    };
  }
}
