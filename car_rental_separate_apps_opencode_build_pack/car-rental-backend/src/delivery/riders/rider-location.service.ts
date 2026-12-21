import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { DeliveryAssignment, DeliveryAssignmentDocument } from '../dispatch/schemas/delivery-assignment.schema';
import { DeliveryJob, DeliveryJobDocument } from '../jobs/schemas/delivery-job.schema';
import { DeliveryMapService } from '../maps/delivery-map.service';
import { extractAddressGeo } from '../maps/delivery-map.geometry';
import { haversineKm } from '../providers/geo.util';
import { DeliveryRealtimeGateway } from '../realtime/delivery-realtime.gateway';
import {
  buildRiderAvailabilityGeo,
  RiderAvailability,
  RiderAvailabilityDocument,
} from './schemas/rider-availability.schema';
import { RiderLocationRecord, RiderLocationRecordDocument } from './schemas/rider-location.schema';
import { Rider, RiderDocument } from './schemas/rider.schema';
import {
  classifyDeliveryLocationMode,
  locationThrottleForMode,
  resolveDeliveryLocationPolicy,
} from './rider-location.policy';
import { FraudAbuseService } from '../fraud/fraud-abuse.service';
import { DeliveryMetricsService } from '../observability/delivery-metrics.service';
import { RidesPresenceService } from '../../rides/presence/rides-presence.service';
import {
  availabilityRowToPresenceSnapshot,
  mergeRidePresencePatch,
  presenceSnapshotToAvailabilityRow,
  resolveRidesPresencePolicy,
  shouldPersistRideLocationSample,
  type RidePresenceSnapshot,
} from '../../rides/presence/rides-presence.rules';

export const DELIVERY_LOCATION_REASON_CODES = {
  inaccurate: 'LOCATION_INACCURATE',
  spoofed: 'LOCATION_SPOOFED',
  speedImpossible: 'LOCATION_SPEED_IMPOSSIBLE',
  teleport: 'LOCATION_TELEPORT',
  stale: 'LOCATION_STALE',
  timestampInvalid: 'LOCATION_TIMESTAMP_INVALID',
  timestampNotMonotonic: 'LOCATION_TIMESTAMP_NOT_MONOTONIC',
  outOfOrder: 'LOCATION_OUT_OF_ORDER',
  jobMismatch: 'LOCATION_JOB_MISMATCH',
  jobNotAssigned: 'LOCATION_JOB_NOT_ASSIGNED',
  deviceMismatch: 'LOCATION_DEVICE_MISMATCH',
} as const;

export interface DeliveryLocationActor {
  companyId: string;
  riderId: string;
  deviceId?: string;
  userId?: string;
}

export interface DeliveryLocationPingInput {
  lat: number;
  lng: number;
  heading?: number;
  speedKph?: number;
  accuracyM: number;
  batteryPct?: number;
  jobId?: string;
  seq: number;
  ts: string;
  mockLocationFlagged?: boolean;
  platform?: 'pwa' | 'android' | 'ios';
  deviceId?: string;
  appVersion?: string;
}

export interface DeliveryLocationIngestOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface RiderLocationAck {
  accepted: boolean;
  stale?: boolean;
  reasonCode?: string;
  nextPingAfterSec: number;
  seq?: number;
}

export interface StalePresenceSweepResult {
  checked: number;
  offline: Array<{
    companyId: string;
    riderId: string;
    previousStatus: string;
    activeJobId?: string;
  }>;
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

function cleanId(value: unknown, label: string): string {
  const id = typeof value === 'string' ? value.trim() : '';
  if (!id) throw new BadRequestException(`${label} is required`);
  return id;
}

function finiteNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/**
 * Rider GPS ingestion + adaptive throttle + stale-presence auto-offline
 * (Chunk 4.3, Plan 8.3/8.4).
 *
 * Every ping is authorized by the rider bearer identity (companyId + riderId),
 * validated for accuracy/timestamp/sequence/spoof/speed/teleport, persisted to
 * the TTL-bound `riderlocations` history, applied to `rideravailability`, and
 * fanned out as a sequenced `rider:location_update` event to the active job
 * room only when the rider has an active job. Idle/offline locations are never
 * exposed to customers.
 */
@Injectable()
export class RiderLocationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RiderLocationService.name);
  private sweepTimer?: ReturnType<typeof setInterval>;

  constructor(
    @InjectModel(Rider.name) private readonly riders: Model<RiderDocument>,
    @InjectModel(RiderAvailability.name)
    private readonly availabilities: Model<RiderAvailabilityDocument>,
    @InjectModel(DeliveryAssignment.name)
    private readonly assignments: Model<DeliveryAssignmentDocument>,
    @InjectModel(DeliveryJob.name) private readonly jobs: Model<DeliveryJobDocument>,
    @InjectModel(RiderLocationRecord.name)
    private readonly locations: Model<RiderLocationRecordDocument>,
    private readonly realtime: DeliveryRealtimeGateway,
    @Optional() private readonly maps?: DeliveryMapService,
    @Optional() private readonly fraud?: FraudAbuseService,
    @Optional() private readonly deliveryMetrics?: DeliveryMetricsService,
    @Optional() private readonly presence?: RidesPresenceService,
  ) {}

  onModuleInit(): void {
    if (this.sweepTimer) return;
    const policy = resolveDeliveryLocationPolicy(process.env);
    this.sweepTimer = setInterval(() => {
      void this.sweepStalePresence().catch((error: any) => {
        this.logger.warn(`stale presence sweep failed: ${error?.message || error}`);
      });
    }, policy.sweepIntervalMs);
    (this.sweepTimer as any).unref?.();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = undefined;
    }
  }

  private async safePublish(fn: () => Promise<any>): Promise<void> {
    try {
      await fn();
    } catch (error: any) {
      this.logger.warn(`location realtime publish failed: ${error?.message || error}`);
    }
  }

  private async persistLocationRecord(
    base: {
      companyId: string;
      riderId: string;
      jobId?: string;
      lat: number;
      lng: number;
      heading?: number;
      speedKph?: number;
      accuracyM: number;
      batteryPct?: number;
      platform: 'pwa' | 'android' | 'ios';
      mockLocationFlagged: boolean;
      deviceId?: string;
      appVersion?: string;
      seq: number;
    },
    accepted: boolean,
    reasonCode: string | undefined,
    at: Date,
    now: Date,
  ): Promise<void> {
    await this.locations.create({
      locationId: `loc_${randomBytes(8).toString('hex')}`,
      companyId: base.companyId,
      riderId: base.riderId,
      ...(base.jobId ? { jobId: base.jobId } : {}),
      lat: base.lat,
      lng: base.lng,
      ...(base.heading !== undefined ? { heading: base.heading } : {}),
      ...(base.speedKph !== undefined ? { speedKph: base.speedKph } : {}),
      accuracyM: base.accuracyM,
      ...(base.batteryPct !== undefined ? { batteryPct: base.batteryPct } : {}),
      platform: base.platform,
      mockLocationFlagged: base.mockLocationFlagged,
      ...(base.deviceId ? { deviceId: base.deviceId } : {}),
      ...(base.appVersion ? { appVersion: base.appVersion } : {}),
      seq: base.seq,
      accepted,
      ...(reasonCode ? { reasonCode } : {}),
      at,
      receivedAt: now,
    });
  }

  async ingest(
    dto: DeliveryLocationPingInput,
    actor: DeliveryLocationActor,
    options: DeliveryLocationIngestOptions = {},
  ): Promise<RiderLocationAck> {
    if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
      throw new BadRequestException('Location ping payload is required');
    }
    const companyId = cleanId(actor?.companyId, 'companyId');
    const riderId = cleanId(actor?.riderId, 'riderId');
    const env = options.env ?? process.env;
    const now = options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const policy = resolveDeliveryLocationPolicy(env);
    const presencePolicy = resolveRidesPresencePolicy(env);

    const lat = Number(dto.lat);
    const lng = Number(dto.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new BadRequestException('lat must be between -90 and 90');
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new BadRequestException('lng must be between -180 and 180');
    }
    const accuracyM = Number(dto.accuracyM);
    if (!Number.isFinite(accuracyM) || accuracyM < 0 || accuracyM > 5000) {
      throw new BadRequestException('accuracyM must be between 0 and 5000');
    }
    const seq = Number(dto.seq);
    if (!Number.isInteger(seq) || seq < 0) {
      throw new BadRequestException('seq must be a non-negative integer');
    }
    const pingAt = new Date(String(dto.ts ?? ''));
    if (!Number.isFinite(pingAt.getTime())) {
      throw new BadRequestException('ts must be a valid ISO timestamp');
    }
    const heading = finiteNumber(dto.heading);
    if (heading !== undefined && (heading < 0 || heading > 360)) {
      throw new BadRequestException('heading must be between 0 and 360');
    }
    const speedKph = finiteNumber(dto.speedKph);
    if (speedKph !== undefined && (speedKph < 0 || speedKph > 300)) {
      throw new BadRequestException('speedKph must be between 0 and 300');
    }
    const batteryPct = finiteNumber(dto.batteryPct);
    if (batteryPct !== undefined && (batteryPct < 0 || batteryPct > 100)) {
      throw new BadRequestException('batteryPct must be between 0 and 100');
    }
    const platform =
      dto.platform === 'android' || dto.platform === 'ios' || dto.platform === 'pwa'
        ? dto.platform
        : dto.platform === undefined
          ? 'pwa'
          : null;
    if (!platform) throw new BadRequestException('platform must be pwa, android or ios');
    const mockFlaggedInput = dto.mockLocationFlagged === true;
    const jobIdInput = String(dto.jobId ?? '').trim() || undefined;
    const deviceId = String(dto.deviceId ?? actor?.deviceId ?? '').trim() || undefined;
    const appVersion = String(dto.appVersion ?? '').trim() || undefined;

    // Phase 8.1 hot path: when Redis is ready, the validated presence snapshot
    // is read/written in Redis and per-ping DB writes are skipped. A cold cache
    // hydrates once from Mongo. Redis unavailable/failed keeps the original
    // DB-authoritative path below unchanged.
    const presenceSvc = this.presence;
    let presenceHot = Boolean(presenceSvc?.isReady?.());
    let cachedPresence: RidePresenceSnapshot | null = null;
    if (presenceHot && presenceSvc) {
      cachedPresence = await presenceSvc.getPresence(companyId, riderId).catch(() => null);
    }
    let existing: any;
    let availabilityExists = false;
    if (cachedPresence && cachedPresence.riderExists !== false) {
      existing = presenceSnapshotToAvailabilityRow(cachedPresence);
      availabilityExists = true;
    } else {
      const rider = plain(await this.riders.findOne({ companyId, riderId }).lean());
      if (!rider) throw new NotFoundException('Delivery rider not found');
      existing = plain(await this.availabilities.findOne({ companyId, riderId }).lean());
      availabilityExists = Boolean(existing);
      if (presenceHot && presenceSvc && existing) {
        const hydrated = availabilityRowToPresenceSnapshot(companyId, riderId, existing, {
          riderExists: true,
          persistedAt: asDate(existing.updatedAt) ?? asDate(existing.lastHeartbeatAt),
        });
        const hydratedSaved = await presenceSvc
          .savePresence(hydrated, { previous: null, env })
          .catch(() => false);
        if (hydratedSaved) cachedPresence = hydrated;
        else presenceHot = false;
      }
    }
    const availability: any = existing ?? {
      companyId,
      riderId,
      status: 'OFFLINE',
      acceptingJobs: false,
      stale: false,
      lastSeq: null,
      version: 0,
    };

    // On a sampled-persist tick, refresh lifecycle-owned fields from the DB
    // row (shift/active-job/SOS changes made by other services) before
    // computing status or writing the sampled availability snapshot. This
    // prevents location pings from overriding authoritative state changes.
    let hotPersistPlanned = false;
    if (presenceHot && cachedPresence && presenceSvc) {
      hotPersistPlanned = shouldPersistRideLocationSample({
        previousPersistedAt: cachedPresence.persistedAt,
        now,
        intervalMs: presencePolicy.persistIntervalMs,
        force:
          cachedPresence.stale === true ||
          (cachedPresence.status === 'OFFLINE' && Boolean(cachedPresence.autoOfflineFromStatus)),
      });
      if (hotPersistPlanned) {
        try {
          const freshRow = plain(await this.availabilities.findOne({ companyId, riderId }).lean());
          if (freshRow) {
            const lifecycleKeys = [
              'status',
              'acceptingJobs',
              'activeJobId',
              'activeAssignmentId',
              'autoOfflineFromStatus',
              'sosActiveUntil',
              'sosEventId',
              'sosZoneIds',
            ] as const;
            for (const key of lifecycleKeys) {
              if (freshRow[key] !== undefined && freshRow[key] !== null) availability[key] = freshRow[key];
              else delete availability[key];
            }
            if (freshRow.stale === true) availability.stale = true;
            if (freshRow.mockLocationFlagged === true) availability.mockLocationFlagged = true;
          }
        } catch {
          /* keep cached lifecycle fields when the DB read fails */
        }
      }
    }

    let rejectReason: string | undefined;
    let resolvedAssignmentId: string | undefined;
    let effectiveJobId = availability.activeJobId ? String(availability.activeJobId) : undefined;
    if (jobIdInput && effectiveJobId && jobIdInput !== effectiveJobId) {
      rejectReason = DELIVERY_LOCATION_REASON_CODES.jobMismatch;
    } else if (jobIdInput && !effectiveJobId) {
      const activeAssignment = plain(
        await this.assignments
          .findOne({ companyId, riderId, jobId: jobIdInput, isActive: true })
          .lean(),
      );
      if (!activeAssignment) {
        rejectReason = DELIVERY_LOCATION_REASON_CODES.jobNotAssigned;
      } else {
        effectiveJobId = jobIdInput;
        resolvedAssignmentId = activeAssignment.assignmentId
          ? String(activeAssignment.assignmentId)
          : undefined;
      }
    }

    const job = effectiveJobId
      ? plain(await this.jobs.findOne({ companyId, jobId: effectiveJobId }).lean())
      : null;
    const mode = classifyDeliveryLocationMode({
      jobStatus: job?.status ?? null,
      activeJobId: availability.activeJobId ?? effectiveJobId ?? null,
    });
    const throttle = locationThrottleForMode(mode, policy);
    const nextPingAfterSec = throttle.nextPingAfterSec;

    const previousSeq =
      availability.lastSeq === null || availability.lastSeq === undefined
        ? null
        : Number(availability.lastSeq);
    const previousPingAt = asDate(availability.lastLocationAt);
    const previousStatus = String(availability.status ?? 'OFFLINE').toUpperCase();
    const mockFlagged = availability.mockLocationFlagged === true || mockFlaggedInput;
    let staleFlag = false;

    if (!rejectReason) {
      if (mockFlagged) {
        rejectReason = DELIVERY_LOCATION_REASON_CODES.spoofed;
      } else if (accuracyM > policy.maxAccuracyM) {
        rejectReason = DELIVERY_LOCATION_REASON_CODES.inaccurate;
      } else if (pingAt.getTime() - now.getTime() > policy.futureSkewMs) {
        rejectReason = DELIVERY_LOCATION_REASON_CODES.timestampInvalid;
      } else if (now.getTime() - pingAt.getTime() > policy.staleAfterSec * 1000) {
        rejectReason = DELIVERY_LOCATION_REASON_CODES.stale;
        staleFlag = true;
      } else if (previousSeq !== null && seq <= previousSeq) {
        rejectReason = DELIVERY_LOCATION_REASON_CODES.outOfOrder;
      } else if (previousPingAt && pingAt.getTime() <= previousPingAt.getTime()) {
        rejectReason = DELIVERY_LOCATION_REASON_CODES.timestampNotMonotonic;
      } else if (
        availability.activeJobId &&
        availability.lastDeviceId &&
        deviceId &&
        String(availability.lastDeviceId) !== deviceId
      ) {
        rejectReason = DELIVERY_LOCATION_REASON_CODES.deviceMismatch;
      } else if (speedKph !== undefined && speedKph > policy.maxSpeedKph) {
        rejectReason = DELIVERY_LOCATION_REASON_CODES.speedImpossible;
      } else {
        const previousLat = Number(availability.lat);
        const previousLng = Number(availability.lng);
        if (
          previousPingAt &&
          Number.isFinite(previousLat) &&
          Number.isFinite(previousLng) &&
          previousLat >= -90 &&
          previousLat <= 90 &&
          previousLng >= -180 &&
          previousLng <= 180
        ) {
          const dtSec = (pingAt.getTime() - previousPingAt.getTime()) / 1000;
          const distanceM = haversineKm(
            { lat: previousLat, lng: previousLng },
            { lat, lng },
          ) * 1000;
          const prevAccuracyRaw = Number(availability.accuracyM);
          const prevAccuracy =
            Number.isFinite(prevAccuracyRaw) && prevAccuracyRaw >= 0 ? prevAccuracyRaw : 0;
          const graceM = prevAccuracy + accuracyM + 5;
          const maxTravelM = (policy.maxSpeedKph / 3.6) * Math.max(0, dtSec) + graceM;
          if (distanceM > maxTravelM) {
            rejectReason = DELIVERY_LOCATION_REASON_CODES.teleport;
          }
        }
      }
    }

    const recordJobId = effectiveJobId ?? jobIdInput;
    // Keep rejected future timestamps from defeating TTL retention; normal
    // stale pings retain their actual fix time.
    const recordAt =
      pingAt.getTime() - now.getTime() > policy.futureSkewMs || !Number.isFinite(pingAt.getTime())
        ? now
        : pingAt;
    const baseRecord = {
      companyId,
      riderId,
      ...(recordJobId ? { jobId: recordJobId } : {}),
      lat,
      lng,
      ...(heading !== undefined ? { heading } : {}),
      ...(speedKph !== undefined ? { speedKph } : {}),
      accuracyM,
      ...(batteryPct !== undefined ? { batteryPct } : {}),
      platform,
      mockLocationFlagged: mockFlagged,
      ...(deviceId ? { deviceId } : {}),
      ...(appVersion ? { appVersion } : {}),
      seq,
    };

    if (rejectReason) {
      let persistenceSampled = !presenceHot;
      if (presenceHot && cachedPresence && presenceSvc) {
        const mockFlagNeedsPersist =
          rejectReason === DELIVERY_LOCATION_REASON_CODES.spoofed &&
          availabilityExists &&
          availability.mockLocationFlagged !== true;
        const persistDue = shouldPersistRideLocationSample({
          previousPersistedAt: cachedPresence.persistedAt,
          now,
          intervalMs: presencePolicy.persistIntervalMs,
          force: mockFlagNeedsPersist,
        });
        let nextPresence: RidePresenceSnapshot = cachedPresence;
        if (rejectReason === DELIVERY_LOCATION_REASON_CODES.spoofed && availabilityExists) {
          nextPresence = {
            ...cachedPresence,
            mockLocationFlagged: true,
            updatedAt: now.toISOString(),
          };
        }
        let persisted = false;
        if (persistDue) {
          if (rejectReason === DELIVERY_LOCATION_REASON_CODES.spoofed && availabilityExists) {
            try {
              await this.availabilities.updateOne(
                { companyId, riderId },
                { $set: { mockLocationFlagged: true, updatedAt: now }, $inc: { version: 1 } },
              );
            } catch (error: any) {
              this.logger.warn(`failed to persist mock-location flag: ${error?.message || error}`);
            }
          }
          await this.persistLocationRecord(baseRecord, false, rejectReason, recordAt, now);
          nextPresence = { ...nextPresence, persistedAt: now.toISOString() };
          persisted = true;
          persistenceSampled = true;
        }
        const saved = await presenceSvc
          .savePresence(nextPresence, { previous: cachedPresence, env })
          .catch(() => false);
        if (!saved && !persisted) {
          // Redis failed mid-request: fall back to the DB-authoritative writes.
          if (rejectReason === DELIVERY_LOCATION_REASON_CODES.spoofed && availabilityExists) {
            try {
              await this.availabilities.updateOne(
                { companyId, riderId },
                { $set: { mockLocationFlagged: true, updatedAt: now }, $inc: { version: 1 } },
              );
            } catch (error: any) {
              this.logger.warn(`failed to persist mock-location flag: ${error?.message || error}`);
            }
          }
          await this.persistLocationRecord(baseRecord, false, rejectReason, recordAt, now);
          persistenceSampled = true;
        }
      } else {
        if (rejectReason === DELIVERY_LOCATION_REASON_CODES.spoofed && availabilityExists) {
          try {
            await this.availabilities.updateOne(
              { companyId, riderId },
              { $set: { mockLocationFlagged: true, updatedAt: now }, $inc: { version: 1 } },
            );
          } catch (error: any) {
            this.logger.warn(`failed to persist mock-location flag: ${error?.message || error}`);
          }
        }
        await this.persistLocationRecord(baseRecord, false, rejectReason, recordAt, now);
      }
      this.deliveryMetrics?.inc('delivery_location_pings_total', {
        result: 'rejected',
        reason: rejectReason,
      });
      if (!presenceHot || persistenceSampled) {
        try {
          await this.fraud?.recordLocationAbuse({
            companyId,
            riderId,
            reasonCode: rejectReason,
            ...(recordJobId ? { jobId: recordJobId } : {}),
            ...(deviceId ? { deviceId } : {}),
            seq,
            accuracyM,
            platform,
            now,
            env,
          });
        } catch (error: any) {
          this.logger.warn(`fraud location abuse record failed: ${error?.message || error}`);
        }
      }
      return {
        accepted: false,
        stale: staleFlag,
        reasonCode: rejectReason,
        nextPingAfterSec,
      };
    }

    const geo = buildRiderAvailabilityGeo(lat, lng);
    const autoOfflineFrom = String(availability.autoOfflineFromStatus ?? '').trim().toUpperCase();
    let nextStatus = previousStatus;
    let restoredFromAutoOffline = false;
    if (previousStatus === 'OFFLINE' && autoOfflineFrom) {
      const allowedRestore = ['ONLINE', 'IDLE', 'BUSY'];
      nextStatus = availability.activeJobId || autoOfflineFrom === 'BUSY'
        ? 'BUSY'
        : allowedRestore.includes(autoOfflineFrom)
          ? autoOfflineFrom
          : 'OFFLINE';
      restoredFromAutoOffline = true;
    } else if (
      effectiveJobId &&
      ['ONLINE', 'IDLE', 'BUSY'].includes(previousStatus)
    ) {
      nextStatus = 'BUSY';
    }
    const acceptingJobs = restoredFromAutoOffline ? true : Boolean(availability.acceptingJobs);

    // Chunk 4.4: Kalman-style smoothing + route polyline snapping for the
    // customer-facing display coordinates. Raw verified lat/lng remain on the
    // availability row for dispatch eligibility/geofence checks. Without the
    // map adapter (unit wiring) display coordinates stay raw.
    let displayLat = lat;
    let displayLng = lng;
    let smoothedLocation: Record<string, any> | undefined;
    if (this.maps) {
      const previousState =
        availability.smoothedLocation && typeof availability.smoothedLocation === 'object'
          ? availability.smoothedLocation
          : previousPingAt && Number.isFinite(Number(availability.lat)) && Number.isFinite(Number(availability.lng))
            ? {
                lat: Number(availability.lat),
                lng: Number(availability.lng),
                accuracyM: Number(availability.accuracyM) || accuracyM,
                ts: previousPingAt.toISOString(),
                vLat: 0,
                vLng: 0,
              }
            : null;
      const smoothed = this.maps.smooth(previousState, {
        lat,
        lng,
        accuracyM,
        ts: pingAt,
      });
      displayLat = smoothed.lat;
      displayLng = smoothed.lng;
      let snapped = false;
      let snapDistanceM = 0;
      let segmentIndex = -1;
      let routeSource: string | undefined;
      if (effectiveJobId && job) {
        const pickupGeo = extractAddressGeo(job.pickup);
        const dropGeo = extractAddressGeo(job.drop);
        if (pickupGeo && dropGeo) {
          try {
            const route = await this.maps.routePolyline(pickupGeo, dropGeo, { env });
            const snap = this.maps.snap(smoothed, route, { env });
            snapDistanceM = Math.round(snap.distanceM * 10) / 10;
            segmentIndex = snap.segmentIndex;
            routeSource = route.source;
            if (snap.snapped) {
              snapped = true;
              displayLat = snap.point.lat;
              displayLng = snap.point.lng;
            }
          } catch {
            /* keep smoothed point when route geometry is unavailable */
          }
        }
      }
      smoothedLocation = {
        lat: displayLat,
        lng: displayLng,
        rawLat: lat,
        rawLng: lng,
        accuracyM: smoothed.accuracyM,
        ts: pingAt,
        vLat: smoothed.vLat,
        vLng: smoothed.vLng,
        snapped,
        snapDistanceM,
        ...(segmentIndex >= 0 ? { segmentIndex } : {}),
        ...(routeSource ? { routeSource } : {}),
      };
    }

    const setFields: Record<string, any> = {
      companyId,
      riderId,
      lat,
      lng,
      geo: geo.geo,
      h3r8: geo.h3r8,
      h3r9: geo.h3r9,
      accuracyM,
      heading: heading ?? null,
      speedKph: speedKph ?? null,
      batteryPct: batteryPct ?? null,
      platform,
      stale: false,
      mockLocationFlagged: false,
      lastHeartbeatAt: now,
      lastLocationAt: pingAt,
      lastSeq: seq,
      status: nextStatus,
      acceptingJobs,
      ...(effectiveJobId ? { activeJobId: effectiveJobId } : {}),
      ...(resolvedAssignmentId ? { activeAssignmentId: resolvedAssignmentId } : {}),
      ...(smoothedLocation ? { smoothedLocation } : {}),
      ...(deviceId ? { lastDeviceId: deviceId } : {}),
      ...(availabilityExists ? {} : { since: now }),
      updatedAt: now,
    };
    const updateDoc: Record<string, any> = {
      $set: setFields,
      $inc: { version: 1 },
      ...(restoredFromAutoOffline ? { $unset: { autoOfflineFromStatus: 1, offlineAt: 1 } } : {}),
    };
    const filter: Record<string, any> = { companyId, riderId };
    if (availabilityExists) {
      filter.$or = [
        { lastSeq: { $exists: false } },
        { lastSeq: null },
        { lastSeq: { $lt: seq } },
      ];
    }
    let updated: any;
    let hotPresence: RidePresenceSnapshot | null = null;
    if (presenceHot && cachedPresence && presenceSvc) {
      const statusChangedForPersist =
        previousStatus !== nextStatus || availability.stale === true || restoredFromAutoOffline;
      let nextPresence = mergeRidePresencePatch(cachedPresence, companyId, riderId, {
        riderExists: true,
        status: nextStatus,
        acceptingJobs,
        version: Number(availability.version ?? cachedPresence.version ?? 0) + 1,
        since: this.toIso(setFields.since ?? availability.since) ?? null,
        lastHeartbeatAt: now.toISOString(),
        lastLocationAt: pingAt.toISOString(),
        lat,
        lng,
        accuracyM,
        h3r8: geo.h3r8,
        h3r9: geo.h3r9,
        heading: heading ?? null,
        speedKph: speedKph ?? null,
        batteryPct: batteryPct ?? null,
        platform,
        seq,
        stale: false,
        mockLocationFlagged: false,
        activeJobId: effectiveJobId ?? null,
        activeAssignmentId: resolvedAssignmentId ?? availability.activeAssignmentId ?? null,
        lastDeviceId: deviceId ?? null,
        autoOfflineFromStatus: restoredFromAutoOffline ? null : undefined,
        smoothedLocation: smoothedLocation ?? null,
        updatedAt: now.toISOString(),
      });
      const persistDue =
        hotPersistPlanned ||
        shouldPersistRideLocationSample({
          previousPersistedAt: cachedPresence.persistedAt,
          now,
          intervalMs: presencePolicy.persistIntervalMs,
          force:
            statusChangedForPersist ||
            availability.mockLocationFlagged === true ||
            !cachedPresence.lastHeartbeatAt ||
            cachedPresence.seq === undefined,
        });
      // Save the hot presence snapshot (Redis GEO/H3/JSON) first; the sampled DB
      // mirror below is the only place this ping can write Mongo.
      let persisted = false;
      if (persistDue) {
        updated = plain(
          await this.availabilities.findOneAndUpdate(filter, updateDoc, {
            new: true,
            upsert: !availabilityExists,
          }),
        );
        if (!updated) {
          await this.persistLocationRecord(
            baseRecord,
            false,
            DELIVERY_LOCATION_REASON_CODES.outOfOrder,
            recordAt,
            now,
          );
          this.deliveryMetrics?.inc('delivery_location_pings_total', {
            result: 'rejected',
            reason: DELIVERY_LOCATION_REASON_CODES.outOfOrder,
          });
          return {
            accepted: false,
            stale: false,
            reasonCode: DELIVERY_LOCATION_REASON_CODES.outOfOrder,
            nextPingAfterSec,
          };
        }
        await this.persistLocationRecord(baseRecord, true, undefined, recordAt, now);
        nextPresence = { ...nextPresence, persistedAt: now.toISOString() };
        persisted = true;
        if (effectiveJobId) {
          await this.persistJobLocationSnapshot({
            companyId,
            jobId: effectiveJobId,
            riderId,
            displayLat,
            displayLng,
            lat,
            lng,
            heading,
            speedKph,
            accuracyM,
            batteryPct,
            platform,
            seq,
            pingAt,
            now,
            smoothedLocation,
          });
        }
        // Keep independent DB-side fields fresh in the cache (SOS share window,
        // active job/assignment changes performed by other services).
        if (updated.activeJobId) nextPresence.activeJobId = String(updated.activeJobId);
        else delete nextPresence.activeJobId;
        if (updated.activeAssignmentId) {
          nextPresence.activeAssignmentId = String(updated.activeAssignmentId);
        } else {
          delete nextPresence.activeAssignmentId;
        }
        if (updated.stale === true) nextPresence.stale = true;
        const sosUntilIso = this.toIso(updated.sosActiveUntil);
        if (sosUntilIso) nextPresence.sosActiveUntil = sosUntilIso;
        else delete nextPresence.sosActiveUntil;
        if (updated.sosEventId) nextPresence.sosEventId = String(updated.sosEventId);
        else delete nextPresence.sosEventId;
        if (Array.isArray(updated.sosZoneIds) && updated.sosZoneIds.length > 0) {
          nextPresence.sosZoneIds = updated.sosZoneIds.map(String).slice(0, 20);
        } else {
          delete nextPresence.sosZoneIds;
        }
        if (
          updated.lastSeq !== undefined &&
          updated.lastSeq !== null &&
          Number.isFinite(Number(updated.lastSeq))
        ) {
          nextPresence.seq = Number(updated.lastSeq);
        }
        if (Number.isFinite(Number(updated.version))) {
          nextPresence.version = Number(updated.version);
        }
      }
      const saved = await presenceSvc
        .savePresence(nextPresence, { previous: cachedPresence, env })
        .catch(() => false);
      if (!saved && !persisted) {
        // Redis failed mid-request: fall back to DB-authoritative writes.
        updated = plain(
          await this.availabilities.findOneAndUpdate(filter, updateDoc, {
            new: true,
            upsert: !availabilityExists,
          }),
        );
        if (!updated) {
          await this.persistLocationRecord(
            baseRecord,
            false,
            DELIVERY_LOCATION_REASON_CODES.outOfOrder,
            recordAt,
            now,
          );
          this.deliveryMetrics?.inc('delivery_location_pings_total', {
            result: 'rejected',
            reason: DELIVERY_LOCATION_REASON_CODES.outOfOrder,
          });
          return {
            accepted: false,
            stale: false,
            reasonCode: DELIVERY_LOCATION_REASON_CODES.outOfOrder,
            nextPingAfterSec,
          };
        }
        await this.persistLocationRecord(baseRecord, true, undefined, recordAt, now);
        if (effectiveJobId) {
          await this.persistJobLocationSnapshot({
            companyId,
            jobId: effectiveJobId,
            riderId,
            displayLat,
            displayLng,
            lat,
            lng,
            heading,
            speedKph,
            accuracyM,
            batteryPct,
            platform,
            seq,
            pingAt,
            now,
            smoothedLocation,
          });
        }
      }
      if (!updated) updated = presenceSnapshotToAvailabilityRow(nextPresence);
      hotPresence = nextPresence;
    } else {
      updated = plain(
        await this.availabilities.findOneAndUpdate(filter, updateDoc, {
          new: true,
          upsert: !availabilityExists,
        }),
      );
      if (!updated) {
        await this.persistLocationRecord(
          baseRecord,
          false,
          DELIVERY_LOCATION_REASON_CODES.outOfOrder,
          recordAt,
          now,
        );
        this.deliveryMetrics?.inc('delivery_location_pings_total', {
          result: 'rejected',
          reason: DELIVERY_LOCATION_REASON_CODES.outOfOrder,
        });
        return {
          accepted: false,
          stale: false,
          reasonCode: DELIVERY_LOCATION_REASON_CODES.outOfOrder,
          nextPingAfterSec,
        };
      }

      await this.persistLocationRecord(baseRecord, true, undefined, recordAt, now);

      if (effectiveJobId) {
        await this.persistJobLocationSnapshot({
          companyId,
          jobId: effectiveJobId,
          riderId,
          displayLat,
          displayLng,
          lat,
          lng,
          heading,
          speedKph,
          accuracyM,
          batteryPct,
          platform,
          seq,
          pingAt,
          now,
          smoothedLocation,
        });
      }
      if (presenceHot && presenceSvc && !cachedPresence) {
        const snapshot = availabilityRowToPresenceSnapshot(companyId, riderId, updated, {
          riderExists: true,
          persistedAt: now,
        });
        await presenceSvc.savePresence(snapshot, { previous: null, env }).catch(() => false);
      }
    }

    if (effectiveJobId) {
      await this.safePublish(() =>
        this.realtime.publishToJob(effectiveJobId, 'rider:location_update', {
          riderId,
          jobId: effectiveJobId,
          lat: displayLat,
          lng: displayLng,
          heading: heading ?? null,
          speed: speedKph ?? null,
          accuracy: accuracyM,
          batteryPct: batteryPct ?? null,
          seq,
          ts: pingAt.toISOString(),
          recordedAt: now.toISOString(),
        }),
      );
    }

    // Chunk 5.3: while an SOS location-share window is active, mirror accepted
    // location updates to the rider's ops/admin zone rooms (never customer
    // rooms) so support tracks live location until the share deadline.
    const sosAvailability =
      presenceHot && hotPresence ? presenceSnapshotToAvailabilityRow(hotPresence) : availability;
    const sosUntil = asDate(sosAvailability.sosActiveUntil);
    if (sosUntil && sosUntil.getTime() > now.getTime()) {
      const sosZoneIds: string[] = Array.isArray(sosAvailability.sosZoneIds)
        ? Array.from(
            new Set<string>(
              sosAvailability.sosZoneIds
                .map((entry: any) => String(entry ?? '').trim())
                .filter((entry: string) => Boolean(entry)),
            ),
          ).slice(0, 20)
        : [];
      for (const zoneId of sosZoneIds) {
        await this.safePublish(() =>
          this.realtime.publishToZone(zoneId, 'rider:sos_location', {
            riderId,
            sosEventId: sosAvailability.sosEventId ? String(sosAvailability.sosEventId) : null,
            ...(effectiveJobId ? { jobId: effectiveJobId } : {}),
            lat: displayLat,
            lng: displayLng,
            ...(accuracyM !== undefined ? { accuracy: accuracyM } : {}),
            seq,
            recordedAt: now.toISOString(),
            shareUntil: sosUntil.toISOString(),
          }),
        );
      }
    }

    const statusChanged =
      previousStatus !== nextStatus || availability.stale === true || restoredFromAutoOffline;
    if (statusChanged) {
      const presence = {
        riderId,
        status: nextStatus,
        ...(effectiveJobId ? { jobId: effectiveJobId } : {}),
        seq,
        ts: now.toISOString(),
      };
      await this.safePublish(() => this.realtime.publishToRider(riderId, 'rider:presence', presence));
      if (effectiveJobId) {
        await this.safePublish(() =>
          this.realtime.publishToJob(effectiveJobId, 'rider:presence', presence),
        );
      }
    }

    this.deliveryMetrics?.inc('delivery_location_pings_total', {
      result: 'accepted',
      reason: 'none',
    });
    return {
      accepted: true,
      stale: false,
      nextPingAfterSec,
      seq,
    };
  }

  private toIso(value: unknown): string | undefined {
    const date = asDate(value);
    return date ? date.toISOString() : undefined;
  }

  private async persistJobLocationSnapshot(input: {
    companyId: string;
    jobId: string;
    riderId: string;
    displayLat: number;
    displayLng: number;
    lat: number;
    lng: number;
    heading?: number;
    speedKph?: number;
    accuracyM: number;
    batteryPct?: number;
    platform: 'pwa' | 'android' | 'ios';
    seq: number;
    pingAt: Date;
    now: Date;
    smoothedLocation?: Record<string, any>;
  }): Promise<void> {
    try {
      await this.jobs.updateOne(
        { companyId: input.companyId, jobId: input.jobId },
        {
          $set: {
            riderLocation: {
              riderId: input.riderId,
              lat: input.displayLat,
              lng: input.displayLng,
              rawLat: input.lat,
              rawLng: input.lng,
              heading: input.heading ?? null,
              speedKph: input.speedKph ?? null,
              accuracyM: input.accuracyM,
              batteryPct: input.batteryPct ?? null,
              platform: input.platform,
              seq: input.seq,
              updatedAt: input.pingAt,
              recordedAt: input.now,
              stale: false,
              ...(input.smoothedLocation
                ? {
                    smoothed: true,
                    snapped: Boolean(input.smoothedLocation.snapped),
                    snapDistanceM: Number(input.smoothedLocation.snapDistanceM ?? 0),
                    ...(input.smoothedLocation.routeSource
                      ? { routeSource: input.smoothedLocation.routeSource }
                      : {}),
                  }
                : {}),
            },
            updatedAt: input.now,
          },
        },
      );
    } catch (error: any) {
      this.logger.warn(`job riderLocation snapshot update failed: ${error?.message || error}`);
    }
  }

  /**
   * Auto-offline riders whose accepted HTTP/GPS heartbeat is older than the
   * stale threshold (default 45s). Publishes a sequenced `rider:presence`
   * OFFLINE event to the rider room and, when a job is active, the job room.
   */
  async sweepStalePresence(
    options: { now?: Date; env?: NodeJS.ProcessEnv; companyId?: string; limit?: number } = {},
  ): Promise<StalePresenceSweepResult> {
    const env = options.env ?? process.env;
    const now =
      options.now instanceof Date && Number.isFinite(options.now.getTime()) ? options.now : new Date();
    const policy = resolveDeliveryLocationPolicy(env);
    const cutoff = new Date(now.getTime() - policy.staleAfterSec * 1000);
    const limit = clampNumber(options.limit ?? 100, 1, 500);
    const filter: Record<string, any> = {
      status: { $in: ['ONLINE', 'IDLE', 'BUSY'] },
      $or: [
        { lastHeartbeatAt: { $exists: false } },
        { lastHeartbeatAt: null },
        { lastHeartbeatAt: { $lt: cutoff } },
      ],
    };
    if (options.companyId) filter.companyId = String(options.companyId);

    const rows: any[] = await this.availabilities.find(filter).limit(limit).lean();
    const offline: StalePresenceSweepResult['offline'] = [];

    for (const row of Array.isArray(rows) ? rows : []) {
      const companyId = String(row?.companyId ?? '').trim();
      const riderId = String(row?.riderId ?? '').trim();
      if (!companyId || !riderId) continue;
      const previousStatus = String(row.status ?? '').toUpperCase();
      const activeJobId = row.activeJobId ? String(row.activeJobId) : undefined;
      const updated = plain(
        await this.availabilities.findOneAndUpdate(
          { companyId, riderId, status: row.status },
          {
            $set: {
              status: 'OFFLINE',
              acceptingJobs: false,
              stale: true,
              autoOfflineFromStatus: previousStatus,
              offlineAt: now,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { new: true },
        ),
      );
      if (!updated) continue;
      if (this.presence?.isReady?.()) {
        try {
          await this.presence.syncAvailability(
            companyId,
            riderId,
            {
              status: 'OFFLINE',
              acceptingJobs: false,
              stale: true,
              autoOfflineFromStatus: previousStatus,
              persistedAt: now.toISOString(),
              updatedAt: now.toISOString(),
            },
            { env },
          );
        } catch {
          /* stale sweep continues; DB transition is authoritative */
        }
      }

      const lastHeartbeatAt = asDate(row.lastHeartbeatAt);
      const presence = {
        riderId,
        status: 'OFFLINE',
        reason: 'heartbeat_timeout',
        ...(activeJobId ? { jobId: activeJobId } : {}),
        lastHeartbeatAt: lastHeartbeatAt ? lastHeartbeatAt.toISOString() : null,
        ts: now.toISOString(),
      };
      await this.safePublish(() =>
        this.realtime.publishToRider(riderId, 'rider:presence', presence),
      );
      if (activeJobId) {
        await this.safePublish(() =>
          this.realtime.publishToJob(activeJobId, 'rider:presence', presence),
        );
      }
      offline.push({
        companyId,
        riderId,
        previousStatus,
        ...(activeJobId ? { activeJobId } : {}),
      });
    }

    return { checked: Array.isArray(rows) ? rows.length : 0, offline };
  }
}
