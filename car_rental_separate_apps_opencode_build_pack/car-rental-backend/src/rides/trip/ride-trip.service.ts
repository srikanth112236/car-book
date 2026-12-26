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
import { CombinedAssignmentService } from '../combined/combined-assignment.service';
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
import { randomUUID } from 'node:crypto';
import {
  calculatePoolFareDiscount,
  checkPoolSeatAndDetourGuard,
  isPoolConsentExpired,
  normalizePoolDecision,
  resolvePoolConsentExpiry,
  type PoolConsentRecord,
  type PoolCoRiderRecord,
} from '../pricing/ride-pool.rules';
import { calculateRentalOverage } from '../pricing/ride-rental.rules';
import type { RideCustomerPrincipal } from '../security/ride-customer-auth';
import { RidesBackboneService } from '../backbone/rides-backbone.service';
import { RidePushDispatcherService } from '../notifications/ride-push-dispatcher.service';
import { FraudEvent, type FraudEventDocument } from '../../delivery/fraud/schemas/fraud-event.schema';
import {
  evaluateRideIntegrity,
  resolveMilestoneFraudConfig,
} from '../../delivery/fraud/ride-milestone-fraud.rules';
import { createHash } from 'node:crypto';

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
    @Optional() private readonly combinedHooks?: CombinedAssignmentService,
    @Optional() @InjectModel(FraudEvent.name)
    private readonly fraudEvents?: Model<FraudEventDocument>,
    @Optional() private readonly notifications?: RidePushDispatcherService,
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

  private async notifyTransition(
    planned: any,
    companyId: string,
    rideId: string,
    now: Date,
    env?: NodeJS.ProcessEnv,
  ): Promise<void> {
    if (!this.notifications) return;
    try {
      const toStatus = String(planned?.ride?.status ?? '').trim();
      const seq = Number(planned?.event?.seq ?? planned?.ride?.eventSequence ?? 0) || 1;
      if (!toStatus) return;
      await this.notifications.dispatchRideTransition({
        companyId,
        rideId,
        seq,
        toStatus,
        now,
        env,
      });
    } catch {
      /* push notifications are best-effort; trip transitions remain authoritative */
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

    let workingRide = ride;
    let currentStatus = String(workingRide.status);
    if (currentStatus === config.targetStatus) {
      return toRideActionAck({
        rideId,
        status: currentStatus,
        message: stage === 'pickup' ? 'Already arrived at pickup' : 'Already arrived at drop',
      });
    }
    if (stage === 'pickup' && currentStatus === 'driver_assigned') {
      const enRoutePlanned = planRideTransition({
        ride: workingRide,
        to: 'en_route_pickup',
        actor: { type: 'rider', id: riderId },
        reasonCode: 'EN_ROUTE_PICKUP',
        note: 'Driver heading to pickup',
        now,
      });
      await this.persistTransition(workingRide, enRoutePlanned, companyId, rideId);
      await this.writeAudit(enRoutePlanned.audit);
      await this.notifyTransition(enRoutePlanned, companyId, rideId, now, env);
      workingRide = { ...workingRide, ...enRoutePlanned.ride };
      currentStatus = String(workingRide.status);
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

    const target = extractRideGeoPoint(stage === 'pickup' ? workingRide.pickup : workingRide.drop);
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
      ride: workingRide,
      to: config.targetStatus,
      actor: { type: 'rider', id: riderId },
      reasonCode: config.reasonCode,
      note: stage === 'pickup' ? 'Driver arrived at pickup geofence' : 'Driver arrived at drop geofence',
      patch,
      now,
    });
    await this.persistTransition(workingRide, planned, companyId, rideId);
    await this.writeAudit(planned.audit);
    await this.notifyTransition(planned, companyId, rideId, now, env);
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
    if (stage === 'drop' && this.combinedHooks) {
      // P2.2 sequential stops: parcel pickup OTP/proof must be done before drop.
      await this.combinedHooks.assertRideDropAllowed({ companyId, rideId });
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
      if (String(ride.rideType || 'standard') === 'rental' && !ride.rentalTimer?.startedAt) {
        const includedMinutes = Math.max(0, Math.trunc(Number(ride.rentalSnapshot?.includedMinutes) || 0));
        const endsAt = new Date(now.getTime() + includedMinutes * 60_000);
        patch.rentalTimer = {
          ...(ride.rentalTimer && typeof ride.rentalTimer === 'object' ? ride.rentalTimer : {}),
          startedAt: now.toISOString(),
          ...(includedMinutes > 0 ? { endsAt: endsAt.toISOString() } : {}),
        };
      }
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
    await this.notifyTransition(planned, companyId, rideId, now, env);

    // Phase 8 GPS/route integrity gate: suspicious completions are flagged and
    // settlement release is held; milestone/reward qualification excludes them.
    let integrityFlagged = false;
    if (stage === 'drop') {
      const integrity = evaluateRideIntegrity(planned.ride, resolveMilestoneFraudConfig());
      if (!integrity.ok) {
        integrityFlagged = true;
        const existingFlags = Array.isArray(planned.ride?.fraudFlags)
          ? planned.ride.fraudFlags.map((flag: any) => String(flag ?? '').trim()).filter(Boolean)
          : [];
        const fraudFlags = [...new Set([...existingFlags, ...integrity.violations])];
        try {
          await this.rides.updateOne(
            { companyId, rideId },
            { $set: { fraudFlags, fraudSuspected: true } },
          );
        } catch {
          /* flag persistence must not break the trip response */
        }
        const reasonCode = integrity.violations[0] || 'ROUTE_INTEGRITY_FAILED';
        await this.writeAudit({
          companyId,
          actorId: riderId,
          action: 'rides.ride.integrity_flagged',
          entity: 'rides.ride',
          entityId: rideId,
          after: { rideId, status: String(planned.ride?.status ?? ''), reasonCode, fraudFlags },
        });
        if (this.fraudEvents) {
          const identifierHash = createHash('sha256')
            .update(`ride:${companyId}:${rideId}`)
            .digest('hex');
          const eventId = `rfevt_${createHash('sha256')
            .update(`ride_integrity:${companyId}:${rideId}`)
            .digest('hex')
            .slice(0, 24)}`;
          try {
            const existing: any = await this.fraudEvents.findOne({ eventId }).lean();
            if (!existing) {
              await this.fraudEvents.create({
                eventId,
                companyId,
                eventType: 'ride_integrity',
                action: 'ride.drop_flagged',
                riderId,
                identifierHash,
                riskFlags: integrity.violations,
                severity: 'high',
                blocked: true,
                reasonCode,
                reasons: integrity.violations,
                metadata: {
                  rideIdHash: identifierHash,
                  ...(integrity.pickupDropDistanceKm !== undefined
                    ? { pickupDropDistanceKm: integrity.pickupDropDistanceKm }
                    : {}),
                  ...(integrity.durationSec !== undefined
                    ? { durationSec: integrity.durationSec }
                    : {}),
                },
                createdAt: now,
              } as any);
            }
          } catch {
            /* fraud event evidence is advisory in unit harnesses */
          }
        }
      }
    }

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
    if (stage === 'drop' && !integrityFlagged && this.settlement) {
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

  /** Record captain arrival or departure at an intermediate stop (0-based). */
  async advanceStop(
    rider: RideRiderPrincipal,
    rideId: string,
    rawIndex: string | number,
    action: 'arrive' | 'depart',
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const id = clean(rideId, 'rideId');
    const stopIndex = Math.trunc(Number(rawIndex));
    if (!Number.isInteger(stopIndex) || stopIndex < 0) {
      throw new BadRequestException('stop index must be a non-negative integer');
    }
    const now = normalizeNow(options.now);
    const { ride } = await this.loadAssignedRide(companyId, id, riderId, now);
    if (String(ride.status) !== 'in_progress') {
      throw new ConflictException({
        code: 'RIDE_INVALID_STATE',
        message: 'Stops can only be updated while the trip is in progress',
        status: ride.status,
      });
    }
    const stops: any[] = Array.isArray(ride.stops) ? ride.stops : [];
    if (!stops.length || stopIndex >= stops.length) {
      throw new BadRequestException({
        code: 'RIDE_STOP_NOT_FOUND',
        message: `Intermediate stop ${stopIndex} does not exist on this ride`,
      });
    }
    const currentStopIndex = Math.max(0, Math.trunc(Number(ride.currentStopIndex) || 0));
    if (stopIndex !== currentStopIndex) {
      throw new ConflictException({
        code: 'RIDE_STOP_OUT_OF_ORDER',
        message: `Expected stop index ${currentStopIndex}, got ${stopIndex}`,
        currentStopIndex,
      });
    }
    const events: Record<string, any>[] = Array.isArray(ride.stopEvents)
      ? ride.stopEvents.map((e: any) => ({ ...e }))
      : [];
    let entry = events.find((e) => Number(e.index) === stopIndex);
    if (!entry) {
      entry = { index: stopIndex, label: stops[stopIndex]?.addressLabel ?? stops[stopIndex]?.label };
      events.push(entry);
    }
    const nextIndex = action === 'depart' ? stopIndex + 1 : currentStopIndex;
    if (action === 'arrive') {
      if (!entry.arrivedAt) entry.arrivedAt = now.toISOString();
    } else {
      if (!entry.arrivedAt) entry.arrivedAt = now.toISOString();
      entry.departedAt = now.toISOString();
      const waitedMs = Math.max(0, new Date(entry.departedAt).getTime() - new Date(entry.arrivedAt).getTime());
      entry.waitedSeconds = Math.round(waitedMs / 1000);
    }
    const $set: Record<string, any> = {
      stopEvents: events,
      currentStopIndex: nextIndex,
      updatedAt: now,
    };
    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId: id, status: 'in_progress' },
      { $set },
    );
    if (modified === 0) {
      throw new ConflictException({ code: 'RIDE_INVALID_STATE', message: 'Ride state changed while updating stop' });
    }
    const updated = { ...ride, stopEvents: events, currentStopIndex: nextIndex };
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: action === 'arrive' ? 'rides.ride.stop_arrived' : 'rides.ride.stop_departed',
      entity: 'rides.ride',
      entityId: id,
      after: { stopIndex, currentStopIndex: nextIndex, at: now.toISOString() },
    });
    return toRideDto(updated, { now });
  }

  /**
   * Captain requests to pick up a mid-ride co-rider while trip is in progress.
   * Enforces Auto/Cab eligibility, seat capacity, detour limits (<= 1.5km & <= 15%),
   * and sets a 20s mutual-consent prompt for the primary customer.
   */
  async requestPoolCoRider(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: {
      coRiderRideId?: string;
      pickupLabel?: string;
      dropLabel?: string;
      seats?: number;
      detourKm?: number;
      coRiderFarePaise?: number;
    },
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const id = clean(rideId, 'rideId');
    const now = normalizeNow(options.now);
    const { ride } = await this.loadAssignedRide(companyId, id, riderId, now);
    if (String(ride.status) !== 'in_progress') {
      throw new ConflictException({
        code: 'RIDE_INVALID_STATE',
        message: 'Shared pool co-rider can only be requested while trip is in progress',
        status: ride.status,
      });
    }
    if (String(ride.rideType || 'standard') === 'rental') {
      throw new UnprocessableEntityException({
        code: 'POOL_NOT_ELIGIBLE',
        message: 'Shared pool is not available on hourly rental rides',
      });
    }
    const existingCoRiders: PoolCoRiderRecord[] = Array.isArray(ride.poolCoRiders)
      ? ride.poolCoRiders
      : [];
    const occupiedSeats =
      1 + existingCoRiders.reduce((sum, c) => sum + Math.max(1, Math.trunc(Number(c.seats) || 1)), 0);
    const requestedSeats = Math.max(1, Math.trunc(Number(dto?.seats) || 1));
    const detourKm = Number(dto?.detourKm ?? 0.6);
    const baseDistanceKm = Number(ride.distanceKm) || 10;

    const guard = checkPoolSeatAndDetourGuard({
      vehicleClass: String(ride.vehicleClass || ''),
      occupiedSeats,
      requestedSeats,
      baseDistanceKm,
      detourKm,
    });
    if (!guard.allowed) {
      throw new UnprocessableEntityException({
        code: 'POOL_GUARD_REJECTED',
        message: guard.reason || 'Shared pool request does not meet safety/detour guards',
        guard,
      });
    }

    const baseFarePaise = Math.max(
      2000,
      Math.trunc(
        Number(dto?.coRiderFarePaise) ||
          Number(ride.fareSnapshot?.fareSubtotalPaise) ||
          Number(ride.fareSnapshot?.totalChargePaise) ||
          8000,
      ),
    );
    const discount = calculatePoolFareDiscount(baseFarePaise);
    const requestId = `pool_req_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const coRiderRideId = String(dto?.coRiderRideId || `ride_co_${randomUUID().replace(/-/g, '').slice(0, 10)}`).trim();
    const expiresAt = resolvePoolConsentExpiry(now);

    const poolConsent: PoolConsentRecord = {
      requestId,
      coRiderRideId,
      pickupLabel: String(dto?.pickupLabel || 'Nearby En-Route Pickup').trim().slice(0, 120),
      dropLabel: String(dto?.dropLabel || 'Along Your Route Drop').trim().slice(0, 120),
      seats: requestedSeats,
      detourKm: guard.detourKm,
      detourPct: guard.detourPct,
      coRiderFarePaise: discount.coRiderFarePaise,
      discountPaise: discount.discountPaise,
      primaryRebatePaise: discount.primaryRebatePaise,
      status: 'pending',
      requestedAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    };

    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId: id, status: 'in_progress' },
      { $set: { poolConsent, updatedAt: now } },
    );
    if (modified === 0) {
      throw new ConflictException({ code: 'RIDE_INVALID_STATE', message: 'Ride state changed' });
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'rides.ride.pool_requested',
      entity: 'rides.ride',
      entityId: id,
      after: { requestId, coRiderRideId, detourKm: guard.detourKm, expiresAt: poolConsent.expiresAt },
    });
    return toRideDto({ ...ride, poolConsent }, { now });
  }

  /** Captain cancels or clears a pending/expired pool request. */
  async cancelPoolRequest(
    rider: RideRiderPrincipal,
    rideId: string,
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const id = clean(rideId, 'rideId');
    const now = normalizeNow(options.now);
    const { ride } = await this.loadAssignedRide(companyId, id, riderId, now);
    const nextConsent = ride.poolConsent
      ? { ...ride.poolConsent, status: 'cancelled', respondedAt: now.toISOString() }
      : undefined;
    await updateOneModel(
      this.rides,
      { companyId, rideId: id },
      { $set: { poolConsent: nextConsent, updatedAt: now } },
    );
    return toRideDto({ ...ride, poolConsent: nextConsent }, { now });
  }

  /** Primary customer responds to a pending mid-ride pool consent request (20s timeout). */
  async respondPoolConsent(
    customer: RideCustomerPrincipal,
    rideId: string,
    dto: { requestId?: string; decision?: string },
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    const companyId = String(customer?.companyId || '').trim();
    const customerId = String(customer?.customerId || '').trim();
    if (!companyId || !customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Customer identity is incomplete' });
    }
    const id = clean(rideId, 'rideId');
    const decision = normalizePoolDecision(dto?.decision);
    const now = normalizeNow(options.now);
    const ride = await findOneLean(this.rides, { companyId, rideId: id });
    if (!ride) {
      throw new NotFoundException({ code: 'RIDE_NOT_FOUND', message: 'Ride not found', rideId: id });
    }
    if (String(ride.customerId || '') !== customerId) {
      throw new ForbiddenException({ code: 'RIDE_FORBIDDEN', message: 'Ride belongs to another customer' });
    }
    if (String(ride.status) !== 'in_progress') {
      throw new ConflictException({
        code: 'RIDE_INVALID_STATE',
        message: 'Pool consent is only valid while the trip is in progress',
      });
    }
    const consent: PoolConsentRecord | undefined = ride.poolConsent;
    if (!consent || consent.status !== 'pending') {
      throw new ConflictException({
        code: 'POOL_CONSENT_NOT_PENDING',
        message: 'No pending pool consent request found',
      });
    }
    const reqId = String(dto?.requestId || '').trim();
    if (reqId && reqId !== consent.requestId) {
      throw new ConflictException({
        code: 'POOL_CONSENT_MISMATCH',
        message: 'Consent request ID does not match active request',
      });
    }
    if (isPoolConsentExpired(consent.expiresAt, now)) {
      const expiredConsent: PoolConsentRecord = {
        ...consent,
        status: 'expired',
        respondedAt: now.toISOString(),
      };
      await updateOneModel(
        this.rides,
        { companyId, rideId: id },
        { $set: { poolConsent: expiredConsent, updatedAt: now } },
      );
      throw new ConflictException({
        code: 'POOL_CONSENT_EXPIRED',
        message: 'Shared pool consent request expired after 20 seconds',
      });
    }

    const updatedConsent: PoolConsentRecord = {
      ...consent,
      status: decision === 'accept' ? 'accepted' : 'declined',
      respondedAt: now.toISOString(),
    };
    const coRiders: PoolCoRiderRecord[] = Array.isArray(ride.poolCoRiders)
      ? ride.poolCoRiders.map((c: any) => ({ ...c }))
      : [];
    let poolEnabled = ride.poolEnabled === true;

    if (decision === 'accept') {
      poolEnabled = true;
      const otpCode = String(1000 + Math.floor(Math.random() * 9000));
      coRiders.push({
        coRiderRideId: consent.coRiderRideId,
        requestId: consent.requestId,
        pickupLabel: consent.pickupLabel,
        dropLabel: consent.dropLabel,
        seats: consent.seats,
        farePaise: consent.coRiderFarePaise,
        discountPaise: consent.discountPaise,
        receiptId: `rcpt_${randomUUID().replace(/-/g, '').slice(0, 10)}`,
        otpCode,
        status: 'awaiting_pickup',
        acceptedAt: now.toISOString(),
      });
    }

    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId: id, status: 'in_progress' },
      {
        $set: {
          poolEnabled,
          poolConsent: updatedConsent,
          poolCoRiders: coRiders,
          updatedAt: now,
        },
      },
    );
    if (modified === 0) {
      throw new ConflictException({ code: 'RIDE_INVALID_STATE', message: 'Ride state changed' });
    }
    await this.writeAudit({
      companyId,
      actorId: customerId,
      action: decision === 'accept' ? 'rides.ride.pool_accepted' : 'rides.ride.pool_declined',
      entity: 'rides.ride',
      entityId: id,
      after: { requestId: consent.requestId, coRiderRideId: consent.coRiderRideId, decision },
    });
    return toRideDto(
      { ...ride, poolEnabled, poolConsent: updatedConsent, poolCoRiders: coRiders },
      { now },
    );
  }

  // -------------------------------------------------------------------------
  // Hourly Rentals: captain opt-in, handover mode, odometer & overage timer
  // -------------------------------------------------------------------------

  async getRentalPreference(rider: RideRiderPrincipal): Promise<{ ok: true; riderId: string; acceptsHourlyRentals: boolean }> {
    const { companyId, riderId } = this.riderIdentity(rider);
    if (!this.availabilities) {
      return { ok: true, riderId, acceptsHourlyRentals: false };
    }
    const row = await findOneLean(this.availabilities, { companyId, riderId });
    return {
      ok: true,
      riderId,
      acceptsHourlyRentals: row?.acceptsHourlyRentals === true,
    };
  }

  async setRentalPreference(
    rider: RideRiderPrincipal,
    dto: { acceptsHourlyRentals?: boolean },
    options: RideTripOptions = {},
  ): Promise<{ ok: true; riderId: string; acceptsHourlyRentals: boolean }> {
    const { companyId, riderId } = this.riderIdentity(rider);
    if (typeof dto?.acceptsHourlyRentals !== 'boolean') {
      throw new BadRequestException('acceptsHourlyRentals must be a boolean');
    }
    if (!this.availabilities) {
      throw new ConflictException({ code: 'AVAILABILITY_UNAVAILABLE', message: 'Rider availability store is unavailable' });
    }
    const now = normalizeNow(options.now);
    const modified = await updateOneModel(
      this.availabilities,
      { companyId, riderId },
      { $set: { acceptsHourlyRentals: dto.acceptsHourlyRentals, updatedAt: now } },
    );
    if (modified === 0) {
      const existing = await findOneLean(this.availabilities, { companyId, riderId });
      if (!existing) {
        throw new NotFoundException({ code: 'RIDER_AVAILABILITY_NOT_FOUND', message: 'Rider availability record not found' });
      }
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'rides.rider.rental_preference_updated',
      entity: 'delivery.rideravailability',
      entityId: riderId,
      after: { acceptsHourlyRentals: dto.acceptsHourlyRentals },
    });
    return {
      ok: true,
      riderId,
      acceptsHourlyRentals: dto.acceptsHourlyRentals,
    };
  }

  async setRentalHandover(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: { handoverMode?: string },
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const id = clean(rideId, 'rideId');
    const mode = String(dto?.handoverMode ?? '').trim().toLowerCase();
    if (mode !== 'owner_delivers' && mode !== 'customer_pickup') {
      throw new BadRequestException('handoverMode must be owner_delivers or customer_pickup');
    }
    const now = normalizeNow(options.now);
    const { ride } = await this.loadAssignedRide(companyId, id, riderId, now);
    if (String(ride.rideType || 'standard') !== 'rental') {
      throw new UnprocessableEntityException({
        code: 'RIDE_NOT_RENTAL',
        message: 'Handover mode is only supported for hourly rental rides',
      });
    }
    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId: id },
      { $set: { handoverMode: mode, updatedAt: now } },
    );
    if (modified === 0) {
      throw new ConflictException({ code: 'RIDE_INVALID_STATE', message: 'Ride state changed while updating handover mode' });
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'rides.rental.handover_set',
      entity: 'rides.ride',
      entityId: id,
      after: { handoverMode: mode },
    });
    return toRideDto({ ...ride, handoverMode: mode }, { now });
  }

  async recordRentalStartOdometer(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: { startKm?: number },
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const id = clean(rideId, 'rideId');
    const startKm = Number(dto?.startKm);
    if (!Number.isFinite(startKm) || startKm < 0) {
      throw new BadRequestException('startKm must be a non-negative number');
    }
    const now = normalizeNow(options.now);
    const { ride } = await this.loadAssignedRide(companyId, id, riderId, now);
    if (String(ride.rideType || 'standard') !== 'rental') {
      throw new UnprocessableEntityException({
        code: 'RIDE_NOT_RENTAL',
        message: 'Start odometer is only supported for hourly rental rides',
      });
    }
    const normalizedStartKm = Math.round(startKm * 100) / 100;
    const odometer = {
      ...(ride.odometer && typeof ride.odometer === 'object' ? ride.odometer : {}),
      startKm: normalizedStartKm,
      startCapturedAt: now.toISOString(),
    };
    const includedMinutes = Math.max(0, Math.trunc(Number(ride.rentalSnapshot?.includedMinutes) || 0));
    const timerStartedAt = ride.rentalTimer?.startedAt ?? now.toISOString();
    const timerEndsAt =
      ride.rentalTimer?.endsAt ??
      (includedMinutes > 0
        ? new Date(new Date(timerStartedAt).getTime() + includedMinutes * 60_000).toISOString()
        : undefined);
    const rentalTimer = {
      ...(ride.rentalTimer && typeof ride.rentalTimer === 'object' ? ride.rentalTimer : {}),
      startedAt: timerStartedAt,
      ...(timerEndsAt ? { endsAt: timerEndsAt } : {}),
    };
    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId: id },
      { $set: { odometer, rentalTimer, updatedAt: now } },
    );
    if (modified === 0) {
      throw new ConflictException({ code: 'RIDE_INVALID_STATE', message: 'Ride state changed while recording start odometer' });
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'rides.rental.start_odometer_recorded',
      entity: 'rides.ride',
      entityId: id,
      after: { startKm: normalizedStartKm, capturedAt: now.toISOString() },
    });
    return toRideDto({ ...ride, odometer, rentalTimer }, { now });
  }

  async recordRentalEndOdometer(
    rider: RideRiderPrincipal,
    rideId: string,
    dto: { endKm?: number },
    options: RideTripOptions = {},
  ): Promise<Record<string, any>> {
    const { companyId, riderId } = this.riderIdentity(rider);
    const id = clean(rideId, 'rideId');
    const endKm = Number(dto?.endKm);
    if (!Number.isFinite(endKm) || endKm < 0) {
      throw new BadRequestException('endKm must be a non-negative number');
    }
    const now = normalizeNow(options.now);
    const { ride } = await this.loadAssignedRide(companyId, id, riderId, now);
    if (String(ride.rideType || 'standard') !== 'rental') {
      throw new UnprocessableEntityException({
        code: 'RIDE_NOT_RENTAL',
        message: 'End odometer is only supported for hourly rental rides',
      });
    }
    const startKmRaw = Number(ride.odometer?.startKm);
    if (!Number.isFinite(startKmRaw) || startKmRaw < 0) {
      throw new UnprocessableEntityException({
        code: 'RENTAL_START_ODOMETER_MISSING',
        message: 'Record start odometer before capturing end odometer',
      });
    }
    const normalizedEndKm = Math.round(endKm * 100) / 100;
    if (normalizedEndKm < startKmRaw) {
      throw new BadRequestException({
        code: 'RENTAL_INVALID_ODOMETER',
        message: `endKm (${normalizedEndKm}) cannot be less than startKm (${startKmRaw})`,
      });
    }
    const drivenKm = Math.round(Math.max(0, normalizedEndKm - startKmRaw) * 100) / 100;
    const startDate =
      asDate(ride.rentalTimer?.startedAt) ??
      asDate(ride.startedAt) ??
      asDate(ride.odometer?.startCapturedAt) ??
      now;
    const elapsedMinutes = Math.max(0, Math.round((now.getTime() - startDate.getTime()) / 60_000));
    const snapshot = ride.rentalSnapshot ?? {
      includedKm: 0,
      includedMinutes: 0,
      extraKmPaise: 0,
      extraMinPaise: 0,
    };
    const overage = calculateRentalOverage({
      snapshot: {
        includedKm: Number(snapshot.includedKm) || 0,
        includedMinutes: Number(snapshot.includedMinutes) || 0,
        extraKmPaise: Number(snapshot.extraKmPaise) || 0,
        extraMinPaise: Number(snapshot.extraMinPaise) || 0,
      },
      actualKm: drivenKm,
      actualMinutes: elapsedMinutes,
    });

    const odometer = {
      ...(ride.odometer && typeof ride.odometer === 'object' ? ride.odometer : {}),
      startKm: startKmRaw,
      endKm: normalizedEndKm,
      endCapturedAt: now.toISOString(),
      drivenKm,
    };
    const rentalTimer = {
      ...(ride.rentalTimer && typeof ride.rentalTimer === 'object' ? ride.rentalTimer : {}),
      startedAt: startDate.toISOString(),
      endedAt: now.toISOString(),
      elapsedMinutes,
      extraMinutes: overage.extraMinutes,
      extraKm: overage.extraKm,
      extraKmChargePaise: overage.extraKmChargePaise,
      extraMinChargePaise: overage.extraMinChargePaise,
      overagePaise: overage.totalOveragePaise,
    };

    const prepaidLocked =
      ride.payment?.prepaid === true || String(ride.paymentStatus || '').toLowerCase() === 'paid';
    const $set: Record<string, any> = {
      odometer,
      rentalTimer,
      updatedAt: now,
    };
    let nextFareSnapshot = ride.fareSnapshot && typeof ride.fareSnapshot === 'object'
      ? { ...ride.fareSnapshot }
      : {};
    let nextAmountDuePaise = ride.amountDuePaise;

    if (!prepaidLocked && overage.totalOveragePaise > 0) {
      const prevOverage = Math.max(0, Math.trunc(Number(ride.rentalTimer?.overagePaise) || 0));
      const baseTotal = Math.max(
        0,
        Math.trunc(Number(nextFareSnapshot.totalChargePaise) || 0) - prevOverage,
      );
      const baseSubtotal = Math.max(
        0,
        Math.trunc(Number(nextFareSnapshot.fareSubtotalPaise) || 0) - prevOverage,
      );
      nextFareSnapshot = {
        ...nextFareSnapshot,
        distanceFarePaise: overage.extraKmChargePaise,
        timeFarePaise: overage.extraMinChargePaise,
        fareSubtotalPaise: baseSubtotal + overage.totalOveragePaise,
        totalChargePaise: baseTotal + overage.totalOveragePaise,
      };
      nextAmountDuePaise = nextFareSnapshot.totalChargePaise;
      $set.fareSnapshot = nextFareSnapshot;
      $set.amountDuePaise = nextAmountDuePaise;
    }

    const modified = await updateOneModel(
      this.rides,
      { companyId, rideId: id },
      { $set },
    );
    if (modified === 0) {
      throw new ConflictException({ code: 'RIDE_INVALID_STATE', message: 'Ride state changed while recording end odometer' });
    }
    await this.writeAudit({
      companyId,
      actorId: riderId,
      action: 'rides.rental.end_odometer_recorded',
      entity: 'rides.ride',
      entityId: id,
      after: {
        startKm: startKmRaw,
        endKm: normalizedEndKm,
        drivenKm,
        elapsedMinutes,
        overagePaise: overage.totalOveragePaise,
        prepaidLocked,
      },
    });
    return toRideDto(
      {
        ...ride,
        odometer,
        rentalTimer,
        fareSnapshot: nextFareSnapshot,
        ...(nextAmountDuePaise !== undefined ? { amountDuePaise: nextAmountDuePaise } : {}),
      },
      { now },
    );
  }
}
