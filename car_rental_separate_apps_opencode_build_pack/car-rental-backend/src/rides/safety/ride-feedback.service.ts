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
import { MilestoneOutboxService } from '../../delivery/rewards/milestone-outbox.service';
import {
  MILESTONE_OUTBOX_TYPES,
  deterministicOutboxEventId,
} from '../../delivery/rewards/milestone-engine.rules';
import { Rider } from '../../delivery/riders/schemas/rider.schema';
import type { RideRateRequestDto } from '../contracts/ride.dto';
import type { RideSmoothDriverSignalRequestDto } from '../contracts/rider-ride.dto';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { findOneLean, updateOneModel } from '../rides/ride-store.utils';
import {
  RIDE_RATING_ELIGIBLE_STATUSES,
  RIDE_SMOOTH_SIGNAL_ACCEPT_STATUSES,
  RIDE_SMOOTH_SIGNAL_DISCLOSURE,
  RIDE_SMOOTH_SIGNAL_MAX_STORED,
  applyRideRatingAggregate,
  normalizeRideRatingInput,
  normalizeRideSmoothDriverSignals,
} from './ride-safety.rules';

export interface RideFeedbackOptions {
  now?: Date;
}

function clean(value: unknown, label: string, max = 160): string {
  const text = typeof value === 'string' ? value.trim() : String(value ?? '').trim();
  if (!text) throw new BadRequestException(`${label} is required`);
  if (text.length > max) throw new BadRequestException(`${label} is too long`);
  return text;
}

/**
 * Local Rides post-ride rating/review + smooth-driver signal ingestion
 * (Phase 6.5).
 *
 * Ratings are one-per-ride and update the assigned rider's aggregate rating.
 * Smooth-driver signals are an inert ingestion point (stored capped on the
 * ride, no penalty/rating/dispatch enforcement).
 */
@Injectable()
export class RideFeedbackService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly milestoneOutbox?: MilestoneOutboxService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit is best-effort */
    }
  }

  private customerScope(customer: RideCustomerPrincipal): { companyId: string; customerId: string } {
    const companyId = String(customer?.companyId || '').trim();
    const customerId = String(customer?.customerId || '').trim();
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    return { companyId, customerId };
  }

  private riderScope(rider: RideRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String((rider as any)?.companyId || '').trim();
    const riderId = String((rider as any)?.riderId || '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, riderId };
  }

  async rateRide(
    customer: RideCustomerPrincipal,
    rideIdInput: string,
    dto: RideRateRequestDto | Record<string, any>,
    options: RideFeedbackOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, customerId } = this.customerScope(customer);
    const rideId = clean(rideIdInput, 'rideId', 120);
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    if (String(ride.customerId || '') !== customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride does not belong to this customer' });
    }
    const status = String(ride.status || '');
    if (!(RIDE_RATING_ELIGIBLE_STATUSES as readonly string[]).includes(status)) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_RATING_REQUIRES_COMPLETED_RIDE',
        message: `Rating requires a completed ride (status ${status})`,
        rideId,
        status,
      });
    }
    const normalized = normalizeRideRatingInput(dto as Record<string, any>);
    if (ride.rating !== undefined && ride.rating !== null) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_ALREADY_RATED',
        message: 'This ride has already been rated',
        rideId,
      });
    }
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const modified = await updateOneModel(
      this.rides,
      {
        companyId,
        rideId,
        customerId,
        status: { $in: [...RIDE_RATING_ELIGIBLE_STATUSES] },
        rating: { $exists: false },
      },
      {
        $set: {
          rating: normalized.rating,
          ratedAt: now,
          ratingTags: normalized.tags,
          ...(normalized.comment ? { ratingComment: normalized.comment } : {}),
        },
      },
    );
    if (modified === 0) {
      const fresh = await findOneLean(this.rides, { companyId, rideId });
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode:
          fresh?.rating !== undefined && fresh?.rating !== null ? 'RIDE_ALREADY_RATED' : 'RIDE_CHANGED',
        message:
          fresh?.rating !== undefined && fresh?.rating !== null
            ? 'This ride has already been rated'
            : 'Ride changed before rating could be recorded',
        rideId,
      });
    }
    const riderId = String(ride.assignment?.riderId || '').trim();
    if (riderId && this.riders) {
      try {
        const rider = await findOneLean(this.riders, { companyId, riderId });
        if (rider) {
          const next = applyRideRatingAggregate(
            { rating: rider.rating, ratingCount: rider.ratingCount },
            normalized.rating,
          );
          await updateOneModel(
            this.riders,
            { companyId, riderId },
            { $set: { rating: next.rating, ratingCount: next.ratingCount } },
          );
        }
      } catch {
        /* aggregate update never blocks a recorded customer rating */
      }
    }
    if (riderId && this.milestoneOutbox) {
      const completedAtRaw = ride.completedAt ? new Date(ride.completedAt) : null;
      const completedAt =
        completedAtRaw && Number.isFinite(completedAtRaw.getTime())
          ? completedAtRaw.toISOString()
          : undefined;
      try {
        await this.milestoneOutbox.appendEvent({
          eventId: deterministicOutboxEventId({
            type: MILESTONE_OUTBOX_TYPES.ratingSubmitted,
            companyId,
            subjectKey: rideId,
          }),
          companyId,
          type: MILESTONE_OUTBOX_TYPES.ratingSubmitted,
          payload: {
            rideId,
            riderId,
            customerId,
            service: 'ride',
            rating: normalized.rating,
            ratedAt: now.toISOString(),
            ...(completedAt ? { completedAt } : {}),
          },
          now,
        });
      } catch {
        /* rating is recorded; outbox append is retried by reconciler */
      }
    }
    await this.writeAudit({
      companyId,
      actorId: customerId,
      action: 'rides.ride.rated',
      entity: 'rides.ride',
      entityId: rideId,
      after: {
        rideId,
        riderId: riderId || null,
        rating: normalized.rating,
        hasComment: Boolean(normalized.comment),
        tagCount: normalized.tags.length,
        ratedAt: now.toISOString(),
      },
    });
    return {
      ok: true,
      rideId,
      status: 'rated',
      message: 'Rating submitted',
    };
  }

  async rateCustomer(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    dto: RideRateRequestDto | Record<string, any>,
    options: RideFeedbackOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderScope(rider);
    const rideId = clean(rideIdInput, 'rideId', 120);
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    if (String(ride.assignment?.riderId || '').trim() !== riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride is not assigned to this driver' });
    }
    const status = String(ride.status || '');
    if (!(RIDE_RATING_ELIGIBLE_STATUSES as readonly string[]).includes(status) && status !== 'payment_pending') {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_RATING_REQUIRES_COMPLETED_RIDE',
        message: `Rating requires a completed ride (status ${status})`,
        rideId,
        status,
      });
    }
    const normalized = normalizeRideRatingInput(dto as Record<string, any>);
    if (ride.customerRating !== undefined && ride.customerRating !== null) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'CUSTOMER_ALREADY_RATED',
        message: 'Customer has already been rated for this ride',
        rideId,
      });
    }
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const modified = await updateOneModel(
      this.rides,
      {
        companyId,
        rideId,
        customerRating: { $exists: false },
      },
      {
        $set: {
          customerRating: normalized.rating,
          customerRatedAt: now,
          customerRatingTags: normalized.tags,
          ...(normalized.comment ? { customerRatingComment: normalized.comment } : {}),
        },
      },
    );
    if (modified === 0) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'CUSTOMER_ALREADY_RATED',
        message: 'Customer has already been rated for this ride',
        rideId,
      });
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'rides.customer.rated',
      entity: 'rides.ride',
      entityId: rideId,
      after: {
        rideId,
        customerId: String(ride.customerId || '') || null,
        rating: normalized.rating,
        hasComment: Boolean(normalized.comment),
        tagCount: normalized.tags.length,
        ratedAt: now.toISOString(),
      },
    });
    return {
      ok: true,
      rideId,
      status: 'customer_rated',
      message: 'Customer rating submitted',
    };
  }

  async ingestSmoothDriverSignals(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    dto: RideSmoothDriverSignalRequestDto | Record<string, any>,
    options: RideFeedbackOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderScope(rider);
    const rideId = clean(rideIdInput, 'rideId', 120);
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    if (String(ride.assignment?.riderId || '').trim() !== riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride is not assigned to this driver' });
    }
    const status = String(ride.status || '');
    if (!(RIDE_SMOOTH_SIGNAL_ACCEPT_STATUSES as readonly string[]).includes(status)) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_SIGNAL_NOT_ACCEPTED',
        message: `Smooth-driver signals are not accepted for ride status ${status}`,
        rideId,
        status,
      });
    }
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const normalized = normalizeRideSmoothDriverSignals(dto as Record<string, any>, { rideId, now });
    const existing = Array.isArray(ride.smoothDriverSignals) ? ride.smoothDriverSignals : [];
    const existingIds = new Set(existing.map((entry: any) => String(entry?.signalId ?? '')).filter(Boolean));
    const newSignals = normalized.filter((signal) => !existingIds.has(signal.signalId));
    const duplicateCount = normalized.length - newSignals.length;
    const storedCount = Math.min(RIDE_SMOOTH_SIGNAL_MAX_STORED, existing.length + newSignals.length);
    if (newSignals.length === 0) {
      return {
        ok: true,
        rideId,
        acceptedCount: 0,
        receivedCount: normalized.length,
        duplicateCount,
        storedCount: existing.length,
        enforcement: 'none',
        disclosure: RIDE_SMOOTH_SIGNAL_DISCLOSURE,
      };
    }
    const lastSignal = newSignals[newSignals.length - 1];
    const summary = {
      storedCount,
      lastSignalAt: lastSignal.occurredAt,
      lastType: lastSignal.type,
      lastIngestedAt: now.toISOString(),
      enforcement: 'none',
      disclosure: RIDE_SMOOTH_SIGNAL_DISCLOSURE,
    };
    const modified = await updateOneModel(
      this.rides,
      {
        companyId,
        rideId,
        'assignment.riderId': riderId,
        status: { $in: [...RIDE_SMOOTH_SIGNAL_ACCEPT_STATUSES] },
      },
      {
        $push: {
          smoothDriverSignals: {
            $each: newSignals,
            $slice: -RIDE_SMOOTH_SIGNAL_MAX_STORED,
          },
        },
        $set: { smoothDriverSummary: summary },
      },
    );
    if (modified === 0) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_SIGNAL_NOT_ACCEPTED',
        message: 'Ride changed before smooth-driver signals could be stored',
        rideId,
      });
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'rides.smooth_driver_signals.ingested',
      entity: 'rides.ride',
      entityId: rideId,
      after: {
        rideId,
        riderId,
        acceptedCount: newSignals.length,
        receivedCount: normalized.length,
        duplicateCount,
        storedCount,
        signalTypes: [...new Set(newSignals.map((signal) => signal.type))],
        enforcement: 'none',
      },
    });
    return {
      ok: true,
      rideId,
      acceptedCount: newSignals.length,
      receivedCount: normalized.length,
      duplicateCount,
      storedCount,
      enforcement: 'none',
      disclosure: RIDE_SMOOTH_SIGNAL_DISCLOSURE,
    };
  }
}
