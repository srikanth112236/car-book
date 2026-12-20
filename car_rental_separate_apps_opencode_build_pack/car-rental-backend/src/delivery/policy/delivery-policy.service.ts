import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { DeliveryProvidersService } from '../providers/delivery-providers.service';
import {
  generateDeliveryJobOtp,
  hashDeliveryJobOtp,
  normalizeDeliveryJobOtpChannel,
  resolveDeliveryJobOtpMaxAttempts,
  resolveDeliveryJobOtpResendCooldownSec,
  validateDeliveryJobOtpCode,
  verifyDeliveryJobOtpHash,
} from '../jobs/delivery-job-otp';
import {
  EDGE_CASE_POLICY_MATRIX,
  EDGE_CASE_POLICY_PROVISIONAL_NOTE,
  PARCEL_ISSUE_FLAGS,
  SELF_FAIL_REASONS,
  UNREACHABLE_MAX_ATTEMPTS,
  UNREACHABLE_REASONS,
  calculateCancellationFee,
  calculateJobRefundQuote,
  calculateRtoFareBreakdown,
  calculateRtoReturnFare,
  calculateWaitingFee,
  normalizeMoneyAmount,
  normalizeProofIds,
  normalizeUnreachableAttempts,
  resolveRtoOtpTtlSec,
  resolveUnreachableTimerMinutes,
  type EdgeCasePolicyDecision,
  type EdgeCasePolicyEvent,
  type ParcelIssueFlag,
  type SelfFailReason,
  type UnreachableReason,
} from './delivery-edge-case-policy';
import { RtoCase, RtoCaseDocument } from './schemas/rto-case.schema';

type ActorInput = string | Record<string, any> | null | undefined;

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function normalizeActor(actor: ActorInput, fallbackType: string): PolicyActor {
  if (actor === undefined || actor === null || actor === '') return { type: fallbackType };
  if (typeof actor === 'string') {
    const type = actor.trim();
    return { type: type || fallbackType };
  }
  if (typeof actor !== 'object' || Array.isArray(actor)) return { type: fallbackType };
  const { type: _type, ...rest } = actor as any;
  const type = String((actor as any).type || (actor as any).role || fallbackType).trim();
  return { ...rest, type: type || fallbackType };
}

function actorIdOf(actor: ActorInput): string | undefined {
  if (!actor || typeof actor !== 'object' || Array.isArray(actor)) return undefined;
  const raw = (actor as any).id ?? (actor as any).sub ?? (actor as any)._id ?? (actor as any).userId;
  if (raw === undefined || raw === null) return undefined;
  const value = String(raw).trim();
  return value || undefined;
}

export interface WaiverRecord {
  type: string;
  reason: string;
  event: string;
  waivedAmount?: number;
  chargedAmount?: number;
  fullRefundEligible?: boolean;
  riderZeroPenalty?: boolean;
  appliedAt?: string;
  adminId?: string;
  provisional?: boolean;
  note?: string;
}

export interface PolicyActor {
  type: string;
  id?: string;
  role?: string;
  [key: string]: any;
}

export interface NoRiderInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  reason?: string;
  note?: string;
  now?: Date;
}

export interface ResolveNoRiderInput {
  jobId: string;
  companyId?: string;
  action: 'retry' | 'cancel' | 'refund';
  actor?: ActorInput;
  reason?: string;
  note?: string;
  now?: Date;
}

export interface StartUnreachableTimerInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  reason: UnreachableReason;
  attempts: Array<Record<string, any>>;
  stopId?: string;
  note?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  requireAssignment?: boolean;
}

export interface ExpireUnreachableTimerInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  force?: boolean;
  note?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  requireAssignment?: boolean;
}

export interface AppendUnreachableAttemptsInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  attempts: Array<Record<string, any>>;
  note?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  requireAssignment?: boolean;
}

export interface CompleteRtoInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  photoIds: string[];
  returnOtp?: string;
  signatureId?: string;
  note?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  requireAssignment?: boolean;
}

export interface StartRiderRtoInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  reason: string;
  note?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  requireAssignment?: boolean;
}

export interface ResendRtoOtpInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  channel?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  requireAssignment?: boolean;
}

export interface RiderRtoStartRecordInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  reason: string;
  proofRefs?: string[];
  note?: string;
  waiveReturnFare?: boolean;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RiderRtoCompletionInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  rtoId?: string;
  proofRefs: string[];
  note?: string;
  returnOtpVerified?: boolean;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface VerifyRtoReturnOtpInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  otp?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface FlagParcelIssueInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  flag: ParcelIssueFlag;
  photoIds: string[];
  note?: string;
  now?: Date;
}

export interface ReportSelfFailInput {
  jobId: string;
  companyId?: string;
  actor?: ActorInput;
  reason: SelfFailReason;
  photoIds?: string[];
  note?: string;
  autoRedispatch?: boolean;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface AdminOverrideInput {
  jobId: string;
  companyId?: string;
  admin: { id: string; role?: string; permissions?: string[]; isTenantAdmin?: boolean; [key: string]: any };
  action:
    | 'waive_fee'
    | 'override_fee'
    | 'force_no_show'
    | 'force_rto_in_progress'
    | 'force_rto_completed'
    | 'cancel_job'
    | 'reinstate_search';
  reason: string;
  note?: string;
  amount?: number;
  feeWaived?: boolean;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface PolicyActionOutcome {
  jobId: string;
  companyId: string;
  status: string;
  event: string;
  action: string;
  auditAction: string;
  decision?: EdgeCasePolicyDecision;
  waiver?: WaiverRecord | null;
  waivers?: WaiverRecord[];
  rtoId?: string;
  rtoStatus?: string;
  returnFare?: number;
  noShowFee?: number;
  fee?: Record<string, any> | null;
  customerOptions?: Array<Record<string, any>>;
  supportAlert?: boolean;
  customerCancellationFee?: number;
  fullRefundEligible?: boolean;
  riderPenalty?: string;
  proofRefs?: string[];
  stage?: string;
  redispatch?: boolean;
  deadlineAt?: string;
  timerMinutes?: number;
  attempts?: Array<Record<string, any>>;
  beforeStatus?: string;
  afterStatus?: string;
  adminId?: string;
  reason?: string;
  [key: string]: any;
}

/**
 * Delivery edge-case policy engine (Chunk 2.8).
 *
 * Applies the pure policy matrix to persisted jobs:
 *  - no-rider handling + customer wait/reschedule/cancel/refund choices;
 *  - wrong-address/customer-unreachable timer (masked attempts, countdown,
 *    no-show before pickup, RTO after pickup);
 *  - oversized/prohibited/unsafe parcel flags with photo proof (zero-penalty
 *    rider + support review);
 *  - rider self-fail (before pickup -> cancelled_by_rider + auto re-dispatch;
 *    after pickup -> RTO with waived return fare);
 *  - RTO completion skeleton with proof;
 *  - waiver rules and audited admin overrides.
 *
 * Every status change goes through DeliveryJobStateMachineService.transitionJob
 * (optimistic version, append-only event + outbox + transition audit), and
 * every policy decision writes a `delivery.policy.*` audit entry. RTO/no-show
 * cases are persisted in the manifest `rtocases` collection.
 */
@Injectable()
export class DeliveryEdgeCasePolicyService {
  private readonly logger = new Logger(DeliveryEdgeCasePolicyService.name);

  constructor(
    private readonly jobs: DeliveryJobStateMachineService,
    @InjectModel(RtoCase.name) private readonly rtoCases: Model<RtoCaseDocument>,
    private readonly audit: AuditLogService,
    @Optional() private readonly providers?: DeliveryProvidersService,
  ) {}

  private async loadJob(jobId: string, companyId?: string): Promise<any> {
    const id = String(jobId || '').trim();
    if (!id) throw new BadRequestException('jobId is required');
    return this.jobs.getJob(id, companyId);
  }

  private async writeAudit(entry: {
    companyId: string;
    actorId?: string;
    action: string;
    entity: string;
    entityId: string;
    before?: any;
    after?: any;
  }): Promise<void> {
    await this.audit.write(entry);
  }

  private assertRiderAssignment(job: any, actor: PolicyActor, required?: boolean): void {
    if (!required) return;
    if (actor.type !== 'rider' || !actor.id) {
      throw new ForbiddenException({
        code: 'RIDER_NOT_ASSIGNED',
        message: 'Rider identity is required for this action',
      });
    }
    if (String(job?.assignment?.riderId ?? '') !== String(actor.id)) {
      throw new ForbiddenException({
        code: 'RIDER_NOT_ASSIGNED',
        message: 'This job is not assigned to the authenticated rider',
        jobId: job?.jobId,
      });
    }
  }

  private rtoRecipientPhone(job: any): string | undefined {
    const stops = Array.isArray(job?.stops) ? job.stops : [];
    const dropStop = stops.find((entry: any) => String(entry?.type) === 'drop');
    const candidates = [
      job?.drop?.contactPhone,
      job?.drop?.phone,
      job?.drop?.contact?.phone,
      dropStop?.contact?.phone,
      job?.customerContact?.phone,
    ];
    for (const candidate of candidates) {
      const digits = String(candidate ?? '').replace(/\D/g, '');
      const ten = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
      if (/^[6-9]\d{9}$/.test(ten)) return ten;
    }
    return undefined;
  }

  private async issueRtoReturnOtp(
    job: any,
    env: NodeJS.ProcessEnv,
    now: Date,
    channelInput?: string,
  ): Promise<Record<string, any>> {
    const code = generateDeliveryJobOtp(env);
    const hash = hashDeliveryJobOtp(
      {
        companyId: String(job.companyId),
        jobId: String(job.jobId),
        stage: 'rto' as any,
        otp: code,
      },
      env,
    );
    const expiresAt = new Date(now.getTime() + resolveRtoOtpTtlSec(env) * 1000);
    const channel = normalizeDeliveryJobOtpChannel(channelInput ?? 'sms', 'sms');
    let sent = false;
    const phone = this.rtoRecipientPhone(job);
    if (this.providers?.otp && phone) {
      try {
        const result = await this.providers.otp.sendOtp({
          phone,
          code,
          channel,
          purpose: 'rto_return',
        });
        sent = result?.delivered !== false;
      } catch (error: any) {
        if (channelInput !== undefined) {
          throw new ServiceUnavailableException({
            code: 'RTO_OTP_DELIVERY_FAILED',
            message: 'RTO return OTP delivery provider is unavailable',
            jobId: String(job.jobId),
          });
        }
        this.logger.warn(`RTO return OTP delivery failed: ${error?.message || error}`);
      }
    }
    return {
      returnOtpHash: hash,
      returnOtpExpiresAt: expiresAt,
      returnOtpAttempts: 0,
      ...(sent ? { returnOtpSentAt: now, returnOtpChannel: channel } : {}),
      returnOtpRequired: true,
    };
  }

  private isoDate(value: unknown): string | undefined {
    if (!value) return undefined;
    const date = value instanceof Date ? value : new Date(String(value));
    return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
  }

  private toRtoCaseDto(row: any): Record<string, any> {
    const source = plain(row) ?? {};
    const iso = (v: unknown) => this.isoDate(v);
    return {
      rtoId: String(source.rtoId ?? ''),
      jobId: String(source.jobId ?? ''),
      ...(source.companyId ? { companyId: String(source.companyId) } : {}),
      ...(source.stopId ? { stopId: String(source.stopId) } : {}),
      reason: String(source.reason ?? 'customer_unreachable'),
      stage: String(source.stage ?? 'pickup'),
      status: String(source.status ?? 'timer_running'),
      ...(iso(source.timerStartedAt) ? { timerStartedAt: iso(source.timerStartedAt) } : {}),
      ...(iso(source.timerDeadlineAt) ? { timerDeadlineAt: iso(source.timerDeadlineAt) } : {}),
      attempts: Array.isArray(source.attempts) ? source.attempts : [],
      returnFare: Number(source.returnFare ?? 0),
      noShowFee: Number(source.noShowFee ?? 0),
      waitingFee: Number(source.waitingFee ?? 0),
      waiver: source.waiver && typeof source.waiver === 'object' ? source.waiver : {},
      proofRefs: Array.isArray(source.proofRefs) ? source.proofRefs : [],
      feeBreakdown: source.feeBreakdown && typeof source.feeBreakdown === 'object' ? source.feeBreakdown : {},
      refundQuote: source.refundQuote && typeof source.refundQuote === 'object' ? source.refundQuote : {},
      returnOtpRequired: source.returnOtpRequired === true,
      returnOtpAttempts: Number(source.returnOtpAttempts ?? 0),
      ...(iso(source.returnOtpExpiresAt) ? { returnOtpExpiresAt: iso(source.returnOtpExpiresAt) } : {}),
      ...(iso(source.returnOtpSentAt) ? { returnOtpSentAt: iso(source.returnOtpSentAt) } : {}),
      ...(iso(source.returnOtpConsumedAt) ? { returnOtpConsumedAt: iso(source.returnOtpConsumedAt) } : {}),
      ...(source.returnOtpChannel ? { returnOtpChannel: String(source.returnOtpChannel) } : {}),
      ...(source.notes ? { notes: String(source.notes) } : {}),
      ...(iso(source.resolvedAt) ? { resolvedAt: iso(source.resolvedAt) } : {}),
      ...(iso(source.completedAt) ? { completedAt: iso(source.completedAt) } : {}),
      ...(source.overriddenBy ? { overriddenBy: String(source.overriddenBy) } : {}),
      ...(source.overrideReason ? { overrideReason: String(source.overrideReason) } : {}),
      timeline: Array.isArray(source.timeline) ? source.timeline : [],
      ...(iso(source.createdAt) ? { createdAt: iso(source.createdAt) } : {}),
      ...(iso(source.updatedAt) ? { updatedAt: iso(source.updatedAt) } : {}),
    };
  }

  private waitingMinutesSince(startedAt: unknown, now: Date, fallbackMinutes: number): number {
    const start = startedAt ? new Date(String(startedAt)) : null;
    if (start && Number.isFinite(start.getTime())) {
      return Math.max(1, Math.ceil((now.getTime() - start.getTime()) / 60_000));
    }
    return Math.max(1, Math.ceil(Number(fallbackMinutes) || 1));
  }

  private refundStageFor(job: any, rtoCase: any): 'after_assign_before_pickup' | 'after_pickup' {
    const status = String(job?.status ?? '');
    const caseStatus = String(rtoCase?.status ?? '');
    if (caseStatus === 'no_show' || status === 'failed' || status === 'cancelled_by_customer') {
      return 'after_assign_before_pickup';
    }
    if (caseStatus === 'rto_in_progress' || caseStatus === 'rto_completed' || status === 'rto_in_progress' || status === 'rto_completed') {
      return 'after_pickup';
    }
    if (String(rtoCase?.stage ?? job?.edgeCase?.rto?.stage ?? '') === 'drop') return 'after_pickup';
    return 'after_assign_before_pickup';
  }

  private async verifyRtoReturnOtp(input: {
    job: any;
    rtoCase: any;
    otp: unknown;
    env: NodeJS.ProcessEnv;
    now: Date;
    actorId?: string;
  }): Promise<{ otpVerified: true; returnOtpConsumedAt: Date }> {
    const { job, rtoCase, env, now, actorId } = input;
    if (input.otp === undefined || input.otp === null || String(input.otp).trim() === '') {
      throw new BadRequestException({
        code: 'RTO_OTP_REQUIRED',
        message: 'returnOtp is required to complete RTO',
        jobId: job.jobId,
      });
    }
    const otp = validateDeliveryJobOtpCode(input.otp);
    const companyId = String(job.companyId);
    const jobId = String(job.jobId);
    if (rtoCase?.returnOtpConsumedAt) {
      throw new ConflictException({
        code: 'RTO_OTP_ALREADY_USED',
        message: 'Return OTP has already been used',
        jobId,
      });
    }
    if (!rtoCase?.returnOtpHash) {
      throw new ConflictException({
        code: 'RTO_OTP_NOT_ISSUED',
        message: 'No return OTP is stored for this RTO case',
        jobId,
      });
    }
    const expiresAt = rtoCase.returnOtpExpiresAt ? new Date(rtoCase.returnOtpExpiresAt) : null;
    if (!expiresAt || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestException({
        code: 'RTO_OTP_EXPIRED',
        message: 'Return OTP has expired',
        jobId,
      });
    }
    const maxAttempts = resolveDeliveryJobOtpMaxAttempts(env);
    const attempts = Number(rtoCase.returnOtpAttempts ?? 0);
    if (Number.isFinite(attempts) && attempts >= maxAttempts) {
      throw new HttpException(
        {
          code: 'RTO_OTP_ATTEMPTS_EXCEEDED',
          message: 'Maximum RTO return OTP attempts exceeded',
          jobId,
          maxAttempts,
        },
        429,
      );
    }
    const valid = verifyDeliveryJobOtpHash(
      { companyId, jobId, stage: 'rto' as any, otp },
      String(rtoCase.returnOtpHash),
      env,
    );
    if (valid) return { otpVerified: true, returnOtpConsumedAt: now };
    const nextAttempts = (Number.isFinite(attempts) ? attempts : 0) + 1;
    try {
      await this.rtoCases.updateOne(
        { companyId, rtoId: rtoCase.rtoId },
        { $inc: { returnOtpAttempts: 1 }, $set: { updatedAt: now } },
      );
    } catch {
      /* attempt increment best-effort; rejection still applies */
    }
    await this.writeAudit({
      companyId,
      ...(actorId ? { actorId } : {}),
      action: 'delivery.policy.rto_otp_failed',
      entity: 'delivery.rtoCase',
      entityId: String(rtoCase.rtoId),
      after: { stage: 'rto', attempts: nextAttempts, maxAttempts },
    });
    if (nextAttempts >= maxAttempts) {
      throw new HttpException(
        {
          code: 'RTO_OTP_ATTEMPTS_EXCEEDED',
          message: 'Maximum RTO return OTP attempts exceeded',
          jobId,
          maxAttempts,
        },
        429,
      );
    }
    throw new UnauthorizedException({
      code: 'RTO_OTP_INVALID',
      message: 'Invalid return OTP for RTO completion',
      jobId,
      remainingAttempts: maxAttempts - nextAttempts,
    });
  }

  private async findRtoCase(job: any): Promise<any> {
    const edgeId = job?.edgeCase?.rto?.rtoId ?? job?.edgeCase?.unreachable?.rtoId;
    if (edgeId) {
      const byId: any = await this.rtoCases.findOne({ rtoId: edgeId, companyId: job.companyId }).lean();
      if (byId) return byId;
    }
    const byJob: any = await this.rtoCases.findOne({ jobId: job.jobId, companyId: job.companyId }).lean();
    return byJob ?? null;
  }

  private async saveRtoCase(input: {
    existing?: any;
    rtoId: string;
    companyId: string;
    job: any;
    fields: Record<string, any>;
    timelineEntry?: Record<string, any>;
    now: Date;
  }): Promise<any> {
    const { existing, rtoId, companyId, job, fields, timelineEntry, now } = input;
    if (existing) {
      const update: any = { $set: { ...fields, updatedAt: now } };
      if (timelineEntry) update.$push = { timeline: timelineEntry };
      await this.rtoCases.updateOne({ rtoId, companyId }, update);
      return { ...existing, ...fields, ...(timelineEntry ? { timeline: [...(existing.timeline ?? []), timelineEntry] } : {}) };
    }
    const stage = fields.stage ?? 'pickup';
    const doc: Record<string, any> = {
      rtoId,
      companyId,
      jobId: job.jobId,
      stopId: fields.stopId ?? `stop_${job.jobId}_${stage === 'drop' ? 'drop' : 'pickup'}`,
      reason: fields.reason ?? 'customer_unreachable',
      stage,
      status: fields.status ?? 'timer_running',
      timerStartedAt: fields.timerStartedAt ?? now,
      timerDeadlineAt: fields.timerDeadlineAt ?? now,
      attempts: fields.attempts ?? [],
      returnFare: fields.returnFare ?? 0,
      noShowFee: fields.noShowFee ?? 0,
      waitingFee: fields.waitingFee ?? 0,
      waiver: fields.waiver ?? {},
      proofRefs: fields.proofRefs ?? [],
      feeBreakdown: fields.feeBreakdown ?? {},
      refundQuote: fields.refundQuote ?? {},
      returnOtpRequired: fields.returnOtpRequired === true,
      returnOtpAttempts: fields.returnOtpAttempts ?? 0,
      ...(fields.returnOtpHash !== undefined ? { returnOtpHash: fields.returnOtpHash } : {}),
      ...(fields.returnOtpExpiresAt !== undefined ? { returnOtpExpiresAt: fields.returnOtpExpiresAt } : {}),
      ...(fields.returnOtpSentAt !== undefined ? { returnOtpSentAt: fields.returnOtpSentAt } : {}),
      ...(fields.returnOtpConsumedAt !== undefined ? { returnOtpConsumedAt: fields.returnOtpConsumedAt } : {}),
      ...(fields.returnOtpChannel !== undefined ? { returnOtpChannel: fields.returnOtpChannel } : {}),
      ...(fields.notes !== undefined ? { notes: fields.notes } : {}),
      ...(fields.resolvedAt !== undefined ? { resolvedAt: fields.resolvedAt } : {}),
      ...(fields.completedAt !== undefined ? { completedAt: fields.completedAt } : {}),
      ...(fields.overriddenBy !== undefined ? { overriddenBy: fields.overriddenBy } : {}),
      ...(fields.overrideReason !== undefined ? { overrideReason: fields.overrideReason } : {}),
      timeline: [...(timelineEntry ? [timelineEntry] : [])],
    };
    try {
      const created = await this.rtoCases.create(doc);
      return plain(created);
    } catch (err: any) {
      if (err?.code === 11000) {
        const raced: any = await this.rtoCases.findOne({ rtoId }).lean();
        if (raced) return raced;
      }
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // 1. No rider available
  // -------------------------------------------------------------------------

  async handleNoRider(input: NoRiderInput): Promise<PolicyActionOutcome> {
    const now = input.now instanceof Date ? input.now : new Date();
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    if (job.status !== 'searching_rider') {
      throw new ConflictException({
        code: 'NO_RIDER_NOT_APPLICABLE',
        message: `No-rider handling requires job status searching_rider (current ${job.status})`,
      });
    }
    const decision = EDGE_CASE_POLICY_MATRIX.no_rider_available;
    const feeCalc = calculateCancellationFee(job.pricingSnapshot, 'after_assign_before_pickup');
    const waiver: WaiverRecord = {
      type: 'cancellation_fee',
      reason: 'no_rider_available',
      event: 'no_rider_available',
      waivedAmount: feeCalc.fee,
      chargedAmount: 0,
      fullRefundEligible: true,
      appliedAt: now.toISOString(),
      provisional: true,
    };
    const customerOptions = [
      { action: 'wait', label: 'Keep searching for a rider', refundEligible: false, cancellationFee: 0 },
      { action: 'reschedule', label: 'Reschedule the pickup', refundEligible: false, cancellationFee: 0 },
      {
        action: 'cancel',
        label: 'Cancel the booking',
        refundEligible: true,
        cancellationFee: 0,
        waiverReason: 'no_rider_available',
      },
      {
        action: 'refund',
        label: 'Full refund',
        refundEligible: true,
        cancellationFee: 0,
        waiverReason: 'no_rider_available',
      },
    ];
    const prevEdge = job.edgeCase ?? {};
    const edgeCase = {
      ...prevEdge,
      noRider: {
        active: true,
        reason: input.reason ?? 'all_waves_exhausted',
        at: now.toISOString(),
        wavesExhausted: true,
        supportAlert: true,
        options: customerOptions,
        cancellationFee: 0,
        waiver,
      },
      waivers: [...(Array.isArray(prevEdge.waivers) ? prevEdge.waivers : []), waiver],
    };
    const actor = normalizeActor(input.actor, 'system');
    const reason = String(input.reason || 'all_waves_exhausted').trim() || 'all_waves_exhausted';
    const updated = await this.jobs.transitionJob({
      jobId: job.jobId,
      companyId,
      from: 'searching_rider',
      to: 'no_rider_found',
      actor,
      reason: `NO_RIDER_AVAILABLE:${reason}`,
      note: input.note,
      patch: { edgeCase },
      now,
    });
    await this.writeAudit({
      companyId,
      ...(actorIdOf(actor) ? { actorId: actorIdOf(actor) } : {}),
      action: 'delivery.policy.no_rider',
      entity: 'delivery.job',
      entityId: job.jobId,
      before: { status: job.status },
      after: {
        status: updated.status,
        reason,
        supportAlert: true,
        customerOptions,
        cancellationFee: 0,
        feeBreakdown: feeCalc,
        waiver,
      },
    });
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: 'no_rider_available',
      action: 'no_rider_found',
      auditAction: 'delivery.policy.no_rider',
      decision,
      customerOptions,
      supportAlert: true,
      customerCancellationFee: 0,
      fullRefundEligible: true,
      waiver,
      waivers: [waiver],
      fee: { ...feeCalc, chargedAmount: 0, waivedAmount: feeCalc.fee },
    };
  }

  async resolveNoRider(input: ResolveNoRiderInput): Promise<PolicyActionOutcome> {
    const now = input.now instanceof Date ? input.now : new Date();
    const action = String(input.action || '').trim();
    if (!['retry', 'cancel', 'refund'].includes(action)) {
      throw new BadRequestException("action must be one of retry, cancel, refund");
    }
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    if (job.status !== 'no_rider_found') {
      throw new ConflictException({
        code: 'NO_RIDER_NOT_APPLICABLE',
        message: `No-rider resolution requires job status no_rider_found (current ${job.status})`,
      });
    }
    const prevEdge = job.edgeCase ?? {};
    const prevNoRider = prevEdge.noRider ?? {};
    const actor = normalizeActor(input.actor, action === 'retry' ? 'customer' : 'system');
    const feeCalc = calculateCancellationFee(job.pricingSnapshot, 'after_assign_before_pickup');
    const baseEdge = {
      ...prevEdge,
      noRider: {
        ...prevNoRider,
        active: false,
        resolvedAt: now.toISOString(),
        resolution: action,
        ...(input.note ? { resolutionNote: String(input.note).slice(0, 500) } : {}),
      },
    };

    if (action === 'retry') {
      const updated = await this.jobs.transitionJob({
        jobId: job.jobId,
        companyId,
        from: 'no_rider_found',
        to: 'searching_rider',
        actor,
        reason: 'CUSTOMER_RETRY_WAVE',
        note: input.note,
        patch: { edgeCase: baseEdge },
        now,
      });
      await this.writeAudit({
        companyId,
        ...(actorIdOf(actor) ? { actorId: actorIdOf(actor) } : {}),
        action: 'delivery.policy.no_rider_resolved',
        entity: 'delivery.job',
        entityId: job.jobId,
        before: { status: job.status },
        after: { action: 'retry', status: updated.status, cancellationFee: 0 },
      });
      return {
        jobId: job.jobId,
        companyId,
        status: updated.status,
        event: 'no_rider_resolved',
        action: 'retry',
        auditAction: 'delivery.policy.no_rider_resolved',
        decision: EDGE_CASE_POLICY_MATRIX.no_rider_available,
        customerCancellationFee: 0,
      };
    }

    const waiver: WaiverRecord = {
      type: action === 'refund' ? 'full_refund' : 'cancellation_fee',
      reason: 'no_rider_available',
      event: 'no_rider_resolved',
      waivedAmount: feeCalc.fee,
      chargedAmount: 0,
      fullRefundEligible: true,
      appliedAt: now.toISOString(),
      provisional: true,
    };
    const edgeCase = {
      ...baseEdge,
      waivers: [...(Array.isArray(prevEdge.waivers) ? prevEdge.waivers : []), waiver],
    };
    const target = action === 'refund' ? 'refunded' : 'cancelled_by_customer';
    const updated = await this.jobs.transitionJob({
      jobId: job.jobId,
      companyId,
      from: 'no_rider_found',
      to: target,
      actor,
      reason: action === 'refund' ? 'NO_RIDER_AVAILABLE_REFUND' : 'NO_RIDER_AVAILABLE_CUSTOMER_CANCEL',
      note: input.note,
      patch: { edgeCase },
      now,
    });
    await this.writeAudit({
      companyId,
      ...(actorIdOf(actor) ? { actorId: actorIdOf(actor) } : {}),
      action: 'delivery.policy.no_rider_resolved',
      entity: 'delivery.job',
      entityId: job.jobId,
      before: { status: job.status },
      after: {
        action,
        status: updated.status,
        cancellationFee: 0,
        fullRefundEligible: true,
        feeBreakdown: feeCalc,
        waiver,
      },
    });
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: 'no_rider_resolved',
      action,
      auditAction: 'delivery.policy.no_rider_resolved',
      decision: EDGE_CASE_POLICY_MATRIX.no_rider_available,
      customerCancellationFee: 0,
      fullRefundEligible: true,
      waiver,
      waivers: [waiver],
    };
  }

  // -------------------------------------------------------------------------
  // 2. Wrong address / customer unreachable timer
  // -------------------------------------------------------------------------

  async startUnreachableTimer(input: StartUnreachableTimerInput): Promise<PolicyActionOutcome> {
    const env = input.env ?? process.env;
    const now = input.now instanceof Date ? input.now : new Date();
    const reason = String(input.reason || '').trim() as UnreachableReason;
    if (!(UNREACHABLE_REASONS as readonly string[]).includes(reason)) {
      throw new BadRequestException(`reason must be one of ${UNREACHABLE_REASONS.join(', ')}`);
    }
    const attempts = normalizeUnreachableAttempts(input.attempts, now);
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    const actor = normalizeActor(input.actor, 'rider');
    this.assertRiderAssignment(job, actor, input.requireAssignment);
    const actorId = actorIdOf(actor);
    if (!['arrived_pickup', 'arrived_drop'].includes(job.status)) {
      throw new ConflictException({
        code: 'TIMER_NOT_ALLOWED_FOR_STATUS',
        message: `Unreachable timer can only start at arrived_pickup or arrived_drop (current ${job.status})`,
      });
    }
    const prevEdge = job.edgeCase ?? {};
    if (prevEdge.unreachable?.active) {
      throw new ConflictException({
        code: 'UNREACHABLE_TIMER_ALREADY_ACTIVE',
        message: 'An unreachable timer is already active for this job',
      });
    }
    const stage = job.status === 'arrived_pickup' ? 'pickup' : 'drop';
    const timerMinutes = resolveUnreachableTimerMinutes(env);
    const deadlineAt = new Date(now.getTime() + timerMinutes * 60_000);
    const stopId = input.stopId ? String(input.stopId) : `stop_${job.jobId}_${stage}`;
    const rtoId = `rto_${job.jobId}_${now.getTime().toString(36)}`;
    const returnFareCalc = calculateRtoReturnFare(job.pricingSnapshot, env);
    const noShowFeeCalc = calculateCancellationFee(job.pricingSnapshot, 'after_assign_before_pickup');
    const waitingPreview = calculateWaitingFee({
      pricingSnapshot: job.pricingSnapshot,
      waitingMinutes: timerMinutes,
      stage,
      env,
    });
    const timelineEntry = {
      at: now.toISOString(),
      action: 'timer_started',
      stage,
      actor,
      attemptsCount: attempts.length,
      deadlineAt: deadlineAt.toISOString(),
    };
    const rtoCase = await this.saveRtoCase({
      rtoId,
      companyId,
      job,
      now,
      timelineEntry,
      fields: {
        stopId,
        reason,
        stage,
        status: 'timer_running',
        timerStartedAt: now,
        timerDeadlineAt: deadlineAt,
        attempts,
        returnFare: stage === 'drop' ? returnFareCalc.returnFare : 0,
        noShowFee: stage === 'pickup' ? noShowFeeCalc.fee : 0,
        waiver: {},
        proofRefs: [],
        feeBreakdown: {
          returnFare: returnFareCalc,
          noShowFee: noShowFeeCalc,
          waitingFeePreview: waitingPreview,
          provisional: true,
          note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
        },
        ...(input.note ? { notes: String(input.note).slice(0, 500) } : {}),
      },
    });
    const edgeCase = {
      ...prevEdge,
      unreachable: {
        active: true,
        stage,
        reason,
        stopId,
        rtoId,
        timerStartedAt: now.toISOString(),
        deadlineAt: deadlineAt.toISOString(),
        timerMinutes,
        attempts,
        ...(input.note ? { note: String(input.note).slice(0, 500) } : {}),
      },
    };
    const updated = await this.jobs.updateEdgeCase({ jobId: job.jobId, companyId, edgeCase, now });
    await this.writeAudit({
      companyId,
      ...(actorId ? { actorId } : {}),
      action: 'delivery.policy.unreachable_timer_started',
      entity: 'delivery.job',
      entityId: job.jobId,
      before: { status: job.status, edgeCase: { unreachable: prevEdge.unreachable ?? null } },
      after: {
        status: updated.status,
        event: 'unreachable_timer_started',
        stage,
        reason,
        rtoId,
        stopId,
        timerMinutes,
        deadlineAt: deadlineAt.toISOString(),
        attemptsCount: attempts.length,
        projectedFee: stage === 'pickup' ? noShowFeeCalc : returnFareCalc,
        provisional: true,
        rtoStatus: rtoCase?.status ?? 'timer_running',
      },
    });
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: 'unreachable_timer_started',
      action: 'timer_started',
      auditAction: 'delivery.policy.unreachable_timer_started',
      decision:
        stage === 'pickup'
          ? EDGE_CASE_POLICY_MATRIX.customer_unreachable_pickup
          : EDGE_CASE_POLICY_MATRIX.customer_unreachable_drop,
      rtoId,
      rtoStatus: rtoCase?.status ?? 'timer_running',
      stage,
      startedAt: now.toISOString(),
      deadlineAt: deadlineAt.toISOString(),
      timerMinutes,
      attempts,
      waitingFeePreview: waitingPreview,
      fee:
        stage === 'pickup'
          ? { ...noShowFeeCalc, chargedAmount: noShowFeeCalc.fee, waivedAmount: 0 }
          : { ...returnFareCalc, chargedAmount: returnFareCalc.returnFare, waivedAmount: 0 },
    };
  }

  async expireUnreachableTimer(input: ExpireUnreachableTimerInput): Promise<PolicyActionOutcome> {
    const env = input.env ?? process.env;
    const now = input.now instanceof Date ? input.now : new Date();
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    const prevEdge = job.edgeCase ?? {};
    const unreachable = prevEdge.unreachable;
    if (!unreachable || unreachable.active !== true) {
      throw new ConflictException({
        code: 'NO_ACTIVE_UNREACHABLE_TIMER',
        message: 'No active unreachable timer exists for this job',
      });
    }
    const deadlineMs = new Date(unreachable.deadlineAt).getTime();
    if (!input.force && Number.isFinite(deadlineMs) && now.getTime() < deadlineMs) {
      throw new ConflictException({
        code: 'UNREACHABLE_TIMER_NOT_EXPIRED',
        message: `Unreachable timer has not expired yet (deadline ${unreachable.deadlineAt})`,
        deadlineAt: unreachable.deadlineAt,
        remainingMs: deadlineMs - now.getTime(),
      });
    }
    const stage: 'pickup' | 'drop' = unreachable.stage === 'drop' ? 'drop' : 'pickup';
    const expectedStatus = stage === 'pickup' ? 'arrived_pickup' : 'arrived_drop';
    if (job.status !== expectedStatus) {
      throw new ConflictException({
        code: 'JOB_STATUS_CHANGED',
        message: `Timer stage ${stage} requires job status ${expectedStatus} (current ${job.status})`,
      });
    }
    const actor = normalizeActor(input.actor, 'system');
    this.assertRiderAssignment(job, actor, input.requireAssignment);
    const actorId = actorIdOf(actor);
    const rtoId = String(unreachable.rtoId || `rto_${job.jobId}_${now.getTime().toString(36)}`);
    const existingRto = await this.findRtoCase(job);

    if (stage === 'pickup') {
      const decision = EDGE_CASE_POLICY_MATRIX.customer_unreachable_pickup;
      const feeCalc = calculateCancellationFee(job.pricingSnapshot, 'after_assign_before_pickup');
      const noShowFee = feeCalc.fee;
      const waitingCalc = calculateWaitingFee({
        pricingSnapshot: job.pricingSnapshot,
        waitingMinutes: this.waitingMinutesSince(unreachable.timerStartedAt, now, unreachable.timerMinutes ?? 10),
        stage: 'pickup',
        env,
      });
      const waitingFee = waitingCalc.waitingFee;
      const refundQuote = calculateJobRefundQuote({
        pricingSnapshot: job.pricingSnapshot,
        stage: 'after_assign_before_pickup',
        cancellationFee: noShowFee,
        waitingFee,
      });
      const timelineEntry = {
        at: now.toISOString(),
        action: 'no_show_confirmed',
        stage: 'pickup',
        actor,
        noShowFee,
        waitingFee,
        attemptsCount: (unreachable.attempts ?? []).length,
      };
      await this.saveRtoCase({
        ...(existingRto ? { existing: existingRto } : {}),
        rtoId,
        companyId,
        job,
        now,
        timelineEntry,
        fields: {
          stopId: unreachable.stopId,
          reason: unreachable.reason ?? 'customer_unreachable',
          stage: 'pickup',
          status: 'no_show',
          timerStartedAt: unreachable.timerStartedAt ? new Date(unreachable.timerStartedAt) : now,
          timerDeadlineAt: unreachable.deadlineAt ? new Date(unreachable.deadlineAt) : now,
          attempts: unreachable.attempts ?? [],
          returnFare: 0,
          noShowFee,
          waitingFee,
          proofRefs: [],
          refundQuote,
          feeBreakdown: {
            noShowFee: feeCalc,
            waitingFee: waitingCalc,
            refundQuote,
            provisional: true,
            note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
          },
          resolvedAt: now,
        },
      });
      const edgeCase = {
        ...prevEdge,
        unreachable: {
          ...unreachable,
          active: false,
          outcome: 'no_show',
          resolvedAt: now.toISOString(),
          noShowFee,
          waitingFee,
        },
        rto: {
          rtoId,
          stage: 'pickup',
          status: 'no_show',
          reason: unreachable.reason ?? 'customer_unreachable',
          startedAt: unreachable.timerStartedAt,
          resolvedAt: now.toISOString(),
          returnFare: 0,
          noShowFee,
          waitingFee,
          refundQuote,
          waiver: null,
        },
      };
      const updated = await this.jobs.transitionJob({
        jobId: job.jobId,
        companyId,
        from: 'arrived_pickup',
        to: 'failed',
        actor,
        reason: 'CUSTOMER_UNREACHABLE_NO_SHOW',
        note: input.note,
        patch: { edgeCase },
        now,
      });
      await this.writeAudit({
        companyId,
        ...(actorId ? { actorId } : {}),
        action: 'delivery.policy.unreachable_expired',
        entity: 'delivery.job',
        entityId: job.jobId,
        before: { status: job.status },
        after: {
          status: updated.status,
          outcome: 'no_show',
          stage: 'pickup',
          rtoId,
          noShowFee,
          waitingFee,
          totalCharged: refundQuote.totalCharged,
          feeBreakdown: {
            noShowFee: feeCalc,
            waitingFee: waitingCalc,
            refundQuote,
            provisional: true,
            note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
          },
          refundQuote,
          provisional: true,
          waiver: null,
          attemptsCount: (unreachable.attempts ?? []).length,
        },
      });
      return {
        jobId: job.jobId,
        companyId,
        status: updated.status,
        event: 'customer_unreachable_pickup',
        action: 'no_show',
        auditAction: 'delivery.policy.unreachable_expired',
        decision,
        rtoId,
        rtoStatus: 'no_show',
        stage: 'pickup',
        noShowFee,
        waitingFee,
        returnFare: 0,
        refundQuote,
        fee: { ...feeCalc, chargedAmount: refundQuote.totalCharged, waivedAmount: 0, waitingFee, refundQuote },
        waiver: null,
        customerCancellationFee: refundQuote.totalCharged,
        fullRefundEligible: false,
        riderPenalty: decision.riderPenalty,
        supportAlert: decision.supportAlert,
      };
    }

    const decision = EDGE_CASE_POLICY_MATRIX.customer_unreachable_drop;
    const rtoCalc = calculateRtoReturnFare(job.pricingSnapshot, env);
    const waitingCalc = calculateWaitingFee({
      pricingSnapshot: job.pricingSnapshot,
      waitingMinutes: this.waitingMinutesSince(unreachable.timerStartedAt, now, unreachable.timerMinutes ?? 10),
      stage: 'drop',
      env,
    });
    const waitingFee = waitingCalc.waitingFee;
    const rtoFareBreakdown = calculateRtoFareBreakdown({
      pricingSnapshot: job.pricingSnapshot,
      waitingFee,
      env,
    });
    const refundQuote = calculateJobRefundQuote({
      pricingSnapshot: job.pricingSnapshot,
      stage: 'after_pickup',
      rtoReturnFare: rtoCalc.returnFare,
      waitingFee,
    });
    const returnOtp = await this.issueRtoReturnOtp(job, env, now);
    const timelineEntry = {
      at: now.toISOString(),
      action: 'rto_started',
      stage: 'drop',
      actor,
      returnFare: rtoCalc.returnFare,
      waitingFee,
      returnOtpRequired: true,
      attemptsCount: (unreachable.attempts ?? []).length,
    };
    await this.saveRtoCase({
      ...(existingRto ? { existing: existingRto } : {}),
      rtoId,
      companyId,
      job,
      now,
      timelineEntry,
      fields: {
        stopId: unreachable.stopId,
        reason: unreachable.reason ?? 'customer_unreachable',
        stage: 'drop',
        status: 'rto_in_progress',
        timerStartedAt: unreachable.timerStartedAt ? new Date(unreachable.timerStartedAt) : now,
        timerDeadlineAt: unreachable.deadlineAt ? new Date(unreachable.deadlineAt) : now,
        attempts: unreachable.attempts ?? [],
        returnFare: rtoCalc.returnFare,
        noShowFee: 0,
        waitingFee,
        proofRefs: [],
        waiver: {},
        refundQuote,
        feeBreakdown: {
          returnFare: rtoCalc,
          rtoFareBreakdown,
          waitingFee: waitingCalc,
          refundQuote,
          provisional: true,
          note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
        },
        ...returnOtp,
      },
    });
    const edgeCase = {
      ...prevEdge,
      unreachable: {
        ...unreachable,
        active: false,
        outcome: 'rto_in_progress',
        resolvedAt: now.toISOString(),
      },
      rto: {
        rtoId,
        stage: 'drop',
        status: 'rto_in_progress',
        reason: unreachable.reason ?? 'customer_unreachable',
        startedAt: now.toISOString(),
        returnFare: rtoCalc.returnFare,
        waitingFee,
        returnFareBreakdown: rtoCalc,
        refundQuote,
        waiver: null,
        returnOtpRequired: true,
        returnOtpExpiresAt: returnOtp.returnOtpExpiresAt instanceof Date
          ? returnOtp.returnOtpExpiresAt.toISOString()
          : returnOtp.returnOtpExpiresAt,
      },
    };
    const updated = await this.jobs.transitionJob({
      jobId: job.jobId,
      companyId,
      from: 'arrived_drop',
      to: 'rto_in_progress',
      actor,
      reason: 'CUSTOMER_UNREACHABLE_RTO',
      note: input.note,
      patch: { edgeCase },
      now,
    });
    await this.writeAudit({
      companyId,
      ...(actorId ? { actorId } : {}),
      action: 'delivery.policy.unreachable_expired',
      entity: 'delivery.job',
      entityId: job.jobId,
      before: { status: job.status },
      after: {
        status: updated.status,
        outcome: 'rto_in_progress',
        stage: 'drop',
        rtoId,
        returnFare: rtoCalc.returnFare,
        waitingFee,
        totalCharged: refundQuote.totalCharged,
        feeBreakdown: {
          returnFare: rtoCalc,
          rtoFareBreakdown,
          waitingFee: waitingCalc,
          refundQuote,
          provisional: true,
          note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
        },
        refundQuote,
        returnOtpRequired: true,
        returnOtpExpiresAt: edgeCase.rto.returnOtpExpiresAt,
        provisional: true,
        waiver: null,
        attemptsCount: (unreachable.attempts ?? []).length,
      },
    });
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: 'customer_unreachable_drop',
      action: 'rto_in_progress',
      auditAction: 'delivery.policy.unreachable_expired',
      decision,
      rtoId,
      rtoStatus: 'rto_in_progress',
      stage: 'drop',
      returnFare: rtoCalc.returnFare,
      noShowFee: 0,
      waitingFee,
      refundQuote,
      feeBreakdown: edgeCase.rto.returnFareBreakdown
        ? { returnFare: rtoCalc, rtoFareBreakdown, waitingFee: waitingCalc, refundQuote, provisional: true, note: EDGE_CASE_POLICY_PROVISIONAL_NOTE }
        : undefined,
      returnOtpRequired: true,
      returnOtpExpiresAt: edgeCase.rto.returnOtpExpiresAt,
      fee: { ...rtoCalc, chargedAmount: refundQuote.totalCharged, waivedAmount: 0, waitingFee, refundQuote },
      waiver: null,
      fullRefundEligible: false,
      riderPenalty: decision.riderPenalty,
      supportAlert: decision.supportAlert,
    };
  }

  async completeRto(input: CompleteRtoInput): Promise<PolicyActionOutcome> {
    const env = input.env ?? process.env;
    const now = input.now instanceof Date ? input.now : new Date();
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    const actor = normalizeActor(input.actor, 'rider');
    this.assertRiderAssignment(job, actor, input.requireAssignment);
    const actorId = actorIdOf(actor);
    if (job.status !== 'rto_in_progress') {
      throw new ConflictException({
        code: 'RTO_NOT_IN_PROGRESS',
        message: `RTO completion requires job status rto_in_progress (current ${job.status})`,
      });
    }
    const photos = normalizeProofIds(input.photoIds, { required: true, field: 'photoIds', max: 8 });
    let signatureId: string | undefined;
    if (input.signatureId !== undefined && input.signatureId !== null && String(input.signatureId).trim()) {
      signatureId = String(input.signatureId).trim().slice(0, 300);
    }
    const proofRefs = [...photos, ...(signatureId ? [signatureId] : [])];
    const existingRto = await this.findRtoCase(job);
    const edgeRto = job.edgeCase?.rto ?? {};
    const rtoId = String(edgeRto.rtoId ?? existingRto?.rtoId ?? `rto_${job.jobId}_${now.getTime().toString(36)}`);
    const returnFare = Number(existingRto?.returnFare ?? edgeRto.returnFare ?? calculateRtoReturnFare(job.pricingSnapshot, env).returnFare);
    const waitingFee = Number(existingRto?.waitingFee ?? edgeRto.waitingFee ?? 0) || 0;
    const waiver = existingRto?.waiver && Object.keys(existingRto.waiver).length ? existingRto.waiver : edgeRto.waiver ?? null;
    const returnOtpRequired =
      existingRto?.returnOtpRequired === true ||
      edgeRto.returnOtpRequired === true ||
      Boolean(existingRto?.returnOtpHash);
    let returnOtpVerified = false;
    if (returnOtpRequired) {
      await this.verifyRtoReturnOtp({
        job,
        rtoCase: existingRto,
        otp: input.returnOtp,
        env,
        now,
        actorId,
      });
      returnOtpVerified = true;
    }
    const rtoFareBreakdown = calculateRtoFareBreakdown({
      pricingSnapshot: job.pricingSnapshot,
      waitingFee,
      env,
    });
    const feeWaived = Boolean(
      waiver &&
        (Number(waiver.chargedAmount ?? 0) === 0 ||
          waiver.type === 'return_fare' ||
          waiver.type === 'admin_waiver'),
    );
    const refundQuote = calculateJobRefundQuote({
      pricingSnapshot: job.pricingSnapshot,
      stage: 'after_pickup',
      rtoReturnFare: returnFare,
      waitingFee,
      feeWaived,
    });
    const feeBreakdown = {
      ...(existingRto?.feeBreakdown && typeof existingRto.feeBreakdown === 'object'
        ? existingRto.feeBreakdown
        : {}),
      rtoFareBreakdown,
      refundQuote,
      provisional: true,
      note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
    };
    const timelineEntry = {
      at: now.toISOString(),
      action: 'rto_completed',
      actor,
      proofRefs,
      proofCount: photos.length,
      waitingFee,
      refundQuote,
      returnOtpVerified,
    };
    await this.saveRtoCase({
      ...(existingRto ? { existing: existingRto } : {}),
      rtoId,
      companyId,
      job,
      now,
      timelineEntry,
      fields: {
        status: 'rto_completed',
        proofRefs,
        returnFare,
        waitingFee,
        waiver: waiver ?? {},
        feeBreakdown,
        refundQuote,
        resolvedAt: now,
        completedAt: now,
        ...(returnOtpVerified ? { returnOtpConsumedAt: now } : {}),
        ...(input.note ? { notes: String(input.note).slice(0, 500) } : {}),
      },
    });
    const prevSelfFail = job.edgeCase?.selfFail;
    const edgeCase = {
      ...(job.edgeCase ?? {}),
      rto: {
        ...edgeRto,
        rtoId,
        active: false,
        status: 'rto_completed',
        completedAt: now.toISOString(),
        proofRefs,
        returnFare,
        waitingFee,
        refundQuote,
        ...(returnOtpVerified
          ? { returnOtpVerified: true, returnOtpConsumedAt: now.toISOString() }
          : {}),
        waiver,
      },
      ...(prevSelfFail
        ? { selfFail: { ...prevSelfFail, active: false, completedAt: now.toISOString() } }
        : {}),
    };
    const updated = await this.jobs.transitionJob({
      jobId: job.jobId,
      companyId,
      from: 'rto_in_progress',
      to: 'rto_completed',
      actor,
      reason: 'RTO_PROOF_CAPTURED',
      note: input.note,
      patch: { edgeCase },
      now,
    });
    await this.writeAudit({
      companyId,
      ...(actorId ? { actorId } : {}),
      action: 'delivery.policy.rto_completed',
      entity: 'delivery.job',
      entityId: job.jobId,
      before: { status: job.status },
      after: {
        status: updated.status,
        rtoId,
        rtoStatus: 'rto_completed',
        proofRefs,
        proofCount: photos.length,
        returnFare,
        waitingFee,
        waiver,
        refundQuote,
        returnOtpVerified,
      },
    });
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: 'rto_completed',
      action: 'rto_completed',
      auditAction: 'delivery.policy.rto_completed',
      rtoId,
      rtoStatus: 'rto_completed',
      proofRefs,
      returnFare,
      waitingFee,
      refundQuote,
      feeBreakdown,
      returnOtpRequired,
      returnOtpVerified,
      waiver,
      fee: {
        chargedAmount: refundQuote.totalCharged,
        returnFare,
        waitingFee,
        returnOtpVerified,
        waiver,
        refundQuote,
      },
    };
  }

  // -------------------------------------------------------------------------
  // 2b. Chunk 6.6 waiting-timer attempts, return OTP, admin case queries
  // -------------------------------------------------------------------------

  async appendUnreachableAttempts(input: AppendUnreachableAttemptsInput): Promise<PolicyActionOutcome> {
    const now = input.now instanceof Date ? input.now : new Date();
    const newAttempts = normalizeUnreachableAttempts(input.attempts, now);
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    const actor = normalizeActor(input.actor, 'rider');
    this.assertRiderAssignment(job, actor, input.requireAssignment);
    const actorId = actorIdOf(actor);
    const prevEdge = job.edgeCase ?? {};
    const unreachable = prevEdge.unreachable;
    if (!unreachable || unreachable.active !== true) {
      throw new ConflictException({
        code: 'NO_ACTIVE_UNREACHABLE_TIMER',
        message: 'No active unreachable timer exists for this job',
      });
    }
    const stage: 'pickup' | 'drop' = unreachable.stage === 'drop' ? 'drop' : 'pickup';
    const expectedStatus = stage === 'pickup' ? 'arrived_pickup' : 'arrived_drop';
    if (job.status !== expectedStatus) {
      throw new ConflictException({
        code: 'JOB_STATUS_CHANGED',
        message: `Timer stage ${stage} requires job status ${expectedStatus} (current ${job.status})`,
      });
    }
    const existing = Array.isArray(unreachable.attempts) ? unreachable.attempts : [];
    if (existing.length + newAttempts.length > UNREACHABLE_MAX_ATTEMPTS) {
      throw new BadRequestException(`At most ${UNREACHABLE_MAX_ATTEMPTS} contact attempts are allowed`);
    }
    const merged = [...existing, ...newAttempts];
    const rtoId = String(unreachable.rtoId || `rto_${job.jobId}_${now.getTime().toString(36)}`);
    const existingRto = await this.findRtoCase(job);
    await this.saveRtoCase({
      ...(existingRto ? { existing: existingRto } : {}),
      rtoId,
      companyId,
      job,
      now,
      timelineEntry: {
        at: now.toISOString(),
        action: 'attempts_appended',
        stage,
        actor,
        addedCount: newAttempts.length,
        attemptsCount: merged.length,
        maskedOnly: true,
      },
      fields: {
        ...(unreachable.stopId ? { stopId: unreachable.stopId } : {}),
        reason: unreachable.reason ?? 'customer_unreachable',
        stage,
        status: existingRto?.status ?? 'timer_running',
        timerStartedAt: unreachable.timerStartedAt ? new Date(unreachable.timerStartedAt) : now,
        timerDeadlineAt: unreachable.deadlineAt ? new Date(unreachable.deadlineAt) : now,
        attempts: merged,
        ...(input.note ? { notes: String(input.note).slice(0, 500) } : {}),
      },
    });
    const edgeCase = {
      ...prevEdge,
      unreachable: {
        ...unreachable,
        attempts: merged,
        ...(input.note ? { note: String(input.note).slice(0, 500) } : {}),
      },
    };
    const updated = await this.jobs.updateEdgeCase({ jobId: job.jobId, companyId, edgeCase, now });
    await this.writeAudit({
      companyId,
      ...(actorId ? { actorId } : {}),
      action: 'delivery.policy.unreachable_attempts_appended',
      entity: 'delivery.job',
      entityId: job.jobId,
      before: { attemptsCount: existing.length },
      after: {
        rtoId,
        stage,
        attemptsCount: merged.length,
        addedCount: newAttempts.length,
        maskedOnly: true,
      },
    });
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: 'unreachable_attempts_appended',
      action: 'attempts_appended',
      auditAction: 'delivery.policy.unreachable_attempts_appended',
      rtoId,
      rtoStatus: existingRto?.status ?? 'timer_running',
      stage,
      deadlineAt: unreachable.deadlineAt,
      timerMinutes: unreachable.timerMinutes,
      attempts: merged,
    };
  }

  async resendRtoOtp(input: ResendRtoOtpInput): Promise<PolicyActionOutcome> {
    const env = input.env ?? process.env;
    const now = input.now instanceof Date ? input.now : new Date();
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    const actor = normalizeActor(input.actor, 'rider');
    this.assertRiderAssignment(job, actor, input.requireAssignment);
    const actorId = actorIdOf(actor);
    if (job.status !== 'rto_in_progress') {
      throw new ConflictException({
        code: 'RTO_NOT_IN_PROGRESS',
        message: `RTO return OTP resend requires job status rto_in_progress (current ${job.status})`,
      });
    }
    const existingRto = await this.findRtoCase(job);
    if (!existingRto) {
      throw new NotFoundException({
        code: 'RTO_CASE_NOT_FOUND',
        message: 'RTO case not found for job',
        jobId: job.jobId,
      });
    }
    if (existingRto.returnOtpConsumedAt) {
      throw new ConflictException({
        code: 'RTO_OTP_ALREADY_USED',
        message: 'Return OTP has already been used',
        jobId: job.jobId,
      });
    }
    if (existingRto.returnOtpRequired !== true && !existingRto.returnOtpHash) {
      throw new ConflictException({
        code: 'RTO_OTP_NOT_REQUIRED',
        message: 'No return OTP is required for this RTO case',
        jobId: job.jobId,
      });
    }
    const cooldownSec = resolveDeliveryJobOtpResendCooldownSec(env);
    const sentAtMs = existingRto.returnOtpSentAt ? new Date(existingRto.returnOtpSentAt).getTime() : NaN;
    if (Number.isFinite(sentAtMs) && now.getTime() - sentAtMs < cooldownSec * 1000) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((cooldownSec * 1000 - (now.getTime() - sentAtMs)) / 1000),
      );
      throw new HttpException(
        {
          code: 'RTO_OTP_RESEND_COOLDOWN',
          message: 'RTO return OTP resend cooldown active',
          jobId: job.jobId,
          retryAfterSec,
        },
        429,
      );
    }
    const channel = normalizeDeliveryJobOtpChannel(input.channel ?? existingRto.returnOtpChannel ?? 'sms', 'sms');
    const issued = await this.issueRtoReturnOtp(job, env, now, channel);
    const rtoId = String(existingRto.rtoId);
    await this.saveRtoCase({
      existing: existingRto,
      rtoId,
      companyId,
      job,
      now,
      timelineEntry: {
        at: now.toISOString(),
        action: 'rto_otp_resent',
        actor,
        channel,
        delivered: Boolean(issued.returnOtpSentAt),
        attemptsReset: true,
      },
      fields: { ...issued },
    });
    const prevEdge = job.edgeCase ?? {};
    const expiresAtIso = this.isoDate(issued.returnOtpExpiresAt);
    const sentAtIso = this.isoDate(issued.returnOtpSentAt);
    const edgeCase = {
      ...prevEdge,
      rto: {
        ...(prevEdge.rto ?? {}),
        rtoId,
        returnOtpRequired: true,
        returnOtpExpiresAt: expiresAtIso,
        ...(sentAtIso ? { returnOtpSentAt: sentAtIso } : {}),
      },
    };
    const updated = await this.jobs.updateEdgeCase({ jobId: job.jobId, companyId, edgeCase, now });
    const sent = Boolean(sentAtIso);
    await this.writeAudit({
      companyId,
      ...(actorId ? { actorId } : {}),
      action: 'delivery.policy.rto_otp_resent',
      entity: 'delivery.rtoCase',
      entityId: rtoId,
      after: {
        jobId: job.jobId,
        channel,
        delivered: sent,
        expiresAt: expiresAtIso,
        attemptsReset: true,
      },
    });
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: 'rto_otp_resent',
      action: 'rto_otp_resent',
      auditAction: 'delivery.policy.rto_otp_resent',
      rtoId,
      rtoStatus: existingRto.status,
      stage: existingRto.stage,
      returnOtpRequired: true,
      returnOtpSent: sent,
      returnOtpChannel: sent ? channel : undefined,
      returnOtpExpiresAt: expiresAtIso,
      attemptsReset: true,
    };
  }

  async recordRiderRtoStart(input: RiderRtoStartRecordInput): Promise<PolicyActionOutcome> {
    const env = input.env ?? process.env;
    const now = input.now instanceof Date ? input.now : new Date();
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    const actor = normalizeActor(input.actor, 'rider');
    const actorId = actorIdOf(actor);
    const prevEdge = job.edgeCase ?? {};
    const edgeRto = prevEdge.rto ?? {};
    const reason = String(input.reason || 'other').trim().slice(0, 80) || 'other';
    const proofRefs = Array.isArray(input.proofRefs)
      ? input.proofRefs.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 12)
      : [];
    const existingRto = await this.findRtoCase(job);
    const rtoId = String(edgeRto.rtoId ?? existingRto?.rtoId ?? `rto_${job.jobId}_${now.getTime().toString(36)}`);
    const waive = input.waiveReturnFare === true;
    const returnFareCalc = calculateRtoReturnFare(job.pricingSnapshot, env);
    const returnFare = waive
      ? 0
      : Number(existingRto?.returnFare ?? edgeRto.returnFare ?? returnFareCalc.returnFare) || 0;
    const waitingFee = Number(existingRto?.waitingFee ?? edgeRto.waitingFee ?? 0) || 0;
    const existingWaiver =
      existingRto?.waiver && Object.keys(existingRto.waiver).length
        ? existingRto.waiver
        : edgeRto.waiver && Object.keys(edgeRto.waiver).length
          ? edgeRto.waiver
          : null;
    const waiver =
      existingWaiver ??
      (waive
        ? {
            type: 'return_fare',
            reason: 'rider_self_fail',
            event: 'self_fail_after_pickup',
            waivedAmount: returnFareCalc.returnFare,
            chargedAmount: 0,
            fullRefundEligible: true,
            appliedAt: now.toISOString(),
            provisional: true,
          }
        : null);
    const rtoFareBreakdown = calculateRtoFareBreakdown({
      pricingSnapshot: job.pricingSnapshot,
      waitingFee,
      env,
    });
    const refundQuote = calculateJobRefundQuote({
      pricingSnapshot: job.pricingSnapshot,
      stage: 'after_pickup',
      rtoReturnFare: returnFare,
      waitingFee,
      feeWaived: Boolean(waiver && Number(waiver.chargedAmount ?? 0) === 0),
    });
    const issued = await this.issueRtoReturnOtp(job, env, now);
    const feeBreakdown = {
      ...(existingRto?.feeBreakdown && typeof existingRto.feeBreakdown === 'object'
        ? existingRto.feeBreakdown
        : {}),
      returnFare: returnFareCalc,
      rtoFareBreakdown,
      waitingFee,
      refundQuote,
      provisional: true,
      note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
    };
    await this.saveRtoCase({
      ...(existingRto ? { existing: existingRto } : {}),
      rtoId,
      companyId,
      job,
      now,
      timelineEntry: {
        at: now.toISOString(),
        action: 'rto_started',
        stage: 'drop',
        actor,
        reason,
        proofRefs,
        returnFare,
        waitingFee,
        returnOtpRequired: true,
      },
      fields: {
        stopId: existingRto?.stopId ?? `stop_${job.jobId}_drop`,
        reason,
        stage: 'drop',
        status: 'rto_in_progress',
        attempts: existingRto?.attempts ?? [],
        returnFare,
        noShowFee: existingRto?.noShowFee ?? 0,
        waitingFee,
        waiver: waiver ?? {},
        proofRefs,
        feeBreakdown,
        refundQuote,
        ...issued,
        ...(input.note ? { notes: String(input.note).slice(0, 500) } : {}),
      },
    });
    const expiresAtIso = this.isoDate(issued.returnOtpExpiresAt);
    const edgeCase: Record<string, any> = {
      ...prevEdge,
      rto: {
        ...edgeRto,
        rtoId,
        stage: 'drop',
        active: true,
        status: 'rto_in_progress',
        reason,
        startedAt: edgeRto.startedAt ?? now.toISOString(),
        returnFare,
        waitingFee,
        returnFareBreakdown: returnFareCalc,
        refundQuote,
        waiver,
        proofRefs: proofRefs.length ? proofRefs : edgeRto.proofRefs ?? [],
        returnOtpRequired: true,
        returnOtpExpiresAt: expiresAtIso,
      },
    };
    if (waiver && !existingWaiver) {
      edgeCase.waivers = [...(Array.isArray(prevEdge.waivers) ? prevEdge.waivers : []), waiver];
    }
    const updated = await this.jobs.updateEdgeCase({ jobId: job.jobId, companyId, edgeCase, now });
    await this.writeAudit({
      companyId,
      ...(actorId ? { actorId } : {}),
      action: 'delivery.policy.rto_started',
      entity: 'delivery.job',
      entityId: job.jobId,
      before: { status: job.status },
      after: {
        status: updated.status,
        rtoId,
        rtoStatus: 'rto_in_progress',
        stage: 'drop',
        reason,
        returnFare,
        waitingFee,
        refundQuote,
        proofRefs,
        returnOtpRequired: true,
        returnOtpExpiresAt: expiresAtIso,
        returnOtpDelivered: Boolean(issued.returnOtpSentAt),
        provisional: true,
      },
    });
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: 'rto_started',
      action: 'rto_in_progress',
      auditAction: 'delivery.policy.rto_started',
      rtoId,
      rtoStatus: 'rto_in_progress',
      stage: 'drop',
      reason,
      returnFare,
      waitingFee,
      refundQuote,
      feeBreakdown,
      proofRefs,
      returnOtpRequired: true,
      returnOtpExpiresAt: expiresAtIso,
      returnOtpSent: Boolean(issued.returnOtpSentAt),
      waiver,
    };
  }

  async verifyRtoReturnOtpForJob(input: VerifyRtoReturnOtpInput): Promise<{ verified: true; rtoId: string }> {
    const env = input.env ?? process.env;
    const now = input.now instanceof Date ? input.now : new Date();
    const job = await this.loadJob(input.jobId, input.companyId);
    const existingRto = await this.findRtoCase(job);
    const actor = normalizeActor(input.actor, 'rider');
    const actorId = actorIdOf(actor);
    if (existingRto?.returnOtpConsumedAt) {
      throw new ConflictException({
        code: 'RTO_OTP_ALREADY_USED',
        message: 'Return OTP has already been used',
        jobId: job.jobId,
      });
    }
    if (!existingRto) {
      throw new ConflictException({
        code: 'RTO_OTP_NOT_ISSUED',
        message: 'No RTO case exists for this job',
        jobId: job.jobId,
      });
    }
    await this.verifyRtoReturnOtp({
      job,
      rtoCase: existingRto,
      otp: input.otp,
      env,
      now,
      actorId,
    });
    return { verified: true, rtoId: String(existingRto.rtoId) };
  }

  async finalizeRiderRtoCompletion(input: RiderRtoCompletionInput): Promise<PolicyActionOutcome> {
    const env = input.env ?? process.env;
    const now = input.now instanceof Date ? input.now : new Date();
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    const actor = normalizeActor(input.actor, 'rider');
    const actorId = actorIdOf(actor);
    const existingRto = await this.findRtoCase(job);
    const prevEdge = job.edgeCase ?? {};
    const edgeRto = prevEdge.rto ?? {};
    const rtoId = String(input.rtoId ?? existingRto?.rtoId ?? edgeRto.rtoId ?? `rto_${job.jobId}_${now.getTime().toString(36)}`);
    const proofRefs = normalizeProofIds(input.proofRefs, { required: true, field: 'proofRefs', max: 12 });
    const returnFare = Number(existingRto?.returnFare ?? edgeRto.returnFare ?? 0) || 0;
    const waitingFee = Number(existingRto?.waitingFee ?? edgeRto.waitingFee ?? 0) || 0;
    const waiver =
      existingRto?.waiver && Object.keys(existingRto.waiver).length
        ? existingRto.waiver
        : edgeRto.waiver && Object.keys(edgeRto.waiver).length
          ? edgeRto.waiver
          : null;
    const feeWaived = Boolean(
      waiver &&
        (Number(waiver.chargedAmount ?? 0) === 0 ||
          waiver.type === 'return_fare' ||
          waiver.type === 'admin_waiver'),
    );
    const refundQuote = calculateJobRefundQuote({
      pricingSnapshot: job.pricingSnapshot,
      stage: 'after_pickup',
      rtoReturnFare: returnFare,
      waitingFee,
      feeWaived,
    });
    const rtoFareBreakdown = calculateRtoFareBreakdown({
      pricingSnapshot: job.pricingSnapshot,
      waitingFee,
      env,
    });
    const feeBreakdown = {
      ...(existingRto?.feeBreakdown && typeof existingRto.feeBreakdown === 'object'
        ? existingRto.feeBreakdown
        : {}),
      rtoFareBreakdown,
      refundQuote,
      provisional: true,
      note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
    };
    const returnOtpVerified = input.returnOtpVerified === true;
    await this.saveRtoCase({
      ...(existingRto ? { existing: existingRto } : {}),
      rtoId,
      companyId,
      job,
      now,
      timelineEntry: {
        at: now.toISOString(),
        action: 'rto_completed',
        actor,
        proofRefs,
        proofCount: proofRefs.length,
        waitingFee,
        refundQuote,
        returnOtpVerified,
        via: 'rider_flow',
      },
      fields: {
        stopId: existingRto?.stopId ?? edgeRto.stopId ?? `stop_${job.jobId}_drop`,
        reason: existingRto?.reason ?? edgeRto.reason ?? 'other',
        stage: existingRto?.stage ?? edgeRto.stage ?? 'drop',
        status: 'rto_completed',
        timerStartedAt: existingRto?.timerStartedAt ?? (edgeRto.startedAt ? new Date(edgeRto.startedAt) : undefined),
        timerDeadlineAt: existingRto?.timerDeadlineAt,
        attempts: existingRto?.attempts ?? [],
        proofRefs,
        returnFare,
        noShowFee: existingRto?.noShowFee ?? 0,
        waitingFee,
        waiver: waiver ?? {},
        feeBreakdown,
        refundQuote,
        resolvedAt: now,
        completedAt: now,
        ...(returnOtpVerified ? { returnOtpConsumedAt: now } : {}),
        ...(input.note ? { notes: String(input.note).slice(0, 500) } : {}),
      },
    });
    const edgeCase: Record<string, any> = {
      ...prevEdge,
      rto: {
        ...edgeRto,
        rtoId,
        active: false,
        status: 'rto_completed',
        completedAt: now.toISOString(),
        proofRefs,
        returnFare,
        waitingFee,
        refundQuote,
        ...(returnOtpVerified
          ? { returnOtpVerified: true, returnOtpConsumedAt: now.toISOString() }
          : {}),
      },
    };
    const updated = await this.jobs.updateEdgeCase({ jobId: job.jobId, companyId, edgeCase, now });
    if (returnOtpVerified) {
      await this.writeAudit({
        companyId,
        ...(actorId ? { actorId } : {}),
        action: 'delivery.policy.rto_otp_verified',
        entity: 'delivery.rtoCase',
        entityId: rtoId,
        after: {
          jobId: job.jobId,
          proofCount: proofRefs.length,
          returnOtpVerified: true,
        },
      });
    }
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: 'rto_completed',
      action: 'rto_completed',
      auditAction: returnOtpVerified
        ? 'delivery.policy.rto_otp_verified'
        : 'delivery.policy.rto_completed',
      rtoId,
      rtoStatus: 'rto_completed',
      proofRefs,
      returnFare,
      waitingFee,
      refundQuote,
      feeBreakdown,
      returnOtpVerified,
      waiver,
      fee: {
        chargedAmount: refundQuote.totalCharged,
        returnFare,
        waitingFee,
        returnOtpVerified,
        waiver,
        refundQuote,
      },
    };
  }

  async getRtoCase(input: {
    companyId?: string;
    jobId?: string;
    rtoId?: string;
    actor?: ActorInput;
    requireAssignment?: boolean;
  }): Promise<Record<string, any>> {
    let companyId = input.companyId ? String(input.companyId).trim() : '';
    let job: any = null;
    if (input.jobId) {
      job = await this.loadJob(input.jobId, companyId || undefined);
      if (input.requireAssignment) {
        this.assertRiderAssignment(job, normalizeActor(input.actor, 'rider'), true);
      }
      if (!companyId) companyId = String(job.companyId);
    }
    let row: any = null;
    if (input.rtoId) {
      const rtoId = String(input.rtoId).trim();
      row = await this.rtoCases.findOne({ rtoId, ...(companyId ? { companyId } : {}) }).lean();
    }
    if (!row && job) row = await this.findRtoCase(job);
    if (!row && input.rtoId) {
      const fallback = String(input.rtoId).trim();
      row = await this.rtoCases.findOne({ jobId: fallback, ...(companyId ? { companyId } : {}) }).lean();
      if (!row && companyId) {
        const maybeJob = await this.jobs.getJob(fallback, companyId).catch(() => null);
        if (maybeJob) row = await this.findRtoCase(maybeJob);
      }
    }
    if (!row) {
      throw new NotFoundException({
        code: 'RTO_CASE_NOT_FOUND',
        message: 'RTO case not found',
        ...(input.rtoId ? { rtoId: input.rtoId } : {}),
        ...(input.jobId ? { jobId: input.jobId } : {}),
      });
    }
    return this.toRtoCaseDto(row);
  }

  async resolveJobIdForRto(companyId: string, idOrJobId: string): Promise<string> {
    const id = String(idOrJobId ?? '').trim();
    if (!id) throw new BadRequestException('id is required');
    const byRto: any = await this.rtoCases.findOne({ companyId, rtoId: id }).lean();
    if (byRto?.jobId) return String(byRto.jobId);
    const byJob: any = await this.rtoCases.findOne({ companyId, jobId: id }).lean();
    if (byJob?.jobId) return String(byJob.jobId);
    return id;
  }

  async listRtoCases(input: {
    companyId: string;
    query?: Record<string, any>;
  }): Promise<Array<Record<string, any>>> {
    const companyId = String(input.companyId ?? '').trim();
    if (!companyId) throw new ForbiddenException('Company scope is required');
    const query = input.query ?? {};
    const filter: Record<string, any> = { companyId };
    if (query.status) filter.status = String(query.status).trim();
    if (query.stage) filter.stage = String(query.stage).trim();
    const q = query.q ? String(query.q).trim() : '';
    if (q) {
      filter.$or = [{ rtoId: q }, { jobId: q }, { reason: q }];
    }
    const createdAt: Record<string, any> = {};
    if (query.from) {
      const from = new Date(String(query.from));
      if (Number.isFinite(from.getTime())) createdAt.$gte = from;
    }
    if (query.to) {
      const to = new Date(String(query.to));
      if (Number.isFinite(to.getTime())) createdAt.$lte = to;
    }
    if (Object.keys(createdAt).length) filter.createdAt = createdAt;
    const page = Math.max(1, Number.parseInt(String(query.page ?? '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(String(query.limit ?? '20'), 10) || 20));
    let builder: any = (this.rtoCases as any).find(filter);
    if (builder && typeof builder.sort === 'function') builder = builder.sort({ createdAt: -1 });
    if (builder && typeof builder.skip === 'function') builder = builder.skip((page - 1) * limit);
    if (builder && typeof builder.limit === 'function') builder = builder.limit(limit);
    const rows = await (builder && typeof builder.lean === 'function' ? builder.lean() : builder);
    return (Array.isArray(rows) ? rows : []).map((row: any) => this.toRtoCaseDto(row));
  }

  // -------------------------------------------------------------------------
  // 3. Oversized / prohibited / unsafe flag
  // -------------------------------------------------------------------------

  async flagParcelIssue(input: FlagParcelIssueInput): Promise<PolicyActionOutcome> {
    const now = input.now instanceof Date ? input.now : new Date();
    const flag = String(input.flag || '').trim() as ParcelIssueFlag;
    if (!(PARCEL_ISSUE_FLAGS as readonly string[]).includes(flag)) {
      throw new BadRequestException(`flag must be one of ${PARCEL_ISSUE_FLAGS.join(', ')}`);
    }
    let photoIds: string[];
    try {
      photoIds = normalizeProofIds(input.photoIds, { required: true, field: 'photoIds', max: 8 });
    } catch (err: any) {
      if (err instanceof BadRequestException) {
        throw new BadRequestException({
          code: 'FLAG_PROOF_REQUIRED',
          message: 'Rider parcel flags require photo proof (photoIds must contain at least one photo reference)',
        });
      }
      throw err;
    }
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    const allowed = ['rider_assigned', 'en_route_pickup', 'arrived_pickup'];
    if (!allowed.includes(job.status)) {
      throw new ConflictException({
        code: 'FLAG_NOT_ALLOWED_FOR_STATUS',
        message: `Parcel flags can only be raised before pickup (current status ${job.status})`,
      });
    }
    const decision = EDGE_CASE_POLICY_MATRIX[flag];
    const feeCalc = calculateCancellationFee(job.pricingSnapshot, 'after_assign_before_pickup');
    const waiver: WaiverRecord = {
      type: 'cancellation_fee',
      reason: flag,
      event: flag,
      waivedAmount: feeCalc.fee,
      chargedAmount: 0,
      fullRefundEligible: true,
      riderZeroPenalty: true,
      appliedAt: now.toISOString(),
      provisional: true,
    };
    const actor = normalizeActor(input.actor, 'rider');
    const actorId = actorIdOf(actor);
    const prevEdge = job.edgeCase ?? {};
    const edgeCase = {
      ...prevEdge,
      parcelFlags: [
        ...(Array.isArray(prevEdge.parcelFlags) ? prevEdge.parcelFlags : []),
        {
          flag,
          photoIds,
          ...(input.note ? { note: String(input.note).slice(0, 500) } : {}),
          raisedAt: now.toISOString(),
          raisedBy: actor,
          supportReview: 'required',
          riderPenalty: 'waived',
          customerCancellationFee: 0,
          fullRefundEligible: true,
          waiver,
        },
      ],
      waivers: [...(Array.isArray(prevEdge.waivers) ? prevEdge.waivers : []), waiver],
    };
    const riskFlags = [...new Set([...(Array.isArray(job.riskFlags) ? job.riskFlags : []), flag])];
    const updated = await this.jobs.transitionJob({
      jobId: job.jobId,
      companyId,
      from: job.status,
      to: 'failed',
      actor,
      reason: `RIDER_FLAGGED_${flag.toUpperCase()}`,
      note: input.note,
      patch: { edgeCase, riskFlags },
      now,
    });
    await this.writeAudit({
      companyId,
      ...(actorId ? { actorId } : {}),
      action: 'delivery.policy.parcel_flagged',
      entity: 'delivery.job',
      entityId: job.jobId,
      before: { status: job.status },
      after: {
        status: updated.status,
        flag,
        photoIds,
        supportReview: true,
        riderPenalty: 'waived',
        riderZeroPenalty: true,
        customerCancellationFee: 0,
        fullRefundEligible: true,
        feeBreakdown: feeCalc,
        waiver,
      },
    });
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: flag,
      action: 'failed',
      auditAction: 'delivery.policy.parcel_flagged',
      decision,
      flag,
      photoIds,
      supportReview: true,
      riderZeroPenalty: true,
      riderPenalty: 'waived',
      customerCancellationFee: 0,
      fullRefundEligible: true,
      waiver,
      fee: { ...feeCalc, chargedAmount: 0, waivedAmount: feeCalc.fee },
    };
  }

  // -------------------------------------------------------------------------
  // 4. Rider self-fail (before pickup -> auto re-dispatch, after pickup -> RTO)
  // -------------------------------------------------------------------------

  async reportSelfFail(input: ReportSelfFailInput): Promise<PolicyActionOutcome> {
    const env = input.env ?? process.env;
    const now = input.now instanceof Date ? input.now : new Date();
    const reason = String(input.reason || '').trim() as SelfFailReason;
    if (!(SELF_FAIL_REASONS as readonly string[]).includes(reason)) {
      throw new BadRequestException(`reason must be one of ${SELF_FAIL_REASONS.join(', ')}`);
    }
    const photoIds = normalizeProofIds(input.photoIds, { required: false, field: 'photoIds', max: 8 });
    const note = input.note !== undefined && input.note !== null ? String(input.note).trim().slice(0, 500) : '';
    if (reason === 'other' && !note && photoIds.length === 0) {
      throw new BadRequestException({
        code: 'SELF_FAIL_EVIDENCE_REQUIRED',
        message: 'Self-fail reason "other" requires a note or at least one evidence photo',
      });
    }
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    const beforePickup = ['rider_assigned', 'en_route_pickup', 'arrived_pickup'];
    const afterPickup = ['picked_up', 'in_transit', 'arrived_drop'];
    if (!beforePickup.includes(job.status) && !afterPickup.includes(job.status)) {
      throw new ConflictException({
        code: 'SELF_FAIL_NOT_APPLICABLE',
        message: `Self-fail cannot be reported from status ${job.status}`,
      });
    }
    const actor = normalizeActor(input.actor, 'rider');
    const actorId = actorIdOf(actor);
    const prevEdge = job.edgeCase ?? {};
    const feeCalc = calculateCancellationFee(job.pricingSnapshot, 'after_assign_before_pickup');

    if (beforePickup.includes(job.status)) {
      const decision = EDGE_CASE_POLICY_MATRIX.self_fail_before_pickup;
      const waiver: WaiverRecord = {
        type: 'cancellation_fee',
        reason: 'rider_self_fail',
        event: 'self_fail_before_pickup',
        waivedAmount: feeCalc.fee,
        chargedAmount: 0,
        fullRefundEligible: true,
        appliedAt: now.toISOString(),
        provisional: true,
      };
      const selfFail = {
        active: true,
        stage: 'before_pickup',
        reason,
        photoIds,
        ...(note ? { note } : {}),
        reportedAt: now.toISOString(),
        supportReview: true,
        riderPenalty: decision.riderPenalty,
        waiver,
      };
      const edgeMid = {
        ...prevEdge,
        selfFail,
        waivers: [...(Array.isArray(prevEdge.waivers) ? prevEdge.waivers : []), waiver],
      };
      let updated = await this.jobs.transitionJob({
        jobId: job.jobId,
        companyId,
        from: job.status,
        to: 'cancelled_by_rider',
        actor,
        reason: `RIDER_SELF_FAIL_${reason.toUpperCase()}`,
        note: note || undefined,
        patch: { edgeCase: edgeMid },
        now,
      });
      const autoRedispatch = input.autoRedispatch !== false;
      if (autoRedispatch) {
        const edgeFinal = {
          ...edgeMid,
          selfFail: { ...selfFail, active: false, autoRedispatch: true, redispatchedAt: now.toISOString() },
        };
        updated = await this.jobs.transitionJob({
          jobId: job.jobId,
          companyId,
          from: 'cancelled_by_rider',
          to: 'searching_rider',
          actor: { type: 'system' },
          reason: 'AUTO_REDISPATCH_AFTER_SELF_FAIL',
          patch: { edgeCase: edgeFinal },
          now,
        });
      }
      await this.writeAudit({
        companyId,
        ...(actorId ? { actorId } : {}),
        action: 'delivery.policy.self_fail',
        entity: 'delivery.job',
        entityId: job.jobId,
        before: { status: job.status },
        after: {
          status: updated.status,
          stage: 'before_pickup',
          reason,
          autoRedispatch,
          action: autoRedispatch ? 'redispatch' : 'cancelled_by_rider',
          photoIds,
          supportReview: true,
          riderPenalty: decision.riderPenalty,
          customerCancellationFee: 0,
          fullRefundEligible: true,
          feeBreakdown: feeCalc,
          waiver,
        },
      });
      return {
        jobId: job.jobId,
        companyId,
        status: updated.status,
        event: 'self_fail_before_pickup',
        action: autoRedispatch ? 'redispatch' : 'cancelled_by_rider',
        auditAction: 'delivery.policy.self_fail',
        decision,
        stage: 'before_pickup',
        reason,
        waiver,
        waivers: [waiver],
        customerCancellationFee: 0,
        fullRefundEligible: true,
        supportAlert: true,
        riderPenalty: decision.riderPenalty,
        redispatch: autoRedispatch,
        proofRefs: photoIds,
        fee: { ...feeCalc, chargedAmount: 0, waivedAmount: feeCalc.fee },
      };
    }

    // After pickup: route back to origin; customer return fare is waived.
    const decision = EDGE_CASE_POLICY_MATRIX.self_fail_after_pickup;
    const rtoCalc = calculateRtoReturnFare(job.pricingSnapshot, env);
    const rtoFareBreakdown = calculateRtoFareBreakdown({
      pricingSnapshot: job.pricingSnapshot,
      waitingFee: 0,
      env,
    });
    const refundQuote = calculateJobRefundQuote({
      pricingSnapshot: job.pricingSnapshot,
      stage: 'after_pickup',
      rtoReturnFare: 0,
      waitingFee: 0,
      feeWaived: true,
    });
    const returnOtp = await this.issueRtoReturnOtp(job, env, now);
    const returnOtpExpiresAt = this.isoDate(returnOtp.returnOtpExpiresAt);
    const waiver: WaiverRecord = {
      type: 'return_fare',
      reason: 'rider_self_fail',
      event: 'self_fail_after_pickup',
      waivedAmount: rtoCalc.returnFare,
      chargedAmount: 0,
      fullRefundEligible: true,
      appliedAt: now.toISOString(),
      provisional: true,
    };
    const rtoId = `rto_${job.jobId}_${now.getTime().toString(36)}`;
    const timelineEntry = {
      at: now.toISOString(),
      action: 'rto_started',
      stage: 'drop',
      reason: `rider_self_fail_${reason}`,
      actor,
      photoIds,
      waiver,
      returnOtpRequired: true,
    };
    await this.saveRtoCase({
      rtoId,
      companyId,
      job,
      now,
      timelineEntry,
      fields: {
        stopId: `stop_${job.jobId}_drop`,
        reason: `rider_self_fail_${reason}`,
        stage: 'drop',
        status: 'rto_in_progress',
        timerStartedAt: undefined,
        timerDeadlineAt: undefined,
        attempts: [],
        returnFare: 0,
        noShowFee: 0,
        waitingFee: 0,
        waiver,
        proofRefs: photoIds,
        refundQuote,
        feeBreakdown: {
          returnFare: rtoCalc,
          rtoFareBreakdown,
          refundQuote,
          provisional: true,
          note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
        },
        ...returnOtp,
        ...(note ? { notes: note } : {}),
      },
    });
    const edgeCase = {
      ...prevEdge,
      selfFail: {
        active: true,
        stage: 'after_pickup',
        reason,
        photoIds,
        ...(note ? { note } : {}),
        reportedAt: now.toISOString(),
        supportReview: true,
        riderPenalty: decision.riderPenalty,
        rtoId,
      },
      rto: {
        rtoId,
        stage: 'drop',
        active: true,
        status: 'rto_in_progress',
        reason: `rider_self_fail_${reason}`,
        startedAt: now.toISOString(),
        returnFare: 0,
        returnFareBreakdown: rtoCalc,
        waitingFee: 0,
        refundQuote,
        returnOtpRequired: true,
        returnOtpExpiresAt,
        waiver,
      },
      waivers: [...(Array.isArray(prevEdge.waivers) ? prevEdge.waivers : []), waiver],
    };
    const updated = await this.jobs.transitionJob({
      jobId: job.jobId,
      companyId,
      from: job.status,
      to: 'rto_in_progress',
      actor,
      reason: `RIDER_SELF_FAIL_RTO_${reason.toUpperCase()}`,
      note: note || undefined,
      patch: { edgeCase },
      now,
    });
    await this.writeAudit({
      companyId,
      ...(actorId ? { actorId } : {}),
      action: 'delivery.policy.self_fail',
      entity: 'delivery.job',
      entityId: job.jobId,
      before: { status: job.status },
      after: {
        status: updated.status,
        stage: 'after_pickup',
        reason,
        rtoId,
        rtoStatus: 'rto_in_progress',
        returnFare: 0,
        returnFareComputed: rtoCalc.returnFare,
        waitingFee: 0,
        feeBreakdown: rtoCalc,
        refundQuote,
        waiver,
        proofRefs: photoIds,
        supportReview: true,
        riderPenalty: decision.riderPenalty,
        fullRefundEligible: true,
        returnOtpRequired: true,
        returnOtpExpiresAt,
        provisional: true,
      },
    });
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: 'self_fail_after_pickup',
      action: 'rto_in_progress',
      auditAction: 'delivery.policy.self_fail',
      decision,
      stage: 'after_pickup',
      reason,
      rtoId,
      rtoStatus: 'rto_in_progress',
      returnFare: 0,
      waitingFee: 0,
      refundQuote,
      returnOtpRequired: true,
      returnOtpExpiresAt,
      waiver,
      waivers: [waiver],
      customerCancellationFee: 0,
      fullRefundEligible: true,
      supportAlert: true,
      riderPenalty: decision.riderPenalty,
      proofRefs: photoIds,
      fee: { ...rtoCalc, chargedAmount: 0, waivedAmount: rtoCalc.returnFare, waitingFee: 0, refundQuote },
    };
  }

  // -------------------------------------------------------------------------
  // 5. Audited admin overrides + waiver rules
  // -------------------------------------------------------------------------

  private assertAdmin(admin: AdminOverrideInput['admin']): { id: string; role?: string } {
    if (!admin || typeof admin !== 'object' || !String(admin.id || '').trim()) {
      throw new ForbiddenException({ code: 'ADMIN_OVERRIDE_FORBIDDEN', message: 'Admin identity is required' });
    }
    const role = admin.role ? String(admin.role).toUpperCase() : undefined;
    const permissions = Array.isArray(admin.permissions) ? admin.permissions.map(String) : [];
    const allowed =
      admin.isTenantAdmin === true ||
      (role !== undefined && ['TENANT_ADMIN', 'SUPER_ADMIN', 'ADMIN'].includes(role)) ||
      permissions.includes('*') ||
      permissions.includes('delivery.jobs.override') ||
      permissions.includes('settings.manage');
    if (!allowed) {
      throw new ForbiddenException({
        code: 'ADMIN_OVERRIDE_FORBIDDEN',
        message: 'Admin override requires tenant admin role or delivery.jobs.override permission',
      });
    }
    return { id: String(admin.id).trim(), ...(role ? { role } : {}) };
  }

  async adminOverride(input: AdminOverrideInput): Promise<PolicyActionOutcome> {
    const env = input.env ?? process.env;
    const now = input.now instanceof Date ? input.now : new Date();
    const admin = this.assertAdmin(input.admin);
    const action = String(input.action || '').trim();
    const allowedActions = [
      'waive_fee',
      'override_fee',
      'force_no_show',
      'force_rto_in_progress',
      'force_rto_completed',
      'cancel_job',
      'reinstate_search',
    ];
    if (!allowedActions.includes(action)) {
      throw new BadRequestException(`action must be one of ${allowedActions.join(', ')}`);
    }
    const reason = String(input.reason || '').trim();
    if (reason.length < 3 || reason.length > 500) {
      throw new BadRequestException('Admin override reason must be 3-500 characters');
    }
    const job = await this.loadJob(input.jobId, input.companyId);
    const companyId = String(job.companyId);
    const prevEdge = job.edgeCase ?? {};
    const actor: PolicyActor = { type: 'admin', id: admin.id, ...(admin.role ? { role: admin.role } : {}) };
    const auditBase = {
      companyId,
      actorId: admin.id,
      action: 'delivery.policy.admin_override',
      entity: 'delivery.job',
      entityId: job.jobId,
      before: {
        status: job.status,
        edgeCase: {
          unreachable: prevEdge.unreachable ?? null,
          rto: prevEdge.rto ?? null,
          waiversCount: Array.isArray(prevEdge.waivers) ? prevEdge.waivers.length : 0,
        },
      },
    };
    const overrideStamp = {
      action,
      reason,
      ...(input.note ? { note: String(input.note).slice(0, 500) } : {}),
      adminId: admin.id,
      at: now.toISOString(),
    };
    const appendOverride = (edge: Record<string, any>) => ({
      ...edge,
      adminOverrides: [...(Array.isArray(prevEdge.adminOverrides) ? prevEdge.adminOverrides : []), overrideStamp],
    });

    if (action === 'waive_fee') {
      const rtoCase = await this.findRtoCase(job);
      const existingFee = Number(
        rtoCase?.noShowFee || rtoCase?.returnFare || prevEdge.unreachable?.noShowFee || prevEdge.rto?.returnFare || calculateCancellationFee(job.pricingSnapshot, 'after_assign_before_pickup').fee,
      ) || 0;
      const waivedAmount = input.amount !== undefined ? normalizeMoneyAmount(input.amount, 'amount') : existingFee;
      const waitingFee =
        Number(rtoCase?.waitingFee ?? prevEdge.rto?.waitingFee ?? prevEdge.unreachable?.waitingFee ?? 0) || 0;
      const refundQuote = calculateJobRefundQuote({
        pricingSnapshot: job.pricingSnapshot,
        stage: this.refundStageFor(job, rtoCase ?? prevEdge.rto),
        cancellationFee: 0,
        rtoReturnFare: 0,
        waitingFee,
        feeWaived: true,
      });
      const waiver: WaiverRecord = {
        type: 'admin_waiver',
        reason,
        event: 'admin_override',
        waivedAmount,
        chargedAmount: 0,
        fullRefundEligible: true,
        appliedAt: now.toISOString(),
        adminId: admin.id,
        ...(input.note ? { note: String(input.note).slice(0, 500) } : {}),
      };
      let rtoId: string | undefined = rtoCase?.rtoId ?? prevEdge.rto?.rtoId ?? prevEdge.unreachable?.rtoId;
      if (rtoCase) {
        await this.saveRtoCase({
          existing: rtoCase,
          rtoId: rtoCase.rtoId,
          companyId,
          job,
          now,
          timelineEntry: { at: now.toISOString(), action: 'admin_override', override: overrideStamp, waiver },
          fields: {
            waiver,
            noShowFee: 0,
            returnFare: 0,
            waitingFee,
            refundQuote,
            feeBreakdown: {
              ...(rtoCase?.feeBreakdown && typeof rtoCase.feeBreakdown === 'object' ? rtoCase.feeBreakdown : {}),
              refundQuote,
              provisional: true,
              note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
            },
            overriddenBy: admin.id,
            overrideReason: reason,
          },
        });
      }
      const edgeCase = {
        ...appendOverride(prevEdge),
        waivers: [...(Array.isArray(prevEdge.waivers) ? prevEdge.waivers : []), waiver],
        feeWaived: { amount: waivedAmount, reason, adminId: admin.id, at: now.toISOString() },
        ...(prevEdge.rto || rtoCase ? { refundQuote, waitingFee } : {}),
      };
      const updated = await this.jobs.updateEdgeCase({ jobId: job.jobId, companyId, edgeCase, now });
      await this.writeAudit({
        ...auditBase,
        after: {
          override: { ...overrideStamp, waivedAmount },
          status: updated.status,
          waiver,
          rtoId,
          rtoStatus: rtoCase?.status,
          waitingFee,
          refundQuote,
          provisional: true,
        },
      });
      return {
        jobId: job.jobId,
        companyId,
        status: updated.status,
        event: 'admin_override',
        action,
        auditAction: 'delivery.policy.admin_override',
        adminId: admin.id,
        reason,
        waiver,
        waivers: [waiver],
        rtoId,
        rtoStatus: rtoCase?.status,
        waitingFee,
        refundQuote,
        customerCancellationFee: 0,
        fullRefundEligible: true,
        beforeStatus: job.status,
        afterStatus: updated.status,
      };
    }

    if (action === 'override_fee') {
      if (input.amount === undefined) throw new BadRequestException('amount is required for override_fee');
      const amount = normalizeMoneyAmount(input.amount, 'amount');
      const existingRto = await this.findRtoCase(job);
      const waitingFee =
        Number(existingRto?.waitingFee ?? prevEdge.rto?.waitingFee ?? prevEdge.unreachable?.waitingFee ?? 0) || 0;
      const refundStage = this.refundStageFor(job, existingRto ?? prevEdge.rto);
      const refundQuote = calculateJobRefundQuote({
        pricingSnapshot: job.pricingSnapshot,
        stage: refundStage,
        ...(refundStage === 'after_assign_before_pickup'
          ? { cancellationFee: calculateCancellationFee(job.pricingSnapshot, 'after_assign_before_pickup').fee }
          : { rtoReturnFare: Number(existingRto?.returnFare ?? prevEdge.rto?.returnFare ?? 0) || 0 }),
        waitingFee,
        feeOverride: amount,
      });
      const feeOverride = {
        amount,
        reason,
        adminId: admin.id,
        at: now.toISOString(),
        ...(input.note ? { note: String(input.note).slice(0, 500) } : {}),
      };
      if (existingRto) {
        await this.saveRtoCase({
          existing: existingRto,
          rtoId: existingRto.rtoId,
          companyId,
          job,
          now,
          timelineEntry: { at: now.toISOString(), action: 'admin_override', override: overrideStamp, feeOverride },
          fields: {
            refundQuote,
            feeBreakdown: {
              ...(existingRto.feeBreakdown && typeof existingRto.feeBreakdown === 'object'
                ? existingRto.feeBreakdown
                : {}),
              feeOverride,
              refundQuote,
              provisional: true,
              note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
            },
            overriddenBy: admin.id,
            overrideReason: reason,
          },
        });
      }
      const edgeCase = {
        ...appendOverride(prevEdge),
        adminFeeOverride: feeOverride,
        refundQuote,
        waitingFee,
      };
      const updated = await this.jobs.updateEdgeCase({ jobId: job.jobId, companyId, edgeCase, now });
      await this.writeAudit({
        ...auditBase,
        after: {
          override: { ...overrideStamp, amount },
          status: updated.status,
          feeOverride,
          refundQuote,
          provisional: true,
        },
      });
      return {
        jobId: job.jobId,
        companyId,
        status: updated.status,
        event: 'admin_override',
        action,
        auditAction: 'delivery.policy.admin_override',
        adminId: admin.id,
        reason,
        feeOverride,
        waitingFee,
        refundQuote,
        beforeStatus: job.status,
        afterStatus: updated.status,
      };
    }

    if (action === 'force_no_show') {
      if (job.status !== 'arrived_pickup') {
        throw new ConflictException({
          code: 'ADMIN_OVERRIDE_NOT_APPLICABLE',
          message: `force_no_show requires job status arrived_pickup (current ${job.status})`,
        });
      }
      const feeCalc = calculateCancellationFee(job.pricingSnapshot, 'after_assign_before_pickup');
      const waive = input.feeWaived === true;
      const noShowFee = waive ? 0 : input.amount !== undefined ? normalizeMoneyAmount(input.amount, 'amount') : feeCalc.fee;
      const waiver: WaiverRecord | null = waive
        ? {
            type: 'admin_waiver',
            reason,
            event: 'admin_override',
            waivedAmount: feeCalc.fee,
            chargedAmount: 0,
            fullRefundEligible: true,
            appliedAt: now.toISOString(),
            adminId: admin.id,
            provisional: true,
          }
        : null;
      const rtoId = String(prevEdge.unreachable?.rtoId ?? prevEdge.rto?.rtoId ?? `rto_${job.jobId}_${now.getTime().toString(36)}`);
      const existingRto = await this.findRtoCase(job);
      const waitingFee = prevEdge.unreachable?.active
        ? calculateWaitingFee({
            pricingSnapshot: job.pricingSnapshot,
            waitingMinutes: this.waitingMinutesSince(
              prevEdge.unreachable.timerStartedAt,
              now,
              prevEdge.unreachable.timerMinutes ?? 10,
            ),
            stage: 'pickup',
            env,
          }).waitingFee
        : Number(existingRto?.waitingFee ?? prevEdge.rto?.waitingFee ?? 0) || 0;
      const refundQuote = calculateJobRefundQuote({
        pricingSnapshot: job.pricingSnapshot,
        stage: 'after_assign_before_pickup',
        cancellationFee: noShowFee,
        waitingFee,
        feeWaived: waive,
      });
      await this.saveRtoCase({
        ...(existingRto ? { existing: existingRto } : {}),
        rtoId,
        companyId,
        job,
        now,
        timelineEntry: { at: now.toISOString(), action: 'admin_force_no_show', override: overrideStamp },
        fields: {
          stopId: prevEdge.unreachable?.stopId ?? `stop_${job.jobId}_pickup`,
          reason: prevEdge.unreachable?.reason ?? 'customer_unreachable',
          stage: 'pickup',
          status: 'no_show',
          attempts: prevEdge.unreachable?.attempts ?? existingRto?.attempts ?? [],
          noShowFee,
          waitingFee,
          returnFare: 0,
          refundQuote,
          ...(waiver ? { waiver } : {}),
          proofRefs: existingRto?.proofRefs ?? [],
          resolvedAt: now,
          overriddenBy: admin.id,
          overrideReason: reason,
          feeBreakdown: {
            ...(existingRto?.feeBreakdown && typeof existingRto.feeBreakdown === 'object'
              ? existingRto.feeBreakdown
              : {}),
            noShowFee: feeCalc,
            refundQuote,
            provisional: true,
            note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
          },
        },
      });
      const edgeCase: Record<string, any> = {
        ...appendOverride(prevEdge),
        ...(prevEdge.unreachable
          ? {
              unreachable: {
                ...prevEdge.unreachable,
                active: false,
                outcome: 'no_show',
                resolvedAt: now.toISOString(),
                noShowFee,
                waitingFee,
                overridden: true,
              },
            }
          : {}),
        rto: {
          ...(prevEdge.rto ?? {}),
          rtoId,
          stage: 'pickup',
          status: 'no_show',
          resolvedAt: now.toISOString(),
          noShowFee,
          waitingFee,
          refundQuote,
          returnFare: 0,
          waiver,
          overriddenBy: admin.id,
          overrideReason: reason,
        },
        ...(waiver
          ? { waivers: [...(Array.isArray(prevEdge.waivers) ? prevEdge.waivers : []), waiver] }
          : {}),
      };
      const updated = await this.jobs.transitionJob({
        jobId: job.jobId,
        companyId,
        from: 'arrived_pickup',
        to: 'failed',
        actor,
        reason: 'ADMIN_FORCED_NO_SHOW',
        note: input.note ?? reason,
        patch: { edgeCase },
        now,
      });
      await this.writeAudit({
        ...auditBase,
        after: {
          override: { ...overrideStamp, noShowFee, waitingFee, feeWaived: waive },
          status: updated.status,
          rtoId,
          rtoStatus: 'no_show',
          waiver,
          refundQuote,
          provisional: true,
        },
      });
      return {
        jobId: job.jobId,
        companyId,
        status: updated.status,
        event: 'admin_override',
        action,
        auditAction: 'delivery.policy.admin_override',
        adminId: admin.id,
        reason,
        rtoId,
        rtoStatus: 'no_show',
        noShowFee,
        waitingFee,
        refundQuote,
        fee: { ...feeCalc, chargedAmount: refundQuote.totalCharged, waitingFee, refundQuote },
        customerCancellationFee: refundQuote.totalCharged,
        waiver,
        beforeStatus: job.status,
        afterStatus: updated.status,
      };
    }

    if (action === 'force_rto_in_progress') {
      if (job.status !== 'arrived_drop') {
        throw new ConflictException({
          code: 'ADMIN_OVERRIDE_NOT_APPLICABLE',
          message: `force_rto_in_progress requires job status arrived_drop (current ${job.status})`,
        });
      }
      const unreachable = prevEdge.unreachable;
      if (!unreachable || unreachable.active !== true || unreachable.stage !== 'drop') {
        throw new ConflictException({
          code: 'NO_ACTIVE_UNREACHABLE_TIMER',
          message: 'No active drop-stage waiting timer exists for this job',
        });
      }
      const rtoCalc = calculateRtoReturnFare(job.pricingSnapshot, env);
      const waitingFee = calculateWaitingFee({
        pricingSnapshot: job.pricingSnapshot,
        waitingMinutes: this.waitingMinutesSince(
          unreachable.timerStartedAt,
          now,
          unreachable.timerMinutes ?? 10,
        ),
        stage: 'drop',
        env,
      }).waitingFee;
      const rtoFareBreakdown = calculateRtoFareBreakdown({
        pricingSnapshot: job.pricingSnapshot,
        waitingFee,
        env,
      });
      const refundQuote = calculateJobRefundQuote({
        pricingSnapshot: job.pricingSnapshot,
        stage: 'after_pickup',
        rtoReturnFare: rtoCalc.returnFare,
        waitingFee,
      });
      const returnOtp = await this.issueRtoReturnOtp(job, env, now);
      const expiresAtIso = this.isoDate(returnOtp.returnOtpExpiresAt);
      const rtoId = String(
        unreachable.rtoId ??
          prevEdge.rto?.rtoId ??
          `rto_${job.jobId}_${now.getTime().toString(36)}`,
      );
      const existingRto = await this.findRtoCase(job);
      const feeBreakdown = {
        ...(existingRto?.feeBreakdown && typeof existingRto.feeBreakdown === 'object'
          ? existingRto.feeBreakdown
          : {}),
        returnFare: rtoCalc,
        rtoFareBreakdown,
        refundQuote,
        provisional: true,
        note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
      };
      await this.saveRtoCase({
        ...(existingRto ? { existing: existingRto } : {}),
        rtoId,
        companyId,
        job,
        now,
        timelineEntry: {
          at: now.toISOString(),
          action: 'rto_started',
          stage: 'drop',
          override: overrideStamp,
          returnOtpRequired: true,
        },
        fields: {
          stopId: unreachable.stopId ?? `stop_${job.jobId}_drop`,
          reason: unreachable.reason ?? 'customer_unreachable',
          stage: 'drop',
          status: 'rto_in_progress',
          timerStartedAt: unreachable.timerStartedAt ? new Date(unreachable.timerStartedAt) : now,
          timerDeadlineAt: unreachable.deadlineAt ? new Date(unreachable.deadlineAt) : now,
          attempts: unreachable.attempts ?? existingRto?.attempts ?? [],
          returnFare: rtoCalc.returnFare,
          noShowFee: 0,
          waitingFee,
          refundQuote,
          waiver: {},
          proofRefs: existingRto?.proofRefs ?? [],
          feeBreakdown,
          ...returnOtp,
          overriddenBy: admin.id,
          overrideReason: reason,
          ...(input.note ? { notes: String(input.note).slice(0, 500) } : {}),
        },
      });
      const edgeCase: Record<string, any> = {
        ...appendOverride(prevEdge),
        unreachable: {
          ...unreachable,
          active: false,
          outcome: 'rto_in_progress',
          resolvedAt: now.toISOString(),
          overridden: true,
        },
        rto: {
          ...(prevEdge.rto ?? {}),
          rtoId,
          stage: 'drop',
          status: 'rto_in_progress',
          reason: unreachable.reason ?? 'customer_unreachable',
          startedAt: prevEdge.rto?.startedAt ?? now.toISOString(),
          returnFare: rtoCalc.returnFare,
          waitingFee,
          returnFareBreakdown: rtoCalc,
          refundQuote,
          waiver: null,
          returnOtpRequired: true,
          returnOtpExpiresAt: expiresAtIso,
          overriddenBy: admin.id,
          overrideReason: reason,
        },
      };
      const updated = await this.jobs.transitionJob({
        jobId: job.jobId,
        companyId,
        from: 'arrived_drop',
        to: 'rto_in_progress',
        actor,
        reason: 'ADMIN_FORCED_RTO_START',
        note: input.note ?? reason,
        patch: { edgeCase },
        now,
      });
      await this.writeAudit({
        ...auditBase,
        after: {
          override: overrideStamp,
          status: updated.status,
          rtoId,
          rtoStatus: 'rto_in_progress',
          returnFare: rtoCalc.returnFare,
          waitingFee,
          refundQuote,
          returnOtpRequired: true,
          returnOtpExpiresAt: expiresAtIso,
          provisional: true,
        },
      });
      return {
        jobId: job.jobId,
        companyId,
        status: updated.status,
        event: 'admin_override',
        action,
        auditAction: 'delivery.policy.admin_override',
        adminId: admin.id,
        reason,
        rtoId,
        rtoStatus: 'rto_in_progress',
        stage: 'drop',
        returnFare: rtoCalc.returnFare,
        waitingFee,
        refundQuote,
        feeBreakdown,
        returnOtpRequired: true,
        returnOtpExpiresAt: expiresAtIso,
        proofRefs: existingRto?.proofRefs ?? [],
        fee: { ...rtoCalc, chargedAmount: refundQuote.totalCharged, waitingFee, refundQuote },
        beforeStatus: job.status,
        afterStatus: updated.status,
      };
    }

    if (action === 'force_rto_completed') {
      if (job.status !== 'rto_in_progress') {
        throw new ConflictException({
          code: 'ADMIN_OVERRIDE_NOT_APPLICABLE',
          message: `force_rto_completed requires job status rto_in_progress (current ${job.status})`,
        });
      }
      const existingRto = await this.findRtoCase(job);
      const rtoId = String(prevEdge.rto?.rtoId ?? existingRto?.rtoId ?? `rto_${job.jobId}_${now.getTime().toString(36)}`);
      const proofRefs = existingRto?.proofRefs ?? prevEdge.rto?.proofRefs ?? [];
      const returnFare = Number(existingRto?.returnFare ?? prevEdge.rto?.returnFare ?? 0);
      const waitingFee = Number(existingRto?.waitingFee ?? prevEdge.rto?.waitingFee ?? 0) || 0;
      const waiver =
        existingRto?.waiver && Object.keys(existingRto.waiver).length
          ? existingRto.waiver
          : prevEdge.rto?.waiver ?? null;
      const feeWaived = Boolean(
        waiver &&
          (Number(waiver.chargedAmount ?? 0) === 0 ||
            waiver.type === 'return_fare' ||
            waiver.type === 'admin_waiver'),
      );
      const rtoFareBreakdown = calculateRtoFareBreakdown({
        pricingSnapshot: job.pricingSnapshot,
        waitingFee,
        env,
      });
      const refundQuote = calculateJobRefundQuote({
        pricingSnapshot: job.pricingSnapshot,
        stage: 'after_pickup',
        rtoReturnFare: returnFare,
        waitingFee,
        feeWaived,
      });
      const feeBreakdown = {
        ...(existingRto?.feeBreakdown && typeof existingRto.feeBreakdown === 'object'
          ? existingRto.feeBreakdown
          : {}),
        rtoFareBreakdown,
        refundQuote,
        provisional: true,
        note: EDGE_CASE_POLICY_PROVISIONAL_NOTE,
      };
      const returnOtpOverride = existingRto?.returnOtpRequired === true && !existingRto?.returnOtpConsumedAt;
      await this.saveRtoCase({
        ...(existingRto ? { existing: existingRto } : {}),
        rtoId,
        companyId,
        job,
        now,
        timelineEntry: {
          at: now.toISOString(),
          action: 'admin_force_rto_completed',
          override: overrideStamp,
          refundQuote,
          returnOtpOverride,
        },
        fields: {
          status: 'rto_completed',
          proofRefs,
          returnFare,
          waitingFee,
          waiver: waiver ?? {},
          refundQuote,
          feeBreakdown,
          resolvedAt: now,
          completedAt: now,
          ...(returnOtpOverride ? { returnOtpConsumedAt: now } : {}),
          overriddenBy: admin.id,
          overrideReason: reason,
        },
      });
      const edgeCase = {
        ...appendOverride(prevEdge),
        rto: {
          ...(prevEdge.rto ?? {}),
          rtoId,
          active: false,
          status: 'rto_completed',
          completedAt: now.toISOString(),
          proofRefs,
          returnFare,
          waitingFee,
          refundQuote,
          ...(returnOtpOverride ? { returnOtpOverride: true, returnOtpConsumedAt: now.toISOString() } : {}),
          overriddenBy: admin.id,
          overrideReason: reason,
        },
      };
      const updated = await this.jobs.transitionJob({
        jobId: job.jobId,
        companyId,
        from: 'rto_in_progress',
        to: 'rto_completed',
        actor,
        reason: 'ADMIN_FORCED_RTO_COMPLETED',
        note: input.note ?? reason,
        patch: { edgeCase },
        now,
      });
      await this.writeAudit({
        ...auditBase,
        after: {
          override: overrideStamp,
          status: updated.status,
          rtoId,
          rtoStatus: 'rto_completed',
          proofRefs,
          returnFare,
          waitingFee,
          refundQuote,
          returnOtpOverride,
          provisional: true,
        },
      });
      return {
        jobId: job.jobId,
        companyId,
        status: updated.status,
        event: 'admin_override',
        action,
        auditAction: 'delivery.policy.admin_override',
        adminId: admin.id,
        reason,
        rtoId,
        rtoStatus: 'rto_completed',
        proofRefs,
        returnFare,
        waitingFee,
        refundQuote,
        feeBreakdown,
        returnOtpOverride,
        returnOtpRequired: existingRto?.returnOtpRequired === true,
        fee: {
          chargedAmount: refundQuote.totalCharged,
          returnFare,
          waitingFee,
          waiver,
          refundQuote,
        },
        beforeStatus: job.status,
        afterStatus: updated.status,
      };
    }

    if (action === 'cancel_job') {
      const allowedStatuses = ['quoted', 'booked', 'searching_rider', 'rider_assigned', 'en_route_pickup', 'arrived_pickup'];
      if (!allowedStatuses.includes(job.status)) {
        throw new ConflictException({
          code: 'ADMIN_OVERRIDE_NOT_APPLICABLE',
          message: `cancel_job is only allowed before pickup (current status ${job.status})`,
        });
      }
      const feeCalc = calculateCancellationFee(job.pricingSnapshot, 'after_assign_before_pickup');
      const waiver: WaiverRecord = {
        type: 'cancellation_fee',
        reason,
        event: 'admin_override',
        waivedAmount: input.amount !== undefined ? normalizeMoneyAmount(input.amount, 'amount') : feeCalc.fee,
        chargedAmount: 0,
        fullRefundEligible: true,
        appliedAt: now.toISOString(),
        adminId: admin.id,
        provisional: true,
      };
      const existingRto = await this.findRtoCase(job);
      if (existingRto && ['timer_running', 'rto_in_progress'].includes(existingRto.status)) {
        await this.saveRtoCase({
          existing: existingRto,
          rtoId: existingRto.rtoId,
          companyId,
          job,
          now,
          timelineEntry: { at: now.toISOString(), action: 'admin_cancelled', override: overrideStamp },
          fields: { status: 'cancelled', resolvedAt: now, overriddenBy: admin.id, overrideReason: reason, waiver },
        });
      }
      const edgeCase = {
        ...appendOverride(prevEdge),
        ...(prevEdge.unreachable?.active
          ? { unreachable: { ...prevEdge.unreachable, active: false, outcome: 'admin_cancelled', resolvedAt: now.toISOString() } }
          : {}),
        waivers: [...(Array.isArray(prevEdge.waivers) ? prevEdge.waivers : []), waiver],
      };
      const updated = await this.jobs.transitionJob({
        jobId: job.jobId,
        companyId,
        from: job.status,
        to: 'cancelled_by_customer',
        actor,
        reason: 'ADMIN_CANCELLED',
        note: input.note ?? reason,
        patch: { edgeCase },
        now,
      });
      await this.writeAudit({
        ...auditBase,
        after: {
          override: { ...overrideStamp, cancellationFee: 0 },
          status: updated.status,
          waiver,
          rtoStatus: existingRto ? 'cancelled' : undefined,
        },
      });
      return {
        jobId: job.jobId,
        companyId,
        status: updated.status,
        event: 'admin_override',
        action,
        auditAction: 'delivery.policy.admin_override',
        adminId: admin.id,
        reason,
        waiver,
        customerCancellationFee: 0,
        fullRefundEligible: true,
        beforeStatus: job.status,
        afterStatus: updated.status,
      };
    }

    // reinstate_search
    if (!['no_rider_found', 'cancelled_by_rider'].includes(job.status)) {
      throw new ConflictException({
        code: 'ADMIN_OVERRIDE_NOT_APPLICABLE',
        message: `reinstate_search requires job status no_rider_found or cancelled_by_rider (current ${job.status})`,
      });
    }
    const edgeCase = {
      ...appendOverride(prevEdge),
      ...(prevEdge.noRider ? { noRider: { ...prevEdge.noRider, active: false, resolution: 'admin_reinstate_search' } } : {}),
      ...(prevEdge.selfFail ? { selfFail: { ...prevEdge.selfFail, active: false, reinstated: true } } : {}),
    };
    const updated = await this.jobs.transitionJob({
      jobId: job.jobId,
      companyId,
      from: job.status,
      to: 'searching_rider',
      actor,
      reason: 'ADMIN_REINSTATE_SEARCH',
      note: input.note ?? reason,
      patch: { edgeCase },
      now,
    });
    await this.writeAudit({
      ...auditBase,
      after: { override: overrideStamp, status: updated.status },
    });
    return {
      jobId: job.jobId,
      companyId,
      status: updated.status,
      event: 'admin_override',
      action,
      auditAction: 'delivery.policy.admin_override',
      adminId: admin.id,
      reason,
      beforeStatus: job.status,
      afterStatus: updated.status,
      fee: { chargedAmount: 0, waverNote: EDGE_CASE_POLICY_PROVISIONAL_NOTE },
    };
  }
}
