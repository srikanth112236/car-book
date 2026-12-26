import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  buildH3CandidateFilter,
  extractLatLngPoint,
  type LatLngPoint,
} from '../../mobility/dispatch/candidate-search';
import { resolveRideDispatchPolicy } from '../dispatch/ride-dispatch.rules';
import { RiderAvailability } from '../../delivery/riders/schemas/rider-availability.schema';
import { Rider } from '../../delivery/riders/schemas/rider.schema';
import { RIDE_ACTIVE_ASSIGNMENT_STATUSES } from '../contracts/ride-domain';
import { RideOffer } from '../dispatch/schemas/ride-offer.schema';
import { RidesPresenceService } from '../presence/rides-presence.service';
import { haversineKm } from '../zones/ride-zone.rules';
import { findManyLean } from './ride-store.utils';
import { Ride, type RideDocument } from './schemas/ride.schema';

const MAX_STATS_RADIUS_KM = 2;
const DEFAULT_HEARTBEAT_MAX_AGE_SEC = 45;
const MAX_ACTIVE_RIDES_SCAN = 250;

const ACTIVE_RIDE_QUERY_STATUSES = [
  'searching_driver',
  ...RIDE_ACTIVE_ASSIGNMENT_STATUSES,
] as const;

export interface RideNearbyStatsResponse {
  center: { lat: number; lng: number };
  radiiMeters: { r500: number; r1000: number; r2000: number };
  captains: {
    within500m: number;
    within1km: number;
    within2km: number;
    totalOnline: number;
  };
  byVehicleClass: Record<string, number>;
  reach: {
    rideId: string | null;
    reached: number;
    activeOffers: number;
    declined: number;
    expired: number;
    accepted: number;
    poolSize: number;
  };
  activeRides: {
    searching: number;
    inProgress: number;
    total: number;
  };
  waves: { wave: number; radiusKm: number; startSec: number; endSec: number }[];
  source: 'redis' | 'mongo';
  asOf: string;
}

function coordinatesOf(row: any): LatLngPoint | null {
  if (!row) return null;
  if (row.geo?.type === 'Point' && Array.isArray(row.geo.coordinates) && row.geo.coordinates.length >= 2) {
    return extractLatLngPoint(row.geo);
  }
  return extractLatLngPoint({ lat: row.lat, lng: row.lng });
}

function parseCoordinate(raw: unknown, min: number, max: number, label: string): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw new BadRequestException(`Invalid ${label} coordinate`);
  }
  return num;
}

/**
 * Privacy-safe aggregate counts of nearby available captains (500 m / 1 km / 2 km)
 * and active rides around a pickup point for the customer searching screen.
 * No rider IDs, phone numbers, or exact driver coordinates are returned.
 */
@Injectable()
export class RideNearbyStatsService {
  constructor(
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @Optional() @InjectModel(RiderAvailability.name) private readonly availabilities?: Model<any>,
    @Optional() private readonly presence?: RidesPresenceService,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<any>,
    @Optional() @InjectModel(RideOffer.name) private readonly offers?: Model<any>,
  ) {}

  async getNearbyStats(
    companyId: string,
    rawLat: unknown,
    rawLng: unknown,
    options: {
      now?: Date;
      heartbeatMaxAgeSec?: number;
      rideId?: string;
      vehicleClasses?: string[];
    } = {},
  ): Promise<RideNearbyStatsResponse> {
    const lat = parseCoordinate(rawLat, -90, 90, 'lat');
    const lng = parseCoordinate(rawLng, -180, 180, 'lng');
    const now = options.now ?? new Date();
    const heartbeatMaxAgeSec = options.heartbeatMaxAgeSec ?? DEFAULT_HEARTBEAT_MAX_AGE_SEC;
    const center: LatLngPoint = { lat, lng };
    const cleanRideId = String(options.rideId ?? '').trim() || null;
    const filterClasses = Array.isArray(options.vehicleClasses)
      ? options.vehicleClasses.map((c) => String(c).trim().toUpperCase()).filter(Boolean)
      : [];

    const [{ candidates, source }, activeRides, offerStats] = await Promise.all([
      this.loadCaptainCandidates(companyId, center, now, heartbeatMaxAgeSec),
      this.countActiveRidesNearby(companyId, center),
      this.countOfferReach(companyId, cleanRideId),
    ]);

    const { byVehicleClass, eligibleRiderIds } = await this.countByVehicleClass(
      companyId,
      candidates.map((c) => c.riderId).filter(Boolean),
    );

    const eligibleCandidates =
      eligibleRiderIds !== null
        ? candidates.filter((c) => eligibleRiderIds.has(c.riderId))
        : candidates;

    let within500m = 0;
    let within1km = 0;
    let within2km = 0;

    for (const c of eligibleCandidates) {
      const d = c.distanceKm;
      if (d <= 0.5) within500m += 1;
      if (d <= 1.0) within1km += 1;
      if (d <= MAX_STATS_RADIUS_KM) within2km += 1;
    }

    const poolSize =
      filterClasses.length > 0
        ? filterClasses.reduce((sum, cls) => sum + (byVehicleClass[cls] ?? 0), 0)
        : within2km;

    const wavePolicy = resolveRideDispatchPolicy(process.env, {});

    return {
      center,
      radiiMeters: { r500: 500, r1000: 1000, r2000: 2000 },
      captains: {
        within500m,
        within1km,
        within2km,
        totalOnline: within2km,
      },
      byVehicleClass,
      reach: {
        rideId: cleanRideId,
        ...offerStats,
        poolSize: Math.max(poolSize, offerStats.reached),
      },
      activeRides,
      waves: wavePolicy.waves.map((w) => ({
        wave: w.wave,
        radiusKm: w.radiusKm,
        startSec: w.startSec,
        endSec: w.endSec,
      })),
      source,
      asOf: now.toISOString(),
    };
  }

  private async loadCaptainCandidates(
    companyId: string,
    center: LatLngPoint,
    now: Date,
    heartbeatMaxAgeSec: number,
  ): Promise<{ candidates: { riderId: string; distanceKm: number }[]; source: 'redis' | 'mongo' }> {
    if (this.presence) {
      const hot = await this.presence.getCandidates(companyId, center, MAX_STATS_RADIUS_KM, now, {
        heartbeatMaxAgeSec,
        limit: 500,
      });
      if (Array.isArray(hot) && hot.length > 0) {
        const candidates = hot
          .map((item) => ({
            riderId: String(item.presence?.riderId ?? ''),
            distanceKm: Number(item.distanceKm),
          }))
          .filter((c) => Number.isFinite(c.distanceKm) && c.distanceKm >= 0 && c.distanceKm <= MAX_STATS_RADIUS_KM);
        return { candidates, source: 'redis' };
      }
    }

    if (!this.availabilities) {
      return { candidates: [], source: 'mongo' };
    }

    const bucket = buildH3CandidateFilter({
      companyId,
      pickupLocation: center,
      radiusKm: MAX_STATS_RADIUS_KM,
      now,
      heartbeatMaxAgeSec,
      allowBatching: false,
      openStatuses: ['ONLINE', 'IDLE'],
      batchingStatuses: ['ONLINE', 'IDLE'],
      fields: {
        status: 'status',
        acceptingJobs: 'acceptingJobs',
        heartbeat: 'lastHeartbeatAt',
        h3: 'h3r9',
        acceptingJobsValue: true,
      },
      h3Resolution: 9,
    });

    const rows = await findManyLean(this.availabilities, bucket.filter);
    const candidates: { riderId: string; distanceKm: number }[] = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      const point = coordinatesOf(row);
      if (!point) continue;
      const distanceKm = haversineKm(point, center);
      if (Number.isFinite(distanceKm) && distanceKm >= 0 && distanceKm <= MAX_STATS_RADIUS_KM) {
        candidates.push({ riderId: String(row.riderId ?? ''), distanceKm });
      }
    }
    return { candidates, source: 'mongo' };
  }

  private async countByVehicleClass(
    companyId: string,
    riderIds: string[],
  ): Promise<{ byVehicleClass: Record<string, number>; eligibleRiderIds: Set<string> | null }> {
    const counts: Record<string, number> = {};
    if (!this.riders || riderIds.length === 0) {
      return { byVehicleClass: counts, eligibleRiderIds: null };
    }

    const uniqueIds = Array.from(new Set(riderIds));
    const query = this.riders.find(
      { companyId, riderId: { $in: uniqueIds } },
      {
        riderId: 1,
        vehicleClasses: 1,
        status: 1,
        kycStatus: 1,
        documentsVerified: 1,
        suspended: 1,
        supportBlocked: 1,
      },
    );
    const rows =
      typeof (query as any)?.lean === 'function' ? await (query as any).lean() : await query;

    const eligibleRiderIds = new Set<string>();
    for (const row of Array.isArray(rows) ? rows : []) {
      const isActive = row?.status === undefined || String(row.status) === 'active';
      const isKycOk = row?.kycStatus === undefined || String(row.kycStatus) === 'approved';
      const isDocsOk = row?.documentsVerified === undefined || row.documentsVerified === true;
      const isBlocked = row?.suspended === true || row?.supportBlocked === true;
      if (!isActive || !isKycOk || !isDocsOk || isBlocked) continue;

      if (row?.riderId) eligibleRiderIds.add(String(row.riderId));
      const classes = Array.isArray(row?.vehicleClasses) ? row.vehicleClasses : [];
      for (const raw of classes) {
        const key = String(raw || '').trim().toUpperCase();
        if (!key) continue;
        counts[key] = (counts[key] ?? 0) + 1;
      }
    }
    return { byVehicleClass: counts, eligibleRiderIds };
  }

  private async countOfferReach(
    companyId: string,
    rideId: string | null,
  ): Promise<{ reached: number; activeOffers: number; declined: number; expired: number; accepted: number }> {
    const empty = { reached: 0, activeOffers: 0, declined: 0, expired: 0, accepted: 0 };
    if (!this.offers || !rideId) return empty;

    const query = this.offers.find(
      { companyId, rideId },
      { riderId: 1, status: 1 },
    );
    const rows =
      typeof (query as any)?.lean === 'function' ? await (query as any).lean() : await query;

    const distinctRiders = new Set<string>();
    let activeOffers = 0;
    let declined = 0;
    let expired = 0;
    let accepted = 0;

    for (const row of Array.isArray(rows) ? rows : []) {
      if (row?.riderId) distinctRiders.add(String(row.riderId));
      const status = String(row?.status ?? '').toLowerCase();
      if (status === 'sent' || status === 'viewed') activeOffers += 1;
      else if (status === 'declined') declined += 1;
      else if (status === 'expired') expired += 1;
      else if (status === 'accepted') accepted += 1;
    }

    return {
      reached: distinctRiders.size,
      activeOffers,
      declined,
      expired,
      accepted,
    };
  }

  private async countActiveRidesNearby(
    companyId: string,
    center: LatLngPoint,
  ): Promise<{ searching: number; inProgress: number; total: number }> {
    const query = this.rides
      .find(
        {
          companyId,
          status: { $in: [...ACTIVE_RIDE_QUERY_STATUSES] },
        },
        { status: 1, pickup: 1 },
      )
      .sort({ createdAt: -1 })
      .limit(MAX_ACTIVE_RIDES_SCAN);

    const rows =
      typeof (query as any)?.lean === 'function' ? await (query as any).lean() : await query;

    let searching = 0;
    let inProgress = 0;

    for (const row of Array.isArray(rows) ? rows : []) {
      const pickup = coordinatesOf(row?.pickup);
      if (!pickup) continue;
      const distanceKm = haversineKm(pickup, center);
      if (!Number.isFinite(distanceKm) || distanceKm > MAX_STATS_RADIUS_KM) continue;
      if (row.status === 'searching_driver') {
        searching += 1;
      } else {
        inProgress += 1;
      }
    }

    return { searching, inProgress, total: searching + inProgress };
  }
}
