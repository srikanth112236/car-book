import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type {
  FraudBlacklistCreateDto,
  FraudBlacklistListQueryDto,
  FraudBlacklistRevokeDto,
  FraudEventListQueryDto,
} from '../contracts/admin.dto';
import type { FraudBlacklistEntryDto, FraudRiskEventDto } from '../contracts/response.dto';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { Rider, RiderDocument } from '../riders/schemas/rider.schema';
import {
  FRAUD_IDENTIFIER_TYPES,
  classifyLocationAbuseReason,
  evaluateBookingVelocity,
  evaluateFraudRisk,
  evaluateRepeatedCancelDecline,
  findBlacklistMatch,
  hashFraudIdentifier,
  maskFraudIdentifier,
  normalizeFraudIdentifier,
  resolveFraudPolicy,
  type FraudIdentifierType,
  type FraudRiskEvaluation,
  type RepeatedCancelDeclineDecision,
  type VelocityDecision,
} from './fraud.rules';
import { FraudBlacklistEntry, FraudBlacklistEntryDocument } from './schemas/fraud-blacklist.schema';
import { FraudEvent, FraudEventDocument } from './schemas/fraud-event.schema';

export interface FraudOption {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface BookingFraudInput extends FraudOption {
  companyId: string;
  phone: string;
  email?: string;
  customerId?: string;
  actorId?: string;
  jobId?: string;
}

export interface BookingFraudDecision extends FraudRiskEvaluation {
  allowed: boolean;
  retryAfterSec?: number;
  velocity?: VelocityDecision;
  blacklist?: { matched: true; type: FraudIdentifierType; entryId: string; maskedValue: string };
}

export interface LocationAbuseRecordInput extends FraudOption {
  companyId: string;
  riderId: string;
  reasonCode: string;
  jobId?: string;
  deviceId?: string;
  seq?: number;
  accuracyM?: number;
  platform?: string;
  actorId?: string;
}

export interface DeviceChangeRecordInput extends FraudOption {
  companyId: string;
  riderId: string;
  jobId: string;
  action: string;
  deviceId: string;
  expectedDeviceId?: string;
  actorId?: string;
}

export interface PatternFraudResult extends RepeatedCancelDeclineDecision {
  eventId?: string;
  count: number;
  windowMinutes: number;
  holdUntil?: string;
}

export interface DuplicateProofInput extends FraudOption {
  companyId: string;
  riderId: string;
  jobId: string;
  stage: string;
  existingMediaId?: string;
  existingJobId?: string;
  imageHash?: string;
  actorId?: string;
}

const BLACKLIST_FILTER_ESCAPE_RE = /[.*+?^${}()|[\]\\]/g;

function escapeRegex(value: string): string {
  return String(value).replace(BLACKLIST_FILTER_ESCAPE_RE, '\\$&');
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function asDate(value: unknown): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : undefined;
}

function iso(value: unknown): string | undefined {
  return asDate(value)?.toISOString();
}

function validNow(value?: Date): Date {
  return value instanceof Date && Number.isFinite(value.getTime()) ? value : new Date();
}

const SAFE_METADATA_KEYS = new Set([
  'type',
  'entryId',
  'maskedValue',
  'reason',
  'decision',
  'seq',
  'accuracyM',
  'platform',
  'count',
  'limit',
  'windowMinutes',
  'retryAfterSec',
  'declinesInWindow',
  'cancellationsInWindow',
  'completedJobs',
  'stage',
  'existingMediaId',
  'existingJobId',
  'imageHash',
  'action',
]);

function sanitizeMetadata(raw: any): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!SAFE_METADATA_KEYS.has(key)) continue;
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue;
    if (typeof value === 'string') out[key] = value.slice(0, 300);
    else if (typeof value === 'number') {
      if (Number.isFinite(value)) out[key] = value;
    } else out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Delivery fraud / spoof / abuse service (Chunk 7.4).
 *
 * Runtime gates:
 * - Booking: tenant-scoped blacklist (phone/email/customerId) + sliding-window
 *   velocity per customer phone. Normal bookings below the limit are never
 *   blocked; flags/events/audit never contain raw identifiers.
 * - Rider acceptance: blacklist for riderId/deviceId.
 * - Location ingestion: rejected spoof/teleport/speed/device/sequence pings are
 *   recorded as risk events + job risk flags + audit; normal GPS noise/stale
 *   telemetry is not classified as fraud.
 * - Offer declines and pre-pickup rider cancellations: rolling window counts
 *   flag abuse and only hold (cooldown) riders with a poor completion record.
 * - Duplicate proof images: append-only fraud evidence + audit.
 *
 * Admin APIs: tenant-scoped blacklist CRUD (HMAC-hash + mask only, raw values
 * never persisted/returned) and masked fraud risk event listing.
 */
@Injectable()
export class FraudAbuseService {
  private readonly logger = new Logger(FraudAbuseService.name);

  constructor(
    @InjectModel(FraudEvent.name)
    private readonly events: Model<FraudEventDocument>,
    @InjectModel(FraudBlacklistEntry.name)
    private readonly blacklist: Model<FraudBlacklistEntryDocument>,
    @InjectModel(DeliveryJob.name) private readonly jobs: Model<DeliveryJobDocument>,
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private companyId(user: AuthUser): string {
    const id = String(user?.companyId ?? '').trim();
    if (!id) throw new ForbiddenException('No company scope');
    return id;
  }

  private actorId(user: AuthUser): string | undefined {
    const id = (user as any)?.sub ?? (user as any)?.id ?? (user as any)?._id;
    return id ? String(id) : undefined;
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
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`fraud audit write failed: ${error?.message || error}`);
    }
  }

  private async findLean(model: any, filter: Record<string, any>): Promise<any> {
    const query: any = model.findOne(filter);
    return plain(await (query && typeof query.lean === 'function' ? query.lean() : query));
  }

  private async findMany(
    model: any,
    filter: Record<string, any>,
    options: { sort?: Record<string, 1 | -1>; skip?: number; limit?: number } = {},
  ): Promise<any[]> {
    let query: any = model.find(filter);
    if (options.sort && typeof query.sort === 'function') query = query.sort(options.sort);
    if (options.skip && typeof query.skip === 'function') query = query.skip(options.skip);
    if (options.limit && typeof query.limit === 'function') query = query.limit(options.limit);
    if (query && typeof query.lean === 'function') query = query.lean();
    const rows = await query;
    return Array.isArray(rows) ? rows : [];
  }

  private async recordEvent(input: {
    eventId?: string;
    companyId: string;
    eventType: string;
    action: string;
    riderId?: string;
    jobId?: string;
    offerId?: string;
    identifierHash?: string;
    deviceIdHash?: string;
    riskFlags: string[];
    severity: string;
    blocked: boolean;
    reasonCode?: string;
    reasons?: string[];
    metadata?: Record<string, any>;
    createdAt: Date;
  }): Promise<Record<string, any>> {
    const doc: Record<string, any> = {
      eventId: input.eventId ?? `fevt_${input.createdAt.getTime().toString(36)}_${randomBytes(4).toString('hex')}`,
      companyId: input.companyId,
      eventType: input.eventType,
      action: input.action,
      ...(input.riderId ? { riderId: input.riderId } : {}),
      ...(input.jobId ? { jobId: input.jobId } : {}),
      ...(input.offerId ? { offerId: input.offerId } : {}),
      ...(input.identifierHash ? { identifierHash: input.identifierHash } : {}),
      ...(input.deviceIdHash ? { deviceIdHash: input.deviceIdHash } : {}),
      riskFlags: [...new Set(input.riskFlags)],
      severity: input.severity,
      blocked: input.blocked,
      ...(input.reasonCode ? { reasonCode: input.reasonCode } : {}),
      reasons: input.reasons ?? [],
      metadata: input.metadata ?? {},
      createdAt: input.createdAt,
    };
    try {
      await this.events.create(doc as any);
    } catch (error: any) {
      this.logger.warn(`fraud event persist failed (${input.eventType}): ${error?.message || error}`);
    }
    return doc;
  }

  private async addJobRiskFlags(companyId: string, jobId: string | undefined, flags: string[]): Promise<void> {
    if (!jobId || !flags.length) return;
    try {
      await this.jobs.updateOne(
        { companyId, jobId },
        { $addToSet: { riskFlags: { $each: [...new Set(flags)] } } },
      );
    } catch (error: any) {
      this.logger.warn(`fraud job riskFlags update failed for ${jobId}: ${error?.message || error}`);
    }
  }

  private safeDeviceHash(deviceId: unknown, env: NodeJS.ProcessEnv): string | undefined {
    const value = String(deviceId ?? '').trim();
    if (!value) return undefined;
    try {
      return hashFraudIdentifier('deviceId', value, env);
    } catch {
      return undefined;
    }
  }

  // -------------------------------------------------------------------------
  // Blacklist matching + runtime gates
  // -------------------------------------------------------------------------

  private async matchBlacklist(input: {
    companyId: string;
    type: FraudIdentifierType;
    value: unknown;
    now: Date;
    env: NodeJS.ProcessEnv;
  }): Promise<{ matched: true; type: FraudIdentifierType; entryId: string; maskedValue: string; valueHash: string } | null> {
    const normalized = normalizeFraudIdentifier(input.type, input.value);
    if (!normalized) return null;
    const valueHash = hashFraudIdentifier(input.type, normalized, input.env);
    const rows = await this.findMany(this.blacklist, {
      companyId: input.companyId,
      type: input.type,
      valueHash,
      active: true,
    });
    const match = findBlacklistMatch(rows, {
      type: input.type,
      value: normalized,
      now: input.now,
      env: input.env,
    });
    if (!match) return null;
    return {
      matched: true,
      type: input.type,
      entryId: match.entryId,
      maskedValue: match.maskedValue,
      valueHash: match.valueHash,
    };
  }

  private async recordBlacklistBlock(
    input: {
      companyId: string;
      action: string;
      actorId?: string;
      riderId?: string;
      jobId?: string;
      offerId?: string;
    },
    match: { matched: true; type: FraudIdentifierType; entryId: string; maskedValue: string; valueHash: string },
    now: Date,
  ): Promise<Record<string, any>> {
    const event = await this.recordEvent({
      companyId: input.companyId,
      eventType: 'blacklist_match',
      action: input.action,
      ...(input.riderId ? { riderId: input.riderId } : {}),
      ...(input.jobId ? { jobId: input.jobId } : {}),
      ...(input.offerId ? { offerId: input.offerId } : {}),
      identifierHash: match.valueHash,
      riskFlags: ['blacklist_match'],
      severity: 'critical',
      blocked: true,
      reasonCode: 'FRAUD_BLACKLISTED',
      reasons: [`Blacklisted ${match.type} matched (${match.maskedValue})`],
      metadata: { type: match.type, maskedValue: match.maskedValue, entryId: match.entryId },
      createdAt: now,
    });
    await this.writeAudit({
      companyId: input.companyId,
      ...(input.actorId ? { actorId: input.actorId } : {}),
      action: 'delivery.fraud.blacklist_blocked',
      entity: 'delivery.fraud',
      entityId: String(event.eventId),
      after: {
        eventId: event.eventId,
        action: input.action,
        type: match.type,
        maskedValue: match.maskedValue,
        entryId: match.entryId,
        blocked: true,
        ...(input.jobId ? { jobId: input.jobId } : {}),
        ...(input.riderId ? { riderId: input.riderId } : {}),
      },
    });
    return event;
  }

  async evaluateBooking(input: BookingFraudInput): Promise<BookingFraudDecision> {
    const now = validNow(input.now);
    const env = input.env ?? process.env;
    const policy = resolveFraudPolicy(env);
    const companyId = String(input.companyId ?? '').trim();
    if (!companyId) throw new BadRequestException('companyId is required');
    const phone = String(input.phone ?? '').trim();
    if (!phone) throw new BadRequestException('phone is required');

    const candidates: Array<{ type: FraudIdentifierType; value: string }> = [
      { type: 'phone', value: phone },
    ];
    if (input.email && String(input.email).trim()) {
      candidates.push({ type: 'email', value: String(input.email).trim() });
    }
    if (input.customerId && String(input.customerId).trim()) {
      candidates.push({ type: 'customerId', value: String(input.customerId).trim() });
    }

    let blacklistMatch: Awaited<ReturnType<FraudAbuseService['matchBlacklist']>> = null;
    for (const candidate of candidates) {
      const match = await this.matchBlacklist({
        companyId,
        type: candidate.type,
        value: candidate.value,
        now,
        env,
      });
      if (match) {
        blacklistMatch = match;
        break;
      }
    }
    if (blacklistMatch) {
      await this.recordBlacklistBlock(
        {
          companyId,
          action: 'booking_create',
          ...(input.actorId ? { actorId: input.actorId } : {}),
          ...(input.jobId ? { jobId: input.jobId } : {}),
        },
        blacklistMatch,
        now,
      );
    }

    let velocity: VelocityDecision | undefined;
    if (!blacklistMatch) {
      const identifierHash = hashFraudIdentifier('phone', phone, env);
      const cutoff = new Date(now.getTime() - policy.velocityWindowMinutes * 60_000);
      const rows = await this.findMany(this.jobs, {
        companyId,
        'customerContact.phone': phone,
        createdAt: { $gt: cutoff, $lte: now },
      });
      velocity = evaluateBookingVelocity({
        events: rows.map((row) => ({
          identifierHash,
          action: 'booking_create',
          createdAt: row?.createdAt,
        })),
        identifierHash,
        action: 'booking_create',
        now,
        policy,
      });
      if (!velocity.allowed) {
        const masked = maskFraudIdentifier('phone', phone);
        const event = await this.recordEvent({
          companyId,
          eventType: 'booking_velocity',
          action: 'booking_create',
          ...(input.jobId ? { jobId: input.jobId } : {}),
          identifierHash,
          riskFlags: ['velocity_limit_exceeded'],
          severity: 'high',
          blocked: true,
          reasonCode: 'VELOCITY_LIMIT_EXCEEDED',
          reasons: [
            `Booking velocity ${velocity.count} exceeded limit ${velocity.limit} in ${policy.velocityWindowMinutes} minute(s)`,
          ],
          metadata: {
            type: 'phone',
            maskedValue: masked,
            count: velocity.count,
            limit: velocity.limit,
            windowMinutes: policy.velocityWindowMinutes,
            retryAfterSec: velocity.retryAfterSec,
          },
          createdAt: now,
        });
        await this.writeAudit({
          companyId,
          ...(input.actorId ? { actorId: input.actorId } : {}),
          action: 'delivery.fraud.velocity_blocked',
          entity: 'delivery.fraud',
          entityId: String(event.eventId),
          after: {
            eventId: event.eventId,
            type: 'phone',
            maskedValue: masked,
            count: velocity.count,
            limit: velocity.limit,
            windowMinutes: policy.velocityWindowMinutes,
            retryAfterSec: velocity.retryAfterSec,
            blocked: true,
            ...(input.jobId ? { jobId: input.jobId } : {}),
          },
        });
      }
    }

    const risk = evaluateFraudRisk({
      blacklist: blacklistMatch ? { matched: true } : null,
      velocity: velocity ? { allowed: velocity.allowed, reasonCode: velocity.reasonCode } : null,
    });
    return {
      ...risk,
      allowed: !risk.blocked,
      ...(velocity && !velocity.allowed ? { retryAfterSec: velocity.retryAfterSec } : {}),
      ...(velocity ? { velocity } : {}),
      ...(blacklistMatch
        ? {
            blacklist: {
              matched: true as const,
              type: blacklistMatch.type,
              entryId: blacklistMatch.entryId,
              maskedValue: blacklistMatch.maskedValue,
            },
          }
        : {}),
    };
  }

  /** Gate used by public booking before consuming quote/payment. */
  async assertBookingAllowed(input: BookingFraudInput): Promise<BookingFraudDecision> {
    const decision = await this.evaluateBooking(input);
    if (decision.allowed) return decision;
    if (decision.blockReasonCode === 'FRAUD_BLACKLISTED') {
      throw new ForbiddenException({
        code: 'FRAUD_BLACKLISTED',
        message: 'Booking is blocked by platform policy',
        statusCode: 403,
      });
    }
    if (decision.blockReasonCode === 'VELOCITY_LIMIT_EXCEEDED') {
      const env = input.env ?? process.env;
      const policy = resolveFraudPolicy(env);
      throw new HttpException(
        {
          code: 'VELOCITY_LIMIT_EXCEEDED',
          message: 'Too many delivery bookings from this phone; try again later',
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          retryAfterSec: decision.retryAfterSec ?? 1,
          windowMinutes: policy.velocityWindowMinutes,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    throw new ForbiddenException({
      code: decision.blockReasonCode ?? 'FRAUD_BLOCKED',
      message: 'Request blocked by fraud policy',
      statusCode: 403,
    });
  }

  /** Gate used by rider offer acceptance for rider/device blacklist rows. */
  async assertRiderAllowed(input: {
    companyId: string;
    riderId: string;
    deviceId?: string;
    action: string;
    jobId?: string;
    offerId?: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
    actorId?: string;
  }): Promise<void> {
    const companyId = String(input.companyId ?? '').trim();
    const riderId = String(input.riderId ?? '').trim();
    if (!companyId || !riderId) throw new BadRequestException('companyId and riderId are required');
    const now = validNow(input.now);
    const env = input.env ?? process.env;
    const candidates: Array<{ type: FraudIdentifierType; value: string }> = [
      { type: 'riderId', value: riderId },
    ];
    if (input.deviceId && String(input.deviceId).trim()) {
      candidates.push({ type: 'deviceId', value: String(input.deviceId).trim() });
    }
    for (const candidate of candidates) {
      const match = await this.matchBlacklist({
        companyId,
        type: candidate.type,
        value: candidate.value,
        now,
        env,
      });
      if (!match) continue;
      await this.recordBlacklistBlock(
        {
          companyId,
          action: input.action,
          actorId: input.actorId ?? riderId,
          riderId,
          ...(input.jobId ? { jobId: input.jobId } : {}),
          ...(input.offerId ? { offerId: input.offerId } : {}),
        },
        match,
        now,
      );
      throw new ForbiddenException({
        code: 'FRAUD_BLACKLISTED',
        message: 'Rider access is blocked by platform policy',
        statusCode: 403,
        action: input.action,
      });
    }
  }

  // -------------------------------------------------------------------------
  // Location / device abuse evidence
  // -------------------------------------------------------------------------

  async recordLocationAbuse(input: LocationAbuseRecordInput): Promise<Record<string, any> | null> {
    const classification = classifyLocationAbuseReason(input.reasonCode);
    if (!classification.abuse || !classification.flags.length) return null;
    const now = validNow(input.now);
    const env = input.env ?? process.env;
    const companyId = String(input.companyId ?? '').trim();
    const riderId = String(input.riderId ?? '').trim();
    if (!companyId || !riderId) return null;
    const deviceIdHash = this.safeDeviceHash(input.deviceId, env);
    const metadata: Record<string, any> = {
      reason: input.reasonCode,
      ...(Number.isFinite(input.seq as number) ? { seq: Number(input.seq) } : {}),
      ...(Number.isFinite(input.accuracyM as number) ? { accuracyM: Number(input.accuracyM) } : {}),
      ...(input.platform ? { platform: String(input.platform).slice(0, 20) } : {}),
    };
    const event = await this.recordEvent({
      companyId,
      eventType: 'location_abuse',
      action: 'location_ping',
      riderId,
      ...(input.jobId ? { jobId: input.jobId } : {}),
      ...(deviceIdHash ? { deviceIdHash } : {}),
      riskFlags: classification.flags,
      severity: classification.severity,
      blocked: true,
      reasonCode: input.reasonCode,
      reasons: [`Location ping rejected: ${input.reasonCode}`],
      metadata,
      createdAt: now,
    });
    await this.addJobRiskFlags(companyId, input.jobId, classification.flags);
    await this.writeAudit({
      companyId,
      actorId: input.actorId ?? riderId,
      action: 'delivery.fraud.location_abuse',
      entity: 'delivery.rider',
      entityId: riderId,
      after: {
        eventId: event.eventId,
        reasonCode: input.reasonCode,
        riskFlags: classification.flags,
        severity: classification.severity,
        ...(input.jobId ? { jobId: input.jobId } : {}),
        ...(deviceIdHash ? { deviceIdHash } : {}),
      },
    });
    return event;
  }

  async recordDeviceChange(input: DeviceChangeRecordInput): Promise<Record<string, any>> {
    const now = validNow(input.now);
    const env = input.env ?? process.env;
    const companyId = String(input.companyId ?? '').trim();
    const riderId = String(input.riderId ?? '').trim();
    const jobId = String(input.jobId ?? '').trim();
    const deviceIdHash = this.safeDeviceHash(input.deviceId, env);
    const event = await this.recordEvent({
      companyId,
      eventType: 'device_change',
      action: String(input.action || 'job_action').slice(0, 60),
      riderId,
      jobId,
      ...(deviceIdHash ? { deviceIdHash } : {}),
      riskFlags: ['device_changed_mid_job'],
      severity: 'high',
      blocked: true,
      reasonCode: 'DEVICE_CHANGED_MID_JOB',
      reasons: ['Rider job action came from a different device than the active assignment'],
      metadata: { action: String(input.action || 'job_action').slice(0, 60) },
      createdAt: now,
    });
    await this.addJobRiskFlags(companyId, jobId, ['device_changed_mid_job']);
    await this.writeAudit({
      companyId,
      actorId: input.actorId ?? riderId,
      action: 'delivery.fraud.device_changed_mid_job',
      entity: 'delivery.job',
      entityId: jobId,
      after: {
        eventId: event.eventId,
        riderId,
        jobId,
        action: String(input.action || 'job_action').slice(0, 60),
        riskFlags: ['device_changed_mid_job'],
        ...(deviceIdHash ? { deviceIdHash } : {}),
      },
    });
    return event;
  }

  // -------------------------------------------------------------------------
  // Repeated decline / cancellation patterns
  // -------------------------------------------------------------------------

  async recordOfferDecline(input: {
    companyId: string;
    riderId: string;
    offerId: string;
    jobId: string;
    reason: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
    actorId?: string;
  }): Promise<PatternFraudResult> {
    const now = validNow(input.now);
    const env = input.env ?? process.env;
    const policy = resolveFraudPolicy(env);
    const companyId = String(input.companyId ?? '').trim();
    const riderId = String(input.riderId ?? '').trim();
    const windowMs = policy.repeatWindowMinutes * 60_000;
    const cutoff = new Date(now.getTime() - windowMs);
    const rider = await this.findLean(this.riders, { companyId, riderId });
    const prior = await this.findMany(this.events, {
      companyId,
      riderId,
      action: 'offer_decline',
      createdAt: { $gt: cutoff, $lte: now },
    });
    const count = prior.length + 1;
    const completedJobs = Math.max(0, Number(rider?.completedJobs) || 0);
    const decision = evaluateRepeatedCancelDecline({
      declinedOffers: count,
      acceptedOffers: completedJobs,
      completedJobs,
      policy,
    });
    const event = await this.recordEvent({
      companyId,
      eventType: 'offer_decline',
      action: 'offer_decline',
      riderId,
      offerId: input.offerId,
      jobId: input.jobId,
      riskFlags: decision.riskFlags,
      severity: decision.severity === 'none' ? 'low' : decision.severity,
      blocked: decision.action === 'hold',
      ...(decision.action === 'hold'
        ? { reasonCode: 'REPEATED_CANCEL_DECLINE_HOLD' }
        : decision.action === 'flag'
          ? { reasonCode: 'REPEATED_OFFER_DECLINES' }
          : {}),
      reasons: decision.reasons.length ? decision.reasons : ['Offer declined'],
      metadata: {
        reason: String(input.reason ?? '').slice(0, 80),
        declinesInWindow: count,
        windowMinutes: policy.repeatWindowMinutes,
        completedJobs,
        decision: decision.action,
      },
      createdAt: now,
    });

    let holdUntil: Date | undefined;
    if (rider) {
      const inc: Record<string, number> = {};
      const set: Record<string, any> = {};
      if (count === policy.declineWarnCount) inc.activeWarnings = 1;
      if (decision.action === 'hold') {
        const existingHold = asDate(rider.cooldownUntil);
        if (!existingHold || existingHold.getTime() <= now.getTime()) {
          holdUntil = new Date(now.getTime() + windowMs);
          set.cooldownUntil = holdUntil;
          inc.activeWarnings = (inc.activeWarnings ?? 0) + 1;
        }
      }
      if (Object.keys(inc).length || Object.keys(set).length) {
        try {
          await this.riders.updateOne(
            { companyId, riderId },
            {
              ...(Object.keys(set).length ? { $set: set } : {}),
              ...(Object.keys(inc).length ? { $inc: inc } : {}),
            },
          );
        } catch (error: any) {
          this.logger.warn(`rider decline counter update failed for ${riderId}: ${error?.message || error}`);
        }
      }
    }

    if (decision.action !== 'none') {
      await this.writeAudit({
        companyId,
        actorId: input.actorId ?? riderId,
        action: 'delivery.fraud.repeated_offer_declines',
        entity: 'delivery.rider',
        entityId: riderId,
        after: {
          eventId: event.eventId,
          offerId: input.offerId,
          jobId: input.jobId,
          riskFlags: decision.riskFlags,
          severity: decision.severity,
          action: decision.action,
          declinesInWindow: count,
          windowMinutes: policy.repeatWindowMinutes,
          completedJobs,
          ...(holdUntil ? { cooldownUntil: holdUntil.toISOString() } : {}),
        },
      });
    }

    return {
      ...decision,
      eventId: String(event.eventId),
      count,
      windowMinutes: policy.repeatWindowMinutes,
      ...(holdUntil ? { holdUntil: holdUntil.toISOString() } : {}),
    };
  }

  async recordRiderCancellation(input: {
    companyId: string;
    riderId: string;
    jobId: string;
    reason: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
    actorId?: string;
  }): Promise<PatternFraudResult> {
    const now = validNow(input.now);
    const env = input.env ?? process.env;
    const policy = resolveFraudPolicy(env);
    const companyId = String(input.companyId ?? '').trim();
    const riderId = String(input.riderId ?? '').trim();
    const jobId = String(input.jobId ?? '').trim();
    const windowMs = policy.repeatWindowMinutes * 60_000;
    const cutoff = new Date(now.getTime() - windowMs);
    const rider = await this.findLean(this.riders, { companyId, riderId });
    const prior = await this.findMany(this.events, {
      companyId,
      riderId,
      action: 'rider_cancel',
      createdAt: { $gt: cutoff, $lte: now },
    });
    const count = prior.length + 1;
    const completedJobs = Math.max(0, Number(rider?.completedJobs) || 0);
    const decision = evaluateRepeatedCancelDecline({
      recentCancellations: count,
      completedJobs,
      policy,
    });
    const event = await this.recordEvent({
      companyId,
      eventType: 'rider_cancel',
      action: 'rider_cancel',
      riderId,
      jobId,
      riskFlags: decision.riskFlags,
      severity: decision.severity === 'none' ? 'low' : decision.severity,
      blocked: decision.action === 'hold',
      ...(decision.action === 'hold'
        ? { reasonCode: 'REPEATED_CANCEL_DECLINE_HOLD' }
        : decision.action === 'flag'
          ? { reasonCode: 'REPEATED_CANCELLATIONS' }
          : {}),
      reasons: decision.reasons.length ? decision.reasons : ['Rider cancelled job before pickup'],
      metadata: {
        reason: String(input.reason ?? '').slice(0, 80),
        cancellationsInWindow: count,
        windowMinutes: policy.repeatWindowMinutes,
        completedJobs,
        decision: decision.action,
      },
      createdAt: now,
    });

    const inc: Record<string, number> = { cancelledJobs: 1 };
    const set: Record<string, any> = { recentCancellations: count };
    let holdUntil: Date | undefined;
    if (count === policy.cancelWarnCount) inc.activeWarnings = 1;
    if (decision.action === 'hold') {
      const existingHold = asDate(rider?.cooldownUntil);
      if (!existingHold || existingHold.getTime() <= now.getTime()) {
        holdUntil = new Date(now.getTime() + windowMs);
        set.cooldownUntil = holdUntil;
        inc.activeWarnings = (inc.activeWarnings ?? 0) + 1;
      }
    }
    if (rider) {
      try {
        await this.riders.updateOne(
          { companyId, riderId },
          { $set: set, $inc: inc },
        );
      } catch (error: any) {
        this.logger.warn(`rider cancellation counter update failed for ${riderId}: ${error?.message || error}`);
      }
    }
    if (decision.action !== 'none') {
      await this.addJobRiskFlags(companyId, jobId, decision.riskFlags);
      await this.writeAudit({
        companyId,
        actorId: input.actorId ?? riderId,
        action: 'delivery.fraud.repeated_cancellations',
        entity: 'delivery.rider',
        entityId: riderId,
        after: {
          eventId: event.eventId,
          jobId,
          riskFlags: decision.riskFlags,
          severity: decision.severity,
          action: decision.action,
          cancellationsInWindow: count,
          windowMinutes: policy.repeatWindowMinutes,
          completedJobs,
          ...(holdUntil ? { cooldownUntil: holdUntil.toISOString() } : {}),
        },
      });
    }

    return {
      ...decision,
      eventId: String(event.eventId),
      count,
      windowMinutes: policy.repeatWindowMinutes,
      ...(holdUntil ? { holdUntil: holdUntil.toISOString() } : {}),
    };
  }

  // -------------------------------------------------------------------------
  // Duplicate proof/photo evidence
  // -------------------------------------------------------------------------

  async recordDuplicateProof(input: DuplicateProofInput): Promise<Record<string, any>> {
    const now = validNow(input.now);
    const event = await this.recordEvent({
      companyId: input.companyId,
      eventType: 'duplicate_proof_image',
      action: 'proof_upload',
      riderId: input.riderId,
      jobId: input.jobId,
      riskFlags: ['duplicate_proof_image'],
      severity: 'high',
      blocked: true,
      reasonCode: 'DUPLICATE_PROOF_IMAGE_HASH',
      reasons: ['Uploaded proof photo matches an existing image hash'],
      metadata: {
        stage: String(input.stage ?? '').slice(0, 40),
        ...(input.existingMediaId ? { existingMediaId: String(input.existingMediaId).slice(0, 120) } : {}),
        ...(input.existingJobId ? { existingJobId: String(input.existingJobId).slice(0, 120) } : {}),
        ...(input.imageHash ? { imageHash: String(input.imageHash).slice(0, 128) } : {}),
      },
      createdAt: now,
    });
    await this.addJobRiskFlags(input.companyId, input.jobId, ['duplicate_proof_image']);
    await this.writeAudit({
      companyId: input.companyId,
      actorId: input.actorId ?? input.riderId,
      action: 'delivery.fraud.duplicate_proof_image',
      entity: 'proof.media',
      entityId: String(input.existingMediaId ?? input.jobId),
      after: {
        eventId: event.eventId,
        jobId: input.jobId,
        stage: input.stage,
        riskFlags: ['duplicate_proof_image'],
        reasonCode: 'DUPLICATE_PROOF_IMAGE_HASH',
        ...(input.existingMediaId ? { existingMediaId: input.existingMediaId } : {}),
        ...(input.existingJobId ? { existingJobId: input.existingJobId } : {}),
      },
    });
    return event;
  }

  // -------------------------------------------------------------------------
  // Admin blacklist + risk events APIs
  // -------------------------------------------------------------------------

  private blacklistDto(row: any): FraudBlacklistEntryDto {
    return {
      entryId: String(row?.entryId ?? ''),
      type: String(row?.type ?? ''),
      maskedValue: String(row?.maskedValue ?? ''),
      reason: String(row?.reason ?? ''),
      active: row?.active !== false,
      ...(iso(row?.expiresAt) ? { expiresAt: iso(row.expiresAt) } : {}),
      ...(row?.createdBy ? { createdBy: String(row.createdBy) } : {}),
      ...(iso(row?.createdAt) ? { createdAt: iso(row.createdAt) } : {}),
      ...(iso(row?.updatedAt) ? { updatedAt: iso(row.updatedAt) } : {}),
      ...(iso(row?.deactivatedAt) ? { deactivatedAt: iso(row.deactivatedAt) } : {}),
      ...(row?.deactivatedBy ? { deactivatedBy: String(row.deactivatedBy) } : {}),
      ...(row?.deactivationReason ? { deactivationReason: String(row.deactivationReason) } : {}),
    };
  }

  private eventDto(row: any): FraudRiskEventDto {
    const metadata = sanitizeMetadata(row?.metadata);
    return {
      eventId: String(row?.eventId ?? ''),
      eventType: String(row?.eventType ?? ''),
      action: String(row?.action ?? ''),
      ...(row?.riderId ? { riderId: String(row.riderId) } : {}),
      ...(row?.jobId ? { jobId: String(row.jobId) } : {}),
      ...(row?.offerId ? { offerId: String(row.offerId) } : {}),
      riskFlags: Array.isArray(row?.riskFlags) ? row.riskFlags.map(String) : [],
      severity: String(row?.severity ?? 'low'),
      blocked: row?.blocked === true,
      ...(row?.reasonCode ? { reasonCode: String(row.reasonCode) } : {}),
      reasons: Array.isArray(row?.reasons) ? row.reasons.map(String) : [],
      ...(metadata ? { metadata } : {}),
      createdAt: iso(row?.createdAt) ?? new Date(0).toISOString(),
    };
  }

  async createBlacklistEntry(
    user: AuthUser,
    dto: FraudBlacklistCreateDto,
    options: FraudOption = {},
  ): Promise<FraudBlacklistEntryDto> {
    const companyId = this.companyId(user);
    const actor = this.actorId(user);
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Blacklist payload is required');
    const type = String((dto as any).type ?? '').trim() as FraudIdentifierType;
    if (!(FRAUD_IDENTIFIER_TYPES as readonly string[]).includes(type)) {
      throw new BadRequestException(`type must be one of ${FRAUD_IDENTIFIER_TYPES.join(', ')}`);
    }
    const rawValue = String((dto as any).value ?? '').trim();
    if (rawValue.length < 3 || rawValue.length > 160) {
      throw new BadRequestException('value must be 3-160 characters');
    }
    const normalized = normalizeFraudIdentifier(type, rawValue);
    if (!normalized || normalized.length < 3 || normalized.length > 160) {
      throw new BadRequestException('value does not contain a valid identifier');
    }
    const reason = String((dto as any).reason ?? '').trim();
    if (reason.length < 3 || reason.length > 300) {
      throw new BadRequestException('reason must be 3-300 characters');
    }
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    let expiresAt: Date | undefined;
    if ((dto as any).expiresAt !== undefined && (dto as any).expiresAt !== null && String((dto as any).expiresAt).trim() !== '') {
      expiresAt = asDate((dto as any).expiresAt);
      if (!expiresAt) throw new BadRequestException('expiresAt must be a valid ISO date');
      if (expiresAt.getTime() <= now.getTime()) {
        throw new BadRequestException('expiresAt must be in the future');
      }
    }
    const valueHash = hashFraudIdentifier(type, normalized, env);
    const maskedValue = maskFraudIdentifier(type, rawValue);
    let existingRow = await this.findLean(this.blacklist, { companyId, type, valueHash });
    if (!existingRow) {
      const entryId = `frbl_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`;
      const doc: Record<string, any> = {
        entryId,
        companyId,
        type,
        valueHash,
        maskedValue,
        reason,
        active: true,
        ...(expiresAt ? { expiresAt } : {}),
        ...(actor ? { createdBy: actor, updatedBy: actor } : {}),
        createdAt: now,
        updatedAt: now,
      };
      try {
        await this.blacklist.create(doc as any);
        await this.writeAudit({
          companyId,
          ...(actor ? { actorId: actor } : {}),
          action: 'delivery.fraud.blacklist_added',
          entity: 'delivery.fraud_blacklist',
          entityId: entryId,
          after: {
            entryId,
            type,
            maskedValue,
            reason,
            active: true,
            ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}),
          },
        });
        return this.blacklistDto(doc);
      } catch (error: any) {
        if (error?.code !== 11000) throw error;
        existingRow = await this.findLean(this.blacklist, { companyId, type, valueHash });
        if (!existingRow) throw error;
      }
    }
    const wasActive = existingRow.active !== false;
    const set: Record<string, any> = {
      active: true,
      maskedValue,
      reason,
      updatedAt: now,
      ...(expiresAt ? { expiresAt } : {}),
      ...(actor ? { updatedBy: actor } : {}),
    };
    const unset: Record<string, any> = {};
    if (!expiresAt) unset.expiresAt = 1;
    if (!wasActive || existingRow.deactivatedAt || existingRow.deactivatedBy || existingRow.deactivationReason) {
      unset.deactivatedAt = 1;
      unset.deactivatedBy = 1;
      unset.deactivationReason = 1;
    }
    await this.blacklist.updateOne(
      { companyId, entryId: existingRow.entryId },
      {
        $set: set,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
    );
    const updated = {
      ...existingRow,
      ...set,
      ...(expiresAt ? { expiresAt } : { expiresAt: undefined }),
      ...(Object.keys(unset).length
        ? { deactivatedAt: undefined, deactivatedBy: undefined, deactivationReason: undefined }
        : {}),
    };
    await this.writeAudit({
      companyId,
      ...(actor ? { actorId: actor } : {}),
      action: wasActive ? 'delivery.fraud.blacklist_updated' : 'delivery.fraud.blacklist_reactivated',
      entity: 'delivery.fraud_blacklist',
      entityId: String(existingRow.entryId),
      before: { active: wasActive },
      after: {
        entryId: String(existingRow.entryId),
        type,
        maskedValue,
        reason,
        active: true,
        ...(expiresAt ? { expiresAt: expiresAt.toISOString() } : {}),
      },
    });
    return this.blacklistDto(updated);
  }

  async listBlacklist(
    user: AuthUser,
    query: FraudBlacklistListQueryDto = {},
  ): Promise<FraudBlacklistEntryDto[]> {
    const companyId = this.companyId(user);
    const filter: Record<string, any> = { companyId };
    if (query?.type) filter.type = String(query.type).trim();
    if (query?.active === 'true' || query?.active === 'false') {
      filter.active = query.active === 'true';
    }
    if (query?.q && String(query.q).trim()) {
      const rx = new RegExp(escapeRegex(String(query.q).trim().slice(0, 80)), 'i');
      filter.$or = [{ entryId: rx }, { maskedValue: rx }, { reason: rx }];
    }
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const rows = await this.findMany(this.blacklist, filter, {
      sort: { createdAt: -1 },
      skip: (page - 1) * limit,
      limit,
    });
    return rows.map((row) => this.blacklistDto(row));
  }

  async revokeBlacklistEntry(
    user: AuthUser,
    entryIdInput: string,
    dto: FraudBlacklistRevokeDto,
    options: FraudOption = {},
  ): Promise<FraudBlacklistEntryDto> {
    const companyId = this.companyId(user);
    const actor = this.actorId(user);
    const entryId = String(entryIdInput ?? '').trim();
    if (!entryId) throw new BadRequestException('entryId is required');
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Revoke payload is required');
    const reason = String((dto as any).reason ?? '').trim();
    if (reason.length < 3 || reason.length > 300) {
      throw new BadRequestException('reason must be 3-300 characters');
    }
    const existing = await this.findLean(this.blacklist, { companyId, entryId });
    if (!existing) {
      throw new NotFoundException({
        code: 'FRAUD_BLACKLIST_ENTRY_NOT_FOUND',
        message: 'Fraud blacklist entry not found',
        entryId,
      });
    }
    if (existing.active === false) return this.blacklistDto(existing);
    const now = validNow(options.now);
    const set: Record<string, any> = {
      active: false,
      deactivatedAt: now,
      deactivatedBy: actor,
      deactivationReason: reason,
      updatedAt: now,
      ...(actor ? { updatedBy: actor } : {}),
    };
    await this.blacklist.updateOne(
      { companyId, entryId },
      { $set: set },
    );
    const updated = { ...existing, ...set };
    await this.writeAudit({
      companyId,
      ...(actor ? { actorId: actor } : {}),
      action: 'delivery.fraud.blacklist_revoked',
      entity: 'delivery.fraud_blacklist',
      entityId: entryId,
      before: { active: true },
      after: {
        entryId,
        type: String(existing.type ?? ''),
        maskedValue: String(existing.maskedValue ?? ''),
        active: false,
        reason,
      },
    });
    return this.blacklistDto(updated);
  }

  async listRiskEvents(
    user: AuthUser,
    query: FraudEventListQueryDto = {},
  ): Promise<FraudRiskEventDto[]> {
    const companyId = this.companyId(user);
    const filter: Record<string, any> = { companyId };
    if (query?.eventType && String(query.eventType).trim()) {
      filter.eventType = String(query.eventType).trim().slice(0, 80);
    }
    if (query?.severity) filter.severity = String(query.severity).trim();
    if (query?.riderId && String(query.riderId).trim()) filter.riderId = String(query.riderId).trim();
    if (query?.jobId && String(query.jobId).trim()) filter.jobId = String(query.jobId).trim();
    if (query?.from || query?.to) {
      const range: Record<string, any> = {};
      if (query.from) {
        const from = asDate(query.from);
        if (from) range.$gte = from;
      }
      if (query.to) {
        const to = asDate(query.to);
        if (to) range.$lte = to;
      }
      if (Object.keys(range).length) filter.createdAt = range;
    }
    const page = Math.max(1, Number(query?.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query?.limit) || 20));
    const rows = await this.findMany(this.events, filter, {
      sort: { createdAt: -1 },
      skip: (page - 1) * limit,
      limit,
    });
    return rows.map((row) => this.eventDto(row));
  }
}
