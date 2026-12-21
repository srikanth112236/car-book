import { InjectModel } from '@nestjs/mongoose';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { Model } from 'mongoose';
import { RedisService } from '../../redis/redis.service';
import { h3CellsForRadius } from '../../delivery/geo/geo.util';
import { Rider, type RiderDocument } from '../../delivery/riders/schemas/rider.schema';
import { RiderVehicle } from '../../delivery/riders/schemas/rider-vehicle.schema';
import {
  RiderDocumentRecord,
  type RiderDocumentRecordDocument,
} from '../../delivery/riders/schemas/rider-document.schema';
import { RiderSubscription } from '../../delivery/riders/schemas/rider-subscription.schema';
import { RiderComplianceState } from '../compliance/schemas/rider-compliance-state.schema';
import { findManyLean, findOneLean } from '../rides/ride-store.utils';
import { haversineKm } from '../zones/ride-zone.rules';
import {
  RIDES_PRESENCE_KEYS,
  RIDE_PRESENCE_PROJECTION_VERSION,
  buildRideEligibilityProjectionFromRows,
  mergeRidePresencePatch,
  normalizeRidePresenceSnapshot,
  resolveRidesPresencePolicy,
  type RideEligibilityProjection,
  type RidePresenceCandidate,
  type RidePresenceSnapshot,
} from './rides-presence.rules';

export interface RidesPresenceSyncOptions {
  env?: NodeJS.ProcessEnv;
  base?: RidePresenceSnapshot | null;
}

export interface RidesPresenceLocationOptions {
  env?: NodeJS.ProcessEnv;
  ttlSec?: number;
}

/**
 * Local Rides Phase 8.1 Redis GEO/H3 presence hot path + cached eligibility
 * projection.
 *
 * Redis is a short-TTL hot cache, never the source of financial/ride truth:
 * - `/rider/location` accepted pings update the rider presence snapshot, the
 *   company GEO set and r9 H3 bucket set in Redis; sampled persistence keeps
 *   Mongo availability/history/job mirrors fresh.
 * - Dispatch queries H3 candidate buckets + cached projections from Redis
 *   instead of loading rider/vehicle/document/subscription/compliance DB rows
 *   per candidate. On a cold/missing cache or Redis outage callers fall back
 *   to the existing Mongo H3 query path.
 * - If Redis is not ready every method is a no-op/null and callers keep the
 *   original DB-authoritative behavior.
 */
@Injectable()
export class RidesPresenceService {
  private readonly logger = new Logger(RidesPresenceService.name);
  private warned = false;

  constructor(
    @Optional() private readonly redis?: RedisService,
    @Optional() @InjectModel(Rider.name) private readonly riders?: Model<RiderDocument>,
    @Optional() @InjectModel(RiderVehicle.name) private readonly vehicles?: Model<any>,
    @Optional()
    @InjectModel(RiderDocumentRecord.name)
    private readonly documents?: Model<RiderDocumentRecordDocument>,
    @Optional()
    @InjectModel(RiderSubscription.name)
    private readonly subscriptions?: Model<any>,
    @Optional()
    @InjectModel(RiderComplianceState.name)
    private readonly compliance?: Model<any>,
  ) {}

  private getClient(): any | null {
    try {
      return this.redis?.getClient?.() ?? null;
    } catch {
      return null;
    }
  }

  private warnOnce(action: string, error: any): void {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(
      `rides presence hot path ${action} failed (falling back): ${error?.message || error}`,
    );
  }

  isReady(): boolean {
    return this.getClient() !== null;
  }

  async getPresence(companyId: string, riderId: string): Promise<RidePresenceSnapshot | null> {
    const client = this.getClient();
    if (!client) return null;
    try {
      const raw = await client.get(RIDES_PRESENCE_KEYS.rider(companyId, riderId));
      if (!raw) return null;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const snapshot = normalizeRidePresenceSnapshot(parsed);
      if (!snapshot) return null;
      if (
        String(snapshot.companyId) !== String(companyId) ||
        String(snapshot.riderId) !== String(riderId)
      ) {
        return null;
      }
      return snapshot;
    } catch (error: any) {
      this.warnOnce('read', error);
      return null;
    }
  }

  /**
   * Persist a presence snapshot to Redis and update GEO/H3 membership.
   * Pass `previous` when the caller already holds the prior snapshot so old H3
   * bucket membership can be removed without an extra read.
   */
  async savePresence(
    snapshot: RidePresenceSnapshot,
    options: { previous?: RidePresenceSnapshot | null; env?: NodeJS.ProcessEnv } = {},
  ): Promise<boolean> {
    const client = this.getClient();
    if (!client) return false;
    const normalized = normalizeRidePresenceSnapshot(snapshot);
    if (!normalized) return false;
    const policy = resolveRidesPresencePolicy(options.env ?? process.env);
    const ttl = policy.presenceTtlSec;
    const companyId = String(normalized.companyId);
    const riderId = String(normalized.riderId);
    try {
      await client.set(
        RIDES_PRESENCE_KEYS.rider(companyId, riderId),
        JSON.stringify(normalized),
        'EX',
        ttl,
      );
      const lat = Number(normalized.lat);
      const lng = Number(normalized.lng);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180
      ) {
        await client.geoadd(RIDES_PRESENCE_KEYS.geo(companyId), lng, lat, riderId);
        if (typeof client.expire === 'function') {
          await client.expire(RIDES_PRESENCE_KEYS.geo(companyId), ttl);
        }
      }
      const previousH3 = options.previous?.h3r9 ? String(options.previous.h3r9) : undefined;
      const nextH3 = normalized.h3r9 ? String(normalized.h3r9) : undefined;
      if (previousH3 && previousH3 !== nextH3) {
        await client.srem(RIDES_PRESENCE_KEYS.h3(companyId, previousH3), riderId);
      }
      if (nextH3) {
        await client.sadd(RIDES_PRESENCE_KEYS.h3(companyId, nextH3), riderId);
        if (typeof client.expire === 'function') {
          await client.expire(RIDES_PRESENCE_KEYS.h3(companyId, nextH3), ttl);
        }
      }
      return true;
    } catch (error: any) {
      this.warnOnce('write', error);
      return false;
    }
  }

  /**
   * Merge a shift/availability change into the hot snapshot. Offline removes
   * the rider from GEO/H3 buckets immediately; `null` patch fields clear
   * optional values (for example activeJobId on availability release).
   */
  async syncAvailability(
    companyId: string,
    riderId: string,
    patch: Record<string, any>,
    options: RidesPresenceSyncOptions = {},
  ): Promise<boolean> {
    const client = this.getClient();
    if (!client) return false;
    const nextStatus = patch?.status !== undefined ? String(patch.status).toUpperCase() : undefined;
    if (patch?.remove === true || nextStatus === 'OFFLINE') {
      return this.removePresence(companyId, riderId, options.env);
    }
    const existing =
      options.base !== undefined ? options.base : await this.getPresence(companyId, riderId);
    const merged = mergeRidePresencePatch(existing, companyId, riderId, {
      ...patch,
      riderExists: patch?.riderExists ?? existing?.riderExists ?? true,
    });
    return this.savePresence(merged, { previous: existing, env: options.env });
  }

  async removePresence(
    companyId: string,
    riderId: string,
    _env?: NodeJS.ProcessEnv,
  ): Promise<boolean> {
    const client = this.getClient();
    if (!client) return false;
    try {
      const existing = await this.getPresence(companyId, riderId);
      await client.del(RIDES_PRESENCE_KEYS.rider(companyId, riderId));
      await client.del(RIDES_PRESENCE_KEYS.eligibility(companyId, riderId));
      await client.zrem(RIDES_PRESENCE_KEYS.geo(companyId), riderId);
      if (existing?.h3r9) {
        await client.srem(RIDES_PRESENCE_KEYS.h3(companyId, String(existing.h3r9)), riderId);
      }
      return true;
    } catch (error: any) {
      this.warnOnce('remove', error);
      return false;
    }
  }

  /**
   * Find fresh online/idle presence candidates in H3 r9 cells around pickup.
   * Returns null when Redis is unavailable so callers can fall back to Mongo.
   * An empty array means Redis had no matching presence rows (cold cache or
   * genuinely no supply); callers may still fall back to Mongo for cold start.
   */
  async getCandidates(
    companyId: string,
    pickup: { lat: number; lng: number },
    radiusKm: number,
    now: Date,
    options: { heartbeatMaxAgeSec: number; limit?: number; env?: NodeJS.ProcessEnv } = {
      heartbeatMaxAgeSec: 45,
    },
  ): Promise<RidePresenceCandidate[] | null> {
    const client = this.getClient();
    if (!client) return null;
    const lat = Number(pickup?.lat);
    const lng = Number(pickup?.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return [];
    }
    const radius = Number(radiusKm);
    if (!Number.isFinite(radius) || radius <= 0 || radius > 50) return [];
    try {
      const cells = h3CellsForRadius(lat, lng, radius, 9);
      const riderIds = new Set<string>();
      for (const cell of cells) {
        const members = await client.smembers(RIDES_PRESENCE_KEYS.h3(companyId, cell));
        for (const member of Array.isArray(members) ? members : []) {
          const id = String(member || '').trim();
          if (id) riderIds.add(id);
        }
      }
      if (riderIds.size === 0) return [];
      const maxAgeMs = Math.max(0, Number(options.heartbeatMaxAgeSec) || 0) * 1000;
      const limit = Math.min(500, Math.max(1, Math.trunc(Number(options.limit ?? 500) || 500)));
      const ids = [...riderIds].sort().slice(0, limit);
      const nowMs = now instanceof Date && Number.isFinite(now.getTime()) ? now.getTime() : Date.now();
      const results: RidePresenceCandidate[] = [];
      for (const riderId of ids) {
        const presence = await this.getPresence(companyId, riderId);
        if (!presence || presence.riderExists === false) continue;
        const status = String(presence.status || '').toUpperCase();
        if (status !== 'ONLINE' && status !== 'IDLE') continue;
        if (presence.acceptingJobs !== true) continue;
        if (presence.stale === true) continue;
        const heartbeatRaw = presence.lastHeartbeatAt
          ? new Date(String(presence.lastHeartbeatAt))
          : null;
        if (!heartbeatRaw || !Number.isFinite(heartbeatRaw.getTime())) continue;
        const heartbeatAgeMs = nowMs - heartbeatRaw.getTime();
        if (heartbeatAgeMs > maxAgeMs) continue;
        const pLat = Number(presence.lat);
        const pLng = Number(presence.lng);
        if (
          !Number.isFinite(pLat) ||
          !Number.isFinite(pLng) ||
          pLat < -90 ||
          pLat > 90 ||
          pLng < -180 ||
          pLng > 180
        ) {
          continue;
        }
        const distanceKm =
          Math.round(haversineKm({ lat: pLat, lng: pLng }, { lat, lng }) * 100) / 100;
        const projection = await this.getEligibilityProjection(companyId, riderId);
        results.push({ presence, projection, distanceKm });
      }
      return results;
    } catch (error: any) {
      this.warnOnce('candidate search', error);
      return null;
    }
  }

  async getEligibilityProjection(
    companyId: string,
    riderId: string,
  ): Promise<RideEligibilityProjection | null> {
    const client = this.getClient();
    if (!client) return null;
    try {
      const raw = await client.get(RIDES_PRESENCE_KEYS.eligibility(companyId, riderId));
      if (!raw) return null;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        parsed.version !== RIDE_PRESENCE_PROJECTION_VERSION ||
        String(parsed.companyId) !== String(companyId) ||
        String(parsed.riderId) !== String(riderId) ||
        !parsed.candidate ||
        typeof parsed.candidate !== 'object'
      ) {
        return null;
      }
      return parsed as RideEligibilityProjection;
    } catch {
      return null;
    }
  }

  async saveEligibilityProjection(
    projection: RideEligibilityProjection,
    options: { env?: NodeJS.ProcessEnv; ttlSec?: number } = {},
  ): Promise<boolean> {
    const client = this.getClient();
    if (!client) return false;
    const policy = resolveRidesPresencePolicy(options.env ?? process.env);
    const ttl = options.ttlSec ?? policy.projectionTtlSec;
    try {
      await client.set(
        RIDES_PRESENCE_KEYS.eligibility(projection.companyId, projection.riderId),
        JSON.stringify(projection),
        'EX',
        ttl,
      );
      return true;
    } catch (error: any) {
      this.warnOnce('projection write', error);
      return false;
    }
  }

  /** Build the static eligibility projection from DB rows (cache miss/refresh only). */
  async buildEligibilityProjection(
    companyId: string,
    riderId: string,
    options: { now?: Date } = {},
  ): Promise<RideEligibilityProjection | null> {
    if (!this.riders) return null;
    const rider = await findOneLean(this.riders, { companyId, riderId });
    if (!rider) return null;
    const [vehicleRows, documentRows, subscription, complianceRow] = await Promise.all([
      this.vehicles ? findManyLean(this.vehicles, { companyId, riderId }) : Promise.resolve([]),
      this.documents ? findManyLean(this.documents, { companyId, riderId }) : Promise.resolve(undefined),
      this.subscriptions
        ? findOneLean(this.subscriptions, { companyId, riderId })
        : Promise.resolve(null),
      this.compliance ? findOneLean(this.compliance, { companyId, riderId }) : Promise.resolve(null),
    ]);
    return buildRideEligibilityProjectionFromRows({
      companyId,
      riderId,
      rider,
      vehicleRows: Array.isArray(vehicleRows) ? vehicleRows : [],
      documentRows: Array.isArray(documentRows) ? documentRows : undefined,
      subscription,
      complianceRow,
      now: options.now,
    });
  }

  async ensureEligibilityProjection(
    companyId: string,
    riderId: string,
    options: { env?: NodeJS.ProcessEnv; now?: Date } = {},
  ): Promise<RideEligibilityProjection | null> {
    const cached = await this.getEligibilityProjection(companyId, riderId);
    if (cached) return cached;
    const built = await this.buildEligibilityProjection(companyId, riderId, options);
    if (!built) return null;
    await this.saveEligibilityProjection(built, { env: options.env }).catch(() => false);
    return built;
  }

  async refreshEligibilityProjection(
    companyId: string,
    riderId: string,
    options: { env?: NodeJS.ProcessEnv; now?: Date } = {},
  ): Promise<RideEligibilityProjection | null> {
    const client = this.getClient();
    if (!client) return null;
    const built = await this.buildEligibilityProjection(companyId, riderId, options);
    if (!built) {
      try {
        await client.del(RIDES_PRESENCE_KEYS.eligibility(companyId, riderId));
      } catch {
        /* cache delete is best-effort */
      }
      return null;
    }
    await this.saveEligibilityProjection(built, { env: options.env }).catch(() => false);
    return built;
  }
}
