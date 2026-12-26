import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { DeliveryAssignment, DeliveryAssignmentDocument } from '../../delivery/dispatch/schemas/delivery-assignment.schema';
import { DeliveryBookingService } from '../../delivery/booking/delivery-booking.service';
import { DeliveryQuoteService } from '../../delivery/quotes/delivery-quote.service';
import { DeliveryTrackingTokenService } from '../../delivery/tracking/delivery-tracking-token.service';
import { DeliveryJobStateMachineService } from '../../delivery/jobs/delivery-job-state.service';
import { DeliveryJob, DeliveryJobDocument } from '../../delivery/jobs/schemas/delivery-job.schema';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RideDispatchService } from '../dispatch/ride-dispatch.service';
import { RideQuotesService } from '../quotes/ride-quotes.service';
import { RideCancelService } from '../rides/ride-cancel.service';
import { RideCreateService } from '../rides/ride-create.service';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import {
  createDoc,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import { isRideFeatureEnabled } from '../security/rides-feature-flags';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import {
  RIDE_COMBINED_DISCLOSURE,
  RIDE_COMBINED_POLICY,
  RIDE_COMBINED_SEQUENCE,
  buildCombinedFareBreakdown,
  buildCombinedSteps,
  evaluateCombinedStatus,
  isCombinedRideVehicleClass,
  validateCombinedParcelForVehicle,
} from './ride-combined.rules';
import {
  CombinedBooking,
  type CombinedBookingDocument,
} from './schemas/combined-booking.schema';

export interface RideCombinedOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function round(numberValue: unknown, digits = 2): number {
  const num = Number(numberValue);
  if (!Number.isFinite(num)) return 0;
  const factor = 10 ** digits;
  return Math.round(num * factor) / factor;
}

interface RidePointInput {
  lat: number;
  lng: number;
  label: string;
  pincode?: string;
}

function normalizePoint(raw: unknown, label: string, requirePincode: boolean): RidePointInput {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const lat = Number(src.lat);
  const lng = Number(src.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new BadRequestException({
      code: 'RIDE_COMBINED_INVALID',
      reasonCode: 'INVALID_GEO',
      message: `${label} lat/lng must be valid coordinates`,
    });
  }
  const labelText = clean(src.label ?? src.addressLabel ?? src.line1).slice(0, 160);
  const pincodeRaw = clean(src.pincode);
  if (requirePincode && !/^[1-9][0-9]{5}$/.test(pincodeRaw)) {
    throw new BadRequestException({
      code: 'RIDE_COMBINED_INVALID',
      reasonCode: 'PINCODE_REQUIRED',
      message: `${label}.pincode must be a valid 6-digit Indian pincode for parcel delivery`,
    });
  }
  return {
    lat,
    lng,
    label: labelText || label,
    ...(pincodeRaw ? { pincode: pincodeRaw } : {}),
  };
}

function toDeliveryAddress(point: RidePointInput): Record<string, any> {
  return {
    line1: point.label,
    pincode: point.pincode,
    geo: { lat: point.lat, lng: point.lng },
  };
}

/**
 * Combined Ride + Parcel orchestration (P2.2).
 *
 * Creates a passenger ride (skip dispatch) and a prepaid parcel delivery job
 * (skip wave dispatch) from separate locked quotes, links them in
 * `combined_bookings`, then starts the normal ride wave dispatch. The ride
 * offer card carries a combined summary; accepting the ride binds the parcel
 * job to the same captain (see `CombinedAssignmentService`). Combined
 * completion is derived from BOTH legs being verified.
 */
@Injectable()
export class RideCombinedService {
  constructor(
    @InjectModel(CombinedBooking.name)
    private readonly combined: Model<CombinedBookingDocument>,
    @InjectModel(Ride.name)
    private readonly rides: Model<RideDocument>,
    @InjectModel(DeliveryJob.name)
    private readonly jobs: Model<DeliveryJobDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    private readonly rideQuotes: RideQuotesService,
    private readonly deliveryQuotes: DeliveryQuoteService,
    private readonly rideCreate: RideCreateService,
    private readonly rideDispatch: RideDispatchService,
    private readonly rideCancel: RideCancelService,
    private readonly deliveryBooking: DeliveryBookingService,
    private readonly tracking: DeliveryTrackingTokenService,
    private readonly jobsState: DeliveryJobStateMachineService,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private identity(customer: RideCustomerPrincipal): {
    companyId: string;
    customerId: string;
    userId?: string;
    phone?: string;
  } {
    const companyId = clean(customer?.companyId);
    const customerId = clean(customer?.customerId);
    if (!companyId || !customerId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Customer identity is incomplete',
      });
    }
    return {
      companyId,
      customerId,
      ...(clean(customer?.userId) ? { userId: clean(customer.userId) } : {}),
      ...(clean(customer?.phone) ? { phone: clean(customer.phone) } : {}),
    };
  }

  private assertRidesEnabled(env: NodeJS.ProcessEnv): void {
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.ridesEnabled, env)) {
      throw new ServiceUnavailableException({
        code: 'RIDES_DISABLED',
        flag: RIDES_FEATURE_FLAGS.ridesEnabled,
        message: 'Local rides are disabled',
      });
    }
  }

  private assertCombinedFlag(env: NodeJS.ProcessEnv): void {
    this.assertRidesEnabled(env);
    if (!isRideFeatureEnabled(RIDES_FEATURE_FLAGS.combinedParcel, env)) {
      throw new ServiceUnavailableException({
        code: 'RIDES_DISABLED',
        flag: RIDES_FEATURE_FLAGS.combinedParcel,
        message: 'Combined Ride + Parcel is disabled by feature flag RIDES_COMBINED_PARCEL_ENABLED',
      });
    }
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  private ridePayablePaise(quote: any): {
    ridePayablePaise: number;
    fareBeforeDiscountPaise: number;
    rideDiscountPaise: number;
  } {
    const fareBeforeDiscountPaise = Math.max(
      0,
      Math.round(Number(quote?.fare?.totalChargePaise ?? quote?.fare?.fareSubtotalPaise ?? 0)),
    );
    const rideDiscountPaise = Math.max(0, Math.round(Number(quote?.discountAppliedPaise ?? 0)));
    const explicit = Number(quote?.payableTotalPaise);
    const ridePayablePaise =
      Number.isFinite(explicit) && explicit >= 0
        ? Math.round(explicit)
        : Math.max(0, fareBeforeDiscountPaise - rideDiscountPaise);
    return { ridePayablePaise, fareBeforeDiscountPaise, rideDiscountPaise };
  }

  /** POST /portal/rides/combined/quote - bundle ride + parcel quotes. */
  async quote(
    customer: RideCustomerPrincipal,
    dto: Record<string, any> = {},
    options: RideCombinedOptions = {},
  ): Promise<Record<string, any>> {
    const identity = this.identity(customer);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertCombinedFlag(env);
    const pickup = normalizePoint(dto?.pickup, 'pickup', true);
    const drop = normalizePoint(dto?.drop, 'drop', true);
    const parcelDrop = dto?.parcelDrop
      ? normalizePoint(dto.parcelDrop, 'parcelDrop', true)
      : drop;
    const vehicleClass = clean(dto?.vehicleClass).toUpperCase();
    if (!isCombinedRideVehicleClass(vehicleClass)) {
      validateCombinedParcelForVehicle({ vehicleClass, parcel: dto?.parcel, env });
    }
    const parcelCheck = validateCombinedParcelForVehicle({
      vehicleClass,
      parcel: dto?.parcel,
      env,
    });
    const paymentMode = clean(dto?.paymentMode || 'online').toLowerCase();
    const rideQuote = await this.rideQuotes.createQuote(
      {
        pickup: { lat: pickup.lat, lng: pickup.lng, label: pickup.label },
        drop: { lat: drop.lat, lng: drop.lng, label: drop.label },
        vehicleClass,
        paymentMode,
      },
      {
        companyId: identity.companyId,
        customer: { companyId: identity.companyId, customerId: identity.customerId },
        createdBy: identity.customerId,
        now,
        env,
      },
    );
    const parcelQuote = await this.deliveryQuotes.createQuote(
      {
        pickup: toDeliveryAddress(pickup),
        drop: toDeliveryAddress(parcelDrop),
        parcel: parcelCheck.parcel,
        vehicleClass: parcelCheck.deliveryVehicleClass,
        ...(dto?.pickupSlotAt ? { pickupSlotAt: dto.pickupSlotAt } : {}),
      },
      { companyId: identity.companyId, now, env },
    );
    const rideTotals = this.ridePayablePaise(rideQuote);
    const breakdown = buildCombinedFareBreakdown({
      ...rideTotals,
      parcelTotalPaise: Math.round(Number(parcelQuote.total ?? 0) * 100),
    });
    await this.writeAudit({
      companyId: identity.companyId,
      actorId: identity.userId ?? identity.customerId,
      action: 'rides.combined.quoted',
      entity: 'rides.combinedBooking',
      entityId: `${rideQuote.quoteId}+${parcelQuote.quoteId}`,
      after: {
        customerId: identity.customerId,
        vehicleClass,
        parcelCategory: parcelCheck.parcel.category,
        parcelWeightKg: parcelCheck.parcel.weightKg,
        capacityKg: parcelCheck.capacityKg,
        rideQuoteId: rideQuote.quoteId,
        parcelQuoteId: parcelQuote.quoteId,
        ...breakdown,
      },
    });
    return {
      combinedQuote: {
        rideQuoteToken: rideQuote.quoteToken,
        parcelQuoteToken: parcelQuote.quoteToken,
        rideQuoteId: rideQuote.quoteId,
        parcelQuoteId: parcelQuote.quoteId,
        expiresAt:
          new Date(rideQuote.expiresAt).getTime() <= new Date(parcelQuote.expiresAt).getTime()
            ? rideQuote.expiresAt
            : parcelQuote.expiresAt,
      },
      rideQuote,
      parcelQuote,
      capacityKg: parcelCheck.capacityKg,
      deliveryVehicleClass: parcelCheck.deliveryVehicleClass,
      breakdown,
      sequence: RIDE_COMBINED_SEQUENCE.map((step) => ({ ...step })),
      policy: RIDE_COMBINED_POLICY,
      disclosure: RIDE_COMBINED_DISCLOSURE,
    };
  }

  /** POST /portal/rides/combined - create both legs + link, then dispatch the ride with combined offer snapshot. */
  async create(
    customer: RideCustomerPrincipal,
    dto: Record<string, any> = {},
    options: RideCombinedOptions = {},
  ): Promise<Record<string, any>> {
    const identity = this.identity(customer);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertCombinedFlag(env);
    const rideQuoteToken = clean(dto?.rideQuoteToken);
    const parcelQuoteToken = clean(dto?.parcelQuoteToken);
    if (!rideQuoteToken || !parcelQuoteToken) {
      throw new BadRequestException({
        code: 'RIDE_COMBINED_INVALID',
        reasonCode: 'QUOTE_TOKENS_REQUIRED',
        message: 'rideQuoteToken and parcelQuoteToken are required',
      });
    }
    if (dto?.termsAccepted !== true) {
      throw new BadRequestException({
        code: 'RIDE_COMBINED_INVALID',
        reasonCode: 'TERMS_REQUIRED',
        message: 'termsAccepted must be true',
      });
    }
    const contactSrc = dto?.contact && typeof dto.contact === 'object' ? dto.contact : {};
    const contactName = clean(contactSrc.name).slice(0, 120);
    const contactPhone = clean(contactSrc.phone).replace(/\D+/g, '').slice(-10);
    if (contactName.length < 2 || !/^[6-9][0-9]{9}$/.test(contactPhone)) {
      throw new BadRequestException({
        code: 'RIDE_COMBINED_INVALID',
        reasonCode: 'CONTACT_REQUIRED',
        message: 'A valid contact name and 10-digit mobile number are required for the parcel',
      });
    }
    const contactEmail = clean(contactSrc.email).slice(0, 200);
    const paymentMode = clean(dto?.paymentMode || 'online').toLowerCase();
    if (!['online', 'cash'].includes(paymentMode)) {
      throw new BadRequestException({
        code: 'RIDE_COMBINED_INVALID',
        reasonCode: 'INVALID_PAYMENT_MODE',
        message: 'paymentMode must be online or cash',
      });
    }

    // Validate both quotes before consuming/mutating anything.
    const rideQuote = await this.rideQuotes.verifyQuoteToken(rideQuoteToken, { now, env });
    if (String(rideQuote.companyId) !== identity.companyId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Ride quote belongs to another company',
      });
    }
    const parcelQuote = await this.deliveryQuotes.verifyQuoteToken(parcelQuoteToken, {
      now,
      env,
    });
    if (String(parcelQuote.companyId) !== identity.companyId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Parcel quote belongs to another company',
      });
    }
    const capacityCheck = validateCombinedParcelForVehicle({
      vehicleClass: rideQuote.vehicleClass,
      parcel: parcelQuote.parcel,
      env,
    });
    const rideTotals = this.ridePayablePaise(rideQuote);
    const breakdown = buildCombinedFareBreakdown({
      ...rideTotals,
      parcelTotalPaise: Math.round(Number(parcelQuote.total ?? 0) * 100),
    });

    const combinedId = `rcb_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
    let rideId = '';
    let jobId = '';
    try {
      const createdRide = await this.rideCreate.createRide(
        customer,
        { quoteToken: rideQuoteToken, paymentMode },
        { now, env, skipDispatch: true },
      );
      rideId = clean(createdRide?.rideId);
      if (!rideId) {
        throw new BadRequestException({
          code: 'RIDE_COMBINED_INVALID',
          reasonCode: 'RIDE_CREATE_FAILED',
          message: 'Ride could not be created for combined trip',
        });
      }
      const bookedParcel = await this.deliveryBooking.book(
        {
          quoteToken: parcelQuoteToken,
          contact: {
            name: contactName,
            phone: contactPhone,
            ...(contactEmail ? { email: contactEmail } : {}),
          },
          termsAccepted: true,
          paymentMode: 'prepaid',
          ...(clean(dto?.notes) ? { notes: clean(dto.notes).slice(0, 120) } : {}),
        },
        {
          companyId: identity.companyId,
          idempotencyKey: `combined:${combinedId}`,
          actorId: identity.customerId,
          ...(identity.userId ? { actorUserId: identity.userId } : {}),
          now,
          env,
          skipAutoDispatch: true,
        },
      );
      jobId = clean((bookedParcel as any)?.jobId);
      if (!jobId) {
        throw new BadRequestException({
          code: 'RIDE_COMBINED_INVALID',
          reasonCode: 'PARCEL_CREATE_FAILED',
          message: 'Parcel job could not be created for combined trip',
        });
      }
    } catch (error) {
      if (rideId) {
        try {
          await this.rideCancel.cancelByCustomer(
            customer,
            rideId,
            { reasonCode: 'changed_plan' } as any,
            { now, env },
          );
        } catch {
          /* best-effort compensation */
        }
      }
      throw error;
    }

    // Link both leg documents + combined aggregate before dispatch so the
    // generated ride offer already carries the combined parcel summary.
    const job = await findOneLean(this.jobs, {
      companyId: identity.companyId,
      jobId,
    });
    if (String(job?.status ?? '') === 'booked') {
      await this.jobsState.transitionJob({
        jobId,
        companyId: identity.companyId,
        from: 'booked',
        to: 'searching_rider',
        actor: { type: 'system', id: 'combined_booking' },
        reason: 'combined_ride_parcel_created',
        note: 'Parcel linked to combined Ride + Parcel booking; awaiting same pilot',
        now,
      });
    }
    const parcelSummary = {
      jobId,
      category: capacityCheck.parcel.category,
      weightKg: capacityCheck.parcel.weightKg,
      ...(capacityCheck.parcel.description
        ? { description: capacityCheck.parcel.description }
        : {}),
      capacityKg: capacityCheck.capacityKg,
    };
    await findOneAndUpdateLean(
      this.jobs,
      { companyId: identity.companyId, jobId },
      {
        $set: {
          combinedId,
          combined: {
            combinedId,
            rideId,
            sequence: RIDE_COMBINED_SEQUENCE.map((step) => ({ ...step })),
            policy: RIDE_COMBINED_POLICY,
          },
          updatedAt: now,
        },
      },
      { new: true },
    );
    const rideSummary = {
      combinedId,
      jobId,
      status: 'searching_captain',
      parcel: parcelSummary,
      sequence: RIDE_COMBINED_SEQUENCE.map((step) => ({ ...step })),
      policy: RIDE_COMBINED_POLICY,
    };
    await findOneAndUpdateLean(
      this.rides,
      { companyId: identity.companyId, rideId },
      { $set: { combinedId, combined: rideSummary, updatedAt: now } },
      { new: true },
    );
    const planDoc: Record<string, any> = {
      combinedId,
      companyId: identity.companyId,
      customerId: identity.customerId,
      ...(identity.userId ? { customerUserId: identity.userId } : {}),
      rideId,
      jobId,
      status: 'searching_captain',
      rideQuoteId: rideQuote.quoteId,
      jobQuoteId: parcelQuote.quoteId,
      fareBreakdown: breakdown,
      sequence: RIDE_COMBINED_SEQUENCE.map((step) => ({ ...step })),
      policy: RIDE_COMBINED_POLICY,
      timeline: [
        { status: 'created', at: now.toISOString(), leg: 'both' },
      ],
      rideStatus: 'searching_driver',
      parcelStatus: 'searching_rider',
      version: 0,
      createdAt: now,
      updatedAt: now,
    };
    await createDoc(this.combined, planDoc);
    try {
      await this.rideDispatch.startDispatch({
        companyId: identity.companyId,
        rideId,
        now,
        env,
        actor: { type: 'customer', id: identity.customerId },
      });
    } catch {
      /* ride remains searching_driver; lifecycle tick can retry */
    }
    await this.writeAudit({
      companyId: identity.companyId,
      actorId: identity.userId ?? identity.customerId,
      action: 'rides.combined.created',
      entity: 'rides.combinedBooking',
      entityId: combinedId,
      after: {
        combinedId,
        customerId: identity.customerId,
        rideId,
        jobId,
        paymentMode,
        capacityKg: capacityCheck.capacityKg,
        parcel: parcelSummary,
        ...breakdown,
      },
    });
    return this.getCombined(customer, rideId, { now, env });
  }

  private async buildCombinedView(
    booking: any,
    ride: any,
    job: any,
    env: NodeJS.ProcessEnv,
    now: Date,
  ): Promise<{ view: Record<string, any>; status: string; changed: boolean }> {
    const status = evaluateCombinedStatus({
      rideStatus: ride?.status,
      jobStatus: job?.status,
    });
    const changed =
      status !== String(booking.status ?? '') ||
      String(ride?.status ?? '') !== String(booking.rideStatus ?? '') ||
      String(job?.status ?? '') !== String(booking.parcelStatus ?? '');
    const steps = buildCombinedSteps({
      rideStatus: ride?.status,
      jobStatus: job?.status,
      startedAt: ride?.startedAt,
      pickupOtpVerifiedAt: ride?.pickupOtpVerifiedAt,
      jobPickupVerified: job?.proofOfPickup?.otpVerified === true,
      completedAt: ride?.completedAt,
      jobDeliveredAt: job?.deliveredAt,
    });
    let parcelTracking: Record<string, any> | undefined;
    const storedTracking = job?.tracking ?? {};
    if (
      storedTracking.issuedAt &&
      storedTracking.expiresAt &&
      storedTracking.tokenHash &&
      !storedTracking.revokedAt
    ) {
      try {
        const expiresMs = new Date(storedTracking.expiresAt).getTime();
        if (Number.isFinite(expiresMs) && expiresMs > now.getTime()) {
          const reissued = this.tracking.reissueFromStored({
            jobId: String(job.jobId),
            companyId: String(booking.companyId),
            issuedAt: storedTracking.issuedAt,
            expiresAt: storedTracking.expiresAt,
            env,
          });
          if (reissued.tokenHash === String(storedTracking.tokenHash)) {
            parcelTracking = { token: reissued.token, url: reissued.trackingUrl };
          }
        }
      } catch {
        /* omit non-reissuable tracking link */
      }
    }
    const view: Record<string, any> = {
      combinedId: String(booking.combinedId),
      rideId: String(booking.rideId),
      jobId: String(booking.jobId),
      status,
      rideStatus: String(ride?.status ?? booking.rideStatus ?? ''),
      parcelStatus: String(job?.status ?? booking.parcelStatus ?? ''),
      steps,
      sequence: Array.isArray(booking.sequence) && booking.sequence.length
        ? booking.sequence
        : RIDE_COMBINED_SEQUENCE.map((step) => ({ ...step })),
      policy: booking.policy && Object.keys(booking.policy).length
        ? booking.policy
        : RIDE_COMBINED_POLICY,
      fareBreakdown: booking.fareBreakdown ?? {},
      disclosure: RIDE_COMBINED_DISCLOSURE,
      ride: {
        rideId: String(booking.rideId),
        status: String(ride?.status ?? ''),
        paymentStatus: String(ride?.paymentStatus ?? ''),
        paymentMode: String(ride?.paymentMode ?? ''),
        ...(ride?.distanceKm !== undefined ? { distanceKm: Number(ride.distanceKm) } : {}),
        ...(ride?.durationMin !== undefined ? { durationMin: Number(ride.durationMin) } : {}),
        pickup: ride?.pickup
          ? {
              lat: ride.pickup.lat,
              lng: ride.pickup.lng,
              label: ride.pickup.label ?? ride.pickup.addressLabel ?? 'Pickup',
            }
          : undefined,
        drop: ride?.drop
          ? {
              lat: ride.drop.lat,
              lng: ride.drop.lng,
              label: ride.drop.label ?? ride.drop.addressLabel ?? 'Drop',
            }
          : undefined,
      },
      parcel: {
        jobId: String(booking.jobId),
        status: String(job?.status ?? ''),
        paymentStatus: String(job?.payment?.status ?? ''),
        parcel: job?.parcel
          ? {
              category: job.parcel.category,
              weightKg: job.parcel.weightKg,
              ...(job.parcel.description ? { description: job.parcel.description } : {}),
            }
          : undefined,
        pickup: job?.pickup
          ? {
              lat: job.pickup.geo?.lat,
              lng: job.pickup.geo?.lng,
              label: job.pickup.line1 ?? job.pickup.addressLine1 ?? 'Parcel pickup',
            }
          : undefined,
        drop: job?.drop
          ? {
              lat: job.drop.geo?.lat,
              lng: job.drop.geo?.lng,
              label: job.drop.line1 ?? job.drop.addressLine1 ?? 'Parcel drop',
            }
          : undefined,
        ...(parcelTracking
          ? { trackingToken: parcelTracking.token, trackingUrl: parcelTracking.url }
          : {}),
      },
      ...(booking.riderId ? { riderId: String(booking.riderId) } : {}),
      ...(booking.cancellation ? { cancellation: booking.cancellation } : {}),
      ...(booking.paidAt ? { paidAt: new Date(booking.paidAt).toISOString() } : {}),
      ...(booking.completedAt
        ? { completedAt: new Date(booking.completedAt).toISOString() }
        : status === 'completed'
          ? { completedAt: now.toISOString() }
          : {}),
      createdAt: booking.createdAt
        ? new Date(booking.createdAt).toISOString()
        : now.toISOString(),
      updatedAt: now.toISOString(),
    };
    return { view, status, changed };
  }

  private async syncCombinedDoc(
    booking: any,
    ride: any,
    job: any,
    env: NodeJS.ProcessEnv,
    now: Date,
  ): Promise<void> {
    const derived = await this.buildCombinedView(booking, ride, job, env, now);
    if (!derived.changed) return;
    const timeline = Array.isArray(booking.timeline) ? [...booking.timeline] : [];
    timeline.push({
      status: derived.status,
      at: now.toISOString(),
      ...(derived.status === 'completed' ? { leg: 'both' } : {}),
    });
    await findOneAndUpdateLean(
      this.combined,
      { combinedId: String(booking.combinedId), version: Number(booking.version ?? 0) },
      {
        $set: {
          status: derived.status,
          rideStatus: String(ride?.status ?? ''),
          parcelStatus: String(job?.status ?? ''),
          timeline,
          ...(derived.status === 'completed' && !booking.completedAt
            ? { completedAt: now }
            : {}),
          ...((derived.status === 'partially_completed' ||
            derived.status === 'parcel_only_in_progress') &&
          !booking.partialFailureAt
            ? { partialFailureAt: now }
            : {}),
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
  }

  /** GET /portal/rides/:id/combined - derived status, steps, breakdown and tracking. */
  async getCombined(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    options: RideCombinedOptions = {},
  ): Promise<Record<string, any>> {
    const identity = this.identity(customer);
    const rideId = clean(rideIdInput);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertRidesEnabled(env);
    const booking = await findOneLean(this.combined, {
      companyId: identity.companyId,
      rideId,
    });
    if (!booking) {
      throw new NotFoundException({
        code: 'RIDE_COMBINED_NOT_FOUND',
        message: 'No combined Ride + Parcel booking exists for this ride',
        rideId,
      });
    }
    if (String(booking.customerId) !== identity.customerId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Only the booking customer can view this combined trip',
        rideId,
      });
    }
    const [ride, job] = await Promise.all([
      findOneLean(this.rides, { companyId: identity.companyId, rideId }),
      findOneLean(this.jobs, { companyId: identity.companyId, jobId: String(booking.jobId) }),
    ]);
    const derived = await this.buildCombinedView(booking, ride, job, env, now);
    if (derived.changed) {
      await this.syncCombinedDoc(booking, ride, job, env, now);
    }
    return derived.view;
  }

  /**
   * POST /portal/rides/:id/combined/cancel - pre-pickup only.
   * Policy: ride cancelled before pickup cancels the parcel leg too; once the
   * ride has started or the parcel has been picked up the partial-failure
   * policy applies instead (409 with policy details).
   */
  async cancelCombined(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    options: RideCombinedOptions = {},
  ): Promise<Record<string, any>> {
    const identity = this.identity(customer);
    const rideId = clean(rideIdInput);
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    this.assertCombinedFlag(env);
    const booking = await findOneLean(this.combined, {
      companyId: identity.companyId,
      rideId,
    });
    if (!booking) {
      throw new NotFoundException({
        code: 'RIDE_COMBINED_NOT_FOUND',
        message: 'No combined Ride + Parcel booking exists for this ride',
        rideId,
      });
    }
    if (String(booking.customerId) !== identity.customerId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Only the booking customer can cancel this combined trip',
        rideId,
      });
    }
    const [ride, job] = await Promise.all([
      findOneLean(this.rides, { companyId: identity.companyId, rideId }),
      findOneLean(this.jobs, { companyId: identity.companyId, jobId: String(booking.jobId) }),
    ]);
    const derivedStatus = evaluateCombinedStatus({
      rideStatus: ride?.status,
      jobStatus: job?.status,
    });
    if (derivedStatus === 'cancelled') {
      return { ...(await this.buildCombinedView(booking, ride, job, env, now)).view, replayed: true };
    }
    if (derivedStatus === 'completed' || derivedStatus === 'partially_completed') {
      throw new ConflictException({
        code: 'RIDE_COMBINED_ALREADY_COMPLETED',
        message: 'Combined trip is already completed/partially completed and cannot be cancelled',
        rideId,
        combinedId: String(booking.combinedId),
        status: derivedStatus,
      });
    }
    const rideStatus = String(ride?.status ?? '');
    const jobStatus = String(job?.status ?? '');
    const started =
      Boolean(ride?.startedAt) ||
      ['in_progress', 'arrived_drop', 'payment_pending', 'completed'].includes(rideStatus) ||
      ['picked_up', 'in_transit', 'arrived_drop', 'delivered', 'closed'].includes(jobStatus);
    if (started) {
      throw new ConflictException({
        code: 'RIDE_COMBINED_ALREADY_STARTED',
        reasonCode: 'PARTIAL_FAILURE_POLICY_APPLIES',
        message:
          'Combined trip has started; partial-failure policy applies (complete the active leg or use per-leg cancellation).',
        rideId,
        combinedId: String(booking.combinedId),
        rideStatus,
        parcelStatus: jobStatus,
        policy: RIDE_COMBINED_POLICY,
      });
    }
    const actorId = identity.userId ?? identity.customerId;
    // Cancel the parcel leg first (no charge before pickup), then the ride leg.
    if (
      ['booked', 'searching_rider', 'rider_assigned', 'en_route_pickup', 'arrived_pickup'].includes(
        jobStatus,
      )
    ) {
      try {
        await this.jobsState.transitionJob({
          jobId: String(booking.jobId),
          companyId: identity.companyId,
          from: jobStatus as any,
          to: 'cancelled_by_customer',
          actor: { type: 'customer', id: identity.customerId },
          ...(job?.assignment?.leaseToken
            ? { leaseToken: String(job.assignment.leaseToken) }
            : {}),
          reason: 'combined_cancelled_by_customer',
          note: 'Combined Ride + Parcel cancelled before pickup; parcel leg cancelled with ride',
          now,
        });
      } catch (error: any) {
        throw new ConflictException({
          code: 'RIDE_COMBINED_CANCEL_FAILED',
          reasonCode: 'PARCEL_CANCEL_FAILED',
          message: String(error?.message ?? 'Parcel leg could not be cancelled'),
          rideId,
          jobId: String(booking.jobId),
        });
      }
      await this.assignments.updateMany(
        { companyId: identity.companyId, jobId: String(booking.jobId), isActive: true },
        {
          $set: {
            status: 'cancelled_by_customer',
            isActive: false,
            endedAt: now,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
      );
    }
    let rideCancelResult: Record<string, any> | null = null;
    try {
      rideCancelResult = await this.rideCancel.cancelByCustomer(
        customer,
        rideId,
        { reasonCode: 'changed_plan' } as any,
        { now, env },
      );
    } catch (error: any) {
      throw new ConflictException({
        code: 'RIDE_COMBINED_CANCEL_FAILED',
        reasonCode: 'RIDE_CANCEL_FAILED',
        message: String(error?.message ?? 'Ride leg could not be cancelled'),
        rideId,
        jobId: String(booking.jobId),
      });
    }
    const timeline = Array.isArray(booking.timeline) ? [...booking.timeline] : [];
    timeline.push({
      status: 'cancelled',
      at: now.toISOString(),
      leg: 'both',
      note: 'Cancelled by customer before pickup under combined policy',
    });
    const updated = await findOneAndUpdateLean(
      this.combined,
      { combinedId: String(booking.combinedId), version: Number(booking.version ?? 0) },
      {
        $set: {
          status: 'cancelled',
          cancelledAt: now,
          cancellation: {
            cancelledBy: 'customer',
            policy: RIDE_COMBINED_POLICY.rideCancelledBeforePickup,
            at: now.toISOString(),
            rideCancelled: true,
            parcelCancelled: true,
          },
          timeline,
          updatedAt: now,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    await this.writeAudit({
      companyId: identity.companyId,
      actorId,
      action: 'rides.combined.cancelled',
      entity: 'rides.combinedBooking',
      entityId: String(booking.combinedId),
      before: { status: String(booking.status), rideStatus, parcelStatus: jobStatus },
      after: {
        status: 'cancelled',
        policy: RIDE_COMBINED_POLICY.rideCancelledBeforePickup,
        rideId,
        jobId: String(booking.jobId),
        rideCancelStatus: rideCancelResult?.status ?? null,
      },
    });
    const freshRide = await findOneLean(this.rides, {
      companyId: identity.companyId,
      rideId,
    });
    const freshJob = await findOneLean(this.jobs, {
      companyId: identity.companyId,
      jobId: String(booking.jobId),
    });
    return (await this.buildCombinedView(updated ?? booking, freshRide, freshJob, env, now)).view;
  }
}
