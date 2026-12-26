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
import type { DeliveryActionAckDto } from '../contracts/common.dto';
import type { RiderHandoverOtpResendDto } from '../contracts/rider.dto';
import { DeliveryProvidersService } from '../providers/delivery-providers.service';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import {
  generateDeliveryJobOtp,
  hashDeliveryJobOtp,
  normalizeDeliveryJobOtpChannel,
  resolveDeliveryJobOtpMaxAttempts,
  resolveDeliveryJobOtpMaxResends,
  resolveDeliveryJobOtpResendCooldownSec,
  resolveDeliveryJobOtpTtlSeconds,
  validateDeliveryJobOtpCode,
  verifyDeliveryJobOtpHash,
  type DeliveryJobOtpChannel,
  type DeliveryJobOtpStage,
} from '../jobs/delivery-job-otp';

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function asDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function cleanId(value: unknown, label: string): string {
  const id = String(value ?? '').trim();
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

/** Normalize an Indian mobile number to 10 digits (accepts +91/91 prefixes, strips punctuation). */
export function normalizeOtpRecipientPhone(value: unknown): string | undefined {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    const ten = digits.slice(2);
    return /^[6-9]\d{9}$/.test(ten) ? ten : undefined;
  }
  return /^[6-9]\d{9}$/.test(digits) ? digits : undefined;
}

interface StageFields {
  label: string;
  prefix: string;
  purpose: string;
  hashField: string;
  expiresField: string;
  attemptsField: string;
  consumedField: string;
  sentAtField: string;
  channelField: string;
  resendCountField: string;
}

function stageFields(stage: DeliveryJobOtpStage): StageFields {
  return stage === 'pickup'
    ? {
        label: 'Pickup',
        prefix: 'PICKUP',
        purpose: 'handover_pickup',
        hashField: 'pickupOtpHash',
        expiresField: 'pickupOtpExpiresAt',
        attemptsField: 'pickupOtpAttempts',
        consumedField: 'pickupOtpConsumedAt',
        sentAtField: 'pickupOtpSentAt',
        channelField: 'pickupOtpChannel',
        resendCountField: 'pickupOtpResendCount',
      }
    : {
        label: 'Drop',
        prefix: 'DROP',
        purpose: 'handover_drop',
        hashField: 'dropOtpHash',
        expiresField: 'dropOtpExpiresAt',
        attemptsField: 'dropOtpAttempts',
        consumedField: 'dropOtpConsumedAt',
        sentAtField: 'dropOtpSentAt',
        channelField: 'dropOtpChannel',
        resendCountField: 'dropOtpResendCount',
      };
}

export interface HandoverOtpDeliveryOutcome {
  stage: DeliveryJobOtpStage;
  channel: DeliveryJobOtpChannel;
  delivered: boolean;
  provider?: string;
  messageId?: string;
  devMode?: boolean;
  errorCode?: string;
}

export interface DeliverInitialHandoverOtpsInput {
  companyId: string;
  jobId: string;
  job: any;
  pickupOtp?: string;
  dropOtp?: string;
  channel?: DeliveryJobOtpChannel;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface VerifyHandoverOtpInput {
  companyId: string;
  jobId: string;
  stage: DeliveryJobOtpStage;
  otp: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface VerifyHandoverOtpResult {
  verified: true;
  consumed: true;
  verifiedAt: Date;
}

export interface PreverifyHandoverOtpResult {
  verified: true;
  consumed: false;
  verifiedAt: Date;
}

/**
 * Handover OTP service (Chunk 6.1): pickup/drop OTP lifecycle on top of the
 * Chunk 5.8 hashed fields.
 *
 * - At-rest hashes only (keyed HMAC-SHA256), TTL, attempt limit, single-use
 *   consumption and per-stage resend cooldown/max-resend limits.
 * - Per-channel delivery through the OtpProvider adapter (`sms` default or
 *   `whatsapp`); dev adapter is deterministic no-op outside production and
 *   production fails closed when no live provider is configured.
 * - Raw OTPs are handed to the provider only and never persisted, logged,
 *   returned in responses or written to audit rows.
 */
@Injectable()
export class HandoverOtpService {
  private readonly logger = new Logger(HandoverOtpService.name);

  constructor(
    @InjectModel(DeliveryJob.name) private readonly jobs: Model<DeliveryJobDocument>,
    private readonly providers: DeliveryProvidersService,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async loadJob(companyId: string, jobId: string): Promise<any> {
    const job: any = plain(await this.jobs.findOne({ companyId, jobId }).lean());
    if (!job) {
      throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId });
    }
    return job;
  }

  private recipientPhone(job: any, stage: DeliveryJobOtpStage): string | undefined {
    const stops = Array.isArray(job?.stops) ? job.stops : [];
    const stop = stops.find((entry: any) => String(entry?.type) === stage);
    const stageDoc = stage === 'pickup' ? job?.pickup : job?.drop;
    const candidates = [
      stageDoc?.contactPhone,
      stop?.contact?.phone,
      stageDoc?.phone,
      stageDoc?.contact?.phone,
      job?.customerContact?.phone,
    ];
    for (const candidate of candidates) {
      const normalized = normalizeOtpRecipientPhone(candidate);
      if (normalized) return normalized;
    }
    return undefined;
  }

  private async writeAudit(entry: Parameters<AuditLogService['write']>[0]): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`handover OTP audit write failed: ${error?.message || error}`);
    }
  }

  private async sendViaProvider(input: {
    companyId: string;
    jobId: string;
    stage: DeliveryJobOtpStage;
    phone: string;
    otp: string;
    channel: DeliveryJobOtpChannel;
    purpose: string;
  }): Promise<{ delivered: boolean; provider?: string; messageId?: string; devMode?: boolean }> {
    const provider = (this.providers as any)?.otp;
    if (!provider || typeof provider.sendOtp !== 'function') {
      throw new ServiceUnavailableException({
        code: 'OTP_PROVIDER_UNAVAILABLE',
        message: 'OTP delivery provider is not configured',
      });
    }
    const result = await provider.sendOtp({
      phone: input.phone,
      code: input.otp,
      channel: input.channel,
      purpose: input.purpose,
    });
    const delivered = result?.delivered !== false;
    // Deliberately omit provider.fixtureCode from returned metadata/audit/logs.
    return {
      delivered,
      ...(result?.provider ? { provider: String(result.provider) } : {}),
      ...(result?.messageId ? { messageId: String(result.messageId) } : {}),
      ...(result?.devMode !== undefined ? { devMode: Boolean(result.devMode) } : {}),
    };
  }

  /**
   * Best-effort initial delivery of pickup + drop OTPs at job creation.
   * Never throws: provider outages leave the hashed OTP usable for resend.
   */
  async deliverInitialOtps(
    input: DeliverInitialHandoverOtpsInput,
  ): Promise<{ pickup?: HandoverOtpDeliveryOutcome; drop?: HandoverOtpDeliveryOutcome }> {
    const companyId = cleanId(input?.companyId, 'companyId');
    const jobId = cleanId(input?.jobId, 'jobId');
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const channel = normalizeDeliveryJobOtpChannel(input.channel, 'sms');
    const out: { pickup?: HandoverOtpDeliveryOutcome; drop?: HandoverOtpDeliveryOutcome } = {};
    const job: any = input.job ?? {};
    for (const stage of ['pickup', 'drop'] as const) {
      const otp = stage === 'pickup' ? input.pickupOtp : input.dropOtp;
      if (!otp || !/^\d{4,6}$/.test(String(otp))) continue;
      const fields = stageFields(stage);
      const phone = this.recipientPhone(job, stage);
      if (!phone) {
        out[stage] = { stage, channel, delivered: false, errorCode: 'RECIPIENT_UNAVAILABLE' };
        continue;
      }
      try {
        const delivery = await this.sendViaProvider({
          companyId,
          jobId,
          stage,
          phone,
          otp: String(otp),
          channel,
          purpose: fields.purpose,
        });
        if (!delivery.delivered) {
          out[stage] = { stage, channel, ...delivery, delivered: false, errorCode: 'OTP_DELIVERY_FAILED' };
          await this.writeAudit({
            companyId,
            action: 'delivery.otp.delivery_failed',
            entity: 'delivery.job',
            entityId: jobId,
            after: { stage, channel, provider: delivery.provider ?? null, reason: 'OTP_DELIVERY_FAILED' },
          });
          continue;
        }
        try {
          await this.jobs.updateOne(
            { companyId, jobId },
            { $set: { [fields.sentAtField]: now, [fields.channelField]: channel } },
          );
        } catch {
          /* persisted delivery metadata is best-effort; OTP hash remains valid */
        }
        out[stage] = { stage, channel, ...delivery, delivered: true };
        await this.writeAudit({
          companyId,
          action: 'delivery.otp.sent',
          entity: 'delivery.job',
          entityId: jobId,
          after: {
            stage,
            channel,
            provider: delivery.provider ?? null,
            messageId: delivery.messageId ?? null,
            devMode: delivery.devMode === true,
          },
        });
      } catch (error: any) {
        out[stage] = {
          stage,
          channel,
          delivered: false,
          errorCode: error?.response?.code || error?.code || 'PROVIDER_ERROR',
        };
        await this.writeAudit({
          companyId,
          action: 'delivery.otp.delivery_failed',
          entity: 'delivery.job',
          entityId: jobId,
          after: {
            stage,
            channel,
            reason: String(error?.response?.code || error?.message || 'provider_error'),
          },
        });
      }
    }
    return out;
  }

  /**
   * Verify a pickup/drop handover OTP and consume it atomically (single-use).
   * Wrong attempts increment the stage counter; at the limit the OTP locks
   * out (429) until support/resend reissues a fresh code.
   */
  async verifyAndConsume(input: VerifyHandoverOtpInput): Promise<VerifyHandoverOtpResult> {
    const companyId = cleanId(input?.companyId, 'companyId');
    const jobId = cleanId(input?.jobId, 'jobId');
    const stage = String(input?.stage ?? '') as DeliveryJobOtpStage;
    if (stage !== 'pickup' && stage !== 'drop') {
      throw new BadRequestException("stage must be 'pickup' or 'drop'");
    }
    const otp = validateDeliveryJobOtpCode(input?.otp);
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const env = input.env ?? process.env;
    const fields = stageFields(stage);
    const job = await this.loadJob(companyId, jobId);

    if (job[fields.consumedField]) {
      throw new ConflictException({
        code: `${fields.prefix}_OTP_ALREADY_USED`,
        message: `${fields.label} OTP has already been used`,
        jobId,
        stage,
      });
    }
    const stops = Array.isArray(job.stops) ? job.stops : [];
    const stop = stops.find((entry: any) => String(entry?.type) === stage);
    const storedHash = String(job[fields.hashField] ?? stop?.otpHash ?? '').trim();
    if (!storedHash) {
      throw new ConflictException({
        code: `${fields.prefix}_OTP_NOT_ISSUED`,
        message: `${fields.label} OTP is not available for this job; contact support`,
        jobId,
        stage,
      });
    }
    const expiresAt = asDate(job[fields.expiresField]);
    if (expiresAt && expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestException({
        code: `${fields.prefix}_OTP_EXPIRED`,
        message: `${fields.label} OTP has expired; request a resend or contact support`,
        jobId,
        stage,
        expiresAt: expiresAt.toISOString(),
      });
    }
    const maxAttempts = resolveDeliveryJobOtpMaxAttempts(env);
    const priorAttempts = Number(job[fields.attemptsField] ?? 0) || 0;
    if (priorAttempts >= maxAttempts) {
      throw new HttpException(
        {
          code: `${fields.prefix}_OTP_ATTEMPTS_EXCEEDED`,
          message: 'Too many invalid OTP attempts; request a resend or contact support',
          statusCode: 429,
          jobId,
          stage,
          maxAttempts,
        },
        429,
      );
    }
    const matches = verifyDeliveryJobOtpHash(
      { companyId, jobId, stage, otp },
      storedHash,
      env,
    );
    if (!matches) {
      const nextAttempts = priorAttempts + 1;
      try {
        await this.jobs.findOneAndUpdate(
          {
            companyId,
            jobId,
            [fields.consumedField]: { $exists: false },
          },
          { $set: { [fields.attemptsField]: nextAttempts } },
          { new: true },
        );
      } catch {
        /* attempt counter is best-effort; rejection below still applies */
      }
      await this.writeAudit({
        companyId,
        actorId: String(job.assignment?.riderId ?? ''),
        action: 'delivery.proof.otp_failed',
        entity: 'delivery.job',
        entityId: jobId,
        after: { stage, attempts: nextAttempts, maxAttempts },
      });
      if (nextAttempts >= maxAttempts) {
        throw new HttpException(
          {
            code: `${fields.prefix}_OTP_ATTEMPTS_EXCEEDED`,
            message: 'Too many invalid OTP attempts; request a resend or contact support',
            statusCode: 429,
            jobId,
            stage,
            maxAttempts,
          },
          429,
        );
      }
      throw new UnauthorizedException({
        code: `${fields.prefix}_OTP_INVALID`,
        message: `Invalid ${fields.label.toLowerCase()} OTP`,
        jobId,
        stage,
        remainingAttempts: maxAttempts - nextAttempts,
      });
    }

    // Single-use atomic consume: only one verifier can clear the hash.
    const consumed = plain(
      await this.jobs.findOneAndUpdate(
        {
          companyId,
          jobId,
          [fields.consumedField]: { $exists: false },
          [fields.hashField]: storedHash,
        },
        {
          $set: { [fields.consumedField]: now },
          $unset: { [fields.hashField]: 1, [fields.expiresField]: 1 },
        },
        { new: true },
      ),
    );
    if (!consumed) {
      throw new ConflictException({
        code: `${fields.prefix}_OTP_ALREADY_USED`,
        message: `${fields.label} OTP has already been used`,
        jobId,
        stage,
      });
    }
    await this.writeAudit({
      companyId,
      actorId: String(job.assignment?.riderId ?? ''),
      action: 'delivery.proof.otp_verified',
      entity: 'delivery.job',
      entityId: jobId,
      after: { stage, jobId, consumedAt: now.toISOString() },
    });
    return { verified: true, consumed: true, verifiedAt: now };
  }

  /**
   * Non-consuming handover OTP check for public customer proof verification
   * (Chunk 6.8): applies the same TTL/attempt-lockout rules and audits, but
   * never clears/consumes the hash so the authoritative rider handover flow
   * still consumes it exactly once. Successful check does not reset attempts.
   */
  async verifyWithoutConsume(input: VerifyHandoverOtpInput): Promise<PreverifyHandoverOtpResult> {
    const companyId = cleanId(input?.companyId, 'companyId');
    const jobId = cleanId(input?.jobId, 'jobId');
    const stage = String(input?.stage ?? '') as DeliveryJobOtpStage;
    if (stage !== 'pickup' && stage !== 'drop') {
      throw new BadRequestException("stage must be 'pickup' or 'drop'");
    }
    const otp = validateDeliveryJobOtpCode(input?.otp);
    const now = input.now instanceof Date && Number.isFinite(input.now.getTime()) ? input.now : new Date();
    const env = input.env ?? process.env;
    const fields = stageFields(stage);
    const job = await this.loadJob(companyId, jobId);

    if (job[fields.consumedField]) {
      throw new ConflictException({
        code: `${fields.prefix}_OTP_ALREADY_USED`,
        message: `${fields.label} OTP has already been used`,
        jobId,
        stage,
      });
    }
    const stops = Array.isArray(job.stops) ? job.stops : [];
    const stop = stops.find((entry: any) => String(entry?.type) === stage);
    const storedHash = String(job[fields.hashField] ?? stop?.otpHash ?? '').trim();
    if (!storedHash) {
      throw new ConflictException({
        code: `${fields.prefix}_OTP_NOT_ISSUED`,
        message: `${fields.label} OTP is not available for this job; contact support`,
        jobId,
        stage,
      });
    }
    const expiresAt = asDate(job[fields.expiresField]);
    if (expiresAt && expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestException({
        code: `${fields.prefix}_OTP_EXPIRED`,
        message: `${fields.label} OTP has expired; request a resend or contact support`,
        jobId,
        stage,
        expiresAt: expiresAt.toISOString(),
      });
    }
    const maxAttempts = resolveDeliveryJobOtpMaxAttempts(env);
    const priorAttempts = Number(job[fields.attemptsField] ?? 0) || 0;
    if (priorAttempts >= maxAttempts) {
      throw new HttpException(
        {
          code: `${fields.prefix}_OTP_ATTEMPTS_EXCEEDED`,
          message: 'Too many invalid OTP attempts; request a resend or contact support',
          statusCode: 429,
          jobId,
          stage,
          maxAttempts,
        },
        429,
      );
    }
    const matches = verifyDeliveryJobOtpHash(
      { companyId, jobId, stage, otp },
      storedHash,
      env,
    );
    if (!matches) {
      const nextAttempts = priorAttempts + 1;
      try {
        await this.jobs.findOneAndUpdate(
          {
            companyId,
            jobId,
            [fields.consumedField]: { $exists: false },
          },
          { $set: { [fields.attemptsField]: nextAttempts } },
          { new: true },
        );
      } catch {
        /* attempt counter is best-effort; rejection below still applies */
      }
      await this.writeAudit({
        companyId,
        actorId: String(job.customerId ?? 'customer'),
        action: 'delivery.proof.otp_failed',
        entity: 'delivery.job',
        entityId: jobId,
        after: { stage, attempts: nextAttempts, maxAttempts, source: 'customer_public_check' },
      });
      if (nextAttempts >= maxAttempts) {
        throw new HttpException(
          {
            code: `${fields.prefix}_OTP_ATTEMPTS_EXCEEDED`,
            message: 'Too many invalid OTP attempts; request a resend or contact support',
            statusCode: 429,
            jobId,
            stage,
            maxAttempts,
          },
          429,
        );
      }
      throw new UnauthorizedException({
        code: `${fields.prefix}_OTP_INVALID`,
        message: `Invalid ${fields.label.toLowerCase()} OTP`,
        jobId,
        stage,
        remainingAttempts: maxAttempts - nextAttempts,
      });
    }

    await this.writeAudit({
      companyId,
      actorId: String(job.customerId ?? 'customer'),
      action: 'delivery.proof.otp_preverified',
      entity: 'delivery.job',
      entityId: jobId,
      after: { stage, jobId, checkedAt: now.toISOString(), consumed: false },
    });
    return { verified: true, consumed: false, verifiedAt: now };
  }

  /**
   * Resend a fresh pickup/drop OTP to the customer via the selected channel.
   * Enforces per-stage cooldown, max-resend cap, lease/status checks and
   * invalidates the previous hash on success.
   */
  async resendHandoverOtp(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    dto: RiderHandoverOtpResendDto,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<DeliveryActionAckDto> {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) throw new ForbiddenException('Rider identity is required');
    const jobId = cleanId(jobIdInput, 'jobId');
    if (!dto || typeof dto !== 'object') throw new BadRequestException('OTP resend payload is required');
    const stage = String(dto.stage ?? '').trim() as DeliveryJobOtpStage;
    if (stage !== 'pickup' && stage !== 'drop') {
      throw new BadRequestException("stage must be 'pickup' or 'drop'");
    }
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const fields = stageFields(stage);
    const job = await this.loadJob(companyId, jobId);

    if (String(job.assignment?.riderId ?? '') !== riderId) {
      throw new ConflictException({
        code: 'ASSIGNMENT_NOT_ACTIVE',
        message: 'No active assignment for this rider on the job',
        jobId,
      });
    }
    const leaseRevokedAt = asDate(job.assignment?.leaseRevokedAt);
    if (leaseRevokedAt) {
      throw new ConflictException({
        code: 'ASSIGNMENT_LEASE_REVOKED',
        message: 'Delivery assignment lease has been revoked',
        jobId,
      });
    }
    const leaseExpiresAt = asDate(job.assignment?.leaseExpiresAt);
    if (leaseExpiresAt && leaseExpiresAt.getTime() <= now.getTime()) {
      throw new ConflictException({
        code: 'ASSIGNMENT_LEASE_EXPIRED',
        message: 'Delivery assignment lease has expired',
        jobId,
      });
    }
    if (job[fields.consumedField]) {
      throw new ConflictException({
        code: `${fields.prefix}_OTP_ALREADY_USED`,
        message: `${fields.label} OTP has already been used`,
        jobId,
        stage,
      });
    }
    const status = String(job.status ?? '');
    const allowedStatuses =
      stage === 'pickup'
        ? ['rider_assigned', 'en_route_pickup', 'arrived_pickup']
        : ['picked_up', 'in_transit', 'arrived_drop'];
    if (!allowedStatuses.includes(status)) {
      throw new ConflictException({
        code: 'INVALID_JOB_STATUS',
        message: `${fields.label} OTP cannot be resent in job status '${status}'`,
        jobId,
        stage,
        status,
      });
    }

    const cooldownSec = resolveDeliveryJobOtpResendCooldownSec(env);
    const lastSentAt = asDate(job[fields.sentAtField]);
    if (lastSentAt && now.getTime() - lastSentAt.getTime() < cooldownSec * 1000) {
      const retryAfterSec = Math.max(
        1,
        Math.ceil((lastSentAt.getTime() + cooldownSec * 1000 - now.getTime()) / 1000),
      );
      throw new HttpException(
        {
          code: `${fields.prefix}_OTP_RESEND_COOLDOWN`,
          message: `Please wait ${retryAfterSec}s before resending the ${fields.label.toLowerCase()} OTP`,
          statusCode: 429,
          jobId,
          stage,
          retryAfterSec,
        },
        429,
      );
    }
    const resendCount = Number(job[fields.resendCountField] ?? 0) || 0;
    const maxResends = resolveDeliveryJobOtpMaxResends(env);
    if (resendCount >= maxResends) {
      throw new HttpException(
        {
          code: `${fields.prefix}_OTP_RESEND_LIMIT_EXCEEDED`,
          message: `Maximum ${maxResends} OTP resend(s) reached; contact support`,
          statusCode: 429,
          jobId,
          stage,
          maxResends,
        },
        429,
      );
    }
    const existingHash = String(job[fields.hashField] ?? '').trim();
    const channel = normalizeDeliveryJobOtpChannel(dto.channel, 'sms');
    const phone = this.recipientPhone(job, stage);
    if (!phone) {
      throw new BadRequestException({
        code: 'OTP_RECIPIENT_UNAVAILABLE',
        message: 'Customer contact phone is unavailable for OTP delivery',
        jobId,
        stage,
      });
    }

    const nextOtp = generateDeliveryJobOtp(env);
    const nextHash = hashDeliveryJobOtp({ companyId, jobId, stage, otp: nextOtp }, env);
    const expiresAt = new Date(now.getTime() + resolveDeliveryJobOtpTtlSeconds(env) * 1000);

    // Provider call runs before state mutation: an outage/fail-closed error
    // leaves the existing OTP hash and resend cooldown untouched.
    let delivery: { delivered: boolean; provider?: string; messageId?: string; devMode?: boolean };
    try {
      delivery = await this.sendViaProvider({
        companyId,
        jobId,
        stage,
        phone,
        otp: nextOtp,
        channel,
        purpose: fields.purpose,
      });
    } catch (error: any) {
      await this.writeAudit({
        companyId,
        actorId: riderId,
        action: 'delivery.otp.resend_failed',
        entity: 'delivery.job',
        entityId: jobId,
        after: {
          stage,
          channel,
          reason: String(error?.response?.code || error?.code || 'provider_error'),
        },
      });
      throw error;
    }
    if (!delivery.delivered) {
      throw new ServiceUnavailableException({
        code: 'OTP_DELIVERY_FAILED',
        message: 'OTP delivery provider did not accept the message',
      });
    }

    const update: Record<string, any> = {
      $set: {
        [fields.hashField]: nextHash,
        [fields.expiresField]: expiresAt,
        [fields.attemptsField]: 0,
        [fields.sentAtField]: now,
        [fields.channelField]: channel,
      },
      $inc: { [fields.resendCountField]: 1 },
    };
    const updated = plain(
      await this.jobs.findOneAndUpdate(
        {
          companyId,
          jobId,
          [fields.consumedField]: { $exists: false },
          ...(existingHash ? { [fields.hashField]: existingHash } : {}),
        },
        update,
        { new: true },
      ),
    );
    if (!updated) {
      const latest = await this.loadJob(companyId, jobId);
      if (latest[fields.consumedField]) {
        throw new ConflictException({
          code: `${fields.prefix}_OTP_ALREADY_USED`,
          message: `${fields.label} OTP has already been used`,
          jobId,
          stage,
        });
      }
      throw new ConflictException({
        code: `${fields.prefix}_OTP_RESEND_CONFLICT`,
        message: 'OTP changed concurrently; refresh and retry',
        jobId,
        stage,
      });
    }

    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'delivery.otp.resent',
      entity: 'delivery.job',
      entityId: jobId,
      after: {
        stage,
        channel,
        provider: delivery.provider ?? null,
        messageId: delivery.messageId ?? null,
        devMode: delivery.devMode === true,
        resendCount: resendCount + 1,
        expiresAt: expiresAt.toISOString(),
      },
    });
    return {
      ok: true,
      status: 'sent',
      message: `${fields.label} OTP sent via ${channel}`,
    };
  }
}
