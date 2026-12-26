import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import { DeliveryAssignment, DeliveryAssignmentDocument } from '../dispatch/schemas/delivery-assignment.schema';
import { DeliveryJobStateMachineService } from '../jobs/delivery-job-state.service';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { DeliveryStop, DeliveryStopDocument } from '../jobs/schemas/delivery-stop.schema';
import { extractAddressGeo, haversineMeters } from '../maps/delivery-map.geometry';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import { buildTrackingRealtimePatch } from '../tracking/delivery-tracking.service';
import { RiderAvailability, RiderAvailabilityDocument } from './schemas/rider-availability.schema';
import { resolveDeliveryLocationPolicy } from './rider-location.policy';
import type { DeliveryRiderPrincipal } from './rider-bearer.guard';

export type DeliveryArrivalStage = 'pickup' | 'drop';

export const DELIVERY_ARRIVAL_DEFAULT_GEOFENCE_M = 100;
export const DELIVERY_ARRIVAL_MIN_GEOFENCE_M = 25;
export const DELIVERY_ARRIVAL_MAX_GEOFENCE_M = 100;

export const DELIVERY_ARRIVAL_REASON_CODES = {
  outsideGeofence: 'OUTSIDE_ARRIVAL_GEOFENCE',
  accuracyTooLow: 'ARRIVAL_ACCURACY_TOO_LOW',
  locationRequired: 'ARRIVAL_LOCATION_REQUIRED',
  locationStale: 'ARRIVAL_LOCATION_STALE',
  spoofed: 'LOCATION_SPOOFED',
  geofenceUnavailable: 'ARRIVAL_GEOFENCE_UNAVAILABLE',
  assignmentNotActive: 'ASSIGNMENT_NOT_ACTIVE',
  leaseRevoked: 'ASSIGNMENT_LEASE_REVOKED',
  leaseExpired: 'ASSIGNMENT_LEASE_EXPIRED',
  invalidJobStatus: 'INVALID_JOB_STATUS',
} as const;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function resolveDeliveryArrivalPolicy(
  env: NodeJS.ProcessEnv = process.env,
  overrideRadiusM?: number,
): { radiusM: number; maxAccuracyM: number; staleAfterSec: number } {
  const locationPolicy = resolveDeliveryLocationPolicy(env);
  const raw =
    overrideRadiusM !== undefined
      ? Number(overrideRadiusM)
      : env?.DELIVERY_ARRIVAL_GEOFENCE_M !== undefined && String(env.DELIVERY_ARRIVAL_GEOFENCE_M).trim() !== ''
        ? Number(env.DELIVERY_ARRIVAL_GEOFENCE_M)
        : DELIVERY_ARRIVAL_DEFAULT_GEOFENCE_M;
  return {
    radiusM: clamp(Number.isFinite(raw) ? raw : DELIVERY_ARRIVAL_DEFAULT_GEOFENCE_M, DELIVERY_ARRIVAL_MIN_GEOFENCE_M, DELIVERY_ARRIVAL_MAX_GEOFENCE_M),
    maxAccuracyM: locationPolicy.maxAccuracyM,
    staleAfterSec: locationPolicy.staleAfterSec,
  };
}

export interface RiderArriveInput {
  geo: { lat: number; lng: number };
  accuracyM: number;
}

export interface RiderArrivalAck {
  ok: boolean;
  jobId: string;
  status: string;
  otpRequired?: boolean;
  message?: string;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date : null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function resolveTargetGeo(job: any, stage: DeliveryArrivalStage): { lat: number; lng: number } | null {
  const direct = extractAddressGeo(stage === 'pickup' ? job?.pickup : job?.drop);
  if (direct) return direct;
  const stops = Array.isArray(job?.stops) ? job.stops : [];
  const stop = stops.find((entry: any) => String(entry?.type ?? '').toLowerCase() === stage);
  if (stop) {
    return extractAddressGeo(stop.address) ?? extractAddressGeo(stop.geo) ?? extractAddressGeo(stop);
  }
  return null;
}

/**
 * Geofence-verified pickup/drop arrival (Chunk 4.4, Plan 8.4).
 *
 * Requires an active assignment/lease, a fresh non-spoofed server-verified
 * location ping, accurate GPS, and both the request geofence and last server
 * location within the configured <=100 m radius. Only then transitions the
 * job state machine, records arrival evidence/audit, updates the stop and
 * publishes a sequenced `job:state_changed` event.
 */
@Injectable()
export class RiderArrivalService {
  private readonly logger = new Logger(RiderArrivalService.name);

  constructor(
    @InjectModel(DeliveryJob.name) private readonly jobsModel: Model<DeliveryJobDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    @InjectModel(DeliveryStop.name) private readonly stops: Model<DeliveryStopDocument>,
    private readonly jobsState: DeliveryJobStateMachineService,
    private readonly realtime: DeliveryRealtimeGateway,
    @Optional() private readonly audit?: AuditLogService,
  ) {}

  private async safePublish(fn: () => Promise<any>): Promise<void> {
    try {
      await fn();
    } catch (error: any) {
      this.logger.warn(`arrival realtime publish failed: ${error?.message || error}`);
    }
  }

  async arrive(
    jobIdInput: string,
    stage: DeliveryArrivalStage,
    dto: RiderArriveInput,
    actor: DeliveryRiderPrincipal,
    options: { now?: Date; env?: NodeJS.ProcessEnv; geofenceRadiusM?: number } = {},
  ): Promise<RiderArrivalAck> {
    const jobId = String(jobIdInput || '').trim();
    if (!jobId) throw new BadRequestException('jobId is required');
    if (stage !== 'pickup' && stage !== 'drop') throw new BadRequestException('stage must be pickup or drop');
    const companyId = String(actor?.companyId || '').trim();
    const riderId = String(actor?.riderId || '').trim();
    if (!companyId || !riderId) throw new ForbiddenException('Rider identity is required');
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Arrival payload is required');
    const lat = Number(dto.geo?.lat);
    const lng = Number(dto.geo?.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new BadRequestException('geo must contain valid lat (-90..90) and lng (-180..180)');
    }
    const accuracyM = Number(dto.accuracyM);
    if (!Number.isFinite(accuracyM) || accuracyM < 0 || accuracyM > 5000) {
      throw new BadRequestException('accuracyM must be between 0 and 5000');
    }
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const env = options.env ?? process.env;
    const policy = resolveDeliveryArrivalPolicy(env, options.geofenceRadiusM);
    const expectedFrom = stage === 'pickup' ? 'en_route_pickup' : 'in_transit';
    const targetStatus = stage === 'pickup' ? 'arrived_pickup' : 'arrived_drop';
    const stageLabel = stage === 'pickup' ? 'pickup' : 'drop';

    const job = plain(await this.jobsModel.findOne({ companyId, jobId }).lean());
    if (!job) throw new NotFoundException({ code: 'JOB_NOT_FOUND', message: 'Delivery job not found', jobId });

    const assignment = plain(
      await this.assignments
        .findOne({ companyId, jobId, riderId, isActive: true })
        .lean(),
    );
    if (!assignment || (job.assignment?.riderId && String(job.assignment.riderId) !== riderId)) {
      throw new ForbiddenException({
        code: DELIVERY_ARRIVAL_REASON_CODES.assignmentNotActive,
        message: 'Rider is not actively assigned to this job',
        jobId,
      });
    }

    const leaseRevokedAt =
      asDate(assignment.leaseRevokedAt) ?? asDate(job.assignment?.leaseRevokedAt);
    if (leaseRevokedAt) {
      throw new ConflictException({
        code: DELIVERY_ARRIVAL_REASON_CODES.leaseRevoked,
        message: 'Delivery assignment lease has been revoked',
        jobId,
        revokedAt: leaseRevokedAt.toISOString(),
      });
    }
    const leaseExpiresAt =
      asDate(assignment.leaseExpiresAt) ?? asDate(job.assignment?.leaseExpiresAt);
    if (leaseExpiresAt && leaseExpiresAt.getTime() <= now.getTime()) {
      throw new ConflictException({
        code: DELIVERY_ARRIVAL_REASON_CODES.leaseExpired,
        message: 'Delivery assignment lease has expired',
        jobId,
        expiresAt: leaseExpiresAt.toISOString(),
      });
    }

    const currentStatus = String(job.status ?? '');
    if (currentStatus === targetStatus) {
      return {
        ok: true,
        jobId,
        status: currentStatus,
        otpRequired: true,
        message: stage === 'pickup' ? 'Already arrived at pickup' : 'Already arrived at drop',
      };
    }
    if (currentStatus !== expectedFrom) {
      throw new ConflictException({
        code: DELIVERY_ARRIVAL_REASON_CODES.invalidJobStatus,
        message: `Job status '${currentStatus}' cannot be marked arrived at ${stageLabel}; expected '${expectedFrom}'`,
        jobId,
        status: currentStatus,
        expectedStatus: expectedFrom,
      });
    }

    const target = resolveTargetGeo(job, stage);
    if (!target) {
      throw new UnprocessableEntityException({
        code: DELIVERY_ARRIVAL_REASON_CODES.geofenceUnavailable,
        message: `The ${stageLabel} point is missing verified coordinates; contact support`,
        jobId,
        stage,
      });
    }

    const availability = plain(
      await this.availabilities.findOne({ companyId, riderId }).lean(),
    );
    if (availability?.mockLocationFlagged === true) {
      throw new UnprocessableEntityException({
        code: DELIVERY_ARRIVAL_REASON_CODES.spoofed,
        message: 'Arrival is blocked because rider location was flagged as mocked/spoofed; contact support',
        jobId,
        supportOption: 'Contact support to verify your arrival manually.',
      });
    }
    if (accuracyM > policy.maxAccuracyM) {
      throw new UnprocessableEntityException({
        code: DELIVERY_ARRIVAL_REASON_CODES.accuracyTooLow,
        message: `GPS accuracy must be within ${policy.maxAccuracyM} m to confirm arrival`,
        jobId,
        stage,
        accuracyM,
        maxAccuracyM: policy.maxAccuracyM,
        supportOption: 'Move to an open area, refresh GPS, or contact support.',
      });
    }
    const serverLat = Number(availability?.lat);
    const serverLng = Number(availability?.lng);
    const lastLocationAt = asDate(availability?.lastLocationAt);
    if (
      !availability ||
      !Number.isFinite(serverLat) ||
      !Number.isFinite(serverLng) ||
      !lastLocationAt
    ) {
      throw new UnprocessableEntityException({
        code: DELIVERY_ARRIVAL_REASON_CODES.locationRequired,
        message: 'A recent verified location ping is required before marking arrival',
        jobId,
        stage,
        supportOption: 'Send a location update from the rider app, then retry arrival.',
      });
    }
    const locationAgeMs = now.getTime() - lastLocationAt.getTime();
    if (locationAgeMs > policy.staleAfterSec * 1000) {
      throw new UnprocessableEntityException({
        code: DELIVERY_ARRIVAL_REASON_CODES.locationStale,
        message: `Last verified location is too old (${Math.round(locationAgeMs / 1000)}s > ${policy.staleAfterSec}s); refresh GPS and retry`,
        jobId,
        stage,
        ageSec: Math.round(locationAgeMs / 1000),
        maxAgeSec: policy.staleAfterSec,
        supportOption: 'Refresh GPS and send a location update; contact support if the problem persists.',
      });
    }
    const serverAccuracyRaw = Number(availability.accuracyM);
    if (Number.isFinite(serverAccuracyRaw) && serverAccuracyRaw > policy.maxAccuracyM) {
      throw new UnprocessableEntityException({
        code: DELIVERY_ARRIVAL_REASON_CODES.accuracyTooLow,
        message: `Last verified location accuracy (${Math.round(serverAccuracyRaw)} m) is worse than ${policy.maxAccuracyM} m`,
        jobId,
        stage,
        accuracyM: serverAccuracyRaw,
        maxAccuracyM: policy.maxAccuracyM,
        supportOption: 'Refresh GPS in the rider app or contact support.',
      });
    }

    const requestGeo = { lat, lng };
    const serverGeo = { lat: serverLat, lng: serverLng };
    const requestDistanceM = haversineMeters(target, requestGeo);
    const serverDistanceM = haversineMeters(target, serverGeo);
    const distanceM = Math.max(requestDistanceM, serverDistanceM);
    if (requestDistanceM > policy.radiusM || serverDistanceM > policy.radiusM) {
      throw new UnprocessableEntityException({
        code: DELIVERY_ARRIVAL_REASON_CODES.outsideGeofence,
        message: `You are ${Math.round(distanceM)} m from the ${stageLabel} point; arrival requires being within ${policy.radiusM} m. Move closer or contact support.`,
        jobId,
        stage,
        distanceM: round1(distanceM),
        requestDistanceM: round1(requestDistanceM),
        serverDistanceM: round1(serverDistanceM),
        radiusM: policy.radiusM,
        verifiedLocationRequired: true,
        supportOption: 'If GPS is inaccurate, contact support to verify your arrival.',
      });
    }

    const evidence = {
      stage,
      verified: true,
      verifiedAt: now.toISOString(),
      geo: requestGeo,
      serverGeo,
      accuracyM,
      requestDistanceM: round1(requestDistanceM),
      serverDistanceM: round1(serverDistanceM),
      distanceM: round1(distanceM),
      geofenceRadiusM: policy.radiusM,
      source: 'rider_arrive_api',
    };
    const existingArrival =
      job.arrival && typeof job.arrival === 'object' ? { ...job.arrival } : {};
    const beforeAssignment =
      job.assignment && typeof job.assignment === 'object' ? { ...job.assignment } : {};
    const assignmentPatch = {
      ...beforeAssignment,
      ...(stage === 'pickup'
        ? {
            arrivedPickupAt: now,
            arrivedPickupGeo: requestGeo,
            arrivedPickupDistanceM: evidence.distanceM,
          }
        : {
            arrivedDropAt: now,
            arrivedDropGeo: requestGeo,
            arrivedDropDistanceM: evidence.distanceM,
          }),
    };
    const leaseToken = String(assignment.leaseToken ?? job.assignment?.leaseToken ?? '').trim();

    const updated = await this.jobsState.transitionJob({
      jobId,
      companyId,
      from: expectedFrom,
      to: targetStatus,
      actor: { type: 'rider', id: riderId },
      ...(leaseToken ? { leaseToken } : {}),
      reason: 'arrival_geofence_verified',
      note: stage === 'pickup' ? 'Arrived at pickup within geofence' : 'Arrived at drop within geofence',
      patch: {
        arrival: { ...existingArrival, [stage]: evidence },
        assignment: assignmentPatch,
      },
      payload: {
        stage,
        arrivalDistanceM: evidence.distanceM,
        geofenceRadiusM: policy.radiusM,
        accuracyM,
        arrivalVerifiedAt: now.toISOString(),
      },
      now,
    });

    try {
      await this.stops.updateOne(
        { companyId, jobId, type: stage },
        {
          $set: {
            status: 'arrived',
            arrivedAt: now,
            arrivalGeo: requestGeo,
            arrivalAccuracyM: accuracyM,
            arrivalDistanceM: evidence.distanceM,
            arrivalGeofenceRadiusM: policy.radiusM,
            arrivalVerifiedAt: now,
          },
        },
      );
    } catch (error: any) {
      this.logger.warn(`stop arrival update failed: ${error?.message || error}`);
    }

    if (this.audit) {
      try {
        await this.audit.write({
          companyId,
          actorId: riderId,
          action: `delivery.job.arrival.${stage}`,
          entity: 'delivery.job',
          entityId: jobId,
          before: { status: expectedFrom, version: job.version ?? null },
          after: {
            status: targetStatus,
            version: updated?.version ?? null,
            assignmentId: assignment.assignmentId,
            ...evidence,
          },
        });
      } catch {
        /* audit is additive */
      }
    }

    const sequence = Number(updated?.eventSequence ?? Number(job.eventSequence ?? 0) + 1);
    const trackingJob = {
      ...(updated && typeof updated === 'object' ? updated : job),
      status: targetStatus,
      arrival: {
        ...(job?.arrival && typeof job.arrival === 'object' ? job.arrival : {}),
        [stage]: { verified: true, distanceM: evidence.distanceM },
      },
    };
    const tracking = buildTrackingRealtimePatch(trackingJob, now);
    await this.safePublish(() =>
      this.realtime.publishToJob(jobId, 'job:state_changed', {
        jobId,
        prevState: expectedFrom,
        nextState: targetStatus,
        status: targetStatus,
        otpRequired: true,
        note: stage === 'pickup' ? 'Arrived at pickup within geofence' : 'Arrived at drop within geofence',
        seq: sequence,
        version: Number(updated?.version ?? Number(job.version ?? 0) + 1),
        ts: now.toISOString(),
        tracking,
        ...(tracking.rider ? { rider: tracking.rider } : {}),
        arrival: {
          stage,
          distanceM: evidence.distanceM,
          radiusM: policy.radiusM,
          verified: true,
        },
      }),
    );

    return {
      ok: true,
      jobId,
      status: targetStatus,
      otpRequired: true,
      message: stage === 'pickup' ? 'Arrived at pickup' : 'Arrived at drop',
    };
  }
}
