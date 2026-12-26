import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { StorageProvider } from '../../uploads/storage.provider';
import type { AdminListQueryDto } from '../contracts/admin.dto';
import type { ResolveDisputeDto } from '../contracts/admin.dto';
import type { DeliveryActionAckDto } from '../contracts/common.dto';
import type { DeliveryDisputeDto, DisputeEvidenceUploadDto } from '../contracts/delivery.dto';
import type { DeliveryDisputeViewDto, DisputeEvidenceDto } from '../contracts/response.dto';
import { DeliveryNotificationService } from '../notifications/delivery-notification.service';
import { RiderPenaltyService } from '../finance/rider-penalty.service';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import {
  computeImageSha256,
  decodeProofMediaBase64,
  sanitizeProofFileName,
  validateProofMediaBytes,
} from '../proof/proof-media.rules';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import { buildTrackingRealtimePatch } from '../tracking/delivery-tracking.service';
import { hashDeliveryTrackingToken, verifyDeliveryTrackingToken } from '../tracking/delivery-tracking-token.service';
import {
  DISPUTE_MAX_EVIDENCE,
  DISPUTE_OPENABLE_JOB_STATUSES,
  assertDisputeReason,
  canTransitionDispute,
  computeDisputeResolutionQuote,
  computeDisputeSlaDeadline,
  computeDisputeSlaRemainingMs,
  isDisputeSlaBreached,
  isResolvedDisputeStatus,
  normalizeDisputeDescription,
  normalizeDisputeEvidenceRefs,
  normalizeDisputeResolutionNote,
  resolveDisputeEvidenceMaxBytes,
  resolveDisputeSlaHours,
} from './dispute.rules';
import { DeliveryDispute, DeliveryDisputeDocument } from './schemas/delivery-dispute.schema';

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function cleanId(value: unknown, label: string): string {
  const id = String(value ?? '').trim();
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

function iso(value: unknown): string | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function validNow(value?: Date): Date {
  return value instanceof Date && Number.isFinite(value.getTime()) ? value : new Date();
}

function resolveQuery(value: any): Promise<any> {
  if (value && typeof value.lean === 'function') return Promise.resolve(value.lean());
  if (value && typeof value.exec === 'function') return value.exec();
  return Promise.resolve(value);
}

export interface DisputeServiceOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

/**
 * Delivery dispute workflow (Chunk 6.7).
 *
 * - Public customer opens a dispute via tracking token (job -> `disputed`) with
 *   evidence references; initial SLA deadline is computed from
 *   `DELIVERY_DISPUTE_SLA_HOURS`.
 * - Customer (tracking token), assigned rider and admin can upload private
 *   image evidence (magic-byte/mime/size validated, SHA-256 hashed, duplicate
 *   guarded, signed URL returned, rate/audit friendly; raw bytes never stored
 *   in Mongo or audit).
 * - Admin lists/details/resolves disputes with guarded state transitions,
 *   provisional D8 refund/reserve quote, optional rider penalty created through
 *   the append-only ledger (`RiderPenaltyService` -> appeal workflow), job
 *   transition (`disputed -> refunded|closed`), audit and best-effort
 *   notifications; SLA breach sweep escalates overdue disputes.
 */
@Injectable()
export class DeliveryDisputeService {
  private readonly logger = new Logger(DeliveryDisputeService.name);

  constructor(
    @InjectModel(DeliveryDispute.name)
    private readonly disputes: Model<DeliveryDisputeDocument>,
    @InjectModel(DeliveryJob.name) private readonly jobsModel: Model<DeliveryJobDocument>,
    private readonly jobsState: DeliveryJobStateMachineService,
    private readonly storage: StorageProvider,
    private readonly penalties: RiderPenaltyService,
    @Optional() private readonly notifications?: DeliveryNotificationService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly realtime?: DeliveryRealtimeGateway,
  ) {}

  private companyScope(user: AuthUser): string {
    const companyId = String(user?.companyId ?? '').trim();
    if (!companyId) throw new ForbiddenException('No company scope');
    return companyId;
  }

  private riderScope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) throw new ForbiddenException('Rider identity is required');
    return { companyId, riderId };
  }

  private async writeAudit(entry: Parameters<AuditLogService['write']>[0]): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`dispute audit write failed: ${error?.message || error}`);
    }
  }

  private async notify(input: {
    companyId: string;
    event: string;
    notificationId: string;
    audience: 'customer' | 'rider' | 'admin';
    riderId?: string;
    customerId?: string;
    userId?: string;
    phone?: string;
    title?: string;
    body?: string;
    payload: Record<string, any>;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<void> {
    if (!this.notifications || typeof this.notifications.dispatch !== 'function') return;
    try {
      await this.notifications.dispatch(
        {
          companyId: input.companyId,
          event: input.event,
          notificationId: input.notificationId,
          recipient: {
            audience: input.audience,
            ...(input.riderId ? { riderId: input.riderId } : {}),
            ...(input.customerId ? { customerId: input.customerId } : {}),
            ...(input.userId ? { userId: input.userId } : {}),
            ...(input.phone ? { phone: input.phone } : {}),
          },
          ...(input.title ? { title: input.title } : {}),
          ...(input.body ? { body: input.body } : {}),
          payload: input.payload,
          data: input.payload,
        },
        { ...(input.now ? { now: input.now } : {}), ...(input.env ? { env: input.env } : {}) },
      );
    } catch (error: any) {
      this.logger.warn(`dispute notification failed: ${error?.message || error}`);
    }
  }

  private async notifyCustomer(job: any, input: {
    companyId: string;
    event: string;
    notificationId: string;
    title?: string;
    body?: string;
    payload: Record<string, any>;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<void> {
    const phone = job?.customerContact?.phone ? String(job.customerContact.phone) : undefined;
    await this.notify({
      ...input,
      audience: 'customer',
      ...(job?.customerId ? { customerId: String(job.customerId) } : {}),
      ...(job?.customerUserId ? { userId: String(job.customerUserId) } : {}),
      ...(phone ? { phone } : {}),
    });
  }

  private async loadJob(companyId: string, jobIdInput: string): Promise<any> {
    const jobId = cleanId(jobIdInput, 'jobId');
    const job: any = plain(await this.jobsModel.findOne({ companyId, jobId }).lean());
    if (!job) {
      throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId });
    }
    return job;
  }

  private async loadDispute(companyId: string, disputeIdInput: string): Promise<any> {
    const disputeId = cleanId(disputeIdInput, 'disputeId');
    const row: any = plain(await this.disputes.findOne({ companyId, disputeId }).lean());
    if (!row) {
      throw new NotFoundException({
        code: 'DISPUTE_NOT_FOUND',
        message: 'Delivery dispute not found',
        disputeId,
      });
    }
    return row;
  }

  private async authorizePublicToken(
    token: string | undefined,
    options: DisputeServiceOptions,
    expectedJobId?: string,
  ): Promise<{ payload: any; job: any; rawToken: string }> {
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const rawToken = String(token ?? '').trim();
    if (!rawToken) {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_REQUIRED',
        message: 'A tracking token is required for public dispute actions',
      });
    }
    let payload: any;
    try {
      payload = verifyDeliveryTrackingToken(rawToken, { now, env });
    } catch {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_INVALID',
        message: 'Invalid or expired tracking token',
      });
    }
    const companyId = String(payload?.companyId ?? '').trim();
    const jobId = String(payload?.jobId ?? '').trim();
    if (!companyId || !jobId) {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_INVALID',
        message: 'Tracking token is missing job scope',
      });
    }
    if (expectedJobId && jobId !== expectedJobId) {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_INVALID',
        message: 'Tracking token does not match this booking',
      });
    }
    const job: any = plain(await this.jobsModel.findOne({ companyId, jobId }).lean());
    if (!job) {
      throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId });
    }
    const tracking = job.tracking && typeof job.tracking === 'object' ? job.tracking : {};
    if (tracking.revokedAt) {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_REVOKED',
        message: 'Tracking token has been revoked',
      });
    }
    if (
      String(tracking.tokenHash ?? '') !== hashDeliveryTrackingToken(rawToken) ||
      (tracking.expiresAt && new Date(tracking.expiresAt).getTime() <= now.getTime())
    ) {
      throw new BadRequestException({
        code: 'TRACKING_TOKEN_INVALID',
        message: 'Tracking token is no longer valid',
      });
    }
    return { payload, job, rawToken };
  }

  private signEvidenceUrl(fileRef: string | undefined, companyId: string, now: Date): string | undefined {
    if (!fileRef) return undefined;
    const storage: any = this.storage as any;
    if (storage && typeof storage.signedPrivateUrl === 'function') {
      try {
        const exp = Math.floor(now.getTime() / 1000) + 900;
        return String(storage.signedPrivateUrl(fileRef, exp, companyId));
      } catch {
        return undefined;
      }
    }
    return undefined;
  }

  private toEvidenceDto(entry: any, context: { companyId?: string; disputeId?: string; jobId?: string }, now: Date): DisputeEvidenceDto {
    const fileRef = entry?.fileRef ? String(entry.fileRef) : undefined;
    const url = this.signEvidenceUrl(fileRef, String(context.companyId ?? ''), now);
    return {
      evidenceId: String(entry?.evidenceId ?? ''),
      ...(context.disputeId ? { disputeId: context.disputeId } : {}),
      ...(context.jobId ? { jobId: context.jobId } : {}),
      ...(entry?.sourceRole ? { sourceRole: String(entry.sourceRole) } : {}),
      ...(entry?.kind ? { kind: String(entry.kind) } : {}),
      ...(entry?.ref ? { ref: String(entry.ref) } : {}),
      ...(entry?.fileName ? { fileName: String(entry.fileName) } : {}),
      ...(entry?.mimeType ? { mimeType: String(entry.mimeType) } : {}),
      ...(entry?.sizeBytes !== undefined && entry?.sizeBytes !== null
        ? { sizeBytes: Number(entry.sizeBytes) }
        : {}),
      ...(fileRef ? { fileRef } : {}),
      ...(url ? { url } : {}),
      ...(entry?.imageHash ? { imageHash: String(entry.imageHash) } : {}),
      ...(entry?.uploadedBy ? { uploadedBy: String(entry.uploadedBy) } : {}),
      ...(entry?.note ? { note: String(entry.note) } : {}),
      ...(iso(entry?.capturedAt) ? { capturedAt: iso(entry.capturedAt) } : {}),
      ...(iso(entry?.uploadedAt) ? { uploadedAt: iso(entry.uploadedAt) } : {}),
    };
  }

  private toViewDto(row: any, now: Date, env: NodeJS.ProcessEnv = process.env): DeliveryDisputeViewDto {
    const resolved = isResolvedDisputeStatus(row?.status);
    const slaDeadline = iso(row?.slaDeadline);
    const context = {
      companyId: row?.companyId ? String(row.companyId) : undefined,
      disputeId: String(row?.disputeId ?? ''),
      jobId: String(row?.jobId ?? ''),
    };
    const evidence = Array.isArray(row?.evidence)
      ? row.evidence.map((entry: any) => this.toEvidenceDto(entry, context, now) as unknown as Record<string, unknown>)
      : [];
    return {
      disputeId: String(row?.disputeId ?? ''),
      jobId: String(row?.jobId ?? ''),
      ...(row?.companyId ? { companyId: String(row.companyId) } : {}),
      ...(row?.jobNumber ? { jobNumber: String(row.jobNumber) } : {}),
      reason: String(row?.reason ?? ''),
      status: String(row?.status ?? 'open'),
      ...(row?.description ? { description: String(row.description) } : {}),
      ...(row?.openedByRole ? { openedByRole: String(row.openedByRole) } : {}),
      ...(row?.openedByActorId ? { openedByActorId: String(row.openedByActorId) } : {}),
      ...(iso(row?.createdAt) ? { openedAt: iso(row.createdAt) } : {}),
      ...(row?.resolution ? { resolution: String(row.resolution) } : {}),
      ...(row?.reviewNote ? { reviewNote: String(row.reviewNote) } : {}),
      ...(row?.resolvedBy ? { resolvedBy: String(row.resolvedBy) } : {}),
      ...(iso(row?.resolvedAt) ? { resolvedAt: iso(row.resolvedAt) } : {}),
      refundAmount: Number(row?.refundAmount ?? 0) || 0,
      reserveAmount: Number(row?.reserveAmount ?? 0) || 0,
      resolutionQuote:
        row?.resolutionQuote && typeof row.resolutionQuote === 'object' ? row.resolutionQuote : {},
      ...(row?.penaltyId ? { penaltyId: String(row.penaltyId) } : {}),
      ...(slaDeadline ? { slaDeadline } : {}),
      slaHours: Number(row?.slaHours ?? resolveDisputeSlaHours(env)),
      slaBreached: isDisputeSlaBreached(row, now),
      ...(iso(row?.slaBreachedAt) ? { slaBreachedAt: iso(row.slaBreachedAt) } : {}),
      ...(computeDisputeSlaRemainingMs(row?.slaDeadline, now, resolved) !== undefined
        ? { slaRemainingMs: computeDisputeSlaRemainingMs(row?.slaDeadline, now, resolved) }
        : {}),
      evidence,
      evidenceRefs: Array.isArray(row?.evidenceRefs) ? row.evidenceRefs.map(String) : [],
      timeline: Array.isArray(row?.timeline) ? row.timeline : [],
      ...(row?.jobStatusBefore ? { jobStatusBefore: String(row.jobStatusBefore) } : {}),
      ...(row?.jobStatusAfter ? { jobStatusAfter: String(row.jobStatusAfter) } : {}),
      ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
      ...(iso(row?.updatedAt) ? { updatedAt: iso(row.updatedAt) } : {}),
    };
  }

  private async openForJob(
    job: any,
    dto: DeliveryDisputeDto,
    input: {
      openedByRole: 'customer' | 'rider' | 'admin';
      openedByActorId?: string;
      actor: Record<string, any>;
      now: Date;
      env: NodeJS.ProcessEnv;
    },
  ): Promise<DeliveryDisputeViewDto> {
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException({ code: 'DISPUTE_PAYLOAD_REQUIRED', message: 'Dispute payload is required' });
    }
    const { now, env } = input;
    const companyId = String(job.companyId);
    const jobId = String(job.jobId);
    const reason = assertDisputeReason(dto.reason);
    const description = normalizeDisputeDescription(dto.description);
    const evidenceRefs = normalizeDisputeEvidenceRefs(dto.evidenceIds, { field: 'evidenceIds', max: 10 });
    const status = String(job.status ?? '');
    if (!(DISPUTE_OPENABLE_JOB_STATUSES as readonly string[]).includes(status)) {
      throw new ConflictException({
        code: 'DISPUTE_NOT_ALLOWED_FOR_STATUS',
        message: `Dispute cannot be opened while job status is '${status}'`,
        jobId,
        status,
      });
    }
    const existing: any = plain(
      await this.disputes.findOne({
        companyId,
        jobId,
        status: { $in: ['open', 'under_review'] },
      }).lean(),
    );
    if (existing) {
      throw new ConflictException({
        code: 'DISPUTE_ALREADY_OPEN',
        message: 'An open dispute already exists for this job',
        jobId,
        disputeId: String(existing.disputeId ?? ''),
        status: String(existing.status ?? ''),
      });
    }
    const disputeId = `disp_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`;
    const slaHours = resolveDisputeSlaHours(env);
    const slaDeadline = computeDisputeSlaDeadline(now, env);
    const evidence = evidenceRefs.map((ref, index) => ({
      evidenceId: `devev_${disputeId}_${index + 1}`,
      kind: 'reference',
      ref,
      sourceRole: input.openedByRole,
      uploadedBy: input.openedByActorId ?? input.openedByRole,
      uploadedAt: now,
    }));
    const row: Record<string, any> = {
      disputeId,
      companyId,
      jobId,
      ...(job.jobNumber ? { jobNumber: String(job.jobNumber) } : {}),
      reason,
      description,
      status: 'open',
      openedByRole: input.openedByRole,
      ...(input.openedByActorId ? { openedByActorId: input.openedByActorId } : {}),
      ...(job.assignment?.riderId ? { riderId: String(job.assignment.riderId) } : {}),
      ...(job.customerId ? { customerId: String(job.customerId) } : {}),
      evidence,
      evidenceRefs,
      slaDeadline,
      slaHours,
      slaBreached: false,
      refundAmount: 0,
      reserveAmount: 0,
      resolutionQuote: {},
      timeline: [
        {
          at: now.toISOString(),
          action: 'opened',
          actor: input.actor,
          status: 'open',
          reason,
          description,
          ...(evidenceRefs.length ? { evidenceRefCount: evidenceRefs.length } : {}),
        },
      ],
      version: 0,
      ...(input.openedByActorId ? { createdBy: input.openedByActorId } : {}),
      ...(input.openedByActorId ? { updatedBy: input.openedByActorId } : {}),
    };
    await this.disputes.create(row as any);
    const jobStatusBefore = status;
    let jobStatusAfter = status;
    let updatedJob: any = job;
    const prevEdge = job.edgeCase && typeof job.edgeCase === 'object' ? job.edgeCase : {};
    const disputePatch = {
      ...prevEdge,
      dispute: {
        latestDisputeId: disputeId,
        activeDisputeId: disputeId,
        status: 'open',
        openedAt: now.toISOString(),
        reason,
      },
    };
    if (status !== 'disputed') {
      const updated = await this.jobsState.transitionJob({
        jobId,
        companyId,
        from: status as any,
        to: 'disputed',
        actor: input.actor as any,
        reason: 'DISPUTE_OPENED',
        note: `Dispute ${disputeId} opened (${reason})`,
        patch: {
          edgeCase: disputePatch,
        },
        now,
      });
      updatedJob = plain(updated) ?? { ...job, status: 'disputed', edgeCase: disputePatch };
      jobStatusAfter = String(updated?.status ?? 'disputed');
    } else {
      updatedJob = { ...job, edgeCase: disputePatch };
    }
    await this.writeAudit({
      companyId,
      ...(input.openedByActorId ? { actorId: input.openedByActorId } : {}),
      action: 'delivery.dispute.opened',
      entity: 'delivery.dispute',
      entityId: disputeId,
      before: { jobStatus: jobStatusBefore },
      after: {
        disputeId,
        jobId,
        jobNumber: job.jobNumber,
        reason,
        status: 'open',
        openedByRole: input.openedByRole,
        slaDeadline: slaDeadline.toISOString(),
        slaHours,
        evidenceRefCount: evidenceRefs.length,
        jobStatusBefore,
        jobStatusAfter,
      },
    });
    const payload = {
      disputeId,
      jobId,
      jobNumber: job.jobNumber,
      reason,
      status: 'open',
      slaDeadline: slaDeadline.toISOString(),
      ...(job.pickup?.zoneId ? { zoneId: String(job.pickup.zoneId) } : {}),
    };
    await this.notifyCustomer(job, {
      companyId,
      event: 'delivery.dispute.opened',
      notificationId: `dispute_opened:${disputeId}`,
      title: 'Dispute opened',
      body: `Your dispute ${disputeId} for delivery ${job.jobNumber ?? jobId} is open. Support SLA deadline: ${slaDeadline.toISOString()}.`,
      payload,
      now,
      env,
    });
    await this.notify({
      companyId,
      event: 'delivery.dispute.opened',
      notificationId: `dispute_opened_admin:${disputeId}`,
      audience: 'admin',
      title: 'Dispute opened',
      body: `Delivery ${job.jobNumber ?? jobId} dispute ${disputeId} opened (${reason}).`,
      payload,
      now,
      env,
    });
    if (this.realtime) {
      try {
        const tracking = buildTrackingRealtimePatch(
          { ...updatedJob, status: jobStatusAfter, edgeCase: disputePatch },
          now,
        );
        await this.realtime.publishToJob(jobId, 'tracking:updated', {
          jobId,
          status: jobStatusAfter,
          disputeId,
          ts: now.toISOString(),
          tracking,
          ...(tracking.rider ? { rider: tracking.rider } : {}),
        });
      } catch (error: any) {
        this.logger.warn(`dispute tracking publish failed for ${jobId}: ${error?.message || error}`);
      }
    }
    return this.toViewDto(row, now, env);
  }

  async openPublicDispute(
    jobIdInput: string,
    token: string | undefined,
    dto: DeliveryDisputeDto,
    options: DisputeServiceOptions = {},
  ): Promise<DeliveryActionAckDto> {
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const jobId = cleanId(jobIdInput, 'jobId');
    const { job } = await this.authorizePublicToken(token, options, jobId);
    const view = await this.openForJob(job, dto, {
      openedByRole: 'customer',
      ...(job.customerId ? { openedByActorId: String(job.customerId) } : {}),
      actor: { type: 'customer', ...(job.customerId ? { id: String(job.customerId) } : {}) },
      now,
      env,
    });
    return {
      ok: true,
      id: view.disputeId,
      status: view.status,
      message: 'Dispute opened',
    };
  }

  async listAdminDisputes(
    user: AuthUser,
    query: AdminListQueryDto | Record<string, any> = {},
    options: DisputeServiceOptions = {},
  ): Promise<DeliveryDisputeViewDto[]> {
    const companyId = this.companyScope(user);
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const q: Record<string, any> = query ?? {};
    const filter: Record<string, any> = { companyId };
    if (q.status) filter.status = String(q.status).trim();
    const search = q.q ? String(q.q).trim() : '';
    if (search) {
      filter.$or = [{ disputeId: search }, { jobId: search }, { reason: search }];
    }
    const createdAt: Record<string, any> = {};
    if (q.from) {
      const from = new Date(String(q.from));
      if (Number.isFinite(from.getTime())) createdAt.$gte = from;
    }
    if (q.to) {
      const to = new Date(String(q.to));
      if (Number.isFinite(to.getTime())) createdAt.$lte = to;
    }
    if (Object.keys(createdAt).length) filter.createdAt = createdAt;
    const page = Math.max(1, Number.parseInt(String(q.page ?? '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(q.limit ?? '20'), 10) || 20));
    let builder: any = (this.disputes as any).find(filter);
    if (builder && typeof builder.sort === 'function') builder = builder.sort({ createdAt: -1 });
    if (builder && typeof builder.skip === 'function') builder = builder.skip((page - 1) * limit);
    if (builder && typeof builder.limit === 'function') builder = builder.limit(limit);
    const rows = await resolveQuery(builder);
    return (Array.isArray(rows) ? rows : []).map((row: any) => this.toViewDto(row, now, env));
  }

  async getAdminDispute(
    user: AuthUser,
    disputeIdInput: string,
    options: DisputeServiceOptions = {},
  ): Promise<DeliveryDisputeViewDto> {
    const companyId = this.companyScope(user);
    const row = await this.loadDispute(companyId, disputeIdInput);
    return this.toViewDto(row, validNow(options.now), options.env ?? process.env);
  }

  async resolveDispute(
    user: AuthUser,
    disputeIdInput: string,
    dto: ResolveDisputeDto,
    options: DisputeServiceOptions = {},
  ): Promise<DeliveryDisputeViewDto> {
    const companyId = this.companyScope(user);
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const disputeId = cleanId(disputeIdInput, 'disputeId');
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException({ code: 'DISPUTE_PAYLOAD_REQUIRED', message: 'Resolution payload is required' });
    }
    const targetStatus = String(dto.status ?? '').trim() as any;
    if (!['under_review', 'resolved_refund', 'resolved_rejected'].includes(targetStatus)) {
      throw new BadRequestException({
        code: 'DISPUTE_STATUS_INVALID',
        message: 'status must be under_review, resolved_refund or resolved_rejected',
      });
    }
    const note = normalizeDisputeResolutionNote(dto.resolution);
    const row = await this.loadDispute(companyId, disputeId);
    if (isResolvedDisputeStatus(row.status)) {
      throw new ConflictException({
        code: 'DISPUTE_ALREADY_RESOLVED',
        message: `Dispute is already resolved (${String(row.status)})`,
        disputeId,
        status: row.status,
      });
    }
    if (!canTransitionDispute(row.status, targetStatus)) {
      throw new ConflictException({
        code: 'DISPUTE_INVALID_TRANSITION',
        message: `Cannot transition dispute from '${String(row.status)}' to '${targetStatus}'`,
        disputeId,
        from: row.status,
        to: targetStatus,
      });
    }
    const job = await this.loadJob(companyId, String(row.jobId));

    if (targetStatus === 'under_review') {
      const timelineEntry = {
        at: now.toISOString(),
        action: 'under_review',
        actor: { type: 'admin', id: String(user.sub ?? ''), role: user.role },
        status: 'under_review',
        note,
      };
      const updated: any = plain(
        await this.disputes.findOneAndUpdate(
          { companyId, disputeId, status: { $in: ['open', 'under_review'] } },
          {
            $set: {
              status: 'under_review',
              reviewNote: note,
              updatedBy: user.sub,
              updatedAt: now,
            },
            $push: { timeline: timelineEntry },
            $inc: { version: 1 },
          },
          { new: true },
        ),
      );
      if (!updated) {
        throw new ConflictException({
          code: 'DISPUTE_ALREADY_RESOLVED',
          message: 'Dispute state changed concurrently; refresh and retry',
          disputeId,
        });
      }
      await this.writeAudit({
        companyId,
        actorId: String(user.sub ?? ''),
        action: 'delivery.dispute.updated',
        entity: 'delivery.dispute',
        entityId: disputeId,
        before: { status: row.status },
        after: {
          status: 'under_review',
          disputeId,
          jobId: row.jobId,
          note,
          slaDeadline: iso(row.slaDeadline),
          slaBreached: isDisputeSlaBreached(row, now),
        },
      });
      const payload = {
        disputeId,
        jobId: String(row.jobId),
        jobNumber: row.jobNumber,
        status: 'under_review',
        slaDeadline: iso(row.slaDeadline),
        ...(job.pickup?.zoneId ? { zoneId: String(job.pickup.zoneId) } : {}),
      };
      await this.notifyCustomer(job, {
        companyId,
        event: 'delivery.dispute.updated',
        notificationId: `dispute_updated:${disputeId}:${now.getTime().toString(36)}`,
        title: 'Dispute under review',
        body: `Your dispute ${disputeId} is now under review.`,
        payload,
        now,
        env,
      });
      if (row.riderId) {
        await this.notify({
          companyId,
          event: 'delivery.dispute.updated',
          notificationId: `dispute_updated_rider:${disputeId}:${now.getTime().toString(36)}`,
          audience: 'rider',
          riderId: String(row.riderId),
          title: 'Dispute under review',
          body: `Delivery ${row.jobNumber ?? row.jobId} dispute is under review.`,
          payload,
          now,
          env,
        });
      }
      return this.toViewDto(updated, now, env);
    }

    // Final resolution: resolved_refund or resolved_rejected.
    const paidAmount = Math.max(
      0,
      Number(job?.pricingSnapshot?.total ?? job?.payment?.amount ?? 0) || 0,
    );
    const quote = computeDisputeResolutionQuote({
      status: targetStatus,
      paidAmount,
      refundAmount: dto.refundAmount,
      reserveAmount: dto.reserveAmount,
      env,
    });
    const riderId = job?.assignment?.riderId ? String(job.assignment.riderId) : row.riderId ? String(row.riderId) : undefined;
    let penaltyId: string | undefined;
    if (dto.penalizeRider === true) {
      if (!riderId) {
        throw new BadRequestException({
          code: 'DISPUTE_NO_RIDER_ASSIGNED',
          message: 'Cannot penalize rider because no rider is assigned to this job',
          disputeId,
        });
      }
      const evidenceRefs = [
        ...(Array.isArray(row.evidenceRefs) ? row.evidenceRefs.map(String) : []),
        ...(Array.isArray(row.evidence)
          ? row.evidence
              .map((entry: any) => String(entry?.ref ?? entry?.evidenceId ?? ''))
              .filter(Boolean)
          : []),
      ];
      const uniqueRefs = [...new Set(evidenceRefs)].slice(0, 10);
      const penaltyReason = `Dispute ${disputeId}: ${note}`.slice(0, 500);
      const penalty = await this.penalties.createPenalty(
        user,
        riderId,
        {
          type: dto.penaltyType ?? 'policy_violation',
          amount: dto.penaltyAmount ?? 0,
          reason: penaltyReason.length < 3 ? `Dispute ${disputeId}` : penaltyReason,
          ...(uniqueRefs.length ? { evidenceRefs: uniqueRefs } : {}),
          ...(dto.penaltyCooldownMinutes !== undefined ? { cooldownMinutes: dto.penaltyCooldownMinutes } : {}),
        } as any,
        { now },
      );
      penaltyId = String(penalty.penaltyId);
    }

    const jobStatusBefore = String(job.status ?? '');
    let jobStatusAfter = jobStatusBefore;
    if (job.status === 'disputed') {
      const nextJobStatus = targetStatus === 'resolved_refund' ? 'refunded' : 'closed';
      const prevEdge = job.edgeCase && typeof job.edgeCase === 'object' ? job.edgeCase : {};
      const updatedJob = await this.jobsState.transitionJob({
        jobId: String(row.jobId),
        companyId,
        from: 'disputed',
        to: nextJobStatus as any,
        actor: { type: 'admin', id: String(user.sub ?? ''), role: user.role } as any,
        reason: targetStatus === 'resolved_refund' ? 'DISPUTE_REFUND_APPROVED' : 'DISPUTE_REJECTED',
        note,
        patch: {
          edgeCase: {
            ...prevEdge,
            dispute: {
              latestDisputeId: disputeId,
              activeDisputeId: null,
              status: targetStatus,
              refundAmount: quote.refundAmount,
              reserveAmount: quote.reserveAmount,
              ...(penaltyId ? { penaltyId } : {}),
              resolvedAt: now.toISOString(),
            },
          },
        },
        now,
      });
      jobStatusAfter = String(updatedJob?.status ?? nextJobStatus);
    }
    const timelineEntry = {
      at: now.toISOString(),
      action: targetStatus === 'resolved_refund' ? 'resolved_refund' : 'resolved_rejected',
      actor: { type: 'admin', id: String(user.sub ?? ''), role: user.role },
      status: targetStatus,
      note,
      refundAmount: quote.refundAmount,
      reserveAmount: quote.reserveAmount,
      penaltyId: penaltyId ?? null,
      jobStatusBefore,
      jobStatusAfter,
    };
    const setFields: Record<string, any> = {
      status: targetStatus,
      resolution: note,
      reviewNote: note,
      resolvedBy: String(user.sub ?? ''),
      resolvedAt: now,
      refundAmount: quote.refundAmount,
      reserveAmount: quote.reserveAmount,
      resolutionQuote: quote,
      jobStatusBefore,
      jobStatusAfter,
      updatedBy: String(user.sub ?? ''),
      updatedAt: now,
      ...(penaltyId ? { penaltyId } : {}),
    };
    const updated: any = plain(
      await this.disputes.findOneAndUpdate(
        { companyId, disputeId, status: { $in: ['open', 'under_review'] } },
        {
          $set: setFields,
          $push: { timeline: timelineEntry },
          $inc: { version: 1 },
        },
        { new: true },
      ),
    );
    if (!updated) {
      throw new ConflictException({
        code: 'DISPUTE_ALREADY_RESOLVED',
        message: 'Dispute state changed concurrently; refresh and retry',
        disputeId,
      });
    }
    await this.writeAudit({
      companyId,
      actorId: String(user.sub ?? ''),
      action: 'delivery.dispute.resolved',
      entity: 'delivery.dispute',
      entityId: disputeId,
      before: { status: row.status, jobStatus: jobStatusBefore },
      after: {
        disputeId,
        jobId: row.jobId,
        jobNumber: row.jobNumber,
        status: targetStatus,
        resolution: note,
        refundAmount: quote.refundAmount,
        reserveAmount: quote.reserveAmount,
        resolutionQuote: quote,
        penaltyId: penaltyId ?? null,
        jobStatusBefore,
        jobStatusAfter,
        slaDeadline: iso(row.slaDeadline),
        slaBreached: isDisputeSlaBreached(row, now),
      },
    });
    const payload = {
      disputeId,
      jobId: String(row.jobId),
      jobNumber: row.jobNumber,
      status: targetStatus,
      refundAmount: quote.refundAmount,
      reserveAmount: quote.reserveAmount,
      ...(penaltyId ? { penaltyId } : {}),
      ...(job.pickup?.zoneId ? { zoneId: String(job.pickup.zoneId) } : {}),
    };
    await this.notifyCustomer(job, {
      companyId,
      event: 'delivery.dispute.resolved',
      notificationId: `dispute_resolved:${disputeId}:${targetStatus}`,
      title: 'Dispute resolved',
      body: `Dispute ${disputeId} was resolved (${targetStatus}). Provisional refund: INR ${quote.refundAmount}.`,
      payload,
      now,
      env,
    });
    if (riderId) {
      await this.notify({
        companyId,
        event: 'delivery.dispute.resolved',
        notificationId: `dispute_resolved_rider:${disputeId}:${targetStatus}`,
        audience: 'rider',
        riderId,
        title: 'Dispute resolved',
        body: `Delivery ${row.jobNumber ?? row.jobId} dispute was resolved (${targetStatus}).`,
        payload,
        now,
        env,
      });
    }
    return this.toViewDto(updated, now, env);
  }

  private async addEvidence(
    row: any,
    job: any,
    dto: DisputeEvidenceUploadDto,
    input: {
      sourceRole: 'customer' | 'rider' | 'admin';
      uploadedBy: string;
      actorId?: string;
      now: Date;
      env: NodeJS.ProcessEnv;
    },
  ): Promise<DisputeEvidenceDto> {
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException({ code: 'DISPUTE_EVIDENCE_INVALID', message: 'Evidence payload is required' });
    }
    if (isResolvedDisputeStatus(row.status)) {
      throw new ConflictException({
        code: 'DISPUTE_ALREADY_RESOLVED',
        message: `Dispute is already resolved (${String(row.status)})`,
        disputeId: String(row.disputeId),
      });
    }
    if (!['open', 'under_review'].includes(String(row.status))) {
      throw new ConflictException({
        code: 'DISPUTE_EVIDENCE_NOT_ALLOWED',
        message: 'Evidence can only be added while the dispute is open or under review',
        disputeId: String(row.disputeId),
      });
    }
    const now = input.now;
    const env = input.env;
    const existing = Array.isArray(row.evidence) ? row.evidence : [];
    if (existing.length >= DISPUTE_MAX_EVIDENCE) {
      throw new ConflictException({
        code: 'DISPUTE_EVIDENCE_LIMIT',
        message: `At most ${DISPUTE_MAX_EVIDENCE} evidence items are allowed per dispute`,
        disputeId: String(row.disputeId),
      });
    }
    const capturedRaw = dto.capturedAt !== undefined && dto.capturedAt !== null && String(dto.capturedAt).trim() !== ''
      ? new Date(String(dto.capturedAt))
      : now;
    if (!Number.isFinite(capturedRaw.getTime())) {
      throw new BadRequestException({ code: 'DISPUTE_EVIDENCE_CAPTURED_AT_INVALID', message: 'capturedAt must be a valid ISO date' });
    }
    if (capturedRaw.getTime() > now.getTime() + 5 * 60_000) {
      throw new BadRequestException({ code: 'DISPUTE_EVIDENCE_CAPTURED_AT_INVALID', message: 'capturedAt cannot be in the future' });
    }
    const note = dto.note !== undefined && dto.note !== null ? String(dto.note).trim().slice(0, 300) : undefined;
    const buffer = decodeProofMediaBase64(dto.dataBase64, resolveDisputeEvidenceMaxBytes(env));
    const mimeType = validateProofMediaBytes(buffer, dto.mimeType);
    const fileName = sanitizeProofFileName(dto.fileName, mimeType);
    const imageHash = computeImageSha256(buffer);
    if (existing.some((entry: any) => String(entry?.imageHash ?? '') === imageHash)) {
      throw new ConflictException({
        code: 'DISPUTE_EVIDENCE_DUPLICATE',
        message: 'This image has already been submitted as evidence for this dispute',
        disputeId: String(row.disputeId),
        imageHash,
      });
    }
    let stored: any;
    try {
      stored = await this.storage.savePrivate(
        buffer,
        fileName,
        mimeType,
        'dispute',
        7 * 24 * 3600,
        String(row.companyId),
      );
    } catch (error: any) {
      if (String(error?.message || '').includes('Invalid private media extension')) {
        throw new BadRequestException({ code: 'DISPUTE_EVIDENCE_FILE_NAME_INVALID', message: 'Invalid evidence file name' });
      }
      this.logger.warn(`dispute evidence storage write failed for ${row.disputeId}: ${error?.message || error}`);
      throw new ServiceUnavailableException({
        code: 'DISPUTE_EVIDENCE_STORAGE_UNAVAILABLE',
        message: 'Dispute evidence storage is temporarily unavailable; please retry',
      });
    }
    const evidenceId = `devev_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const entry: Record<string, any> = {
      evidenceId,
      kind: 'photo',
      sourceRole: input.sourceRole,
      uploadedBy: input.uploadedBy,
      fileName,
      mimeType,
      sizeBytes: buffer.length,
      fileRef: String(stored?.fileRef ?? ''),
      imageHash,
      capturedAt: capturedRaw,
      uploadedAt: now,
      ...(note ? { note } : {}),
    };
    const timelineEntry = {
      at: now.toISOString(),
      action: 'evidence_added',
      actor: { type: input.sourceRole, ...(input.actorId ? { id: input.actorId } : {}) },
      evidenceId,
      sourceRole: input.sourceRole,
      mimeType,
      sizeBytes: buffer.length,
    };
    let updated: any;
    try {
      updated = plain(
        await this.disputes.findOneAndUpdate(
          { companyId: row.companyId, disputeId: row.disputeId, status: { $in: ['open', 'under_review'] } },
          {
            $set: { updatedBy: input.uploadedBy, updatedAt: now },
            $push: { evidence: entry, timeline: timelineEntry },
            $inc: { version: 1 },
          },
          { new: true },
        ),
      );
    } catch (error: any) {
      try {
        await this.storage.deleteFile(String(entry.fileRef ?? ''));
      } catch {
        /* best effort cleanup */
      }
      throw error;
    }
    if (!updated) {
      try {
        await this.storage.deleteFile(String(entry.fileRef ?? ''));
      } catch {
        /* best effort cleanup */
      }
      throw new ConflictException({
        code: 'DISPUTE_ALREADY_RESOLVED',
        message: 'Dispute is no longer open for evidence',
        disputeId: String(row.disputeId),
      });
    }
    await this.writeAudit({
      companyId: String(row.companyId),
      ...(input.actorId ? { actorId: input.actorId } : {}),
      action: 'delivery.dispute.evidence_uploaded',
      entity: 'delivery.dispute',
      entityId: String(row.disputeId),
      before: { evidenceCount: existing.length },
      after: {
        disputeId: String(row.disputeId),
        jobId: String(row.jobId),
        evidenceId,
        sourceRole: input.sourceRole,
        mimeType,
        sizeBytes: buffer.length,
        imageHash,
        evidenceCount: existing.length + 1,
      },
    });
    return this.toEvidenceDto(
      entry,
      {
        companyId: String(row.companyId),
        disputeId: String(row.disputeId),
        jobId: String(row.jobId),
      },
      now,
    );
  }

  async uploadPublicEvidence(
    disputeIdInput: string,
    token: string | undefined,
    dto: DisputeEvidenceUploadDto,
    options: DisputeServiceOptions = {},
  ): Promise<DisputeEvidenceDto> {
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const { payload, job } = await this.authorizePublicToken(token, options);
    const disputeId = cleanId(disputeIdInput, 'disputeId');
    const row = await this.loadDispute(String(payload.companyId), disputeId);
    if (String(row.jobId) !== String(payload.jobId)) {
      throw new NotFoundException({
        code: 'DISPUTE_NOT_FOUND',
        message: 'Dispute not found for this booking',
        disputeId,
      });
    }
    return this.addEvidence(row, job, dto, {
      sourceRole: 'customer',
      uploadedBy: job.customerId ? String(job.customerId) : 'customer',
      ...(job.customerId ? { actorId: String(job.customerId) } : {}),
      now,
      env,
    });
  }

  async uploadRiderEvidence(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    dto: DisputeEvidenceUploadDto,
    options: DisputeServiceOptions = {},
  ): Promise<DisputeEvidenceDto> {
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const { companyId, riderId } = this.riderScope(actor);
    const job = await this.loadJob(companyId, jobIdInput);
    if (String(job.assignment?.riderId ?? '') !== riderId) {
      throw new ForbiddenException({
        code: 'DISPUTE_ACCESS_DENIED',
        message: 'Dispute evidence is restricted to the assigned rider',
        jobId: String(job.jobId),
      });
    }
    const row: any = plain(
      await this.disputes
        .findOne({ companyId, jobId: String(job.jobId) })
        .sort({ createdAt: -1 })
        .lean(),
    );
    if (!row) {
      throw new NotFoundException({
        code: 'DISPUTE_NOT_FOUND',
        message: 'No dispute exists for this job',
        jobId: String(job.jobId),
      });
    }
    return this.addEvidence(row, job, dto, {
      sourceRole: 'rider',
      uploadedBy: riderId,
      actorId: riderId,
      now,
      env,
    });
  }

  async uploadAdminEvidence(
    user: AuthUser,
    disputeIdInput: string,
    dto: DisputeEvidenceUploadDto,
    options: DisputeServiceOptions = {},
  ): Promise<DisputeEvidenceDto> {
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const companyId = this.companyScope(user);
    const row = await this.loadDispute(companyId, disputeIdInput);
    const job = await this.loadJob(companyId, String(row.jobId));
    return this.addEvidence(row, job, dto, {
      sourceRole: 'admin',
      uploadedBy: String(user.sub ?? 'admin'),
      actorId: String(user.sub ?? ''),
      now,
      env,
    });
  }

  /** Escalate disputes past SLA; called by maintenance job `delivery-dispute-sla`. */
  async sweepBreachedSla(
    options: DisputeServiceOptions & { limit?: number } = {},
  ): Promise<{ scanned: number; breached: number; escalated: number; generatedAt: string }> {
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const limit = Math.min(200, Math.max(1, Number(options.limit) || 100));
    let rows: any[] = [];
    try {
      rows = await resolveQuery(
        (this.disputes as any)
          .find({
            status: { $in: ['open', 'under_review'] },
            slaDeadline: { $lte: now },
            slaBreached: { $ne: true },
          })
          .sort({ slaDeadline: 1 })
          .limit(limit),
      );
    } catch (error: any) {
      this.logger.warn(`dispute SLA scan failed: ${error?.message || error}`);
      return { scanned: 0, breached: 0, escalated: 0, generatedAt: now.toISOString() };
    }
    let breached = 0;
    let escalated = 0;
    for (const row of Array.isArray(rows) ? rows : []) {
      const result: any = await this.disputes.updateOne(
        {
          companyId: row.companyId,
          disputeId: row.disputeId,
          status: { $in: ['open', 'under_review'] },
          slaBreached: { $ne: true },
        },
        {
          $set: {
            slaBreached: true,
            slaBreachedAt: now,
            slaEscalatedAt: now,
            updatedAt: now,
          },
          $push: {
            timeline: {
              at: now.toISOString(),
              action: 'sla_breached',
              actor: { type: 'system' },
              note: 'Dispute SLA deadline breached; escalated to support queue',
            },
          },
          $inc: { version: 1 },
        },
      );
      const modified = Number(result?.modifiedCount ?? result?.modified ?? 0) || 0;
      if (!modified) continue;
      breached += 1;
      await this.writeAudit({
        companyId: String(row.companyId),
        action: 'delivery.dispute.sla_breached',
        entity: 'delivery.dispute',
        entityId: String(row.disputeId),
        before: { status: row.status, slaDeadline: iso(row.slaDeadline) },
        after: {
          disputeId: String(row.disputeId),
          jobId: String(row.jobId),
          status: String(row.status),
          slaDeadline: iso(row.slaDeadline),
          slaBreachedAt: now.toISOString(),
        },
      });
      await this.notify({
        companyId: String(row.companyId),
        event: 'delivery.dispute.sla_breached',
        notificationId: `dispute_sla:${row.disputeId}`,
        audience: 'admin',
        title: 'Dispute SLA breached',
        body: `Dispute ${row.disputeId} (${row.jobNumber ?? row.jobId}) is past its SLA deadline.`,
        payload: {
          disputeId: String(row.disputeId),
          jobId: String(row.jobId),
          status: String(row.status),
          slaDeadline: iso(row.slaDeadline),
        },
        now,
        env,
      });
      escalated += 1;
    }
    return { scanned: rows.length, breached, escalated, generatedAt: now.toISOString() };
  }
}
