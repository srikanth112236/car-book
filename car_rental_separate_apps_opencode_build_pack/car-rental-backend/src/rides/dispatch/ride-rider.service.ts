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
import { RideFinancial } from '../finance/schemas/ride-financial.schema';
import { resolveRideSchedulingConfig } from '../scheduling/ride-scheduling.rules';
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
import { RidesMetricsService } from '../observability/rides-metrics.service';
import {
  computeUnpaidCashCommissionPaise,
  countCompletedSinceLastPlatform,
  isNextRideMandatoryPlatform,
} from '../finance/mandatory-platform-pay.rules';

function readRideGeo(raw: any): { lat: number; lng: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const directLat = Number(raw.lat ?? raw.latitude);
  const directLng = Number(raw.lng ?? raw.longitude);
  if (
    Number.isFinite(directLat) &&
    directLat >= -90 &&
    directLat <= 90 &&
    Number.isFinite(directLng) &&
    directLng >= -180 &&
    directLng <= 180
  ) {
    return { lat: directLat, lng: directLng };
  }
  const coords = raw?.geo?.coordinates ?? raw?.location?.coordinates ?? raw?.geoJson?.coordinates;
  if (Array.isArray(coords) && coords.length >= 2) {
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (
      Number.isFinite(lat) &&
      lat >= -90 &&
      lat <= 90 &&
      Number.isFinite(lng) &&
      lng >= -180 &&
      lng <= 180
    ) {
      return { lat, lng };
    }
  }
  return null;
}

/** Local Rides rider offer/active-ride read & decline service (Phase 2.3). */
@Injectable()
export class RideRiderService {
  private readonly heatmapCache = new Map<string, { expiresAt: number; payload: any }>();

  constructor(
    @InjectModel(RideOffer.name) private readonly offers: Model<RideOfferDocument>,
    @InjectModel(RideAssignment.name) private readonly assignments: Model<RideAssignmentDocument>,
    @InjectModel(Ride.name) private readonly rides: Model<RideDocument>,
    @Optional() private readonly audit?: AuditLogService,
    @Optional() private readonly dispatch?: RideDispatchService,
    @Optional() private readonly metrics?: RidesMetricsService,
    @Optional() @InjectModel(RideFinancial.name) private readonly financials?: Model<any>,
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
    const open = rows.filter((offer) => {
      const expires = offer.expiresAt ? new Date(String(offer.expiresAt)) : null;
      return !expires || !Number.isFinite(expires.getTime()) || expires.getTime() > now.getTime();
    });
    if (open.length === 0) return [];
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
    const nextIsMandatory = isNextRideMandatoryPlatform(
      completedSinceLastPlatform,
      process.env,
      unpaidCashCommissionPaise,
    );
    return open.map((offer) => ({
      ...toRideOfferDto(offer),
      mandatoryPlatformPay: nextIsMandatory,
    }));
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
      this.metrics?.inc('rides_dispatch_offers_total', { event: 'expired' });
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
    this.metrics?.inc('rides_dispatch_offers_total', { event: 'declined' });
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

  /**
   * Coarse demand heatmap for the captain app (P1.3): aggregate recent rides
   * into ~1.1 km grid cells with k-anonymity suppression, projected-earnings
   * bands and zone summaries. Only cell counts + bounding polygons are
   * returned — never customer ids or exact pickup coordinates. Results are
   * cached in-process for `RIDE_HEATMAP_CACHE_TTL_SECONDS` (default 180s).
   */
  /** Clear cached demand heatmap entries (all or scoped to one companyId). */
  invalidateHeatmapCache(companyId?: string): void {
    if (!companyId) {
      this.heatmapCache.clear();
      return;
    }
    const prefix = `${companyId}:`;
    for (const key of this.heatmapCache.keys()) {
      if (key.startsWith(prefix)) this.heatmapCache.delete(key);
    }
  }

  async getDemandHeatmap(
    rider: RideRiderPrincipal,
    options: { now?: Date; windowMinutes?: number; env?: NodeJS.ProcessEnv } = {},
  ): Promise<{
    ttlSec: number;
    cells: Array<{
      cellId: string;
      demandLevel: 'low' | 'medium' | 'high';
      demandCount: number;
      projectedEarningsPaise: number;
      earningsBand: 'low' | 'medium' | 'high';
      polygon: Array<{ latitude: number; longitude: number }>;
    }>;
    zoneSummaries: Array<{
      zoneId: string;
      label?: string;
      demandLevel: 'low' | 'medium' | 'high';
      center?: { latitude: number; longitude: number };
      demandCount: number;
      completedCount: number;
      avgNetEarningsPaise: number;
      projectedEarningsPaise: number;
    }>;
    minCellCount: number;
    suppressedCellCount: number;
  }> {
    const { companyId } = this.identity(rider);
    const now = normalizeNow(options.now);
    const nowMs = now.getTime();
    // Prune expired cache keys so in-process map stays bounded.
    for (const [k, entry] of this.heatmapCache.entries()) {
      if (entry.expiresAt <= nowMs) this.heatmapCache.delete(k);
    }
    const env = options.env ?? process.env;
    const config = resolveRideSchedulingConfig(env);
    const windowMinutes = Math.max(15, Math.min(180, Math.floor(Number(options.windowMinutes) || 60)));
    const cacheKey = `${companyId}:${windowMinutes}`;
    const cached = this.heatmapCache.get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      return cached.payload;
    }
    const from = new Date(now.getTime() - windowMinutes * 60_000);
    const rows = await findManyLean(
      this.rides,
      {
        companyId,
        createdAt: { $gte: from },
        status: {
          $nin: ['cancelled_by_customer', 'cancelled_by_driver', 'expired', 'refunded', 'scheduled'],
        },
      },
      undefined,
      { limit: 2000 },
    );

    // Completed-ride net earnings (for projections), joined by rideId.
    const netByRideId = new Map<string, number>();
    let overallNetSum = 0;
    if (this.financials) {
      const fins = await findManyLean(
        this.financials,
        { companyId, completedAt: { $gte: from } },
        undefined,
        { limit: 5000 },
      ).catch(() => []);
      for (const fin of fins) {
        const net = Number(fin?.riderFareNetPaise);
        if (!fin?.rideId || !Number.isSafeInteger(net)) continue;
        netByRideId.set(String(fin.rideId), net);
        overallNetSum += net;
      }
    }
    const overallAvgNet =
      netByRideId.size > 0 ? Math.round(overallNetSum / netByRideId.size) : 0;

    const grid = 0.01;
    const buckets = new Map<
      string,
      { lat: number; lng: number; count: number; completed: number; netSum: number }
    >();
    const rideCellKey = new Map<string, string>();
    const zoneBuckets = new Map<
      string,
      { demand: number; completed: number; netSum: number; latSum: number; lngSum: number; geoCount: number }
    >();
    for (const row of rows) {
      const zoneId = String(row?.zoneId ?? '').trim() || 'unknown';
      const zone = zoneBuckets.get(zoneId) ?? {
        demand: 0,
        completed: 0,
        netSum: 0,
        latSum: 0,
        lngSum: 0,
        geoCount: 0,
      };
      zone.demand += 1;
      const net = row?.rideId ? netByRideId.get(String(row.rideId)) : undefined;
      if (net !== undefined) {
        zone.completed += 1;
        zone.netSum += net;
      }

      const geo = readRideGeo(row?.pickup);
      if (geo) {
        const lat = Math.floor(geo.lat / grid) * grid;
        const lng = Math.floor(geo.lng / grid) * grid;
        // Accumulate grid-snapped coordinates only (preserves ~1.1 km privacy).
        zone.latSum += lat + grid / 2;
        zone.lngSum += lng + grid / 2;
        zone.geoCount += 1;
        const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
        if (row?.rideId) rideCellKey.set(String(row.rideId), key);
        const current = buckets.get(key);
        if (current) {
          current.count += 1;
          if (net !== undefined) {
            current.completed += 1;
            current.netSum += net;
          }
        } else {
          buckets.set(key, {
            lat,
            lng,
            count: 1,
            completed: net !== undefined ? 1 : 0,
            netSum: net ?? 0,
          });
        }
      }
      zoneBuckets.set(zoneId, zone);
    }

    const minCellCount = config.heatmapMinCellCount;
    const visible = [...buckets.entries()].filter(([, bucket]) => bucket.count >= minCellCount);
    const suppressedCellCount = buckets.size - visible.length;

    const projectedList = visible.map(([, bucket]) => {
      const avg = bucket.completed > 0 ? Math.round(bucket.netSum / bucket.completed) : overallAvgNet;
      return bucket.count * avg;
    });
    const sortedProjected = [...projectedList].sort((a, b) => a - b);
    const tercile = (fraction: number): number => {
      if (sortedProjected.length === 0) return 0;
      const idx = Math.min(
        sortedProjected.length - 1,
        Math.max(0, Math.floor(sortedProjected.length * fraction)),
      );
      return sortedProjected[idx];
    };
    const p33 = tercile(1 / 3);
    const p66 = tercile(2 / 3);

    const cells = visible
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 200)
      .map(([cellId, bucket]) => {
        const avg = bucket.completed > 0 ? Math.round(bucket.netSum / bucket.completed) : overallAvgNet;
        const projectedEarningsPaise = bucket.count * avg;
        const earningsBand: 'low' | 'medium' | 'high' =
          sortedProjected.length >= 3
            ? projectedEarningsPaise >= p66
              ? 'high'
              : projectedEarningsPaise >= p33
                ? 'medium'
                : 'low'
            : bucket.count >= 5
              ? 'high'
              : bucket.count >= 2
                ? 'medium'
                : 'low';
        return {
          cellId,
          demandLevel: (bucket.count >= 5 ? 'high' : bucket.count >= 2 ? 'medium' : 'low') as
            | 'low'
            | 'medium'
            | 'high',
          demandCount: bucket.count,
          projectedEarningsPaise,
          earningsBand,
          polygon: [
            { latitude: bucket.lat, longitude: bucket.lng },
            { latitude: bucket.lat + grid, longitude: bucket.lng },
            { latitude: bucket.lat + grid, longitude: bucket.lng + grid },
            { latitude: bucket.lat, longitude: bucket.lng + grid },
          ],
        };
      });

    // Best-effort lookup of human-readable zone names from ride_zones (no DI break).
    const zoneNames = new Map<string, string>();
    const activeZoneIds = [...zoneBuckets.keys()].filter((id) => id && id !== 'unknown');
    if (activeZoneIds.length > 0 && (this.rides as any)?.db?.collection) {
      try {
        const docs = await (this.rides as any).db
          .collection('ride_zones')
          .find({ companyId, zoneId: { $in: activeZoneIds } }, { projection: { zoneId: 1, name: 1 } })
          .toArray();
        for (const d of docs ?? []) {
          if (d?.zoneId && d?.name) zoneNames.set(String(d.zoneId), String(d.name));
        }
      } catch {
        /* non-fatal: fall back to zoneId */
      }
    }

    const zoneSummaries = [...zoneBuckets.entries()]
      .filter(([, zone]) => zone.demand >= minCellCount)
      .map(([zoneId, zone]) => {
        const avgNetEarningsPaise =
          zone.completed > 0 ? Math.round(zone.netSum / zone.completed) : overallAvgNet;
        const demandLevel: 'low' | 'medium' | 'high' =
          zone.demand >= 5 ? 'high' : zone.demand >= 2 ? 'medium' : 'low';
        const center =
          zone.geoCount > 0
            ? {
                latitude: Math.round((zone.latSum / zone.geoCount) * 1000) / 1000,
                longitude: Math.round((zone.lngSum / zone.geoCount) * 1000) / 1000,
              }
            : undefined;
        const label = zoneNames.get(zoneId);
        return {
          zoneId,
          ...(label ? { label } : {}),
          demandLevel,
          ...(center ? { center } : {}),
          demandCount: zone.demand,
          completedCount: zone.completed,
          avgNetEarningsPaise,
          projectedEarningsPaise: zone.demand * avgNetEarningsPaise,
        };
      })
      .sort((a, b) => b.projectedEarningsPaise - a.projectedEarningsPaise)
      .slice(0, 20);

    const payload = {
      ttlSec: config.heatmapCacheTtlSeconds,
      cells,
      zoneSummaries,
      minCellCount,
      suppressedCellCount,
    };
    this.heatmapCache.set(cacheKey, {
      expiresAt: now.getTime() + config.heatmapCacheTtlSeconds * 1000,
      payload,
    });
    return payload;
  }

  /** Upcoming scheduled rides for the captain Scheduled screen (labels only, no customer PII). */
  async listScheduledForCaptain(
    rider: RideRiderPrincipal,
    options: { now?: Date } = {},
  ): Promise<Record<string, any>[]> {
    const { companyId } = this.identity(rider);
    const now = normalizeNow(options.now);
    const from = new Date(now.getTime() - 15 * 60_000);
    const rows = await findManyLean(
      this.rides,
      { companyId, status: 'scheduled', scheduledAt: { $gte: from } },
      undefined,
      { sort: { scheduledAt: 1 }, limit: 50 },
    );
    return rows.map((row: any) => {
      const labelOf = (point: any, fallback: string): string => {
        const label = String(point?.addressLabel ?? point?.label ?? '').trim();
        return label || fallback;
      };
      const fareTotal = Number(row?.fareSnapshot?.totalChargePaise);
      return {
        rideId: String(row.rideId ?? ''),
        scheduledAt:
          row.scheduledAt instanceof Date
            ? row.scheduledAt.toISOString()
            : new Date(String(row.scheduledAt ?? '')).toISOString(),
        status: String(row.status ?? 'scheduled'),
        vehicleClass: String(row.vehicleClass ?? ''),
        pickupAreaLabel: labelOf(row.pickup, 'Pickup area'),
        ...(row.drop ? { dropAreaLabel: labelOf(row.drop, 'Drop area') } : {}),
        stopsCount: Array.isArray(row.stops) ? row.stops.length : 0,
        ...(Number.isSafeInteger(fareTotal) && fareTotal > 0
          ? { estimatedTotalPaise: fareTotal }
          : {}),
      };
    });
  }

  /**
   * Paginated completed / cancelled / expired passenger ride history for the
   * authenticated captain. Uses exact financial breakdown from `ride_financials`
   * when available, falling back to `fareSnapshot`.
   */
  async listRideHistory(
    rider: RideRiderPrincipal,
    query: { page?: number | string; limit?: number | string } = {},
  ): Promise<{
    items: Array<Record<string, any>>;
    page: number;
    limit: number;
    total: number;
    hasMore: boolean;
  }> {
    const { companyId, riderId } = this.identity(rider);
    const page = Math.max(1, Math.floor(Number(query?.page) || 1));
    const limit = Math.min(50, Math.max(1, Math.floor(Number(query?.limit) || 30)));
    const skip = (page - 1) * limit;

    const filter = {
      companyId,
      'assignment.riderId': riderId,
      status: { $in: ['completed', 'cancelled', 'expired', 'closed'] },
    };

    const [rows, total] = await Promise.all([
      findManyLean(this.rides, filter, undefined, {
        sort: { completedAt: -1, cancelledAt: -1, updatedAt: -1 },
        skip,
        limit,
      }),
      this.rides.countDocuments(filter),
    ]);

    const rideIds = rows
      .map((row: any) => String(row?.rideId ?? '').trim())
      .filter((id: string) => id.length > 0);
    const finMap = new Map<string, any>();
    if (this.financials && rideIds.length > 0) {
      const finRows = await findManyLean(
        this.financials,
        { companyId, rideId: { $in: rideIds } },
        undefined,
        { limit: rideIds.length },
      ).catch(() => []);
      for (const f of finRows as any[]) {
        if (f?.rideId) finMap.set(String(f.rideId), f);
      }
    }

    const labelOf = (point: any, fallback: string): string => {
      const label = String(point?.addressLabel ?? point?.label ?? point?.address ?? '').trim();
      return label || fallback;
    };
    const isoOf = (val: any): string | undefined => {
      if (!val) return undefined;
      const d = val instanceof Date ? val : new Date(String(val));
      return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
    };

    const items = rows.map((row: any) => {
      const rideId = String(row.rideId ?? '');
      const fin = finMap.get(rideId);
      const farePaise = Number(
        fin?.grossFarePaise ??
          fin?.totalFarePaise ??
          row?.finalFarePaise ??
          row?.fareSnapshot?.totalChargePaise ??
          0,
      );
      const commissionPaise = Number(fin?.commissionPaise ?? fin?.platformFeePaise ?? 0);
      const waitingChargePaise = Number(fin?.waitingChargePaise ?? row?.waitingChargePaise ?? 0);
      const netEarningsPaise = Number(
        fin?.riderNetPaise ??
          fin?.netEarningsPaise ??
          (farePaise > 0 ? Math.max(0, farePaise - commissionPaise) : 0),
      );
      const distanceMeters = Number(row?.tripDistanceMeters ?? row?.fareSnapshot?.distanceMeters ?? 0);
      const distanceKm =
        distanceMeters > 0
          ? Number((distanceMeters / 1000).toFixed(1))
          : Number(row?.fareSnapshot?.distanceKm ?? row?.distanceKm ?? 0) || undefined;
      const completedAt = isoOf(row.completedAt);
      const cancelledAt = isoOf(row.cancelledAt);
      const updatedAt = isoOf(row.updatedAt);

      return {
        kind: 'ride' as const,
        rideId,
        jobId: rideId,
        status: String(row.status ?? 'completed'),
        vehicleClass: String(row.vehicleClass ?? ''),
        pickupLabel: labelOf(row.pickup, 'Pickup'),
        dropLabel: row.drop ? labelOf(row.drop, 'Drop') : undefined,
        ...(distanceKm !== undefined ? { distanceKm } : {}),
        farePaise: Math.max(0, Math.round(farePaise)),
        commissionPaise: Math.max(0, Math.round(commissionPaise)),
        waitingChargePaise: Math.max(0, Math.round(waitingChargePaise)),
        netEarningsPaise: Math.max(0, Math.round(netEarningsPaise)),
        payoutPaise: Math.max(0, Math.round(netEarningsPaise)),
        paymentMode: String(
          row.paymentMode ??
            fin?.paymentMode ??
            (row.mandatoryPlatformPay ? 'online_100' : 'cash'),
        ),
        mandatoryPlatformPay: Boolean(row.mandatoryPlatformPay),
        ...(completedAt ? { completedAt } : {}),
        ...(cancelledAt ? { cancelledAt } : {}),
        timestamp: completedAt ?? cancelledAt ?? updatedAt ?? new Date().toISOString(),
      };
    });

    return {
      items,
      page,
      limit,
      total: Number(total) || 0,
      hasMore: skip + items.length < (Number(total) || 0),
    };
  }

  /** Exposed for tests/wiring: valid offer statuses are the locked lifecycle set. */
  static offerStatuses(): readonly string[] {
    return RIDE_OFFER_STATUSES;
  }
}
