import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { RiderAvailability } from '../../delivery/riders/schemas/rider-availability.schema';
import type { RideCancelRequestDto } from '../contracts/ride.dto';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { planRideTransition } from './ride-state';
import {
  buildRideCancellationSnapshot,
  evaluateRideCancellation,
  type RideCancellationActor,
  type RideDriverMovementEvidence,
} from './ride-cancel.rules';
import { Ride, type RideDocument } from './schemas/ride.schema';
import { RideAssignment, type RideAssignmentDocument } from '../dispatch/schemas/ride-assignment.schema';
import { RideOffer, type RideOfferDocument } from '../dispatch/schemas/ride-offer.schema';
import {
  findOneLean,
  normalizeNow,
  toPlain,
  updateOneModel,
} from './ride-store.utils';
import { toRideCancellationResultDto, toRideDto } from './ride-view';
import { RideDispatchService } from '../dispatch/ride-dispatch.service';
import { resolveRideRematchOnDriverCancel } from '../dispatch/ride-lifecycle.rules';

export interface RideCancelOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  driverMovement?: RideDriverMovementEvidence | null;
  /** Override driver-cancel re-match policy for this call. */
  rematch?: boolean;
}

async function updateManySafe(model: any, filter: Record<string, any>, update: Record<string, any>): Promise<number> {
  if (!model) return 0;
  try {
    if (typeof model.updateMany === 'function') {
      const result = await model.updateMany(filter, update);
      return Number(result?.modifiedCount ?? result?.nModified ?? 0);
    }
    if (typeof model.updateOne === 'function') {
      const result = await model.updateOne(filter, update);
      return Number(result?.modifiedCount ?? result?.nModified ?? 0);
    }
  } catch {
    /* best-effort release/cleanup */
  }
  return 0;
}

/**
 * Local Rides cancellation service v1 (Phase 2.3).
 *
 * Applies pure cancellation policy, validates the locked transition, updates
 * the ride with optimistic locking (realtime event + timeline + audit), frees
 * active assignments/leases, cancels open offers and restores driver
 * availability to ONLINE.
 */
@Injectable()
export class RideCancelService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @InjectModel(RideOffer.name) private readonly offers: Model<RideOfferDocument>,
    @Optional() @InjectModel(RiderAvailability.name) private readonly availabilities?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly dispatch?: RideDispatchService,
  ) {}

  async cancelByCustomer(
    customer: RideCustomerPrincipal,
    rideId: string,
    dto: RideCancelRequestDto,
    options: RideCancelOptions = {},
  ): Promise<Record<string, any>> {
    const companyId = String(customer?.companyId || '').trim();
    const customerId = String(customer?.customerId || '').trim();
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    const ride = await this.loadRide(companyId, rideId);
    if (String(ride.customerId || '') !== customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Not allowed to cancel this ride' });
    }
    return this.cancelRide({
      ride,
      companyId,
      cancelledBy: 'customer',
      actorId: customerId,
      dto,
      now: normalizeNow(options.now),
      driverMovement: options.driverMovement,
    });
  }

  async cancelByRider(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: RideCancelRequestDto,
    options: RideCancelOptions = {},
  ): Promise<Record<string, any>> {
    const companyId = String(rider?.companyId || '').trim();
    const riderId = String(rider?.riderId || '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    const ride = await this.loadRide(companyId, rideId);
    const assignedRiderId = String(ride.assignment?.riderId || '').trim();
    if (assignedRiderId !== riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride is not assigned to this driver' });
    }
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const result = await this.cancelRide({
      ride,
      companyId,
      cancelledBy: 'driver',
      actorId: riderId,
      dto,
      now,
      driverMovement: options.driverMovement,
    });
    const shouldRematch = options.rematch === true || (options.rematch !== false && resolveRideRematchOnDriverCancel(env));
    if (shouldRematch && this.dispatch) {
      try {
        const reopened = await this.dispatch.reopenForRematch({
          companyId,
          rideId: String(ride.rideId),
          now,
          env,
          reasonCode: dto.reasonCode,
          excludeRiderIds: [riderId],
          actor: { type: 'driver', id: riderId },
        });
        if (reopened.reopened && reopened.ride) {
          return { ...result, ride: toRideDto(reopened.ride) };
        }
      } catch {
        /* keep the cancelled_by_driver outcome when re-match cannot start */
      }
    }
    return result;
  }

  private async loadRide(companyId: string, rideId: string): Promise<any> {
    const id = String(rideId || '').trim();
    if (!id) throw new BadRequestException('rideId is required');
    const ride = await findOneLean(this.rides, { companyId, rideId: id });
    if (!ride) throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId: id });
    return ride;
  }

  private async cancelRide(args: {
    ride: any;
    companyId: string;
    cancelledBy: RideCancellationActor;
    actorId: string;
    dto: RideCancelRequestDto;
    now: Date;
    driverMovement?: RideDriverMovementEvidence | null;
  }): Promise<Record<string, any>> {
    const { ride, companyId, cancelledBy, actorId, dto, now } = args;
    const reasonCode = String(dto?.reasonCode || '').trim();
    if (!reasonCode) throw new BadRequestException('reasonCode is required');
    const note = dto?.note !== undefined && dto?.note !== null ? String(dto.note).trim() : undefined;

    const evaluation = evaluateRideCancellation({
      ride,
      cancelledBy,
      now,
      policy: ride.cancellationPolicy,
      reasonCode,
      driverMovement: args.driverMovement ?? null,
    });
    const snapshot = buildRideCancellationSnapshot(evaluation, {
      reasonCode,
      ...(note ? { note } : {}),
      actorId,
      now,
    });
    const planned = planRideTransition({
      ride,
      to: evaluation.toStatus,
      actor: { type: cancelledBy === 'customer' ? 'customer' : 'rider', id: actorId },
      reasonCode,
      ...(note ? { note } : {}),
      patch: { cancellation: snapshot },
      now,
    });
    const fromVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const updateSet: Record<string, any> = {
      status: planned.ride.status,
      timeline: planned.ride.timeline,
      events: planned.ride.events,
      version: planned.ride.version,
      eventSequence: planned.ride.eventSequence,
      cancellation: snapshot,
    };
    if (planned.ride.assignment !== undefined) updateSet.assignment = planned.ride.assignment;
    if (planned.ride.cancelledAt) updateSet.cancelledAt = planned.ride.cancelledAt;

    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId: ride.rideId, status: evaluation.fromStatus, version: fromVersion },
      { $set: updateSet },
    );
    if (modified === 0) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_CHANGED',
        message: 'Ride changed before cancellation completed',
        rideId: ride.rideId,
      });
    }

    // Release active assignment + revoke lease, cancel open offers, free availability.
    const assignmentId = String(ride.assignment?.assignmentId || '').trim() || undefined;
    await updateManySafe(
      this.assignments,
      { companyId, rideId: ride.rideId, isActive: true },
      {
        $set: {
          status: evaluation.toStatus,
          isActive: false,
          endedAt: now,
          leaseRevokedAt: now,
          leaseRevokeReason: reasonCode,
        },
        $inc: { version: 1 },
      },
    );
    await updateManySafe(
      this.offers,
      { companyId, rideId: ride.rideId, status: 'sent' },
      {
        $set: { status: 'cancelled', cancelledAt: now, cancelReason: reasonCode },
        $inc: { version: 1 },
      },
    );
    if (this.availabilities && ride.assignment?.riderId) {
      const riderId = String(ride.assignment.riderId);
      await updateManySafe(
        this.availabilities,
        {
          companyId,
          riderId,
          $or: [
            { activeJobId: ride.rideId },
            ...(assignmentId ? [{ activeAssignmentId: assignmentId }] : []),
          ],
        },
        {
          $set: { status: 'ONLINE' },
          $unset: { activeJobId: 1, activeAssignmentId: 1 },
          $inc: { version: 1 },
        },
      );
    }

    if (this.audit) {
      try {
        await this.audit.write({
          companyId,
          actorId,
          action: 'rides.ride.cancel',
          entity: 'rides.ride',
          entityId: String(ride.rideId),
          before: { status: evaluation.fromStatus, version: fromVersion },
          after: {
            status: evaluation.toStatus,
            version: planned.ride.version,
            feePaise: evaluation.feePaise,
            refundDuePaise: evaluation.refundDuePaise,
            driverCompensationPaise: evaluation.driverCompensationPaise,
            waived: evaluation.waived,
            ...(evaluation.waiverReason ? { waiverReason: evaluation.waiverReason } : {}),
            reasonCode,
          },
        });
      } catch {
        /* audit best-effort in unit harness */
      }
    }

    const updatedRide = toPlain(planned.ride) ?? planned.ride;
    return toRideCancellationResultDto({
      ride: updatedRide,
      cancelledBy,
      feePaise: evaluation.feePaise,
      refundDuePaise: evaluation.refundDuePaise,
      driverCompensationPaise: evaluation.driverCompensationPaise,
      policySnapshot: {
        ...evaluation.policySnapshot,
        waived: evaluation.waived,
        ...(evaluation.waiverReason ? { waiverReason: evaluation.waiverReason } : {}),
        computedAt: evaluation.computedAt,
      },
    });
  }
}
