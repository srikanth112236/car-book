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
import { randomBytes } from 'crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import {
  createAssignmentLease,
  resolveLeaseTtlSeconds,
  validateAssignmentLease,
} from '../../mobility/dispatch/lease';
import { Rider, RiderDocument } from '../../delivery/riders/schemas/rider.schema';
import { RiderAvailability } from '../../delivery/riders/schemas/rider-availability.schema';
import { RiderVehicle } from '../../delivery/riders/schemas/rider-vehicle.schema';
import { planRideTransition } from '../rides/ride-state';
import {
  buildMandatoryPlatformPatch,
  computeUnpaidCashCommissionPaise,
  countCompletedSinceLastPlatform,
  countRecentMandatoryCancels,
  isNextRideMandatoryPlatform,
  isRideMandatoryPlatform,
  isSuspiciousRepeatMandatoryMicroTrip,
} from '../finance/mandatory-platform-pay.rules';
import {
  createDoc,
  deleteOneModel,
  findManyLean,
  findOneAndUpdateLean,
  findOneLean,
  normalizeNow,
  toPlain,
  updateOneModel,
  runRideTransaction,
} from '../rides/ride-store.utils';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { extractRideGeoPoint, haversineMeters } from '../trip/ride-trip.rules';
import { DeliveryDistanceService } from '../../delivery/address/delivery-distance.service';
import {
  evaluateRidePickupCompensationEvidence,
  inspectRidePickupCompensationBaseline,
} from '../pricing/ride-pickup-compensation.rules';
import { RiderComplianceState } from '../compliance/schemas/rider-compliance-state.schema';
import { evaluateRideCompliancePolicy } from '../compliance/rider-compliance.rules';
import { RideOffer, type RideOfferDocument } from './schemas/ride-offer.schema';
import { RideAssignment, type RideAssignmentDocument } from './schemas/ride-assignment.schema';
import { RideRiderLockService } from './ride-lock.service';
import { RidesPresenceService } from '../presence/rides-presence.service';
import { CombinedAssignmentService } from '../combined/combined-assignment.service';
import { RidesMetricsService } from '../observability/rides-metrics.service';
import { RidePushDispatcherService } from '../notifications/ride-push-dispatcher.service';

/**
 * Local Rides atomic offer acceptance (Phase 2.3).
 *
 * Three layers of zero double-booking:
 *  1. Shared mobility AcceptLockService (Redis `SET lock:rider:{riderId} PX NX`
 *     with in-process fallback) serializes accepts per driver.
 *  2. Conditional DB updates: offer claim `status:'sent'` + `expiresAt > now`,
 *     optional availability claim (ONLINE/IDLE + no active job + version),
 *     ride transition `searching_driver -> driver_assigned` guarded by
 *     status + optimistic version, assignment lease token.
 *  3. Unique partial indexes on `ride_assignments` (`rideId`, `riderId`,
 *     `vehicleId` where `isActive:true`) reject any double active assignment
 *     at the database level; duplicate-key errors map to clean 409 codes.
 *
 * Losers get locked 409 codes: RIDE_OFFER_ALREADY_TAKEN,
 * RIDE_OFFER_EXPIRED, RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE,
 * RIDE_VEHICLE_ALREADY_ASSIGNED.
 */

export const DEFAULT_RIDE_ASSIGNMENT_LEASE_TTL_SECONDS = 3600;
export const MIN_RIDE_ASSIGNMENT_LEASE_TTL_SECONDS = 60;
export const MAX_RIDE_ASSIGNMENT_LEASE_TTL_SECONDS = 86400;

export function resolveRideAssignmentLeaseTtlSeconds(
  env: NodeJS.ProcessEnv = process.env,
  override?: number,
): number {
  return resolveLeaseTtlSeconds(env, override, {
    envKey: 'RIDE_ASSIGNMENT_LEASE_TTL_SECONDS',
    defaultSeconds: DEFAULT_RIDE_ASSIGNMENT_LEASE_TTL_SECONDS,
    minSeconds: MIN_RIDE_ASSIGNMENT_LEASE_TTL_SECONDS,
    maxSeconds: MAX_RIDE_ASSIGNMENT_LEASE_TTL_SECONDS,
  });
}

export interface AcceptRideOfferInput {
  companyId: string;
  riderId: string;
  offerId: string;
  idempotencyKey?: string;
  deviceId?: string;
  now?: Date;
  env?: NodeJS.ProcessEnv;
  leaseTtlSeconds?: number;
  lockTtlMs?: number;
  lockWaitMs?: number;
  lockPollMs?: number;
}

export interface AcceptedRideOfferResult {
  accepted: true;
  replayed: boolean;
  offer: any;
  assignment: any;
  ride: any;
  lease: {
    token: string;
    issuedAt: string;
    expiresAt: string;
    ttlSeconds: number;
  };
  siblingsCancelled: number;
  /** Open sibling offers cancelled by this acceptance (Phase 2 inbox notices). */
  siblingOffers?: any[];
}

export interface AssertRideAssignmentLeaseInput {
  companyId: string;
  assignmentId?: string;
  rideId?: string;
  riderId?: string;
  leaseToken: string;
  now?: Date;
}

function clean(value: unknown, label: string): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

function conflict(code: string, message: string, detail: Record<string, any> = {}): ConflictException {
  return new ConflictException({ code, message, ...detail });
}

function newAssignmentId(now: Date): string {
  return `asg_${now.getTime().toString(36)}_${randomBytes(5).toString('hex')}`;
}

@Injectable()
export class RideAcceptService {
  constructor(
    @InjectModel(RideOffer.name) private readonly offers: Model<RideOfferDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    private readonly locks: RideRiderLockService,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() @InjectModel(RiderAvailability.name) private readonly availabilities?: Model<any>,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<RiderDocument>,
    @Optional() @InjectModel(RiderVehicle.name) private readonly vehicles?: Model<any>,
    @Optional() @InjectModel(RiderComplianceState.name) private readonly compliance?: Model<any>,
    @Optional() private readonly distance?: DeliveryDistanceService,
    @Optional() private readonly presence?: RidesPresenceService,
    @Optional() private readonly metrics?: RidesMetricsService,
    @Optional() private readonly combinedHooks?: CombinedAssignmentService,
    @Optional() private readonly notifications?: RidePushDispatcherService,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  private mapDuplicateAssignmentError(error: any): never {
    const keyPattern = error?.keyPattern ?? error?.keyValue ?? {};
    const keys = Object.keys(keyPattern || {});
    if (error?.code === 11000 || keys.length > 0) {
      if (keys.includes('vehicleId')) {
        throw conflict('RIDE_VEHICLE_ALREADY_ASSIGNED', 'Vehicle already has an active ride', {
          reasonCode: 'ACTIVE_VEHICLE_ASSIGNMENT_EXISTS',
        });
      }
      if (keys.includes('riderId')) {
        throw conflict('RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'Driver already has an active ride', {
          reasonCode: 'ACTIVE_RIDER_ASSIGNMENT_EXISTS',
        });
      }
      if (keys.includes('rideId')) {
        throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Ride offer was already accepted by another driver', {
          reasonCode: 'ACTIVE_RIDE_ASSIGNMENT_EXISTS',
        });
      }
      throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Assignment conflict while accepting ride offer');
    }
    throw error;
  }

  private async expireOfferIfDue(offer: any, now: Date): Promise<void> {
    if (String(offer?.status) !== 'sent') return;
    const expires = offer.expiresAt ? new Date(String(offer.expiresAt)) : null;
    if (expires && Number.isFinite(expires.getTime()) && expires.getTime() > now.getTime()) return;
    await findOneAndUpdateLean(
      this.offers,
      { offerId: offer.offerId, companyId: offer.companyId, status: 'sent' },
      { $set: { status: 'expired', expiredAt: now }, $inc: { version: 1 } },
    );
  }

  private async throwTerminalOfferConflict(offer: any, companyId: string, now: Date): Promise<never> {
    const status = String(offer?.status ?? '');
    if (status === 'accepted') {
      throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Ride offer was already accepted by another driver', {
        offerId: offer?.offerId,
      });
    }
    if (status === 'expired') {
      throw conflict('RIDE_OFFER_EXPIRED', 'Ride offer has expired', { offerId: offer?.offerId });
    }
    if (status === 'declined' || status === 'cancelled') {
      throw conflict('RIDE_OFFER_EXPIRED', 'Ride offer is no longer available', {
        offerId: offer?.offerId,
        offerStatus: status,
      });
    }
    const fresh = await findOneLean(this.offers, { companyId, offerId: offer?.offerId });
    if (fresh && String(fresh.status) === 'accepted') {
      throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Ride offer was already accepted by another driver', {
        offerId: offer?.offerId,
      });
    }
    if (fresh && String(fresh.status) === 'expired') {
      throw conflict('RIDE_OFFER_EXPIRED', 'Ride offer has expired', { offerId: offer?.offerId });
    }
    const expires = fresh?.expiresAt ? new Date(String(fresh.expiresAt)) : null;
    if (fresh && String(fresh.status) === 'sent' && expires && expires.getTime() <= now.getTime()) {
      await this.expireOfferIfDue(fresh, now);
      throw conflict('RIDE_OFFER_EXPIRED', 'Ride offer has expired', { offerId: offer?.offerId });
    }
    throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Ride offer is no longer available', {
      offerId: offer?.offerId,
      offerStatus: fresh?.status ?? status,
    });
  }

  private async buildReplayResult(offer: any, companyId: string, riderId: string): Promise<AcceptedRideOfferResult> {
    const assignment = await findOneLean(this.assignments, {
      companyId,
      offerId: offer.offerId,
      riderId,
    });
    if (!assignment) {
      throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Ride offer was already accepted by another driver', {
        offerId: offer.offerId,
      });
    }
    const ride = await findOneLean(this.rides, { companyId, rideId: assignment.rideId ?? offer.rideId });
    return {
      accepted: true,
      replayed: true,
      offer,
      assignment,
      ride,
      lease: {
        token: String(assignment.leaseToken ?? ''),
        issuedAt: assignment.leaseIssuedAt
          ? new Date(assignment.leaseIssuedAt).toISOString()
          : new Date(String(assignment.assignedAt ?? assignment.acceptedAt ?? new Date())).toISOString(),
        expiresAt: assignment.leaseExpiresAt
          ? new Date(assignment.leaseExpiresAt).toISOString()
          : new Date(0).toISOString(),
        ttlSeconds: 0,
      },
      siblingsCancelled: 0,
    };
  }

  async acceptOffer(input: AcceptRideOfferInput): Promise<AcceptedRideOfferResult> {
    if (!input || typeof input !== 'object') throw new BadRequestException('accept input is required');
    const companyId = clean(input.companyId, 'companyId');
    const riderId = clean(input.riderId, 'riderId');
    const offerId = clean(input.offerId, 'offerId');
    const now = normalizeNow(input.now);
    const env = input.env ?? process.env;
    const leaseTtlSeconds = resolveRideAssignmentLeaseTtlSeconds(env, input.leaseTtlSeconds);

    const lock = await this.locks.acquire(riderId, {
      jobId: offerId,
      ...(input.lockTtlMs !== undefined ? { ttlMs: input.lockTtlMs } : {}),
      ...(input.lockWaitMs !== undefined ? { waitMs: input.lockWaitMs } : {}),
      ...(input.lockPollMs !== undefined ? { pollMs: input.lockPollMs } : {}),
      env,
    });
    if (!lock) {
      throw conflict(
        'RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE',
        'Driver already has an active ride acceptance in progress',
        { riderId, reasonCode: 'ACCEPT_LOCK_BUSY' },
      );
    }

    try {
      const offer = await findOneLean(this.offers, { companyId, offerId });
      if (!offer) {
        throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride offer not found', offerId });
      }
      if (String(offer.riderId) !== riderId) {
        throw new ForbiddenException({
          code: 'RIDE_FORBIDDEN',
          message: 'Ride offer belongs to another driver',
          offerId,
        });
      }

      if (String(offer.status) === 'accepted') {
        return this.buildReplayResult(offer, companyId, riderId);
      }
      const expiresAt = offer.expiresAt ? new Date(String(offer.expiresAt)) : null;
      if (String(offer.status) !== 'sent' || !expiresAt || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= now.getTime()) {
        if (String(offer.status) === 'sent' && expiresAt && expiresAt.getTime() <= now.getTime()) {
          await this.expireOfferIfDue(offer, now);
          throw conflict('RIDE_OFFER_EXPIRED', 'Ride offer has expired', { offerId });
        }
        await this.throwTerminalOfferConflict(offer, companyId, now);
      }

      const undo: Array<() => Promise<void>> = [];
      let outcome: AcceptedRideOfferResult | null = null;
      try {
        outcome = await runRideTransaction(this.rides, (session) =>
          this.acceptLocked({
            offer,
            companyId,
            riderId,
            offerId,
            now,
            leaseTtlSeconds,
            deviceId: input.deviceId,
            env,
            session,
            undo: session ? null : undo,
          }),
        );
      } catch (error) {
        for (const task of [...undo].reverse()) {
          try {
            await task();
          } catch {
            /* best-effort standalone compensation */
          }
        }
        throw error;
      }

      const result = outcome!;
      if (!result.replayed && this.notifications) {
        const acceptedRideId = String(
          result.ride?.rideId ?? result.offer?.rideId ?? offer.rideId ?? '',
        ).trim();
        const seq = Number(result.ride?.eventSequence ?? 0) || 1;
        try {
          await this.notifications.dispatchRideStateChange({
            companyId,
            rideId: acceptedRideId,
            seq,
            toStatus: 'driver_assigned',
            audience: 'customer',
            now,
            env,
          });
        } catch {
          /* push notifications are best-effort; acceptance remains authoritative */
        }
        const acceptedRide = result.ride as any;
        if (
          acceptedRide &&
          (acceptedRide.scheduledAt || acceptedRide.scheduling?.promotedAt)
        ) {
          try {
            await this.notifications.dispatchRideScheduledAssigned({
              companyId,
              rideId: acceptedRideId,
              seq,
              now,
              env,
            });
          } catch {
            /* scheduled-assigned captain notice is best-effort */
          }
        }
        for (const sibling of result.siblingOffers ?? []) {
          if (!sibling?.riderId) continue;
          try {
            await this.notifications.dispatchOfferCancelled({
              companyId,
              rideId: acceptedRideId,
              offerId: String(sibling.offerId ?? ''),
              riderId: String(sibling.riderId),
              now,
              env,
            });
          } catch {
            /* sibling offer inbox notice is best-effort */
          }
        }
      }
      if (this.combinedHooks) {
        // P2.2: bind the linked parcel job to the same captain (idempotent;
        // replay of the same accepted offer retries binding if needed).
        await this.combinedHooks.onRideAccepted({
          companyId,
          rideId: String(result.ride?.rideId ?? result.offer?.rideId ?? ''),
          riderId,
          rideAssignmentId: String(result.assignment?.assignmentId ?? ''),
          vehicleId: String(result.assignment?.vehicleId ?? offer.vehicleId ?? ''),
          now,
          env,
        });
      }
      if (!result.replayed) {
        try {
          this.metrics?.inc('rides_dispatch_offers_total', { event: 'accepted' });
          const createdAtRaw = result.ride?.createdAt ?? result.offer?.createdAt;
          const createdAt = createdAtRaw ? new Date(String(createdAtRaw)) : null;
          if (createdAt && Number.isFinite(createdAt.getTime())) {
            this.metrics?.observe(
              'rides_dispatch_time_to_assign_ms',
              Math.max(0, now.getTime() - createdAt.getTime()),
            );
          }
        } catch {
          /* metrics are best-effort and never block acceptance */
        }
        await this.writeAudit({
          companyId,
          actorId: riderId,
          action: 'rides.offer.accepted',
          entity: 'rides.offer',
          entityId: offerId,
          before: { status: 'sent' },
          after: {
            status: 'accepted',
            rideId: result.offer.rideId,
            riderId,
            assignmentId: result.assignment.assignmentId,
            wave: result.offer.wave,
            acceptedAt: now.toISOString(),
          },
        });
        await this.writeAudit({
          companyId,
          actorId: riderId,
          action: 'rides.assignment.accepted',
          entity: 'rides.assignment',
          entityId: String(result.assignment.assignmentId),
          after: {
            status: 'driver_assigned',
            rideId: result.assignment.rideId,
            riderId,
            offerId,
            leaseExpiresAt: result.lease.expiresAt,
          },
        });
        await this.writeAudit({
          ...((result as any).audit ?? {}),
          companyId,
          actorId: riderId,
          action: 'rides.ride.transition',
          entity: 'rides.ride',
          entityId: String(result.ride?.rideId ?? result.offer.rideId),
        });
      }
      if (this.presence?.isReady?.()) {
        try {
          const acceptedRideId = String(result.ride?.rideId ?? result.offer?.rideId ?? '').trim();
          const acceptedAssignmentId = String(result.assignment?.assignmentId ?? '').trim();
          await this.presence.syncAvailability(companyId, riderId, {
            status: 'BUSY',
            acceptingJobs: true,
            ...(acceptedRideId ? { activeJobId: acceptedRideId } : {}),
            ...(acceptedAssignmentId ? { activeAssignmentId: acceptedAssignmentId } : {}),
            stale: false,
            updatedAt: now.toISOString(),
          });
        } catch {
          /* Redis presence is additive; accept transaction remains authoritative */
        }
      }
      return result;
    } finally {
      await this.locks.release(lock);
    }
  }

  private async acceptLocked(args: {
    offer: any;
    companyId: string;
    riderId: string;
    offerId: string;
    now: Date;
    leaseTtlSeconds: number;
    deviceId?: string;
    env?: NodeJS.ProcessEnv;
    session?: any;
    undo: Array<() => Promise<void>> | null;
  }): Promise<AcceptedRideOfferResult> {
    const { offer, companyId, riderId, offerId, now, leaseTtlSeconds, deviceId, env, session, undo } = args;

    // Re-read inside transaction for freshness.
    const freshOffer = await findOneLean(this.offers, { companyId, offerId }, session);
    if (!freshOffer) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride offer not found', offerId });
    }
    if (String(freshOffer.riderId) !== riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride offer belongs to another driver', offerId });
    }
    if (String(freshOffer.status) === 'accepted') {
      return this.buildReplayResult(freshOffer, companyId, riderId);
    }
    if (String(freshOffer.status) !== 'sent') {
      await this.throwTerminalOfferConflict(freshOffer, companyId, now);
    }
    const offerExpires = freshOffer.expiresAt ? new Date(String(freshOffer.expiresAt)) : null;
    if (!offerExpires || !Number.isFinite(offerExpires.getTime()) || offerExpires.getTime() <= now.getTime()) {
      await this.expireOfferIfDue(freshOffer, now);
      throw conflict('RIDE_OFFER_EXPIRED', 'Ride offer has expired', { offerId });
    }

    const rideId = clean(String(freshOffer.rideId ?? ''), 'rideId');
    const ride = await findOneLean(this.rides, { companyId, rideId }, session);
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    if (String(ride.status) !== 'searching_driver') {
      if (['cancelled_by_customer', 'cancelled_by_driver', 'no_driver_found', 'expired', 'closed', 'completed', 'refunded'].includes(String(ride.status))) {
        throw conflict('RIDE_OFFER_EXPIRED', 'Ride is no longer searching for a driver', {
          offerId,
          rideId,
          rideStatus: ride.status,
        });
      }
      throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Ride offer was already accepted by another driver', {
        offerId,
        rideId,
        rideStatus: ride.status,
      });
    }

    // Accept-time compliance gate (Phase 3.4): policy/overrides, cooldown,
    // dues caps and ONLINE_ONLY cash rule are re-evaluated on current state so
    // an offer issued before a compliance change cannot be accepted.
    if (this.compliance) {
      const complianceRow = await findOneLean(
        this.compliance,
        { companyId, riderId },
        session,
      );
      const gate = evaluateRideCompliancePolicy({
        vehicleClass: String(ride.vehicleClass ?? ''),
        paymentMode: String(ride.paymentMode ?? 'online'),
        compliance: {
          paymentPolicy: complianceRow?.paymentPolicy ?? 'standard',
          ...(complianceRow?.rollingPaymentPolicy
            ? { rollingPaymentPolicy: complianceRow.rollingPaymentPolicy }
            : {}),
          onlineOnlyOverride: complianceRow?.onlineOnlyOverride === true,
          ...(complianceRow?.slabOverrideRateBps !== undefined && complianceRow?.slabOverrideRateBps !== null
            ? { slabOverrideRateBps: complianceRow.slabOverrideRateBps }
            : {}),
          duesPaise: Number(complianceRow?.duesPaise ?? 0),
          blocked: complianceRow?.blocked === true,
          ...(complianceRow?.blockReason ? { blockReason: complianceRow.blockReason } : {}),
          ...(complianceRow?.cooldownUntil ? { cooldownUntil: complianceRow.cooldownUntil } : {}),
          ...(complianceRow?.cooldownReason ? { cooldownReason: complianceRow.cooldownReason } : {}),
          ...(complianceRow?.duesCaps ? { caps: complianceRow.duesCaps } : {}),
        },
        now,
      });
      if (!gate.allowed) {
        const reasonCodes = gate.blockers.map((blocker) => blocker.code);
        throw new UnprocessableEntityException({
          code: 'RIDE_RIDER_NOT_ELIGIBLE',
          reasonCode: gate.blockers[0]?.code ?? 'COMPLIANCE_BLOCKED',
          reasonCodes,
          message: gate.blockers[0]?.message ?? 'Rider is not eligible to accept this ride offer',
          offerId,
          rideId,
          riderId,
          blockers: gate.blockers,
          paymentPolicy: gate.effectivePaymentPolicy,
          paymentPolicyLabel: gate.paymentPolicyLabel,
        });
      }
    }

    const activeRideAssignment = await findOneLean(
      this.assignments,
      { companyId, rideId, isActive: true },
      session,
    );
    if (activeRideAssignment) {
      throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Ride offer was already accepted by another driver', {
        offerId,
        rideId,
        activeAssignmentId: activeRideAssignment.assignmentId,
      });
    }
    const activeRiderAssignment = await findOneLean(
      this.assignments,
      { companyId, riderId, isActive: true },
      session,
    );
    if (activeRiderAssignment) {
      throw conflict('RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'Driver already has an active ride', {
        offerId,
        riderId,
        activeAssignmentId: activeRiderAssignment.assignmentId,
      });
    }

    let vehicleId = String(freshOffer.vehicleId ?? freshOffer.offerSnapshot?.vehicleId ?? '').trim();
    let riderRow: any = null;
    let vehicleRow: any = null;
    if (this.riders) {
      riderRow = await findOneLean(this.riders, { companyId, riderId }, session);
      if (!vehicleId && riderRow?.activeVehicleId) vehicleId = String(riderRow.activeVehicleId).trim();
    }
    if (!vehicleId && this.vehicles) {
      const vehicleRows = await findManyLean(this.vehicles, { companyId, riderId }, session);
      const picked =
        vehicleRows.find((row: any) => String(row.vehicleId) === String(riderRow?.activeVehicleId ?? '')) ??
        vehicleRows.find((row: any) => String(row.status ?? 'active') === 'active') ??
        vehicleRows[0];
      if (picked?.vehicleId) vehicleId = String(picked.vehicleId);
    }
    if (!vehicleId) {
      throw new UnprocessableEntityException({
        code: 'RIDE_RIDER_NOT_ELIGIBLE',
        reasonCode: 'VEHICLE_REQUIRED',
        message: 'An eligible vehicle is required to accept a ride offer',
        offerId,
        riderId,
      });
    }
    if (this.vehicles) {
      vehicleRow =
        (await findOneLean(this.vehicles, { companyId, vehicleId }, session)) ??
        (await findOneLean(this.vehicles, { companyId, riderId }, session));
    }
    const vehicleActiveAssignment = await findOneLean(
      this.assignments,
      { companyId, vehicleId, isActive: true },
      session,
    );
    if (vehicleActiveAssignment) {
      throw conflict('RIDE_VEHICLE_ALREADY_ASSIGNED', 'Vehicle already has an active ride', {
        offerId,
        vehicleId,
        activeAssignmentId: vehicleActiveAssignment.assignmentId,
      });
    }

    // Optional availability claim: ONLINE/IDLE + no active job + optimistic version.
    let availabilityBefore: any = null;
    if (this.availabilities && typeof (this.availabilities as any).findOneAndUpdate === 'function') {
      availabilityBefore = await findOneLean(this.availabilities, { companyId, riderId }, session);
      if (!availabilityBefore) {
        throw new UnprocessableEntityException({
          code: 'RIDE_RIDER_NOT_ELIGIBLE',
          reasonCode: 'AVAILABILITY_MISSING',
          message: 'Driver availability state is unavailable',
          offerId,
          riderId,
        });
      }
      const status = String(availabilityBefore.status || 'OFFLINE').toUpperCase();
      if (
        status === 'BUSY' ||
        availabilityBefore.activeJobId ||
        availabilityBefore.activeAssignmentId
      ) {
        throw conflict('RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'Driver is currently busy on another ride', {
          offerId,
          riderId,
          activeJobId: availabilityBefore.activeJobId ?? null,
        });
      }
      if (status !== 'ONLINE' && status !== 'IDLE') {
        throw new UnprocessableEntityException({
          code: 'RIDE_RIDER_NOT_ELIGIBLE',
          reasonCode: 'RIDER_OFFLINE',
          message: `Driver must be ONLINE or IDLE to accept an offer (status ${status})`,
          offerId,
          riderId,
        });
      }
    }

    const assignmentId = newAssignmentId(now);
    const lease = createAssignmentLease({ ttlSeconds: leaseTtlSeconds, now, tokenPrefix: 'lease_', tokenBytes: 24 });

    // Capture the assignment-time driver location baseline for later
    // cancellation movement evidence (only when real server coordinates exist).
    const baselinePoint = extractRideGeoPoint(availabilityBefore ?? {});
    const pickupPoint = extractRideGeoPoint(ride.pickup);
    const pickupDistanceM =
      baselinePoint && pickupPoint ? Math.round(haversineMeters(pickupPoint, baselinePoint) * 10) / 10 : undefined;
    const startLocationEvidence =
      baselinePoint
        ? {
            lat: baselinePoint.lat,
            lng: baselinePoint.lng,
            ...(availabilityBefore?.lastLocationAt || availabilityBefore?.lastHeartbeatAt
              ? {
                  capturedAt: new Date(
                    String(availabilityBefore.lastLocationAt ?? availabilityBefore.lastHeartbeatAt),
                  ).toISOString(),
                }
              : {}),
            ...(Number.isFinite(Number(availabilityBefore?.accuracyM))
              ? { accuracyM: Number(availabilityBefore.accuracyM) }
              : {}),
          }
        : undefined;

    // Phase 6.4: dead-mile pickup evidence from the server-verified assignment
    // baseline + routed pickup road km. Route failures/stale/spoofed locations
    // never block accepting, but persist an honest zero-compensation snapshot.
    const zoneFallbackAllowed = ride.dispatch?.zoneSnapshot?.fallbackDistanceAllowed === true;
    let pickupRoute: Record<string, any> | undefined;
    let pickupRouteErrorReason: string | undefined;
    const baselineInspection = inspectRidePickupCompensationBaseline({
      pickup: ride.pickup,
      startLocation: startLocationEvidence,
      availability: availabilityBefore,
      now,
      env,
    });
    if (baselineInspection.ok && pickupPoint) {
      if (this.distance) {
        try {
          pickupRoute = await this.distance.route(baselineInspection.baseline!, pickupPoint, {
            allowApproximate: zoneFallbackAllowed,
            env,
          });
        } catch {
          pickupRouteErrorReason = 'PICKUP_ROUTE_UNAVAILABLE';
        }
      } else {
        pickupRouteErrorReason = 'PICKUP_ROUTING_PROVIDER_UNAVAILABLE';
      }
    }
    const pickupCompensationEvidence = evaluateRidePickupCompensationEvidence({
      pickup: ride.pickup,
      startLocation: startLocationEvidence,
      availability: availabilityBefore,
      ...(pickupRoute ? { route: pickupRoute } : {}),
      ...(pickupRouteErrorReason ? { routeErrorReason: pickupRouteErrorReason } : {}),
      zoneFallbackAllowed,
      rateCard: ride.rateCardSnapshot,
      now,
      env,
    });

    // Insert active assignment first: unique partial indexes on rideId/riderId/vehicleId
    // are the DB-level double-booking guard (third layer).
    const assignmentDoc: Record<string, any> = {
      assignmentId,
      companyId,
      rideId,
      riderId,
      vehicleId,
      offerId,
      status: 'driver_assigned',
      isActive: true,
      leaseToken: lease.token,
      leaseIssuedAt: lease.issuedAt,
      leaseExpiresAt: lease.expiresAt,
      assignedAt: now,
      acceptedAt: now,
      assignedBy: 'rider_accept',
      ...(startLocationEvidence ? { startLocation: startLocationEvidence } : {}),
      ...(pickupDistanceM !== undefined ? { pickupDistanceM, pickupDistanceAt: now } : {}),
      pickupCompensation: pickupCompensationEvidence,
      ...(deviceId ? { deviceId: String(deviceId) } : {}),
      version: 0,
    };
    let createdAssignment: any;
    try {
      createdAssignment = await createDoc(this.assignments, assignmentDoc, session);
    } catch (error) {
      this.mapDuplicateAssignmentError(error);
    }
    undo?.push(async () => {
      await deleteOneModel(this.assignments, { companyId, assignmentId });
    });

    // Claim offer conditionally (status sent + server-clock expiry).
    const previousOfferVersion = Number(freshOffer.version ?? 0);
    const claimedOffer = await findOneAndUpdateLean(
      this.offers,
      {
        companyId,
        offerId,
        riderId,
        status: 'sent',
        expiresAt: { $gt: now },
      },
      {
        $set: {
          status: 'accepted',
          acceptedAt: now,
          respondedAt: now,
          ...(deviceId ? { deviceId: String(deviceId) } : {}),
        },
        $inc: { version: 1 },
      },
      { new: true },
      session,
    );
    if (!claimedOffer) {
      const refreshed = await findOneLean(this.offers, { companyId, offerId }, session);
      if (refreshed) await this.throwTerminalOfferConflict(refreshed, companyId, now);
      throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Ride offer was already accepted by another driver', {
        offerId,
      });
    }
    undo?.push(async () => {
      await updateOneModel(
        this.offers,
        { companyId, offerId, status: 'accepted' },
        {
          $set: { status: 'sent', version: previousOfferVersion },
          $unset: { acceptedAt: 1, respondedAt: 1, ...(deviceId ? { deviceId: 1 } : {}) },
        },
      );
    });

    // Claim availability conditionally when model supports it.
    if (this.availabilities && availabilityBefore) {
      const availabilityVersion = Number.isFinite(Number(availabilityBefore.version))
        ? Number(availabilityBefore.version)
        : 0;
      const availabilityUpdated = await findOneAndUpdateLean(
        this.availabilities,
        {
          companyId,
          riderId,
          status: { $in: ['ONLINE', 'IDLE'] },
          $and: [
            {
              $or: [
                { activeJobId: { $exists: false } },
                { activeJobId: null },
                { activeJobId: '' },
              ],
            },
            { version: availabilityVersion },
          ],
        },
        {
          $set: { status: 'BUSY', activeJobId: rideId, activeAssignmentId: assignmentId },
          $inc: { version: 1 },
        },
        { new: true },
        session,
      );
      if (!availabilityUpdated) {
        throw conflict('RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE', 'Driver became busy before accept completed', {
          offerId,
          riderId,
        });
      }
      undo?.push(async () => {
        const restoreSet: Record<string, any> = {
          status: availabilityBefore.status ?? 'ONLINE',
          version: availabilityVersion,
        };
        const restoreUnset: Record<string, any> = {};
        if (availabilityBefore.activeJobId !== undefined) restoreSet.activeJobId = availabilityBefore.activeJobId;
        else restoreUnset.activeJobId = 1;
        if (availabilityBefore.activeAssignmentId !== undefined) {
          restoreSet.activeAssignmentId = availabilityBefore.activeAssignmentId;
        } else {
          restoreUnset.activeAssignmentId = 1;
        }
        await updateOneModel(
          this.availabilities,
          { companyId, riderId },
          {
            $set: restoreSet,
            ...(Object.keys(restoreUnset).length ? { $unset: restoreUnset } : {}),
          },
        );
      });
    }

    const riderSnapshot = this.buildRiderSnapshot(riderId, ride, riderRow, vehicleRow);
    const assignmentSnapshot: Record<string, any> = {
      assignmentId,
      riderId,
      vehicleId,
      offerId,
      status: 'driver_assigned',
      isActive: true,
      leaseToken: lease.token,
      leaseIssuedAt: lease.issuedAt,
      leaseExpiresAt: lease.expiresAt,
      assignedAt: now,
      acceptedAt: now,
      ...(startLocationEvidence ? { startLocation: startLocationEvidence } : {}),
      ...(pickupDistanceM !== undefined ? { pickupDistanceM, pickupDistanceAt: now } : {}),
      pickupCompensation: pickupCompensationEvidence,
      ...(deviceId ? { deviceId: String(deviceId) } : {}),
      ...(riderSnapshot ? { rider: riderSnapshot } : {}),
    };

    const completedSinceLastPlatform = await countCompletedSinceLastPlatform(
      this.rides,
      companyId,
      riderId,
    );
    const unpaidCashCommissionPaise = await computeUnpaidCashCommissionPaise(
      this.rides,
      companyId,
      riderId,
    );
    const enforceMandatoryPlatform =
      isRideMandatoryPlatform(ride) ||
      isNextRideMandatoryPlatform(completedSinceLastPlatform, process.env, unpaidCashCommissionPaise);
    const mandatoryPatch = enforceMandatoryPlatform ? buildMandatoryPlatformPatch(ride) : {};
    const recentMandatoryCancels = enforceMandatoryPlatform
      ? await countRecentMandatoryCancels(this.rides, companyId, riderId, 60, now)
      : 0;
    const repeatMicroFlag = enforceMandatoryPlatform
      ? await isSuspiciousRepeatMandatoryMicroTrip(this.rides, ride, companyId, riderId, now)
      : false;
    const existingFlags: string[] = Array.isArray(ride?.fraudFlags) ? [...ride.fraudFlags] : [];
    if (repeatMicroFlag && !existingFlags.includes('REPEAT_MANDATORY_MICRO_TRIP')) {
      existingFlags.push('REPEAT_MANDATORY_MICRO_TRIP');
    }
    if (recentMandatoryCancels >= 2 && !existingFlags.includes('REPEATED_MANDATORY_CANCEL')) {
      existingFlags.push('REPEATED_MANDATORY_CANCEL');
    }
    const fraudPatch =
      existingFlags.length > (Array.isArray(ride?.fraudFlags) ? ride.fraudFlags.length : 0)
        ? { fraudFlags: existingFlags, fraudSuspected: true }
        : {};

    const planned = planRideTransition({
      ride,
      to: 'driver_assigned',
      actor: { type: 'rider', id: riderId },
      reason: 'offer_accepted',
      reasonCode: 'OFFER_ACCEPTED',
      note: enforceMandatoryPlatform
        ? 'Driver accepted ride offer (mandatory platform payment)'
        : 'Driver accepted ride offer',
      patch: { assignment: assignmentSnapshot, ...mandatoryPatch, ...fraudPatch },
      now,
    });
    const currentVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const rideUpdate = await findOneAndUpdateLean(
      this.rides,
      {
        companyId,
        rideId,
        status: 'searching_driver',
        version: currentVersion,
      },
      {
        $set: {
          status: planned.ride.status,
          assignment: planned.ride.assignment,
          pickupCompensation: pickupCompensationEvidence,
          timeline: planned.ride.timeline,
          events: planned.ride.events,
          version: planned.ride.version,
          eventSequence: planned.ride.eventSequence,
          assignedAt: planned.ride.assignedAt ?? now,
        },
      },
      { new: true },
      session,
    );
    if (!rideUpdate) {
      const freshRide = await findOneLean(this.rides, { companyId, rideId }, session);
      if (freshRide && String(freshRide.status) !== 'searching_driver') {
        throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Ride offer was already accepted by another driver', {
          offerId,
          rideId,
          rideStatus: freshRide.status,
        });
      }
      throw conflict('RIDE_OFFER_ALREADY_TAKEN', 'Ride changed before accept completed', { offerId, rideId });
    }
    undo?.push(async () => {
      await updateOneModel(
        this.rides,
        { companyId, rideId, status: 'driver_assigned' },
        {
          $set: {
            status: ride.status,
            assignment: ride.assignment ?? {},
            timeline: ride.timeline ?? [],
            events: ride.events ?? [],
            version: currentVersion,
            eventSequence: ride.eventSequence ?? 0,
          },
          $unset: { assignedAt: 1 },
        },
      );
    });

    // Cancel sibling open offers for this ride.
    let siblingsCancelled = 0;
    let siblingOffers: any[] = [];
    if (typeof (this.offers as any).find === 'function') {
      try {
        siblingOffers = await findManyLean(this.offers, {
          companyId,
          rideId,
          status: 'sent',
          offerId: { $ne: offerId },
        });
      } catch {
        siblingOffers = [];
      }
    }
    if (typeof (this.offers as any).updateMany === 'function') {
      const siblingResult = await ((this.offers as any).updateMany(
        { companyId, rideId, status: 'sent', offerId: { $ne: offerId } },
        {
          $set: { status: 'cancelled', cancelledAt: now, cancelReason: 'OFFER_ALREADY_TAKEN' },
          $inc: { version: 1 },
        },
        ...(session ? [{ session }] : []),
      ) as any);
      siblingsCancelled = Number(siblingResult?.modifiedCount ?? siblingResult?.nModified ?? 0);
    }

    if (this.outbox) {
      const eventId = `evt_ride_accept_${assignmentId}`;
      try {
        await this.outbox.enqueue(
          {
            id: eventId,
            type: 'rides.assignment.accepted',
            companyId,
            payload: {
              eventId,
              assignmentId,
              rideId,
              offerId,
              riderId,
              vehicleId,
              wave: freshOffer.wave ?? null,
              acceptedAt: now.toISOString(),
              leaseExpiresAt: lease.expiresAt.toISOString(),
            },
          },
          { session, strict: Boolean(session) },
        );
      } catch (error) {
        if (session) throw error;
      }
    }

    return {
      accepted: true,
      replayed: false,
      offer: claimedOffer,
      assignment: createdAssignment,
      ride: rideUpdate,
      lease: {
        token: lease.token,
        issuedAt: lease.issuedAt.toISOString(),
        expiresAt: lease.expiresAt.toISOString(),
        ttlSeconds: leaseTtlSeconds,
      },
      siblingsCancelled,
      ...(siblingOffers.length ? { siblingOffers } : {}),
      ...({ audit: planned.audit } as any),
    };
  }

  private buildRiderSnapshot(
    riderId: string,
    ride: any,
    riderRow: any,
    vehicleRow: any,
  ): Record<string, any> | undefined {
    const name = String(riderRow?.fullName ?? riderRow?.name ?? '').trim();
    const vehicleNumber = String(vehicleRow?.registrationNumber ?? '').trim();
    if (!name || !vehicleNumber) return undefined;
    return {
      riderId,
      displayName: name,
      vehicleClass: String(ride?.vehicleClass ?? ''),
      vehicleNumber,
      ...(vehicleRow?.model ? { vehicleModel: String(vehicleRow.model) } : {}),
      ...(Number.isFinite(Number(riderRow?.rating)) ? { rating: Number(riderRow.rating) } : {}),
      identityVerified: riderRow?.identityVerified === true,
    };
  }

  /** Validate an assignment lease (rider trip actions in later phases). */
  async assertAssignmentLease(input: AssertRideAssignmentLeaseInput): Promise<any> {
    if (!input || typeof input !== 'object') throw new BadRequestException('Lease input is required');
    const companyId = clean(input.companyId, 'companyId');
    const leaseToken = clean(input.leaseToken, 'leaseToken');
    const assignmentId = input.assignmentId ? String(input.assignmentId).trim() : undefined;
    const rideId = input.rideId ? String(input.rideId).trim() : undefined;
    const riderId = input.riderId ? String(input.riderId).trim() : undefined;
    if (!assignmentId && !rideId) throw new BadRequestException('assignmentId or rideId is required');
    const now = normalizeNow(input.now);
    const assignment = await findOneLean(this.assignments, {
      companyId,
      ...(assignmentId ? { assignmentId } : {}),
      ...(rideId ? { rideId } : {}),
      ...(riderId ? { riderId } : {}),
      isActive: true,
    });
    if (!assignment) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Active ride assignment not found' });
    }
    const validation = validateAssignmentLease({
      active: assignment.isActive === true,
      leaseToken: assignment.leaseToken,
      expectedToken: leaseToken,
      leaseIssuedAt: assignment.leaseIssuedAt,
      leaseExpiresAt: assignment.leaseExpiresAt,
      leaseRevokedAt: assignment.leaseRevokedAt,
      now,
    });
    if (!validation.valid) {
      throw conflict('RIDE_INVALID_TRANSITION', `Ride assignment lease is invalid (${validation.reason})`, {
        reasonCode: 'ASSIGNMENT_LEASE_INVALID',
        leaseReason: validation.reason,
        assignmentId: assignment.assignmentId,
      });
    }
    return toPlain(assignment);
  }
}
