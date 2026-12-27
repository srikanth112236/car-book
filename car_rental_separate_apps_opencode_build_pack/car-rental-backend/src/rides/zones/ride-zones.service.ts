import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { NotificationDispatchService } from '../../push/notification-dispatch.service';
import type { RideZoneUpsertDto } from '../contracts/admin-ride.dto';
import { isValidObjectIdLike } from '../../delivery/admin/zone-geometry';
import { RideZone, RideZoneDocument } from './schemas/ride-zone.schema';
import {
  normalizeRideZoneLaunchConfig,
  readPersistedRideZoneLaunchConfig,
} from '../finance/ride-launch-gating.rules';
import {
  normalizeRideZoneCancellationPolicy,
  normalizeRideZoneClasses,
  normalizeRideZoneCommissionRuleRef,
  normalizeRideZoneMaxRoadKm,
  normalizeRideZonePaymentMethods,
  normalizeRideZonePermitFlags,
  normalizeRideZonePincodes,
  normalizeRideZonePolygon,
  normalizeRideZoneSchedule,
  normalizeRideZoneSupplyThresholds,
  normalizeRideZoneTier,
  resolveRideZoneForLocations,
  rideZonesOverlap,
  type RideZoneResolution,
} from './ride-zone.rules';

const PIN_RE = /^[1-9][0-9]{5}$/;

export interface RideZoneListQuery {
  active?: string;
  tier?: string;
  city?: string;
  pincode?: string;
}

/**
 * Local Rides zone capability config service (Phase 1.1):
 * tenant-scoped CRUD + audit + active overlap prevention + pincode/point
 * serviceability lookup. No supply/availability is fabricated; serviceability
 * returns configured zone coverage only.
 */
@Injectable()
export class RideZonesService {
  constructor(
    @InjectModel(RideZone.name) private readonly zones: Model<RideZoneDocument>,
    private readonly audit: AuditLogService,
    @Optional() private readonly notifications?: NotificationDispatchService,
  ) {}

  /**
   * Notify waiting customers (`zone_demand_requests`) and active nearby pilots
   * when a zone goes live, reactivates after pause, or optionally pauses.
   * Uses `activationVersion` + 30m anti-spam cooldown (bypassable via `forceNotify`).
   */
  private async notifyDemandVotersForPins(
    companyId: string,
    zoneName: string,
    pincodes: string[],
    opts: {
      zoneId?: string;
      activationVersion?: number;
      forceNotify?: boolean;
      event?: 'zone.live' | 'zone.back_online' | 'zone.paused';
      bbox?: { minLng: number; minLat: number; maxLng: number; maxLat: number } | null;
      actorId?: string;
    } = {},
  ): Promise<number> {
    if (!this.notifications || pincodes.length === 0) return 0;
    const event = opts.event ?? (Number(opts.activationVersion ?? 1) > 1 ? 'zone.back_online' : 'zone.live');
    const version = Math.max(1, Number(opts.activationVersion ?? 1));
    const forceNotify = Boolean(opts.forceNotify);
    const COOLDOWN_MS = 30 * 60 * 1000;
    const now = new Date();
    const cooldownCutoff = now.getTime() - COOLDOWN_MS;

    let customerSent = 0;
    let captainSent = 0;
    let skippedCooldown = 0;
    let failed = 0;

    try {
      const col = this.zones.db.collection('zone_demand_requests');
      const voters = await col
        .find({ companyId, pincode: { $in: pincodes } })
        .limit(500)
        .toArray();

      const notifiedIds: any[] = [];
      for (const voter of voters) {
        const principalId = String(voter.userId || '').trim();
        const pin = String(voter.pincode || '').trim();
        if (!principalId || !pin) continue;

        const lastVer = Number(voter.lastNotifiedVersion ?? 0);
        const lastAtMs = voter.lastNotifiedAt ? new Date(voter.lastNotifiedAt).getTime() : voter.notifiedAt ? new Date(voter.notifiedAt).getTime() : 0;
        if (!forceNotify) {
          if (event !== 'zone.paused' && lastVer >= version && lastAtMs > 0) {
            skippedCooldown += 1;
            continue;
          }
          const lastPausedAtMs = voter.lastPausedAt ? new Date(voter.lastPausedAt).getTime() : 0;
          const pausedSinceLastNotify = lastPausedAtMs > 0 && lastPausedAtMs >= lastAtMs;
          if (
            event !== 'zone.paused' &&
            !pausedSinceLastNotify &&
            lastAtMs > 0 &&
            lastAtMs > cooldownCutoff
          ) {
            skippedCooldown += 1;
            continue;
          }
        }

        const title =
          event === 'zone.paused'
            ? `Kwiqdo temporarily paused in ${pin}`
            : event === 'zone.back_online'
              ? `Kwiqdo is back in ${zoneName}!`
              : `Kwiqdo is now live in ${pin}!`;
        const body =
          event === 'zone.paused'
            ? `Rides in ${zoneName} are paused briefly. We will alert you when back online.`
            : event === 'zone.back_online'
              ? `Rides are active again in ${pin}. Tap to book your ride.`
              : `Rides are now open in ${zoneName}. Tap to book your first ride.`;

        try {
          await this.notifications.dispatch({
            companyId,
            audience: 'customer',
            principalId,
            event,
            title,
            body,
            deepLink: 'kwiqdo://book',
            skipPreferenceCheck: true,
            forceInbox: true,
            inboxCategory: 'offers',
            dedupeKey: `${event}:${companyId}:${principalId}:${pin}:v${version}`,
            inboxMetadata: { pincode: pin, zoneName, zoneId: opts.zoneId, activationVersion: version },
          });
          notifiedIds.push(voter._id);
          customerSent += 1;
        } catch {
          failed += 1;
        }
      }

      if (notifiedIds.length > 0) {
        await col.updateMany(
          { _id: { $in: notifiedIds } },
          event === 'zone.paused'
            ? { $set: { lastPausedAt: now } }
            : {
                $set: {
                  notifiedAt: now,
                  lastNotifiedAt: now,
                  lastNotifiedVersion: version,
                },
              },
        );
      }

      // Also notify active pilots in this company whose last known location falls inside the zone bbox.
      try {
        const riderFilter: Record<string, any> = {
          companyId,
          onboardingStatus: 'active',
        };
        const riders = await this.zones.db
          .collection('riders')
          .find(riderFilter, { projection: { _id: 0, riderId: 1, lastLocation: 1, location: 1 } })
          .limit(200)
          .toArray();
        const bbox = opts.bbox;
        for (const r of riders) {
          const riderId = String(r?.riderId || '').trim();
          if (!riderId) continue;
          const loc = r?.lastLocation ?? r?.location;
          if (bbox) {
            if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') {
              continue;
            }
            if (
              loc.lat < bbox.minLat ||
              loc.lat > bbox.maxLat ||
              loc.lng < bbox.minLng ||
              loc.lng > bbox.maxLng
            ) {
              continue;
            }
          }
          const pilotTitle =
            event === 'zone.paused'
              ? `${zoneName} paused briefly`
              : event === 'zone.back_online'
                ? `${zoneName} is back online!`
                : `New zone live: ${zoneName}!`;
          const pilotBody =
            event === 'zone.paused'
              ? `Bookings paused temporarily in ${zoneName}. We will notify you when live again.`
              : `Rides are open in ${zoneName}. Go online now to accept bookings.`;
          try {
            await this.notifications.dispatch({
              companyId,
              audience: 'captain',
              principalId: riderId,
              event,
              title: pilotTitle,
              body: pilotBody,
              deepLink: 'kwiqdo-captain://home',
              skipPreferenceCheck: true,
              forceInbox: true,
              inboxCategory: 'offers',
              dedupeKey: `${event}:captain:${companyId}:${riderId}:${opts.zoneId || zoneName}:v${version}`,
              inboxMetadata: { zoneName, zoneId: opts.zoneId, activationVersion: version },
            });
            captainSent += 1;
          } catch {
            failed += 1;
          }
        }
      } catch {
        // Best-effort pilot broadcast; never fail the zone update.
      }

      await this.audit
        .write({
          companyId,
          actorId: opts.actorId || 'system',
          action: 'rides.zone.notify_batch',
          entity: 'rides.zone',
          entityId: opts.zoneId || zoneName,
          after: {
            event,
            activationVersion: version,
            forceNotify,
            customerSent,
            captainSent,
            skippedCooldown,
            failed,
          },
        })
        .catch(() => undefined);

      return customerSent + captainSent;
    } catch {
      return customerSent + captainSent;
    }
  }

  private resolveAdminCompanyId(user: AuthUser, requestedCompanyId?: string): string {
    const requested = String(requestedCompanyId ?? '').trim();
    if (
      String(user?.role ?? '').toUpperCase() === 'SUPERADMIN' &&
      /^[a-zA-Z0-9_-]{2,80}$/.test(requested)
    ) {
      return requested;
    }
    const id = String(user?.companyId || '').trim();
    if (!id) throw new ForbiddenException('No company scope');
    return id;
  }

  async listZoneTenants(user: AuthUser) {
    if (String(user?.role ?? '').toUpperCase() !== 'SUPERADMIN') {
      throw new ForbiddenException('SuperAdmin access required');
    }
    const rows: any[] = await this.zones
      .aggregate([
        {
          $group: {
            _id: '$companyId',
            zoneCount: { $sum: 1 },
            activeCount: { $sum: { $cond: ['$active', 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
      ])
      .exec();
    const map = new Map<string, { companyId: string; zoneCount: number; activeCount: number }>();
    for (const r of rows ?? []) {
      const cid = String(r._id || '').trim();
      if (!cid) continue;
      map.set(cid, {
        companyId: cid,
        zoneCount: Number(r.zoneCount || 0),
        activeCount: Number(r.activeCount || 0),
      });
    }
    if (!map.has('comp_demo_seed01')) {
      map.set('comp_demo_seed01', { companyId: 'comp_demo_seed01', zoneCount: 0, activeCount: 0 });
    }
    return { tenants: [...map.values()].sort((a, b) => a.companyId.localeCompare(b.companyId)) };
  }

  private haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(bLat - aLat);
    const dLng = toRad(bLng - aLng);
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
    return Number((6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)))).toFixed(2));
  }

  async resolveZoneCentroids(zones: any[]): Promise<Map<string, { lat: number; lng: number }>> {
    const result = new Map<string, { lat: number; lng: number }>();
    const allPins = new Set<string>();
    for (const z of zones) {
      if (Array.isArray(z?.pincodes)) {
        for (const p of z.pincodes) allPins.add(String(p));
      }
    }
    const centroidCol = this.zones.db?.collection?.('pincodecentroids');
    const pinDocs: any[] =
      centroidCol && allPins.size > 0
        ? await centroidCol
            .find(
              { pincode: { $in: [...allPins] } },
              { projection: { _id: 0, pincode: 1, lat: 1, lng: 1 } },
            )
            .toArray()
            .catch(() => [])
        : [];
    const pinMap = new Map<string, { lat: number; lng: number }>();
    for (const d of pinDocs) {
      if (typeof d?.lat === 'number' && typeof d?.lng === 'number') {
        pinMap.set(String(d.pincode), { lat: d.lat, lng: d.lng });
      }
    }
    for (const z of zones) {
      const zoneId = String(z?.zoneId || '');
      const coords: Array<{ lat: number; lng: number }> = [];
      for (const p of z?.pincodes ?? []) {
        const hit = pinMap.get(String(p));
        if (hit) coords.push(hit);
      }
      if (coords.length > 0) {
        const lat = coords.reduce((acc, c) => acc + c.lat, 0) / coords.length;
        const lng = coords.reduce((acc, c) => acc + c.lng, 0) / coords.length;
        result.set(zoneId, { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) });
      } else if (z?.bbox && typeof z.bbox === 'object') {
        const b = z.bbox;
        if (
          typeof b.minLat === 'number' &&
          typeof b.maxLat === 'number' &&
          typeof b.minLng === 'number' &&
          typeof b.maxLng === 'number'
        ) {
          result.set(zoneId, {
            lat: Number(((b.minLat + b.maxLat) / 2).toFixed(6)),
            lng: Number(((b.minLng + b.maxLng) / 2).toFixed(6)),
          });
        }
      }
    }
    return result;
  }

  /**
   * Public point/pincode serviceability check with top-3 nearest active zones
   * (zero fabricated supply or distances).
   */
  async checkPublicServiceability(params: {
    companyId?: string;
    lat?: number;
    lng?: number;
    pincode?: string;
  }) {
    const companyId = String(params.companyId || '').trim();
    const pincode = String(params.pincode || '').trim();
    const hasCoords =
      typeof params.lat === 'number' &&
      Number.isFinite(params.lat) &&
      typeof params.lng === 'number' &&
      Number.isFinite(params.lng);

    const filter: Record<string, any> = {
      active: true,
      $or: [{ 'pincodes.0': { $exists: true } }, { polygonGeoJson: { $exists: true, $ne: null } }],
    };
    if (companyId) filter.companyId = companyId;
    const activeZones: any[] = await this.zones.find(filter).lean();

    const centroids = await this.resolveZoneCentroids(activeZones);
    let refLat = hasCoords ? params.lat! : undefined;
    let refLng = hasCoords ? params.lng! : undefined;
    let resolvedPincode = PIN_RE.test(pincode) ? pincode : '';
    let resolvedCity = '';
    if (!resolvedPincode && hasCoords) {
      const nearest = await this.resolveNearestPinFromCoords(params.lat!, params.lng!);
      if (nearest) {
        resolvedPincode = nearest.pincode;
        resolvedCity = nearest.city;
      }
    }

    let matchedZone: any | null = null;
    if (resolvedPincode && PIN_RE.test(resolvedPincode)) {
      matchedZone =
        activeZones.find((z) => Array.isArray(z.pincodes) && z.pincodes.includes(resolvedPincode)) ??
        null;
    }

    if ((refLat === undefined || refLng === undefined) && resolvedPincode && PIN_RE.test(resolvedPincode)) {
      const centroidCol = this.zones.db?.collection?.('pincodecentroids');
      const pinDoc: any = centroidCol
        ? await centroidCol.findOne({ pincode: resolvedPincode }, { projection: { _id: 0, lat: 1, lng: 1 } }).catch(() => null)
        : null;
      if (typeof pinDoc?.lat === 'number' && typeof pinDoc?.lng === 'number') {
        refLat = pinDoc.lat;
        refLng = pinDoc.lng;
      }
    }

    const nearestZones = activeZones
      .map((z) => {
        const centroid = centroids.get(String(z.zoneId));
        const distanceKm =
          refLat !== undefined && refLng !== undefined && centroid
            ? this.haversineKm(refLat, refLng, centroid.lat, centroid.lng)
            : null;
        return {
          zoneId: String(z.zoneId),
          name: String(z.name || z.zoneId),
          city: String(z.city || ''),
          distanceKm,
          ...(centroid ? { centroid } : {}),
          enabledVehicleClasses: [...(z.enabledVehicleClasses ?? [])],
          paymentMethods: [...(z.paymentMethods ?? [])],
          maxRoadKm: Number(z.maxRoadKm || 0),
        };
      })
      .sort((a, b) => {
        if (a.distanceKm === null && b.distanceKm === null) return 0;
        if (a.distanceKm === null) return 1;
        if (b.distanceKm === null) return -1;
        return a.distanceKm - b.distanceKm;
      })
      .slice(0, 3);

    if (matchedZone) {
      return {
        serviceable: true,
        zone: {
          zoneId: String(matchedZone.zoneId),
          name: String(matchedZone.name || matchedZone.zoneId),
          city: String(matchedZone.city || ''),
          tier: String(matchedZone.tier || ''),
          enabledVehicleClasses: [...(matchedZone.enabledVehicleClasses ?? [])],
          paymentMethods: [...(matchedZone.paymentMethods ?? [])],
          maxRoadKm: Number(matchedZone.maxRoadKm || 0),
        },
        nearestZones,
      };
    }

    let demandVoteCount = 0;
    if (PIN_RE.test(resolvedPincode)) {
      demandVoteCount = await this.zones.db
        .collection('zone_demand_requests')
        .countDocuments({ companyId, pincode: resolvedPincode });
    }

    return {
      serviceable: false,
      demandVoteCount,
      ...(resolvedPincode ? { resolvedPincode } : {}),
      ...(resolvedCity ? { resolvedCity } : {}),
      nearestZones,
    };
  }

  /** Resolve the nearest 6-digit Indian PIN from MongoDB `pincodecentroids`. */
  private async resolveNearestPinFromCoords(
    lat: number,
    lng: number,
  ): Promise<{ pincode: string; city: string } | null> {
    const col = this.zones.db?.collection?.('pincodecentroids');
    if (!col || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const rows = await col
      .find(
        {
          lat: { $gte: lat - 0.5, $lte: lat + 0.5 },
          lng: { $gte: lng - 0.5, $lte: lng + 0.5 },
        },
        { projection: { _id: 0, pincode: 1, city: 1, lat: 1, lng: 1 } },
      )
      .limit(40)
      .toArray()
      .catch(() => []);
    let bestPin = '';
    let bestCity = '';
    let bestDist = Infinity;
    for (const row of rows) {
      const dLat = Number(row.lat) - lat;
      const dLng = Number(row.lng) - lng;
      const d = dLat * dLat + dLng * dLng;
      if (d < bestDist && PIN_RE.test(String(row.pincode || ''))) {
        bestDist = d;
        bestPin = String(row.pincode);
        bestCity = row.city ? String(row.city) : '';
      }
    }
    return bestPin ? { pincode: bestPin, city: bestCity } : null;
  }

  /** Record a customer's out-of-zone demand request (unique per companyId+userId+pincode). */
  async recordZoneDemandRequest(
    customer: { companyId: string; userId?: string; customerId: string },
    dto: { pincode?: string; city?: string; lat?: number; lng?: number },
  ) {
    let pincode = String(dto?.pincode || '').trim();
    let city = dto.city ? String(dto.city).trim().slice(0, 80) : undefined;
    if (!PIN_RE.test(pincode)) {
      if (typeof dto.lat === 'number' && typeof dto.lng === 'number' && Number.isFinite(dto.lat) && Number.isFinite(dto.lng)) {
        const nearest = await this.resolveNearestPinFromCoords(dto.lat, dto.lng);
        if (nearest) {
          pincode = nearest.pincode;
          if (!city && nearest.city) city = nearest.city.slice(0, 80);
        }
      }
    }
    if (!PIN_RE.test(pincode)) {
      throw new BadRequestException('pincode must be a valid 6-digit Indian PIN');
    }
    const companyId = String(customer?.companyId || '').trim();
    const userId = String(customer?.customerId || customer?.userId || '').trim();
    if (!companyId || !userId) {
      throw new ForbiddenException('Customer identity is required');
    }
    const col = this.zones.db.collection('zone_demand_requests');
    await col.updateOne(
      { companyId, userId, pincode },
      {
        $set: {
          companyId,
          userId,
          pincode,
          ...(city ? { city } : {}),
          ...(typeof dto.lat === 'number' && Number.isFinite(dto.lat) ? { lat: dto.lat } : {}),
          ...(typeof dto.lng === 'number' && Number.isFinite(dto.lng) ? { lng: dto.lng } : {}),
          updatedAt: new Date(),
        },
        $unset: { notifiedAt: '' },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true },
    );
    const requestCount = await col.countDocuments({ companyId, pincode });
    return { saved: true, pincode, requestCount };
  }

  /** Admin aggregate of customer out-of-zone demand requests grouped by pincode. */
  async listZoneDemandRequests(user: AuthUser, requestedCompanyId?: string) {
    const companyId = this.resolveAdminCompanyId(user, requestedCompanyId);
    const col = this.zones.db.collection('zone_demand_requests');
    const rows: any[] = await col
      .aggregate([
        { $match: { companyId } },
        {
          $group: {
            _id: '$pincode',
            city: { $first: '$city' },
            lat: { $first: '$lat' },
            lng: { $first: '$lng' },
            requestCount: { $sum: 1 },
            lastRequestedAt: { $max: '$updatedAt' },
          },
        },
        { $sort: { requestCount: -1, lastRequestedAt: -1 } },
        { $limit: 200 },
      ])
      .toArray();
    return {
      companyId,
      total: rows.length,
      items: rows.map((r) => ({
        pincode: String(r._id),
        city: r.city ? String(r.city) : '',
        requestCount: Number(r.requestCount || 0),
        lastRequestedAt: r.lastRequestedAt ? new Date(r.lastRequestedAt).toISOString() : null,
        ...(typeof r.lat === 'number' ? { lat: r.lat } : {}),
        ...(typeof r.lng === 'number' ? { lng: r.lng } : {}),
      })),
    };
  }

  /**
   * Real-time MongoDB demand stats per active zone for captain nearby-demand view.
   * Zero fabricated counts or surge multipliers.
   */
  async getNearbyDemandForRider(
    companyId: string,
    coords: { lat?: number; lng?: number },
  ) {
    const activeZones: any[] = await this.zones.find({ companyId, active: true }).lean();
    const centroids = await this.resolveZoneCentroids(activeZones);
    const ridesCol = this.zones.db?.collection?.('rides');
    const availCol = this.zones.db?.collection?.('rideravailability');
    const since24h = new Date(Date.now() - 24 * 3600 * 1000);

    const [searchingRows, onlineRows, completedRows] = await Promise.all([
      ridesCol
        ? ridesCol
            .find(
              { companyId, status: 'searching_driver' },
              { projection: { _id: 0, zoneId: 1, createdAt: 1 } },
            )
            .toArray()
            .catch(() => [])
        : [],
      availCol
        ? availCol
            .find(
              { companyId, status: 'online' },
              { projection: { _id: 0, zoneIds: 1 } },
            )
            .toArray()
            .catch(() => [])
        : [],
      ridesCol
        ? ridesCol
            .find(
              { companyId, status: { $in: ['completed', 'closed'] }, createdAt: { $gte: since24h } },
              { projection: { _id: 0, zoneId: 1, 'fareSnapshot.totalChargePaise': 1, amountDuePaise: 1 } },
            )
            .toArray()
            .catch(() => [])
        : [],
    ]);

    const nowMs = Date.now();
    const hasCoords =
      typeof coords.lat === 'number' &&
      Number.isFinite(coords.lat) &&
      typeof coords.lng === 'number' &&
      Number.isFinite(coords.lng);

    const items = activeZones.map((z) => {
      const zoneId = String(z.zoneId);
      const centroid = centroids.get(zoneId);
      const distanceKm =
        hasCoords && centroid ? this.haversineKm(coords.lat!, coords.lng!, centroid.lat, centroid.lng) : null;

      const zSearching = (searchingRows as any[]).filter((r) => String(r.zoneId) === zoneId);
      const oldestMs = zSearching.reduce<number | null>((min, r) => {
        const ts = r?.createdAt ? new Date(r.createdAt).getTime() : NaN;
        if (!Number.isFinite(ts)) return min;
        return min === null ? ts : Math.min(min, ts);
      }, null);
      const oldestWaitSec = oldestMs !== null ? Math.max(0, Math.round((nowMs - oldestMs) / 1000)) : 0;

      const onlinePilotsCount = (onlineRows as any[]).filter(
        (a) => Array.isArray(a.zoneIds) && a.zoneIds.map(String).includes(zoneId),
      ).length;

      const fares = (completedRows as any[])
        .filter((r) => String(r.zoneId) === zoneId)
        .map((r) => Number(r?.fareSnapshot?.totalChargePaise ?? r?.amountDuePaise ?? 0))
        .filter((n) => Number.isFinite(n) && n > 0)
        .sort((a, b) => a - b);
      const medianFarePaise =
        fares.length > 0 ? fares[Math.floor(fares.length / 2)] : undefined;

      const peakHint =
        zSearching.length > 0
          ? `${zSearching.length} rider${zSearching.length === 1 ? '' : 's'} waiting now`
          : 'Quiet right now — typical peaks 8–11 AM & 5–9 PM';

      return {
        zoneId,
        name: String(z.name || zoneId),
        city: String(z.city || ''),
        distanceKm,
        ...(centroid ? { centroid } : {}),
        searchingRidesCount: zSearching.length,
        oldestWaitSec,
        onlinePilotsCount,
        ...(medianFarePaise !== undefined ? { medianFarePaise } : {}),
        peakHint,
      };
    });

    items.sort((a, b) => {
      if (b.searchingRidesCount !== a.searchingRidesCount) {
        return b.searchingRidesCount - a.searchingRidesCount;
      }
      if (a.distanceKm === null && b.distanceKm === null) return 0;
      if (a.distanceKm === null) return 1;
      if (b.distanceKm === null) return -1;
      return a.distanceKm - b.distanceKm;
    });

    return { zones: items };
  }

  private newId(): string {
    return `zone_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  private refQuery(id: string): Record<string, any> {
    const ref = String(id || '').trim();
    const or: Record<string, any>[] = [{ zoneId: ref }];
    if (isValidObjectIdLike(ref)) or.push({ _id: ref });
    return { $or: or };
  }

  /**
   * Look up Indian pincodes by city, district, state, or PIN prefix from local
   * MongoDB `pincodecentroids`. Falls back to commercial-free `api.postalpincode.in`
   * only when MongoDB misses an exact 6-digit PIN lookup.
   */
  async lookupPincodes(rawQuery: string): Promise<{
    query: string;
    total: number;
    source: 'mongodb' | 'postalpincode' | 'none';
    pincodes: Array<{ pincode: string; city?: string; district?: string; state?: string }>;
  }> {
    const query = String(rawQuery || '').trim();
    if (query.length < 2) {
      return { query, total: 0, source: 'none', pincodes: [] };
    }
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const col = this.zones.db.collection('pincodecentroids');
    const filter = /^\d+$/.test(query)
      ? { pincode: { $regex: `^${escaped}` } }
      : {
          $or: [
            { city: { $regex: escaped, $options: 'i' } },
            { district: { $regex: escaped, $options: 'i' } },
            { state: { $regex: escaped, $options: 'i' } },
          ],
        };
    const docs = await col
      .find(filter, { projection: { _id: 0, pincode: 1, city: 1, district: 1, state: 1 } })
      .sort({ pincode: 1 })
      .limit(250)
      .toArray();
    if (docs.length > 0) {
      return {
        query,
        total: docs.length,
        source: 'mongodb',
        pincodes: docs.map((d) => ({
          pincode: String(d.pincode),
          city: d.city ? String(d.city) : undefined,
          district: d.district ? String(d.district) : undefined,
          state: d.state ? String(d.state) : undefined,
        })),
      };
    }

    if (PIN_RE.test(query)) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      try {
        const res = await fetch(`https://api.postalpincode.in/pincode/${query}`, {
          signal: ctrl.signal,
        });
        if (res.ok) {
          const json: any = await res.json();
          const entry = Array.isArray(json) ? json[0] : null;
          const offices =
            entry?.Status === 'Success' && Array.isArray(entry?.PostOffice)
              ? entry.PostOffice
              : [];
          if (offices.length > 0) {
            const first = offices[0];
            return {
              query,
              total: 1,
              source: 'postalpincode',
              pincodes: [
                {
                  pincode: query,
                  city: first.Block || first.Division || first.District || undefined,
                  district: first.District || undefined,
                  state: first.State || undefined,
                },
              ],
            };
          }
        }
      } catch {
        // Fallback best-effort only; return empty result below.
      } finally {
        clearTimeout(timer);
      }
    }

    return { query, total: 0, source: 'none', pincodes: [] };
  }

  /**
   * Paginated directory of all seeded Indian pincodes from MongoDB
   * `pincodecentroids` (default 40/page) annotated with tenant's configured
   * ride zones plus quick autocomplete suggestions.
   */
  async listPincodeDirectory(
    user: AuthUser,
    opts: { q?: string; page?: number; limit?: number },
    requestedCompanyId?: string,
  ) {
    const companyId = this.resolveAdminCompanyId(user, requestedCompanyId);
    const limit = Math.min(Math.max(Math.floor(Number(opts.limit) || 40), 1), 100);
    const page = Math.max(Math.floor(Number(opts.page) || 1), 1);
    const q = String(opts.q || '').trim();
    const skip = (page - 1) * limit;

    const col = this.zones.db.collection('pincodecentroids');
    let filter: Record<string, any> = {};
    if (q.length > 0) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter = /^\d+$/.test(q)
        ? { pincode: { $regex: `^${escaped}` } }
        : {
            $or: [
              { city: { $regex: escaped, $options: 'i' } },
              { district: { $regex: escaped, $options: 'i' } },
              { state: { $regex: escaped, $options: 'i' } },
            ],
          };
    }

    const [total, docs, tenantZones] = await Promise.all([
      col.countDocuments(filter),
      col
        .find(filter, {
          projection: {
            _id: 0,
            pincode: 1,
            city: 1,
            district: 1,
            state: 1,
            lat: 1,
            lng: 1,
            precision: 1,
          },
        })
        .sort({ pincode: 1 })
        .skip(skip)
        .limit(limit)
        .toArray(),
      this.zones
        .find({ companyId }, { zoneId: 1, name: 1, active: 1, pincodes: 1 })
        .lean(),
    ]);

    const pinZoneMap = new Map<string, Array<{ zoneId: string; name: string; active: boolean }>>();
    for (const z of tenantZones as any[]) {
      for (const pin of z.pincodes ?? []) {
        const list = pinZoneMap.get(pin) ?? [];
        list.push({ zoneId: z.zoneId, name: z.name, active: Boolean(z.active) });
        pinZoneMap.set(pin, list);
      }
    }

    // Build up to 8 deduplicated autocomplete suggestions when searching
    const suggestions: string[] = [];
    if (q.length >= 2) {
      const seen = new Set<string>();
      for (const d of docs) {
        const label = /^\d+$/.test(q)
          ? String(d.pincode)
          : [d.city || d.district, d.state].filter(Boolean).join(', ');
        if (label && !seen.has(label.toLowerCase())) {
          seen.add(label.toLowerCase());
          suggestions.push(/^\d+$/.test(q) ? String(d.pincode) : String(d.city || d.district || d.state));
        }
        if (suggestions.length >= 8) break;
      }
    }

    return {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      query: q,
      suggestions,
      items: docs.map((d) => ({
        pincode: String(d.pincode),
        city: d.city ? String(d.city) : '',
        district: d.district ? String(d.district) : '',
        state: d.state ? String(d.state) : '',
        lat: typeof d.lat === 'number' ? d.lat : 0,
        lng: typeof d.lng === 'number' ? d.lng : 0,
        precision: d.precision ? String(d.precision) : '',
        zones: pinZoneMap.get(String(d.pincode)) ?? [],
      })),
    };
  }

  private zoneDto(doc: any, rateCardCount?: number) {
    const src = typeof doc?.toObject === 'function' ? doc.toObject() : doc;
    return {
      zoneId: src.zoneId,
      name: src.name,
      city: src.city,
      tier: src.tier,
      pincodes: [...(src.pincodes ?? [])],
      ...(src.polygonGeoJson ? { polygonGeoJson: src.polygonGeoJson } : {}),
      ...(src.bbox ? { bbox: src.bbox } : {}),
      maxRoadKm: Number(src.maxRoadKm),
      enabledVehicleClasses: [...(src.enabledVehicleClasses ?? [])],
      paymentMethods: [...(src.paymentMethods ?? [])],
      serviceHours: src.serviceHours ?? {},
      supportCoverageWindow: src.supportCoverageWindow ?? {},
      fallbackDistanceAllowed: Boolean(src.fallbackDistanceAllowed),
      permitFlags: src.permitFlags ?? {},
      ...(src.launchConfig !== undefined && src.launchConfig !== null
        ? { launchConfig: readPersistedRideZoneLaunchConfig(src.launchConfig) }
        : {}),
      cancellationPolicy: src.cancellationPolicy ?? {},
      commissionRuleRef: src.commissionRuleRef,
      minimumSupply: src.minimumSupply ?? {},
      active: Boolean(src.active),
      ...(rateCardCount !== undefined ? { rateCardCount } : {}),
      ...(src.createdAt ? { createdAt: new Date(src.createdAt).toISOString() } : {}),
      ...(src.updatedAt ? { updatedAt: new Date(src.updatedAt).toISOString() } : {}),
    };
  }

  private auditSummary(dto: any) {
    return {
      zoneId: dto.zoneId,
      name: dto.name,
      city: dto.city,
      tier: dto.tier,
      pincodes: dto.pincodes?.length ?? 0,
      enabledVehicleClasses: dto.enabledVehicleClasses,
      paymentMethods: dto.paymentMethods,
      launchMode: dto.launchConfig?.launchMode,
      cashAndPersonalQrEnabled: dto.launchConfig?.cashAndPersonalQrEnabled,
      settlementFeatures: dto.launchConfig?.settlementFeatures,
      active: dto.active,
    };
  }

  private async assertNoActiveZoneOverlap(
    companyId: string,
    candidate: { zoneId?: string; pincodes: string[]; polygonGeoJson?: any; bbox?: any },
    exclude?: { _id?: any; zoneId?: string },
  ): Promise<void> {
    const rows: any[] = await this.zones
      .find({ companyId, active: true })
      .select('zoneId pincodes polygonGeoJson bbox')
      .lean();
    const candidatePins = new Set(candidate.pincodes ?? []);
    const hasCandidateGeo = Boolean(candidate.polygonGeoJson || candidate.bbox);
    for (const row of rows ?? []) {
      if (exclude && (String(row._id) === String(exclude._id) || String(row.zoneId) === String(exclude.zoneId))) continue;
      // Fast pre-filter: skip pincode-only pairs that share zero pincodes.
      if (!hasCandidateGeo && !row.polygonGeoJson && !row.bbox) {
        const sharesPin = (row.pincodes ?? []).some((pin: string) => candidatePins.has(pin));
        if (!sharesPin) continue;
      }
      const result = rideZonesOverlap(candidate, row);
      if (result.overlap) throw new BadRequestException(`Zone overlap: ${result.reason}`);
    }
  }

  async listZones(
    user: AuthUser,
    query: RideZoneListQuery = {},
    requestedCompanyId?: string,
  ) {
    const companyId = this.resolveAdminCompanyId(user, requestedCompanyId);
    const filter: Record<string, any> = { companyId };
    if (query.active !== undefined && String(query.active).trim() !== '') {
      const status = String(query.active).trim().toLowerCase();
      if (['active', 'true', '1'].includes(status)) filter.active = true;
      else if (['inactive', 'false', '0'].includes(status)) filter.active = false;
      else throw new BadRequestException('active filter must be active|inactive|true|false|1|0');
    }
    if (query.tier !== undefined && String(query.tier).trim() !== '') {
      filter.tier = normalizeRideZoneTier(query.tier);
    }
    if (query.city !== undefined && String(query.city).trim() !== '') {
      const safe = String(query.city).trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.city = { $regex: `^${safe}$`, $options: 'i' };
    }
    if (query.pincode !== undefined && String(query.pincode).trim() !== '') {
      const pin = String(query.pincode).trim();
      if (!PIN_RE.test(pin)) throw new BadRequestException('pincode must be a 6-digit Indian PIN');
      filter.pincodes = pin;
    }
    const rows: any[] = await this.zones.find(filter).sort({ createdAt: -1 }).limit(500).lean();
    const rateCardCol = this.zones.db?.collection?.('ride_ratecards');
    const rateCards: any[] =
      rateCardCol && rows.length > 0
        ? await rateCardCol
            .find({ companyId, active: true }, { projection: { _id: 0, zoneId: 1, cityTier: 1 } })
            .toArray()
            .catch(() => [])
        : [];
    return (rows ?? []).map((row) => {
      const count = rateCards.filter(
        (rc) =>
          (rc.zoneId && String(rc.zoneId) === String(row.zoneId)) ||
          (!rc.zoneId && rc.cityTier && String(rc.cityTier) === String(row.tier)),
      ).length;
      return this.zoneDto(row, count);
    });
  }

  async getZone(user: AuthUser, id: string, requestedCompanyId?: string) {
    const companyId = this.resolveAdminCompanyId(user, requestedCompanyId);
    const doc: any = await this.zones.findOne({ companyId, ...this.refQuery(id) }).lean();
    if (!doc) throw new NotFoundException('Ride zone not found');
    return this.zoneDto(doc);
  }

  async createZone(user: AuthUser, dto: RideZoneUpsertDto, requestedCompanyId?: string) {
    const companyId = this.resolveAdminCompanyId(user, requestedCompanyId);
    const name = String(dto.name ?? '').trim();
    const city = String(dto.city ?? '').trim();
    if (name.length < 2) throw new BadRequestException('name is required (min 2 characters)');
    if (name.length > 120) throw new BadRequestException('name must be 120 characters or fewer');
    if (city.length < 2) throw new BadRequestException('city is required (min 2 characters)');
    if (city.length > 80) throw new BadRequestException('city must be 80 characters or fewer');
    if (dto.tier === undefined || dto.tier === null) throw new BadRequestException('tier is required');
    const tier = normalizeRideZoneTier(dto.tier);
    if (dto.pincodes === undefined || dto.pincodes === null) {
      throw new BadRequestException('pincodes must contain at least one valid 6-digit Indian PIN');
    }
    const pincodes = normalizeRideZonePincodes(dto.pincodes);
    const polygon = normalizeRideZonePolygon(dto.polygonGeoJson);
    const maxRoadKm = normalizeRideZoneMaxRoadKm(dto.maxRoadKm);
    const enabledVehicleClasses = normalizeRideZoneClasses(dto.enabledVehicleClasses);
    const paymentMethods = normalizeRideZonePaymentMethods(dto.paymentMethods);
    const serviceHours = normalizeRideZoneSchedule(dto.serviceHours, 'serviceHours');
    const supportCoverageWindow = normalizeRideZoneSchedule(dto.supportCoverageWindow, 'supportCoverageWindow');
    const fallbackDistanceAllowed = dto.fallbackDistanceAllowed === true;
    const permitFlags = normalizeRideZonePermitFlags(dto.permitFlags);
    const launchConfig =
      dto.launchConfig !== undefined && dto.launchConfig !== null
        ? normalizeRideZoneLaunchConfig(dto.launchConfig)
        : undefined;
    const cancellationPolicy = normalizeRideZoneCancellationPolicy(dto.cancellationPolicy);
    const commissionRuleRef = normalizeRideZoneCommissionRuleRef(dto.commissionRuleRef);
    const minimumSupply = normalizeRideZoneSupplyThresholds(dto.minimumSupply);
    const active = dto.active !== false;
    const candidate = { pincodes, polygonGeoJson: polygon?.polygonGeoJson, bbox: polygon?.bbox };
    if (active) await this.assertNoActiveZoneOverlap(companyId, candidate);

    const doc: any = await this.zones.create({
      zoneId: this.newId(),
      companyId,
      name,
      city,
      tier,
      pincodes,
      ...(polygon ? { polygonGeoJson: polygon.polygonGeoJson, bbox: polygon.bbox } : {}),
      maxRoadKm,
      enabledVehicleClasses,
      paymentMethods,
      serviceHours,
      supportCoverageWindow,
      fallbackDistanceAllowed,
      permitFlags,
      ...(launchConfig ? { launchConfig } : {}),
      cancellationPolicy,
      commissionRuleRef,
      minimumSupply,
      active,
      createdBy: user.sub,
    });
    const out = this.zoneDto(doc);
    await this.audit.write({
      companyId,
      actorId: user.sub,
      action: 'rides.zone.create',
      entity: 'rides.zone',
      entityId: out.zoneId,
      after: this.auditSummary(out),
    });
    return out;
  }

  async updateZone(
    user: AuthUser,
    id: string,
    dto: RideZoneUpsertDto,
    requestedCompanyId?: string,
  ) {
    const companyId = this.resolveAdminCompanyId(user, requestedCompanyId);
    const doc: any = await this.zones.findOne({ companyId, ...this.refQuery(id) });
    if (!doc) throw new NotFoundException('Ride zone not found');
    const before = this.zoneDto(doc);

    if (dto.name !== undefined) {
      const name = String(dto.name).trim();
      if (name.length < 2 || name.length > 120) throw new BadRequestException('name must be 2-120 characters');
      doc.name = name;
    }
    if (dto.city !== undefined) {
      const city = String(dto.city).trim();
      if (city.length < 2 || city.length > 80) throw new BadRequestException('city must be 2-80 characters');
      doc.city = city;
    }
    if (dto.tier !== undefined) doc.tier = normalizeRideZoneTier(dto.tier);
    if (dto.pincodes !== undefined) doc.pincodes = normalizeRideZonePincodes(dto.pincodes);
    if (dto.polygonGeoJson !== undefined) {
      const polygon = normalizeRideZonePolygon(dto.polygonGeoJson);
      if (polygon) {
        doc.polygonGeoJson = polygon.polygonGeoJson;
        doc.bbox = polygon.bbox;
      } else {
        doc.polygonGeoJson = undefined;
        doc.bbox = undefined;
      }
    }
    if (dto.maxRoadKm !== undefined) doc.maxRoadKm = normalizeRideZoneMaxRoadKm(dto.maxRoadKm);
    if (dto.enabledVehicleClasses !== undefined) {
      doc.enabledVehicleClasses = normalizeRideZoneClasses(dto.enabledVehicleClasses);
    }
    if (dto.paymentMethods !== undefined) doc.paymentMethods = normalizeRideZonePaymentMethods(dto.paymentMethods);
    if (dto.serviceHours !== undefined) doc.serviceHours = normalizeRideZoneSchedule(dto.serviceHours, 'serviceHours');
    if (dto.supportCoverageWindow !== undefined) {
      doc.supportCoverageWindow = normalizeRideZoneSchedule(dto.supportCoverageWindow, 'supportCoverageWindow');
    }
    if (dto.fallbackDistanceAllowed !== undefined) doc.fallbackDistanceAllowed = Boolean(dto.fallbackDistanceAllowed);
    if (dto.permitFlags !== undefined) doc.permitFlags = normalizeRideZonePermitFlags(dto.permitFlags);
    if (dto.launchConfig !== undefined) {
      doc.launchConfig = normalizeRideZoneLaunchConfig(dto.launchConfig);
    }
    if (dto.cancellationPolicy !== undefined) {
      doc.cancellationPolicy = normalizeRideZoneCancellationPolicy(dto.cancellationPolicy);
    }
    if (dto.commissionRuleRef !== undefined) {
      doc.commissionRuleRef = normalizeRideZoneCommissionRuleRef(dto.commissionRuleRef);
    }
    if (dto.minimumSupply !== undefined) doc.minimumSupply = normalizeRideZoneSupplyThresholds(dto.minimumSupply);
    if (dto.active !== undefined) doc.active = Boolean(dto.active);

    const activating = Boolean(doc.active) && !before.active;
    const pausing = !doc.active && Boolean(before.active);
    if (activating) {
      doc.activationVersion = Math.max(0, Number(doc.activationVersion ?? 0)) + 1;
    } else if (pausing) {
      doc.lastDeactivatedAt = new Date();
    }

    if (doc.active) {
      await this.assertNoActiveZoneOverlap(
        companyId,
        { zoneId: doc.zoneId, pincodes: doc.pincodes, polygonGeoJson: doc.polygonGeoJson, bbox: doc.bbox },
        { _id: doc._id, zoneId: doc.zoneId },
      );
    }
    doc.updatedBy = user.sub;
    await doc.save();
    const out = this.zoneDto(doc);
    await this.audit.write({
      companyId,
      actorId: user.sub,
      action: 'rides.zone.update',
      entity: 'rides.zone',
      entityId: out.zoneId,
      before: this.auditSummary(before),
      after: this.auditSummary(out),
    });
    const shouldNotifyActivation = activating && (dto.notifyUsers !== false);
    const shouldNotifyPause = pausing && (dto.notifyPause !== false);
    if ((shouldNotifyActivation || shouldNotifyPause) && Array.isArray(out.pincodes) && out.pincodes.length > 0) {
      const nextVersion = Math.max(1, Number(doc.activationVersion ?? 1));
      const event = shouldNotifyPause
        ? 'zone.paused'
        : nextVersion > 1
          ? 'zone.back_online'
          : 'zone.live';
      void this.notifyDemandVotersForPins(companyId, out.name || out.zoneId, out.pincodes, {
        zoneId: out.zoneId,
        activationVersion: nextVersion,
        forceNotify: Boolean(dto.forceNotify),
        event,
        bbox: doc.bbox ?? null,
        actorId: user.sub,
      });
    }
    return out;
  }

  /**
   * Resolve active zone coverage for a trip (pickup + drop) with explicit
   * failure reason codes (PICKUP_OUTSIDE_ZONE / DROP_OUTSIDE_ZONE /
   * DIFFERENT_ZONES). Used by serviceability + quote services.
   */
  async resolveZoneForTrip(
    pickup: { pincode?: string; lat: number; lng: number },
    drop: { pincode?: string; lat: number; lng: number },
    options: { companyId?: string } = {},
  ): Promise<RideZoneResolution<any>> {
    const filter: Record<string, any> = { active: true };
    if (options.companyId && String(options.companyId).trim()) filter.companyId = String(options.companyId).trim();
    const zones: any[] = await this.zones.find(filter).lean();
    return resolveRideZoneForLocations(zones ?? [], pickup, drop);
  }

  /** Resolve the active zone covering both pickup and drop (same zone), or null. */
  async findZoneForTrip(
    pickup: { pincode?: string; lat: number; lng: number },
    drop: { pincode?: string; lat: number; lng: number },
    options: { companyId?: string } = {},
  ): Promise<any | null> {
    const resolved = await this.resolveZoneForTrip(pickup, drop, options);
    return resolved.ok ? resolved.zone : null;
  }

  /** Pincode -> active zone resolver (for admin/prechecks; polygon rules apply via zoneCoversLocation). */
  async resolveZoneByPincode(
    pincode: string,
    options: { companyId?: string } = {},
  ): Promise<any | null> {
    const pin = String(pincode ?? '').trim();
    if (!PIN_RE.test(pin)) throw new BadRequestException('pincode must be a valid 6-digit Indian PIN');
    const filter: Record<string, any> = { active: true, pincodes: pin };
    if (options.companyId && String(options.companyId).trim()) filter.companyId = String(options.companyId).trim();
    const rows: any[] = await this.zones.find(filter).sort({ zoneId: 1 }).limit(1).lean();
    return rows?.[0] ?? null;
  }

  /**
   * Bulk add or remove serviceable pincodes on a zone (with dry-run preview).
   * - Conflict policy (`onConflict`): `'skip'` (default partial commit) or `'block'`.
   * - Valid 6-digit PINs are never dropped for missing centroids.
   * - `remove` mode never cancels active rides; blocks leaving 0 PINs unless `allowEmpty: true`.
   */
  async bulkUpdatePincodes(
    user: AuthUser,
    id: string,
    body: {
      pincodes?: string[] | string;
      mode?: 'add' | 'remove';
      dryRun?: boolean;
      onConflict?: 'skip' | 'block';
      allowEmpty?: boolean;
    },
    requestedCompanyId?: string,
  ) {
    const companyId = this.resolveAdminCompanyId(user, requestedCompanyId);
    const doc: any = await this.zones.findOne({ companyId, ...this.refQuery(id) });
    if (!doc) throw new NotFoundException('Ride zone not found');

    const mode: 'add' | 'remove' = body?.mode === 'remove' ? 'remove' : 'add';
    const dryRun = body?.dryRun === true;
    const onConflict: 'skip' | 'block' = body?.onConflict === 'block' ? 'block' : 'skip';
    const allowEmpty = body?.allowEmpty === true;

    const rawTokens = Array.isArray(body?.pincodes)
      ? body.pincodes.flatMap((v) => String(v ?? '').split(/[\s,;]+/))
      : String(body?.pincodes ?? '').split(/[\s,;]+/);
    const uniqueTokens = [...new Set(rawTokens.map((t) => t.trim()).filter(Boolean))];
    if (uniqueTokens.length === 0) {
      throw new BadRequestException('pincodes must contain at least one pincode');
    }

    const validPins: string[] = [];
    const invalid: string[] = [];
    for (const token of uniqueTokens) {
      if (PIN_RE.test(token)) validPins.push(token);
      else invalid.push(token);
    }

    const existingSet = new Set<string>(Array.isArray(doc.pincodes) ? doc.pincodes.map(String) : []);
    const added: string[] = [];
    const removed: string[] = [];
    const alreadyPresent: string[] = [];
    const notPresent: string[] = [];
    const conflicts: Array<{ pincode: string; zoneId: string; zoneName: string }> = [];

    if (mode === 'add') {
      const candidates = validPins.filter((pin) => {
        if (existingSet.has(pin)) {
          alreadyPresent.push(pin);
          return false;
        }
        return true;
      });

      const conflictByPin = new Map<string, { zoneId: string; zoneName: string }>();
      if (doc.active && candidates.length > 0) {
        const otherZones: any[] = await this.zones
          .find({ companyId, active: true })
          .select('zoneId name pincodes')
          .lean();
        for (const other of otherZones ?? []) {
          if (String(other._id) === String(doc._id) || String(other.zoneId) === String(doc.zoneId)) continue;
          for (const pin of other.pincodes ?? []) {
            if (candidates.includes(pin) && !conflictByPin.has(pin)) {
              conflictByPin.set(pin, {
                zoneId: String(other.zoneId),
                zoneName: String(other.name || other.zoneId),
              });
            }
          }
        }
      }

      for (const pin of candidates) {
        const hit = conflictByPin.get(pin);
        if (hit) {
          conflicts.push({ pincode: pin, zoneId: hit.zoneId, zoneName: hit.zoneName });
        } else {
          added.push(pin);
        }
      }

      if (!dryRun && onConflict === 'block' && conflicts.length > 0) {
        throw new BadRequestException(
          `Zone overlap conflict on ${conflicts.length} pincode(s): ${conflicts.slice(0, 5).map((c) => `${c.pincode} (${c.zoneName})`).join(', ')}`,
        );
      }

      if (!dryRun && added.length > 0) {
        const nextPins = [...existingSet, ...added].sort();
        doc.pincodes = nextPins;
        doc.updatedBy = user.sub;
        await doc.save();
        await this.audit.write({
          companyId,
          actorId: user.sub,
          action: 'rides.zone.pincodes_bulk_updated',
          entity: 'rides.zone',
          entityId: doc.zoneId,
          after: { mode, added: added.length, conflicts: conflicts.length, invalid: invalid.length, total: nextPins.length },
        });
        if (doc.active && added.length > 0) {
          void this.notifyDemandVotersForPins(companyId, String(doc.name || doc.zoneId), added);
        }
      }

      return {
        zoneId: String(doc.zoneId),
        zoneName: String(doc.name || doc.zoneId),
        mode,
        dryRun,
        onConflict,
        added,
        removed,
        alreadyPresent,
        notPresent,
        invalid,
        conflicts,
        missingCentroid: [],
        warning: null,
        totalPincodes: dryRun ? existingSet.size + added.length : (doc.pincodes?.length ?? 0),
      };
    }

    // mode === 'remove': blocks new bookings only; never affects active rides.
    for (const pin of validPins) {
      if (existingSet.has(pin)) removed.push(pin);
      else notPresent.push(pin);
    }
    const removeSet = new Set(removed);
    const nextPins = [...existingSet].filter((pin) => !removeSet.has(pin)).sort();
    const warning = nextPins.length === 0 ? 'ZONE_EMPTY' : null;

    if (!dryRun && warning === 'ZONE_EMPTY' && !allowEmpty) {
      throw new BadRequestException(
        'Cannot leave zone with 0 pincodes. Pass allowEmpty=true or deactivate the zone instead.',
      );
    }

    if (!dryRun && removed.length > 0) {
      doc.pincodes = nextPins;
      doc.updatedBy = user.sub;
      await doc.save();
      await this.audit.write({
        companyId,
        actorId: user.sub,
        action: 'rides.zone.pincodes_bulk_updated',
        entity: 'rides.zone',
        entityId: doc.zoneId,
        after: { mode, removed: removed.length, invalid: invalid.length, total: nextPins.length },
      });
    }

    return {
      zoneId: String(doc.zoneId),
      zoneName: String(doc.name || doc.zoneId),
      mode,
      dryRun,
      onConflict,
      added,
      removed,
      alreadyPresent,
      notPresent,
      invalid,
      conflicts,
      missingCentroid: [],
      warning,
      totalPincodes: nextPins.length,
    };
  }
}
