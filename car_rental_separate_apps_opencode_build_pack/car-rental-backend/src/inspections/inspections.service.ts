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
import * as crypto from 'crypto';
import { Inspection, InspectionDocument } from './schemas/inspection.schema';
import { InspectionTemplate, InspectionTemplateDocument } from './schemas/inspection-template.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { assertResourceBranch, assertSameCompany } from '../common/utils/scope.util';
import { AuditLogService } from '../common/audit/audit-log.service';
import { assertIndependentApprover } from '../common/approvals/maker-checker';
import { EventsService } from '../events/events.service';
import { assertMagicBytes, StorageProvider, sniffVideoContainer } from '../uploads/storage.provider';
import { EsignGateway } from '../contracts/esign.provider';
import { BookingStateService } from '../bookings/booking-state.service';
import {
  canonicalJson,
  computeSelfDriveDocumentHash,
  evaluateSelfDriveHandoverReadiness,
  isSelfDriveBooking,
  sha256Hex,
  summarizeSelfDriveSignatures,
  validateSelfDriveSubmission,
} from './self-drive.rules';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import {
  computeUsageSettlement,
  opsProfile,
  resolveHandoverMeter,
} from '../fleet/asset-class-operations';
import { round2 } from '../common/utils/money.util';
import { withNamedLock } from '../common/utils/named-lock.util';

export interface InspectionSubmission {
  bookingId: string;
  type: 'kyc' | 'pickup' | 'return';
  templateVersion?: string;
  checklist?: Record<string, any>;
  media?: Record<string, any>;
  signatures?: Record<string, any>;
  /** Self-drive 360 photo set (Chunk 6.3). */
  photoSet?: any[];
  odometer?: number;
  meterReading?: number;
  meterUnit?: 'km' | 'hours' | string;
  meterType?: 'km' | 'hours' | string;
  engineHours?: number;
  fuelLevel?: number;
  batteryLevel?: number;
  notes?: string;
  damage?: any[];
}

export interface SelfDriveInspectionInput {
  bookingId: string;
  phase?: 'pre' | 'post' | string;
  photoSet?: any[];
  checklist?: Record<string, any>;
  media?: Record<string, any>;
  notes?: string;
  damage?: any[];
  odometer?: number;
  meterReading?: number;
  fuelLevel?: number;
  batteryLevel?: number;
  templateVersion?: string;
}

export interface SelfDriveSignInput {
  role?: 'customer' | 'staff' | string;
  signatureDataUrl?: string;
  signerName?: string;
  otpVerified?: boolean;
}

export const DEFAULT_INSPECTION_ITEMS: Record<string, any[]> = {
  car: [
    { key: 'odometerKm', label: 'Odometer reading', required: true, type: 'number' },
    { key: 'fuelLevelPct', label: 'Fuel level %', required: true, type: 'number' },
    { key: 'exteriorOk', label: 'Exterior condition checked', required: true, type: 'boolean' },
    { key: 'documentsOk', label: 'RC / insurance / PUC present', required: true, type: 'boolean' },
  ],
  bike: [
    { key: 'odometerKm', label: 'Odometer reading', required: true, type: 'number' },
    { key: 'helmetCount', label: 'Helmets handed over', required: true, type: 'number' },
    { key: 'exteriorOk', label: 'Exterior condition checked', required: true, type: 'boolean' },
  ],
  threeWheeler: [
    { key: 'odometerKm', label: 'Odometer reading', required: true, type: 'number' },
    { key: 'permitOk', label: 'Permit present', required: true, type: 'boolean' },
    { key: 'exteriorOk', label: 'Exterior condition checked', required: true, type: 'boolean' },
  ],
  tempo: [
    { key: 'odometerKm', label: 'Odometer reading', required: true, type: 'number' },
    { key: 'seatBelts', label: 'Seat belts checked', required: true, type: 'boolean' },
    { key: 'firstAid', label: 'First-aid kit present', required: true, type: 'boolean' },
  ],
  bus: [
    { key: 'odometerKm', label: 'Odometer reading', required: true, type: 'number' },
    { key: 'emergencyExit', label: 'Emergency exit checked', required: true, type: 'boolean' },
    { key: 'fireExtinguisher', label: 'Fire extinguisher checked', required: true, type: 'boolean' },
    { key: 'passengerCount', label: 'Passenger count verified', required: true, type: 'number' },
  ],
  truck: [
    { key: 'odometerKm', label: 'Odometer reading', required: true, type: 'number' },
    { key: 'loadSecured', label: 'Load secured', required: true, type: 'boolean' },
    { key: 'documentsOk', label: 'Documents checked', required: true, type: 'boolean' },
  ],
  trailer: [
    { key: 'odometerKm', label: 'Odometer reading', required: true, type: 'number' },
    { key: 'couplingOk', label: 'Coupling checked', required: true, type: 'boolean' },
    { key: 'loadSecured', label: 'Load secured', required: true, type: 'boolean' },
  ],
  jcb: [
    { key: 'odometerKm', label: 'Hour meter / odometer', required: true, type: 'number' },
    { key: 'siteVerified', label: 'Site verified', required: true, type: 'boolean' },
    { key: 'operatorPresent', label: 'Operator present', required: true, type: 'boolean' },
  ],
  crane: [
    { key: 'siteVerified', label: 'Site verified', required: true, type: 'boolean' },
    { key: 'liftPlan', label: 'Lift plan available', required: true, type: 'boolean' },
    { key: 'outriggers', label: 'Outriggers checked', required: true, type: 'boolean' },
  ],
  equipment: [
    { key: 'meterReading', label: 'Meter / hour reading', required: true, type: 'number' },
    { key: 'operatorPresent', label: 'Certified operator present', required: true, type: 'boolean' },
    { key: 'safetyGuard', label: 'Safety guards checked', required: true, type: 'boolean' },
  ],
};

@Injectable()
export class InspectionsService {
  private readonly logger = new Logger(InspectionsService.name);

  constructor(
    @InjectModel(Inspection.name) private inspections: Model<InspectionDocument>,
    @InjectModel(InspectionTemplate.name) private templates: Model<InspectionTemplateDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    private readonly auditLog: AuditLogService,
    private readonly events: EventsService,
    private readonly storage: StorageProvider,
    private readonly state: BookingStateService,
    @Optional() private readonly esign?: EsignGateway,
  ) {}

  private async bookingFor(user: AuthUser, bookingId: string) {
    const booking: any = await this.bookings.findById(bookingId);
    if (!booking) throw new NotFoundException('Booking not found');
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    return booking;
  }

  /** Never trust verification, status or payment fields supplied by a customer. */
  private customerSafePayload(dto: InspectionSubmission): InspectionSubmission {
    const forbidden = new Set([
      'status',
      'verifiedAt',
      'verifiedBy',
      'approvedAt',
      'approvedBy',
      'paymentStatus',
      'paid',
      'completedAt',
      'inspectionId',
      'qrVerified',
      'qrToken',
    ]);
    const clean = (input: any): any => {
      if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
      return Object.fromEntries(
        Object.entries(input)
          .filter(([key]) => !forbidden.has(key))
          .map(([key, value]) => [key, clean(value)]),
      );
    };
    return {
      ...dto,
      checklist: clean(dto.checklist || {}),
      media: clean(dto.media || {}),
      signatures: clean(dto.signatures || {}),
      notes: dto.notes,
      damage: Array.isArray(dto.damage) ? dto.damage : [],
      meterReading: dto.meterReading,
      meterUnit: dto.meterUnit,
      meterType: dto.meterType,
    };
  }

  private async assertPaymentSettled(booking: any) {
    const total = Number(booking.pricingSnapshot?.total || 0);
    const paid = await this.payments.aggregate([
      {
        $match: {
          companyId: booking.companyId,
          bookingId: String(booking._id),
          status: { $in: ['Paid', 'Partially Refunded'] },
        },
      },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    const paidTotal = Number(paid?.[0]?.total || 0);
    const pending = await this.payments.countDocuments({
      companyId: booking.companyId,
      bookingId: String(booking._id),
      status: { $in: ['Pending', 'Processing'] },
    });
    if (pending > 0) {
      throw new BadRequestException('Pending payments must be resolved before completion');
    }
    if (Math.round((total - paidTotal) * 100) / 100 > 0.009) {
      throw new BadRequestException('Booking balance must be settled before return inspection approval');
    }
  }

  /** Prefer the exact asset-class checklist, then a generic fallback. */
  private async activeTemplateFor(booking: any) {
    const companyId = booking.companyId;
    const assetClass = booking.assetClass || 'car';
    const exact: any = await this.templates
      .findOne({ companyId, active: true, assetClass })
      .sort({ createdAt: -1 })
      .lean();
    if (exact) return exact;
    return this.templates
      .findOne({
        companyId,
        active: true,
        $or: [{ assetClass: { $exists: false } }, { assetClass: null }],
      })
      .sort({ createdAt: -1 })
      .lean();
  }

  private async resolveInspectionMeter(
    booking: any,
    type: string,
    dto: InspectionSubmission,
  ) {
    const vehicle: any = booking.vehicleId
      ? await this.vehicles
          .findOne({ _id: booking.vehicleId, companyId: booking.companyId })
          .select('assetClass meterType currentKm engineHours')
          .lean()
      : null;
    const profile = opsProfile(booking.assetClass || vehicle?.assetClass, vehicle?.meterType);
    const handoverType =
      type === 'pickup' || type === 'return' ? (type as 'pickup' | 'return') : 'kyc';
    const pickup = booking.pickupHandover || {};
    const pickupRaw = pickup.meterReading ?? pickup.odometer;
    const pickupReading = Number.isFinite(Number(pickupRaw)) && pickupRaw !== null && pickupRaw !== undefined
      ? Number(pickupRaw)
      : null;
    if (
      handoverType === 'return' &&
      pickup.meterType &&
      pickup.meterType !== profile.meterType
    ) {
      throw new BadRequestException(
        `Pickup was recorded in ${pickup.meterType === 'hours' ? 'engine hours' : 'kilometres'}, but this asset is metered in ${profile.meterLabel}`,
      );
    }
    const vehicleMeterRaw =
      profile.meterType === 'hours' ? vehicle?.engineHours : vehicle?.currentKm;
    const vehicleReading =
      Number.isFinite(Number(vehicleMeterRaw)) && vehicleMeterRaw !== null
        ? Number(vehicleMeterRaw)
        : null;
    const resolved = resolveHandoverMeter({
      meterType: profile.meterType,
      handoverType,
      meterUnit: dto.meterUnit ?? dto.meterType,
      meterReading: dto.meterReading,
      engineHours: dto.engineHours,
      odometer: dto.odometer,
      checklist: dto.checklist,
      vehicleReading,
      pickupReading,
    });
    if (resolved.error) throw new BadRequestException(resolved.error);
    return resolved;
  }

  private async advanceVehicleMeter(booking: any, inspection: any) {
    if (!booking.vehicleId) return;
    const meterType =
      inspection.meterType === 'hours' || inspection.meterType === 'km'
        ? inspection.meterType
        : opsProfile(booking.assetClass).meterType;
    const raw = inspection.meterReading ?? inspection.odometer;
    const reading = Number(raw);
    if (raw === undefined || raw === null || !Number.isFinite(reading) || reading < 0) return;
    const field = meterType === 'hours' ? 'engineHours' : 'currentKm';
    const vehicle: any = await this.vehicles
      .findOne({ _id: booking.vehicleId, companyId: booking.companyId })
      .select(field)
      .lean();
    if (!vehicle) return;
    const current = Number(vehicle[field] ?? 0);
    if (!Number.isFinite(current) || reading > current) {
      await this.vehicles.updateOne(
        { _id: booking.vehicleId, companyId: booking.companyId },
        { $set: { [field]: reading } },
      );
    }
  }

  private async assertRequiredChecklist(booking: any, type: string, dto: InspectionSubmission) {
    const template: any = await this.activeTemplateFor(booking);
    const required = (template?.items || []).filter((item: any) => item?.required);
    if (required.length === 0) return;
    const checklist: any = dto.checklist || {};
    const items: any = checklist.items || {};
    const missing = required
      .map((item: any) => String(item.key || item.label || '').trim())
      .filter((key: string) => {
        if (!key) return false;
        if (checklist[key] !== undefined || items[key] !== undefined) return false;
        // EV self-drive vehicles satisfy the fuel row with battery state.
        if (key === 'fuelLevelPct' && checklist.batteryLevelPct !== undefined) return false;
        return true;
      });
    if (missing.length) {
      throw new BadRequestException(
        `${type} checklist is missing required items: ${missing.join(', ')}`,
      );
    }
  }

  private async loadSelfDriveVehicle(booking: any) {
    if (!booking?.vehicleId) return null;
    const query: any = this.vehicles.findOne({
      _id: booking.vehicleId,
      companyId: booking.companyId,
    });
    if (!query) return null;
    const chain = typeof query.select === 'function'
      ? query.select('assetClass meterType currentKm engineHours fuelType')
      : query;
    return typeof chain?.lean === 'function' ? chain.lean() : chain;
  }

  private buildBookingDamageEvidence(booking: any, inspection: any): any[] {
    const existing = Array.isArray(booking.damageEvidence) ? booking.damageEvidence : [];
    const evidence = Array.isArray(inspection?.selfDrive?.damageEvidence)
      ? inspection.selfDrive.damageEvidence
      : [];
    const others = existing.filter(
      (entry: any) => String(entry?.inspectionId || '') !== String(inspection?._id || ''),
    );
    const linkedAt = new Date().toISOString();
    return [
      ...others,
      ...evidence.map((entry: any) => ({
        ...entry,
        inspectionId: String(inspection._id),
        inspectionType: inspection.type,
        phase: inspection.selfDrive?.phase,
        bookingId: String(booking._id),
        bookingNumber: booking.bookingNumber,
        linkedAt,
      })),
    ];
  }

  private assertSelfDriveHandoverReady(booking: any, inspection: any) {
    const readiness = evaluateSelfDriveHandoverReadiness(booking, inspection);
    if (!readiness.applicable || readiness.ready) return;
    if (readiness.reasons.includes('INSPECTION_INCOMPLETE')) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_INSPECTION_REQUIRED',
        message:
          'A complete 360 pre/post ride inspection with photo sets, scratch/odometer/fuel/battery checks and handover checklist is required before self-drive handover approval',
      });
    }
    if (readiness.reasons.includes('ESIGN_STALE')) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_ESIGN_STALE',
        message:
          'Inspection evidence changed after signing; collect a new customer e-signature before approving the self-drive handover',
      });
    }
    throw new BadRequestException({
      code: 'SELF_DRIVE_ESIGN_REQUIRED',
      message: 'Customer e-signature is required before self-drive handover approval',
    });
  }

  private async saveInspection(
    booking: any,
    type: string,
    status: 'submitted' | 'approved',
    dto: InspectionSubmission,
    submittedByRole: string,
    submittedById?: string,
  ) {
    let effectiveDto: InspectionSubmission = dto;
    let selfDrive: Record<string, any> | undefined;
    let selfDriveDamageClaim: Record<string, any> | undefined;
    if (
      submittedByRole === 'staff' &&
      isSelfDriveBooking(booking) &&
      (type === 'pickup' || type === 'return')
    ) {
      const vehicle = await this.loadSelfDriveVehicle(booking);
      const normalized = validateSelfDriveSubmission({
        booking,
        type,
        vehicle,
        dto,
        submittedById,
      });
      effectiveDto = {
        ...dto,
        checklist: normalized.checklist,
        media: normalized.media,
        photoSet: normalized.photoSet,
        odometer: normalized.odometer,
        meterReading: normalized.meterReading,
        meterUnit: normalized.meterUnit,
        meterType: normalized.meterType,
        fuelLevel: normalized.fuelLevel,
        batteryLevel: normalized.batteryLevel,
        damage: normalized.damage,
      };
      selfDrive = normalized.selfDrive;
      selfDriveDamageClaim = normalized.damageClaim;
    }
    await this.assertRequiredChecklist(booking, type, effectiveDto);
    const meter = await this.resolveInspectionMeter(booking, type, effectiveDto);
    const damageItems = Array.isArray(effectiveDto.damage) ? effectiveDto.damage : [];
    const damageClaim =
      selfDriveDamageClaim ??
      (damageItems.length
        ? submittedByRole === 'customer'
          ? // Customer-reported damage is evidence only. Staff must open and
            // approve a claim before anything is billed or completion blocked.
            { status: 'customer_reported', lineItems: damageItems, reportedAt: new Date() }
          : {
              status: 'proposed',
              lineItems: damageItems,
              amount: damageItems.reduce(
                (sum: number, item: any) => sum + Number(item?.charge || item?.amount || 0),
                0,
              ),
              proposedBy: submittedById,
              proposedAt: new Date(),
            }
        : { status: 'none' });
    const payload: any = {
      companyId: booking.companyId,
      branchId: booking.branchId,
      bookingId: String(booking._id),
      vehicleId: booking.vehicleId,
      driverId: booking.driverId,
      customerId: booking.customerId,
      type,
      status,
      templateVersion: effectiveDto.templateVersion || 'v1',
      checklist: effectiveDto.checklist || {},
      media: effectiveDto.media || {},
      signatures: effectiveDto.signatures || {},
      odometer: meter.meterType === 'km' ? meter.reading ?? effectiveDto.odometer : undefined,
      meterReading: meter.reading ?? effectiveDto.meterReading,
      meterType: meter.meterType,
      fuelLevel: effectiveDto.fuelLevel,
      ...(effectiveDto.batteryLevel !== undefined ? { batteryLevel: effectiveDto.batteryLevel } : {}),
      notes: effectiveDto.notes,
      damage: damageItems,
      damageClaim,
      ...(selfDrive ? { selfDrive } : {}),
      submittedByRole,
      submittedById,
      ...(status === 'approved' ? { approvedBy: submittedById, approvedAt: new Date() } : {}),
    };
    payload.immutableHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(payload))
      .digest('hex');
    return this.inspections.create(payload);
  }

  private async appendEvidence(booking: any, inspection: any) {
    try {
      await withNamedLock(
        this.bookings.db,
        `evidence:${String(booking._id)}`,
        async () => {
          const fresh: any = await this.bookings
            .findById(booking._id)
            .select('evidenceChain companyId')
            .lean();
          const chain = Array.isArray(fresh?.evidenceChain) ? fresh.evidenceChain : [];
          const prevHash = chain.length ? chain[chain.length - 1]?.hash || 'GENESIS' : 'GENESIS';
          const payload = JSON.stringify({
            inspectionId: String(inspection._id),
            type: inspection.type,
            inspectionHash: inspection.immutableHash,
            media: inspection.media || {},
            damage: inspection.damage || [],
            damageEvidence: inspection.damageEvidence || [],
            signatures: inspection.signatures || {},
            odometer: inspection.odometer,
            fuel: inspection.fuelLevel,
            battery: inspection.batteryLevel,
            selfDrive: inspection.selfDrive
              ? {
                  phase: inspection.selfDrive.phase,
                  photoSetHash: inspection.selfDrive.photoSetHash,
                  photoSet: inspection.selfDrive.photoSet || [],
                  damageEvidence: inspection.selfDrive.damageEvidence || [],
                  signStatus: inspection.selfDrive.signStatus,
                  signComplete: inspection.selfDrive.signComplete === true,
                  documentHash: inspection.selfDrive.documentHash,
                  signedAt: inspection.selfDrive.signedAt,
                }
              : undefined,
            submittedBy: inspection.submittedById,
            submittedRole: inspection.submittedByRole,
            at: inspection.createdAt || new Date(),
          });
          const payloadDigest = crypto.createHash('sha256').update(payload).digest('hex');
          const chainHash = crypto
            .createHash('sha256')
            .update(`${prevHash}|${payloadDigest}`)
            .digest('hex');
          await this.bookings.updateOne(
            { _id: booking._id, companyId: booking.companyId },
            {
              $push: {
                evidenceChain: {
                  inspectionId: String(inspection._id),
                  type: inspection.type,
                  inspectionHash: inspection.immutableHash,
                  payloadDigest,
                  hash: chainHash,
                  prevHash,
                  at: new Date(),
                },
              },
            },
          );
        },
        { ttlMs: 30_000, waitMs: 10_000 },
      );
    } catch (error: any) {
      // Evidence chaining must never block the handover itself.
      this.logger.warn(
        `Evidence chain append failed for booking ${String(booking?._id)}: ${error?.message ?? error}`,
      );
    }
  }

  async submitStaff(user: AuthUser, dto: InspectionSubmission) {
    const booking = await this.bookingFor(user, dto.bookingId);
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new ForbiddenException('Completed or cancelled bookings are frozen');
    }
    if (!['kyc', 'pickup', 'return'].includes(dto.type)) {
      throw new BadRequestException('Invalid inspection type');
    }
    if (dto.type === 'pickup' || dto.type === 'return') {
      const existing =
        dto.type === 'pickup' ? booking.pickupHandover : booking.returnHandover;
      if (['submitted', 'approved', 'recorded_legacy'].includes(String(existing?.status))) {
        throw new BadRequestException(
          dto.type === 'pickup'
            ? 'This pickup is already recorded. It cannot be replaced.'
            : 'This return is already recorded. It cannot be replaced.',
        );
      }
    }
    if (dto.type === 'return') {
      await this.assertPaymentSettled(booking);
      const pickupReady =
        booking.pickupHandover?.status === 'approved' ||
        ['Ride Started', 'Ride In Progress'].includes(String(booking.status));
      if (!pickupReady) {
        throw new BadRequestException(
          'Approve the pickup handover before recording the return inspection.',
        );
      }
    }

    // Maker-checker: staff submissions are recorded as `submitted` and become
    // effective only after a second person (or an owner with a recorded
    // override reason) approves them.
    const inspection = await this.saveInspection(booking, dto.type, 'submitted', dto, 'staff', user.sub);

    const field = dto.type === 'pickup' ? 'pickupHandover' : dto.type === 'return' ? 'returnHandover' : 'kycDocuments';
    booking[field] = {
      ...(booking[field] || {}),
      status: 'submitted',
      inspectionId: String(inspection._id),
      submittedAt: new Date(),
      submittedBy: user.sub,
      ...(inspection.selfDrive
        ? {
            selfDrive: {
              phase: inspection.selfDrive.phase,
              photoSetHash: inspection.selfDrive.photoSetHash,
              photoCount: Array.isArray(inspection.selfDrive.photoSet)
                ? inspection.selfDrive.photoSet.length
                : 0,
              checklistComplete: inspection.selfDrive.checklistComplete === true,
              signStatus: inspection.selfDrive.signStatus || 'pending',
              damageCount: Array.isArray(inspection.selfDrive.damageEvidence)
                ? inspection.selfDrive.damageEvidence.length
                : 0,
            },
          }
        : {}),
    };
    if (inspection.selfDrive?.damageEvidence?.length) {
      booking.damageEvidence = this.buildBookingDamageEvidence(booking, inspection);
      booking.markModified?.('damageEvidence');
    }
    booking.markModified?.(field);
    await booking.save();
    await this.appendEvidence(booking, inspection);

    await this.auditLog.write({
      companyId: booking.companyId,
      actorId: user.sub,
      action: `inspection.${dto.type}.submitted`,
      entity: 'booking',
      entityId: String(booking._id),
      after: {
        inspectionId: String(inspection._id),
        status: 'submitted',
        ...(inspection.selfDrive ? { selfDrive: true, photoSetHash: inspection.selfDrive.photoSetHash } : {}),
      },
    });
    this.events.publish('inspection.submitted', booking.companyId, {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      branchId: booking.branchId,
      customerId: booking.customerId,
      driverId: booking.driverId,
      vehicleId: booking.vehicleId,
      inspectionId: String(inspection._id),
      inspectionType: dto.type,
      summary: `${dto.type} handover submitted for approval on ${booking.bookingNumber}`,
    });
    return inspection;
  }

  async returnRequirementsForBooking(booking: any) {
    const template: any = await this.activeTemplateFor(booking);
    return (template?.items || [])
      .filter((item: any) => item?.required)
      .map((item: any) => ({
        key: String(item.key || item.label || '').trim(),
        label: item.label || item.key,
        type: item.type || 'boolean',
        required: true,
      }))
      .filter((item: any) => item.key);
  }

  async submitDriverReturn(user: AuthUser, booking: any, driverId: string, dto: InspectionSubmission) {
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new ForbiddenException('Completed or cancelled bookings are frozen');
    }
    if (String(booking.driverId || '') !== String(driverId)) {
      throw new ForbiddenException('Only the assigned driver can submit the return handover');
    }
    await this.assertPaymentSettled(booking);
    const inspection = await this.saveInspection(
      booking,
      'return',
      'submitted',
      { ...dto, type: 'return' },
      'driver',
      user.sub,
    );
    // Driver returns are evidence, not approval. A second team member must
    // approve them like any other handover (maker-checker).
    await this.bookings.updateOne(
      { _id: booking._id, companyId: booking.companyId },
      {
        $set: {
          returnHandover: {
            ...(booking.returnHandover || {}),
            status: 'submitted',
            inspectionId: String(inspection._id),
            submittedAt: new Date(),
            submittedBy: user.sub,
            submittedByRole: 'driver',
          },
        },
      },
    );
    await this.auditLog.write({
      companyId: booking.companyId,
      actorId: user.sub,
      action: 'inspection.return.driver-submitted',
      entity: 'booking',
      entityId: String(booking._id),
      after: { inspectionId: String(inspection._id), status: 'submitted' },
    });
    await this.appendEvidence(booking, inspection);
    return inspection;
  }

  async submitCustomer(payload: {
    companyId: string;
    customerId: string;
    dto: InspectionSubmission;
  }) {
    const booking: any = await this.bookings.findOne({
      _id: payload.dto.bookingId,
      companyId: payload.companyId,
      customerId: payload.customerId,
    });
    if (!booking) throw new NotFoundException('Booking not found');
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new ForbiddenException('Completed or cancelled bookings are frozen');
    }
    if (!['kyc', 'pickup', 'return'].includes(payload.dto.type)) {
      throw new BadRequestException('Invalid inspection type');
    }
    const safe = this.customerSafePayload(payload.dto);
    const existingEvidence =
      safe.type === 'kyc'
        ? booking.kycDocuments
        : safe.type === 'pickup'
          ? booking.pickupHandover
          : booking.returnHandover;
    if (existingEvidence?.status === 'approved' || existingEvidence?.status === 'verified') {
      throw new ForbiddenException(
        'This handover is already approved. Customer evidence cannot replace it.',
      );
    }
    const inspection = await this.saveInspection(
      booking,
      safe.type,
      'submitted',
      safe,
      'customer',
      payload.customerId,
    );
    // Customer evidence is additive. It must never erase staff-approved
    // readings, damage lines, signatures or the inspection link.
    if (safe.type === 'kyc') {
      const existing = booking.kycDocuments || {};
      booking.kycDocuments = {
        ...existing,
        ...(safe.checklist || {}),
        ...(safe.media || {}),
        customerEvidence: safe,
        customerSubmittedAt: new Date(),
        customerInspectionId: String(inspection._id),
        // Preserve a staff submission/verification; otherwise mark submitted.
        status: existing.status === 'verified' ? 'verified' : 'submitted',
      };
      booking.markModified?.('kycDocuments');
      await booking.save();
      await this.appendEvidence(booking, inspection);
    } else {
      const field = safe.type === 'pickup' ? 'pickupHandover' : 'returnHandover';
      const existing = booking[field] || {};
      booking[field] = {
        ...existing,
        customerEvidence: safe,
        customerSubmittedAt: new Date(),
        customerInspectionId: String(inspection._id),
        // Only initialise the staff fields when nothing was recorded yet.
        ...(existing.status
          ? {}
          : {
              ...(safe.checklist || {}),
              ...(safe.media || {}),
              ...(safe.signatures || {}),
              odometer: safe.odometer,
              fuelLevel: safe.fuelLevel,
              notes: safe.notes,
              damage: safe.damage || [],
              status: 'submitted',
              inspectionId: String(inspection._id),
              submittedAt: new Date(),
            }),
      };
      booking.markModified?.(field);
      await booking.save();
      await this.appendEvidence(booking, inspection);
    }
    this.events.publish('inspection.submitted', booking.companyId, {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      branchId: booking.branchId,
      customerId: booking.customerId,
      driverId: booking.driverId,
      vehicleId: booking.vehicleId,
      inspectionId: String(inspection._id),
      inspectionType: payload.dto.type,
      summary: `Inspection ${payload.dto.type} submitted for booking ${booking.bookingNumber}`,
    });
    return inspection;
  }

  async approve(user: AuthUser, id: string, overrideReason?: string) {
    const inspection: any = await this.inspections.findById(id);
    if (!inspection) throw new NotFoundException('Inspection not found');
    assertSameCompany(user, inspection.companyId);
    assertResourceBranch(user, inspection.branchId);
    if (inspection.status === 'approved') {
      // Self-healing retry: an earlier approval may have persisted the
      // inspection but failed while applying the booking transition. Re-run
      // the idempotent application instead of returning a wedged record.
      const existingBooking = await this.bookingFor(user, String(inspection.bookingId));
      await this.applyApproved(existingBooking, inspection);
      return inspection;
    }
    if (String(inspection.status) === 'rejected') {
      throw new BadRequestException('This inspection was rejected; submit a new handover record');
    }

    // Maker-checker: the person who submitted cannot silently approve.
    const settings = await this.inspections.db
      .collection('companysettings')
      .findOne({ companyId: inspection.companyId });
    const allowOwnerOverride = settings?.approvals?.selfApproval !== 'never';
    const canOverride = Boolean((user.isTenantAdmin || user.isPlatformSuperAdmin) && allowOwnerOverride);
    const reason = String(overrideReason || '').trim();
    const samePerson = assertIndependentApprover({
      actorId: user.sub,
      requesterId: inspection.submittedById,
      forbiddenMessage: 'A different team member must approve this handover',
      allowOverride: canOverride,
      overrideReason: reason,
      overridePrompt: 'Enter a reason for approving your own handover',
    });

    const booking = await this.bookingFor(user, String(inspection.bookingId));
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new ForbiddenException('Completed or cancelled bookings are frozen');
    }
    // Chunk 6.3: self-drive handovers cannot be approved until the 360
    // inspection and customer e-signature are complete and current.
    this.assertSelfDriveHandoverReady(booking, inspection);
    if (inspection.type === 'return') {
      await this.assertPaymentSettled(booking);
      // Preflight the completion gates (deposit/damage/pending payments)
      // BEFORE persisting the approved inspection so a failed gate never
      // leaves an approved record that the booking has not accepted.
      if (['Ride Started', 'Ride In Progress', 'Driver Arrived'].includes(String(booking.status))) {
        const plain = typeof booking.toObject === 'function' ? booking.toObject() : { ...booking };
        await this.state.assertCompletionGates({
          ...plain,
          returnHandover: { ...(plain.returnHandover || {}), status: 'approved' },
        });
      }
    }
    inspection.status = 'approved';
    inspection.approvedBy = user.sub;
    inspection.approvedAt = new Date();
    if (samePerson && reason) inspection.selfApprovalReason = reason;
    inspection.immutableHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(inspection.toObject()))
      .digest('hex');
    await inspection.save();
    await this.appendEvidence(booking, inspection);
    await this.applyApproved(booking, inspection);
    await this.auditLog.write({
      companyId: inspection.companyId,
      actorId: user.sub,
      action: `inspection.${inspection.type}.approved`,
      entity: 'booking',
      entityId: String(booking._id),
      after: {
        inspectionId: String(inspection._id),
        selfApproved: samePerson,
        ...(samePerson && reason ? { overrideReason: reason } : {}),
      },
    });
    return inspection;
  }

  async reject(user: AuthUser, id: string, reason?: string) {
    const inspection: any = await this.inspections.findById(id);
    if (!inspection) throw new NotFoundException('Inspection not found');
    assertSameCompany(user, inspection.companyId);
    assertResourceBranch(user, inspection.branchId);
    if (inspection.status === 'approved') {
      throw new BadRequestException('This inspection is already approved');
    }
    if (inspection.status === 'rejected') return inspection;
    const note = String(reason || '').trim();
    if (note.length < 5) throw new BadRequestException('Enter a reason for declining this inspection');

    const settings = await this.inspections.db
      .collection('companysettings')
      .findOne({ companyId: inspection.companyId });
    const allowOwnerOverride = settings?.approvals?.selfApproval !== 'never';
    const canOverride = Boolean((user.isTenantAdmin || user.isPlatformSuperAdmin) && allowOwnerOverride);
    assertIndependentApprover({
      actorId: user.sub,
      requesterId: inspection.submittedById,
      forbiddenMessage: 'A different team member must decide this handover',
      allowOverride: canOverride,
      overrideReason: note,
    });

    const booking = await this.bookingFor(user, String(inspection.bookingId));
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new ForbiddenException('Completed or cancelled bookings are frozen');
    }

    inspection.status = 'rejected';
    inspection.rejectedBy = user.sub;
    inspection.rejectedAt = new Date();
    inspection.rejectionReason = note.slice(0, 1000);
    inspection.immutableHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(inspection.toObject()))
      .digest('hex');
    await inspection.save();

    const field =
      inspection.type === 'pickup'
        ? 'pickupHandover'
        : inspection.type === 'return'
          ? 'returnHandover'
          : 'kycDocuments';
    booking[field] = {
      ...(booking[field] || {}),
      status: 'rejected',
      inspectionId: String(inspection._id),
      rejectedAt: inspection.rejectedAt,
      rejectionReason: inspection.rejectionReason,
    };
    booking.markModified?.(field);
    await booking.save();

    await this.auditLog.write({
      companyId: inspection.companyId,
      branchId: inspection.branchId,
      actorId: user.sub,
      action: `inspection.${inspection.type}.rejected`,
      entity: 'booking',
      entityId: String(booking._id),
      after: {
        inspectionId: String(inspection._id),
        reason: inspection.rejectionReason,
      },
    });
    this.events.publish('inspection.rejected', booking.companyId, {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      branchId: booking.branchId,
      customerId: booking.customerId,
      driverId: booking.driverId,
      vehicleId: booking.vehicleId,
      inspectionId: String(inspection._id),
      inspectionType: inspection.type,
      summary: `${inspection.type} handover declined on ${booking.bookingNumber}`,
    });
    return inspection;
  }

  private async applyApproved(booking: any, inspection: any) {
    const actorId = inspection.approvedBy || inspection.submittedById;
    let updated = booking;
    const damageEvidenceLink = inspection.selfDrive?.damageEvidence?.length
      ? { damageEvidence: this.buildBookingDamageEvidence(booking, inspection) }
      : {};
    const selfDriveSummary = inspection.selfDrive
      ? {
          selfDrive: {
            phase: inspection.selfDrive.phase,
            photoSetHash: inspection.selfDrive.photoSetHash,
            photoSetComplete: inspection.selfDrive.photoSetComplete === true,
            checklistComplete: inspection.selfDrive.checklistComplete === true,
            signStatus: inspection.selfDrive.signStatus,
            signComplete: inspection.selfDrive.signComplete === true,
            documentHash: inspection.selfDrive.documentHash,
            signedAt: inspection.selfDrive.signedAt,
            damageCount: Array.isArray(inspection.selfDrive.damageEvidence)
              ? inspection.selfDrive.damageEvidence.length
              : 0,
          },
        }
      : {};

    if (inspection.type === 'kyc') {
      const kyc = {
        ...(booking.kycDocuments || {}),
        ...(inspection.checklist || {}),
        ...(inspection.media || {}),
        status: 'verified',
        verifiedAt: new Date(),
        inspectionId: String(inspection._id),
        verifiedBy: actorId,
      };
      await this.bookings.updateOne(
        { _id: booking._id, companyId: booking.companyId },
        { $set: { kycDocuments: kyc } },
      );
      if (booking.customerId) {
        await this.customers.updateOne(
          { _id: booking.customerId, companyId: booking.companyId },
          { $set: { savedKyc: kyc } },
        );
      }
      updated = { ...booking, kycDocuments: kyc };
    } else if (inspection.type === 'pickup') {
      const pickupMeterType =
        inspection.meterType === 'hours' || inspection.meterType === 'km'
          ? inspection.meterType
          : opsProfile(booking.assetClass).meterType;
      const pickupHandover = {
        ...(booking.pickupHandover || {}),
        ...(inspection.checklist || {}),
        ...(inspection.media || {}),
        ...(inspection.signatures || {}),
        odometer: pickupMeterType === 'hours' ? undefined : inspection.odometer ?? inspection.meterReading,
        meterReading: inspection.meterReading ?? inspection.odometer,
        meterType: pickupMeterType,
        fuelLevel: inspection.fuelLevel,
        notes: inspection.notes,
        status: 'approved',
        inspectionId: String(inspection._id),
        verifiedAt: new Date(),
        verifiedBy: actorId,
        ...selfDriveSummary,
      };
      if (['Confirmed', 'Driver Arrived'].includes(booking.status)) {
        updated = await this.state.transition(booking, 'Ride Started', {
          actorId,
          actorRole: 'STAFF',
          source: 'inspection.pickup_approved',
          patch: { pickupHandover, ...damageEvidenceLink },
        });
      } else {
        await this.bookings.updateOne(
          { _id: booking._id, companyId: booking.companyId },
          { $set: { pickupHandover, ...damageEvidenceLink } },
        );
        updated = { ...booking, pickupHandover, ...damageEvidenceLink };
      }
      await this.advanceVehicleMeter(booking, inspection);
    } else if (inspection.type === 'return') {
      await this.assertPaymentSettled(booking);
      const returnMeterType =
        inspection.meterType === 'hours' || inspection.meterType === 'km'
          ? inspection.meterType
          : opsProfile(booking.assetClass).meterType;
      const returnHandover = {
        ...(booking.returnHandover || {}),
        ...(inspection.checklist || {}),
        ...(inspection.media || {}),
        ...(inspection.signatures || {}),
        odometer: returnMeterType === 'hours' ? undefined : inspection.odometer ?? inspection.meterReading,
        meterReading: inspection.meterReading ?? inspection.odometer,
        meterType: returnMeterType,
        fuelLevel: inspection.fuelLevel,
        notes: inspection.notes,
        damage: inspection.damage || [],
        status: 'approved',
        inspectionId: String(inspection._id),
        verifiedAt: new Date(),
        verifiedBy: actorId,
        ...selfDriveSummary,
      };
      const pickup = booking.pickupHandover || {};
      const usageSettlement = computeUsageSettlement({
        meterType: returnMeterType,
        startReading: pickup.meterReading ?? pickup.odometer ?? null,
        endReading: inspection.meterReading ?? inspection.odometer ?? null,
        usageTerms: booking.pricingSnapshot?.usageTerms,
      });
      const patch: Record<string, any> = {
        returnHandover,
        ...damageEvidenceLink,
        ...(usageSettlement ? { usageSettlement } : {}),
      };
      if (['Ride Started', 'Ride In Progress', 'Driver Arrived'].includes(booking.status)) {
        updated = await this.state.transition(booking, 'Completed', {
          actorId,
          actorRole: 'STAFF',
          source: 'inspection.return_approved',
          patch,
          // A staff-approved return for a trip that never recorded a start is
          // still a valid close, but it is audited via the source above.
          allowInvalidTransition: booking.status === 'Driver Arrived',
        });
        if (usageSettlement) updated = { ...updated, usageSettlement };
      } else {
        await this.bookings.updateOne(
          { _id: booking._id, companyId: booking.companyId },
          { $set: patch },
        );
        updated = { ...booking, ...patch };
      }
      await this.advanceVehicleMeter(booking, inspection);
    }

    this.events.publish('inspection.approved', booking.companyId, {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      branchId: booking.branchId,
      customerId: booking.customerId,
      driverId: booking.driverId,
      vehicleId: booking.vehicleId,
      inspectionId: String(inspection._id),
      inspectionType: inspection.type,
      status: updated.status,
      summary: `Inspection ${inspection.type} approved for ${booking.bookingNumber}`,
    });
    return updated;
  }

  async upsertDamageClaim(
    user: AuthUser,
    id: string,
    dto: { description?: string; amount?: number; lineItems?: any[]; invoiceId?: string },
  ) {
    const inspection: any = await this.inspections.findById(id);
    if (!inspection) throw new NotFoundException('Inspection not found');
    assertSameCompany(user, inspection.companyId);
    assertResourceBranch(user, inspection.branchId);
    inspection.damageClaim = {
      ...(inspection.damageClaim || {}),
      status: 'proposed',
      description: dto.description ?? inspection.damageClaim?.description,
      amount: Number(dto.amount ?? inspection.damageClaim?.amount ?? 0),
      lineItems: dto.lineItems ?? inspection.damageClaim?.lineItems ?? [],
      invoiceId: dto.invoiceId ?? inspection.damageClaim?.invoiceId,
      proposedBy: user.sub,
      proposedAt: new Date(),
    };
    inspection.markModified('damageClaim');
    await inspection.save();
    await this.auditLog.write({
      companyId: inspection.companyId,
      actorId: user.sub,
      action: 'inspection.damage.proposed',
      entity: 'inspection',
      entityId: String(inspection._id),
      after: inspection.damageClaim,
    });
    return inspection.damageClaim;
  }

  async approveDamageClaim(user: AuthUser, id: string) {
    const inspection: any = await this.inspections.findById(id);
    if (!inspection) throw new NotFoundException('Inspection not found');
    assertSameCompany(user, inspection.companyId);
    assertResourceBranch(user, inspection.branchId);
    if (inspection.damageClaim?.status !== 'proposed') {
      throw new BadRequestException('This damage claim is not waiting for approval');
    }
    // Claims auto-proposed from a staff inspection carry the submitter as
    // proposer; legacy rows fall back to submittedById for maker-checker.
    const proposedBy = inspection.damageClaim?.proposedBy || inspection.submittedById;
    assertIndependentApprover({
      actorId: user.sub,
      requesterId: proposedBy,
      forbiddenMessage: 'A different team member must approve this damage claim',
    });
    const booking: any = await this.bookings.findOne({
      _id: inspection.bookingId,
      companyId: inspection.companyId,
    });
    if (!booking) throw new NotFoundException('Booking not found');

    const amount = Math.max(0, Number(inspection.damageClaim?.amount ?? 0));
    if (
      amount > 0 &&
      String(booking.damageCharges?.inspectionId || '') === String(inspection._id)
    ) {
      throw new BadRequestException('This damage claim is already billed');
    }

    const waiver = booking.damageWaiver;
    const waiverActive = Boolean(
      waiver?.acceptedAt &&
      Number(waiver?.coverageLimit || 0) > 0 &&
      Number(waiver?.fee || 0) > 0,
    );
    const alreadyAbsorbed = Math.max(
      0,
      Number(waiver?.usedCoverage || 0),
      Number(booking.damageCharges?.waiverAbsorbed || 0),
    );
    const remainingCoverage = waiverActive
      ? Math.max(0, Number(waiver.coverageLimit) - alreadyAbsorbed)
      : 0;
    const waivedAmount = waiverActive ? Math.min(amount, remainingCoverage) : 0;
    const payableAmount = round2(Math.max(0, amount - waivedAmount));

    inspection.damageClaim = {
      ...inspection.damageClaim,
      status: amount === 0 ? 'approved' : payableAmount === 0 ? 'waived' : 'billed',
      approvedBy: user.sub,
      approvedAt: new Date(),
      billedAt: payableAmount > 0 ? new Date() : undefined,
      waiverApplied: waivedAmount > 0
        ? {
            tier: waiver.tier,
            coverageLimit: waiver.coverageLimit,
            absorbed: waivedAmount,
            remainingCoverage: round2(Math.max(0, remainingCoverage - waivedAmount)),
          }
        : undefined,
      customerPayable: payableAmount,
    };
    inspection.markModified('damageClaim');
    await inspection.save();

    if (waiverActive && waivedAmount > 0) {
      const usedCoverage = round2(alreadyAbsorbed + waivedAmount);
      booking.damageWaiver = {
        ...waiver,
        usedCoverage,
        remainingCoverage: round2(Math.max(0, Number(waiver.coverageLimit) - usedCoverage)),
      };
    }

    if (payableAmount > 0) {
      const snap = booking.pricingSnapshot || {};
      const lineItems = Array.isArray(snap.lineItems) ? [...snap.lineItems] : [];
      lineItems.push({
        label: `Damage recovery — ${String(inspection.damageClaim?.description || 'return inspection').slice(0, 100)}`,
        amount: payableAmount,
        kind: 'damage',
        inspectionId: String(inspection._id),
        taxable: false,
        waiverAbsorbed: waivedAmount || undefined,
      });
      booking.pricingSnapshot = {
        ...snap,
        lineItems,
        total: round2(Number(snap.total || 0) + payableAmount),
        damageTotal: round2(Number(snap.damageTotal || 0) + payableAmount),
      };
      booking.paymentSummary = {
        ...(booking.paymentSummary || {}),
        balance: round2(Number(booking.paymentSummary?.balance || 0) + payableAmount),
        paid: Number(booking.paymentSummary?.paid || 0),
      };
      booking.damageCharges = {
        ...(booking.damageCharges || {}),
        amount: round2(Number(booking.damageCharges?.amount || 0) + payableAmount),
        inspectionId: String(inspection._id),
        status: 'billed',
        billedAt: new Date(),
        lineItems: inspection.damageClaim?.lineItems || [],
        waiverAbsorbed: round2(Number(booking.damageCharges?.waiverAbsorbed || 0) + waivedAmount),
      };
      await booking.save();
    } else if (waivedAmount > 0) {
      booking.damageCharges = {
        ...(booking.damageCharges || {}),
        inspectionId: String(inspection._id),
        status: 'waived',
        waivedAt: new Date(),
        waiverAbsorbed: round2(Number(booking.damageCharges?.waiverAbsorbed || 0) + waivedAmount),
        lineItems: inspection.damageClaim?.lineItems || [],
      };
      await booking.save();
    }

    if (waivedAmount > 0 || payableAmount > 0) {
      this.events.publish(payableAmount > 0 ? 'booking.damage.billed' : 'booking.damage.waived', booking.companyId, {
        bookingId: String(booking._id),
        bookingNumber: booking.bookingNumber,
        branchId: booking.branchId,
        customerId: booking.customerId,
        driverId: booking.driverId,
        vehicleId: booking.vehicleId,
        inspectionId: String(inspection._id),
        amount,
        waivedAmount,
        payableAmount,
        summary:
          payableAmount > 0
            ? `Damage recovery of ₹${payableAmount} billed on ${booking.bookingNumber}`
            : `Damage claim waived on ${booking.bookingNumber}`,
      });
    }

    await this.auditLog.write({
      companyId: inspection.companyId,
      branchId: inspection.branchId,
      actorId: user.sub,
      action: 'inspection.damage.approved',
      entity: 'inspection',
      entityId: String(inspection._id),
      after: inspection.damageClaim,
    });
    return inspection.damageClaim;
  }

  async rejectDamageClaim(user: AuthUser, id: string, reason?: string) {
    const inspection: any = await this.inspections.findById(id);
    if (!inspection) throw new NotFoundException('Inspection not found');
    assertSameCompany(user, inspection.companyId);
    assertResourceBranch(user, inspection.branchId);
    if (inspection.damageClaim?.status !== 'proposed') {
      throw new BadRequestException('This damage claim is not waiting for approval');
    }
    const note = String(reason || '').trim();
    if (note.length < 5) throw new BadRequestException('Enter a reason for declining this claim');
    inspection.damageClaim = {
      ...inspection.damageClaim,
      status: 'rejected',
      rejectedBy: user.sub,
      rejectedAt: new Date(),
      rejectionReason: note.slice(0, 1000),
    };
    inspection.markModified('damageClaim');
    await inspection.save();
    await this.auditLog.write({
      companyId: inspection.companyId,
      branchId: inspection.branchId,
      actorId: user.sub,
      action: 'inspection.damage.rejected',
      entity: 'inspection',
      entityId: String(inspection._id),
      after: { reason: note },
    });
    return inspection.damageClaim;
  }

  async linkDamageInvoice(user: AuthUser, id: string, invoiceId: string) {
    if (!invoiceId) throw new BadRequestException('invoiceId is required');
    const inspection: any = await this.inspections.findById(id);
    if (!inspection) throw new NotFoundException('Inspection not found');
    assertSameCompany(user, inspection.companyId);
    assertResourceBranch(user, inspection.branchId);
    if (!inspection.damageClaim) {
      throw new BadRequestException('This inspection has no damage claim');
    }
    inspection.damageClaim = {
      ...inspection.damageClaim,
      invoiceId,
      invoiceLinkedAt: new Date(),
      invoiceLinkedBy: user.sub,
    };
    if (inspection.damageClaim.status === 'approved') {
      inspection.damageClaim.status = 'billed';
    }
    inspection.markModified('damageClaim');
    await inspection.save();
    await this.auditLog.write({
      companyId: inspection.companyId,
      branchId: inspection.branchId,
      actorId: user.sub,
      action: 'inspection.damage.invoice_linked',
      entity: 'inspection',
      entityId: String(inspection._id),
      after: { invoiceId },
    });
    return inspection.damageClaim;
  }

  async customerInspections(payload: { companyId: string; customerId: string }, bookingId: string) {
    const booking: any = await this.bookings.findOne({
      _id: bookingId,
      companyId: payload.companyId,
      customerId: payload.customerId,
    }).lean();
    if (!booking) throw new NotFoundException('Booking not found');
    return this.inspections
      .find({ companyId: payload.companyId, bookingId: String(booking._id) })
      .sort({ createdAt: -1 })
      .select('-submittedById -approvedBy -immutableHash')
      .lean();
  }

  async disputeDamage(
    payload: { companyId: string; customerId: string },
    id: string,
    reason: string,
  ) {
    if (!reason?.trim()) throw new BadRequestException('A dispute reason is required');
    const inspection: any = await this.inspections.findById(id);
    if (!inspection) throw new NotFoundException('Inspection not found');
    const booking: any = await this.bookings.findOne({
      _id: inspection.bookingId,
      companyId: payload.companyId,
      customerId: payload.customerId,
    }).lean();
    if (!booking) throw new NotFoundException('Inspection not found');
    inspection.damageClaim = {
      ...(inspection.damageClaim || {}),
      status: 'disputed',
      disputedAt: new Date(),
      disputeReason: reason.trim(),
    };
    inspection.dispute = {
      status: 'open',
      reason: reason.trim(),
      raisedBy: payload.customerId,
      raisedAt: new Date(),
    };
    inspection.markModified('damageClaim');
    inspection.markModified('dispute');
    await inspection.save();
    this.events.publish('inspection.damage_disputed', inspection.companyId, {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      branchId: booking.branchId,
      customerId: booking.customerId,
      driverId: booking.driverId,
      vehicleId: booking.vehicleId,
      inspectionId: String(inspection._id),
      reason: reason.trim(),
      summary: `Customer disputed damage claim on ${booking.bookingNumber}`,
    });
    return { success: true, dispute: inspection.dispute };
  }

  async seedDefaultTemplates(user: AuthUser) {
    let created = 0;
    for (const assetClass of Object.keys(DEFAULT_INSPECTION_ITEMS)) {
      const result = await this.seedTemplateForClass(user, assetClass);
      created += result.created;
    }
    return { success: true, created };
  }

  async seedTemplateForClass(user: AuthUser, assetClass: string) {
    const items = DEFAULT_INSPECTION_ITEMS[assetClass];
    if (!items) return { success: true, created: 0 };
    const existing = await this.templates.findOne({ companyId: user.companyId, assetClass, version: 'v1' });
    if (existing) return { success: true, created: 0, templateId: String(existing._id) };
    const template = await this.templates.create({
      companyId: user.companyId,
      name: `${assetClass} handover checklist`,
      assetClass,
      rentalType: 'rental',
      version: 'v1',
      items,
      active: true,
    });
    return { success: true, created: 1, templateId: String(template._id) };
  }

  async listTemplates(user: AuthUser) {
    return this.templates
      .find({ companyId: user.companyId })
      .sort({ active: -1, createdAt: -1 })
      .lean();
  }

  async createTemplate(user: AuthUser, dto: any) {
    if (!dto?.name) throw new BadRequestException('Template name is required');
    return this.templates.create({
      companyId: user.companyId,
      name: dto.name,
      vehicleCategoryId: dto.vehicleCategoryId,
      assetClass: dto.assetClass ? String(dto.assetClass) : undefined,
      rentalType: dto.rentalType || 'rental',
      version: dto.version || 'v1',
      items: Array.isArray(dto.items) ? dto.items : [],
      active: dto.active !== false,
    });
  }

  async updateTemplate(user: AuthUser, id: string, dto: any) {
    const template: any = await this.templates.findOne({ _id: id, companyId: user.companyId });
    if (!template) throw new NotFoundException('Inspection template not found');
    const allowed = ['name', 'vehicleCategoryId', 'assetClass', 'rentalType', 'version', 'items', 'active'];
    for (const key of allowed) if (dto[key] !== undefined) template[key] = dto[key];
    await template.save();
    return template;
  }

  async publishTemplate(user: AuthUser, id: string) {
    const current: any = await this.templates.findOne({ _id: id, companyId: user.companyId });
    if (!current) throw new NotFoundException('Inspection template not found');
    const match = /^v(\d+)$/i.exec(String(current.version || 'v1'));
    const nextVersion = `v${(match ? Number(match[1]) : 1) + 1}`;
    await this.templates.updateMany(
      { companyId: user.companyId, name: current.name, active: true },
      { $set: { active: false } },
    );
    return this.templates.create({
      companyId: user.companyId,
      name: current.name,
      vehicleCategoryId: current.vehicleCategoryId,
      assetClass: current.assetClass,
      rentalType: current.rentalType,
      version: nextVersion,
      items: current.items || [],
      active: true,
    });
  }

  async listForBooking(user: AuthUser, bookingId: string) {
    const booking = await this.bookingFor(user, bookingId);
    return this.inspections
      .find({ companyId: booking.companyId, bookingId: String(booking._id) })
      .sort({ createdAt: -1 })
      .lean();
  }

  /**
   * Additive merge for a handover that is still waiting for approval. This is
   * intentionally limited to extra evidence: readings, checklist answers and
   * notes are never overwritten after submission. The merge is written to the
   * audit trail and the approval state is left untouched.
   */
  async mergeSupplementalEvidence(
    user: AuthUser,
    inspectionId: string,
    dto: {
      photoRefs?: string[];
      videoRef?: string;
      sourceQueueKey?: string;
      fields?: {
        checklist?: Record<string, any>;
        notes?: string;
        odometer?: number;
        fuelLevel?: number;
      };
    },
  ) {
    const inspection: any = await this.inspections.findById(inspectionId);
    if (!inspection) throw new NotFoundException('Inspection not found');
    assertSameCompany(user, inspection.companyId);
    assertResourceBranch(user, inspection.branchId);
    if (inspection.status !== 'submitted') {
      throw new BadRequestException(
        'Supplemental evidence can only be merged while the handover is waiting for approval.',
      );
    }
    if (!['pickup', 'return'].includes(String(inspection.type))) {
      throw new BadRequestException('Supplemental evidence is only supported for handover inspections.');
    }
    const booking: any = await this.bookingFor(user, String(inspection.bookingId));
    if (booking.status === 'Completed' || booking.status === 'Cancelled') {
      throw new ForbiddenException('Completed or cancelled bookings are frozen');
    }

    const normalizeRefs = (values?: string[]) =>
      [...new Set((Array.isArray(values) ? values : []).map((value) => String(value || '').trim()))]
        .filter(Boolean)
        .slice(0, 50);
    const photoRefs = normalizeRefs(dto.photoRefs);
    const videoRef = String(dto.videoRef || '').trim().slice(0, 500) || undefined;

    const existingPhotos = Array.isArray(inspection.checklist?.photoRefs)
      ? inspection.checklist.photoRefs.map(String)
      : [];
    const existingVideo =
      inspection.checklist?.videoRef || inspection.media?.videoRef || booking[
        inspection.type === 'pickup' ? 'pickupHandover' : 'returnHandover'
      ]?.videoRef;
    const addedPhotos = photoRefs.filter((ref) => !existingPhotos.includes(ref));
    const addedVideo = Boolean(videoRef && videoRef !== existingVideo);
    const blank = (value: any) => value === undefined || value === null || value === '';
    const existingChecklist = inspection.checklist || {};
    const nextChecklist: Record<string, any> = { ...existingChecklist };
    const mergedFields: string[] = [];
    const incomingChecklist = dto.fields?.checklist;
    const reservedChecklistKeys = new Set([
      'photoRefs',
      'videoRef',
      'qrVerifiedAt',
      'qrPurpose',
      'scannedAt',
      'status',
      'verifiedAt',
      'verifiedBy',
      'approvedAt',
      'approvedBy',
    ]);
    if (incomingChecklist && typeof incomingChecklist === 'object') {
      for (const [key, raw] of Object.entries(incomingChecklist)) {
        if (reservedChecklistKeys.has(key)) continue;
        const allowed = ['string', 'number', 'boolean'].includes(typeof raw);
        if (!allowed || String(key).length > 100 || String(raw).length > 1000) continue;
        if (blank(existingChecklist[key]) && !blank(raw)) {
          nextChecklist[key] = raw;
          mergedFields.push(`checklist.${key}`);
        }
      }
    }
    const incomingNotes =
      typeof dto.fields?.notes === 'string' ? dto.fields.notes.trim().slice(0, 2000) : '';
    const nextNotes =
      blank(inspection.notes) && incomingNotes ? incomingNotes : inspection.notes;
    if (blank(inspection.notes) && incomingNotes) mergedFields.push('notes');

    const incomingOdometer = Number(dto.fields?.odometer);
    const nextOdometer =
      blank(inspection.odometer) && Number.isFinite(incomingOdometer) && incomingOdometer >= 0
        ? incomingOdometer
        : inspection.odometer;
    if (blank(inspection.odometer) && nextOdometer !== inspection.odometer) {
      mergedFields.push('odometer');
    }

    const incomingFuel = Number(dto.fields?.fuelLevel);
    const nextFuel =
      blank(inspection.fuelLevel) &&
      Number.isFinite(incomingFuel) &&
      incomingFuel >= 0 &&
      incomingFuel <= 100
        ? incomingFuel
        : inspection.fuelLevel;
    if (blank(inspection.fuelLevel) && nextFuel !== inspection.fuelLevel) {
      mergedFields.push('fuelLevel');
    }

    if (!addedPhotos.length && !addedVideo && !mergedFields.length) {
      return { merged: false, addedPhotos: 0, videoMerged: false, fieldsMerged: 0 };
    }

    const mergedAt = new Date();
    const merge = {
      at: mergedAt,
      by: user.sub,
      sourceQueueKey: String(dto.sourceQueueKey || '').slice(0, 200) || undefined,
      photoRefs: addedPhotos,
      videoRef: addedVideo ? videoRef : undefined,
      fields: mergedFields,
    };
    const mergeHash = crypto.createHash('sha256').update(JSON.stringify(merge)).digest('hex');
    const nextPhotos = [...new Set([...existingPhotos, ...addedPhotos])];
    const nextVideo = addedVideo ? videoRef : existingVideo;

    inspection.checklist = {
      ...nextChecklist,
      photoRefs: nextPhotos,
      ...(nextVideo ? { videoRef: nextVideo } : {}),
    };
    inspection.media = {
      ...(inspection.media || {}),
      photoRefs: nextPhotos,
      ...(nextVideo ? { videoRef: nextVideo } : {}),
    };
    inspection.supplementalMerges = [
      ...(inspection.supplementalMerges || []),
      { ...merge, hash: mergeHash },
    ];
    // Guard the write with the submitted status so a concurrent approval can
    // never be overwritten by a late offline merge.
    const updated = await this.inspections.updateOne(
      { _id: inspection._id, companyId: inspection.companyId, status: 'submitted' },
      {
        $set: {
          checklist: inspection.checklist,
          media: inspection.media,
          ...(mergedFields.includes('notes') ? { notes: nextNotes } : {}),
          ...(mergedFields.includes('odometer') ? { odometer: nextOdometer } : {}),
          ...(mergedFields.includes('fuelLevel') ? { fuelLevel: nextFuel } : {}),
        },
        $push: { supplementalMerges: { ...merge, hash: mergeHash } },
      },
    );
    if (!updated.matchedCount) {
      throw new BadRequestException(
        'The handover is no longer waiting for approval. Supplemental evidence was not merged.',
      );
    }

    const field = inspection.type === 'pickup' ? 'pickupHandover' : 'returnHandover';
    booking[field] = {
      ...(booking[field] || {}),
      photos: [...new Set([...(booking[field]?.photos || []), ...addedPhotos])],
      ...(nextVideo ? { videoRef: nextVideo } : {}),
      ...(mergedFields.includes('notes') ? { notes: nextNotes } : {}),
      ...(mergedFields.includes('odometer') ? { odometer: nextOdometer } : {}),
      ...(mergedFields.includes('fuelLevel') ? { fuelLevel: nextFuel } : {}),
      supplementedAt: mergedAt,
    };
    booking.markModified?.(field);
    await booking.save();

    await this.auditLog.write({
      companyId: inspection.companyId,
      actorId: user.sub,
      action: 'inspection.supplemental_evidence.merged',
      entity: 'inspection',
      entityId: String(inspection._id),
      before: { photos: existingPhotos.length, videoRef: existingVideo || null },
      after: {
        photos: nextPhotos.length,
        videoRef: nextVideo || null,
        addedPhotos: addedPhotos.length,
        videoMerged: addedVideo,
        fieldsMerged: mergedFields,
        mergeHash,
        sourceQueueKey: merge.sourceQueueKey,
      },
    });
    this.events.publish('inspection.supplemented', inspection.companyId, {
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      inspectionId: String(inspection._id),
      inspectionType: inspection.type,
      addedPhotos: addedPhotos.length,
      videoMerged: addedVideo,
      fieldsMerged: mergedFields,
      summary: `Supplemental ${inspection.type} evidence merged on ${booking.bookingNumber}`,
    });
    return {
      merged: true,
      inspectionId: String(inspection._id),
      addedPhotos: addedPhotos.length,
      videoMerged: addedVideo,
      fieldsMerged: mergedFields.length,
      totalPhotos: nextPhotos.length,
      mergeHash,
    };
  }

  // ---- Self-drive 360 inspection + e-sign (Chunk 6.3) ----

  async submitSelfDriveInspection(user: AuthUser, dto: SelfDriveInspectionInput) {
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException({
        code: 'SELF_DRIVE_PHASE_INVALID',
        message: 'Self-drive inspection payload is required',
      });
    }
    const booking = await this.bookingFor(user, String(dto.bookingId || '').trim());
    if (!isSelfDriveBooking(booking)) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_NOT_APPLICABLE',
        message: 'Self-drive 360 inspection applies only to self-drive bookings (withDriver=false)',
      });
    }
    const phase = String(dto.phase || '').trim().toLowerCase();
    if (!['pre', 'post'].includes(phase)) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_PHASE_INVALID',
        message: "phase must be 'pre' or 'post'",
      });
    }
    const type = phase === 'pre' ? 'pickup' : 'return';
    const rawPhotoSet =
      dto.photoSet ??
      (dto.media && typeof dto.media === 'object' ? (dto.media as any).photoSet : undefined);
    const submission: InspectionSubmission = {
      bookingId: String(dto.bookingId),
      type,
      templateVersion: dto.templateVersion,
      checklist: dto.checklist || {},
      media: {
        ...(dto.media && typeof dto.media === 'object' && !Array.isArray(dto.media) ? dto.media : {}),
        ...(rawPhotoSet ? { photoSet: rawPhotoSet } : {}),
      },
      photoSet: rawPhotoSet,
      odometer: dto.odometer,
      meterReading: dto.meterReading,
      meterType: 'km',
      meterUnit: 'km',
      fuelLevel: dto.fuelLevel,
      batteryLevel: dto.batteryLevel,
      notes: dto.notes,
      damage: dto.damage,
    };
    return this.submitStaff(user, submission);
  }

  async uploadSelfDrivePhoto(file: Express.Multer.File | undefined, companyId?: string) {
    if (!file?.buffer || !file.buffer.length) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_PHOTO_INVALID',
        message: 'No photo file provided',
      });
    }
    const mime = String(file.mimetype || '').toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_PHOTO_INVALID',
        message: 'Only JPEG, PNG or WebP photos are accepted',
      });
    }
    const size = Number(file.size ?? file.buffer.length);
    if (
      !Number.isFinite(size) ||
      size <= 0 ||
      size > 8 * 1024 * 1024 ||
      file.buffer.length > 8 * 1024 * 1024
    ) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_PHOTO_TOO_LARGE',
        message: 'Photo must be 8 MB or smaller',
      });
    }
    try {
      assertMagicBytes(file.buffer, mime);
    } catch {
      throw new BadRequestException({
        code: 'SELF_DRIVE_PHOTO_INVALID',
        message: 'Photo content does not match its declared image type',
      });
    }
    const imageHash = sha256Hex(file.buffer);
    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    const stored: any = await this.storage.savePrivate(
      file.buffer,
      `self-drive.${ext}`,
      mime,
      'handover',
      7 * 24 * 3600,
      companyId,
    );
    const fileName =
      Array.from(String(file.originalname || `self-drive.${ext}`))
        .filter((char) => {
          const code = char.charCodeAt(0);
          return code > 0x1f && code !== 0x7f && char !== '"';
        })
        .join('')
        .slice(0, 160) || `self-drive.${ext}`;
    return {
      fileRef: stored.fileRef,
      url: stored.url,
      mimeType: mime,
      sizeBytes: file.buffer.length,
      fileName,
      imageHash,
      uploadedAt: new Date().toISOString(),
    };
  }

  async signSelfDriveHandover(
    user: AuthUser,
    id: string,
    dto: SelfDriveSignInput = {},
    meta: { ip?: string; userAgent?: string } = {},
  ) {
    const inspection: any = await this.inspections.findById(id);
    if (!inspection) throw new NotFoundException('Inspection not found');
    assertSameCompany(user, inspection.companyId);
    assertResourceBranch(user, inspection.branchId);
    if (!['pickup', 'return'].includes(String(inspection.type))) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_NOT_APPLICABLE',
        message: 'Self-drive e-sign applies only to pickup or return inspections',
      });
    }
    const booking = await this.bookingFor(user, String(inspection.bookingId));
    if (!isSelfDriveBooking(booking)) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_NOT_APPLICABLE',
        message: 'Self-drive e-sign applies only to self-drive bookings (withDriver=false)',
      });
    }
    if (inspection.status === 'approved') {
      throw new BadRequestException({
        code: 'SELF_DRIVE_ALREADY_APPROVED',
        message: 'Approved handover cannot be signed',
      });
    }
    if (inspection.status === 'rejected') {
      throw new BadRequestException({
        code: 'SELF_DRIVE_INSPECTION_REJECTED',
        message: 'Rejected inspection must be resubmitted before signing',
      });
    }
    const role = String(dto?.role || 'customer').trim().toLowerCase();
    if (!['customer', 'staff'].includes(role)) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_SIGN_ROLE_INVALID',
        message: "role must be 'customer' or 'staff'",
      });
    }
    const signatureDataUrl = String(dto?.signatureDataUrl || '');
    if (!/^data:image\/(png|jpeg|webp);base64,/i.test(signatureDataUrl)) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_SIGNATURE_INVALID',
        message: 'A valid signature image is required',
      });
    }
    if (signatureDataUrl.length > 1_500_000) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_SIGNATURE_TOO_LARGE',
        message: 'Signature image is too large',
      });
    }
    const existingSignatures: Record<string, any> =
      inspection.signatures && typeof inspection.signatures === 'object'
        ? { ...inspection.signatures }
        : {};
    if (existingSignatures[role]?.verified) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_ALREADY_SIGNED',
        message: `${role} signature is already recorded for this inspection`,
      });
    }
    if (
      !inspection.selfDrive ||
      inspection.selfDrive.photoSetComplete !== true ||
      inspection.selfDrive.checklistComplete !== true
    ) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_INSPECTION_REQUIRED',
        message: 'Complete the 360 inspection photo set and checklist before signing',
      });
    }
    if (!this.esign) {
      throw new ServiceUnavailableException({
        code: 'ESIGN_PROVIDER_UNAVAILABLE',
        message: 'E-sign provider is not configured',
      });
    }
    const documentHash = computeSelfDriveDocumentHash(booking, inspection);
    const signedAt = new Date();
    const signatureHash = sha256Hex(signatureDataUrl);
    const signerName =
      String(dto?.signerName || '').trim().slice(0, 120) ||
      (role === 'customer'
        ? String(booking.customerName || 'Customer')
        : String((user as any).name || (user as any).email || 'Staff'));
    const signerId =
      role === 'customer'
        ? String(booking.customerId || 'customer')
        : String((user as any).sub || (user as any).id || 'staff');
    let result: any;
    try {
      result = await this.esign.verify({
        companyId: String(inspection.companyId),
        bookingId: String(booking._id),
        bookingNumber: String(booking.bookingNumber || ''),
        contractNumber: `HANDOVER-${String(booking.bookingNumber || booking._id)}`,
        documentHash,
        signatureDataUrl,
        signer: {
          role: role === 'customer' ? 'customer' : 'staff',
          id: signerId,
          name: signerName,
        },
        signedAt,
        ip: meta.ip,
        userAgent: meta.userAgent,
      });
    } catch (error: any) {
      const response = typeof error?.getResponse === 'function' ? error.getResponse() : undefined;
      try {
        await this.auditLog.write({
          companyId: inspection.companyId,
          branchId: inspection.branchId,
          actorId: user.sub,
          action: 'inspection.selfdrive.sign_failed',
          entity: 'inspection',
          entityId: String(inspection._id),
          after: {
            role,
            code: response && typeof response === 'object' ? (response as any).code ?? null : null,
          },
        });
      } catch {
        /* audit failure must never mask provider failure */
      }
      throw error;
    }
    if (result?.verified !== true || !result?.envelopeId) {
      throw new BadRequestException({
        code: 'SELF_DRIVE_SIGNATURE_UNVERIFIED',
        message: 'E-sign provider did not verify the signature',
      });
    }
    const record = {
      role,
      signerRole: role,
      signerId,
      signerName,
      signatureHash,
      documentHash,
      verified: true,
      provider: result.provider,
      envelopeId: result.envelopeId,
      ...(result.providerEventId ? { providerEventId: result.providerEventId } : {}),
      verificationMethod: result.verificationMethod,
      signedAt: result.signedAt || signedAt.toISOString(),
      certificate: result.certificate || {},
      otpVerified: Boolean(dto?.otpVerified),
      ip: meta.ip,
      userAgent: meta.userAgent,
    };
    const nextSignatures = { ...existingSignatures, [role]: record, documentHash };
    const signComplete = nextSignatures.customer?.verified === true;
    inspection.signatures = nextSignatures;
    inspection.selfDrive = {
      ...(inspection.selfDrive || {}),
      signRequired: ['customer'],
      requiredSigners: ['customer'],
      signStatus: signComplete ? 'signed' : 'pending',
      signComplete,
      documentHash,
      ...(signComplete ? { signedAt: nextSignatures.customer.signedAt } : {}),
    };
    inspection.markModified?.('signatures');
    inspection.markModified?.('selfDrive');
    const hashable =
      typeof inspection.toObject === 'function' ? inspection.toObject() : { ...inspection };
    delete hashable.immutableHash;
    inspection.immutableHash = sha256Hex(canonicalJson(hashable));
    await inspection.save();
    await this.appendEvidence(booking, inspection);
    await this.auditLog.write({
      companyId: inspection.companyId,
      branchId: inspection.branchId,
      actorId: user.sub,
      action: 'inspection.selfdrive.signed',
      entity: 'inspection',
      entityId: String(inspection._id),
      after: {
        role,
        envelopeId: result.envelopeId,
        provider: result.provider,
        documentHash,
        signatureHash,
        signComplete,
      },
    });
    return {
      success: true,
      inspectionId: String(inspection._id),
      type: inspection.type,
      role,
      signatureHash,
      documentHash,
      envelopeId: result.envelopeId,
      provider: result.provider,
      verificationMethod: result.verificationMethod,
      signedAt: record.signedAt,
      signComplete,
      signStatus: inspection.selfDrive.signStatus,
    };
  }

  async getSelfDriveStatus(user: AuthUser, id: string) {
    const inspection: any = await this.inspections.findById(id);
    if (!inspection) throw new NotFoundException('Inspection not found');
    assertSameCompany(user, inspection.companyId);
    assertResourceBranch(user, inspection.branchId);
    const booking = await this.bookingFor(user, String(inspection.bookingId));
    const readiness = evaluateSelfDriveHandoverReadiness(booking, inspection);
    const sd = inspection.selfDrive || null;
    return {
      inspectionId: String(inspection._id),
      bookingId: String(inspection.bookingId),
      type: inspection.type,
      phase:
        sd?.phase ??
        (inspection.type === 'pickup' ? 'pre' : inspection.type === 'return' ? 'post' : null),
      status: inspection.status,
      selfDrive: sd
        ? {
            phase: sd.phase,
            assetClass: sd.assetClass,
            electric: sd.electric === true,
            photoSetHash: sd.photoSetHash,
            photoSetComplete: sd.photoSetComplete === true,
            checklistComplete: sd.checklistComplete === true,
            requiredPhotoSlots: sd.requiredPhotoSlots || [],
            photoCount: Array.isArray(sd.photoSet) ? sd.photoSet.length : 0,
            checks: sd.checks || {},
            damageEvidence: sd.damageEvidence || [],
            signStatus: sd.signStatus || 'pending',
            signComplete: sd.signComplete === true,
            requiredSigners: sd.requiredSigners || ['customer'],
            documentHash: sd.documentHash ?? null,
            signedAt: sd.signedAt ?? null,
          }
        : null,
      signatures: summarizeSelfDriveSignatures(inspection.signatures),
      readiness,
    };
  }

  async uploadVideo(file: Express.Multer.File | undefined, companyId?: string) {
    if (!file) throw new BadRequestException('No video file provided');
    if (!sniffVideoContainer(file.buffer)) {
      throw new BadRequestException('File content is not a supported MP4, WebM or MOV video');
    }
    const ext = (file.originalname.split('.').pop() || 'mp4').toLowerCase();
    return this.storage.savePrivate(file.buffer, `inspection.${ext}`, file.mimetype, 'handover', undefined, companyId);
  }

  async uploadPhoto(file: Express.Multer.File | undefined, companyId?: string) {
    if (!file) throw new BadRequestException('No photo file provided');
    if (!String(file.mimetype || '').startsWith('image/')) {
      throw new BadRequestException('Only image files are accepted');
    }
    if (file.size > 8 * 1024 * 1024) {
      throw new BadRequestException('Photo must be 8 MB or smaller');
    }
    const ext = (file.originalname.split('.').pop() || 'jpg').toLowerCase();
    return this.storage.savePrivate(file.buffer, `inspection-photo.${ext}`, file.mimetype, 'handover', undefined, companyId);
  }
}
