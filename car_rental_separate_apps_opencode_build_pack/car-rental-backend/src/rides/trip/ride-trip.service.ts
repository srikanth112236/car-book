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
import { AuditLogService } from '../../common/audit/audit-log.service';
import { RiderAvailability } from '../../delivery/riders/schemas/rider-availability.schema';
import type { RideRiderPrincipal } from '../security/ride-rider-auth';
import type { RideArrivalDto, RideOtpVerifyDto } from '../contracts/rider-ride.dto';
import { RideAssignment, type RideAssignmentDocument } from '../dispatch/schemas/ride-assignment.schema';
import { Ride, type RideDocument } from '../rides/schemas/ride.schema';
import { buildRideTransitionSet, planRideTransition } from '../rides/ride-state';
import { findOneLean, normalizeNow, updateOneModel } from '../rides/ride-store.utils';
import { toRideActionAck, toRideDto } from '../rides/ride-view';
import {
  resolveRideOtpMaxAttempts,
  validateRideOtpCode,
  verifyRideOtpHash,
  type RideOtpStage,
} from './ride-otp.rules';
import {
  evaluateRideArrival,
  evaluateRideWaitingCharge,
  extractRideGeoPoint,
  type RideArrivalEvidence,
} from './ride-trip.rules';
import { RideSettlementTransferService } from '../finance/ride-settlement-transfer.service';
import { finalizeRideTripCharges } from '../pricing/ride-trip-charges.rules';
import { RidesBackboneService } from '../backbone/rides-backbone.service';

export interface RideTripOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
  arrival?: { geofenceRadiusM?: number; maxAccuracyM?: number; staleAfterSec?: number };
}

interface RideArrivalStageConfig {
  stage: RideOtpStage;
  expectedFrom: string;
  targetStatus: 'arrived_pickup' | 'arrived_drop';
  reasonCode: string;
}

const STAGE_CONFIG: Record<RideOtpStage, RideArrivalStageConfig> = {
  pickup: {
    stage: 'pickup',
    expectedFrom: 'en_route_pickup',
    targetStatus: 'arrived_pickup',
    reasonCode: 'ARRIVED_PICKUP',
  },
  drop: {
    stage: 'drop',
    expectedFrom: 'in_progress',
    targetStatus: 'arrived_drop',
    reasonCode: 'ARRIVED_DROP',
  },
};

function clean(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new BadRequestException(`${label} is required`);
  return text;
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Local Rides trip flow service (Phase 2.5):
 *  - geofence-verified arrival at pickup/drop (<=100m, GPS accuracy/age/spoof
 *    checks, optional server-verified rider location cross-check);
 *  - pickup/drop OTP verification (hashed-only storage, attempt/expiry caps);
 *  - waiting timer snapshot after pickup arrival (grace + per-minute with
 *    verified-arrival evidence) frozen when the trip starts;
 *  - locked state-machine transitions with realtime events + audit.
 */
@Injectable()
export class RideTripService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @Optional() @InjectModel(RiderAvailability.name) private readonly availabilities?: Model<any>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly settlement?: RideSettlementTransferService,
    @Optional() private readonly backbone?: RidesBackboneService,
  ) {}

  private riderIdentity(rider: RideRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(rider?.companyId || '').trim();
    const riderId = String(rider?.riderId || '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Rider identity is incomplete' });
    }
    return { companyId, riderId };
  }

  private async writeAudit(entry: any): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write(entry);
    } catch {
      /* audit best-effort in unit harness */
    }
  }

  private async loadAssignedRide(
    companyId: string,
    rideId: string,
    riderId: string,
    now: Date,
  ): Promise<{ ride: any; assignment: any }> {
    const ride = await findOneLean(this.rides, { companyId, rideId });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId });
    }
    const activeAssignment = await findOneLean(this.assignments, {
      companyId,
      rideId,
      riderId,
      isActive: true,
    });
    const snapshotRiderId = String(ride.assignment?.riderId || '').trim();
    if (!activeAssignment && snapshotRiderId !== riderId) {
      throw new ForbiddenException({
        code: 'RIDE_FORBIDDEN',
        message: 'Ride is not assigned to this driver',
        rideId,
      });
    }
    const leaseSource = activeAssignment ?? ride.assignment ?? {};
    const revokedAt = asDate(leaseSource.leaseRevokedAt);
    if (revokedAt) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'ASSIGNMENT_LEASE_REVOKED',
        message: 'Ride assignment lease has been revoked',
        rideId,
        revokedAt: revokedAt.toISOString(),
      });
    }
    const expiresAt = asDate(leaseSource.leaseExpiresAt);
    if (expiresAt && expiresAt.getTime() <= now.getTime()) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'ASSIGNMENT_LEASE_EXPIRED',
        message: 'Ride assignment lease has expired',
        rideId,
        expiresAt: expiresAt.toISOString(),
      });
    }
    return { ride, assignment: activeAssignment ?? null };
  }

  private async persistTransition(ride: any, planned: any, companyId: string, rideId: string): Promise<void> {
    const currentVersion = Number.isFinite(Number(ride.version)) ? Number(ride.version) : 0;
    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId, status: ride.status, version: currentVersion },
      { $set: buildRideTransitionSet(planned) },
    );
    if (modified === 0) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'RIDE_CHANGED',
        message: 'Ride changed concurrently; refresh and retry',
        rideId,
      });
    }
  }

  private async serverLocation(companyId: string, riderId: string): Promise<any | null> {
    if (!this.availabilities) return null;
    const row = await findOneLean(this.availabilities, { companyId, riderId });
    if (!row) return null;
    return {
      lat: row.lat,
      lng: row.lng,
      ...(row.geo ? { geo: row.geo } : {}),
      accuracyM: row.accuracyM,
      lastLocationAt: row.lastLocationAt ?? row.lastHeartbeatAt,
      lastHeartbeatAt: row.lastHeartbeatAt,
      stale: row.stale === true,
      mockLocationFlagged: row.mockLocationFlagged === true,
    };
  }

  async arriveAtStage(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    stage: RideOtpStage,
    dto: RideArrivalDto | Record<string, any>,
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const rideId = clean(rideIdInput, 'rideId');
    if (stage !== 'pickup' && stage !== 'drop') throw new BadRequestException('stage must be pickup or drop');
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const config = STAGE_CONFIG[stage];
    const { ride } = await this.loadAssignedRide(companyId, rideId, riderId, now);

    const currentStatus = String(ride.status);
    if (currentStatus === config.targetStatus) {
      return toRideActionAck({
        rideId,
        status: currentStatus,
        message: stage === 'pickup' ? 'Already arrived at pickup' : 'Already arrived at drop',
      });
    }
    if (currentStatus !== config.expectedFrom) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'INVALID_TRIP_STATUS',
        message: `Ride status '${currentStatus}' cannot be marked arrived at ${stage}; expected '${config.expectedFrom}'`,
        rideId,
        status: currentStatus,
        expectedStatus: config.expectedFrom,
      });
    }

    const target = extractRideGeoPoint(stage === 'pickup' ? ride.pickup : ride.drop);
    if (!target) {
      throw new UnprocessableEntityException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'ARRIVAL_GEOFENCE_UNAVAILABLE',
        message: `The ${stage} point is missing verified coordinates; contact support`,
        rideId,
        stage,
      });
    }
    const server = await this.serverLocation(companyId, riderId);
    const evidence: RideArrivalEvidence = evaluateRideArrival({
      stage,
      target,
      request: {
        lat: (dto as any)?.lat,
        lng: (dto as any)?.lng,
        accuracyM: (dto as any)?.accuracyM,
        capturedAt: (dto as any)?.capturedAt,
      },
      serverLocation: server,
      now,
      env,
      options: options.arrival,
    });

    const patch: Record<string, any> = {
      arrival: { ...(ride.arrival ?? {}), [stage]: evidence },
    };
    if (stage === 'pickup') {
      const waiting = evaluateRideWaitingCharge({
        arrivedAt: now,
        arrivalVerified: true,
        rateCard: ride.rateCardSnapshot,
        now,
      });
      patch.waiting = {
        ...waiting,
        status: 'running',
        timerStartedAt: now.toISOString(),
        waitingFreeMinutes: waiting.freeMinutes,
        waitingPerMinPaise: waiting.perMinutePaise,
        evidence: {
          verified: true,
          arrivedAt: evidence.startedAt,
          distanceM: evidence.distanceM,
          radiusM: evidence.radiusM,
          maxAccuracyM: evidence.maxAccuracyM,
          request: { ...evidence.request },
          ...(evidence.serverDistanceM !== undefined ? { serverDistanceM: evidence.serverDistanceM } : {}),
          ...(evidence.serverLocationAt ? { serverLocationAt: evidence.serverLocationAt } : {}),
        },
        source: 'geofence_verified_arrival',
      };
    }

    const planned = planRideTransition({
      ride,
      to: config.targetStatus,
      actor: { type: 'rider', id: riderId },
      reasonCode: config.reasonCode,
      note: stage === 'pickup' ? 'Driver arrived at pickup geofence' : 'Driver arrived at drop geofence',
      patch,
      now,
    });
    await this.persistTransition(ride, planned, companyId, rideId);
    await this.writeAudit(planned.audit);
    if (stage === 'pickup' && this.backbone?.isReady?.()) {
      try {
        const arrivedRide = { ...ride, ...planned.ride, arrivedPickupAt: now };
        await this.backbone.scheduleWaitingTick(arrivedRide, { now, env, stage: 'pickup' });
        const freeMinutes = Number((patch.waiting as any)?.freeMinutes ?? 0);
        const expiryDue = new Date(
          now.getTime() + Math.max(0, freeMinutes) * 60_000 + 60_000,
        );
        await this.backbone.scheduleRideExpiry(arrivedRide, expiryDue, { now, env });
      } catch {
        /* delayed waiting/expiry scheduling is additive; lifecycle tick still runs */
      }
    }
    return toRideActionAck({
      rideId,
      status: config.targetStatus,
      message: stage === 'pickup' ? 'Arrived at pickup' : 'Arrived at drop',
    });
  }

  arrivePickup(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: RideArrivalDto | Record<string, any>,
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    return this.arriveAtStage(rider, rideId, 'pickup', dto, options);
  }

  arriveDrop(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: RideArrivalDto | Record<string, any>,
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    return this.arriveAtStage(rider, rideId, 'drop', dto, options);
  }

  async verifyOtpAtStage(
    rider: RideRiderPrincipal,
    rideIdInput: string,
    stage: RideOtpStage,
    dto: RideOtpVerifyDto | Record<string, any>,
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const rideId = clean(rideIdInput, 'rideId');
    if (stage !== 'pickup' && stage !== 'drop') throw new BadRequestException('stage must be pickup or drop');
    const now = normalizeNow(options.now);
    const env = options.env ?? process.env;
    const { ride } = await this.loadAssignedRide(companyId, rideId, riderId, now);

    const expectedStatus = stage === 'pickup' ? 'arrived_pickup' : 'arrived_drop';
    const targetStatus = stage === 'pickup' ? 'in_progress' : 'payment_pending';
    const currentStatus = String(ride.status);
    if (currentStatus !== expectedStatus) {
      throw new ConflictException({
        code: 'RIDE_INVALID_TRANSITION',
        reasonCode: 'INVALID_TRIP_STATUS',
        message: `Ride status '${currentStatus}' cannot verify ${stage} OTP; expected '${expectedStatus}'`,
        rideId,
        status: currentStatus,
        expectedStatus,
        stage,
      });
    }

    const hashField = stage === 'pickup' ? 'pickupOtpHash' : 'dropOtpHash';
    const expiresField = stage === 'pickup' ? 'pickupOtpExpiresAt' : 'dropOtpExpiresAt';
    const attemptsField = stage === 'pickup' ? 'pickupOtpAttempts' : 'dropOtpAttempts';
    const expectedHash = String(ride[hashField] || '').trim();
    if (!expectedHash) {
      throw new ConflictException({
        code: 'RIDE_OTP_NOT_ISSUED',
        message: `Handover OTP is not configured for this ride (${stage})`,
        rideId,
        stage,
      });
    }
    const expiresAt = asDate(ride[expiresField]);
    if (expiresAt && expiresAt.getTime() <= now.getTime()) {
      throw new ConflictException({
        code: 'RIDE_OTP_EXPIRED',
        message: 'Handover OTP has expired',
        rideId,
        stage,
        expiresAt: expiresAt.toISOString(),
      });
    }
    const attempts = Math.max(0, Math.trunc(Number(ride[attemptsField]) || 0));
    const maxAttempts = resolveRideOtpMaxAttempts(env);
    if (attempts >= maxAttempts) {
      throw new ConflictException({
        code: 'RIDE_OTP_MAX_ATTEMPTS',
        message: 'Maximum OTP attempts exceeded; contact support',
        rideId,
        stage,
        maxAttempts,
      });
    }
    const otp = validateRideOtpCode((dto as any)?.otp);
    const valid = verifyRideOtpHash(
      { companyId, rideId, stage, otp },
      expectedHash,
      env,
    );
    if (!valid) {
      await updateOneModel(
        this.rides,
        { companyId, rideId },
        { $inc: { [attemptsField]: 1 } },
      );
      const attemptsRemaining = Math.max(0, maxAttempts - (attempts + 1));
      throw new UnprocessableEntityException({
        code: 'RIDE_OTP_INVALID',
        message: stage === 'pickup' ? 'Pickup OTP is incorrect' : 'Drop OTP is incorrect',
        rideId,
        stage,
        attemptsRemaining,
      });
    }

    const arrivalStage = ride.arrival?.[stage];
    const arrivalVerified = arrivalStage?.verified === true;
    const patch: Record<string, any> = {};
    let transitionPatch: Record<string, any> = {};
    if (stage === 'pickup') {
      if (!arrivalVerified) {
        throw new UnprocessableEntityException({
          code: 'RIDE_WAITING_NOT_VERIFIED',
          message: 'Pickup OTP requires geofence-verified pickup arrival evidence',
          rideId,
        });
      }
      const waiting = evaluateRideWaitingCharge({
        arrivedAt: ride.arrivedPickupAt ?? arrivalStage?.startedAt,
        endedAt: now,
        arrivalVerified: true,
        rateCard: ride.rateCardSnapshot,
        now,
      });
      const finalized = finalizeRideTripCharges({ ride, now });
      patch.pickupOtpVerifiedAt = now;
      patch.waiting = {
        ...waiting,
        status: 'stopped',
        running: false,
        stoppedAt: now.toISOString(),
        startedAt: asDate(ride.arrivedPickupAt)?.toISOString() ?? arrivalStage?.startedAt ?? null,
        endedAt: now.toISOString(),
        timerStartedAt: asDate(ride.arrivedPickupAt)?.toISOString() ?? arrivalStage?.startedAt ?? null,
        waitingFreeMinutes: waiting.freeMinutes,
        waitingPerMinPaise: waiting.perMinutePaise,
        evidence: finalized.waitingSnapshot.evidence,
        source: 'geofence_verified_arrival',
      };
      patch.fareFinalization = finalized.fareFinalization;
      if (finalized.applied) {
        patch.fareSnapshot = finalized.fareSnapshot;
        patch.appliedSnapshot = finalized.appliedSnapshot;
        patch.commissionBasePaise = finalized.commissionBasePaise;
        patch.amountDuePaise = finalized.amountDuePaise;
        if (finalized.payment) patch.payment = finalized.payment;
      }
      patch.arrival = {
        ...(ride.arrival ?? {}),
        pickup: { ...(arrivalStage ?? {}), otpVerifiedAt: now.toISOString() },
      };
      transitionPatch = patch;
    } else {
      if (!arrivalVerified) {
        throw new ConflictException({
          code: 'RIDE_INVALID_TRANSITION',
          reasonCode: 'ARRIVAL_NOT_VERIFIED',
          message: 'Drop OTP requires geofence-verified drop arrival evidence',
          rideId,
        });
      }
      patch.dropOtpVerifiedAt = now;
      patch.arrival = {
        ...(ride.arrival ?? {}),
        drop: { ...(arrivalStage ?? {}), otpVerifiedAt: now.toISOString() },
      };
      patch.trip = {
        ...(ride.trip ?? {}),
        endedAt: now.toISOString(),
        endedBy: 'driver_drop_verify',
      };
      transitionPatch = patch;
    }

    const planned = planRideTransition({
      ride,
      to: targetStatus,
      actor: { type: 'rider', id: riderId },
      reasonCode: stage === 'pickup' ? 'PICKUP_OTP_VERIFIED' : 'DROP_OTP_VERIFIED',
      note: stage === 'pickup' ? 'Pickup OTP verified; ride started' : 'Drop OTP verified; payment pending',
      patch: transitionPatch,
      evidence: stage === 'pickup' ? { pickupOtpVerified: true } : { dropOtpVerified: true },
      now,
    });
    await this.persistTransition(ride, planned, companyId, rideId);
    await this.writeAudit(planned.audit);
    if (stage === 'pickup' && planned.ride.fareFinalization?.applied === true) {
      const finalized = planned.ride.fareFinalization;
      await this.writeAudit({
        companyId,
        actorId: riderId,
        action: 'rides.ride.trip_charges_finalized',
        entity: 'rides.ride',
        entityId: rideId,
        after: {
          finalizedAt: finalized.finalizedAt,
          waitingChargePaise: finalized.waitingChargePaise,
          pickupCompensationPaise: finalized.pickupCompensationPaise,
          previousTotalChargePaise: finalized.previousTotalChargePaise,
          newTotalChargePaise: finalized.newTotalChargePaise,
          waitingVerified: finalized.waitingEvidence?.arrivalVerified === true,
          pickupVerified: finalized.pickupCompensationEvidence?.verified === true,
        },
      });
    }
    if (stage === 'drop' && this.settlement) {
      // Phase 5.3: verified drop OTP releases any held split transfer (e.g.
      // prepaid capture). Best-effort: release failures are persisted by the
      // settlement service and never block drop verification.
      try {
        await this.settlement.releaseForRide({
          companyId,
          rideId,
          dropOtpVerifiedAt: now,
          ride: planned.ride,
          actorId: riderId,
          now,
          env,
        });
      } catch {
        /* settlement release failures never block the trip flow */
      }
    }
    return toRideDto(planned.ride);
  }

  verifyPickupOtp(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: RideOtpVerifyDto | Record<string, any>,
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    return this.verifyOtpAtStage(rider, rideId, 'pickup', dto, options);
  }

  verifyDropOtp(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: RideOtpVerifyDto | Record<string, any>,
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    return this.verifyOtpAtStage(rider, rideId, 'drop', dto, options);
  }
}
