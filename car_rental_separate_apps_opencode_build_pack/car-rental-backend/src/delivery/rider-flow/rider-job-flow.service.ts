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
import { createHash, randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  DELIVERY_OTP_PATTERN,
  DELIVERY_VEHICLE_CLASSES,
  type DeliveryActionAckDto,
  type DeliveryVehicleClass,
} from '../contracts/common.dto';
import type {
  RiderDeliverVerifyDto,
  RiderFailJobDto,
  RiderHandoverOtpResendDto,
  RiderOfferDeclineDto,
  RiderPickupVerifyDto,
  RiderRtoDto,
} from '../contracts/rider.dto';
import type {
  RiderJobActionAckDto,
  RiderJobDetailDto,
  RiderJobHistoryItemDto,
  RiderOfferAcceptResultDto,
  RiderOfferDto,
} from '../contracts/response.dto';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import { buildTrackingRealtimePatch } from '../tracking/delivery-tracking.service';
import { FraudAbuseService } from '../fraud/fraud-abuse.service';
import { DispatchAcceptService } from '../dispatch/dispatch-accept.service';
import { WaveDispatchService } from '../dispatch/wave-dispatch.service';
import {
  DeliveryAssignment,
  DeliveryAssignmentDocument,
  isActiveAssignmentStatus,
} from '../dispatch/schemas/delivery-assignment.schema';
import {
  DeliveryOffer,
  DeliveryOfferDocument,
  OFFER_DECLINE_REASONS,
  type OfferDeclineReason,
} from '../dispatch/schemas/delivery-offer.schema';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { DeliveryStop, DeliveryStopDocument } from '../jobs/schemas/delivery-stop.schema';
import { validateDeliveryJobOtpCode } from '../jobs/delivery-job-otp';
import { HandoverOtpService } from '../otp/handover-otp.service';
import { DeliveryCodService } from '../cod/delivery-cod.service';
import { ProofOfDelivery, ProofOfDeliveryDocument } from '../proof/schemas/proof-of-delivery.schema';
import { ProofMedia, ProofMediaDocument } from '../proof/schemas/proof-media.schema';
import {
  RiderAvailability,
  RiderAvailabilityDocument,
} from '../riders/schemas/rider-availability.schema';
import { DeliveryUsageService } from '../usage/delivery-usage.service';
import type { DeliveryRiderPrincipal } from '../riders/rider-bearer.guard';
import { calculateCancellationFee } from '../policy/delivery-edge-case-policy';
import { DeliveryEdgeCasePolicyService } from '../policy/delivery-policy.service';
import { CombinedAssignmentService } from '../../rides/combined/combined-assignment.service';

export interface RiderFlowOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RiderFlowListOffersOptions extends RiderFlowOptions {}

const ACTIVE_JOB_STATUSES = [
  'rider_assigned',
  'en_route_pickup',
  'arrived_pickup',
  'picked_up',
  'in_transit',
  'arrived_drop',
] as const;
const PRE_PICKUP_STATUSES = ['rider_assigned', 'en_route_pickup', 'arrived_pickup'];
const POST_PICKUP_STATUSES = ['picked_up', 'in_transit', 'arrived_drop'];
const PARCEL_ISSUE_REASONS = new Set(['prohibited_item', 'oversized_item', 'unsafe_condition']);
const FAIL_REASONS = new Set([
  'customer_unreachable',
  'wrong_address',
  'prohibited_item',
  'oversized_item',
  'unsafe_condition',
  'accident',
  'vehicle_breakdown',
  'other',
]);
const RTO_REASONS = new Set([
  'customer_unreachable',
  'customer_refused',
  'wrong_address',
  'payment_failed',
  'other',
]);
const RTO_START_STATUSES = ['picked_up', 'in_transit', 'arrived_drop'];
const RIDER_JOB_OFFER_HINT = 'Ask the customer for the 4-digit pickup OTP at handover';

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function cleanId(value: unknown, label: string): string {
  const id = String(value ?? '').trim();
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

function normalizeNow(value: unknown): Date {
  if (value === undefined || value === null) return new Date();
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new BadRequestException('now must be a valid Date');
  }
  return value;
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function iso(value: unknown): string | undefined {
  const date = asDate(value);
  return date ? date.toISOString() : undefined;
}

function finiteNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    if (value === undefined || value === null || value === '') continue;
    const num = Number(value);
    if (Number.isFinite(num)) return num;
  }
  return undefined;
}

function areaText(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (!raw || typeof raw !== 'object') return fallback;
  const value = raw as Record<string, any>;
  const locality = String(value.locality ?? value.area ?? '').trim();
  const city = String(value.city ?? '').trim();
  const pincode = String(value.pincode ?? '').trim();
  if (locality && city) return `${locality}, ${city}`;
  if (locality) return locality;
  if (city && pincode) return `${city} - ${pincode}`;
  if (city) return city;
  if (pincode) return `PIN ${pincode}`;
  return fallback;
}

function fullAddressText(address: unknown, stop?: any): string | undefined {
  const source = address && typeof address === 'object' ? (address as Record<string, any>) : {};
  const nested =
    source.address && typeof source.address === 'object' ? (source.address as Record<string, any>) : {};
  const stopAddress =
    stop?.address && typeof stop.address === 'object' ? (stop.address as Record<string, any>) : {};
  const line1 = String(
    source.line1 ?? source.addressLine ?? nested.line1 ?? stopAddress.line1 ?? '',
  ).trim();
  const locality = String(
    source.locality ?? source.area ?? nested.locality ?? stopAddress.locality ?? '',
  ).trim();
  const city = String(source.city ?? nested.city ?? stopAddress.city ?? '').trim();
  const pincode = String(
    source.pincode ?? nested.pincode ?? stopAddress.pincode ?? '',
  ).trim();
  const parts = [line1, locality, city, pincode].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : undefined;
}

function resolveGeo(...sources: unknown[]): { lat: number; lng: number } | null {
  for (const raw of sources) {
    if (!raw || typeof raw !== 'object') continue;
    const source = raw as Record<string, any>;
    if (Array.isArray(source.coordinates) && source.coordinates.length >= 2) {
      const lng = Number(source.coordinates[0]);
      const lat = Number(source.coordinates[1]);
      if (
        Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
        Number.isFinite(lng) && lng >= -180 && lng <= 180
      ) {
        return { lat, lng };
      }
    }
    const lat = Number(source.lat);
    const lng = Number(source.lng);
    if (
      Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
      Number.isFinite(lng) && lng >= -180 && lng <= 180
    ) {
      return { lat, lng };
    }
  }
  return null;
}

function normalizeNote(raw: unknown, max = 300): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const note = String(raw).trim();
  if (!note) return undefined;
  if (note.length > max) throw new BadRequestException(`note must be at most ${max} characters`);
  return note;
}

function normalizePhotoIds(
  raw: unknown,
  required = false,
  options: { code?: string; max?: number; label?: string } = {},
): string[] {
  const max = options.max ?? 8;
  const label = options.label ?? 'photoIds';
  if (raw === undefined || raw === null) {
    if (required) {
      throw new BadRequestException({
        code: options.code ?? 'PROOF_PHOTO_REQUIRED',
        message: `At least one ${label} reference is required`,
      });
    }
    return [];
  }
  if (!Array.isArray(raw)) throw new BadRequestException(`${label} must be an array`);
  if (raw.length > max) throw new BadRequestException(`${label} supports at most ${max} references`);
  const out: string[] = [];
  for (const entry of raw) {
    const value = String(entry ?? '').trim();
    if (!value || value.length > 300) {
      throw new BadRequestException(`${label} entries must be 1-300 characters`);
    }
    if (!out.includes(value)) out.push(value);
  }
  if (required && out.length === 0) {
    throw new BadRequestException({
      code: options.code ?? 'PROOF_PHOTO_REQUIRED',
      message: `At least one ${label} reference is required`,
    });
  }
  return out;
}

function validateOptionalGeo(raw: unknown): { lat: number; lng: number } | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('geo must contain lat/lng');
  }
  const lat = Number((raw as any).lat);
  const lng = Number((raw as any).lng);
  if (
    !Number.isFinite(lat) || lat < -90 || lat > 90 ||
    !Number.isFinite(lng) || lng < -180 || lng > 180
  ) {
    throw new BadRequestException('geo must contain valid lat (-90..90) and lng (-180..180)');
  }
  return { lat, lng };
}

function proofPayloadHash(input: Record<string, any>): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        jobId: input.jobId,
        stage: input.stage,
        photoIds: input.photoIds,
        signatureId: input.signatureId ?? null,
        receiverName: input.receiverName ?? null,
        capturedAt: input.capturedAt,
      }),
    )
    .digest('hex');
}

function propertyOf<T = any>(obj: any, key: string): T | undefined {
  return obj && typeof obj === 'object' ? (obj as any)[key] : undefined;
}

function activeAssignmentSnapshot(base: any, overrides: Record<string, any>): Record<string, any> {
  const next: Record<string, any> = {
    ...(base && typeof base === 'object' ? base : {}),
    ...overrides,
  };
  delete next.leaseToken;
  delete next.leaseIssuedAt;
  delete next.leaseExpiresAt;
  delete next.leaseRevokedAt;
  delete next.leaseRevokedBy;
  delete next.leaseRevokeReason;
  return next;
}

/**
 * Rider job flow (Chunk 5.8): offer card/list, accept/decline, active job
 * detail, pickup/drop OTP + photo proof, fail and RTO hooks.
 *
 * All routes are rider-bearer scoped to the authenticated rider/company. Offer
 * payloads expose only the sanitized area/km/fare/earnings card; full address,
 * contact and lease are only returned after acceptance.
 */
@Injectable()
export class RiderJobFlowService {
  private readonly logger = new Logger(RiderJobFlowService.name);
  private readonly otp: HandoverOtpService;

  constructor(
    @InjectModel(DeliveryOffer.name) private readonly offers: Model<DeliveryOfferDocument>,
    @InjectModel(DeliveryJob.name) private readonly jobsModel: Model<DeliveryJobDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    @InjectModel(DeliveryStop.name) private readonly stops: Model<DeliveryStopDocument>,
    @InjectModel(ProofOfDelivery.name)
    private readonly proofs: Model<ProofOfDeliveryDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    private readonly accept: DispatchAcceptService,
    private readonly wave: WaveDispatchService,
    private readonly jobsState: DeliveryJobStateMachineService,
    private readonly usage: DeliveryUsageService,
    private readonly realtime: DeliveryRealtimeGateway,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() handoverOtp?: HandoverOtpService,
    @Optional() @InjectModel(ProofMedia.name) private readonly proofMediaModel?: Model<ProofMediaDocument>,
    @Optional() private readonly cod?: DeliveryCodService,
    @Optional() private readonly policy?: DeliveryEdgeCasePolicyService,
    @Optional() private readonly fraud?: FraudAbuseService,
    @Optional() private readonly combined?: CombinedAssignmentService,
  ) {
    this.otp =
      handoverOtp ??
      new HandoverOtpService(
        this.jobsModel as any,
        {
          otp: {
            sendOtp: async () => {
              throw new ServiceUnavailableException({
                code: 'OTP_PROVIDER_UNAVAILABLE',
                message: 'OTP delivery provider is not configured',
              });
            },
          },
        } as any,
        this.audit,
      );
  }

  private scope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) throw new ForbiddenException('Rider identity is required');
    return { companyId, riderId };
  }

  private now(options: RiderFlowOptions = {}): Date {
    return normalizeNow(options.now);
  }

  private env(options: RiderFlowOptions = {}): NodeJS.ProcessEnv {
    return options.env ?? process.env;
  }

  private async findLean(model: any, filter: Record<string, any>): Promise<any> {
    let query: any = model.findOne(filter);
    if (query && typeof query.lean === 'function') query = query.lean();
    return await query;
  }

  private async findMany(
    model: any,
    filter: Record<string, any>,
    sort?: Record<string, 1 | -1>,
  ): Promise<any[]> {
    let query: any = model.find(filter);
    if (sort && typeof query.sort === 'function') query = query.sort(sort);
    if (query && typeof query.lean === 'function') query = query.lean();
    const rows = await query;
    return Array.isArray(rows) ? rows : [];
  }

  private async writeAudit(entry: {
    companyId: string;
    actorId?: string;
    action: string;
    entity: string;
    entityId: string;
    before?: Record<string, any>;
    after: Record<string, any>;
  }): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch (error: any) {
      this.logger.warn(`rider flow audit write failed: ${error?.message || error}`);
    }
  }

  private async safePublish(fn: () => Promise<any>): Promise<void> {
    try {
      await fn();
    } catch (error: any) {
      this.logger.warn(`rider flow realtime publish failed: ${error?.message || error}`);
    }
  }

  private async publishOfferClosed(
    riderId: string,
    offerId: string,
    jobId: string,
    reason: string,
    now: Date,
  ): Promise<void> {
    await this.safePublish(() =>
      this.realtime.publishToRider(riderId, 'job:offer_closed', {
        offerId,
        jobId,
        reason,
        ts: now.toISOString(),
      }),
    );
  }

  private async publishJobState(
    jobId: string,
    prevState: string,
    nextState: string,
    job: any,
    now: Date,
    note?: string,
    extra: Record<string, any> = {},
  ): Promise<void> {
    const sequence = Number(job?.eventSequence ?? 0) || undefined;
    const tracking = buildTrackingRealtimePatch(
      { ...(job && typeof job === 'object' ? job : {}), status: nextState },
      now,
    );
    await this.safePublish(() =>
      this.realtime.publishToJob(jobId, 'job:state_changed', {
        jobId,
        prevState,
        nextState,
        status: nextState,
        otpRequired: nextState === 'arrived_pickup' || nextState === 'arrived_drop',
        ...(note ? { note } : {}),
        ...(sequence ? { seq: sequence } : {}),
        version: Number(job?.version ?? 0),
        ts: now.toISOString(),
        tracking,
        ...(tracking.rider ? { rider: tracking.rider } : {}),
        ...extra,
      }),
    );
  }

  private offerDto(offer: any): RiderOfferDto {
    const snapshot =
      offer?.offerSnapshot && typeof offer.offerSnapshot === 'object' ? offer.offerSnapshot : {};
    const distanceKm = finiteNumber(snapshot.roadKm, snapshot.distanceKm) ?? 0;
    const fare = finiteNumber(snapshot.fare) ?? 0;
    const earnings = finiteNumber(snapshot.earnings) ?? 0;
    const weightKg = finiteNumber(snapshot.weightKg) ?? 0;
    const dto: RiderOfferDto = {
      offerId: String(offer.offerId),
      jobId: String(offer.jobId),
      pickupArea: areaText(snapshot.pickupArea, 'Pickup area unavailable'),
      dropArea: areaText(snapshot.dropArea, 'Drop area unavailable'),
      distanceKm,
      fare,
      earnings,
      weightKg,
      itemType: String(snapshot.itemCategory ?? 'parcel'),
      paymentMode: snapshot.paymentMode === 'cod' ? 'cod' : 'prepaid',
      expiresAt: iso(offer.expiresAt) ?? new Date(0).toISOString(),
      ...(snapshot.vehicleClass ? { vehicleClass: String(snapshot.vehicleClass) } : {}),
      ...(finiteNumber(snapshot.durationMin) !== undefined
        ? { durationMin: finiteNumber(snapshot.durationMin) }
        : {}),
      ...(typeof snapshot.roadDistanceApproximate === 'boolean'
        ? { roadDistanceApproximate: snapshot.roadDistanceApproximate }
        : {}),
      ...(snapshot.pickupZoneId ? { pickupZoneId: String(snapshot.pickupZoneId) } : {}),
      ...(snapshot.dropZoneId ? { dropZoneId: String(snapshot.dropZoneId) } : {}),
    };
    return dto;
  }

  private jobDetailDto(job: any, assignment: any | null): RiderJobDetailDto {
    const pricing = job.pricingSnapshot && typeof job.pricingSnapshot === 'object' ? job.pricingSnapshot : {};
    const parcel = job.parcel && typeof job.parcel === 'object' ? job.parcel : {};
    const payment = job.payment && typeof job.payment === 'object' ? job.payment : {};
    const schedule = job.schedule && typeof job.schedule === 'object' ? job.schedule : {};
    const stops = Array.isArray(job.stops) ? job.stops : [];
    const pickupStop = stops.find((stop: any) => String(stop?.type) === 'pickup');
    const dropStop = stops.find((stop: any) => String(stop?.type) === 'drop');
    const pickupGeo =
      resolveGeo(job.pickup?.geo, job.pickup?.geoJson, job.pickup, pickupStop?.geo, pickupStop?.address)
      ?? null;
    const dropGeo =
      resolveGeo(job.drop?.geo, job.drop?.geoJson, job.drop, dropStop?.geo, dropStop?.address)
      ?? null;
    const pickupProof =
      job.proofOfPickup && typeof job.proofOfPickup === 'object' ? job.proofOfPickup : {};
    const dropProof = job.proofOfDrop && typeof job.proofOfDrop === 'object' ? job.proofOfDrop : {};
    const pickupPhotos = Array.isArray(pickupProof.photos)
      ? pickupProof.photos.map(String)
      : Array.isArray(pickupProof.photoIds)
        ? pickupProof.photoIds.map(String)
        : [];
    const dropPhotos = Array.isArray(dropProof.photos)
      ? dropProof.photos.map(String)
      : Array.isArray(dropProof.photoIds)
        ? dropProof.photoIds.map(String)
        : [];
    const assignmentSource =
      assignment && typeof assignment === 'object'
        ? assignment
        : job.assignment && typeof job.assignment === 'object'
          ? job.assignment
          : {};
    const activeAssignment =
      assignmentSource.isActive === true ||
      (assignmentSource.isActive !== false &&
        isActiveAssignmentStatus(String(assignmentSource.status ?? '')));
    const leaseExpiresAt = iso(assignmentSource.leaseExpiresAt ?? job.assignment?.leaseExpiresAt);
    const leaseToken =
      activeAssignment && !assignmentSource.leaseRevokedAt
        ? String(assignmentSource.leaseToken ?? job.assignment?.leaseToken ?? '') || undefined
        : undefined;
    const vehicleClass = String(job.vehicleClass ?? '2W');
    const pickupConsumed = Boolean(job.pickupOtpConsumedAt);
    const dropConsumed = Boolean(job.dropOtpConsumedAt);
    const pickupHash = pickupConsumed
      ? ''
      : String(job.pickupOtpHash ?? pickupStop?.otpHash ?? '').trim();
    const dropHash = dropConsumed
      ? ''
      : String(job.dropOtpHash ?? dropStop?.otpHash ?? '').trim();
    const insurance =
      pricing.insurance && typeof pricing.insurance === 'object' ? pricing.insurance : null;
    const total = finiteNumber(pricing.total, payment.amount);
    const earnings = finiteNumber(
      pricing.payoutPreview,
      pricing.riderPayoutPreview,
      pricing.riderEarnings,
      job.riderEarnings,
    );
    const declaredValue = finiteNumber(parcel.declaredValue);
    const dto: RiderJobDetailDto = {
      jobId: String(job.jobId),
      jobNumber: String(job.jobNumber ?? job.jobId),
      status: String(job.status ?? 'booked'),
      ...(assignmentSource.assignmentId ?? job.assignment?.assignmentId
        ? { assignmentId: String(assignmentSource.assignmentId ?? job.assignment?.assignmentId) }
        : {}),
      ...(leaseToken ? { leaseToken } : {}),
      vehicleClass: (DELIVERY_VEHICLE_CLASSES as readonly string[]).includes(vehicleClass)
        ? (vehicleClass as DeliveryVehicleClass)
        : ('2W' as DeliveryVehicleClass),
      distanceKm: finiteNumber(pricing.distanceKm, pricing.roadDistanceKm) ?? 0,
      ...(fullAddressText(job.pickup, pickupStop)
        ? { pickupAddress: fullAddressText(job.pickup, pickupStop) }
        : {}),
      ...(fullAddressText(job.drop, dropStop) ? { dropAddress: fullAddressText(job.drop, dropStop) } : {}),
      ...(pickupHash ? { pickupOtpHint: RIDER_JOB_OFFER_HINT } : {}),
      ...(earnings !== undefined ? { earnings } : {}),
      ...(iso(schedule.pickupSlotAt ?? job.pickupSlotAt)
        ? { scheduledAt: iso(schedule.pickupSlotAt ?? job.pickupSlotAt) }
        : {}),
      ...(parcel.category ? { itemCategory: String(parcel.category) } : {}),
      ...(finiteNumber(parcel.weightKg) !== undefined ? { weightKg: finiteNumber(parcel.weightKg) } : {}),
      paymentMode: String(payment.mode ?? 'prepaid'),
      ...(job.codCollectionStatus ? { codCollectionStatus: String(job.codCollectionStatus) } : {}),
      ...(pickupGeo ? { pickupLat: pickupGeo.lat, pickupLng: pickupGeo.lng } : {}),
      ...(dropGeo ? { dropLat: dropGeo.lat, dropLng: dropGeo.lng } : {}),
      ...(propertyOf(job.pickup, 'contactName') ?? pickupStop?.contact?.name
        ? {
            pickupContactName: String(
              propertyOf(job.pickup, 'contactName') ?? pickupStop?.contact?.name,
            ),
          }
        : {}),
      ...(propertyOf(job.pickup, 'contactPhone') ?? pickupStop?.contact?.phone
        ? {
            pickupContactPhone: String(
              propertyOf(job.pickup, 'contactPhone') ?? pickupStop?.contact?.phone,
            ),
          }
        : {}),
      ...(propertyOf(job.drop, 'contactName') ?? dropStop?.contact?.name
        ? {
            dropContactName: String(
              propertyOf(job.drop, 'contactName') ?? dropStop?.contact?.name,
            ),
          }
        : {}),
      ...(propertyOf(job.drop, 'contactPhone') ?? dropStop?.contact?.phone
        ? {
            dropContactPhone: String(
              propertyOf(job.drop, 'contactPhone') ?? dropStop?.contact?.phone,
            ),
          }
        : {}),
      ...(parcel.description ? { itemDescription: String(parcel.description) } : {}),
      ...(typeof parcel.fragile === 'boolean' ? { fragile: parcel.fragile } : {}),
      ...(typeof parcel.coldChain === 'boolean' ? { coldChain: parcel.coldChain } : {}),
      ...(typeof parcel.loadingHelp === 'boolean' ? { loadingHelp: parcel.loadingHelp } : {}),
      ...(declaredValue !== undefined ? { declaredValue } : {}),
      ...(insurance ? { insuranceActive: insurance.active === true } : {}),
      ...(insurance?.disclosure ? { insuranceDisclosure: String(insurance.disclosure) } : {}),
      ...(total !== undefined ? { total } : {}),
      ...(payment.disclosure ? { paymentDisclosure: String(payment.disclosure) } : {}),
      ...(leaseExpiresAt ? { leaseExpiresAt } : {}),
      ...(assignmentSource.status ? { assignmentStatus: String(assignmentSource.status) } : {}),
      pickupOtpRequired: Boolean(pickupHash),
      dropOtpRequired: Boolean(dropHash),
      ...(iso(pickupProof.verifiedAt ?? pickupProof.capturedAt)
        ? { pickupVerifiedAt: iso(pickupProof.verifiedAt ?? pickupProof.capturedAt) }
        : {}),
      ...(iso(dropProof.verifiedAt ?? dropProof.capturedAt)
        ? { dropVerifiedAt: iso(dropProof.verifiedAt ?? dropProof.capturedAt) }
        : {}),
      ...(pickupPhotos.length ? { pickupPhotos } : {}),
      ...(dropPhotos.length ? { dropPhotos } : {}),
      ...(job.combined && typeof job.combined === 'object'
        ? { combined: { ...job.combined } }
        : {}),
    };
    return dto;
  }

  async listOffers(
    actor: DeliveryRiderPrincipal,
    options: RiderFlowListOffersOptions = {},
  ): Promise<RiderOfferDto[]> {
    const { companyId, riderId } = this.scope(actor);
    const now = this.now(options);
    const rows = await this.findMany(
      this.offers,
      { companyId, riderId, status: 'sent' },
      { expiresAt: 1 },
    );
    const active: any[] = [];
    for (const row of rows) {
      const offer = plain(row);
      const expiresAt = asDate(offer.expiresAt);
      if (!expiresAt || expiresAt.getTime() <= now.getTime()) {
        const expiredRaw = await this.offers.findOneAndUpdate(
          {
            companyId,
            offerId: String(offer.offerId),
            riderId,
            status: 'sent',
            expiresAt: { $lte: now },
          },
          { $set: { status: 'expired', expiredAt: now }, $inc: { version: 1 } },
          { new: true },
        );
        if (expiredRaw) {
          const expired = plain(expiredRaw);
          await this.writeAudit({
            companyId,
            actorId: riderId,
            action: 'delivery.offer.expired',
            entity: 'delivery.offer',
            entityId: String(offer.offerId),
            before: { status: 'sent' },
            after: {
              status: 'expired',
              jobId: offer.jobId,
              riderId,
              wave: offer.wave,
              expiresAt: expiresAt ? expiresAt.toISOString() : null,
            },
          });
          await this.publishOfferClosed(
            riderId,
            String(offer.offerId),
            String(offer.jobId),
            'expired',
            now,
          );
        }
        continue;
      }
      active.push(offer);
    }
    return active.map((offer) => this.offerDto(offer));
  }

  async acceptOffer(
    actor: DeliveryRiderPrincipal,
    offerIdInput: string,
    options: RiderFlowOptions = {},
  ): Promise<RiderOfferAcceptResultDto> {
    const { companyId, riderId } = this.scope(actor);
    const offerId = cleanId(offerIdInput, 'offerId');
    const now = this.now(options);
    const env = this.env(options);
    const result = await this.accept.acceptOffer({
      companyId,
      offerId,
      riderId,
      now,
      env,
      ...(actor.deviceId ? { deviceId: actor.deviceId } : {}),
    });

    let job = result.job;
    let navigated = false;
    if (String(job?.status) === 'rider_assigned') {
      try {
        job = await this.jobsState.transitionJob({
          jobId: String(result.offer.jobId),
          companyId,
          from: 'rider_assigned',
          to: 'en_route_pickup',
          actor: { type: 'rider', id: riderId },
          leaseToken: result.lease.token,
          reason: 'rider_en_route_pickup',
          note: 'Rider accepted offer and started towards pickup',
          payload: {
            offerId,
            assignmentId: String(result.assignment.assignmentId),
            stage: 'pickup',
          },
          now,
        });
        navigated = true;
      } catch (error) {
        const fresh = plain(
          await this.findLean(this.jobsModel, {
            companyId,
            jobId: String(result.offer.jobId),
          }),
        );
        if (fresh && String(fresh.status) !== 'rider_assigned') job = fresh;
        else throw error;
      }
    }

    if (!result.replayed) {
      await this.publishOfferClosed(riderId, offerId, String(result.offer.jobId), 'accepted', now);
      if (navigated) {
        // Publish the assignment step first so customer tracking timelines and
        // rider cards update live in order (rider_assigned -> en_route_pickup)
        // instead of skipping straight to en-route on reload-only reads.
        await this.publishJobState(
          String(result.offer.jobId),
          'searching_rider',
          'rider_assigned',
          result.job,
          now,
          'Rider accepted dispatch offer',
          { assignmentId: String(result.assignment.assignmentId) },
        );
        await this.publishJobState(
          String(result.offer.jobId),
          'rider_assigned',
          'en_route_pickup',
          job,
          now,
          'Rider accepted offer and started towards pickup',
          { assignmentId: String(result.assignment.assignmentId) },
        );
      }
    }

    return {
      assignmentId: String(result.assignment.assignmentId),
      jobId: String(result.offer.jobId),
      leaseToken: result.lease.token,
      leaseExpiresAt: result.lease.expiresAt,
      status: String(job?.status ?? 'rider_assigned'),
      pickupOtpHint: RIDER_JOB_OFFER_HINT,
    };
  }

  async declineOffer(
    actor: DeliveryRiderPrincipal,
    offerIdInput: string,
    dto: RiderOfferDeclineDto,
    options: RiderFlowOptions = {},
  ): Promise<DeliveryActionAckDto> {
    const { companyId, riderId } = this.scope(actor);
    const offerId = cleanId(offerIdInput, 'offerId');
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Decline payload is required');
    const reason = String(dto.reason ?? '').trim() as OfferDeclineReason;
    if (!(OFFER_DECLINE_REASONS as readonly string[]).includes(reason)) {
      throw new BadRequestException(`reason must be one of ${OFFER_DECLINE_REASONS.join(', ')}`);
    }
    const note = normalizeNote(dto.note, 300);
    const now = this.now(options);
    const env = this.env(options);
    const result = await this.wave.declineOffer({
      companyId,
      offerId,
      riderId,
      reason,
      ...(note ? { note } : {}),
      now,
      env,
      autoRedispatch: true,
      actor: { type: 'rider', id: riderId },
    });
    await this.publishOfferClosed(
      riderId,
      offerId,
      String(result.offer?.jobId ?? ''),
      'declined',
      now,
    );
    return {
      ok: true,
      id: offerId,
      status: 'declined',
      message: `Offer declined (${reason})`,
    };
  }

  private async requireJob(companyId: string, jobIdInput: string): Promise<any> {
    const jobId = cleanId(jobIdInput, 'jobId');
    const job = plain(await this.findLean(this.jobsModel, { companyId, jobId }));
    if (!job) {
      throw new NotFoundException({
        code: 'JOB_NOT_FOUND',
        message: 'Delivery job not found',
        jobId,
      });
    }
    return job;
  }

  private async assertDeviceBinding(
    actor: DeliveryRiderPrincipal,
    job: any,
    assignment: any,
    action: string,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<void> {
    const expected = String(assignment?.deviceId ?? job?.assignment?.deviceId ?? '').trim();
    const actual = String(actor?.deviceId ?? '').trim();
    if (!expected || !actual || expected === actual) return;
    const jobId = String(job?.jobId ?? '');
    if (this.fraud) {
      try {
        await this.fraud.recordDeviceChange({
          companyId: String(actor.companyId),
          riderId: String(actor.riderId),
          jobId,
          action,
          deviceId: actual,
          expectedDeviceId: expected,
          now,
          env,
          actorId: String(actor.riderId),
        });
      } catch (error: any) {
        this.logger.warn(`fraud device change record failed: ${error?.message || error}`);
      }
    }
    throw new ForbiddenException({
      code: 'DEVICE_CHANGED_MID_JOB',
      message: 'Job actions must come from the device that accepted the offer',
      statusCode: 403,
      jobId,
    });
  }

  private async requireActiveAssignment(
    companyId: string,
    jobId: string,
    riderId: string,
  ): Promise<any> {
    const assignment = plain(
      await this.findLean(this.assignments, { companyId, jobId, riderId, isActive: true }),
    );
    if (!assignment) {
      throw new ForbiddenException({
        code: 'ASSIGNMENT_NOT_ACTIVE',
        message: 'Rider is not actively assigned to this job',
        jobId,
      });
    }
    return assignment;
  }

  private async assertAssignmentLease(
    companyId: string,
    job: any,
    assignment: any,
    now: Date,
  ): Promise<void> {
    const jobId = String(job.jobId);
    const riderId = String(assignment.riderId);
    const leaseToken = String(
      assignment.leaseToken ?? job.assignment?.leaseToken ?? '',
    ).trim();
    if (!leaseToken) {
      throw new ConflictException({
        code: 'ASSIGNMENT_LEASE_INVALID',
        message: 'Delivery assignment lease is missing',
        jobId,
      });
    }
    await this.accept.assertAssignmentLease({
      companyId,
      assignmentId: String(assignment.assignmentId),
      jobId,
      riderId,
      leaseToken,
      now,
    });
  }

  async getActiveJob(
    actor: DeliveryRiderPrincipal,
    options: RiderFlowOptions = {},
  ): Promise<RiderJobDetailDto> {
    void options;
    const { companyId, riderId } = this.scope(actor);
    const assignment = plain(
      await this.findLean(this.assignments, { companyId, riderId, isActive: true }),
    );
    if (!assignment) {
      throw new NotFoundException({
        code: 'NO_ACTIVE_JOB',
        message: 'No active delivery job',
      });
    }
    const job = await this.requireJob(companyId, String(assignment.jobId));
    return this.jobDetailDto(job, assignment);
  }

  /**
   * Paginated job history for the captain app (newest first). Scoped to jobs
   * assigned to the authenticated rider, including jobs where the assignment
   * snapshot on the job was cleared after a pre-pickup failure.
   */
  async listJobHistory(
    actor: DeliveryRiderPrincipal,
    query: { page?: number | string; limit?: number | string } = {},
  ): Promise<RiderJobHistoryItemDto[]> {
    const { companyId, riderId } = this.scope(actor);
    const page = Math.max(1, Math.floor(Number(query?.page) || 1));
    const limit = Math.min(50, Math.max(1, Math.floor(Number(query?.limit) || 20)));
    const assignments = await this.findMany(
      this.assignments,
      { companyId, riderId },
      { updatedAt: -1 },
    );
    const jobIds = [
      ...new Set(
        assignments
          .map((row) => String(row?.jobId ?? '').trim())
          .filter((id) => id.length > 0),
      ),
    ];
    const clauses: Record<string, any>[] = [{ 'assignment.riderId': riderId }];
    if (jobIds.length > 0) clauses.push({ jobId: { $in: jobIds } });
    const rows = await this.findMany(
      this.jobsModel,
      { companyId, $or: clauses },
      { updatedAt: -1 },
    );
    const terminalStatuses = new Set([
      'delivered',
      'rto_completed',
      'failed',
      'cancelled_by_rider',
      'cancelled_by_customer',
    ]);
    return rows.slice((page - 1) * limit, page * limit).map((job) => {
      const pricing =
        job.pricingSnapshot && typeof job.pricingSnapshot === 'object' ? job.pricingSnapshot : {};
      const parcel = job.parcel && typeof job.parcel === 'object' ? job.parcel : {};
      const payout = finiteNumber(
        pricing.payoutPreview,
        pricing.riderPayoutPreview,
        pricing.riderEarnings,
        job.riderEarnings,
      );
      const packageSize =
        String(parcel.sizeClass ?? parcel.packageSize ?? parcel.category ?? '').trim() || undefined;
      const timeline = Array.isArray(job.timeline) ? job.timeline : [];
      const terminalEntry = [...timeline]
        .reverse()
        .find((entry: any) => terminalStatuses.has(String(entry?.status ?? '')));
      const status = String(job.status ?? 'booked');
      const completedAt =
        iso(terminalEntry?.at) ??
        (terminalStatuses.has(status) ? iso(job.updatedAt ?? job.createdAt) : undefined);
      return {
        jobId: String(job.jobId),
        status,
        ...(packageSize ? { packageSize } : {}),
        ...(payout !== undefined ? { payoutPaise: Math.round(payout) } : {}),
        ...(completedAt ? { completedAt } : {}),
      };
    });
  }

  async getJob(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    options: RiderFlowOptions = {},
  ): Promise<RiderJobDetailDto> {
    const { companyId, riderId } = this.scope(actor);
    const jobId = cleanId(jobIdInput, 'jobId');
    const job = await this.requireJob(companyId, jobId);
    const assignment =
      plain(await this.findLean(this.assignments, { companyId, jobId, riderId })) ??
      (String(job.assignment?.riderId ?? '') === riderId ? job.assignment : null);
    if (!assignment && String(job.assignment?.riderId ?? '') !== riderId) {
      throw new NotFoundException({
        code: 'JOB_NOT_FOUND',
        message: 'Delivery job not found',
        jobId,
      });
    }
    return this.jobDetailDto(job, assignment);
  }

  private async verifyHandoverOtp(args: {
    stage: 'pickup' | 'drop';
    job: any;
    companyId: string;
    jobId: string;
    otp: string;
    now: Date;
    env: NodeJS.ProcessEnv;
  }): Promise<void> {
    // Chunk 6.1: verify + single-use consume via the shared HandoverOtpService
    // (hash, TTL, attempt lockout, exactly-once consumption, no raw OTP logs).
    await this.otp.verifyAndConsume({
      companyId: args.companyId,
      jobId: args.jobId,
      stage: args.stage,
      otp: args.otp,
      now: args.now,
      env: args.env,
    });
  }

  async resendHandoverOtp(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    dto: RiderHandoverOtpResendDto,
    options: RiderFlowOptions = {},
  ): Promise<DeliveryActionAckDto> {
    return this.otp.resendHandoverOtp(actor, jobIdInput, dto, options);
  }

  private async createProofRecord(args: {
    companyId: string;
    jobId: string;
    riderId: string;
    stage: 'pickup' | 'drop' | 'rto';
    photoIds: string[];
    otpVerified: boolean;
    capturedAt: Date;
    signatureId?: string;
    receiverName?: string;
    note?: string;
    geo?: { lat: number; lng: number };
    stopId?: string;
  }): Promise<any | null> {
    const proofId = `prf_${args.stage}_${args.jobId}_${args.capturedAt
      .getTime()
      .toString(36)}_${randomBytes(3).toString('hex')}`;
    const record: Record<string, any> = {
      proofId,
      companyId: args.companyId,
      jobId: args.jobId,
      ...(args.stopId ? { stopId: args.stopId } : {}),
      stage: args.stage,
      otpVerified: args.otpVerified,
      photos: [...args.photoIds],
      photoIds: [...args.photoIds],
      ...(args.signatureId ? { signatureId: args.signatureId } : {}),
      ...(args.receiverName ? { receiverName: args.receiverName } : {}),
      ...(args.note ? { note: args.note } : {}),
      ...(args.geo ? { geo: args.geo } : {}),
      capturedAt: args.capturedAt,
      capturedBy: args.riderId,
      capturedByRole: 'rider',
      watermark: {
        at: args.capturedAt.toISOString(),
        by: args.riderId,
        source: 'rider_handover_api',
      },
      hash: proofPayloadHash({
        jobId: args.jobId,
        stage: args.stage,
        photoIds: args.photoIds,
        signatureId: args.signatureId,
        receiverName: args.receiverName,
        capturedAt: args.capturedAt.toISOString(),
      }),
    };
    const refs = [
      ...args.photoIds.map(String),
      ...(args.signatureId ? [String(args.signatureId)] : []),
    ]
      .map((entry) => entry.trim())
      .filter(Boolean);
    try {
      // Resolve the uploaded media hash (Chunk 6.2) before the proof row is
      // written so `proofofdelivery.imageHash` references the actual uploaded
      // bytes. Legacy reference-only flows simply find no matching media row
      // and keep the old payload shape.
      let linkedImageHash: string | undefined;
      if (this.proofMediaModel && refs.length) {
        try {
          const rows: any[] = (await (this.proofMediaModel as any)
            .find({
              companyId: args.companyId,
              jobId: args.jobId,
              stage: args.stage,
              mediaId: { $in: [...new Set(refs)] },
            })
            .lean()) ?? [];
          const photoRow = rows.find((row) => row?.kind === 'photo') ?? rows[0];
          if (photoRow?.imageHash) linkedImageHash = String(photoRow.imageHash);
        } catch (lookupError: any) {
          this.logger.warn(
            `proof media lookup failed for ${args.jobId}/${args.stage}: ${lookupError?.message || lookupError}`,
          );
        }
      }
      if (linkedImageHash) record.imageHash = linkedImageHash;
      const createdRecord = plain(await this.proofs.create(record as any));
      // Link any uploaded proof media referenced by photoIds/signatureId
      // (Chunk 6.2); media not uploaded through the pipeline is left as a
      // plain reference so backward-compatible flows keep working.
      if (this.proofMediaModel && refs.length) {
        try {
          await this.proofMediaModel.updateMany(
            {
              companyId: args.companyId,
              jobId: args.jobId,
              stage: args.stage,
              mediaId: { $in: [...new Set(refs)] },
            },
            {
              $set: {
                linkedProofId: proofId,
                linkedAt: args.capturedAt,
                updatedAt: args.capturedAt,
              },
            },
          );
        } catch (linkError: any) {
          this.logger.warn(
            `proof media link failed for ${args.jobId}/${args.stage}: ${linkError?.message || linkError}`,
          );
        }
      }
      return createdRecord;
    } catch (error: any) {
      this.logger.warn(`proof record create failed for ${args.jobId}/${args.stage}: ${error?.message || error}`);
      return null;
    }
  }

  private buildProofPatch(args: {
    stage: 'pickup' | 'drop';
    riderId: string;
    photoIds: string[];
    sealIntact?: boolean;
    signatureId?: string;
    receiverName?: string;
    note?: string;
    geo?: { lat: number; lng: number };
    now: Date;
  }): Record<string, any> {
    return {
      stage: args.stage,
      status: 'verified',
      verified: true,
      otpVerified: true,
      verifiedAt: args.now.toISOString(),
      capturedAt: args.now.toISOString(),
      capturedBy: args.riderId,
      photos: [...args.photoIds],
      photoIds: [...args.photoIds],
      ...(args.sealIntact !== undefined ? { sealIntact: args.sealIntact } : {}),
      ...(args.signatureId ? { signatureId: args.signatureId } : {}),
      ...(args.receiverName ? { receiverName: args.receiverName } : {}),
      ...(args.note ? { note: args.note } : {}),
      ...(args.geo ? { geo: args.geo } : {}),
    };
  }

  private async completeStop(
    companyId: string,
    jobId: string,
    stage: 'pickup' | 'drop',
    photoIds: string[],
    now: Date,
    note?: string,
  ): Promise<void> {
    try {
      await this.stops.updateOne(
        { companyId, jobId, type: stage },
        {
          $set: {
            status: 'completed',
            completedAt: now,
            proofRefs: [...photoIds],
            ...(note ? { notes: note } : {}),
          },
        },
      );
    } catch (error: any) {
      this.logger.warn(`stop completion update failed for ${jobId}/${stage}: ${error?.message || error}`);
    }
  }

  private async releaseAssignment(
    companyId: string,
    assignment: any,
    status: string,
    now: Date,
  ): Promise<void> {
    try {
      await this.assignments.updateOne(
        { companyId, assignmentId: String(assignment.assignmentId), isActive: true },
        {
          $set: {
            status,
            isActive: false,
            endedAt: now,
            ...(status === 'delivered' ? { deliveredAt: now } : {}),
            ...(status === 'completed' ? { completedAt: now } : {}),
          },
          $inc: { version: 1 },
        },
      );
    } catch (error: any) {
      this.logger.warn(`assignment release failed for ${assignment.assignmentId}: ${error?.message || error}`);
    }
  }

  private async releaseAvailability(
    companyId: string,
    riderId: string,
    now: Date,
    reason: string,
  ): Promise<void> {
    try {
      const availability = plain(
        await this.findLean(this.availabilities, { companyId, riderId }),
      );
      if (!availability) return;
      const accepting = availability.acceptingJobs === true;
      const nextStatus = accepting
        ? 'IDLE'
        : availability.pausedAt || availability.pausedFromStatus === 'PAUSED'
          ? 'PAUSED'
          : 'OFFLINE';
      await this.availabilities.updateOne(
        { companyId, riderId },
        {
          $set: { status: nextStatus },
          $unset: { activeJobId: 1, activeAssignmentId: 1 },
          $inc: { version: 1 },
        },
      );
      await this.safePublish(() =>
        this.realtime.publishToRider(riderId, 'rider:presence', {
          riderId,
          status: nextStatus,
          acceptingJobs: accepting,
          reason,
          ts: now.toISOString(),
        }),
      );
    } catch (error: any) {
      this.logger.warn(`availability release failed for ${riderId}: ${error?.message || error}`);
    }
  }

  async pickupVerify(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    dto: RiderPickupVerifyDto,
    options: RiderFlowOptions = {},
  ): Promise<RiderJobActionAckDto> {
    const { companyId, riderId } = this.scope(actor);
    const jobId = cleanId(jobIdInput, 'jobId');
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Pickup verification payload is required');
    const otp = validateDeliveryJobOtpCode(dto.otp);
    const photoIds = normalizePhotoIds(dto.photoIds, true, {
      code: 'PICKUP_PHOTOS_REQUIRED',
      label: 'photoIds',
    });
    const note = normalizeNote(dto.note, 300);
    const geo = validateOptionalGeo((dto as any).geo);
    if (dto.sealIntact !== undefined && typeof dto.sealIntact !== 'boolean') {
      throw new BadRequestException('sealIntact must be a boolean');
    }
    const now = this.now(options);
    const env = this.env(options);
    const job = await this.requireJob(companyId, jobId);
    const assignment = await this.requireActiveAssignment(companyId, jobId, riderId);
    await this.assertAssignmentLease(companyId, job, assignment, now);
    await this.assertDeviceBinding(actor, job, assignment, 'pickup_verify', now, env);
    const combinedBooking = this.combined
      ? await this.combined.assertParcelPickupAllowed({ companyId, jobId })
      : null;
    const status = String(job.status);
    const leaseToken = String(assignment.leaseToken ?? job.assignment?.leaseToken ?? '');

    if (status === 'in_transit' || status === 'picked_up') {
      if (job.proofOfPickup?.otpVerified !== true) {
        throw new ConflictException({
          code: 'INVALID_JOB_STATUS',
          message: `Pickup is not verified for job in status '${status}'`,
          jobId,
          status,
        });
      }
      let finalJob = job;
      if (status === 'picked_up') {
        finalJob = await this.jobsState.transitionJob({
          jobId,
          companyId,
          from: 'picked_up',
          to: 'in_transit',
          actor: { type: 'rider', id: riderId },
          leaseToken,
          reason: 'pickup_verify_recovery_in_transit',
          note: 'Resumed in-transit transition after verified pickup',
          now,
        });
        await this.publishJobState(jobId, 'picked_up', 'in_transit', finalJob, now, 'Parcel picked up; in transit');
      }
      return {
        ok: true,
        jobId,
        status: 'in_transit',
        otpRequired: true,
        message: 'Pickup already verified; parcel in transit',
      };
    }
    if (status !== 'arrived_pickup') {
      throw new ConflictException({
        code: 'INVALID_JOB_STATUS',
        message: `Pickup verification requires status 'arrived_pickup' (current '${status}')`,
        jobId,
        status,
        expectedStatus: 'arrived_pickup',
      });
    }

    await this.verifyHandoverOtp({ stage: 'pickup', job, companyId, jobId, otp, now, env });
    const proof = this.buildProofPatch({
      stage: 'pickup',
      riderId,
      photoIds,
      sealIntact: dto.sealIntact === true,
      ...(note ? { note } : {}),
      ...(geo ? { geo } : {}),
      now,
    });
    const pickedUp = await this.jobsState.transitionJob({
      jobId,
      companyId,
      from: 'arrived_pickup',
      to: 'picked_up',
      actor: { type: 'rider', id: riderId },
      leaseToken,
      reason: 'pickup_otp_verified',
      note: 'Pickup OTP and parcel photos verified',
      patch: { proofOfPickup: proof },
      payload: {
        stage: 'pickup',
        photos: photoIds.length,
        otpVerified: true,
        sealIntact: dto.sealIntact === true,
      },
      now,
    });
    const pickupStop = Array.isArray(job.stops)
      ? job.stops.find((entry: any) => String(entry?.type) === 'pickup')
      : null;
    await this.createProofRecord({
      companyId,
      jobId,
      riderId,
      stage: 'pickup',
      photoIds,
      otpVerified: true,
      capturedAt: now,
      ...(note ? { note } : {}),
      ...(geo ? { geo } : {}),
      ...(pickupStop?.stopId ? { stopId: String(pickupStop.stopId) } : {}),
    });
    await this.completeStop(companyId, jobId, 'pickup', photoIds, now, note);
    await this.publishJobState(jobId, 'arrived_pickup', 'picked_up', pickedUp, now, 'Pickup OTP verified', {
      stage: 'pickup',
      photoCount: photoIds.length,
    });

    const inTransit = await this.jobsState.transitionJob({
      jobId,
      companyId,
      from: 'picked_up',
      to: 'in_transit',
      actor: { type: 'rider', id: riderId },
      leaseToken,
      reason: 'pickup_verified_in_transit',
      note: 'Parcel picked up; in transit to drop',
      now,
    });
    try {
      await this.assignments.updateOne(
        { companyId, assignmentId: String(assignment.assignmentId), isActive: true },
        {
          $set: { status: 'in_transit', pickedUpAt: now },
          $inc: { version: 1 },
        },
      );
    } catch {
      /* additive assignment status update */
    }
    await this.publishJobState(jobId, 'picked_up', 'in_transit', inTransit, now, 'Parcel picked up; in transit');
    if (combinedBooking && this.combined) {
      await this.combined.markParcelPickedUp({ companyId, jobId, now });
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'delivery.job.pickup_verified',
      entity: 'delivery.job',
      entityId: jobId,
      before: { status: 'arrived_pickup', version: job.version ?? null },
      after: {
        status: 'in_transit',
        version: inTransit?.version ?? null,
        assignmentId: assignment.assignmentId,
        otpVerified: true,
        sealIntact: dto.sealIntact === true,
        photoCount: photoIds.length,
      },
    });
    return {
      ok: true,
      jobId,
      status: 'in_transit',
      otpRequired: true,
      message: 'Pickup verified; parcel in transit',
    };
  }

  async deliverVerify(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    dto: RiderDeliverVerifyDto,
    options: RiderFlowOptions = {},
  ): Promise<RiderJobActionAckDto> {
    const { companyId, riderId } = this.scope(actor);
    const jobId = cleanId(jobIdInput, 'jobId');
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Delivery verification payload is required');
    const otp = validateDeliveryJobOtpCode(dto.otp);
    const photoIds = normalizePhotoIds(dto.photoIds, true, {
      code: 'DROP_PHOTOS_REQUIRED',
      label: 'photoIds',
    });
    const note = normalizeNote(dto.note, 300);
    const signatureIdRaw = dto.signatureId === undefined || dto.signatureId === null
      ? ''
      : String(dto.signatureId).trim();
    if (signatureIdRaw.length > 300) throw new BadRequestException('signatureId must be at most 300 characters');
    const signatureId = signatureIdRaw || undefined;
    const receiverNameRaw = dto.receiverName === undefined || dto.receiverName === null
      ? ''
      : String(dto.receiverName).trim();
    if (receiverNameRaw.length > 120) throw new BadRequestException('receiverName must be at most 120 characters');
    const receiverName = receiverNameRaw || undefined;
    const now = this.now(options);
    const env = this.env(options);
    const job = await this.requireJob(companyId, jobId);
    const status = String(job.status);

    if (status === 'delivered') {
      const related = plain(
        await this.findLean(this.assignments, { companyId, jobId, riderId }),
      );
      if (
        (related || String(job.assignment?.riderId ?? '') === riderId) &&
        job.proofOfDrop?.otpVerified === true
      ) {
        return {
          ok: true,
          jobId,
          status: 'delivered',
          otpRequired: false,
          message: 'Delivery already completed',
        };
      }
      throw new ConflictException({
        code: 'INVALID_JOB_STATUS',
        message: 'Delivery job is already completed',
        jobId,
        status,
      });
    }

    const assignment = await this.requireActiveAssignment(companyId, jobId, riderId);
    await this.assertAssignmentLease(companyId, job, assignment, now);
    await this.assertDeviceBinding(actor, job, assignment, 'deliver_verify', now, env);
    if (this.combined) {
      await this.combined.assertParcelDeliveryAllowed({ companyId, jobId });
    }
    if (status !== 'arrived_drop') {
      throw new ConflictException({
        code: 'INVALID_JOB_STATUS',
        message: `Delivery verification requires status 'arrived_drop' (current '${status}')`,
        jobId,
        status,
        expectedStatus: 'arrived_drop',
      });
    }

    if (String(job.payment?.mode ?? 'prepaid') === 'cod') {
      if (!this.cod) {
        throw new ConflictException({
          code: 'COD_COLLECTION_REQUIRED',
          message: 'Confirm COD collection before completing delivery',
          jobId,
          status: job.codCollectionStatus ?? 'missing',
        });
      }
      await this.cod.assertCollectedForDelivery(companyId, jobId);
    }

    await this.verifyHandoverOtp({ stage: 'drop', job, companyId, jobId, otp, now, env });
    // In-flight completion rule (Chunk 5.7): completion never re-checks plan/quota.
    await this.usage.assertInFlightCompletionAllowed({
      companyId,
      jobId,
      riderId,
      job,
      assignment,
    });

    const leaseToken = String(assignment.leaseToken ?? job.assignment?.leaseToken ?? '');
    const proof = this.buildProofPatch({
      stage: 'drop',
      riderId,
      photoIds,
      ...(signatureId ? { signatureId } : {}),
      ...(receiverName ? { receiverName } : {}),
      ...(note ? { note } : {}),
      now,
    });
    const delivered = await this.jobsState.transitionJob({
      jobId,
      companyId,
      from: 'arrived_drop',
      to: 'delivered',
      actor: { type: 'rider', id: riderId },
      leaseToken,
      reason: 'drop_otp_verified',
      note: 'Drop OTP and delivery proof verified',
      patch: {
        proofOfDrop: proof,
        assignment: activeAssignmentSnapshot(job.assignment, {
          assignmentId: String(assignment.assignmentId),
          riderId,
          status: 'delivered',
          deliveredAt: now,
        }),
      },
      payload: {
        stage: 'drop',
        photos: photoIds.length,
        otpVerified: true,
        hasSignature: Boolean(signatureId),
        receiverName: receiverName ?? null,
      },
      now,
    });

    const dropStop = Array.isArray(job.stops)
      ? job.stops.find((entry: any) => String(entry?.type) === 'drop')
      : null;
    await this.createProofRecord({
      companyId,
      jobId,
      riderId,
      stage: 'drop',
      photoIds,
      otpVerified: true,
      capturedAt: now,
      ...(signatureId ? { signatureId } : {}),
      ...(receiverName ? { receiverName } : {}),
      ...(note ? { note } : {}),
      ...(dropStop?.stopId ? { stopId: String(dropStop.stopId) } : {}),
    });
    await this.completeStop(companyId, jobId, 'drop', photoIds, now, note);
    await this.releaseAssignment(companyId, assignment, 'delivered', now);
    await this.releaseAvailability(companyId, riderId, now, 'job_delivered');
    await this.publishJobState(jobId, 'arrived_drop', 'delivered', delivered, now, 'Delivery completed', {
      stage: 'drop',
      photoCount: photoIds.length,
      hasSignature: Boolean(signatureId),
    });
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'delivery.job.delivered',
      entity: 'delivery.job',
      entityId: jobId,
      before: { status: 'arrived_drop', version: job.version ?? null },
      after: {
        status: 'delivered',
        version: delivered?.version ?? null,
        assignmentId: assignment.assignmentId,
        otpVerified: true,
        photoCount: photoIds.length,
        hasSignature: Boolean(signatureId),
        receiverName: receiverName ?? null,
      },
    });
    return {
      ok: true,
      jobId,
      status: 'delivered',
      otpRequired: false,
      message: 'Delivery completed',
    };
  }

  async failJob(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    dto: RiderFailJobDto,
    options: RiderFlowOptions = {},
  ): Promise<RiderJobActionAckDto> {
    const { companyId, riderId } = this.scope(actor);
    const jobId = cleanId(jobIdInput, 'jobId');
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Failure payload is required');
    const reason = String(dto.reason ?? '').trim();
    if (!FAIL_REASONS.has(reason)) {
      throw new BadRequestException(`reason must be one of ${[...FAIL_REASONS].join(', ')}`);
    }
    const note = normalizeNote(dto.note, 500);
    const photoIds = normalizePhotoIds(dto.photoIds, false, { label: 'photoIds' });
    const now = this.now(options);
    const env = options.env ?? process.env;
    const job = await this.requireJob(companyId, jobId);
    const assignment = await this.requireActiveAssignment(companyId, jobId, riderId);
    await this.assertAssignmentLease(companyId, job, assignment, now);
    await this.assertDeviceBinding(actor, job, assignment, 'fail_job', now, env);
    const status = String(job.status);
    const leaseToken = String(assignment.leaseToken ?? job.assignment?.leaseToken ?? '');
    const prePickup = PRE_PICKUP_STATUSES.includes(status);
    const postPickup = POST_PICKUP_STATUSES.includes(status);
    if (!prePickup && !postPickup) {
      throw new ConflictException({
        code: 'FAIL_NOT_ALLOWED',
        message: `Job in status '${status}' cannot be reported as failed`,
        jobId,
        status,
      });
    }
    const prevEdge = job.edgeCase && typeof job.edgeCase === 'object' ? job.edgeCase : {};
    const existingRisk = Array.isArray(job.riskFlags) ? job.riskFlags.map(String) : [];

    if (postPickup) {
      const rtoId = `rto_${jobId}_${now.getTime().toString(36)}`;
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
        },
        rto: {
          ...(prevEdge.rto && typeof prevEdge.rto === 'object' ? prevEdge.rto : {}),
          rtoId,
          stage: 'drop',
          status: 'rto_in_progress',
          reason,
          startedAt: now.toISOString(),
          proofRefs: photoIds,
          ...(note ? { notes: note } : {}),
        },
      };
      const updated = await this.jobsState.transitionJob({
        jobId,
        companyId,
        from: status as any,
        to: 'rto_in_progress',
        actor: { type: 'rider', id: riderId },
        leaseToken,
        reason: `RIDER_FAIL_${reason.toUpperCase()}`,
        note,
        patch: {
          edgeCase,
          riskFlags: [...new Set([...existingRisk, reason, 'rider_fail'])],
        },
        payload: { stage: 'drop', reason, photoIds },
        now,
      });
      await this.publishJobState(jobId, status, 'rto_in_progress', updated, now, 'Rider reported failure; return-to-origin started');
      await this.writeAudit({
        companyId,
        actorId: riderId,
        action: 'delivery.job.fail_reported',
        entity: 'delivery.job',
        entityId: jobId,
        before: { status, version: job.version ?? null },
        after: {
          status: 'rto_in_progress',
          stage: 'after_pickup',
          reason,
          photoCount: photoIds.length,
          rtoId,
        },
      });
      if (this.policy) {
        await this.policy.recordRiderRtoStart({
          jobId,
          companyId,
          actor: { type: 'rider', id: riderId },
          reason: `rider_self_fail_${reason}`,
          proofRefs: photoIds,
          note,
          waiveReturnFare: true,
          now,
          env: options.env ?? process.env,
        });
      }
      return {
        ok: true,
        jobId,
        status: 'rto_in_progress',
        otpRequired: Boolean(this.policy),
        message: 'Failure recorded; return the parcel to origin',
      };
    }

    if (PARCEL_ISSUE_REASONS.has(reason)) {
      const requiredPhotos = normalizePhotoIds(dto.photoIds, true, {
        code: 'FAIL_PROOF_REQUIRED',
        label: 'photoIds',
      });
      const feeCalc = calculateCancellationFee(job.pricingSnapshot, 'after_assign_before_pickup');
      const flagRecord = {
        flag: reason,
        photoIds: requiredPhotos,
        ...(note ? { note } : {}),
        raisedAt: now.toISOString(),
        raisedBy: { type: 'rider', id: riderId },
        supportReview: 'required',
        riderPenalty: 'waived',
        customerCancellationFee: 0,
        fullRefundEligible: true,
      };
      const edgeCase = {
        ...prevEdge,
        parcelFlags: [...(Array.isArray(prevEdge.parcelFlags) ? prevEdge.parcelFlags : []), flagRecord],
      };
      const updated = await this.jobsState.transitionJob({
        jobId,
        companyId,
        from: status as any,
        to: 'failed',
        actor: { type: 'rider', id: riderId },
        leaseToken,
        reason: `RIDER_FLAGGED_${reason.toUpperCase()}`,
        note,
        patch: {
          edgeCase,
          riskFlags: [...new Set([...existingRisk, reason])],
          assignment: activeAssignmentSnapshot(job.assignment, {
            assignmentId: String(assignment.assignmentId),
            riderId,
            status: 'failed',
          }),
        },
        payload: { stage: 'pickup', reason, photoIds: requiredPhotos, provisionalFee: feeCalc },
        now,
      });
      await this.releaseAssignment(companyId, assignment, 'failed', now);
      await this.releaseAvailability(companyId, riderId, now, 'job_failed_before_pickup');
      await this.publishJobState(jobId, status, 'failed', updated, now, 'Parcel issue flagged with photo proof');
      await this.writeAudit({
        companyId,
        actorId: riderId,
        action: 'delivery.policy.parcel_flagged',
        entity: 'delivery.job',
        entityId: jobId,
        before: { status, version: job.version ?? null },
        after: {
          status: 'failed',
          flag: reason,
          photoIds: requiredPhotos,
          supportReview: true,
          riderZeroPenalty: true,
          customerCancellationFee: 0,
          feeBreakdown: feeCalc,
        },
      });
      return {
        ok: true,
        jobId,
        status: 'failed',
        otpRequired: false,
        message: 'Parcel issue recorded; support review raised',
      };
    }

    // Pre-pickup non-parcel failure: rider cancels and job is queued for re-dispatch.
    const cancelled = await this.jobsState.transitionJob({
      jobId,
      companyId,
      from: status as any,
      to: 'cancelled_by_rider',
      actor: { type: 'rider', id: riderId },
      leaseToken,
      reason: `RIDER_FAIL_${reason.toUpperCase()}`,
      note,
      patch: {
        assignment: {},
        riskFlags: [...new Set([...existingRisk, reason])],
        edgeCase: {
          ...prevEdge,
          selfFail: {
            active: true,
            stage: 'before_pickup',
            reason,
            photoIds,
            ...(note ? { note } : {}),
            reportedAt: now.toISOString(),
            supportReview: true,
            autoRedispatch: true,
          },
        },
      },
      payload: { stage: 'pickup', reason, photoIds },
      now,
    });
    await this.releaseAssignment(companyId, assignment, 'cancelled', now);
    await this.releaseAvailability(companyId, riderId, now, 'job_failed_before_pickup');
    await this.publishJobState(jobId, status, 'cancelled_by_rider', cancelled, now, 'Rider reported failure before pickup');
    const searching = await this.jobsState.transitionJob({
      jobId,
      companyId,
      from: 'cancelled_by_rider',
      to: 'searching_rider',
      actor: { type: 'system' },
      reason: 'AUTO_REDISPATCH_AFTER_RIDER_FAIL',
      note: 'Auto re-dispatch after rider reported failure before pickup',
      now,
    });
    await this.publishJobState(jobId, 'cancelled_by_rider', 'searching_rider', searching, now, 'Finding a new rider');
    if (this.fraud) {
      try {
        await this.fraud.recordRiderCancellation({
          companyId,
          riderId,
          jobId,
          reason,
          now,
          env,
          actorId: riderId,
        });
      } catch (error: any) {
        this.logger.warn(`fraud rider cancellation record failed: ${error?.message || error}`);
      }
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'delivery.job.fail_reported',
      entity: 'delivery.job',
      entityId: jobId,
      before: { status, version: job.version ?? null },
      after: {
        status: 'searching_rider',
        stage: 'before_pickup',
        reason,
        autoRedispatch: true,
        photoCount: photoIds.length,
      },
    });
    return {
      ok: true,
      jobId,
      status: 'searching_rider',
      otpRequired: false,
      message: 'Job cancelled and queued for a new rider',
    };
  }

  async submitRto(
    actor: DeliveryRiderPrincipal,
    jobIdInput: string,
    dto: RiderRtoDto,
    options: RiderFlowOptions = {},
  ): Promise<RiderJobActionAckDto> {
    const { companyId, riderId } = this.scope(actor);
    const jobId = cleanId(jobIdInput, 'jobId');
    if (!dto || typeof dto !== 'object') throw new BadRequestException('RTO payload is required');
    const reason = String(dto.reason ?? '').trim();
    if (!RTO_REASONS.has(reason)) {
      throw new BadRequestException(`reason must be one of ${[...RTO_REASONS].join(', ')}`);
    }
    const note = normalizeNote(dto.note, 500);
    const photoIds = normalizePhotoIds(dto.photoIds, false, { label: 'photoIds' });
    const now = this.now(options);
    const env = options.env ?? process.env;
    const job = await this.requireJob(companyId, jobId);
    const status = String(job.status);

    if (status === 'rto_completed') {
      const related = plain(await this.findLean(this.assignments, { companyId, jobId, riderId }));
      if (related || String(job.assignment?.riderId ?? '') === riderId) {
        return {
          ok: true,
          jobId,
          status: 'rto_completed',
          otpRequired: false,
          message: 'RTO already completed',
        };
      }
      throw new ConflictException({ code: 'INVALID_JOB_STATUS', message: 'RTO belongs to another rider', jobId });
    }

    const assignment = await this.requireActiveAssignment(companyId, jobId, riderId);
    await this.assertAssignmentLease(companyId, job, assignment, now);
    await this.assertDeviceBinding(actor, job, assignment, 'submit_rto', now, env);
    const leaseToken = String(assignment.leaseToken ?? job.assignment?.leaseToken ?? '');
    const prevEdge = job.edgeCase && typeof job.edgeCase === 'object' ? job.edgeCase : {};

    if (status === 'rto_in_progress') {
      const proofPhotos = normalizePhotoIds(dto.photoIds, true, {
        code: 'RTO_PROOF_REQUIRED',
        label: 'photoIds',
      });
      const rtoId = String(prevEdge.rto?.rtoId ?? `rto_${jobId}_${now.getTime().toString(36)}`);
      const returnOtpRequired = prevEdge.rto?.returnOtpRequired === true;
      if (returnOtpRequired) {
        if (!this.policy) {
          throw new ServiceUnavailableException({
            code: 'RTO_OTP_UNAVAILABLE',
            message: 'RTO return OTP verification is unavailable',
            jobId,
          });
        }
        await this.policy.verifyRtoReturnOtpForJob({
          jobId,
          companyId,
          actor: { type: 'rider', id: riderId },
          otp: dto.returnOtp,
          now,
          env: options.env ?? process.env,
        });
      }
      const edgeCase = {
        ...prevEdge,
        rto: {
          ...(prevEdge.rto && typeof prevEdge.rto === 'object' ? prevEdge.rto : {}),
          rtoId,
          stage: prevEdge.rto?.stage ?? 'drop',
          status: 'rto_completed',
          reason,
          completedAt: now.toISOString(),
          proofRefs: proofPhotos,
          ...(returnOtpRequired ? { returnOtpVerified: true, returnOtpConsumedAt: now.toISOString() } : {}),
          ...(note ? { notes: note } : {}),
        },
      };
      const updated = await this.jobsState.transitionJob({
        jobId,
        companyId,
        from: 'rto_in_progress',
        to: 'rto_completed',
        actor: { type: 'rider', id: riderId },
        leaseToken,
        reason: 'RTO_PROOF_CAPTURED',
        note,
        patch: {
          edgeCase,
          assignment: activeAssignmentSnapshot(job.assignment, {
            assignmentId: String(assignment.assignmentId),
            riderId,
            status: 'completed',
            completedAt: now,
          }),
        },
        payload: { stage: 'rto', reason, photoIds: proofPhotos, rtoId, returnOtpVerified: returnOtpRequired },
        now,
      });
      await this.createProofRecord({
        companyId,
        jobId,
        riderId,
        stage: 'rto',
        photoIds: proofPhotos,
        otpVerified: returnOtpRequired,
        capturedAt: now,
        ...(note ? { note } : {}),
        stopId: `stop_${jobId}_pickup`,
      });
      await this.releaseAssignment(companyId, assignment, 'completed', now);
      await this.releaseAvailability(companyId, riderId, now, 'rto_completed');
      await this.publishJobState(jobId, 'rto_in_progress', 'rto_completed', updated, now, 'Return-to-origin completed');
      await this.writeAudit({
        companyId,
        actorId: riderId,
        action: 'delivery.policy.rto_completed',
        entity: 'delivery.job',
        entityId: jobId,
        before: { status: 'rto_in_progress', version: job.version ?? null },
        after: {
          status: 'rto_completed',
          version: updated?.version ?? null,
          rtoId,
          proofCount: proofPhotos.length,
          reason,
          returnOtpVerified: returnOtpRequired,
        },
      });
      if (this.policy) {
        await this.policy.finalizeRiderRtoCompletion({
          jobId,
          companyId,
          actor: { type: 'rider', id: riderId },
          rtoId,
          proofRefs: proofPhotos,
          note,
          returnOtpVerified: returnOtpRequired,
          now,
          env: options.env ?? process.env,
        });
      }
      return {
        ok: true,
        jobId,
        status: 'rto_completed',
        otpRequired: false,
        message: 'Return-to-origin completed',
      };
    }

    if (!RTO_START_STATUSES.includes(status)) {
      throw new ConflictException({
        code: 'RTO_NOT_ALLOWED',
        message: `RTO can only start after pickup or complete from rto_in_progress (current '${status}')`,
        jobId,
        status,
      });
    }
    const existingRtoId = prevEdge.rto?.rtoId ? String(prevEdge.rto.rtoId) : null;
    const rtoId = existingRtoId ?? `rto_${jobId}_${now.getTime().toString(36)}`;
    const edgeCase = {
      ...prevEdge,
      rto: {
        ...(prevEdge.rto && typeof prevEdge.rto === 'object' ? prevEdge.rto : {}),
        rtoId,
        stage: 'drop',
        status: 'rto_in_progress',
        reason,
        startedAt: now.toISOString(),
        proofRefs: photoIds,
        ...(note ? { notes: note } : {}),
      },
    };
    const updated = await this.jobsState.transitionJob({
      jobId,
      companyId,
      from: status as any,
      to: 'rto_in_progress',
      actor: { type: 'rider', id: riderId },
      leaseToken,
      reason: `RIDER_RTO_${reason.toUpperCase()}`,
      note,
      patch: { edgeCase },
      payload: { stage: 'drop', reason, photoIds, rtoId },
      now,
    });
    await this.publishJobState(jobId, status, 'rto_in_progress', updated, now, 'Return-to-origin started');
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'delivery.job.rto_started',
      entity: 'delivery.job',
      entityId: jobId,
      before: { status, version: job.version ?? null },
      after: {
        status: 'rto_in_progress',
        version: updated?.version ?? null,
        rtoId,
        reason,
        photoCount: photoIds.length,
      },
    });
    if (this.policy) {
      await this.policy.recordRiderRtoStart({
        jobId,
        companyId,
        actor: { type: 'rider', id: riderId },
        reason,
        proofRefs: photoIds,
        note,
        now,
        env: options.env ?? process.env,
      });
    }
    return {
      ok: true,
      jobId,
      status: 'rto_in_progress',
      otpRequired: Boolean(this.policy),
      message: 'Return-to-origin started',
    };
  }
}
