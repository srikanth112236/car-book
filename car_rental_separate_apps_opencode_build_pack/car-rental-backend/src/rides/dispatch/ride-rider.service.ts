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
import type { RideOfferDeclineDto } from '../contracts/rider-ride.dto';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import { RideOffer, type RideOfferDocument } from './schemas/ride-offer.schema';
import { RideAssignment, type RideAssignmentDocument } from './schemas/ride-assignment.schema';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import {
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
} from '../rides/ride-store.utils';
import { toRideActionAck, toRideDto, toRideOfferDto } from '../rides/ride-view';
import { RIDE_OFFER_STATUSES } from './ride-offer-state';
import { RideDispatchService } from './ride-dispatch.service';
import { resolveRideRewaveOnDecline } from './ride-lifecycle.rules';

/** Local Rides rider offer/active-ride read & decline service (Phase 2.3). */
@Injectable()
export class RideRiderService {
  constructor(
    @InjectModel(RideOffer.name) private readonly offers: Model<RideOfferDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly dispatch?: RideDispatchService,
  ) {}

  private identity(rider: RideRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(rider?.companyId || '').trim();
    const riderId = String(rider?.riderId || '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, riderId };
  }

  async listOffers(rider: RideRiderPrincipal, options: { now?: Date } = {}): Promise<Record<string, any>[]> {
    const { companyId, riderId } = this.identity(rider);
    const now = normalizeNow(options.now);
    const rows = await findManyLean(
      this.offers,
      { companyId, riderId, status: 'sent' },
      undefined,
      { sort: { sentAt: -1 } },
    );
    return rows
      .filter((offer) => {
        const expires = offer.expiresAt ? new Date(String(offer.expiresAt)) : null;
        return !expires || !Number.isFinite(expires.getTime()) || expires.getTime() > now.getTime();
      })
      .map((offer) => toRideOfferDto(offer));
  }

  async declineOffer(
    rider: RideRiderPrincipal,
    offerId: string,
    dto: RideOfferDeclineDto | Record<string, any>,
    options: { now?: Date; env?: NodeJS.ProcessEnv } = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const id = String(offerId || '').trim();
    if (!id) throw new BadRequestException('offerId is required');
    const reasonCode = String((dto as any)?.reasonCode || '').trim();
    if (!reasonCode) throw new BadRequestException('reasonCode is required');
    if (reasonCode.length > 64) throw new BadRequestException('reasonCode must be 64 characters or fewer');
    const now = normalizeNow(options.now);

    const offer = await findOneLean(this.offers, { companyId, offerId: id });
    if (!offer) throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride offer not found', offerId: id });
    if (String(offer.riderId) !== riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride offer belongs to another driver' });
    }
    const status = String(offer.status);
    if (status === 'declined') {
      return toRideActionAck({ rideId: offer.rideId, status: 'declined', message: 'Ride offer already declined' });
    }
    if (status === 'accepted') {
      throw new ConflictException({
        code: 'RIDE_OFFER_ALREADY_TAKEN',
        message: 'Ride offer was already accepted by another driver',
        offerId: id,
      });
    }
    if (status !== 'sent') {
      throw new ConflictException({
        code: 'RIDE_OFFER_EXPIRED',
        message: 'Ride offer is no longer available',
        offerId: id,
        offerStatus: status,
      });
    }
    const expires = offer.expiresAt ? new Date(String(offer.expiresAt)) : null;
    if (expires && Number.isFinite(expires.getTime()) && expires.getTime() <= now.getTime()) {
      await findOneAndUpdateLean(
        this.offers,
        { companyId, offerId: id, riderId, status: 'sent' },
        { $set: { status: 'expired', expiredAt: now }, $inc: { version: 1 } },
      );
      throw new ConflictException({ code: 'RIDE_OFFER_EXPIRED', message: 'Ride offer has expired', offerId: id });
    }

    const updated = await findOneAndUpdateLean(
      this.offers,
      { companyId, offerId: id, riderId, status: 'sent' },
      {
        $set: {
          status: 'declined',
          declinedAt: now,
          respondedAt: now,
          declineReason: reasonCode,
        },
        $inc: { version: 1 },
      },
      { new: true },
    );
    if (!updated) {
      const fresh = await findOneLean(this.offers, { companyId, offerId: id });
      if (fresh && String(fresh.status) === 'declined') {
        return toRideActionAck({ rideId: fresh.rideId, status: 'declined', message: 'Ride offer already declined' });
      }
      if (fresh && String(fresh.status) === 'accepted') {
        throw new ConflictException({
          code: 'RIDE_OFFER_ALREADY_TAKEN',
          message: 'Ride offer was already accepted by another driver',
          offerId: id,
        });
      }
      throw new ConflictException({
        code: 'RIDE_OFFER_EXPIRED',
        message: 'Ride offer is no longer available',
        offerId: id,
        offerStatus: fresh?.status ?? null,
      });
    }
    if (this.audit) {
      try {
        await this.audit.write({
          companyId,
          actorId: riderId,
          action: 'rides.offer.declined',
          entity: 'rides.offer',
          entityId: id,
          before: { status: 'sent' },
          after: { status: 'declined', rideId: updated.rideId, reasonCode },
        });
      } catch {
        /* audit best-effort in unit harness */
      }
    }
    const env = options.env ?? process.env;
    if (this.dispatch && resolveRideRewaveOnDecline(env)) {
      try {
        await this.dispatch.advanceDispatch({
          companyId,
          rideId: String(updated.rideId),
          now,
          env,
          actor: { type: 'rider', id: riderId },
        });
      } catch {
        /* decline is persisted; the expiry/re-wave ticker retries dispatch */
      }
    }
    return toRideActionAck({ rideId: updated.rideId, status: 'declined' });
  }

  async getActiveRide(rider: RideRiderPrincipal): Promise<Record<string, any>> {
    const { companyId, riderId } = this.identity(rider);
    const assignment = await findOneLean(this.assignments, { companyId, riderId, isActive: true });
    if (!assignment) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'No active ride for this driver' });
    }
    const ride = await findOneLean(this.rides, { companyId, rideId: assignment.rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Active ride not found' });
    }
    return toRideDto(ride, { now: new Date() });
  }

  /** Exposed for tests/wiring: valid offer statuses are the locked lifecycle set. */
  static offerStatuses(): readonly string[] {
    return RIDE_OFFER_STATUSES;
  }
}
