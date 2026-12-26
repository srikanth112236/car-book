import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type {
  RiderCallSessionDto,
  RiderChatMessageDto,
} from '../contracts/rider.dto';
import type {
  RiderCallSessionResultDto,
  RiderChatThreadDto,
} from '../contracts/response.dto';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import {
  DELIVERY_MASKED_CALL_PROVIDER,
} from '../providers/provider.tokens';
import {
  maskedCallUnavailable,
  resolveMaskedCallProvider,
  type MaskedCallProvider,
} from '../providers/masked-call.provider';
import {
  DeliveryAssignment,
  DeliveryAssignmentDocument,
} from '../dispatch/schemas/delivery-assignment.schema';
import {
  DeliveryJob,
  DeliveryJobDocument,
} from '../jobs/schemas/delivery-job.schema';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import {
  RIDER_CALL_MAX_SESSIONS,
  RIDER_CALL_PURPOSES,
  RIDER_CHAT_MAX_MESSAGES,
  RIDER_CHAT_OPEN_STATUSES,
  isJobChatOpen,
  isRiderCallPurpose,
  listPublicChatMessages,
  normalizeRiderChatMessageInput,
  resolveMaskedCallSessionTtlSec,
  toPublicRiderChatMessage,
  type RiderCallPurpose,
} from './rider-communication.rules';

export interface RiderCommunicationOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  maskedCallProvider?: MaskedCallProvider;
}

interface Scope {
  companyId: string;
  riderId: string;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function cleanId(value: unknown, label: string): string {
  const id = String(value ?? '').trim();
  if (!id) throw new BadRequestException(`${label} is required`);
  if (id.length > 160) throw new BadRequestException(`${label} is too long`);
  return id;
}

function normalizeNow(value: unknown): Date {
  if (value === undefined || value === null) return new Date();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new BadRequestException('now must be a valid Date');
  }
  return value;
}

/**
 * Rider masked chat + masked call session service (the three previously
 * unimplemented manifest routes under `/rider/jobs/:id/chat` and
 * `/rider/jobs/:id/call-session`).
 *
 * Persistence is embedded and capped on the delivery job document (no new
 * collection/index), so it is atomic via `$push` + `$slice` and rolls back with
 * the existing collection manifest. Access is always scoped to the rider's
 * company + current assigned rider on the job; raw customer/rider phone
 * numbers are never read, stored, logged or emitted.
 */
@Injectable()
export class RiderCommunicationService {
  private readonly logger = new Logger(RiderCommunicationService.name);

  constructor(
    @InjectModel(DeliveryJob.name)
    private readonly jobsModel: Model<DeliveryJobDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly realtime?: DeliveryRealtimeGateway,
    @Optional()
    @Inject(DELIVERY_MASKED_CALL_PROVIDER)
    private readonly maskedCall?: MaskedCallProvider,
  ) {}

  private resolveCallProvider(options: RiderCommunicationOptions): MaskedCallProvider {
    if (options.maskedCallProvider) return options.maskedCallProvider;
    if (options.env) return resolveMaskedCallProvider(options.env);
    return this.maskedCall ?? resolveMaskedCallProvider(options.env ?? process.env);
  }

  private scope(actor: DeliveryRiderPrincipal): Scope {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) throw new ForbiddenException('Rider identity is required');
    return { companyId, riderId };
  }

  private async findLean(model: any, filter: Record<string, any>): Promise<any> {
    let query: any = model.findOne(filter);
    if (query && typeof query.lean === 'function') query = query.lean();
    return await query;
  }

  private async writeAudit(entry: {
    companyId: string;
    actorId?: string;
    action: string;
    entity: string;
    entityId: string;
    after: Record<string, any>;
  }): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`rider communication audit write failed: ${error?.message || error}`);
    }
  }

  private async safePublish(jobId: string, event: string, data: Record<string, any>): Promise<void> {
    if (!this.realtime) return;
    try {
      await this.realtime.publishToJob(jobId, event, data);
    } catch (error: any) {
      this.logger.warn(`rider communication realtime publish failed: ${error?.message || error}`);
    }
  }

  /**
   * Returns the job only when the authenticated rider is the current/active
   * assignee in their own company. Wrong rider/tenant and missing jobs share
   * the same 404 shape so job ids cannot be enumerated.
   */
  private async requireAssignedJob(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
  ): Promise<{ scope: Scope; jobId: string; job: any }> {
    const scope = this.scope(actor);
    const jobId = cleanId(jobIdInput, 'jobId');
    const job = plain(await this.findLean(this.jobsModel, { companyId: scope.companyId, jobId }));
    if (!job) {
      throw new NotFoundException({
        code: 'JOB_NOT_FOUND',
        message: 'Delivery job not found',
        jobId,
      });
    }
    const assignment = plain(
      await this.findLean(this.assignments, {
        companyId: scope.companyId,
        jobId,
        riderId: scope.riderId,
      }),
    );
    const jobRiderId = String(job.assignment?.riderId ?? '').trim();
    if (jobRiderId) {
      if (jobRiderId !== scope.riderId) {
        throw new NotFoundException({
          code: 'JOB_NOT_FOUND',
          message: 'Delivery job not found',
          jobId,
        });
      }
    } else if (!assignment) {
      throw new NotFoundException({
        code: 'JOB_NOT_FOUND',
        message: 'Delivery job not found',
        jobId,
      });
    }
    return { scope, jobId, job };
  }

  /** GET /rider/jobs/:id/chat — masked job chat thread, newest window. */
  async getChatThread(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
  ): Promise<RiderChatThreadDto> {
    const { job } = await this.requireAssignedJob(actor, jobIdInput);
    return {
      messages: listPublicChatMessages(job.chatMessages) as unknown as Array<Record<string, unknown>>,
    };
  }

  /** POST /rider/jobs/:id/chat — send a masked in-app chat message (201). */
  async sendChatMessage(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    dto: RiderChatMessageDto,
    options: RiderCommunicationOptions = {},
  ): Promise<RiderChatMessageDto> {
    const normalized = normalizeRiderChatMessageInput(dto as any);
    if (!normalized.ok) {
      throw new BadRequestException({
        code: normalized.error,
        message:
          normalized.error === 'CHAT_TEXT_REQUIRED'
            ? 'Message text is required'
            : normalized.error === 'CHAT_TEXT_TOO_LONG'
              ? 'Message text must be at most 1000 characters'
              : 'quickReply must be at most 80 characters',
      });
    }
    const { scope, jobId, job } = await this.requireAssignedJob(actor, jobIdInput);
    if (!isJobChatOpen(job.status)) {
      throw new ConflictException({
        code: 'JOB_CHAT_CLOSED',
        message: 'Masked chat is closed for this job status',
        statusCode: 409,
        jobId,
        status: String(job.status ?? ''),
      });
    }
    const now = normalizeNow(options.now);
    const text = String(normalized.text ?? '');
    const quickReply = normalized.quickReply ? String(normalized.quickReply) : undefined;
    const messageId = `msg_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const record = {
      messageId,
      jobId,
      companyId: scope.companyId,
      senderRole: 'rider',
      senderId: scope.riderId,
      text,
      ...(quickReply ? { quickReply } : {}),
      createdAt: now,
    };
    const filter: Record<string, any> = {
      companyId: scope.companyId,
      jobId,
      ...(job.assignment?.riderId ? { 'assignment.riderId': scope.riderId } : {}),
      status: { $in: [...RIDER_CHAT_OPEN_STATUSES] },
    };
    const updated = await this.jobsModel.findOneAndUpdate(
      filter,
      { $push: { chatMessages: { $each: [record], $slice: -RIDER_CHAT_MAX_MESSAGES } } },
      { new: true },
    );
    if (!updated) {
      throw new ConflictException({
        code: 'JOB_CHAT_CLOSED',
        message: 'Masked chat is closed for this job status',
        statusCode: 409,
        jobId,
      });
    }
    const message = toPublicRiderChatMessage(record);
    if (!message) {
      throw new BadRequestException({ code: 'CHAT_MESSAGE_INVALID', message: 'Message could not be saved' });
    }
    await this.writeAudit({
      companyId: scope.companyId,
      actorId: scope.riderId,
      action: 'delivery.rider.chat_message_sent',
      entity: 'delivery.job',
      entityId: jobId,
      after: {
        messageId,
        jobId,
        riderId: scope.riderId,
        senderRole: 'rider',
        textLength: text.length,
        quickReplyPresent: Boolean(quickReply),
      },
    });
    await this.safePublish(jobId, 'chat:message', { ...message });
    return message;
  }

  /**
   * POST /rider/jobs/:id/call-session — create a masked call session (201).
   * The raw customer/rider phone is never read, passed to the provider or
   * returned. Provider selection is explicit via DELIVERY_MASKED_CALL_PROVIDER:
   * default `none` and production selections without a live provider fail
   * closed 503 before any persistence/audit/realtime side effect.
   */
  async createCallSession(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    dto: RiderCallSessionDto,
    options: RiderCommunicationOptions = {},
  ): Promise<RiderCallSessionResultDto> {
    const rawPurpose = (dto as any)?.purpose;
    const purpose: RiderCallPurpose = isRiderCallPurpose(rawPurpose)
      ? (String(rawPurpose).trim() as RiderCallPurpose)
      : 'pickup';
    if (rawPurpose !== undefined && !isRiderCallPurpose(rawPurpose)) {
      throw new BadRequestException({
        code: 'CALL_PURPOSE_INVALID',
        message: `purpose must be one of ${RIDER_CALL_PURPOSES.join(', ')}`,
      });
    }
    const { scope, jobId, job } = await this.requireAssignedJob(actor, jobIdInput);
    if (!isJobChatOpen(job.status)) {
      throw new ConflictException({
        code: 'JOB_CALL_CLOSED',
        message: 'Masked call sessions are closed for this job status',
        statusCode: 409,
        jobId,
        status: String(job.status ?? ''),
      });
    }
    const env = options.env ?? process.env;
    const now = normalizeNow(options.now);
    const ttlSec = resolveMaskedCallSessionTtlSec(env);
    const expiresAt = new Date(now.getTime() + ttlSec * 1000);
    const callSessionId = `call_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    const provider = this.resolveCallProvider(options);
    const relay = await provider.createSession({
      companyId: scope.companyId,
      jobId,
      riderId: scope.riderId,
      purpose,
      ttlSec,
      now,
      callSessionId,
    });
    if (
      !relay ||
      typeof relay.maskedNumber !== 'string' ||
      !relay.maskedNumber.trim() ||
      typeof relay.provider !== 'string' ||
      !relay.provider.trim()
    ) {
      throw maskedCallUnavailable('INVALID_PROVIDER_RESPONSE', {
        provider: provider.name,
        selected: provider.selection,
      });
    }
    const maskedNumber = relay.maskedNumber.trim();
    const providerName = relay.provider.trim();
    const devMode = relay.devMode === true;
    const record = {
      callSessionId,
      jobId,
      companyId: scope.companyId,
      riderId: scope.riderId,
      purpose,
      maskedNumber,
      provider: providerName,
      devMode,
      createdAt: now,
      expiresAt,
    };
    const filter: Record<string, any> = {
      companyId: scope.companyId,
      jobId,
      ...(job.assignment?.riderId ? { 'assignment.riderId': scope.riderId } : {}),
      status: { $in: [...RIDER_CHAT_OPEN_STATUSES] },
    };
    const updated = await this.jobsModel.findOneAndUpdate(
      filter,
      { $push: { callSessions: { $each: [record], $slice: -RIDER_CALL_MAX_SESSIONS } } },
      { new: true },
    );
    if (!updated) {
      throw new ConflictException({
        code: 'JOB_CALL_CLOSED',
        message: 'Masked call sessions are closed for this job status',
        statusCode: 409,
        jobId,
      });
    }
    const expiresAtIso = expiresAt.toISOString();
    await this.writeAudit({
      companyId: scope.companyId,
      actorId: scope.riderId,
      action: 'delivery.rider.call_session_created',
      entity: 'delivery.job',
      entityId: jobId,
      after: {
        callSessionId,
        jobId,
        riderId: scope.riderId,
        purpose,
        provider: providerName,
        devMode,
        expiresAt: expiresAtIso,
      },
    });
    await this.safePublish(jobId, 'call:session_created', {
      callSessionId,
      jobId,
      maskedNumber,
      purpose,
      expiresAt: expiresAtIso,
      provider: providerName,
      devMode,
    });
    return {
      callSessionId,
      maskedNumber,
      expiresAt: expiresAtIso,
      purpose,
      provider: providerName,
      devMode,
    };
  }
}
