import {
  ConflictException,
  Injectable,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  DeliveryAssignment,
  DeliveryAssignmentDocument,
} from '../../delivery/dispatch/schemas/delivery-assignment.schema';
import { DeliveryJobStateMachineService } from '../../delivery/jobs/delivery-job-state.service';
import { DeliveryJob, DeliveryJobDocument } from '../../delivery/jobs/schemas/delivery-job.schema';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { createDoc, findOneAndUpdateLean, findOneLean, updateOneModel } from '../rides/ride-store.utils';
import {
  RIDE_COMBINED_POLICY,
  RIDE_COMBINED_SEQUENCE,
  buildCombinedSteps,
} from './ride-combined.rules';
import {
  CombinedBooking,
  type CombinedBookingDocument,
} from './schemas/combined-booking.schema';

export interface CombinedAssignmentOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value ?? '').trim();
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function leaseTtlSeconds(env: NodeJS.ProcessEnv): number {
  const raw = Number(env?.DELIVERY_ASSIGNMENT_LEASE_TTL_SECONDS);
  if (!Number.isFinite(raw) || raw <= 0) return 3600;
  return Math.min(86400, Math.max(60, Math.trunc(raw)));
}

const RIDE_PICKUP_DONE_STATUSES = new Set([
  'in_progress',
  'arrived_drop',
  'payment_pending',
  'completed',
  'closed',
]);
const RIDE_DELIVERY_ALLOWED_STATUSES = new Set([
  'completed',
  'closed',
  'cancelled_by_customer',
  'cancelled_by_driver',
  'no_driver_found',
  'expired',
]);

/**
 * Cross-leg orchestration hooks for combined Ride + Parcel (P2.2).
 *
 * Owned by a low-level module (no dependency on RideLifecycleModule or
 * DeliveryRiderFlowModule) so ride accept/dispatch/trip and delivery rider
 * flow can all inject it without circular module graphs.
 */
@Injectable()
export class CombinedAssignmentService {
  constructor(
    @InjectModel(CombinedBooking.name)
    private readonly combined: Model<CombinedBookingDocument>,
    @InjectModel(DeliveryJob.name)
    private readonly jobs: Model<DeliveryJobDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    @InjectModel(Ride.name)
    private readonly rides: Model<RideDocument>,
    private readonly jobsState: DeliveryJobStateMachineService,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort */
    }
  }

  async getByRideId(companyId: string, rideId: string): Promise<any | null> {
    const id = clean(rideId);
    if (!id) return null;
    return findOneLean(this.combined as any, { companyId: clean(companyId), rideId: id });
  }

  async getByJobId(companyId: string, jobId: string): Promise<any | null> {
    const id = clean(jobId);
    if (!id) return null;
    return findOneLean(this.combined as any, { companyId: clean(companyId), jobId: id });
  }

  /** Summary embedded in the ride dispatch offer snapshot (captain offer card). */
  async getOfferCombinedContext(
    companyId: string,
    rideId: string,
  ): Promise<{ booking: any; job: any } | null> {
    const booking = await this.getByRideId(companyId, rideId);
    if (!booking) return null;
    const job = await findOneLean(this.jobs as any, {
      companyId: clean(companyId),
      jobId: String(booking.jobId),
    });
    return { booking, job };
  }

  /** Sanitized combined summary attached to delivery job DTOs/records. */
  async getForJob(companyId: string, jobId: string): Promise<Record<string, any> | null> {
    const booking = await this.getByJobId(companyId, jobId);
    if (!booking) return null;
    return {
      combinedId: String(booking.combinedId),
      rideId: String(booking.rideId),
      jobId: String(booking.jobId),
      status: String(booking.status ?? 'searching_captain'),
      sequence: RIDE_COMBINED_SEQUENCE.map((step) => ({ ...step })),
      policy: RIDE_COMBINED_POLICY,
    };
  }

  /** Parcel pickup OTP/proof requires the passenger pickup OTP verified first. */
  async assertParcelPickupAllowed(input: {
    companyId: string;
    jobId: string;
  }): Promise<any | null> {
    const booking = await this.getByJobId(input.companyId, input.jobId);
    if (!booking) return null;
    const ride = await findOneLean(this.rides as any, {
      companyId: clean(input.companyId),
      rideId: String(booking.rideId),
    });
    const rideStatus = String(ride?.status ?? '');
    const pickupVerified =
      Boolean(ride?.pickupOtpVerifiedAt) ||
      Boolean(ride?.startedAt) ||
      RIDE_PICKUP_DONE_STATUSES.has(rideStatus);
    if (!pickupVerified) {
      throw new ConflictException({
        code: 'COMBINED_SEQUENCE_CONFLICT',
        reasonCode: 'COMBINED_RIDE_PICKUP_REQUIRED',
        message: 'Verify the passenger pickup OTP before parcel pickup OTP/proof',
        jobId: clean(input.jobId),
        rideId: String(booking.rideId),
        combinedId: String(booking.combinedId),
        rideStatus,
      });
    }
    return booking;
  }

  /** Parcel delivery OTP/proof requires the passenger ride leg completed first. */
  async assertParcelDeliveryAllowed(input: {
    companyId: string;
    jobId: string;
  }): Promise<any | null> {
    const booking = await this.getByJobId(input.companyId, input.jobId);
    if (!booking) return null;
    const ride = await findOneLean(this.rides as any, {
      companyId: clean(input.companyId),
      rideId: String(booking.rideId),
    });
    const rideStatus = String(ride?.status ?? '');
    if (!RIDE_DELIVERY_ALLOWED_STATUSES.has(rideStatus)) {
      throw new ConflictException({
        code: 'COMBINED_SEQUENCE_CONFLICT',
        reasonCode: 'COMBINED_RIDE_DROP_REQUIRED',
        message: 'Complete the passenger drop and ride payment before parcel delivery',
        jobId: clean(input.jobId),
        rideId: String(booking.rideId),
        combinedId: String(booking.combinedId),
        rideStatus,
      });
    }
    return booking;
  }

  /** Ride drop OTP requires parcel pickup OTP/proof first (sequential stops). */
  async assertRideDropAllowed(input: {
    companyId: string;
    rideId: string;
  }): Promise<void> {
    const booking = await this.getByRideId(input.companyId, input.rideId);
    if (!booking) return;
    if (!booking.parcelPickedUpAt) {
      throw new ConflictException({
        code: 'COMBINED_SEQUENCE_CONFLICT',
        reasonCode: 'COMBINED_PARCEL_PICKUP_REQUIRED',
        message: 'Pick up the parcel (OTP + photo proof) before dropping the passenger',
        rideId: clean(input.rideId),
        jobId: String(booking.jobId),
        combinedId: String(booking.combinedId),
      });
    }
  }

  /** Record parcel pickup completion on the combined timeline (called after pickup verify). */
  async markParcelPickedUp(input: {
    companyId: string;
    jobId: string;
    now?: Date;
  }): Promise<void> {
    const booking = await this.getByJobId(input.companyId, input.jobId);
    if (!booking) return;
    const now = input.now instanceof Date ? input.now : new Date();
    const timeline = Array.isArray(booking.timeline) ? [...booking.timeline] : [];
    timeline.push({ status: 'parcel_picked_up', at: now.toISOString(), leg: 'parcel' });
    await updateOneModel(
      this.combined as any,
      { companyId: clean(input.companyId), combinedId: String(booking.combinedId) },
      {
        $set: {
          parcelPickedUpAt: booking.parcelPickedUpAt ?? now,
          parcelStatus: 'in_transit',
          timeline,
          updatedAt: now,
        },
      },
    );
  }

  /**
   * Ride offer accepted: bind the linked parcel job to the SAME captain with a
   * delivery assignment + lease so the existing delivery rider flow (OTP/proof)
   * and payout apply unchanged. Idempotent per combined booking.
   */
  async onRideAccepted(input: {
    companyId: string;
    rideId: string;
    riderId: string;
    rideAssignmentId?: string;
    vehicleId?: string;
    now?: Date;
    env?: NodeJS.ProcessEnv;
  }): Promise<Record<string, any> | null> {
    const companyId = clean(input.companyId);
    const rideId = clean(input.rideId);
    const riderId = clean(input.riderId);
    const now = input.now instanceof Date ? input.now : new Date();
    const env = input.env ?? process.env;
    const booking = await this.getByRideId(companyId, rideId);
    if (!booking) return null;
    if (booking.deliveryAssignmentId) return booking;
    const jobId = String(booking.jobId);
    const job = await findOneLean(this.jobs as any, { companyId, jobId });
    if (!job) return booking;
    if (String(job.assignment?.riderId ?? '') === riderId && String(job.status) === 'rider_assigned') {
      const synced = await this.persistAssignment(booking, {
        riderId,
        deliveryAssignmentId: String(job.assignment?.assignmentId ?? booking.deliveryAssignmentId ?? ''),
        rideAssignmentId: input.rideAssignmentId,
        now,
      });
      return synced ?? booking;
    }
    if (String(job.status) !== 'searching_rider' && String(job.status) !== 'booked') {
      throw new ConflictException({
        code: 'COMBINED_JOB_NOT_ASSIGNABLE',
        message: `Linked parcel job is in status '${String(job.status)}' and cannot be bound to the ride pilot`,
        jobId,
        rideId,
        combinedId: String(booking.combinedId),
      });
    }
    const ttl = leaseTtlSeconds(env);
    const leaseToken = randomBytes(18).toString('hex');
    const leaseIssuedAt = now;
    const leaseExpiresAt = new Date(now.getTime() + ttl * 1000);
    const assignmentId = `dasn_comb_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`;
    const assignmentSnapshot = {
      assignmentId,
      riderId,
      status: 'assigned',
      leaseToken,
      leaseIssuedAt: leaseIssuedAt.toISOString(),
      leaseExpiresAt: leaseExpiresAt.toISOString(),
      assignedAt: leaseIssuedAt.toISOString(),
      assignedBy: 'combined_ride',
      reason: 'combined_ride_parcel_bundle',
    };
    await createDoc(this.assignments as any, {
      assignmentId,
      companyId,
      jobId,
      riderId,
      ...(clean(input.vehicleId) ? { vehicleId: clean(input.vehicleId) } : {}),
      status: 'assigned',
      isActive: true,
      leaseToken,
      leaseIssuedAt,
      leaseExpiresAt,
      assignedAt: leaseIssuedAt,
      acceptedAt: leaseIssuedAt,
      assignedBy: 'combined_ride',
      version: 0,
      createdAt: now,
      updatedAt: now,
    });
    if (String(job.status) === 'booked') {
      await this.jobsState.transitionJob({
        jobId,
        companyId,
        from: 'booked',
        to: 'searching_rider',
        actor: { type: 'system', id: 'combined_ride' },
        reason: 'combined_ride_dispatch',
        note: 'Parcel linked to combined ride; awaiting same pilot bind',
        now,
      });
    }
    const combinedSummary = {
      combinedId: String(booking.combinedId),
      rideId,
      rideAssignmentId: input.rideAssignmentId ?? null,
      sequence: RIDE_COMBINED_SEQUENCE.map((step) => ({ ...step })),
      policy: RIDE_COMBINED_POLICY,
    };
    const moved = await this.jobsState.transitionJob({
      jobId,
      companyId,
      from: 'searching_rider',
      to: 'rider_assigned',
      expectedVersion: Number(job.version ?? 0),
      leaseToken,
      actor: { type: 'system', id: 'combined_ride' },
      reason: 'combined_ride_assigned',
      note: `Assigned to combined ride pilot ${riderId}`,
      patch: {
        assignment: assignmentSnapshot,
      },
      payload: {
        combinedId: String(booking.combinedId),
        rideId,
        riderId,
        assignmentId,
        leaseExpiresAt: leaseExpiresAt.toISOString(),
      },
      now,
    });
    await updateOneModel(
      this.jobs as any,
      { companyId, jobId },
      {
        $set: {
          combinedId: String(booking.combinedId),
          combined: combinedSummary,
          updatedAt: now,
        },
      },
    );
    const updated = await this.persistAssignment(booking, {
      riderId,
      deliveryAssignmentId: assignmentId,
      rideAssignmentId: input.rideAssignmentId,
      now,
    });
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'rides.combined.parcel_assigned',
      entity: 'rides.combinedBooking',
      entityId: String(booking.combinedId),
      after: {
        combinedId: String(booking.combinedId),
        rideId,
        jobId,
        riderId,
        deliveryAssignmentId: assignmentId,
        rideAssignmentId: input.rideAssignmentId ?? null,
        jobStatus: String(moved?.status ?? 'rider_assigned'),
        leaseExpiresAt: leaseExpiresAt.toISOString(),
      },
    });
    return updated ?? booking;
  }

  private async persistAssignment(
    booking: any,
    input: {
      riderId: string;
      deliveryAssignmentId?: string;
      rideAssignmentId?: string;
      now: Date;
    },
  ): Promise<any | null> {
    const timeline = Array.isArray(booking.timeline) ? [...booking.timeline] : [];
    timeline.push({ status: 'assigned', at: input.now.toISOString(), riderId: input.riderId });
    return findOneAndUpdateLean(
      this.combined,
      {
        companyId: String(booking.companyId),
        combinedId: String(booking.combinedId),
        version: Number(booking.version ?? 0),
      },
      {
        $set: {
          status: 'assigned',
          riderId: input.riderId,
          ...(input.deliveryAssignmentId
            ? { deliveryAssignmentId: input.deliveryAssignmentId }
            : {}),
          ...(input.rideAssignmentId ? { rideAssignmentId: input.rideAssignmentId } : {}),
          assignedAt: booking.assignedAt ?? input.now,
          timeline,
          updatedAt: input.now,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
  }

  /** Derived step progress for a combined ride/captain view. */
  async stepsForRide(companyId: string, rideId: string): Promise<{
    booking: any | null;
    steps: any[];
  }> {
    const booking = await this.getByRideId(companyId, rideId);
    if (!booking) return { booking: null, steps: [] };
    const [ride, job] = await Promise.all([
      findOneLean(this.rides as any, { companyId: clean(companyId), rideId: clean(rideId) }),
      findOneLean(this.jobs as any, { companyId: clean(companyId), jobId: String(booking.jobId) }),
    ]);
    const steps = buildCombinedSteps({
      rideStatus: ride?.status,
      jobStatus: job?.status,
      startedAt: ride?.startedAt,
      pickupOtpVerifiedAt: ride?.pickupOtpVerifiedAt,
      jobPickupVerified: job?.proofOfPickup?.otpVerified === true,
      completedAt: ride?.completedAt,
      jobDeliveredAt: job?.deliveredAt,
    });
    return { booking, steps };
  }
}

