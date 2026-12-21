import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { encryptValue } from '../../common/security/field-encryption';
import { parseRiderPayoutDestination } from '../finance/rider-payout-destination.rules';
import {
  DELIVERY_PHONE_PATTERN,
  RIDER_DOCUMENT_TYPES,
  RIDER_VEHICLE_CLASSES,
  isRideVehicleClass,
} from '../contracts/common.dto';
import type {
  RiderDocumentUploadDto,
  RiderProfileUpdateDto,
  RiderVehicleCreateDto,
} from '../contracts/rider.dto';
import type {
  RiderDocumentDto,
  RiderMeDto,
  RiderVehicleDto,
} from '../contracts/response.dto';
import {
  resolveKycManualReviewSlaHours,
  resolveKycRecheckIntervalDays,
} from '../kyc/kyc.rules';
import { DeliveryProvidersService } from '../providers/delivery-providers.service';
import type { DeliveryRiderPrincipal } from './rider-bearer.guard';
import {
  documentExpiryState,
  effectiveDocumentStatus,
  evaluateRiderOnboardingReadiness,
  maskDocumentNumber,
  maskRiderPhone,
  resolveDocumentExpiryWarnDays,
} from './rider-profile.rules';
import { Rider, RiderDocument } from './schemas/rider.schema';
import { RiderAvailability, RiderAvailabilityDocument } from './schemas/rider-availability.schema';
import {
  RiderDocumentRecord,
  RiderDocumentRecordDocument,
} from './schemas/rider-document.schema';
import { RiderVehicle, RiderVehicleDocument } from './schemas/rider-vehicle.schema';
import { RIDE_CLASS_MIN_SEATS } from '../../rides/dispatch/ride-eligibility';
import type { RideVehicleClass } from '../../rides/contracts/ride-domain';

export interface RiderProfileOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

const RIDER_VEHICLE_CLASS_SET = new Set<string>(RIDER_VEHICLE_CLASSES);
const DELIVERY_DOCUMENT_TYPE_SET = new Set<string>(RIDER_DOCUMENT_TYPES);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function iso(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

/**
 * Rider profile, KYC/vehicle document onboarding and vehicle registry
 * (Chunk 5.2). All responses mask PII (phone, emergency phone, document
 * numbers) and document expiry is computed live so expired documents block
 * online/offer readiness without any stale snapshot claim.
 */
@Injectable()
export class RiderProfileService {
  constructor(
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    @InjectModel(RiderDocumentRecord.name)
    private readonly documents: Model<RiderDocumentRecordDocument>,
    @InjectModel(RiderVehicle.name)
    private readonly vehicles: Model<RiderVehicleDocument>,
    private readonly providers: DeliveryProvidersService,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private now(options: RiderProfileOptions): Date {
    return options.now instanceof Date && Number.isFinite(options.now.getTime())
      ? options.now
      : new Date();
  }

  private env(options: RiderProfileOptions): NodeJS.ProcessEnv {
    return options.env ?? process.env;
  }

  private scope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) throw new BadRequestException('Rider identity is required');
    return { companyId, riderId };
  }

  private async loadRider(actor: DeliveryRiderPrincipal): Promise<any> {
    const { companyId, riderId } = this.scope(actor);
    const rider = plain(
      await this.riders.findOne({ companyId, riderId }).lean(),
    );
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
        entity: 'rider.profile',
        entityId,
        after,
      });
    } catch {
      /* audit is additive */
    }
  }

  private documentDto(
    row: any,
    now: Date,
    warnDays: number,
  ): RiderDocumentDto {
    const expiry = documentExpiryState(row?.expiresAt, now, warnDays);
    const status = effectiveDocumentStatus(row ?? {}, now);
    const expiresAt = iso(row?.expiresAt);
    const verifiedAt = iso(row?.verifiedAt);
    const uploadedAt = iso(row?.uploadedAt);
    return {
      documentId: String(row?.documentId ?? ''),
      type: String(row?.type ?? 'other') as RiderDocumentDto['type'],
      status,
      ...(expiresAt ? { expiresAt } : {}),
      ...(row?.numberMasked ? { numberMasked: String(row.numberMasked) } : {}),
      ...(row?.rejectionReason ? { rejectionReason: String(row.rejectionReason) } : {}),
      expiryState: expiry.expiryState,
      ...(expiry.daysUntilExpiry !== undefined ? { daysUntilExpiry: expiry.daysUntilExpiry } : {}),
      ...(verifiedAt ? { verifiedAt } : {}),
      ...(uploadedAt ? { uploadedAt } : {}),
      ...(row?.manualReview === true ? { manualReview: true } : {}),
    };
  }

  private vehicleDto(row: any): RiderVehicleDto {
    const isRideClass = isRideVehicleClass(row?.vehicleClass);
    const capacityKg = row?.capacityKg;
    const seats = row?.seats;
    const documentsExpireAt = iso(row?.documentsExpireAt);
    const verifiedAt = iso(row?.verifiedAt);
    return {
      vehicleId: String(row?.vehicleId ?? ''),
      vehicleClass: String(row?.vehicleClass ?? '2W') as RiderVehicleDto['vehicleClass'],
      registrationNumber: String(row?.registrationNumber ?? ''),
      ...(capacityKg !== undefined && capacityKg !== null
        ? { capacityKg: Number(capacityKg) }
        : {}),
      ...(row?.capacityCbm !== undefined && row?.capacityCbm !== null
        ? { capacityCbm: Number(row.capacityCbm) }
        : {}),
      ...(seats !== undefined && seats !== null ? { seats: Number(seats) } : {}),
      ...(isRideClass
        ? { isAC: row?.isAC === true }
        : typeof row?.isAC === 'boolean'
          ? { isAC: row.isAC }
          : {}),
      ...(isRideClass
        ? { documentsVerified: row?.documentsVerified === true }
        : row?.documentsVerified === true
          ? { documentsVerified: true }
          : {}),
      ...(documentsExpireAt ? { documentsExpireAt } : {}),
      ...(verifiedAt ? { verifiedAt } : {}),
      status: String(row?.status ?? 'active'),
    };
  }

  private async buildMe(
    actor: DeliveryRiderPrincipal,
    riderInput?: any,
    options: RiderProfileOptions = {},
  ): Promise<RiderMeDto> {
    const { companyId, riderId } = this.scope(actor);
    const now = this.now(options);
    const env = this.env(options);
    const rider = riderInput ?? (await this.loadRider(actor));
    const [availability, documentRows, vehicleRows] = await Promise.all([
      this.availabilities
        .findOne({ companyId, riderId })
        .lean()
        .catch(() => null),
      this.documents
        .find({ companyId, riderId })
        .lean()
        .catch(() => []),
      this.vehicles
        .find({ companyId, riderId })
        .lean()
        .catch(() => []),
    ]);
    const readiness = evaluateRiderOnboardingReadiness({
      rider,
      vehicles: Array.isArray(vehicleRows) ? vehicleRows : [],
      documents: Array.isArray(documentRows) ? documentRows : [],
      now,
      env,
    });
    const emergency =
      rider.emergencyContact && typeof rider.emergencyContact === 'object'
        ? rider.emergencyContact
        : {};
    const emergencyName = String(emergency.name ?? '').trim();
    const emergencyPhone = String(emergency.phone ?? '').trim();
    const kycVerifiedAt = iso(rider.kycVerifiedAt);
    const documentsExpireAt = readiness.documentsExpireAt ?? iso(rider.documentsExpireAt);
    const out: RiderMeDto = {
      riderId: String(rider.riderId),
      phoneMasked: maskRiderPhone(rider.phone),
      onboardingStatus: String(rider.onboardingStatus || rider.status || 'pending_kyc'),
      kycStatus: String(readiness.effectiveKycStatus ?? rider.kycStatus ?? 'pending'),
      availabilityStatus: String(availability?.status || 'OFFLINE'),
      canGoOnline: readiness.canGoOnline,
      blockingReasons: readiness.blockingReasons,
      zoneIds: Array.isArray(rider.zoneIds) ? rider.zoneIds.map(String) : [],
      vehicleClasses: Array.isArray(rider.vehicleClasses)
        ? rider.vehicleClasses.map(String)
        : [],
      documentsVerified: readiness.documentsVerified,
      shiftSelfieVerified: readiness.shiftSelfieVerified,
      ...(readiness.shiftSelfieVerifiedAt
        ? { shiftSelfieVerifiedAt: readiness.shiftSelfieVerifiedAt }
        : {}),
      ...(readiness.shiftSelfieExpiresAt
        ? { shiftSelfieExpiresAt: readiness.shiftSelfieExpiresAt }
        : {}),
      ...(rider.fullName ? { fullName: String(rider.fullName) } : {}),
      ...(rider.email ? { email: String(rider.email) } : {}),
      ...(rider.city ? { city: String(rider.city) } : {}),
      ...(emergencyName ? { emergencyContactName: emergencyName } : {}),
      ...(emergencyPhone
        ? { emergencyContactPhoneMasked: maskRiderPhone(emergencyPhone) }
        : {}),
      ...(documentsExpireAt ? { documentsExpireAt } : {}),
      ...(kycVerifiedAt ? { kycVerifiedAt } : {}),
      ...(rider.activeVehicleId ? { activeVehicleId: String(rider.activeVehicleId) } : {}),
      ...(rider.payoutMethod ? { payoutMethod: String(rider.payoutMethod) } : {}),
      ...(rider.payoutDestinationMasked
        ? { payoutDestinationMasked: String(rider.payoutDestinationMasked) }
        : {}),
      ...(rider.payoutMethod && rider.payoutDestinationMasked
        ? {
            payoutDestinationOnboarded:
              rider.payoutDetails && typeof rider.payoutDetails === 'object'
                ? Boolean(rider.payoutDetails.method && rider.payoutDetails.accountHolderName)
                : false,
          }
        : { payoutDestinationOnboarded: false }),
    };
    return out;
  }

  async getMe(actor: DeliveryRiderPrincipal, options: RiderProfileOptions = {}): Promise<RiderMeDto> {
    return this.buildMe(actor, undefined, options);
  }

  private validateEmergencyContact(raw: unknown): { name: string; phone: string } {
    if (!raw || typeof raw !== 'object') {
      throw new BadRequestException('emergencyContact must be an object with name and phone');
    }
    const source = raw as Record<string, any>;
    const name = String(source.name ?? '').trim();
    const phone = String(source.phone ?? '').trim();
    if (name.length < 2 || name.length > 120) {
      throw new BadRequestException('emergencyContact.name must be 2-120 characters');
    }
    if (!DELIVERY_PHONE_PATTERN.test(phone)) {
      throw new BadRequestException('emergencyContact.phone must be a 10-digit Indian mobile number');
    }
    return { name, phone };
  }

  async updateMe(
    actor: DeliveryRiderPrincipal,
    dto: RiderProfileUpdateDto,
    options: RiderProfileOptions = {},
  ): Promise<RiderMeDto> {
    const { companyId, riderId } = this.scope(actor);
    const rider = await this.loadRider(actor);
    if (String(rider.status) === 'blocked') {
      throw new ForbiddenException({
        code: 'RIDER_BLOCKED',
        message: 'Rider account is blocked; contact support',
      });
    }
    if (!dto || typeof dto !== 'object' || Object.keys(dto).length === 0) {
      throw new BadRequestException('At least one profile field is required');
    }
    const setFields: Record<string, any> = {};
    if (dto.fullName !== undefined) {
      const fullName = String(dto.fullName ?? '').trim();
      if (fullName.length < 2 || fullName.length > 120) {
        throw new BadRequestException('fullName must be 2-120 characters');
      }
      setFields.fullName = fullName;
    }
    if (dto.email !== undefined) {
      const email = String(dto.email ?? '').trim().toLowerCase();
      if (!email || email.length > 160 || !EMAIL_RE.test(email)) {
        throw new BadRequestException('email must be a valid email address');
      }
      setFields.email = email;
    }
    if (dto.city !== undefined) {
      const city = String(dto.city ?? '').trim();
      if (city.length < 2 || city.length > 80) {
        throw new BadRequestException('city must be 2-80 characters');
      }
      setFields.city = city;
    }
    if (dto.zoneIds !== undefined) {
      if (!Array.isArray(dto.zoneIds)) throw new BadRequestException('zoneIds must be an array');
      const zoneIds = [
        ...new Set(
          dto.zoneIds
            .map((zone) => String(zone ?? '').trim())
            .filter(Boolean),
        ),
      ];
      if (zoneIds.length > 30 || zoneIds.some((zone) => zone.length > 80)) {
        throw new BadRequestException('zoneIds must contain at most 30 valid zone ids');
      }
      setFields.zoneIds = zoneIds;
    }
    let emergencyMasked: string | undefined;
    if (dto.emergencyContact !== undefined) {
      const emergency = this.validateEmergencyContact(dto.emergencyContact);
      setFields.emergencyContact = emergency;
      emergencyMasked = maskRiderPhone(emergency.phone);
    }
    if ((dto as any).payoutDestination !== undefined) {
      const parsed = parseRiderPayoutDestination((dto as any).payoutDestination);
      setFields.payoutMethod = parsed.method;
      setFields.payoutDestinationMasked = parsed.destinationMasked;
      setFields.payoutDetails = {
        method: parsed.method,
        accountHolderName: parsed.accountHolderName,
        ...(parsed.bankAccountNumber
          ? { bankAccountNumber: encryptValue(parsed.bankAccountNumber) }
          : {}),
        ...(parsed.ifscCode ? { ifscCode: encryptValue(parsed.ifscCode) } : {}),
        ...(parsed.upiId ? { upiId: encryptValue(parsed.upiId) } : {}),
        updatedAt: options.now instanceof Date ? options.now : new Date(),
      };
    }
    if (Object.keys(setFields).length === 0) {
      throw new BadRequestException('At least one updatable profile field is required');
    }
    await this.riders.updateOne({ companyId, riderId }, { $set: setFields });
    const updated = { ...rider, ...setFields };
    await this.writeAudit('delivery.rider.profile_updated', companyId, riderId, riderId, {
      fields: Object.keys(setFields),
      ...(setFields.fullName ? { fullName: setFields.fullName } : {}),
      ...(setFields.city ? { city: setFields.city } : {}),
      ...(setFields.zoneIds ? { zoneIds: setFields.zoneIds } : {}),
      ...(emergencyMasked ? { emergencyContactPhoneMasked: emergencyMasked } : {}),
      ...(setFields.payoutMethod ? { payoutMethod: setFields.payoutMethod } : {}),
      ...(setFields.payoutDestinationMasked
        ? { payoutDestinationMasked: setFields.payoutDestinationMasked }
        : {}),
    });
    return this.buildMe(actor, updated, options);
  }

  /**
   * Recomputes and persists rider onboarding/document snapshots from live
   * document rows (also called after KYC webhook/recheck updates in Chunk 8.2).
   */
  async refreshReadinessSnapshot(
    companyId: string,
    riderId: string,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<void> {
    const [rider, documentRows, vehicleRows] = await Promise.all([
      this.riders.findOne({ companyId, riderId }).lean(),
      this.documents.find({ companyId, riderId }).lean(),
      this.vehicles.find({ companyId, riderId }).lean(),
    ]);
    if (!rider) return;
    const readiness = evaluateRiderOnboardingReadiness({
      rider,
      documents: Array.isArray(documentRows) ? documentRows : [],
      vehicles: Array.isArray(vehicleRows) ? vehicleRows : [],
      now,
      env,
    });
    const setFields: Record<string, any> = {
      documentsVerified: readiness.documentsVerified,
    };
    const unsetFields: Record<string, any> = {};
    if (readiness.documentsExpireAt) {
      setFields.documentsExpireAt = new Date(readiness.documentsExpireAt);
    } else {
      unsetFields.documentsExpireAt = 1;
    }
    if (readiness.kycDocumentsValid) {
      if (String(rider.kycStatus) !== 'approved') {
        setFields.kycStatus = 'approved';
        setFields.kycVerifiedAt = rider.kycVerifiedAt ?? now;
      }
    } else if (String(rider.kycStatus) === 'approved') {
      setFields.kycStatus = 'expired';
    }
    await this.riders.updateOne(
      { companyId, riderId },
      {
        $set: setFields,
        ...(Object.keys(unsetFields).length ? { $unset: unsetFields } : {}),
      },
    );
    if (readiness.activeVehicleId) {
      const vehicleSet: Record<string, any> = {
        documentsVerified: readiness.vehicleDocumentsValid === true,
      };
      const vehicleUnset: Record<string, any> = {};
      if (readiness.vehicleDocumentsExpireAt) {
        vehicleSet.documentsExpireAt = new Date(readiness.vehicleDocumentsExpireAt);
      } else {
        vehicleUnset.documentsExpireAt = 1;
      }
      await this.vehicles
        .updateOne(
          { companyId, riderId, vehicleId: readiness.activeVehicleId },
          {
            $set: vehicleSet,
            ...(Object.keys(vehicleUnset).length ? { $unset: vehicleUnset } : {}),
          },
        )
        .catch(() => undefined);
    }
  }

  async submitDocument(
    actor: DeliveryRiderPrincipal,
    dto: RiderDocumentUploadDto,
    options: RiderProfileOptions = {},
  ): Promise<RiderDocumentDto> {
    const { companyId, riderId } = this.scope(actor);
    const rider = await this.loadRider(actor);
    if (String(rider.status) === 'blocked') {
      throw new ForbiddenException({
        code: 'RIDER_BLOCKED',
        message: 'Rider account is blocked; contact support',
      });
    }
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Document body is required');
    const type = String(dto.type ?? '').trim();
    if (!DELIVERY_DOCUMENT_TYPE_SET.has(type)) {
      throw new BadRequestException(`Unsupported document type '${type}'`);
    }
    const fileReference = String(dto.fileReference ?? '').trim();
    if (!fileReference || fileReference.length > 4096 || /[\r\n]/.test(fileReference)) {
      throw new BadRequestException('fileReference must be a valid reference (1-4096 chars)');
    }
    const rawNumber = dto.number !== undefined && dto.number !== null
      ? String(dto.number).trim()
      : '';
    if (rawNumber.length > 60) throw new BadRequestException('number must be at most 60 characters');
    const numberMasked = rawNumber ? maskDocumentNumber(rawNumber) : undefined;

    const now = this.now(options);
    const env = this.env(options);
    let expiresAt: Date | undefined;
    if (dto.expiresAt !== undefined) {
      const parsed = new Date(String(dto.expiresAt));
      if (!Number.isFinite(parsed.getTime())) {
        throw new BadRequestException('expiresAt must be a valid ISO date');
      }
      if (parsed.getTime() <= now.getTime()) {
        throw new UnprocessableEntityException({
          code: 'DOCUMENT_EXPIRED',
          message: 'Document expiry must be in the future',
        });
      }
      expiresAt = parsed;
    }
    let vehicleId: string | undefined;
    if (dto.vehicleId !== undefined && dto.vehicleId !== null && String(dto.vehicleId).trim()) {
      vehicleId = String(dto.vehicleId).trim();
      const vehicle: any = await this.vehicles
        .findOne({ companyId, riderId, vehicleId })
        .lean();
      if (!vehicle) {
        throw new NotFoundException({
          code: 'VEHICLE_NOT_FOUND',
          message: 'Vehicle not found for this rider',
        });
      }
    }

    // Provider verification happens before persistence: an unavailable live
    // provider fails closed (503) and stores nothing. Raw number is sent to the
    // provider only for verification and never persisted/logged.
    const verification = await this.providers.kyc.verifyDocument({
      riderId,
      documentType: type,
      documentNumber: rawNumber || fileReference,
      documentRef: fileReference,
    });
    const providerStatus = String(verification?.status || 'manual_review');
    const status =
      providerStatus === 'verified' ? 'verified' : providerStatus === 'rejected' ? 'rejected' : 'pending';
    const manualReview = status === 'pending' ? true : Boolean(verification?.manualReview);
    const recheckIntervalDays = resolveKycRecheckIntervalDays(env);
    const manualReviewSlaHours = resolveKycManualReviewSlaHours(env);
    const documentId = `rdoc_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`;
    const record: Record<string, any> = {
      documentId,
      riderId,
      companyId,
      type,
      status,
      ...(vehicleId ? { vehicleId } : {}),
      ...(numberMasked ? { numberMasked } : {}),
      fileReference,
      ...(expiresAt ? { expiresAt } : {}),
      ...(status === 'verified' ? { verifiedAt: now } : {}),
      ...(status === 'rejected'
        ? { rejectionReason: String(verification?.reasonCode || 'KYC_REJECTED') }
        : {}),
      verificationProvider: verification?.provider,
      ...(verification?.reasonCode ? { verificationReasonCode: verification.reasonCode } : {}),
      ...(verification?.providerReference
        ? { providerReference: String(verification.providerReference).slice(0, 120) }
        : {}),
      manualReview,
      ...(status === 'verified'
        ? { recheckAt: new Date(now.getTime() + recheckIntervalDays * 86_400_000) }
        : {}),
      ...(status === 'pending'
        ? { manualReviewDueAt: new Date(now.getTime() + manualReviewSlaHours * 3_600_000) }
        : {}),
      processedWebhookEvents: [],
      uploadedAt: now,
    };
    await this.documents.create(record);
    await this.refreshReadinessSnapshot(companyId, riderId, now, env);

    const expiry = documentExpiryState(expiresAt, now, resolveDocumentExpiryWarnDays(env));
    await this.writeAudit('delivery.rider.document_submitted', companyId, riderId, documentId, {
      type,
      status,
      ...(vehicleId ? { vehicleId } : {}),
      ...(numberMasked ? { numberMasked } : {}),
      expiryState: expiry.expiryState,
      ...(expiry.daysUntilExpiry !== undefined ? { daysUntilExpiry: expiry.daysUntilExpiry } : {}),
      provider: verification?.provider,
      manualReview,
    });
    return this.documentDto(record, now, resolveDocumentExpiryWarnDays(env));
  }

  async listDocuments(
    actor: DeliveryRiderPrincipal,
    options: RiderProfileOptions = {},
  ): Promise<RiderDocumentDto[]> {
    const { companyId, riderId } = this.scope(actor);
    await this.loadRider(actor);
    const now = this.now(options);
    const env = this.env(options);
    const rows: any[] = (await this.documents.find({ companyId, riderId }).lean()) ?? [];
    const warnDays = resolveDocumentExpiryWarnDays(env);
    return [...rows]
      .sort((a, b) => {
        const tb = iso(b?.uploadedAt) ?? '';
        const ta = iso(a?.uploadedAt) ?? '';
        return tb.localeCompare(ta) || String(b?.documentId ?? '').localeCompare(String(a?.documentId ?? ''));
      })
      .map((row) => this.documentDto(row, now, warnDays));
  }

  private normalizeRegistration(raw: unknown): string {
    const normalized = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');
    if (normalized.length < 4 || normalized.length > 20 || !/^[A-Z0-9-]+$/.test(normalized)) {
      throw new BadRequestException('registrationNumber must be 4-20 alphanumeric characters');
    }
    return normalized;
  }

  async createVehicle(
    actor: DeliveryRiderPrincipal,
    dto: RiderVehicleCreateDto,
    options: RiderProfileOptions = {},
  ): Promise<RiderVehicleDto> {
    const { companyId, riderId } = this.scope(actor);
    const rider = await this.loadRider(actor);
    if (String(rider.status) === 'blocked') {
      throw new ForbiddenException({
        code: 'RIDER_BLOCKED',
        message: 'Rider account is blocked; contact support',
      });
    }
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Vehicle body is required');
    const vehicleClass = String(dto.vehicleClass ?? '').trim();
    if (!RIDER_VEHICLE_CLASS_SET.has(vehicleClass)) {
      throw new BadRequestException(`Unsupported vehicleClass '${vehicleClass}'`);
    }
    const isRideClass = isRideVehicleClass(vehicleClass);
    const registrationNumber = this.normalizeRegistration(dto.registrationNumber);
    let capacityKg: number | undefined;
    let capacityCbm: number | undefined;
    let seats: number | undefined;
    let isAC: boolean | undefined;
    if (isRideClass) {
      if (dto.capacityKg !== undefined && dto.capacityKg !== null) {
        capacityKg = Number(dto.capacityKg);
        if (!Number.isFinite(capacityKg) || capacityKg < 1 || capacityKg > 3000) {
          throw new BadRequestException('capacityKg must be between 1 and 3000');
        }
      }
      if (dto.capacityCbm !== undefined && dto.capacityCbm !== null) {
        capacityCbm = this.parseCapacityCbm(dto.capacityCbm, false);
      }
      seats = Number(dto.seats);
      const minSeats = RIDE_CLASS_MIN_SEATS[vehicleClass as RideVehicleClass];
      if (!Number.isInteger(seats) || seats < 1 || seats > 20) {
        throw new BadRequestException('seats must be an integer between 1 and 20');
      }
      if (seats < minSeats) {
        throw new BadRequestException(
          `seats must be at least ${minSeats} for vehicleClass ${vehicleClass}`,
        );
      }
      if (dto.isAC !== undefined && typeof dto.isAC !== 'boolean') {
        throw new BadRequestException('isAC must be a boolean');
      }
      isAC = dto.isAC === true;
    } else {
      if ((dto as any).seats !== undefined || (dto as any).isAC !== undefined) {
        throw new BadRequestException(
          'seats and isAC are only supported for passenger ride vehicle classes',
        );
      }
      capacityKg = Number(dto.capacityKg);
      if (!Number.isFinite(capacityKg) || capacityKg < 1 || capacityKg > 3000) {
        throw new BadRequestException('capacityKg must be between 1 and 3000');
      }
      capacityCbm = this.parseCapacityCbm(dto.capacityCbm, false);
    }
    const make = dto.make !== undefined && dto.make !== null ? String(dto.make).trim() : undefined;
    const model = dto.model !== undefined && dto.model !== null ? String(dto.model).trim() : undefined;
    if ((make && make.length > 80) || (model && model.length > 80)) {
      throw new BadRequestException('make/model must be at most 80 characters');
    }

    const existing: any = await this.vehicles
      .findOne({ companyId, registrationNumber })
      .lean();
    if (existing) {
      throw new ConflictException({
        code: 'VEHICLE_REGISTRATION_EXISTS',
        message: 'A vehicle with this registration number already exists in this company',
      });
    }

    let documentIds: string[] = [];
    let linkedDocs: any[] = [];
    if (dto.documentIds !== undefined) {
      if (!Array.isArray(dto.documentIds)) throw new BadRequestException('documentIds must be an array');
      documentIds = [...new Set(dto.documentIds.map((id) => String(id ?? '').trim()).filter(Boolean))];
      if (documentIds.length > 10) throw new BadRequestException('documentIds must contain at most 10 ids');
      if (documentIds.length > 0) {
        linkedDocs = (await this.documents
          .find({ companyId, riderId, documentId: { $in: documentIds } })
          .lean()) ?? [];
        if (linkedDocs.length !== documentIds.length) {
          throw new BadRequestException({
            code: 'DOCUMENT_NOT_FOUND',
            message: 'One or more documentIds do not belong to this rider',
          });
        }
      }
    }

    const now = this.now(options);
    const env = this.env(options);
    const vehicleId = `veh_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`;
    const record: Record<string, any> = {
      vehicleId,
      riderId,
      companyId,
      vehicleClass,
      registrationNumber,
      ...(capacityKg !== undefined ? { capacityKg } : {}),
      ...(capacityCbm !== undefined ? { capacityCbm } : {}),
      ...(seats !== undefined ? { seats } : {}),
      ...(isAC !== undefined ? { isAC } : {}),
      ...(isRideClass ? { documentsVerified: false } : {}),
      ...(make ? { make } : {}),
      ...(model ? { model } : {}),
      status: 'active',
      documentIds,
    };
    try {
      await this.vehicles.create(record);
    } catch (error: any) {
      if (error?.code === 11000) {
        throw new ConflictException({
          code: 'VEHICLE_REGISTRATION_EXISTS',
          message: 'A vehicle with this registration number already exists in this company',
        });
      }
      throw error;
    }
    for (const doc of linkedDocs) {
      if (!doc?.vehicleId) {
        await this.documents.updateOne(
          { companyId, riderId, documentId: doc.documentId },
          { $set: { vehicleId } },
        );
      }
    }
    const vehicleClasses = [
      ...new Set([
        ...(Array.isArray(rider.vehicleClasses) ? rider.vehicleClasses.map(String) : []),
        vehicleClass,
      ]),
    ];
    const activeVehicleId = rider.activeVehicleId ? String(rider.activeVehicleId) : vehicleId;
    await this.riders.updateOne(
      { companyId, riderId },
      { $set: { vehicleClasses, activeVehicleId } },
    );
    await this.refreshReadinessSnapshot(companyId, riderId, now, env);
    await this.writeAudit('delivery.rider.vehicle_created', companyId, riderId, vehicleId, {
      vehicleClass,
      registrationNumber,
      ...(capacityKg !== undefined ? { capacityKg } : {}),
      ...(capacityCbm !== undefined ? { capacityCbm } : {}),
      ...(seats !== undefined ? { seats, isAC } : {}),
      documentIds,
    });
    return this.vehicleDto(record);
  }

  private parseCapacityCbm(raw: unknown, required: boolean): number | undefined {
    if (raw === undefined || raw === null) {
      if (required) {
        throw new BadRequestException('capacityCbm is required and must be greater than 0 and at most 100');
      }
      return undefined;
    }
    const capacityCbm = Number(raw);
    if (!Number.isFinite(capacityCbm) || capacityCbm <= 0 || capacityCbm > 100) {
      throw new BadRequestException('capacityCbm must be greater than 0 and at most 100');
    }
    return capacityCbm;
  }

  async listVehicles(
    actor: DeliveryRiderPrincipal,
    options: RiderProfileOptions = {},
  ): Promise<RiderVehicleDto[]> {
    const { companyId, riderId } = this.scope(actor);
    await this.loadRider(actor);
    void options;
    const rows: any[] = (await this.vehicles.find({ companyId, riderId }).lean()) ?? [];
    return [...rows]
      .sort((a, b) => String(a?.vehicleId ?? '').localeCompare(String(b?.vehicleId ?? '')))
      .map((row) => this.vehicleDto(row));
  }
}
