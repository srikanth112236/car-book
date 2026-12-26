import {
  BadRequestException,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { OutboxService } from '../common/outbox/outbox.service';
import { NotificationPreferencesService } from '../push/notification-preferences.service';
import { PushDevicesService, type PushDevicePrincipal } from '../push/push-devices.service';
import { CaptainKycAuditService } from '../captain-kyc/captain-kyc-audit.service';
import { CaptainKycService } from '../captain-kyc/captain-kyc.service';
import { CaptainKycRecord } from '../captain-kyc/schemas/captain-kyc-record.schema';
import {
  CAPTAIN_KYC_VERIFICATION_PROVIDER,
  type IVerificationProvider,
} from '../captain-kyc/providers/verification-provider.interface';
import { Rider } from '../delivery/riders/schemas/rider.schema';
import { Customer } from '../crm/schemas/customer.schema';
import type { CreateDeletionRequestDto, WithdrawConsentDto } from './dto/privacy-self.dto';
import {
  PRIVACY_DATA_CATEGORIES,
  PRIVACY_DELETION_REASON_CODES,
  PRIVACY_DELETION_REQUEST_STATUSES,
  PRIVACY_SUBJECT_TYPES,
  type ConsentWithdrawResponseDto,
  type PrivacyDataCategory,
  type PrivacyDeletionReasonCode,
  type PrivacyDeletionRequestDto,
  type PrivacyDeletionRequestStatus,
  type PrivacySubjectType,
} from './privacy-self.constants';
import {
  activeRestrictionsForWithdrawnPurposes,
  classifyDeletionErasure,
  isKycPrivacyPurpose,
  normalizeWithdrawPurposes,
  type DeletionErasureClassification,
} from './privacy-self.rules';
import {
  PrivacyDeletionRequest,
  type PrivacyDeletionRequestDocument,
} from './schemas/privacy-deletion-request.schema';

export interface PrivacySelfPrincipal {
  companyId: string;
  principalType: 'captain' | 'customer';
  principalId: string;
}

export interface PrivacySelfOptions {
  now?: Date;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function iso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function isOneOf<T extends readonly string[]>(list: T, value: unknown): value is T[number] {
  return (list as readonly string[]).includes(String(value ?? ''));
}

/**
 * Self-service privacy endpoints for captains/customers (DPDP consent
 * withdrawal + retention-aware deletion request execution).
 */
@Injectable()
export class PrivacySelfService {
  constructor(
    @InjectModel(PrivacyDeletionRequest.name)
    private readonly deletions: Model<PrivacyDeletionRequestDocument>,
    @InjectModel(CaptainKycRecord.name)
    private readonly kycRecords: Model<any>,
    @InjectModel(Rider.name)
    private readonly riders: Model<any>,
    @InjectModel(Customer.name)
    private readonly customers: Model<any>,
    private readonly notificationPrefs: NotificationPreferencesService,
    private readonly pushDevices: PushDevicesService,
    private readonly outbox: OutboxService,
    private readonly captainKyc: CaptainKycService,
    @Optional() private readonly audit?: CaptainKycAuditService,
    @Optional()
    @Inject(CAPTAIN_KYC_VERIFICATION_PROVIDER)
    private readonly kycProvider?: IVerificationProvider,
  ) {}

  private resolvePrincipal(principal: PrivacySelfPrincipal | PushDevicePrincipal): {
    companyId: string;
    subjectType: 'captain' | 'customer';
    subjectId: string;
  } {
    const companyId = String(principal?.companyId ?? '').trim();
    const subjectId = String(principal?.principalId ?? '').trim();
    const rawType = String(principal?.principalType ?? '').trim().toLowerCase();
    if (!companyId || !subjectId || (rawType !== 'captain' && rawType !== 'customer')) {
      throw new BadRequestException({
        code: 'PRIVACY_SUBJECT_INVALID',
        message: 'Authenticated pilot or customer subject is required',
      });
    }
    return { companyId, subjectType: rawType, subjectId };
  }

  private nowOf(options: PrivacySelfOptions): Date {
    return options?.now instanceof Date && Number.isFinite(options.now.getTime())
      ? options.now
      : new Date();
  }

  /**
   * POST /api/v1/privacy/consent/withdraw
   * Stops future consent-based processing, updates notification + KYC flags
   * immediately and emits an outbox event for downstream processors/jobs.
   */
  async withdrawConsent(
    principal: PrivacySelfPrincipal,
    dto: WithdrawConsentDto,
    options: PrivacySelfOptions = {},
  ): Promise<ConsentWithdrawResponseDto> {
    const { companyId, subjectType, subjectId } = this.resolvePrincipal(principal);
    const now = this.nowOf(options);
    const purposes = normalizeWithdrawPurposes(dto?.purposes);
    if (purposes.length === 0) {
      throw new BadRequestException({
        code: 'PRIVACY_PURPOSE_INVALID',
        message: 'At least one valid consent purpose is required',
      });
    }

    await this.notificationPrefs.withdrawPurposes(
      companyId,
      subjectType,
      subjectId,
      purposes,
      { now, actorId: subjectId },
    );

    const kycPurposes = purposes.filter(isKycPrivacyPurpose);
    let kycResult: any = null;
    if (subjectType === 'captain' && kycPurposes.length > 0) {
      kycResult = await this.captainKyc.withdrawKycConsent(
        companyId,
        subjectId,
        kycPurposes,
        { now },
      );
    }

    const activeRestrictions = activeRestrictionsForWithdrawnPurposes(purposes);
    const withdrawnAt = now.toISOString();
    await this.outbox.enqueue({
      id: `privacy_consent_withdrawn_${randomBytes(8).toString('hex')}`,
      type: 'privacy.consent.withdrawn',
      companyId,
      payload: {
        subjectType,
        subjectId,
        purposes,
        withdrawnAt,
        activeRestrictions,
      },
    });
    await this.audit?.write({
      companyId,
      actorId: subjectId,
      action: 'privacy.consent.withdrawn',
      entity: 'privacy.consent',
      entityId: `${subjectType}:${subjectId}`,
      after: {
        subjectType,
        subjectId,
        withdrawnPurposes: purposes,
        activeRestrictions,
        status: kycResult?.kycStatus ?? undefined,
      },
    });

    return {
      withdrawnPurposes: purposes,
      withdrawnAt,
      activeRestrictions,
    };
  }

  /**
   * POST /api/v1/privacy/deletion-request
   * Creates a deletion request and executes retention-aware erasure inline.
   */
  async createDeletionRequest(
    principal: PrivacySelfPrincipal,
    dto: CreateDeletionRequestDto = {},
    options: PrivacySelfOptions = {},
  ): Promise<PrivacyDeletionRequestDto> {
    const { companyId, subjectType, subjectId } = this.resolvePrincipal(principal);
    const now = this.nowOf(options);

    const existing: any = plain(
      await this.deletions
        .findOne({
          companyId,
          subjectType,
          subjectId,
          status: { $in: ['received', 'processing'] },
        })
        .lean(),
    );
    if (existing) return this.toDeletionDto(existing);

    const requestId = `pdr_${randomBytes(8).toString('hex')}`;
    const created: any = plain(
      await this.deletions.create({
        requestId,
        companyId,
        subjectType,
        subjectId,
        status: 'received',
        requestedAt: now,
        completedAt: null,
        retainedCategories: [],
        erasedCategories: [],
        reasonCodes: [],
        version: 0,
      }),
    );
    await this.deletions.updateOne(
      { companyId, requestId },
      { $set: { status: 'processing' } },
    );

    const classification = await this.eraseSubjectData({
      companyId,
      subjectType,
      subjectId,
      now,
    });

    const finalRow: any = plain(
      await this.deletions.findOneAndUpdate(
        { companyId, requestId },
        {
          $set: {
            status: classification.status,
            completedAt: now,
            retainedCategories: classification.retainedCategories,
            erasedCategories: classification.erasedCategories,
            reasonCodes: classification.reasonCodes,
          },
          $inc: { version: 1 },
        },
        { new: true },
      ),
    );

    await this.outbox.enqueue({
      id: `privacy_deletion_processor_purge_${requestId}`,
      type: 'privacy.deletion.processor_purge',
      companyId,
      payload: {
        requestId,
        subjectType,
        subjectId,
        erasedCategories: classification.erasedCategories,
        retainedCategories: classification.retainedCategories,
        reasonCodes: classification.reasonCodes,
      },
    });
    await this.audit?.write({
      companyId,
      actorId: subjectId,
      action: 'privacy.deletion.requested',
      entity: 'privacy.deletionRequest',
      entityId: requestId,
      after: {
        requestId,
        subjectType,
        subjectId,
        status: classification.status,
        erasedCategories: classification.erasedCategories,
        retainedCategories: classification.retainedCategories,
        reasonCodes: classification.reasonCodes,
      },
    });
    return this.toDeletionDto(finalRow ?? { ...created, ...classification, completedAt: now });
  }

  /** GET /api/v1/privacy/deletion-request/status (latest request for subject). */
  async getDeletionRequestStatus(
    principal: PrivacySelfPrincipal,
  ): Promise<PrivacyDeletionRequestDto | { status: 'none' }> {
    const { companyId, subjectType, subjectId } = this.resolvePrincipal(principal);
    const latest: any = plain(
      await this.deletions
        .findOne({ companyId, subjectType, subjectId })
        .sort({ requestedAt: -1 })
        .lean(),
    );
    if (!latest) return { status: 'none' };
    return this.toDeletionDto(latest);
  }

  private async eraseSubjectData(input: {
    companyId: string;
    subjectType: 'captain' | 'customer';
    subjectId: string;
    now: Date;
  }): Promise<DeletionErasureClassification> {
    const { companyId, subjectType, subjectId, now } = input;

    const kycRows: any[] = await this.kycRecords
      .find({ companyId, captainId: subjectId })
      .lean();
    let hasUnverifiedKyc = false;
    let hasVerifiedKyc = false;
    let providerRefId: string | undefined;
    for (const row of Array.isArray(kycRows) ? kycRows : []) {
      if (row?.providerRefId) providerRefId = String(row.providerRefId);
      const verified =
        String(row?.status ?? '') === 'identity_verified' ||
        row?.identityVerified === true ||
        row?.bankVerified === true;
      if (verified) hasVerifiedKyc = true;
      else hasUnverifiedKyc = true;
    }

    const deletedKyc: any = await this.kycRecords.deleteMany({
      companyId,
      captainId: subjectId,
      status: { $in: ['unverified', 'needs_review', 'rejected'] },
      identityVerified: { $ne: true },
      bankVerified: { $ne: true },
    });
    if (Number(deletedKyc?.deletedCount ?? 0) > 0) hasUnverifiedKyc = true;

    if (hasVerifiedKyc) {
      // Retain just minimal verified status/hashes for fraud/payout legal window;
      // strip masks, provider/session refs and stop future consent processing.
      await this.kycRecords.updateMany(
        {
          companyId,
          captainId: subjectId,
          $or: [{ status: 'identity_verified' }, { identityVerified: true }, { bankVerified: true }],
        },
        {
          $set: { consentWithdrawnAt: now, consentPurposes: [] },
          $unset: {
            dlMasked: 1,
            rcMasked: 1,
            bankOrUpiMasked: 1,
            providerRefId: 1,
            digilockerSessionRef: 1,
            digilockerSessionExpiresAt: 1,
          },
        },
      );
    }

    if (subjectType === 'captain') {
      await this.riders.updateOne(
        { companyId, riderId: subjectId },
        {
          $set: {
            fullName: 'Deleted Pilot',
            phone: `deleted-${subjectId}`,
            identityVerified: false,
          },
          $unset: {
            email: 1,
            city: 1,
            emergencyContact: 1,
            payoutDetails: 1,
            payoutMethod: 1,
            payoutDestinationMasked: 1,
          },
        },
      );
    } else {
      await this.customers.updateOne(
        { companyId, _id: subjectId },
        {
          $set: {
            name: 'Deleted customer',
            phone: `deleted-${subjectId}`,
            status: 'deleted',
            preferences: {},
            savedAddresses: [],
            tags: [],
          },
          $unset: {
            email: 1,
            address: 1,
            notes: 1,
            savedKyc: 1,
            savedPaymentMethods: 1,
            corporateGst: 1,
            emergencyContact: 1,
          },
        },
      );
    }

    await this.notificationPrefs.eraseMine(companyId, subjectType, subjectId);
    await this.pushDevices.purgeForPrincipal(companyId, subjectType, subjectId);

    // Processor deletion hook (KYC vendor) — best-effort; outbox event drives retries/jobs.
    if (subjectType === 'captain' && this.kycProvider?.deleteSubjectData) {
      try {
        await this.kycProvider.deleteSubjectData({
          captainId: subjectId,
          ...(providerRefId ? { providerRefId } : {}),
        });
      } catch {
        /* processor hook best-effort; outbox event records purge request */
      }
    }

    return classifyDeletionErasure({ hasUnverifiedKyc, hasVerifiedKyc });
  }

  private toDeletionDto(row: any): PrivacyDeletionRequestDto {
    const status: PrivacyDeletionRequestStatus = isOneOf(
      PRIVACY_DELETION_REQUEST_STATUSES,
      row?.status,
    )
      ? row.status
      : 'received';
    const subjectType: PrivacySubjectType = isOneOf(PRIVACY_SUBJECT_TYPES, row?.subjectType)
      ? row.subjectType
      : 'customer';
    const categories = (raw: unknown): PrivacyDataCategory[] =>
      Array.isArray(raw)
        ? raw.filter((entry) => isOneOf(PRIVACY_DATA_CATEGORIES, entry))
        : [];
    const reasons = (raw: unknown): PrivacyDeletionReasonCode[] =>
      Array.isArray(raw)
        ? raw.filter((entry) => isOneOf(PRIVACY_DELETION_REASON_CODES, entry))
        : [];
    return {
      requestId: String(row?.requestId ?? ''),
      subjectType,
      subjectId: String(row?.subjectId ?? ''),
      status,
      requestedAt: iso(row?.requestedAt) ?? new Date(0).toISOString(),
      completedAt: iso(row?.completedAt),
      retainedCategories: categories(row?.retainedCategories),
      erasedCategories: categories(row?.erasedCategories),
      reasonCodes: reasons(row?.reasonCodes),
    };
  }
}
