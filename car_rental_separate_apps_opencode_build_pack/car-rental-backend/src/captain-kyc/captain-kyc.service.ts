import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { decryptValue } from '../common/security/field-encryption';
import type { DeliveryRiderPrincipal } from '../delivery/riders/rider-bearer.guard';
import { Rider } from '../delivery/riders/schemas/rider.schema';
import { RiderDocumentRecord } from '../delivery/riders/schemas/rider-document.schema';
import {
  KYC_ERROR_CODES,
  isKycConsentPurpose,
  isKycStatus,
  resolveCaptainKycPayoutGateEnabled,
  resolveKycConsentVersion,
  resolveKycHashPepper,
  resolveKycNameMatchTolerance,
  type KycConsentPurpose,
  type KycStatus,
} from './captain-kyc.constants';
import { CaptainKycAuditService } from './captain-kyc-audit.service';
import { safeKycErrorReason } from './captain-kyc-redaction';
import { DeliveryMetricsService } from '../delivery/observability/delivery-metrics.service';
import { NotificationDispatchService } from '../push/notification-dispatch.service';
import { dispatchNotificationBestEffort } from '../push/notification-dispatch.helper';
import {
  buildDuplicateIdentityFilter,
  buildLegacyCaptainKycRecord,
  buildVehicleIdentityDigests,
  computeKycExpiresAt,
  evaluateHolderNameMatch,
  evaluateKycConsent,
  evaluatePayoutEligibility,
  hashBankOrUpi,
  hashKycIdentifier,
  isLegacyApprovedKycRider,
  maskDlNumber,
  maskRcNumber,
  validateBankOrUpiDetails,
  validateDlNumber,
  validateRcNumber,
  KYC_DUPLICATE_HASH_FIELDS,
  KYC_DUPLICATE_IDENTITY_REASON,
  type BankOrUpiRawInput,
  type KycDuplicateHashField,
  type ParsedKycBankOrUpi,
} from './captain-kyc.rules';
import type {
  CaptainKycStatusResponse,
  DigiLockerSessionDto,
  VerifyBankDto,
  VerifyDlOnlyDto,
  VerifyFaceDto,
  VerifyFaceResponseDto,
  VerifyRcOnlyDto,
  VerifyRcOnlyResponseDto,
  VerifyVehicleDlDto,
} from './dto/captain-kyc.dto';
import { ApiSathiClient } from './providers/api-sathi.client';
import {
  CAPTAIN_KYC_VERIFICATION_PROVIDER,
  type DigiLockerCompletionResult,
  type IVerificationProvider,
  type VerificationResult,
} from './providers/verification-provider.interface';
import {
  CaptainKycRecord,
  type CaptainKycRecordDocument,
} from './schemas/captain-kyc-record.schema';

export type CaptainKycPrincipal = Pick<DeliveryRiderPrincipal, 'companyId' | 'riderId'>;

export interface CaptainKycOperationOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface EnsureBankVerifiedForPayoutOptions extends CaptainKycOperationOptions {
  /** Optional raw payout destination (in memory only); otherwise loaded from Rider payoutDetails. */
  payoutDestination?: BankOrUpiRawInput | null;
}

export interface PayoutBankVerificationResult {
  ok: true;
  bankVerified: true;
  cached: boolean;
  record: any;
}

export interface DigiLockerStartResponseDto {
  action: 'start';
  sessionId: string;
  redirectUrl: string;
  expiresAt?: string;
  consentGivenAt: string | null;
  consentVersion: string;
  consentPurposes: KycConsentPurpose[];
}

export interface DigiLockerCompleteResponseDto extends CaptainKycStatusResponse {
  action: 'complete';
}

export type DigiLockerSessionResponse =
  | DigiLockerStartResponseDto
  | DigiLockerCompleteResponseDto;

/** Include select:false hash fields when service logic needs them. */
const KYC_HASH_SELECT = '+dlHash +rcHash +bankOrUpiHash +bankVerifiedForHash';

function isoOrNull(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function newRecordId(): string {
  return `ckr_${randomBytes(8).toString('hex')}`;
}

/**
 * Staged Captain KYC service (Phase 2: Stage 1 identity + vehicle).
 *
 * Flow order for every verification mutation:
 *   auth scope (from rider token) -> explicit consent gate -> Stage 0 format
 *   validation -> duplicate hash gate -> persist draft with TTL -> provider
 *   call. Invalid/duplicate/consent-blocked requests make ZERO provider calls.
 *
 * Only masks, hashes, consent audit timestamps and opaque provider references
 * are persisted. Raw identifiers/holder names stay in request memory.
 */
@Injectable()
export class CaptainKycService {
  private readonly logger = new Logger(CaptainKycService.name);

  constructor(
    @InjectModel(CaptainKycRecord.name)
    private readonly records: Model<CaptainKycRecordDocument>,
    @Inject(CAPTAIN_KYC_VERIFICATION_PROVIDER)
    private readonly provider: IVerificationProvider,
    @Optional() private readonly audit?: CaptainKycAuditService,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<any>,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly notifications?: NotificationDispatchService,
    @Optional() private readonly apiSathi?: ApiSathiClient,
    @Optional() @InjectModel(RiderDocumentRecord.name) private readonly riderDocs?: Model<any>,
  ) {}

  /**
   * Phase 3: captain KYC status notifications (`system.kyc_verified` when
   * identity verification succeeds; `system.kyc_action_required` for review /
   * rejection outcomes). Best-effort and deduped per document version.
   */
  private async notifyKycOutcome(
    companyId: string,
    captainId: string,
    status: KycStatus | string,
    record: any,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<void> {
    const documentVersion =
      String(record?.consentVersion ?? '').trim() || resolveKycConsentVersion(env);
    if (status === 'identity_verified') {
      await dispatchNotificationBestEffort(this.notifications, {
        companyId,
        audience: 'captain',
        principalId: captainId,
        event: 'system.kyc_verified',
        data: {
          riderId: captainId,
          documentVersion,
          bankVerified: record?.bankVerified === true,
        },
        dedupeKey: `system:${captainId}:kyc_verified:${documentVersion}`,
        now,
        env,
      });
      return;
    }
    if (status === 'needs_review' || status === 'rejected') {
      await dispatchNotificationBestEffort(this.notifications, {
        companyId,
        audience: 'captain',
        principalId: captainId,
        event: 'system.kyc_action_required',
        data: {
          riderId: captainId,
          documentVersion,
          status: String(status),
          reasonCode: String(
            record?.rejectionReasonCode ?? record?.reviewReason ?? '',
          ).trim(),
        },
        dedupeKey: `system:${captainId}:kyc_action_required:${documentVersion}`,
        now,
        env,
      });
    }
  }

  private scope(principal: CaptainKycPrincipal): { companyId: string; captainId: string } {
    const companyId = String(principal?.companyId ?? '').trim();
    const captainId = String(principal?.riderId ?? '').trim();
    if (!companyId || !captainId) {
      throw new BadRequestException('Rider scope is required');
    }
    return { companyId, captainId };
  }

  private nowOf(options: CaptainKycOperationOptions): Date {
    return options?.now instanceof Date && Number.isFinite(options.now.getTime())
      ? options.now
      : new Date();
  }

  private envOf(options: CaptainKycOperationOptions): NodeJS.ProcessEnv {
    return options?.env ?? process.env;
  }

  private async findRecord(companyId: string, captainId: string): Promise<any> {
    const row: any = await this.records
      .findOne({ companyId, captainId })
      .select(KYC_HASH_SELECT)
      .lean();
    return row ?? null;
  }

  private async saveRecord(
    companyId: string,
    captainId: string,
    options: {
      set: Record<string, any>;
      unset?: Record<string, 1>;
      setOnInsert?: Record<string, any>;
    },
  ): Promise<any> {
    const update: Record<string, any> = {
      $set: options.set,
      $setOnInsert: {
        recordId: newRecordId(),
        companyId,
        captainId,
        ...(options.setOnInsert ?? {}),
      },
      $inc: { version: 1 },
    };
    if (options.unset && Object.keys(options.unset).length) {
      update.$unset = options.unset;
    }
    const saved: any = await this.records
      .findOneAndUpdate({ companyId, captainId }, update, {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
      })
      .select(KYC_HASH_SELECT)
      .lean();
    return saved;
  }

  private buildConsentFields(
    existing: any,
    grantedPurposes: KycConsentPurpose[],
    now: Date,
    env: NodeJS.ProcessEnv,
  ): {
    consentGivenAt: Date;
    consentVersion: string;
    consentPurposes: KycConsentPurpose[];
    consentWithdrawnAt: null;
  } {
    const existingPurposes: KycConsentPurpose[] = Array.isArray(existing?.consentPurposes)
      ? existing.consentPurposes.filter(isKycConsentPurpose)
      : [];
    const merged: KycConsentPurpose[] = [];
    for (const purpose of [...existingPurposes, ...grantedPurposes]) {
      if (!merged.includes(purpose)) merged.push(purpose);
    }
    return {
      consentGivenAt: now,
      consentVersion: resolveKycConsentVersion(env),
      consentPurposes: merged,
      consentWithdrawnAt: null,
    };
  }

  private assertConsent(
    input: { consentGiven?: unknown; consentPurposes?: unknown },
    existing: any,
    requiredPurpose: KycConsentPurpose,
  ): KycConsentPurpose[] {
    const decision = evaluateKycConsent({
      consentGiven: input?.consentGiven,
      consentPurposes: input?.consentPurposes,
      requiredPurpose,
      record: existing,
    });
    if (!decision.allowed) {
      throw new BadRequestException({
        code: KYC_ERROR_CODES.consentRequired,
        message: `Explicit consent for ${requiredPurpose} is required before verification`,
      });
    }
    return decision.purposes;
  }

  private auditSnapshot(record: any): Record<string, any> {
    if (!record) return {};
    const reasonCode = record.rejectionReasonCode || record.reviewReason || undefined;
    return {
      status: record.status,
      identityVerified: record.identityVerified === true,
      bankVerified: record.bankVerified === true,
      ...(typeof record.nameMatchScore === 'number' ? { nameMatchScore: record.nameMatchScore } : {}),
      ...(record.dlMasked ? { dlMasked: record.dlMasked } : {}),
      ...(record.rcMasked ? { rcMasked: record.rcMasked } : {}),
      ...(record.bankOrUpiMasked ? { bankOrUpiMasked: record.bankOrUpiMasked } : {}),
      ...(record.provider ? { provider: record.provider } : {}),
      ...(record.providerRefId ? { providerRefId: record.providerRefId } : {}),
      ...(record.consentVersion ? { consentVersion: record.consentVersion } : {}),
      ...(Array.isArray(record.consentPurposes) ? { consentPurposes: record.consentPurposes } : {}),
      consentGivenAt: isoOrNull(record.consentGivenAt),
      consentWithdrawnAt: isoOrNull(record.consentWithdrawnAt),
      lastVerifiedAt: isoOrNull(record.lastVerifiedAt),
      expiresAt: isoOrNull(record.expiresAt),
      ...(reasonCode ? { reasonCode } : {}),
    };
  }

  private async writeAudit(
    companyId: string,
    actorId: string,
    action: string,
    entityId: string | undefined,
    before: any,
    after: any,
  ): Promise<void> {
    if (!this.audit) return;
    await this.audit.write({
      companyId,
      actorId,
      action,
      entity: 'captain_kyc_record',
      ...(entityId ? { entityId } : {}),
      ...(before ? { before: this.auditSnapshot(before) } : {}),
      ...(after ? { after: this.auditSnapshot(after) } : {}),
    });
  }

  private async syncRiderIdentityFlag(
    companyId: string,
    captainId: string,
    verified: boolean,
  ): Promise<void> {
    if (!this.riders || typeof (this.riders as any).updateOne !== 'function') return;
    try {
      await (this.riders as any).updateOne(
        { companyId, riderId: captainId },
        { $set: { identityVerified: verified === true } },
      );
      if (verified === true) {
        await (this.riders as any).updateOne(
          {
            companyId,
            riderId: captainId,
            suspended: { $ne: true },
            status: { $nin: ['suspended', 'blocked'] },
          },
          { $set: { status: 'active', kycStatus: 'approved' } },
        );
      }
    } catch (error: any) {
      this.logger.warn(`pilot KYC identity flag sync failed: ${safeKycErrorReason(error)}`);
    }
  }

  private async writeProviderUnavailableAudit(
    companyId: string,
    captainId: string,
    entityId: string | undefined,
    error: unknown,
    stage: string,
  ): Promise<void> {
    this.deliveryMetrics?.inc('captain_kyc_provider_failures_total', { stage });
    if (!this.audit) return;
    const reason = safeKycErrorReason(error);
    this.logger.warn(`pilot KYC provider unavailable (${stage}, ${this.provider.name}): ${reason}`);
    await this.audit.write({
      companyId,
      actorId: captainId,
      action: 'captain.kyc.provider_unavailable',
      entity: 'captain_kyc_record',
      ...(entityId ? { entityId } : {}),
      after: {
        provider: this.provider.name,
        status: stage,
        reasonCode: reason,
      },
    });
  }

  private recordDuplicateBlocked(stage: string): void {
    this.deliveryMetrics?.inc('captain_kyc_duplicate_identity_blocked_total', { stage });
    this.logger.warn(`pilot KYC duplicate identity blocked (stage=${stage})`);
  }

  private async loadRiderRow(companyId: string, captainId: string): Promise<any | null> {
    if (!this.riders || typeof (this.riders as any).findOne !== 'function') return null;
    try {
      const query: any = (this.riders as any).findOne({ companyId, riderId: captainId });
      if (query && typeof query.lean === 'function') return await query.lean();
      return await query;
    } catch (error: any) {
      this.logger.warn(`pilot KYC legacy rider lookup failed: ${safeKycErrorReason(error)}`);
      return null;
    }
  }

  /**
   * C9.1 lazy legacy compatibility: approved captains from the pre-staged KYC
   * flow have no `captain_kyc_records` row. Materialize an idempotent
   * `identity_verified` record (identity consent grandfathered, bank not yet
   * verified) and backfill the safe `Rider.identityVerified` boolean.
   */
  private async ensureLegacyCompatibilityRecord(
    companyId: string,
    captainId: string,
    env: NodeJS.ProcessEnv,
    now: Date,
  ): Promise<any | null> {
    const existing = await this.findRecord(companyId, captainId);
    if (existing) return existing;
    const rider = await this.loadRiderRow(companyId, captainId);
    if (!rider || !isLegacyApprovedKycRider(rider)) return null;
    const legacyDoc = buildLegacyCaptainKycRecord({
      recordId: newRecordId(),
      companyId,
      captainId,
      rider,
      now,
      consentVersion: resolveKycConsentVersion(env),
    });
    if (!legacyDoc) return null;
    let saved: any = null;
    try {
      const query: any = this.records.findOneAndUpdate(
        { companyId, captainId },
        { $setOnInsert: legacyDoc },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      const selected =
        query && typeof query.select === 'function' ? query.select(KYC_HASH_SELECT) : query;
      saved = selected && typeof selected.lean === 'function' ? await selected.lean() : await selected;
    } catch (error: any) {
      const raced = await this.findRecord(companyId, captainId);
      if (raced) return raced;
      this.logger.warn(`pilot KYC legacy grandfather failed: ${safeKycErrorReason(error)}`);
      return null;
    }
    if (!saved) return null;
    await this.syncRiderIdentityFlag(companyId, captainId, true);
    await this.writeAudit(
      companyId,
      captainId,
      'captain.kyc.legacy_grandfathered',
      saved.recordId,
      null,
      saved,
    );
    return saved;
  }

  private async findDuplicateOwner(
    companyId: string,
    captainId: string,
    field: KycDuplicateHashField,
    hash: string,
  ): Promise<string | null> {
    const filter = buildDuplicateIdentityFilter({ companyId, captainId, field, hash });
    const match: any = await this.records
      .findOne(filter)
      .select('captainId status identityVerified')
      .lean();
    return match ? String(match.captainId ?? '') : null;
  }

  private async detectDuplicateHash(
    companyId: string,
    captainId: string,
    hashes: Partial<Record<KycDuplicateHashField, string | null | undefined>>,
  ): Promise<KycDuplicateHashField | null> {
    for (const field of KYC_DUPLICATE_HASH_FIELDS) {
      const hash = String(hashes[field] ?? '').trim();
      if (!hash) continue;
      const owner = await this.findDuplicateOwner(companyId, captainId, field, hash);
      if (owner) return field;
    }
    return null;
  }

  private toStatusResponse(record: any, env: NodeJS.ProcessEnv): CaptainKycStatusResponse {
    const status: KycStatus = isKycStatus(record?.status) ? record.status : 'unverified';
    const eligibility = evaluatePayoutEligibility(record, {
      payoutGateEnabled: resolveCaptainKycPayoutGateEnabled(env),
    });
    return {
      kycStatus: status,
      identityVerified: record?.identityVerified === true,
      bankVerified: record?.bankVerified === true,
      nameMatchScore:
        typeof record?.nameMatchScore === 'number' && Number.isFinite(record.nameMatchScore)
          ? record.nameMatchScore
          : null,
      consentGivenAt: isoOrNull(record?.consentGivenAt),
      canClaimPayouts: eligibility.canClaimPayouts,
      ...(record?.dlMasked ? { dlMasked: String(record.dlMasked) } : {}),
      ...(record?.rcMasked ? { rcMasked: String(record.rcMasked) } : {}),
      ...(record?.bankOrUpiMasked ? { bankOrUpiMasked: String(record.bankOrUpiMasked) } : {}),
      ...(record?.consentVersion ? { consentVersion: String(record.consentVersion) } : {}),
      ...(Array.isArray(record?.consentPurposes)
        ? { consentPurposes: record.consentPurposes.filter(isKycConsentPurpose) }
        : {}),
      consentWithdrawnAt: isoOrNull(record?.consentWithdrawnAt),
      lastVerifiedAt: isoOrNull(record?.lastVerifiedAt),
      expiresAt: isoOrNull(record?.expiresAt),
      ...(record?.verifiedCards && typeof record.verifiedCards === 'object'
        ? { docCards: record.verifiedCards }
        : {}),
    };
  }

  private statusResponse(
    saved: any,
    existing: any,
    env: NodeJS.ProcessEnv,
  ): CaptainKycStatusResponse {
    return this.toStatusResponse(saved ?? existing, env);
  }

  async getStatus(
    principal: CaptainKycPrincipal,
    options: CaptainKycOperationOptions = {},
  ): Promise<CaptainKycStatusResponse> {
    const { companyId, captainId } = this.scope(principal);
    const env = this.envOf(options);
    const now = this.nowOf(options);
    let record = await this.findRecord(companyId, captainId);
    if (!record) {
      record = await this.ensureLegacyCompatibilityRecord(companyId, captainId, env, now);
    }
    return this.toStatusResponse(record, env);
  }

  /**
   * Stage 1: verify driving licence + vehicle RC.
   * Never calls bank verification; a successful result is `identity_verified`
   * with `bankVerified: false`.
   */
  async verifyVehicleDl(
    principal: CaptainKycPrincipal,
    dto: VerifyVehicleDlDto,
    options: CaptainKycOperationOptions = {},
  ): Promise<CaptainKycStatusResponse> {
    const { companyId, captainId } = this.scope(principal);
    const now = this.nowOf(options);
    const env = this.envOf(options);
    const existing = await this.findRecord(companyId, captainId);

    const grantedPurposes = this.assertConsent(dto, existing, 'identity_vehicle_check');

    const pepper = resolveKycHashPepper(env);
    const digests = buildVehicleIdentityDigests({
      dlNumber: dto?.dlNumber,
      rcNumber: dto?.rcNumber,
      pepper,
    });
    if (!digests.ok) {
      throw new BadRequestException({
        code: KYC_ERROR_CODES.formatInvalid,
        reasonCode: digests.code,
        message: digests.message,
      });
    }

    const consentFields = this.buildConsentFields(existing, grantedPurposes, now, env);
    const baseSet: Record<string, any> = {
      dlMasked: digests.dlMasked,
      rcMasked: digests.rcMasked,
      dlHash: digests.dlHash,
      rcHash: digests.rcHash,
      ...consentFields,
      provider: this.provider.name,
    };

    // Stage 0 duplicate hash gate — zero provider calls on duplicate.
    const duplicateField = await this.detectDuplicateHash(companyId, captainId, {
      dlHash: digests.dlHash,
      rcHash: digests.rcHash,
    });
    if (duplicateField) {
      const flagged =
        existing?.status === 'identity_verified'
          ? existing
          : await this.saveRecord(companyId, captainId, {
              set: {
                ...baseSet,
                status: 'rejected',
                identityVerified: false,
                identityVerifiedAt: null,
                rejectionReasonCode: KYC_DUPLICATE_IDENTITY_REASON,
                expiresAt: computeKycExpiresAt('rejected', now, env),
              },
              unset: {
                reviewReason: 1,
                digilockerSessionRef: 1,
                digilockerSessionExpiresAt: 1,
              },
            });
      await this.writeAudit(
        companyId,
        captainId,
        'captain.kyc.duplicate_identity_blocked',
        flagged?.recordId,
        existing,
        flagged,
      );
      this.recordDuplicateBlocked('vehicle_dl');
      throw new ConflictException({
        code: KYC_ERROR_CODES.duplicateIdentity,
        reasonCode: KYC_DUPLICATE_IDENTITY_REASON,
        field: duplicateField,
        message:
          'This driving licence or vehicle RC is already linked to another verified pilot account',
      });
    }

    const currentlyVerified = existing?.status === 'identity_verified';
    if (!currentlyVerified) {
      await this.saveRecord(companyId, captainId, {
        set: {
          ...baseSet,
          status: 'unverified',
          identityVerified: false,
          identityVerifiedAt: null,
          expiresAt: computeKycExpiresAt('unverified', now, env),
        },
        unset: {
          rejectionReasonCode: 1,
          reviewReason: 1,
          digilockerSessionRef: 1,
          digilockerSessionExpiresAt: 1,
        },
      });
    }

    let dlResult: VerificationResult;
    let rcResult: VerificationResult;
    try {
      [dlResult, rcResult] = await Promise.all([
        this.provider.verifyDl({
          dlNumber: digests.dlNormalized,
          holderName: String(dto?.dlHolderName ?? '').trim(),
          ...(dto?.dlDob ? { dob: String(dto.dlDob).trim() } : {}),
        }),
        this.provider.verifyRc({
          rcNumber: digests.rcNormalized,
          holderName: String(dto?.rcHolderName ?? '').trim(),
        }),
      ]);
    } catch (error: any) {
      // Draft (if it replaced an unverified record) has status unverified + TTL.
      await this.writeProviderUnavailableAudit(
        companyId,
        captainId,
        existing?.recordId,
        error,
        'vehicle_dl',
      );
      throw new ServiceUnavailableException({
        code: KYC_ERROR_CODES.providerUnavailable,
        message: 'Identity verification provider is temporarily unavailable; no verification was recorded',
      });
    }

    const dlOk = dlResult?.verified === true;
    const rcOk = rcResult?.verified === true;
    const nameMatch = evaluateHolderNameMatch(dto?.dlHolderName, dto?.rcHolderName, { env });

    let finalStatus: KycStatus;
    let identityVerified = false;
    let rejectionReasonCode: string | undefined;
    let reviewReason: string | undefined;
    if (dlOk && rcOk && nameMatch.matched) {
      finalStatus = 'identity_verified';
      identityVerified = true;
    } else if (dlOk && rcOk) {
      finalStatus = 'needs_review';
      reviewReason = 'HOLDER_NAME_MISMATCH';
    } else {
      finalStatus = 'rejected';
      rejectionReasonCode =
        (!dlOk && dlResult?.reasonCode) ||
        (!rcOk && rcResult?.reasonCode) ||
        'PROVIDER_REJECTED';
    }

    const providerRefId =
      [dlResult?.providerRefId, rcResult?.providerRefId]
        .map((value) => String(value ?? '').trim())
        .filter(Boolean)
        .join('|') || undefined;

    const saved = await this.saveRecord(companyId, captainId, {
      set: {
        ...baseSet,
        provider: dlResult?.provider || rcResult?.provider || this.provider.name,
        status: finalStatus,
        identityVerified,
        identityVerifiedAt: identityVerified ? now : null,
        lastVerifiedAt: identityVerified ? now : existing?.lastVerifiedAt ?? null,
        nameMatchScore: nameMatch.score,
        expiresAt: computeKycExpiresAt(finalStatus, now, env),
        ...(providerRefId ? { providerRefId } : {}),
        ...(rejectionReasonCode ? { rejectionReasonCode } : {}),
        ...(reviewReason ? { reviewReason } : {}),
      },
      unset: {
        ...(!rejectionReasonCode ? { rejectionReasonCode: 1 } : {}),
        ...(!reviewReason ? { reviewReason: 1 } : {}),
        digilockerSessionRef: 1,
        digilockerSessionExpiresAt: 1,
      },
    });

    await this.syncRiderIdentityFlag(companyId, captainId, identityVerified);
    const action =
      finalStatus === 'identity_verified'
        ? 'captain.kyc.identity_verified'
        : finalStatus === 'needs_review'
          ? 'captain.kyc.needs_review'
          : 'captain.kyc.rejected';
    await this.writeAudit(companyId, captainId, action, saved?.recordId, existing, saved);
    await this.notifyKycOutcome(companyId, captainId, finalStatus, saved ?? existing, now, env);
    const docCards: Record<string, any> = {};
    if (dlResult?.cardDetails) docCards.dl = dlResult.cardDetails;
    if (rcResult?.cardDetails) docCards.rc = rcResult.cardDetails;
    return {
      ...this.statusResponse(saved, existing, env),
      ...(Object.keys(docCards).length > 0 ? { docCards } : {}),
    };
  }

  /**
   * Stage 1 consent-based DigiLocker flow (`start` or `complete`).
   */
  async digilockerSession(
    principal: CaptainKycPrincipal,
    dto: DigiLockerSessionDto,
    options: CaptainKycOperationOptions = {},
  ): Promise<DigiLockerSessionResponse> {
    const { companyId, captainId } = this.scope(principal);
    const now = this.nowOf(options);
    const env = this.envOf(options);
    const existing = await this.findRecord(companyId, captainId);

    const grantedPurposes = this.assertConsent(dto, existing, 'identity_vehicle_check');
    const action = dto?.action ?? (String(dto?.sessionId ?? '').trim() ? 'complete' : 'start');
    if (action === 'start') {
      return this.startDigiLocker(companyId, captainId, existing, grantedPurposes, now, env);
    }
    return this.completeDigiLocker(
      companyId,
      captainId,
      existing,
      dto,
      grantedPurposes,
      now,
      env,
    );
  }

  private async startDigiLocker(
    companyId: string,
    captainId: string,
    existing: any,
    grantedPurposes: KycConsentPurpose[],
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<DigiLockerStartResponseDto> {
    let riderContact: { mobile?: string; emailId?: string; firstName?: string } = {};
    if (this.riders) {
      try {
        const riderRow: any = await this.riders
          .findOne({ companyId, riderId: captainId })
          .select('phone email fullName')
          .lean();
        const digits = String(riderRow?.phone ?? '').replace(/\D+/g, '');
        const mobile = digits.length >= 10 ? digits.slice(-10) : undefined;
        const emailId = String(riderRow?.email ?? '').trim() || undefined;
        const firstName = String(riderRow?.fullName ?? '').trim().split(/\s+/)[0] || undefined;
        riderContact = { mobile, emailId, firstName };
      } catch {
        // Proceed without rider contact enrichment; provider handles missing fields.
      }
    }
    let result;
    try {
      result = await this.provider.startDigiLockerSession({
        captainId,
        purposes: grantedPurposes,
        ...riderContact,
      });
    } catch (error: any) {
      await this.writeProviderUnavailableAudit(
        companyId,
        captainId,
        existing?.recordId,
        error,
        'digilocker_start',
      );
      throw new ServiceUnavailableException({
        code: KYC_ERROR_CODES.providerUnavailable,
        message: 'DigiLocker verification provider is temporarily unavailable',
      });
    }
    const sessionId = String(result?.sessionId ?? '').trim();
    const redirectUrl = String(result?.redirectUrl ?? '').trim();
    if (!sessionId || !redirectUrl) {
      await this.writeProviderUnavailableAudit(
        companyId,
        captainId,
        existing?.recordId,
        new Error('INVALID_PROVIDER_RESPONSE'),
        'digilocker_start',
      );
      throw new ServiceUnavailableException({
        code: KYC_ERROR_CODES.providerUnavailable,
        message: 'DigiLocker verification provider returned an invalid session',
      });
    }

    const parsedExpiry = result?.expiresAt ? new Date(String(result.expiresAt)) : null;
    const sessionExpiresAt =
      parsedExpiry && Number.isFinite(parsedExpiry.getTime())
        ? parsedExpiry
        : new Date(now.getTime() + 15 * 60_000);
    const consentFields = this.buildConsentFields(existing, grantedPurposes, now, env);
    const preserveVerified = existing?.status === 'identity_verified';

    const saved = await this.saveRecord(companyId, captainId, {
      set: {
        ...consentFields,
        provider: result?.provider || this.provider.name,
        ...(result?.providerRefId ? { providerRefId: String(result.providerRefId) } : {}),
        digilockerSessionRef: sessionId,
        digilockerSessionExpiresAt: sessionExpiresAt,
        ...(preserveVerified
          ? {}
          : {
              status: 'unverified',
              identityVerified: false,
              identityVerifiedAt: null,
              expiresAt: computeKycExpiresAt('unverified', now, env),
            }),
      },
      unset: preserveVerified
        ? undefined
        : { rejectionReasonCode: 1, reviewReason: 1 },
    });
    await this.writeAudit(
      companyId,
      captainId,
      'captain.kyc.digilocker_started',
      saved?.recordId,
      existing,
      saved,
    );
    return {
      action: 'start',
      sessionId,
      redirectUrl,
      expiresAt: sessionExpiresAt.toISOString(),
      consentGivenAt: isoOrNull(consentFields.consentGivenAt),
      consentVersion: consentFields.consentVersion,
      consentPurposes: consentFields.consentPurposes,
    };
  }

  private async completeDigiLocker(
    companyId: string,
    captainId: string,
    existing: any,
    dto: DigiLockerSessionDto,
    grantedPurposes: KycConsentPurpose[],
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<DigiLockerCompleteResponseDto> {
    const sessionId = String(dto?.sessionId ?? '').trim();
    if (!sessionId) {
      throw new BadRequestException({
        code: KYC_ERROR_CODES.formatInvalid,
        reasonCode: 'SESSION_ID_REQUIRED',
        message: 'sessionId is required to complete DigiLocker verification',
      });
    }

    let result: DigiLockerCompletionResult;
    try {
      result = await this.provider.completeDigiLockerSession({
        sessionId,
        captainId,
        ...(dto?.code ? { code: String(dto.code) } : {}),
      });
    } catch (error: any) {
      await this.writeProviderUnavailableAudit(
        companyId,
        captainId,
        existing?.recordId,
        error,
        'digilocker_complete',
      );
      throw new ServiceUnavailableException({
        code: KYC_ERROR_CODES.providerUnavailable,
        message: 'DigiLocker verification provider is temporarily unavailable',
      });
    }

    const pepper = resolveKycHashPepper(env);
    const consentFields = this.buildConsentFields(existing, grantedPurposes, now, env);
    const providedDl = String(result?.dlNumber ?? '').trim();
    const providedRc = String(result?.rcNumber ?? '').trim();

    const baseSet: Record<string, any> = {
      ...consentFields,
      provider: result?.provider || this.provider.name,
      ...(result?.providerRefId ? { providerRefId: String(result.providerRefId) } : {}),
    };

    let dlHash: string | undefined = existing?.dlHash;
    let rcHash: string | undefined = existing?.rcHash;
    let dlMasked: string | undefined = existing?.dlMasked;
    let rcMasked: string | undefined = existing?.rcMasked;

    if (providedDl) {
      const dl = validateDlNumber(providedDl);
      if (!dl.ok) {
        await this.writeProviderUnavailableAudit(
          companyId,
          captainId,
          existing?.recordId,
          new Error('INVALID_PROVIDER_DOCUMENT_RESPONSE'),
          'digilocker_complete',
        );
        throw new ServiceUnavailableException({
          code: KYC_ERROR_CODES.providerUnavailable,
          message: 'DigiLocker verification provider returned an invalid DL reference',
        });
      }
      dlHash = hashKycIdentifier('dl', dl.normalized, pepper);
      dlMasked = maskDlNumber(dl.normalized);
      baseSet.dlHash = dlHash;
      baseSet.dlMasked = dlMasked;
    }
    if (providedRc) {
      const rc = validateRcNumber(providedRc);
      if (!rc.ok) {
        await this.writeProviderUnavailableAudit(
          companyId,
          captainId,
          existing?.recordId,
          new Error('INVALID_PROVIDER_DOCUMENT_RESPONSE'),
          'digilocker_complete',
        );
        throw new ServiceUnavailableException({
          code: KYC_ERROR_CODES.providerUnavailable,
          message: 'DigiLocker verification provider returned an invalid RC reference',
        });
      }
      rcHash = hashKycIdentifier('rc', rc.normalized, pepper);
      rcMasked = maskRcNumber(rc.normalized);
      baseSet.rcHash = rcHash;
      baseSet.rcMasked = rcMasked;
    }

    const providerVerified = result?.verified === true;

    if (providerVerified) {
      const duplicateField = await this.detectDuplicateHash(companyId, captainId, {
        ...(providedDl ? { dlHash } : {}),
        ...(providedRc ? { rcHash } : {}),
      });
      if (duplicateField) {
        const flagged =
          existing?.status === 'identity_verified'
            ? existing
            : await this.saveRecord(companyId, captainId, {
                set: {
                  ...baseSet,
                  status: 'rejected',
                  identityVerified: false,
                  identityVerifiedAt: null,
                  rejectionReasonCode: KYC_DUPLICATE_IDENTITY_REASON,
                  expiresAt: computeKycExpiresAt('rejected', now, env),
                },
                unset: {
                  reviewReason: 1,
                  digilockerSessionRef: 1,
                  digilockerSessionExpiresAt: 1,
                },
              });
        await this.writeAudit(
          companyId,
          captainId,
          'captain.kyc.duplicate_identity_blocked',
          flagged?.recordId,
          existing,
          flagged,
        );
        this.recordDuplicateBlocked('digilocker_complete');
        throw new ConflictException({
          code: KYC_ERROR_CODES.duplicateIdentity,
          reasonCode: KYC_DUPLICATE_IDENTITY_REASON,
          field: duplicateField,
          message:
            'This driving licence or vehicle RC is already linked to another verified pilot account',
        });
      }
    }

    const dlName = String(result?.dlHolderName || result?.holderName || '').trim();
    const rcName = String(result?.rcHolderName || result?.holderName || '').trim();
    let nameScore: number | null =
      typeof existing?.nameMatchScore === 'number' ? existing.nameMatchScore : null;
    let nameMatched = true;
    if (dlName && rcName) {
      const match = evaluateHolderNameMatch(dlName, rcName, { env });
      nameScore = match.score;
      nameMatched = match.matched;
    } else if (
      typeof result?.nameMatchScore === 'number' &&
      Number.isFinite(result.nameMatchScore)
    ) {
      const clamped = Math.min(1, Math.max(0, result.nameMatchScore));
      nameScore = Math.round(clamped * 10000) / 10000;
      nameMatched = clamped >= resolveKycNameMatchTolerance(env);
    }

    let finalStatus: KycStatus;
    let identityVerified = false;
    let rejectionReasonCode: string | undefined;
    let reviewReason: string | undefined;
    if (providerVerified && nameMatched) {
      finalStatus = 'identity_verified';
      identityVerified = true;
    } else if (providerVerified) {
      finalStatus = 'needs_review';
      reviewReason = 'HOLDER_NAME_MISMATCH';
    } else {
      finalStatus = 'rejected';
      rejectionReasonCode = result?.reasonCode || 'DIGILOCKER_REJECTED';
    }

    const saved = await this.saveRecord(companyId, captainId, {
      set: {
        ...baseSet,
        status: finalStatus,
        identityVerified,
        identityVerifiedAt: identityVerified ? now : null,
        lastVerifiedAt: identityVerified ? now : existing?.lastVerifiedAt ?? null,
        ...(nameScore !== null ? { nameMatchScore: nameScore } : {}),
        expiresAt: computeKycExpiresAt(finalStatus, now, env),
        ...(rejectionReasonCode ? { rejectionReasonCode } : {}),
        ...(reviewReason ? { reviewReason } : {}),
      },
      unset: {
        ...(!rejectionReasonCode ? { rejectionReasonCode: 1 } : {}),
        ...(!reviewReason ? { reviewReason: 1 } : {}),
        digilockerSessionRef: 1,
        digilockerSessionExpiresAt: 1,
      },
    });

    await this.syncRiderIdentityFlag(companyId, captainId, identityVerified);
    const action =
      finalStatus === 'identity_verified'
        ? 'captain.kyc.identity_verified'
        : finalStatus === 'needs_review'
          ? 'captain.kyc.needs_review'
          : 'captain.kyc.rejected';
    await this.writeAudit(companyId, captainId, action, saved?.recordId, existing, saved);
    await this.notifyKycOutcome(companyId, captainId, finalStatus, saved ?? existing, now, env);
    return {
      action: 'complete',
      ...this.statusResponse(saved, existing, env),
      ...(result?.cardDetails ? { docCards: { aadhaar: result.cardDetails } } : {}),
    };
  }

  // -------------------------------------------------------------------------
  // Phase 3 — Stage 2 bank/UPI verification (gated at payout) + cache
  // -------------------------------------------------------------------------

  private kycIncompleteError(): ForbiddenException {
    return new ForbiddenException({
      code: KYC_ERROR_CODES.incomplete,
      message: 'Pilot KYC identity verification must be complete before payout',
    });
  }

  private consentBlockedError(
    message = 'Explicit KYC consent is required before verification',
  ): ForbiddenException {
    return new ForbiddenException({
      code: KYC_ERROR_CODES.consentRequired,
      message,
    });
  }

  private bankVerificationRequiredError(reasonCode?: string): ForbiddenException {
    return new ForbiddenException({
      code: KYC_ERROR_CODES.bankVerificationRequired,
      ...(reasonCode ? { reasonCode } : {}),
      message: 'Bank/UPI verification is required before payout or reward claim',
    });
  }

  private async loadRiderPayoutDestination(
    companyId: string,
    captainId: string,
  ): Promise<BankOrUpiRawInput | null> {
    if (!this.riders) return null;
    const rider: any = await this.riders.findOne({ companyId, riderId: captainId }).lean();
    if (!rider) return null;
    const details =
      rider.payoutDetails && typeof rider.payoutDetails === 'object' ? rider.payoutDetails : {};
    const method = String(details.method || rider.payoutMethod || '').trim().toLowerCase();
    const accountHolderName = String(details.accountHolderName ?? '').trim();
    if (!method || !accountHolderName) return null;
    if (method === 'bank') {
      return {
        method,
        accountHolderName,
        accountNumber: String(decryptValue(details.bankAccountNumber) ?? '').trim(),
        ifscCode: String(decryptValue(details.ifscCode) ?? '').trim(),
      };
    }
    if (method === 'upi') {
      return {
        method,
        accountHolderName,
        upiId: String(decryptValue(details.upiId) ?? '').trim(),
      };
    }
    return null;
  }

  private async flagBankDuplicate(
    companyId: string,
    captainId: string,
    existing: any,
    bankSet: Record<string, any>,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<any> {
    if (existing?.status === 'identity_verified') {
      return this.saveRecord(companyId, captainId, {
        set: {
          ...bankSet,
          bankVerified: false,
          bankVerifiedAt: null,
          reviewReason: 'duplicate_identity',
        },
        unset: { bankVerifiedForHash: 1 },
      });
    }
    return this.saveRecord(companyId, captainId, {
      set: {
        ...bankSet,
        status: 'rejected',
        identityVerified: false,
        identityVerifiedAt: null,
        rejectionReasonCode: KYC_DUPLICATE_IDENTITY_REASON,
        bankVerified: false,
        bankVerifiedAt: null,
        expiresAt: computeKycExpiresAt('rejected', now, env),
      },
      unset: { bankVerifiedForHash: 1, reviewReason: 1 },
    });
  }

  /**
   * Stage 2: verify bank/UPI payout destination.
   *
   * Consent (`payout_bank_check`) -> format validation -> duplicate hash ->
   * cache hit (same hash, zero provider calls) -> provider verification.
   * Hash is updated/invalidated whenever bank details change.
   */
  async verifyBank(
    principal: CaptainKycPrincipal,
    dto: VerifyBankDto,
    options: CaptainKycOperationOptions = {},
  ): Promise<CaptainKycStatusResponse> {
    const { companyId, captainId } = this.scope(principal);
    const now = this.nowOf(options);
    const env = this.envOf(options);
    let existing = await this.findRecord(companyId, captainId);
    if (!existing) {
      existing = await this.ensureLegacyCompatibilityRecord(companyId, captainId, env, now);
    }

    const grantedPurposes = this.assertConsent(dto, existing, 'payout_bank_check');
    const parsed = validateBankOrUpiDetails({
      method: dto?.method,
      accountHolderName: dto?.accountHolderName,
      accountNumber: dto?.accountNumber,
      ifscCode: dto?.ifscCode,
      upiId: dto?.upiId,
    });
    if (!parsed.ok) {
      throw new BadRequestException({
        code: KYC_ERROR_CODES.formatInvalid,
        reasonCode: parsed.code,
        message: parsed.message,
      });
    }

    const pepper = resolveKycHashPepper(env);
    const hash = hashBankOrUpi(parsed.value, pepper);
    const consentFields = this.buildConsentFields(existing, grantedPurposes, now, env);

    // Stage 0 duplicate hash gate — zero provider calls on duplicate.
    const duplicateField = await this.detectDuplicateHash(companyId, captainId, {
      bankOrUpiHash: hash,
    });
    if (duplicateField) {
      const flagged = await this.flagBankDuplicate(
        companyId,
        captainId,
        existing,
        {
          ...consentFields,
          bankOrUpiHash: hash,
          bankOrUpiMasked: parsed.value.masked,
          provider: this.provider.name,
        },
        now,
        env,
      );
      await this.writeAudit(
        companyId,
        captainId,
        'captain.kyc.duplicate_identity_blocked',
        flagged?.recordId,
        existing,
        flagged,
      );
      this.recordDuplicateBlocked('verify_bank');
      throw new ConflictException({
        code: KYC_ERROR_CODES.duplicateIdentity,
        reasonCode: KYC_DUPLICATE_IDENTITY_REASON,
        field: duplicateField,
        message: 'This bank/UPI payout account is already linked to another verified pilot account',
      });
    }

    // Cache hit: same hash already verified -> zero provider calls.
    const hashCached =
      existing?.bankVerified === true &&
      String(existing?.bankOrUpiHash ?? '') === hash &&
      (!existing?.bankVerifiedForHash || String(existing.bankVerifiedForHash) === hash);
    if (hashCached) {
      const saved = await this.saveRecord(companyId, captainId, {
        set: {
          ...consentFields,
          bankOrUpiHash: hash,
          bankOrUpiMasked: parsed.value.masked,
          provider: existing?.provider || this.provider.name,
          expiresAt: computeKycExpiresAt(existing?.status ?? 'unverified', now, env),
        },
      });
      await this.writeAudit(
        companyId,
        captainId,
        'captain.kyc.bank_verified_cached',
        saved?.recordId ?? existing?.recordId,
        existing,
        saved,
      );
      return this.statusResponse(saved, existing, env);
    }

    // Persist draft: new/changed hash always resets the bank verification cache.
    const baseSet: Record<string, any> = {
      ...consentFields,
      bankOrUpiHash: hash,
      bankOrUpiMasked: parsed.value.masked,
      bankVerified: false,
      bankVerifiedAt: null,
      provider: this.provider.name,
      ...(existing?.status
        ? {}
        : { status: 'unverified', identityVerified: false }),
      expiresAt: computeKycExpiresAt(existing?.status ?? 'unverified', now, env),
    };
    await this.saveRecord(companyId, captainId, {
      set: baseSet,
      unset: { bankVerifiedForHash: 1 },
    });

    let result;
    try {
      result = await this.provider.verifyBankOrUpi({
        method: parsed.value.method,
        accountHolderName: parsed.value.accountHolderName,
        ...(parsed.value.method === 'bank'
          ? { accountNumber: parsed.value.accountNumber, ifscCode: parsed.value.ifscCode }
          : { upiId: parsed.value.upiId }),
      });
    } catch (error: any) {
      await this.writeProviderUnavailableAudit(
        companyId,
        captainId,
        existing?.recordId,
        error,
        'verify_bank',
      );
      throw new ServiceUnavailableException({
        code: KYC_ERROR_CODES.providerUnavailable,
        message: 'Bank verification provider is temporarily unavailable; no bank verification was recorded',
      });
    }

    if (result?.verified !== true) {
      const rejected = await this.saveRecord(companyId, captainId, {
        set: {
          ...consentFields,
          bankOrUpiHash: hash,
          bankOrUpiMasked: parsed.value.masked,
          bankVerified: false,
          bankVerifiedAt: null,
          provider: result?.provider || this.provider.name,
          ...(result?.providerRefId ? { providerRefId: String(result.providerRefId) } : {}),
          expiresAt: computeKycExpiresAt(existing?.status ?? 'unverified', now, env),
        },
        unset: { bankVerifiedForHash: 1 },
      });
      await this.writeAudit(
        companyId,
        captainId,
        'captain.kyc.bank_rejected',
        rejected?.recordId,
        existing,
        rejected,
      );
      await this.notifyKycOutcome(
        companyId,
        captainId,
        'needs_review',
        { ...(rejected ?? existing), reviewReason: result?.reasonCode || 'BANK_VERIFICATION_FAILED' },
        now,
        env,
      );
      throw new UnprocessableEntityException({
        code: KYC_ERROR_CODES.bankVerificationRequired,
        reasonCode: result?.reasonCode || 'BANK_VERIFICATION_FAILED',
        message: 'Bank/UPI verification failed; the payout account could not be verified',
      });
    }

    const saved = await this.saveRecord(companyId, captainId, {
      set: {
        ...consentFields,
        bankOrUpiHash: hash,
        bankOrUpiMasked: parsed.value.masked,
        bankVerified: true,
        bankVerifiedAt: now,
        bankVerifiedForHash: hash,
        lastVerifiedAt: now,
        provider: result?.provider || this.provider.name,
        ...(result?.providerRefId ? { providerRefId: String(result.providerRefId) } : {}),
        ...(result?.cardDetails
          ? {
              verifiedCards: {
                ...(existing?.verifiedCards && typeof existing.verifiedCards === 'object'
                  ? existing.verifiedCards
                  : {}),
                bank: result.cardDetails,
              },
            }
          : {}),
        expiresAt: computeKycExpiresAt(existing?.status ?? 'unverified', now, env),
      },
    });
    await this.writeAudit(
      companyId,
      captainId,
      'captain.kyc.bank_verified',
      saved?.recordId,
      existing,
      saved,
    );
    if (String(saved?.status ?? '') === 'identity_verified') {
      await this.notifyKycOutcome(
        companyId,
        captainId,
        'identity_verified',
        saved ?? existing,
        now,
        env,
      );
    }
    return {
      ...this.statusResponse(saved, existing, env),
      ...(result?.cardDetails ? { docCards: { bank: result.cardDetails } } : {}),
    };
  }

  /**
   * Gate used by payout/settlement, milestone cash bonus and Free-Day release.
   * Triggers `verifyBankOrUpi` only when needed and caches its result per hash.
   */
  async ensureBankVerifiedForPayout(
    captainIdInput: string,
    companyIdInput?: string,
    options: EnsureBankVerifiedForPayoutOptions = {},
  ): Promise<PayoutBankVerificationResult> {
    const captainId = String(captainIdInput ?? '').trim();
    if (!captainId) throw new BadRequestException('captainId is required');
    const now = this.nowOf(options);
    const env = this.envOf(options);

    let companyId = String(companyIdInput ?? '').trim();
    if (!companyId) {
      const found: any = await this.records
        .findOne({ captainId })
        .select('companyId')
        .lean();
      companyId = String(found?.companyId ?? '').trim();
      if (!companyId) throw this.kycIncompleteError();
    }

    // Rollout/rollback switch: when explicitly disabled, payout/reward gates
    // pass through without requiring staged KYC or bank verification.
    if (!resolveCaptainKycPayoutGateEnabled(env)) {
      const existing = await this.findRecord(companyId, captainId);
      return { ok: true, bankVerified: true, cached: true, record: existing ?? null };
    }

    let existing = await this.findRecord(companyId, captainId);
    if (!existing) {
      existing = await this.ensureLegacyCompatibilityRecord(companyId, captainId, env, now);
    }
    if (!existing || existing.status !== 'identity_verified') {
      throw this.kycIncompleteError();
    }
    if (existing.consentWithdrawnAt) {
      throw this.consentBlockedError(
        'KYC consent was withdrawn; fresh consent and verification are required before payout',
      );
    }

    const hasPayoutConsent =
      Array.isArray(existing.consentPurposes) &&
      existing.consentPurposes.includes('payout_bank_check');

    let destination: BankOrUpiRawInput | null = null;
    if (options.payoutDestination !== undefined) {
      destination = options.payoutDestination;
    } else {
      destination = await this.loadRiderPayoutDestination(companyId, captainId);
    }

    if (existing.bankVerified === true && existing.bankOrUpiHash) {
      if (!hasPayoutConsent) {
        throw this.bankVerificationRequiredError('PAYOUT_CONSENT_REQUIRED');
      }
      if (destination) {
        const parsed = validateBankOrUpiDetails(destination);
        if (!parsed.ok) {
          throw this.bankVerificationRequiredError(parsed.code);
        }
        const currentHash = hashBankOrUpi(parsed.value, resolveKycHashPepper(env));
        if (currentHash === String(existing.bankOrUpiHash)) {
          return { ok: true, bankVerified: true, cached: true, record: existing };
        }
        // Payout details changed: invalidate the cached verification for old hash.
        await this.saveRecord(companyId, captainId, {
          set: {
            bankOrUpiHash: currentHash,
            bankOrUpiMasked: parsed.value.masked,
            bankVerified: false,
            bankVerifiedAt: null,
            expiresAt: computeKycExpiresAt(existing.status, now, env),
          },
          unset: { bankVerifiedForHash: 1 },
        });
        const refreshed = {
          ...existing,
          bankOrUpiHash: currentHash,
          bankOrUpiMasked: parsed.value.masked,
          bankVerified: false,
          bankVerifiedAt: null,
        };
        return this.performPayoutBankVerification(
          companyId,
          captainId,
          refreshed,
          parsed.value,
          hasPayoutConsent,
          now,
          env,
          existing,
        );
      }
      // No live destination source to compare; trust cached hash only with active consent.
      return { ok: true, bankVerified: true, cached: true, record: existing };
    }

    // Not yet verified: auto verification requires active payout consent + valid destination.
    if (!hasPayoutConsent) {
      throw this.bankVerificationRequiredError('PAYOUT_CONSENT_REQUIRED');
    }
    if (!destination) {
      throw this.bankVerificationRequiredError('BANK_DETAILS_MISSING');
    }
    const parsed = validateBankOrUpiDetails(destination);
    if (!parsed.ok) {
      throw this.bankVerificationRequiredError(parsed.code);
    }
    return this.performPayoutBankVerification(
      companyId,
      captainId,
      existing,
      parsed.value,
      true,
      now,
      env,
      existing,
    );
  }

  private async performPayoutBankVerification(
    companyId: string,
    captainId: string,
    record: any,
    parsed: ParsedKycBankOrUpi,
    hasPayoutConsent: boolean,
    now: Date,
    env: NodeJS.ProcessEnv,
    originalRecord: any,
  ): Promise<PayoutBankVerificationResult> {
    if (!hasPayoutConsent) {
      throw this.bankVerificationRequiredError('PAYOUT_CONSENT_REQUIRED');
    }
    const pepper = resolveKycHashPepper(env);
    const hash = hashBankOrUpi(parsed, pepper);

    const duplicateField = await this.detectDuplicateHash(companyId, captainId, {
      bankOrUpiHash: hash,
    });
    if (duplicateField) {
      const flagged = await this.flagBankDuplicate(
        companyId,
        captainId,
        record,
        {
          bankOrUpiHash: hash,
          bankOrUpiMasked: parsed.masked,
          provider: this.provider.name,
        },
        now,
        env,
      );
      await this.writeAudit(
        companyId,
        captainId,
        'captain.kyc.duplicate_identity_blocked',
        flagged?.recordId ?? record?.recordId,
        originalRecord,
        flagged,
      );
      this.recordDuplicateBlocked('payout_bank');
      throw new ConflictException({
        code: KYC_ERROR_CODES.duplicateIdentity,
        reasonCode: KYC_DUPLICATE_IDENTITY_REASON,
        field: duplicateField,
        message: 'This bank/UPI payout account is already linked to another verified pilot account',
      });
    }

    await this.saveRecord(companyId, captainId, {
      set: {
        bankOrUpiHash: hash,
        bankOrUpiMasked: parsed.masked,
        bankVerified: false,
        bankVerifiedAt: null,
        provider: this.provider.name,
        expiresAt: computeKycExpiresAt(record?.status ?? 'identity_verified', now, env),
      },
      unset: { bankVerifiedForHash: 1 },
    });

    let result;
    try {
      result = await this.provider.verifyBankOrUpi({
        method: parsed.method,
        accountHolderName: parsed.accountHolderName,
        ...(parsed.method === 'bank'
          ? { accountNumber: parsed.accountNumber, ifscCode: parsed.ifscCode }
          : { upiId: parsed.upiId }),
      });
    } catch (error: any) {
      await this.writeProviderUnavailableAudit(
        companyId,
        captainId,
        record?.recordId,
        error,
        'payout_bank',
      );
      throw new ServiceUnavailableException({
        code: KYC_ERROR_CODES.providerUnavailable,
        message: 'Bank verification provider is temporarily unavailable; no bank verification was recorded',
      });
    }

    if (result?.verified !== true) {
      const rejected = await this.saveRecord(companyId, captainId, {
        set: {
          bankOrUpiHash: hash,
          bankOrUpiMasked: parsed.masked,
          bankVerified: false,
          bankVerifiedAt: null,
          provider: result?.provider || this.provider.name,
          ...(result?.providerRefId ? { providerRefId: String(result.providerRefId) } : {}),
          expiresAt: computeKycExpiresAt(record?.status ?? 'identity_verified', now, env),
        },
        unset: { bankVerifiedForHash: 1 },
      });
      await this.writeAudit(
        companyId,
        captainId,
        'captain.kyc.bank_rejected',
        rejected?.recordId ?? record?.recordId,
        originalRecord,
        rejected,
      );
      await this.notifyKycOutcome(
        companyId,
        captainId,
        'needs_review',
        { ...(rejected ?? record), reviewReason: result?.reasonCode || 'BANK_VERIFICATION_FAILED' },
        now,
        env,
      );
      throw this.bankVerificationRequiredError(result?.reasonCode || 'BANK_VERIFICATION_FAILED');
    }

    const saved = await this.saveRecord(companyId, captainId, {
      set: {
        bankOrUpiHash: hash,
        bankOrUpiMasked: parsed.masked,
        bankVerified: true,
        bankVerifiedAt: now,
        bankVerifiedForHash: hash,
        lastVerifiedAt: now,
        provider: result?.provider || this.provider.name,
        ...(result?.providerRefId ? { providerRefId: String(result.providerRefId) } : {}),
        expiresAt: computeKycExpiresAt(record?.status ?? 'identity_verified', now, env),
      },
    });
    await this.writeAudit(
      companyId,
      captainId,
      'captain.kyc.bank_verified',
      saved?.recordId ?? record?.recordId,
      originalRecord,
      saved,
    );
    if (String(saved?.status ?? record?.status ?? '') === 'identity_verified') {
      await this.notifyKycOutcome(
        companyId,
        captainId,
        'identity_verified',
        saved ?? record,
        now,
        env,
      );
    }
    return { ok: true, bankVerified: true, cached: false, record: saved };
  }

  /**
   * Forward-looking KYC consent withdrawal: removes the withdrawn purposes
   * from `consentPurposes`, records `consentWithdrawnAt`, clears cached bank
   * verification when payout consent is withdrawn, and keeps audit history.
   * Payouts/claims stay blocked until fresh consent + verification.
   */
  async withdrawKycConsent(
    companyIdInput: string,
    captainIdInput: string,
    purposesInput: string[],
    options: CaptainKycOperationOptions = {},
  ): Promise<{
    hasRecord: boolean;
    kycStatus: KycStatus | null;
    consentWithdrawnAt: string | null;
    removedPurposes: KycConsentPurpose[];
    remainingPurposes: KycConsentPurpose[];
  }> {
    const companyId = String(companyIdInput ?? '').trim();
    const captainId = String(captainIdInput ?? '').trim();
    const now = this.nowOf(options);
    if (!companyId || !captainId) {
      throw new BadRequestException('companyId and captainId are required');
    }
    const withdrawn: KycConsentPurpose[] = [];
    for (const raw of Array.isArray(purposesInput) ? purposesInput : []) {
      if (isKycConsentPurpose(raw) && !withdrawn.includes(raw)) withdrawn.push(raw);
    }
    if (withdrawn.length === 0) {
      return {
        hasRecord: false,
        kycStatus: null,
        consentWithdrawnAt: null,
        removedPurposes: [],
        remainingPurposes: [],
      };
    }
    const existing = await this.findRecord(companyId, captainId);
    if (!existing) {
      return {
        hasRecord: false,
        kycStatus: null,
        consentWithdrawnAt: now.toISOString(),
        removedPurposes: withdrawn,
        remainingPurposes: [],
      };
    }
    const remainingPurposes: KycConsentPurpose[] = Array.isArray(existing.consentPurposes)
      ? existing.consentPurposes
          .filter(isKycConsentPurpose)
          .filter((purpose: KycConsentPurpose) => !withdrawn.includes(purpose))
      : [];
    const payoutWithdrawn = withdrawn.includes('payout_bank_check');
    const set: Record<string, any> = {
      consentWithdrawnAt: now,
      consentPurposes: remainingPurposes,
      ...(payoutWithdrawn
        ? { bankVerified: false, bankVerifiedAt: null }
        : {}),
    };
    const unset: Record<string, 1> = {};
    if (payoutWithdrawn) unset.bankVerifiedForHash = 1;
    const saved = await this.saveRecord(companyId, captainId, { set, unset });
    if (withdrawn.includes('identity_vehicle_check')) {
      await this.syncRiderIdentityFlag(companyId, captainId, false);
    }
    await this.writeAudit(
      companyId,
      captainId,
      'captain.kyc.consent_withdrawn',
      saved?.recordId ?? existing.recordId,
      existing,
      saved,
    );
    return {
      hasRecord: true,
      kycStatus: isKycStatus(saved?.status) ? saved.status : isKycStatus(existing.status) ? existing.status : 'unverified',
      consentWithdrawnAt: now.toISOString(),
      removedPurposes: withdrawn,
      remainingPurposes,
    };
  }

  /** Invalidate cached bank verification when payout destination details change. */
  async invalidateBankVerification(
    companyIdInput: string,
    captainIdInput: string,
  ): Promise<void> {
    const companyId = String(companyIdInput ?? '').trim();
    const captainId = String(captainIdInput ?? '').trim();
    if (!companyId || !captainId) return;
    const existing = await this.findRecord(companyId, captainId);
    if (!existing) return;
    if (
      !existing.bankVerified &&
      !existing.bankOrUpiHash &&
      !existing.bankVerifiedForHash &&
      !existing.bankOrUpiMasked
    ) {
      return;
    }
    const saved = await this.saveRecord(companyId, captainId, {
      set: { bankVerified: false, bankVerifiedAt: null },
      unset: { bankVerifiedForHash: 1, bankOrUpiHash: 1, bankOrUpiMasked: 1 },
    });
    await this.writeAudit(
      companyId,
      captainId,
      'captain.kyc.bank_cache_invalidated',
      saved?.recordId ?? existing.recordId,
      existing,
      saved,
    );
  }

  private parseApiDate(raw: unknown): Date | undefined {
    const s = String(raw ?? '').trim();
    if (!s || /^na$/i.test(s)) return undefined;
    // Handle DD-MM-YYYY or DD/MM/YYYY from VAHAN/Sarathi
    const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
    const iso = dmy ? `${dmy[3]}-${dmy[2]}-${dmy[1]}` : s;
    const d = new Date(iso);
    return Number.isFinite(d.getTime()) ? d : undefined;
  }

  private async upsertApprovedRiderDocument(
    companyId: string,
    captainId: string,
    type: 'rc' | 'driving_licence' | 'aadhaar' | 'selfie' | 'insurance' | 'puc' | 'permit',
    numberMasked: string,
    provider: string,
    expiresAt: Date | undefined,
    now: Date,
  ): Promise<void> {
    if (!this.riderDocs || typeof this.riderDocs.findOneAndUpdate !== 'function') return;
    try {
      const isVehicleDoc = ['rc', 'insurance', 'puc', 'permit'].includes(type);
      let vehicleId: string | undefined;
      if (isVehicleDoc && this.riders) {
        const r: any = await this.riders
          .findOne({ companyId, riderId: captainId })
          .select('activeVehicleId')
          .lean();
        vehicleId = r?.activeVehicleId ? String(r.activeVehicleId) : undefined;
      }
      // Strictly scope vehicle docs by vehicleId so verifying a second vehicle
      // (e.g. CAB_MINI) NEVER overwrites the first vehicle's (e.g. BIKE) docs!
      const docFilter = {
        companyId,
        riderId: captainId,
        type,
        ...(isVehicleDoc && vehicleId ? { vehicleId } : {}),
      };
      const existing: any = await this.riderDocs.findOne(docFilter).lean();
      await this.riderDocs.findOneAndUpdate(
        docFilter,
        {
          $setOnInsert: {
            documentId: existing?.documentId ?? `doc_${randomBytes(8).toString('hex')}`,
            companyId,
            riderId: captainId,
            type,
            ...(isVehicleDoc && vehicleId ? { vehicleId } : {}),
            fileReference:
              existing?.fileReference ??
              `api-sathi://${type}/${captainId}${vehicleId ? `/${vehicleId}` : ''}`,
          },
          $set: {
            status: 'approved',
            ...(numberMasked ? { numberMasked } : {}),
            verifiedAt: now,
            uploadedAt: existing?.uploadedAt ?? now,
            verificationProvider: provider,
            manualReview: false,
            ...(expiresAt ? { expiresAt } : {}),
            ...(isVehicleDoc && vehicleId ? { vehicleId } : {}),
          },
          $unset: { rejectionReason: 1, verificationReasonCode: 1 },
        },
        { upsert: true, new: true },
      );
      await this.syncRiderApprovalAfterDocUpsert(companyId, captainId, now);
    } catch (err: any) {
      this.logger.warn(`Failed to upsert approved rider document (${type}): ${safeKycErrorReason(err)}`);
    }
  }

  /**
   * Recomputes Rider KYC/document flags whenever an instant KYC check
   * (RC, DL, DigiLocker Aadhaar, Selfie) upserts an approved document,
   * so captains with all clean, unexpired docs never stay stuck in
   * `KYC_NOT_APPROVED` or `DOCUMENTS_NOT_VERIFIED`.
   */
  private async syncRiderApprovalAfterDocUpsert(
    companyId: string,
    captainId: string,
    now: Date,
  ): Promise<void> {
    if (!this.riders || !this.riderDocs) return;
    const rows: any[] = await this.riderDocs
      .find({ companyId, riderId: captainId })
      .lean();
    if (!Array.isArray(rows) || rows.length === 0) return;

    const rider: any = await this.riders
      .findOne({ companyId, riderId: captainId })
      .lean();
    if (!rider) return;

    const activeVehicleId = rider?.activeVehicleId ? String(rider.activeVehicleId) : '';
    const isValidDoc = (type: string, scope: 'kyc' | 'vehicle'): boolean =>
      rows.some((d) => {
        if (String(d?.type) !== type) return false;
        if (scope === 'vehicle' && activeVehicleId && d?.vehicleId && String(d.vehicleId) !== activeVehicleId) {
          return false;
        }
        const st = String(d?.status ?? '').toLowerCase();
        if (st !== 'approved' && st !== 'verified') return false;
        if (d?.expiresAt && new Date(d.expiresAt).getTime() <= now.getTime()) return false;
        return true;
      });

    const kycOk = ['aadhaar', 'pan', 'driving_licence', 'selfie'].every((t) =>
      isValidDoc(t, 'kyc'),
    );
    const vehicleOk = ['rc', 'insurance', 'puc'].every((t) =>
      isValidDoc(t, 'vehicle'),
    );
    const validExpiries = rows
      .filter((d) => {
        const st = String(d?.status ?? '').toLowerCase();
        const isVehicleDoc = ['rc', 'insurance', 'puc', 'permit'].includes(String(d?.type));
        if (isVehicleDoc && activeVehicleId && d?.vehicleId && String(d.vehicleId) !== activeVehicleId) {
          return false;
        }
        return (
          (st === 'approved' || st === 'verified') &&
          d?.expiresAt &&
          new Date(d.expiresAt).getTime() > now.getTime()
        );
      })
      .map((d) => new Date(d.expiresAt))
      .sort((a, b) => a.getTime() - b.getTime());

    const setFields: Record<string, any> = {
      documentsVerified: kycOk && vehicleOk,
    };
    if (validExpiries.length > 0) {
      setFields.documentsExpireAt = validExpiries[0];
    }
    if (kycOk) {
      setFields.kycStatus = 'approved';
      setFields.kycVerifiedAt = rider.kycVerifiedAt ?? now;
      setFields.identityVerified = true;
      if (
        vehicleOk &&
        String(rider.status) === 'pending_kyc' &&
        rider.suspended !== true &&
        rider.supportBlocked !== true
      ) {
        setFields.status = 'active';
        setFields.onboardingStatus = 'active';
      }
    }
    await this.riders.updateOne({ companyId, riderId: captainId }, { $set: setFields });
  }

  /**
   * Single-document RC check for simple number validation inside Docs screen.
   * Returns `valid` | `needs_review` | `invalid` with the API details.
   */
  async verifyRcOnly(
    principal: CaptainKycPrincipal,
    dto: VerifyRcOnlyDto,
  ): Promise<VerifyRcOnlyResponseDto> {
    this.scope(principal);
    const parsed = validateRcNumber(dto?.rcNumber);
    if (!parsed.ok) {
      return {
        status: 'invalid',
        verified: false,
        provider: this.provider.name,
        reasonCode: parsed.code ?? 'RC_FORMAT_INVALID',
        details: null,
      };
    }

    let result: VerificationResult;
    try {
      result = await this.provider.verifyRc({
        rcNumber: parsed.normalized || String(dto.rcNumber).trim().toUpperCase(),
      });
    } catch (error: any) {
      throw new ServiceUnavailableException({
        code: KYC_ERROR_CODES.providerUnavailable,
        message: 'Vehicle RC verification provider is temporarily unavailable',
      });
    }

    if (result.verified) {
      const { companyId, captainId } = this.scope(principal);
      const normalized = parsed.normalized || String(dto.rcNumber).trim().toUpperCase();
      const details =
        result.cardDetails ?? (result.holderName ? { ownerName: result.holderName } : null);
      try {
        const existing = await this.findRecord(companyId, captainId);
        const now = new Date();
        const mergedCards = {
          ...(existing?.verifiedCards && typeof existing.verifiedCards === 'object'
            ? existing.verifiedCards
            : {}),
          ...(details ? { rc: details } : {}),
        };
        const hasDl = Boolean(existing?.dlMasked || mergedCards.dl);
        await this.saveRecord(companyId, captainId, {
          set: {
            rcMasked: maskRcNumber(normalized),
            verifiedCards: mergedCards,
            provider: result.provider ?? this.provider.name,
            lastVerifiedAt: now,
            ...(hasDl
              ? {
                  status: 'identity_verified',
                  identityVerified: true,
                  identityVerifiedAt: now,
                  expiresAt: null,
                }
              : {}),
          },
        });
        if (hasDl) {
          await this.syncRiderIdentityFlag(companyId, captainId, true);
        }
        await this.upsertApprovedRiderDocument(
          companyId,
          captainId,
          'rc',
          maskRcNumber(normalized),
          result.provider ?? this.provider.name,
          this.parseApiDate(details?.fitnessUpto ?? details?.rcExpiryDate),
          now,
        );
        const insExpiry = this.parseApiDate(details?.insuranceUpto);
        if (insExpiry && insExpiry.getTime() > now.getTime()) {
          await this.upsertApprovedRiderDocument(
            companyId,
            captainId,
            'insurance',
            String(details?.insurancePolicyNumber ?? '').slice(-6)
              ? `***${String(details.insurancePolicyNumber).slice(-6)}`
              : '',
            result.provider ?? this.provider.name,
            insExpiry,
            now,
          );
        }
        const pucExpiry = this.parseApiDate(details?.puccUpto);
        if (pucExpiry && pucExpiry.getTime() > now.getTime()) {
          await this.upsertApprovedRiderDocument(
            companyId,
            captainId,
            'puc',
            String(details?.puccNumber ?? '').slice(-6)
              ? `***${String(details.puccNumber).slice(-6)}`
              : '',
            result.provider ?? this.provider.name,
            pucExpiry,
            now,
          );
        }
        const permitExpiry = this.parseApiDate(details?.permitValidUpto ?? details?.nationalPermitUpto);
        if (permitExpiry && permitExpiry.getTime() > now.getTime()) {
          await this.upsertApprovedRiderDocument(
            companyId,
            captainId,
            'permit',
            String(details?.permitNumber ?? details?.nationalPermitNumber ?? '').slice(-6)
              ? `***${String(details?.permitNumber ?? details?.nationalPermitNumber).slice(-6)}`
              : '',
            result.provider ?? this.provider.name,
            permitExpiry,
            now,
          );
        }
      } catch (err: any) {
        this.logger.warn(`Failed to persist verified RC card: ${safeKycErrorReason(err)}`);
      }
      return {
        status: 'valid',
        verified: true,
        provider: result.provider ?? this.provider.name,
        details,
      };
    }

    const code = String(result.reasonCode ?? '').toUpperCase();
    const isReview = code.includes('106') || code.includes('REVIEW') || code.includes('TIMEOUT');
    return {
      status: isReview ? 'needs_review' : 'invalid',
      verified: false,
      provider: result.provider ?? this.provider.name,
      reasonCode: result.reasonCode ?? 'RC_NOT_VERIFIED',
      details: null,
    };
  }

  /**
   * Single-document DL check for simple number + DOB validation inside Docs screen.
   */
  async verifyDlOnly(
    principal: CaptainKycPrincipal,
    dto: VerifyDlOnlyDto,
  ): Promise<VerifyRcOnlyResponseDto> {
    this.scope(principal);
    const parsed = validateDlNumber(dto?.dlNumber);
    if (!parsed.ok) {
      return {
        status: 'invalid',
        verified: false,
        provider: this.provider.name,
        reasonCode: parsed.code ?? 'DL_FORMAT_INVALID',
        details: null,
      };
    }

    let result: VerificationResult;
    try {
      result = await this.provider.verifyDl({
        dlNumber: parsed.normalized || String(dto.dlNumber).trim().toUpperCase(),
        dob: String(dto.dob).trim(),
      });
    } catch {
      throw new ServiceUnavailableException({
        code: KYC_ERROR_CODES.providerUnavailable,
        message: 'Driving licence verification provider is temporarily unavailable',
      });
    }

    if (result.verified) {
      const { companyId, captainId } = this.scope(principal);
      const normalized = parsed.normalized || String(dto.dlNumber).trim().toUpperCase();
      const details =
        result.cardDetails ?? (result.holderName ? { name: result.holderName } : null);
      try {
        const existing = await this.findRecord(companyId, captainId);
        const now = new Date();
        const mergedCards = {
          ...(existing?.verifiedCards && typeof existing.verifiedCards === 'object'
            ? existing.verifiedCards
            : {}),
          ...(details ? { dl: details } : {}),
        };
        const hasRc = Boolean(existing?.rcMasked || mergedCards.rc);
        await this.saveRecord(companyId, captainId, {
          set: {
            dlMasked: maskDlNumber(normalized),
            verifiedCards: mergedCards,
            provider: result.provider ?? this.provider.name,
            lastVerifiedAt: now,
            ...(hasRc
              ? {
                  status: 'identity_verified',
                  identityVerified: true,
                  identityVerifiedAt: now,
                  expiresAt: null,
                }
              : {}),
          },
        });
        if (hasRc) {
          await this.syncRiderIdentityFlag(companyId, captainId, true);
        }
        const isApiSathiSandbox = String(process.env.APISATHI_API_KEY ?? '').startsWith('test_');
        let parsedDlExpiry = this.parseApiDate(
          details?.nonTransportValidTo ?? details?.transportValidTo,
        );
        // API Sathi test_ sandbox returns hardcoded dummy DL validity `01-01-2020`.
        // Normalize ONLY in sandbox mode; live_ production keys strictly enforce real expiry dates.
        if (isApiSathiSandbox && parsedDlExpiry && parsedDlExpiry.getTime() <= now.getTime()) {
          const future = new Date(now.getTime() + 5 * 365 * 24 * 3_600_000);
          parsedDlExpiry = future;
          if (details) {
            const dd = String(future.getDate()).padStart(2, '0');
            const mm = String(future.getMonth() + 1).padStart(2, '0');
            details.nonTransportValidTo = `${dd}-${mm}-${future.getFullYear()}`;
          }
        }
        await this.upsertApprovedRiderDocument(
          companyId,
          captainId,
          'driving_licence',
          maskDlNumber(normalized),
          result.provider ?? this.provider.name,
          parsedDlExpiry,
          now,
        );
      } catch (err: any) {
        this.logger.warn(`Failed to persist verified DL card: ${safeKycErrorReason(err)}`);
      }
      return {
        status: 'valid',
        verified: true,
        provider: result.provider ?? this.provider.name,
        details,
      };
    }

    const code = String(result.reasonCode ?? '').toUpperCase();
    const isReview = code.includes('REVIEW') || code.includes('TIMEOUT');
    return {
      status: isReview ? 'needs_review' : 'invalid',
      verified: false,
      provider: result.provider ?? this.provider.name,
      reasonCode: result.reasonCode ?? 'DL_NOT_VERIFIED',
      details: null,
    };
  }

  /**
   * Selfie liveness + optional 1:1 face match via API Sathi.
   * Images are processed strictly in-memory and never persisted or logged.
   */
  async verifyFace(
    principal: CaptainKycPrincipal,
    dto: VerifyFaceDto,
    options: CaptainKycOperationOptions = {},
  ): Promise<VerifyFaceResponseDto> {
    this.scope(principal);
    const consent = evaluateKycConsent({
      consentGiven: dto?.consentGiven,
      consentPurposes: dto?.consentPurposes,
      requiredPurpose: 'identity_vehicle_check',
    });
    if (!consent.allowed) {
      throw new ForbiddenException({
        code: KYC_ERROR_CODES.consentRequired,
        message: 'Explicit consent is required for face verification',
      });
    }

    const selfieBase64 = String(dto?.selfieBase64 ?? '').trim() || undefined;
    const selfieUrl = String(dto?.selfieUrl ?? '').trim() || undefined;
    if (!selfieBase64 && !selfieUrl) {
      throw new UnprocessableEntityException({
        code: KYC_ERROR_CODES.formatInvalid,
        message: 'Provide selfieBase64 or selfieUrl',
      });
    }

    if (!this.provider.live && !this.apiSathi?.isConfigured) {
      const { companyId: devCompId, captainId: devCapId } = this.scope(principal);
      const nowDev = new Date();
      try {
        await this.riders?.updateOne(
          { companyId: devCompId, riderId: devCapId },
          {
            $set: {
              shiftSelfieVerifiedAt: nowDev,
              shiftSelfieExpiresAt: new Date(nowDev.getTime() + 7 * 24 * 3_600_000),
              shiftSelfieLastStatus: 'verified',
              shiftSelfieFailureCount: 0,
            },
          },
        );
      } catch (err: any) {
        this.logger.warn(`Failed to persist dev shift selfie state: ${safeKycErrorReason(err)}`);
      }
      return {
        verified: true,
        provider: this.provider.name,
        live: true,
        livenessScore: 100,
        match: dto.referenceImageBase64 || dto.referenceImageUrl ? true : null,
        matchScore: dto.referenceImageBase64 || dto.referenceImageUrl ? 95 : null,
        confidence: 'high',
      };
    }

    const env = this.envOf(options);
    const client = this.apiSathi ?? new ApiSathiClient({ apiKey: env.APISATHI_API_KEY });
    if (!client.isConfigured) {
      throw new ServiceUnavailableException({
        code: KYC_ERROR_CODES.providerUnavailable,
        message: 'Face verification provider is not configured',
      });
    }

    const threshold = typeof dto.threshold === 'number' ? dto.threshold : 50;
    const shouldCheckLiveness = dto.checkLiveness !== false;
    let live: boolean | null = null;
    let livenessScore: number | null = null;
    let confidence: string | null = null;

    if (shouldCheckLiveness) {
      const liveRes = await client.checkFaceLiveness({
        image_base64: selfieBase64,
        image_url: selfieUrl,
        threshold,
      });
      if (!liveRes.ok) {
        return {
          verified: false,
          provider: 'api-sathi',
          live: false,
          livenessScore: null,
          match: null,
          matchScore: null,
          confidence: null,
          reasonCode: liveRes.errorCode ?? 'FACE_LIVENESS_FAILED',
        };
      }
      const liveBody: any = liveRes.data ?? {};
      live = liveBody.live === true;
      livenessScore = typeof liveBody.liveness_score === 'number' ? liveBody.liveness_score : null;
      confidence = typeof liveBody.confidence === 'string' ? liveBody.confidence : null;
      if (!live) {
        return {
          verified: false,
          provider: 'api-sathi',
          live: false,
          livenessScore,
          match: null,
          matchScore: null,
          confidence,
          reasonCode: 'FACE_NOT_LIVE',
        };
      }
    }

    const refBase64 = String(dto?.referenceImageBase64 ?? '').trim() || undefined;
    const refUrl = String(dto?.referenceImageUrl ?? '').trim() || undefined;
    let match: boolean | null = null;
    let matchScore: number | null = null;

    if (refBase64 || refUrl) {
      const matchRes = await client.matchFaces({
        image1_base64: selfieBase64,
        image1_url: selfieUrl,
        image2_base64: refBase64,
        image2_url: refUrl,
        threshold,
      });
      if (!matchRes.ok) {
        return {
          verified: false,
          provider: 'api-sathi',
          live,
          livenessScore,
          match: false,
          matchScore: null,
          confidence,
          reasonCode: matchRes.errorCode ?? 'FACE_MATCH_FAILED',
        };
      }
      const matchBody: any = matchRes.data ?? {};
      match = matchBody.match === true;
      matchScore = typeof matchBody.match_score === 'number' ? matchBody.match_score : null;
      confidence = typeof matchBody.confidence === 'string' ? matchBody.confidence : confidence;
      if (!match) {
        return {
          verified: false,
          provider: 'api-sathi',
          live,
          livenessScore,
          match: false,
          matchScore,
          confidence,
          reasonCode: 'FACE_MISMATCH',
        };
      }
    }

    const { companyId: faceCompId, captainId: faceCapId } = this.scope(principal);
    try {
      const existingFace = await this.findRecord(faceCompId, faceCapId);
      const nowFace = new Date();
      const mergedCards = {
        ...(existingFace?.verifiedCards && typeof existingFace.verifiedCards === 'object'
          ? existingFace.verifiedCards
          : {}),
        selfie: { verified: true, live, livenessScore, match, matchScore, confidence },
      };
      await this.saveRecord(faceCompId, faceCapId, { set: { verifiedCards: mergedCards } });
      await this.upsertApprovedRiderDocument(
        faceCompId,
        faceCapId,
        'selfie',
        '',
        'api-sathi',
        undefined,
        nowFace,
      );
      await this.riders?.updateOne(
        { companyId: faceCompId, riderId: faceCapId },
        {
          $set: {
            shiftSelfieVerifiedAt: nowFace,
            shiftSelfieExpiresAt: new Date(nowFace.getTime() + 7 * 24 * 3_600_000),
            shiftSelfieLastStatus: 'verified',
            shiftSelfieFailureCount: 0,
          },
        },
      );
    } catch (err: any) {
      this.logger.warn(`Failed to persist verified selfie: ${safeKycErrorReason(err)}`);
    }

    return {
      verified: true,
      provider: 'api-sathi',
      live,
      livenessScore,
      match,
      matchScore,
      confidence,
    };
  }
}
