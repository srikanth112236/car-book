import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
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
  ) {}

  private companyId(user: AuthUser): string {
    const id = String(user?.companyId || '').trim();
    if (!id) throw new ForbiddenException('No company scope');
    return id;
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

  private zoneDto(doc: any) {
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

  async listZones(user: AuthUser, query: RideZoneListQuery = {}) {
    const companyId = this.companyId(user);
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
    return (rows ?? []).map((row) => this.zoneDto(row));
  }

  async getZone(user: AuthUser, id: string) {
    const companyId = this.companyId(user);
    const doc: any = await this.zones.findOne({ companyId, ...this.refQuery(id) }).lean();
    if (!doc) throw new NotFoundException('Ride zone not found');
    return this.zoneDto(doc);
  }

  async createZone(user: AuthUser, dto: RideZoneUpsertDto) {
    const companyId = this.companyId(user);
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

  async updateZone(user: AuthUser, id: string, dto: RideZoneUpsertDto) {
    const companyId = this.companyId(user);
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
  ) {
    const companyId = this.companyId(user);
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
