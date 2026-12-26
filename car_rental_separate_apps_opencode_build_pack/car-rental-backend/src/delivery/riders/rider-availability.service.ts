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
import type { RiderAvailabilityActionDto } from '../contracts/rider.dto';
import type { RiderAvailabilityStateDto } from '../contracts/response.dto';
import { DeliveryAssignment, DeliveryAssignmentDocument } from '../dispatch/schemas/delivery-assignment.schema';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import type { DeliveryRiderPrincipal } from './rider-bearer.guard';
import { resolveDeliveryLocationPolicy } from './rider-location.policy';
import {
  AVAILABILITY_ERROR_CODES,
  normalizeAvailabilityStatus,
  resolveAvailabilityTransition,
  type RiderAvailabilityAction,
} from './rider-availability.rules';
import {
  evaluateRiderOnboardingReadiness,
  type RiderOnboardingReadinessResult,
} from './rider-profile.rules';
import { Rider, RiderDocument } from './schemas/rider.schema';
import {
  RiderAvailability,
  RiderAvailabilityDocument,
  buildRiderAvailabilityGeo,
} from './schemas/rider-availability.schema';
import {
  RiderDocumentRecord,
  RiderDocumentRecordDocument,
} from './schemas/rider-document.schema';
import { RiderVehicle, RiderVehicleDocument } from './schemas/rider-vehicle.schema';
import { RidesPresenceService } from '../../rides/presence/rides-presence.service';

export interface RiderAvailabilityOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

function iso(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

interface OnlineGeoSeed {
  lat: number;
  lng: number;
  accuracyM: number;
  geo: { type: 'Point'; coordinates: [number, number] };
  h3r8: string;
  h3r9: string;
}

/**
 * Rider availability/shift state machine (Chunk 5.4).
 *
 * POST /rider/availability/online requires the onboarding checklist
 * (profile, zones, vehicle, KYC/vehicle docs live expiry, shift selfie) to
 * pass. Going online can optionally seed the initial GPS location/heartbeat
 * from the action payload; subsequent heartbeats arrive via POST /rider/location
 * and stale heartbeats auto-offline via the Chunk 4.3 sweep. Offline is
 * blocked while an active job is in progress; pause stops new offers without
 * dropping an active job.
 */
@Injectable()
export class RiderAvailabilityService {
  private readonly logger = new Logger(RiderAvailabilityService.name);

  constructor(
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    @InjectModel(RiderVehicle.name) private readonly vehicles: Model<RiderVehicleDocument>,
    @InjectModel(RiderDocumentRecord.name)
    private readonly documents: Model<RiderDocumentRecordDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    private readonly realtime: DeliveryRealtimeGateway,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly presence?: RidesPresenceService,
  ) {}

  private now(options: RiderAvailabilityOptions): Date {
    return options.now instanceof Date && Number.isFinite(options.now.getTime())
      ? options.now
      : new Date();
  }

  private env(options: RiderAvailabilityOptions): NodeJS.ProcessEnv {
    return options.env ?? process.env;
  }

  private scope(actor: DeliveryRiderPrincipal): { companyId: string; riderId: string } {
    const companyId = String(actor?.companyId ?? '').trim();
    const riderId = String(actor?.riderId ?? '').trim();
    if (!companyId || !riderId) {
      throw new ForbiddenException('Rider identity is required');
    }
    return { companyId, riderId };
  }

  private normalizeReason(raw: unknown): string | undefined {
    if (raw === undefined || raw === null) return undefined;
    const reason = String(raw).trim();
    if (!reason) return undefined;
    if (reason.length > 200) {
      throw new BadRequestException('reason must be at most 200 characters');
    }
    return reason;
  }

  private parseOnlineSeed(
    dto: RiderAvailabilityActionDto,
    env: NodeJS.ProcessEnv,
  ): OnlineGeoSeed | undefined {
    const hasGeo = dto?.geo !== undefined && dto?.geo !== null;
    const hasAccuracy = dto?.accuracyM !== undefined && dto?.accuracyM !== null;
    if (!hasGeo && !hasAccuracy) return undefined;
    if (!hasGeo) {
      throw new BadRequestException('geo is required when accuracyM is provided');
    }
    const lat = Number(dto.geo?.lat);
    const lng = Number(dto.geo?.lng);
    if (
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      !Number.isFinite(lng) ||
      lng < -180 ||
      lng > 180
    ) {
      throw new BadRequestException('geo.lat/lng must be valid coordinates');
    }
    if (!hasAccuracy) {
      throw new BadRequestException('accuracyM is required when geo is provided');
    }
    const accuracyM = Number(dto.accuracyM);
    if (!Number.isFinite(accuracyM) || accuracyM < 0 || accuracyM > 5000) {
      throw new BadRequestException('accuracyM must be between 0 and 5000');
    }
    const policy = resolveDeliveryLocationPolicy(env);
    if (accuracyM > policy.maxAccuracyM) {
      throw new UnprocessableEntityException({
        code: 'LOCATION_INACCURATE',
        message: `accuracyM must be within ${policy.maxAccuracyM} m to go online`,
        accuracyM,
        maxAccuracyM: policy.maxAccuracyM,
      });
    }
    const derived = buildRiderAvailabilityGeo(lat, lng);
    return {
      lat,
      lng,
      accuracyM,
      geo: derived.geo,
      h3r8: derived.h3r8,
      h3r9: derived.h3r9,
    };
  }

  private stateDto(row: any): RiderAvailabilityStateDto {
    if (!row) {
      return { status: 'OFFLINE', acceptingJobs: false };
    }
    const since = iso(row.since);
    const heartbeatAt = iso(row.lastHeartbeatAt);
    const offlineAt = iso(row.offlineAt);
    const pausedAt = iso(row.pausedAt);
    const version = Number(row.version);
    return {
      status: normalizeAvailabilityStatus(row.status),
      ...(since ? { since } : {}),
      ...(heartbeatAt ? { heartbeatAt } : {}),
      acceptingJobs: Boolean(row.acceptingJobs),
      ...(Number.isFinite(version) ? { version } : {}),
      ...(row.stale === true ? { stale: true } : {}),
      ...(offlineAt ? { offlineAt } : {}),
      ...(pausedAt ? { pausedAt } : {}),
    };
  }

  private async writeAudit(
    action: string,
    companyId: string,
    riderId: string,
    before: Record<string, any>,
    after: Record<string, any>,
  ): Promise<void> {
    if (!this.audit) return;
    try {
      await this.audit.write({
        companyId,
        actorId: riderId,
        action,
        entity: 'delivery.rider',
        entityId: riderId,
        before,
        after,
      });
    } catch {
      /* audit is additive; availability state must still respond */
    }
  }

  private async safePublish(fn: () => Promise<any>): Promise<void> {
    try {
      await fn();
    } catch (error: any) {
      this.logger.warn(`availability realtime publish failed: ${error?.message || error}`);
    }
  }

  private async resolveActiveJob(
    companyId: string,
    riderId: string,
    availability: any,
  ): Promise<{ hasActiveJob: boolean; activeJobId?: string }> {
    if (availability?.activeJobId) {
      return { hasActiveJob: true, activeJobId: String(availability.activeJobId) };
    }
    if (availability?.activeAssignmentId) {
      return { hasActiveJob: true };
    }
    try {
      const assignment: any = plain(
        await this.assignments.findOne({ companyId, riderId, isActive: true }).lean(),
      );
      if (assignment) {
        return {
          hasActiveJob: true,
          ...(assignment.jobId ? { activeJobId: String(assignment.jobId) } : {}),
        };
      }
    } catch {
      /* fall through as no active job when the lookup is unavailable */
    }
    return { hasActiveJob: false };
  }

  private async resolveAutoZoneForGps(
    companyId: string,
    lat: number,
    lng: number,
  ): Promise<{ zoneId: string; name: string } | null> {
    try {
      const col = this.riders.db?.collection('ridezones');
      if (!col) return null;
      const rows: any[] = await col.find({ companyId, active: true }).toArray();
      const hits = rows
        .filter((z) => {
          const b = z?.bbox;
          if (!b) return false;
          return (
            lat >= Number(b.minLat) &&
            lat <= Number(b.maxLat) &&
            lng >= Number(b.minLng) &&
            lng <= Number(b.maxLng)
          );
        })
        .sort((a, b) => {
          // Prefer real zones over staging fallback, then smallest bbox area.
          const aFb = a?.zoneId === 'zone_india_staging' ? 1 : 0;
          const bFb = b?.zoneId === 'zone_india_staging' ? 1 : 0;
          if (aFb !== bFb) return aFb - bFb;
          const areaA = Math.abs(Number(a.bbox.maxLat) - Number(a.bbox.minLat)) * Math.abs(Number(a.bbox.maxLng) - Number(a.bbox.minLng));
          const areaB = Math.abs(Number(b.bbox.maxLat) - Number(b.bbox.minLat)) * Math.abs(Number(b.bbox.maxLng) - Number(b.bbox.minLng));
          return areaA - areaB;
        });
      const best = hits[0];
      if (!best?.zoneId) return null;
      return { zoneId: String(best.zoneId), name: String(best.name || best.zoneId) };
    } catch {
      return null;
    }
  }

  private async checkOnlineChecklist(
    companyId: string,
    riderId: string,
    rider: any,
    now: Date,
    env: NodeJS.ProcessEnv,
  ): Promise<RiderOnboardingReadinessResult> {
    const [vehicleRows, documentRows] = await Promise.all([
      this.vehicles.find({ companyId, riderId }).lean().catch(() => []),
      this.documents.find({ companyId, riderId }).lean().catch(() => []),
    ]);
    return evaluateRiderOnboardingReadiness({
      rider,
      vehicles: Array.isArray(vehicleRows) ? vehicleRows : [],
      documents: Array.isArray(documentRows) ? documentRows : [],
      now,
      env,
    });
  }

  private async applyAction(
    action: RiderAvailabilityAction,
    actor: DeliveryRiderPrincipal,
    dto: RiderAvailabilityActionDto,
    options: RiderAvailabilityOptions,
  ): Promise<RiderAvailabilityStateDto> {
    const { companyId, riderId } = this.scope(actor);
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException('Availability action payload is required');
    }
    const reason = this.normalizeReason(dto.reason);
    const now = this.now(options);
    const env = this.env(options);
    const rider: any = plain(
      await this.riders.findOne({ companyId, riderId }).lean(),
    );
    if (!rider) throw new NotFoundException('Rider profile not found');

    const availability: any = plain(
      await this.availabilities.findOne({ companyId, riderId }).lean(),
    );
    const currentStatus = normalizeAvailabilityStatus(availability?.status);
    const previousAccepting = Boolean(availability?.acceptingJobs);
    const activeJob = await this.resolveActiveJob(companyId, riderId, availability);
    const seed = action === 'online' ? this.parseOnlineSeed(dto, env) : undefined;

    let readiness: RiderOnboardingReadinessResult | undefined;
    if (action === 'online') {
      // Auto-resolve Captain's live operating zone from GPS before running the checklist
      // so Captains driving into another admin-configured zone never get blocked by stale zoneIds.
      if (seed && Number.isFinite(seed.lat) && Number.isFinite(seed.lng)) {
        const autoZone = await this.resolveAutoZoneForGps(companyId, seed.lat, seed.lng);
        if (autoZone) {
          const existingZones = Array.isArray(rider.zoneIds) ? rider.zoneIds.map(String) : [];
          if (!existingZones.includes(autoZone.zoneId) || rider.currentZoneId !== autoZone.zoneId) {
            await this.riders
              .updateOne(
                { companyId, riderId },
                {
                  $set: { currentZoneId: autoZone.zoneId },
                  $addToSet: { zoneIds: autoZone.zoneId },
                },
              )
              .catch(() => undefined);
            rider.currentZoneId = autoZone.zoneId;
            if (!existingZones.includes(autoZone.zoneId)) {
              rider.zoneIds = [...existingZones, autoZone.zoneId];
            }
          }
        }
      }
      readiness = await this.checkOnlineChecklist(companyId, riderId, rider, now, env);
    }

    const transition = resolveAvailabilityTransition({
      action,
      currentStatus,
      acceptingJobs: previousAccepting,
      hasActiveJob: activeJob.hasActiveJob,
      ...(action === 'online' ? { checklistPassed: readiness?.canGoOnline === true } : {}),
    });

    if (!transition.allowed) {
      const code = transition.errorCode ?? AVAILABILITY_ERROR_CODES.checklistFailed;
      const message =
        code === AVAILABILITY_ERROR_CODES.checklistFailed
          ? 'Rider cannot go online until the onboarding checklist passes'
          : code === AVAILABILITY_ERROR_CODES.activeJobInProgress
            ? 'Cannot go offline while an active job is in progress'
            : code === AVAILABILITY_ERROR_CODES.riderOffline
              ? 'Rider must be online before pausing offers'
              : 'Availability action is not allowed';
      throw new ConflictException({
        code,
        message,
        currentStatus,
        ...(activeJob.activeJobId ? { activeJobId: activeJob.activeJobId } : {}),
        ...(readiness
          ? {
              canGoOnline: false,
              blockingReasons: readiness.blockingReasons,
              blockingDetails: readiness.blockingDetails,
            }
          : {}),
      });
    }

    const nextStatus = transition.nextStatus!;
    const nextAccepting = transition.nextAcceptingJobs === true;
    const hasHousekeeping =
      Boolean(availability) &&
      (availability.pausedAt !== undefined ||
        availability.pausedFromStatus !== undefined ||
        availability.offlineAt !== undefined ||
        availability.autoOfflineFromStatus !== undefined);

    // Idempotent no-ops return current state without bumping version/audit.
    if (!transition.changed && !seed && !(action === 'online' && hasHousekeeping)) {
      return this.stateDto(availability);
    }

    const setFields: Record<string, any> = {
      status: nextStatus,
      acceptingJobs: nextAccepting,
      stale: false,
    };
    const unsetFields: Record<string, any> = {};
    const stateChanged = currentStatus !== nextStatus || previousAccepting !== nextAccepting;
    if (!availability?.since || stateChanged) setFields.since = now;

    if (action === 'online') {
      if (seed) {
        setFields.lat = seed.lat;
        setFields.lng = seed.lng;
        setFields.accuracyM = seed.accuracyM;
        setFields.geo = seed.geo;
        setFields.h3r8 = seed.h3r8;
        setFields.h3r9 = seed.h3r9;
        setFields.lastLocationAt = now;
        setFields.lastHeartbeatAt = now;
      }
      unsetFields.offlineAt = 1;
      unsetFields.offlineReason = 1;
      unsetFields.pausedAt = 1;
      unsetFields.pausedFromStatus = 1;
      unsetFields.pauseReason = 1;
      unsetFields.autoOfflineFromStatus = 1;
    } else if (action === 'offline') {
      setFields.offlineAt = now;
      if (reason) setFields.offlineReason = reason;
      else unsetFields.offlineReason = 1;
      unsetFields.pausedAt = 1;
      unsetFields.pausedFromStatus = 1;
      unsetFields.pauseReason = 1;
      unsetFields.autoOfflineFromStatus = 1;
    } else {
      setFields.pausedAt = now;
      setFields.pausedFromStatus = currentStatus;
      if (reason) setFields.pauseReason = reason;
      else unsetFields.pauseReason = 1;
      unsetFields.offlineAt = 1;
      unsetFields.offlineReason = 1;
      unsetFields.autoOfflineFromStatus = 1;
    }

    const updateDoc: Record<string, any> = {
      $set: setFields,
      $inc: { version: 1 },
      ...(Object.keys(unsetFields).length ? { $unset: unsetFields } : {}),
    };
    const upsert = action === 'online' && !availability;
    const updated: any =
      plain(
        await this.availabilities.findOneAndUpdate(
          { companyId, riderId },
          updateDoc,
          { upsert, new: true },
        ),
      ) ?? {
        companyId,
        riderId,
        ...setFields,
        version: 1,
      };

    // Phase 8.1: mirror the DB-authoritative shift state into the Redis
    // presence hot path and refresh the cached eligibility projection. The
    // availability state machine stays DB-authoritative; Redis failures are
    // additive and never block the shift response.
    if (this.presence?.isReady?.()) {
      try {
        if (action === 'offline') {
          await this.presence.removePresence(companyId, riderId, env);
        } else {
          const seededLat = Number(updated.lat ?? seed?.lat);
          const seededLng = Number(updated.lng ?? seed?.lng);
          await this.presence.syncAvailability(
            companyId,
            riderId,
            {
              status: nextStatus,
              acceptingJobs: nextAccepting,
              riderExists: true,
              ...(updated.version !== undefined ? { version: Number(updated.version) } : {}),
              since: iso(updated.since),
              lastHeartbeatAt: iso(updated.lastHeartbeatAt),
              lastLocationAt: iso(updated.lastLocationAt),
              ...(Number.isFinite(seededLat) ? { lat: seededLat } : {}),
              ...(Number.isFinite(seededLng) ? { lng: seededLng } : {}),
              ...(Number.isFinite(Number(updated.accuracyM))
                ? { accuracyM: Number(updated.accuracyM) }
                : {}),
              ...(updated.h3r8 ? { h3r8: String(updated.h3r8) } : {}),
              ...(updated.h3r9 ? { h3r9: String(updated.h3r9) } : {}),
              activeJobId: updated.activeJobId ? String(updated.activeJobId) : null,
              activeAssignmentId: updated.activeAssignmentId
                ? String(updated.activeAssignmentId)
                : null,
              stale: false,
              persistedAt: now.toISOString(),
              updatedAt: now.toISOString(),
            },
            { env },
          );
          await this.presence.refreshEligibilityProjection(companyId, riderId, { env, now });
        }
      } catch (error: any) {
        this.logger.warn(`availability presence sync failed: ${error?.message || error}`);
      }
    }

    const updatedJobId = updated.activeJobId ? String(updated.activeJobId) : activeJob.activeJobId;
    const heartbeatAt = iso(updated.lastHeartbeatAt);
    const presence = {
      riderId,
      status: nextStatus,
      acceptingJobs: nextAccepting,
      reason: action,
      ...(updatedJobId ? { jobId: updatedJobId } : {}),
      ...(updated.version !== undefined ? { version: Number(updated.version) } : {}),
      ts: now.toISOString(),
    };
    await this.safePublish(() => this.realtime.publishToRider(riderId, 'rider:presence', presence));
    if (updatedJobId) {
      await this.safePublish(() => this.realtime.publishToJob(updatedJobId, 'rider:presence', presence));
    }

    const auditAction =
      action === 'pause'
        ? 'delivery.rider.availability.paused'
        : `delivery.rider.availability.${action}`;
    await this.writeAudit(
      auditAction,
      companyId,
      riderId,
      {
        status: currentStatus,
        acceptingJobs: previousAccepting,
        ...(activeJob.activeJobId ? { activeJobId: activeJob.activeJobId } : {}),
      },
      {
        status: nextStatus,
        acceptingJobs: nextAccepting,
        ...(updatedJobId ? { activeJobId: updatedJobId } : {}),
        ...(heartbeatAt ? { heartbeatAt } : {}),
        locationSeeded: Boolean(seed),
        ...(reason ? { reason } : {}),
        ...(readiness
          ? {
              checklist: {
                canGoOnline: readiness.canGoOnline,
                shiftSelfieVerified: readiness.shiftSelfieVerified,
              },
            }
          : {}),
      },
    );

    return this.stateDto(updated);
  }

  goOnline(
    actor: DeliveryRiderPrincipal,
    dto: RiderAvailabilityActionDto,
    options: RiderAvailabilityOptions = {},
  ): Promise<RiderAvailabilityStateDto> {
    return this.applyAction('online', actor, dto, options);
  }

  goOffline(
    actor: DeliveryRiderPrincipal,
    dto: RiderAvailabilityActionDto,
    options: RiderAvailabilityOptions = {},
  ): Promise<RiderAvailabilityStateDto> {
    return this.applyAction('offline', actor, dto, options);
  }

  pause(
    actor: DeliveryRiderPrincipal,
    dto: RiderAvailabilityActionDto,
    options: RiderAvailabilityOptions = {},
  ): Promise<RiderAvailabilityStateDto> {
    return this.applyAction('pause', actor, dto, options);
  }

  async updateRadarPreferences(
    actor: DeliveryRiderPrincipal,
    body: {
      preferredPickupRadiusKm?: number;
      minTripKm?: number | null;
      maxTripKm?: number | null;
    },
  ): Promise<{
    preferredPickupRadiusKm?: number;
    minTripKm: number | null;
    maxTripKm: number | null;
  }> {
    const { companyId, riderId } = this.scope(actor);
    const setFields: Record<string, any> = {};
    const unsetFields: Record<string, any> = {};

    if (body?.preferredPickupRadiusKm !== undefined) {
      const r = Number(body.preferredPickupRadiusKm);
      if (!Number.isFinite(r) || r < 1 || r > 25) {
        throw new BadRequestException('preferredPickupRadiusKm must be between 1 and 25');
      }
      setFields.preferredPickupRadiusKm = Number(r.toFixed(1));
    }

    if (body?.minTripKm === null) {
      unsetFields.minTripKm = 1;
    } else if (body?.minTripKm !== undefined) {
      const v = Number(body.minTripKm);
      if (!Number.isFinite(v) || v < 0 || v > 200) {
        throw new BadRequestException('minTripKm must be between 0 and 200');
      }
      setFields.minTripKm = Number(v.toFixed(1));
    }

    if (body?.maxTripKm === null) {
      unsetFields.maxTripKm = 1;
    } else if (body?.maxTripKm !== undefined) {
      const v = Number(body.maxTripKm);
      if (!Number.isFinite(v) || v < 0 || v > 500) {
        throw new BadRequestException('maxTripKm must be between 0 and 500');
      }
      setFields.maxTripKm = Number(v.toFixed(1));
    }

    if (
      setFields.minTripKm !== undefined &&
      setFields.maxTripKm !== undefined &&
      setFields.maxTripKm < setFields.minTripKm
    ) {
      throw new BadRequestException('maxTripKm must be greater than or equal to minTripKm');
    }

    await this.availabilities.updateOne(
      { companyId, riderId },
      {
        $setOnInsert: { companyId, riderId, status: 'OFFLINE', acceptingJobs: false },
        ...(Object.keys(setFields).length ? { $set: setFields } : {}),
        ...(Object.keys(unsetFields).length ? { $unset: unsetFields } : {}),
      },
      { upsert: true },
    );

    const updated: any = plain(
      await this.availabilities.findOne({ companyId, riderId }).lean(),
    );
    return {
      ...(updated?.preferredPickupRadiusKm !== undefined
        ? { preferredPickupRadiusKm: Number(updated.preferredPickupRadiusKm) }
        : {}),
      minTripKm: updated?.minTripKm ?? null,
      maxTripKm: updated?.maxTripKm ?? null,
    };
  }
}
