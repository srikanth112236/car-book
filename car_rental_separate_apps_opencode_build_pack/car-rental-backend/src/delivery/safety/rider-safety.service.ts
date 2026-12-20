import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { createHash, randomBytes } from 'node:crypto';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { DeliveryActionAckDto } from '../contracts/common.dto';
import type { RiderSelfieResultDto } from '../contracts/response.dto';
import type { RiderSosDto, RiderSelfieVerifyDto } from '../contracts/rider.dto';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { DeliveryProvidersService } from '../providers/delivery-providers.service';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { maskRiderPhone } from '../riders/rider-profile.rules';
import {
  Rider,
  RiderDocument,
} from '../riders/schemas/rider.schema';
import {
  RiderAvailability,
  RiderAvailabilityDocument,
} from '../riders/schemas/rider-availability.schema';
import {
  resolveSelfieChallengeTtlSec,
  resolveShiftSelfieTtlSec,
  resolveSosLocationShareMinutes,
} from './rider-safety.rules';
import {
  SafetyEvent,
  SafetyEventDocument,
} from './schemas/safety-event.schema';

export interface RiderSafetyOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export const RIDER_SELFIE_REASON_CODES = {
  challengeRequired: 'SELFIE_CHALLENGE_REQUIRED',
  challengeInvalid: 'SELFIE_CHALLENGE_INVALID',
  challengeExpired: 'SELFIE_CHALLENGE_EXPIRED',
  deviceMismatch: 'DEVICE_MISMATCH',
  providerUnavailable: 'SELFIE_PROVIDER_UNAVAILABLE',
  manualReview: 'SELFIE_MANUAL_REVIEW',
  rejected: 'SELFIE_REJECTED',
} as const;

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function parseDate(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function iso(value: unknown): string | undefined {
  const date = parseDate(value);
  return date ? date.toISOString() : undefined;
}

function hashValue(value: string): string {
  return createHash('sha256').update(String(value)).digest('hex');
}

function cleanText(value: unknown, max: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  if (text.length > max) throw new BadRequestException(`value must be at most ${max} characters`);
  return text;
}

/**
 * Rider shift selfie/liveness verification + SOS safety API (Chunk 5.3).
 *
 * - The selfie hook issues a single-use, device-bound random challenge nonce
 *   (stored hash-only) and verifies the capture through the KYC provider
 *   adapter. Failures clear the rider's shift verification so online readiness
 *   blocks the shift until a new check succeeds; provider outages fail closed.
 * - SOS always raises an evidence alert row, shares the live location snapshot
 *   with ops realtime rooms, enables continuation location sharing on the
 *   rider's zone rooms, and writes a PII-safe immutable audit entry.
 */
@Injectable()
export class RiderSafetyService {
  private readonly logger = new Logger(RiderSafetyService.name);

  constructor(
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    @InjectModel(DeliveryJob.name)
    private readonly jobs: Model<DeliveryJobDocument>,
    @InjectModel(SafetyEvent.name)
    private readonly safetyEvents: Model<SafetyEventDocument>,
    private readonly providers: DeliveryProvidersService,
    private readonly realtime: DeliveryRealtimeGateway,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private now(options: RiderSafetyOptions): Date {
    return options.now instanceof Date && Number.isFinite(options.now.getTime())
      ? options.now
      : new Date();
  }

  private env(options: RiderSafetyOptions): NodeJS.ProcessEnv {
    return options.env ?? process.env;
  }

  private scope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException('Rider identity is required');
    }
    return { companyId, riderId };
  }

  private async loadRider(companyId: string, riderId: string): Promise<any> {
    const rider = plain(await this.riders.findOne({ companyId, riderId }).lean());
    if (!rider) throw new NotFoundException('Rider profile not found');
    return rider;
  }

  private async writeAudit(
    action: string,
    companyId: string,
    riderId: string,
    entityId: string,
    after: Record<string, any>,
  ): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write({
        companyId,
        actorId: riderId,
        action,
        entity: 'delivery.safety_event',
        entityId,
        after,
      });
    } catch {
      /* audit is additive for safety; SOS must still return */
    }
  }

  private async safePublish(fn: () => Promise<any>): Promise<void> {
    try {
      await fn();
    } catch (error: any) {
      this.logger.warn(`safety realtime publish failed: ${error?.message || error}`);
    }
  }

  private newEventId(prefix: 'sos' | 'slf', now: Date): string {
    return `${prefix}_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
  }

  private async recordSelfieEvent(
    input: {
      eventId: string;
      companyId: string;
      riderId: string;
      status: 'verified' | 'failed';
      reasonCode: string;
      provider?: string;
      devMode?: boolean;
      manualReview?: boolean;
      deviceId: string;
      challengeNonceHash: string;
      selfieReferenceHash: string;
      verifiedAt?: Date;
      expiresAt?: Date;
    },
    now: Date,
  ): Promise<void> {
    const evidence: Record<string, any> = {
      source: 'rider_selfie_verify_api',
      reasonCode: input.reasonCode,
      provider: input.provider ?? null,
      devMode: input.devMode ?? null,
      manualReview: Boolean(input.manualReview),
      deviceId: input.deviceId,
      challengeNonceHash: input.challengeNonceHash,
      selfieReferenceHash: input.selfieReferenceHash,
      ...(input.verifiedAt ? { verifiedAt: input.verifiedAt.toISOString() } : {}),
      ...(input.expiresAt ? { expiresAt: input.expiresAt.toISOString() } : {}),
      attemptedAt: now.toISOString(),
    };
    await this.safetyEvents.create({
      eventId: input.eventId,
      companyId: input.companyId,
      riderId: input.riderId,
      type: 'selfie_verification',
      status: input.status,
      priority: 'normal',
      evidence,
      at: now,
    });
  }

  private async failSelfie(
    input: {
      companyId: string;
      riderId: string;
      deviceId: string;
      rawChallengeNonce: string;
      selfieReference: string;
      reasonCode: string;
      provider?: string;
      devMode?: boolean;
      manualReview?: boolean;
    },
    now: Date,
  ): Promise<RiderSelfieResultDto> {
    const challengeNonceHash = hashValue(input.rawChallengeNonce);
    const selfieReferenceHash = hashValue(input.selfieReference);
    const eventId = this.newEventId('slf', now);
    await this.riders.updateOne(
      { companyId: input.companyId, riderId: input.riderId },
      {
        $set: {
          shiftSelfieLastStatus: 'failed',
          shiftSelfieLastReason: input.reasonCode,
          shiftSelfieLastAttemptAt: now,
          shiftSelfieLastDeviceId: input.deviceId,
          shiftSelfieLastReferenceHash: selfieReferenceHash,
          shiftSelfieFailedAt: now,
        },
        $unset: {
          shiftSelfieVerifiedAt: 1,
          shiftSelfieExpiresAt: 1,
          shiftSelfieChallengeHash: 1,
          shiftSelfieChallengeExpiresAt: 1,
          shiftSelfieChallengeDeviceId: 1,
        },
      },
    );
    await this.recordSelfieEvent(
      {
        eventId,
        companyId: input.companyId,
        riderId: input.riderId,
        status: 'failed',
        reasonCode: input.reasonCode,
        provider: input.provider,
        devMode: input.devMode,
        manualReview: input.manualReview,
        deviceId: input.deviceId,
        challengeNonceHash,
        selfieReferenceHash,
      },
      now,
    );
    await this.writeAudit(
      'delivery.rider.selfie.failed',
      input.companyId,
      input.riderId,
      eventId,
      {
        eventId,
        status: 'failed',
        reasonCode: input.reasonCode,
        provider: input.provider ?? null,
        devMode: input.devMode ?? null,
        manualReview: Boolean(input.manualReview),
        deviceId: input.deviceId,
        challengeNonceHash,
        selfieReferenceHash,
        attemptedAt: now.toISOString(),
      },
    );
    return { verified: false, reasonCode: input.reasonCode };
  }

  async verifySelfie(
    actor: DeliveryRiderPrincipal,
    dto: RiderSelfieVerifyDto,
    options: RiderSafetyOptions = {},
  ): Promise<RiderSelfieResultDto> {
    const { companyId, riderId } = this.scope(actor);
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException('Selfie verification payload is required');
    }
    const deviceId = String(dto.deviceId ?? '').trim();
    if (deviceId.length < 4 || deviceId.length > 120) {
      throw new BadRequestException('deviceId must be 4-120 characters');
    }
    if (actor.deviceId && String(actor.deviceId) !== deviceId) {
      throw new ForbiddenException({
        code: RIDER_SELFIE_REASON_CODES.deviceMismatch,
        message: 'Selfie verification must use the authenticated device',
      });
    }
    const selfieReference = String(dto.selfieReference ?? '').trim();
    if (!selfieReference || selfieReference.length > 4096 || /[\r\n]/.test(selfieReference)) {
      throw new BadRequestException('selfieReference must be 1-4096 characters');
    }
    const rider = await this.loadRider(companyId, riderId);
    if (String(rider.status) === 'blocked') {
      throw new ForbiddenException({
        code: 'RIDER_BLOCKED',
        message: 'Rider account is blocked; contact support',
      });
    }
    if (String(rider.status) === 'suspended') {
      throw new ForbiddenException({
        code: 'RIDER_SUSPENDED',
        message: 'Rider account is suspended',
      });
    }
    if (String(rider.status) !== 'active') {
      throw new ForbiddenException({
        code: 'RIDER_NOT_ACTIVE',
        message: `Rider status is ${String(rider.status || 'unknown')}; shift selfie requires an active rider`,
      });
    }

    const now = this.now(options);
    const env = this.env(options);
    const providedNonce = dto.challengeNonce !== undefined && dto.challengeNonce !== null
      ? String(dto.challengeNonce).trim()
      : '';
    if (!providedNonce) {
      const rawNonce = `slf_${randomBytes(18).toString('hex')}`;
      const challengeTtlSec = resolveSelfieChallengeTtlSec(env);
      const challengeExpiresAt = new Date(now.getTime() + challengeTtlSec * 1000);
      await this.riders.updateOne(
        { companyId, riderId },
        {
          $set: {
            shiftSelfieChallengeHash: hashValue(rawNonce),
            shiftSelfieChallengeExpiresAt: challengeExpiresAt,
            shiftSelfieChallengeDeviceId: deviceId,
          },
        },
      );
      return {
        verified: false,
        reasonCode: RIDER_SELFIE_REASON_CODES.challengeRequired,
        challengeNonce: rawNonce,
      };
    }
    if (providedNonce.length > 120) {
      throw new BadRequestException('challengeNonce must be at most 120 characters');
    }
    const rawChallenge = String(rider.shiftSelfieChallengeHash ?? '').trim();
    const storedChallengeHash = rawChallenge || null;
    const storedChallengeExpiresAt = parseDate(rider.shiftSelfieChallengeExpiresAt);
    const storedChallengeDeviceId = rider.shiftSelfieChallengeDeviceId
      ? String(rider.shiftSelfieChallengeDeviceId)
      : undefined;
    const nonceHash = hashValue(providedNonce);

    if (!storedChallengeHash) {
      return this.failSelfie(
        {
          companyId,
          riderId,
          deviceId,
          rawChallengeNonce: providedNonce,
          selfieReference,
          reasonCode: RIDER_SELFIE_REASON_CODES.challengeInvalid,
        },
        now,
      );
    }
    if (storedChallengeHash !== nonceHash) {
      return this.failSelfie(
        {
          companyId,
          riderId,
          deviceId,
          rawChallengeNonce: providedNonce,
          selfieReference,
          reasonCode: RIDER_SELFIE_REASON_CODES.challengeInvalid,
        },
        now,
      );
    }
    if (!storedChallengeExpiresAt || storedChallengeExpiresAt.getTime() <= now.getTime()) {
      return this.failSelfie(
        {
          companyId,
          riderId,
          deviceId,
          rawChallengeNonce: providedNonce,
          selfieReference,
          reasonCode: RIDER_SELFIE_REASON_CODES.challengeExpired,
        },
        now,
      );
    }
    if (storedChallengeDeviceId && storedChallengeDeviceId !== deviceId) {
      return this.failSelfie(
        {
          companyId,
          riderId,
          deviceId,
          rawChallengeNonce: providedNonce,
          selfieReference,
          reasonCode: RIDER_SELFIE_REASON_CODES.challengeInvalid,
        },
        now,
      );
    }

    // Single-use claim: only one concurrent request can consume the challenge.
    const claim = await this.riders.updateOne(
      { companyId, riderId, shiftSelfieChallengeHash: storedChallengeHash },
      {
        $unset: {
          shiftSelfieChallengeHash: 1,
          shiftSelfieChallengeExpiresAt: 1,
          shiftSelfieChallengeDeviceId: 1,
        },
      },
    );
    if (claim && typeof claim.matchedCount === 'number' && claim.matchedCount === 0) {
      return this.failSelfie(
        {
          companyId,
          riderId,
          deviceId,
          rawChallengeNonce: providedNonce,
          selfieReference,
          reasonCode: RIDER_SELFIE_REASON_CODES.challengeInvalid,
        },
        now,
      );
    }

    const selfieReferenceHash = hashValue(selfieReference);
    let verification: Awaited<ReturnType<DeliveryProvidersService['kyc']['verifySelfie']>>;
    try {
      verification = await this.providers.kyc.verifySelfie({
        riderId,
        selfieReference,
        challengeNonce: providedNonce,
        deviceId,
      });
    } catch (error: any) {
      await this.failSelfie(
        {
          companyId,
          riderId,
          deviceId,
          rawChallengeNonce: providedNonce,
          selfieReference,
          reasonCode: RIDER_SELFIE_REASON_CODES.providerUnavailable,
        },
        now,
      );
      if (error instanceof ServiceUnavailableException) throw error;
      throw new ServiceUnavailableException({
        code: RIDER_SELFIE_REASON_CODES.providerUnavailable,
        message: 'Selfie/liveness verification provider is unavailable; shift stays blocked',
      });
    }

    const verified = verification?.verified === true && verification?.status === 'verified';
    if (!verified) {
      const reasonCode =
        String(verification?.reasonCode ?? '').trim() ||
        (verification?.status === 'manual_review'
          ? RIDER_SELFIE_REASON_CODES.manualReview
          : RIDER_SELFIE_REASON_CODES.rejected);
      return this.failSelfie(
        {
          companyId,
          riderId,
          deviceId,
          rawChallengeNonce: providedNonce,
          selfieReference,
          reasonCode,
          provider: verification?.provider,
          devMode: verification?.devMode,
          manualReview: verification?.manualReview === true || verification?.status === 'manual_review',
        },
        now,
      );
    }

    const shiftTtlSec = resolveShiftSelfieTtlSec(env);
    const expiresAt = new Date(now.getTime() + shiftTtlSec * 1000);
    const eventId = this.newEventId('slf', now);
    await this.riders.updateOne(
      { companyId, riderId },
      {
        $set: {
          shiftSelfieVerifiedAt: now,
          shiftSelfieExpiresAt: expiresAt,
          shiftSelfieLastStatus: 'verified',
          shiftSelfieLastReason: verification?.reasonCode ?? 'SELFIE_VERIFIED',
          shiftSelfieLastAttemptAt: now,
          shiftSelfieLastDeviceId: deviceId,
          shiftSelfieLastReferenceHash: selfieReferenceHash,
        },
        $unset: {
          shiftSelfieFailedAt: 1,
          shiftSelfieChallengeHash: 1,
          shiftSelfieChallengeExpiresAt: 1,
          shiftSelfieChallengeDeviceId: 1,
        },
      },
    );
    await this.recordSelfieEvent(
      {
        eventId,
        companyId,
        riderId,
        status: 'verified',
        reasonCode: verification?.reasonCode ?? 'SELFIE_VERIFIED',
        provider: verification?.provider,
        devMode: verification?.devMode,
        deviceId,
        challengeNonceHash: nonceHash,
        selfieReferenceHash,
        verifiedAt: now,
        expiresAt,
      },
      now,
    );
    await this.writeAudit(
      'delivery.rider.selfie.verified',
      companyId,
      riderId,
      eventId,
      {
        eventId,
        status: 'verified',
        reasonCode: verification?.reasonCode ?? null,
        provider: verification?.provider ?? null,
        devMode: verification?.devMode ?? null,
        deviceId,
        challengeNonceHash: nonceHash,
        selfieReferenceHash,
        verifiedAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
        expiresInSec: shiftTtlSec,
      },
    );
    return {
      verified: true,
      ...(verification?.reasonCode ? { reasonCode: String(verification.reasonCode) } : {}),
    };
  }

  async raiseSos(
    actor: DeliveryRiderPrincipal,
    dto: RiderSosDto,
    options: RiderSafetyOptions = {},
  ): Promise<DeliveryActionAckDto> {
    const { companyId, riderId } = this.scope(actor);
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException('SOS payload is required');
    }
    const lat = Number(dto.geo?.lat);
    const lng = Number(dto.geo?.lng);
    if (
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng > 180
    ) {
      throw new BadRequestException('geo.lat/lng must be valid coordinates');
    }
    let accuracyM: number | undefined;
    if (dto.accuracyM !== undefined && dto.accuracyM !== null) {
      const parsed = Number(dto.accuracyM);
      if (!Number.isFinite(parsed) || parsed < 0 || parsed > 5000) {
        throw new BadRequestException('accuracyM must be between 0 and 5000');
      }
      accuracyM = parsed;
    }
    const note = cleanText(dto.note, 500);
    const reportedJobId = cleanText(dto.jobId, 80);
    const now = this.now(options);
    const env = this.env(options);

    // Safety-first: SOS still records/raises even if the rider profile row or
    // job reference is missing; only attach richer masked context when present.
    const rider: any = plain(await this.riders.findOne({ companyId, riderId }).lean());
    const availability: any = plain(
      await this.availabilities.findOne({ companyId, riderId }).lean(),
    );
    const zoneIds: string[] = Array.isArray(rider?.zoneIds)
      ? Array.from(
          new Set<string>(
            rider.zoneIds
              .map((entry: any) => String(entry ?? '').trim())
              .filter((entry: string) => Boolean(entry)),
          ),
        ).slice(0, 20)
      : [];

    const candidateJobId = reportedJobId || (availability?.activeJobId ? String(availability.activeJobId) : undefined);
    let linkedJobId: string | undefined;
    if (candidateJobId) {
      try {
        const job: any = plain(
          await this.jobs.findOne({ companyId, jobId: candidateJobId }).lean(),
        );
        if (job && String(job?.assignment?.riderId ?? '') === riderId) {
          linkedJobId = candidateJobId;
        }
      } catch {
        /* best-effort link only */
      }
    }

    const shareMinutes = resolveSosLocationShareMinutes(env);
    const locationShareUntil = new Date(now.getTime() + shareMinutes * 60_000);
    const eventId = this.newEventId('sos', now);
    const maskedPhone = rider?.phone ? maskRiderPhone(rider.phone) : undefined;
    const availabilityLat = Number(availability?.lat);
    const availabilityLng = Number(availability?.lng);
    const availabilityGeo =
      Number.isFinite(availabilityLat) && Number.isFinite(availabilityLng)
        ? { lat: availabilityLat, lng: availabilityLng }
        : undefined;
    const evidence: Record<string, any> = {
      source: 'rider_sos_api',
      reportedGeo: { lat, lng },
      ...(accuracyM !== undefined ? { accuracyM } : {}),
      ...(reportedJobId ? { reportedJobId } : {}),
      ...(linkedJobId ? { linkedJobId } : {}),
      jobLinked: Boolean(linkedJobId),
      ...(availabilityGeo ? { availabilityGeo } : {}),
      ...(availability?.lastLocationAt
        ? { availabilityLocationAt: iso(availability.lastLocationAt) }
        : {}),
      zoneIds,
      locationShareUntil: locationShareUntil.toISOString(),
      hasNote: Boolean(note),
      ...(note ? { note } : {}),
      ...(maskedPhone ? { riderPhoneMasked: maskedPhone } : {}),
      ...(actor.deviceId ? { deviceId: String(actor.deviceId) } : {}),
      ...(availability?.mockLocationFlagged === true ? { mockLocationFlagged: true } : {}),
    };

    await this.safetyEvents.create({
      eventId,
      companyId,
      riderId,
      type: 'sos',
      status: 'open',
      priority: 'critical',
      ...(linkedJobId ? { jobId: linkedJobId } : {}),
      jobLinked: Boolean(linkedJobId),
      zoneIds,
      geo: { lat, lng },
      ...(accuracyM !== undefined ? { accuracyM } : {}),
      locationShareUntil,
      evidence,
      at: now,
    });

    const sosSet: Record<string, any> = {
      sosRaisedAt: now,
      sosActiveUntil: locationShareUntil,
      sosEventId: eventId,
      ...(linkedJobId ? { sosJobId: linkedJobId } : {}),
      sosZoneIds: zoneIds,
    };
    try {
      await this.availabilities.findOneAndUpdate(
        { companyId, riderId },
        {
          $set: sosSet,
          $setOnInsert: {
            companyId,
            riderId,
            status: 'OFFLINE',
            acceptingJobs: false,
            stale: false,
            lastSeq: null,
            version: 0,
            since: now,
          },
        },
        { upsert: true, new: true },
      );
    } catch {
      // Availability SOS marker is an enhancement; the alert/evidence row is authoritative.
    }

    const alertPayload = {
      eventId,
      type: 'sos',
      riderId,
      companyId,
      ...(linkedJobId ? { jobId: linkedJobId } : {}),
      geo: { lat, lng },
      accuracyM: accuracyM ?? null,
      zoneIds,
      locationShareUntil: locationShareUntil.toISOString(),
      ts: now.toISOString(),
    };
    await this.safePublish(() => this.realtime.publishToRider(riderId, 'rider:sos', alertPayload));
    for (const zoneId of zoneIds) {
      await this.safePublish(() => this.realtime.publishToZone(zoneId, 'rider:sos', alertPayload));
    }

    await this.writeAudit('delivery.rider.sos.raised', companyId, riderId, eventId, {
      eventId,
      type: 'sos',
      status: 'open',
      priority: 'critical',
      jobId: linkedJobId ?? null,
      jobLinked: Boolean(linkedJobId),
      zoneIds,
      geo: { lat, lng },
      accuracyM: accuracyM ?? null,
      locationShareUntil: locationShareUntil.toISOString(),
      hasNote: Boolean(note),
      ...(maskedPhone ? { riderPhoneMasked: maskedPhone } : {}),
    });

    return {
      ok: true,
      id: eventId,
      status: 'open',
      message: 'SOS raised; live location sharing is active and support has been alerted',
    };
  }
}
