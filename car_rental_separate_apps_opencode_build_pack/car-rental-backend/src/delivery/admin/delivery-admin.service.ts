import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AuditLogService } from '../../common/audit/audit-log.service';
import {
  AdminListQueryDto,
  DeliveryPricingRuleUpsertDto,
  DeliverySlotCreateDto,
  ServiceZoneCreateDto,
  ServiceZoneUpdateDto,
} from '../contracts/admin.dto';
import { DELIVERY_VEHICLE_CLASSES, type DeliveryVehicleClass } from '../contracts/common.dto';
import { ServiceZone, ServiceZoneDocument } from './schemas/service-zone.schema';
import { DeliveryPricingRule, DeliveryPricingRuleDocument } from './schemas/delivery-pricing-rule.schema';
import { DeliverySlot, DeliverySlotDocument } from './schemas/delivery-slot.schema';
import {
  assertValidCalendarDate,
  assertValidTimeRange,
  computeSlotCutoffAt,
  isValidObjectIdLike,
  normalizeHHmm,
  normalizeZonePincodes,
  normalizeZonePolygon,
  timeRangesOverlap,
  zonesOverlap,
} from './zone-geometry';

const VEHICLE_CLASS_SET = new Set<string>(DELIVERY_VEHICLE_CLASSES);
const DEFAULT_LAUNCH_CLASSES: DeliveryVehicleClass[] = ['2W', '3W'];
const CANCELLATION_STAGES = ['before_assign', 'after_assign_before_pickup', 'after_pickup'] as const;
const CANCELLATION_FEE_TYPES = ['none', 'flat', 'percent_base', 'not_allowed'] as const;
const HHMM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Delivery admin configuration CRUD (Chunk 2.1):
 * service zones, pricing rules and slot capacity rows. All records are
 * tenant-scoped by `AuthUser.companyId`, validated strictly, audited, and never
 * expose another tenant's rows.
 */
@Injectable()
export class DeliveryAdminService {
  constructor(
    @InjectModel(ServiceZone.name) private readonly zones: Model<ServiceZoneDocument>,
    @InjectModel(DeliveryPricingRule.name) private readonly pricingRules: Model<DeliveryPricingRuleDocument>,
    @InjectModel(DeliverySlot.name) private readonly slots: Model<DeliverySlotDocument>,
    private readonly audit: AuditLogService,
  ) {}

  // ---- helpers -------------------------------------------------------------

  private companyId(user: AuthUser): string {
    const id = String(user?.companyId || '').trim();
    if (!id) throw new ForbiddenException('No company scope');
    return id;
  }

  private newId(prefix: string): string {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  private refQuery(id: string, businessField: string): Record<string, any> {
    const ref = String(id || '').trim();
    const or: Record<string, any>[] = [{ [businessField]: ref }];
    if (isValidObjectIdLike(ref)) or.push({ _id: ref });
    return { $or: or };
  }

  private normalizeVehicleClasses(
    input: DeliveryVehicleClass[] | string[] | undefined,
    fallback: string[] = DEFAULT_LAUNCH_CLASSES,
  ): string[] {
    if (input === undefined) return [...fallback];
    if (!Array.isArray(input)) throw new BadRequestException('vehicleClasses must be an array');
    const out = new Set<string>();
    for (const raw of input) {
      const value = String(raw ?? '').trim().toUpperCase();
      if (!VEHICLE_CLASS_SET.has(value)) {
        throw new BadRequestException(`Unknown vehicleClass '${raw}' (allowed: ${DELIVERY_VEHICLE_CLASSES.join(', ')})`);
      }
      out.add(value);
    }
    if (out.size === 0) throw new BadRequestException('vehicleClasses must contain at least one vehicle class');
    return [...out];
  }

  private normalizeMaxRoadKm(value: unknown): number {
    if (value === undefined || value === null || value === '') return 40;
    const km = Number(value);
    if (!Number.isFinite(km) || km <= 0 || km > 40) {
      throw new BadRequestException('maxRoadKm must be between 1 and 40');
    }
    return km;
  }

  private normalizeSlabs(input: unknown, label: string): Array<{ upToKg: number; fee: number }> {
    if (input === undefined) return [];
    if (!Array.isArray(input)) throw new BadRequestException(`${label} must be an array`);
    const rows = input.map((raw: any, index: number) => {
      const upToKg = Number(raw?.upToKg);
      const fee = Number(raw?.fee ?? 0);
      if (!Number.isFinite(upToKg) || upToKg < 0 || upToKg > 2000) {
        throw new BadRequestException(`${label}[${index}].upToKg must be between 0 and 2000`);
      }
      if (!Number.isFinite(fee) || fee < 0 || fee > 1_000_000) {
        throw new BadRequestException(`${label}[${index}].fee must be between 0 and 1000000`);
      }
      return { upToKg: round2(upToKg), fee: round2(fee) };
    });
    rows.sort((a, b) => a.upToKg - b.upToKg);
    for (let i = 1; i < rows.length; i += 1) {
      if (rows[i].upToKg === rows[i - 1].upToKg) {
        throw new BadRequestException(`${label} has duplicate upToKg boundary ${rows[i].upToKg}`);
      }
    }
    return rows;
  }

  private normalizeCancellationRules(input: unknown): Array<{ stage: string; feeType: string; feeValue?: number }> {
    if (input === undefined) return [];
    if (!Array.isArray(input)) throw new BadRequestException('cancellationPolicy must be an array');
    const seen = new Set<string>();
    return input.map((raw: any, index: number) => {
      const stage = String(raw?.stage || '');
      const feeType = String(raw?.feeType || '');
      if (!(CANCELLATION_STAGES as readonly string[]).includes(stage)) {
        throw new BadRequestException(`cancellationPolicy[${index}].stage is invalid`);
      }
      if (!(CANCELLATION_FEE_TYPES as readonly string[]).includes(feeType)) {
        throw new BadRequestException(`cancellationPolicy[${index}].feeType is invalid`);
      }
      if (seen.has(stage)) throw new BadRequestException(`cancellationPolicy has duplicate stage '${stage}'`);
      seen.add(stage);
      let feeValue: number | undefined;
      if (raw?.feeValue !== undefined && raw?.feeValue !== null) {
        feeValue = Number(raw.feeValue);
        if (!Number.isFinite(feeValue) || feeValue < 0 || feeValue > 100_000) {
          throw new BadRequestException(`cancellationPolicy[${index}].feeValue must be between 0 and 100000`);
        }
        feeValue = round2(feeValue);
      }
      return { stage, feeType, ...(feeValue !== undefined ? { feeValue } : {}) };
    });
  }

  private normalizeActiveWindow(activeFrom?: string, activeTo?: string): { activeFrom?: Date; activeTo?: Date } {
    let from: Date | undefined;
    let to: Date | undefined;
    if (activeFrom !== undefined && activeFrom !== null && activeFrom !== '') {
      from = new Date(activeFrom);
      if (Number.isNaN(from.getTime())) throw new BadRequestException('activeFrom must be a valid ISO date');
    }
    if (activeTo !== undefined && activeTo !== null && activeTo !== '') {
      to = new Date(activeTo);
      if (Number.isNaN(to.getTime())) throw new BadRequestException('activeTo must be a valid ISO date');
    }
    if (from && to && to.getTime() <= from.getTime()) {
      throw new BadRequestException('activeTo must be after activeFrom');
    }
    return { activeFrom: from, activeTo: to };
  }

  private zoneDto(doc: any) {
    const src = typeof doc?.toObject === 'function' ? doc.toObject() : doc;
    return {
      zoneId: src.zoneId,
      companyId: src.companyId,
      name: src.name,
      city: src.city,
      pincodes: [...(src.pincodes ?? [])],
      ...(src.polygonGeoJson ? { polygonGeoJson: src.polygonGeoJson } : {}),
      maxRoadKm: Number(src.maxRoadKm ?? 40),
      vehicleClasses: [...(src.vehicleClasses ?? [])],
      cutoffTime: src.cutoffTime ?? '21:00',
      timezone: src.timezone ?? 'Asia/Kolkata',
      active: Boolean(src.active),
      allowApproximateDistance: Boolean(src.allowApproximateDistance),
      ...(src.createdAt ? { createdAt: src.createdAt } : {}),
      ...(src.updatedAt ? { updatedAt: src.updatedAt } : {}),
    };
  }

  private ruleDto(doc: any) {
    const src = typeof doc?.toObject === 'function' ? doc.toObject() : doc;
    return {
      ruleId: src.ruleId,
      companyId: src.companyId,
      zoneId: src.zoneId,
      vehicleClass: src.vehicleClass,
      baseFare: Number(src.baseFare ?? 0),
      perKm: Number(src.perKm ?? 0),
      minKm: Number(src.minKm ?? 1),
      weightSlabs: (src.weightSlabs ?? []).map((s: any) => ({ upToKg: Number(s.upToKg), fee: Number(s.fee) })),
      volumeSlabs: (src.volumeSlabs ?? []).map((s: any) => ({ upToKg: Number(s.upToKg), fee: Number(s.fee) })),
      loadingFee: Number(src.loadingFee ?? 0),
      helperFee: Number(src.helperFee ?? 0),
      waitingFeePerMin: Number(src.waitingFeePerMin ?? 0),
      fragileFee: Number(src.fragileFee ?? 0),
      coldChainFee: Number(src.coldChainFee ?? 0),
      nightFee: Number(src.nightFee ?? 0),
      taxPct: Number(src.taxPct ?? 0),
      cancellationPolicy: (src.cancellationPolicy ?? []).map((r: any) => ({
        stage: r.stage,
        feeType: r.feeType,
        ...(r.feeValue !== undefined ? { feeValue: Number(r.feeValue) } : {}),
      })),
      commissionPct: Number(src.commissionPct ?? 0),
      ...(src.activeFrom ? { activeFrom: new Date(src.activeFrom).toISOString() } : {}),
      ...(src.activeTo ? { activeTo: new Date(src.activeTo).toISOString() } : {}),
      active: Boolean(src.active),
      ...(src.createdAt ? { createdAt: src.createdAt } : {}),
      ...(src.updatedAt ? { updatedAt: src.updatedAt } : {}),
    };
  }

  private slotDto(doc: any) {
    const src = typeof doc?.toObject === 'function' ? doc.toObject() : doc;
    const vehicleClasses = [...(src.vehicleClasses ?? src.vehicleClassRules ?? [])];
    return {
      slotId: src.slotId,
      companyId: src.companyId,
      zoneId: src.zoneId,
      date: src.date,
      startTime: src.startTime,
      endTime: src.endTime,
      capacity: Number(src.capacity ?? 0),
      booked: Number(src.booked ?? 0),
      cutoffAt: src.cutoffAt ? new Date(src.cutoffAt).toISOString() : undefined,
      vehicleClasses,
      vehicleClassRules: vehicleClasses,
      ...(src.createdAt ? { createdAt: src.createdAt } : {}),
      ...(src.updatedAt ? { updatedAt: src.updatedAt } : {}),
    };
  }

  private auditSummary(kind: 'zone' | 'rule' | 'slot', dto: any) {
    if (kind === 'zone') {
      return { zoneId: dto.zoneId, name: dto.name, city: dto.city, pincodes: dto.pincodes?.length ?? 0, vehicleClasses: dto.vehicleClasses, active: dto.active };
    }
    if (kind === 'rule') {
      return { ruleId: dto.ruleId, zoneId: dto.zoneId, vehicleClass: dto.vehicleClass, baseFare: dto.baseFare, perKm: dto.perKm, active: dto.active };
    }
    return { slotId: dto.slotId, zoneId: dto.zoneId, date: dto.date, startTime: dto.startTime, endTime: dto.endTime, capacity: dto.capacity, booked: dto.booked };
  }

  // ---- service zones -------------------------------------------------------

  async listZones(user: AuthUser, query: AdminListQueryDto = {}) {
    const companyId = this.companyId(user);
    const filter: Record<string, any> = { companyId };
    if (query.status) {
      const status = String(query.status).trim().toLowerCase();
      if (['active', 'true', '1'].includes(status)) filter.active = true;
      else if (['inactive', 'false', '0'].includes(status)) filter.active = false;
    }
    if (query.q) {
      const safe = String(query.q).trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [{ name: { $regex: safe, $options: 'i' } }, { city: { $regex: safe, $options: 'i' } }, { zoneId: { $regex: safe, $options: 'i' } }];
    }
    if (query.from || query.to) {
      const range: Record<string, any> = {};
      if (query.from) range.$gte = new Date(query.from);
      if (query.to) range.$lte = new Date(query.to);
      filter.createdAt = range;
    }
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
    const rows = await this.zones.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
    return (rows ?? []).map((row: any) => this.zoneDto(row));
  }

  async getZone(user: AuthUser, id: string) {
    const companyId = this.companyId(user);
    const doc: any = await this.zones.findOne({ companyId, ...this.refQuery(id, 'zoneId') });
    if (!doc) throw new NotFoundException('Service zone not found');
    return this.zoneDto(doc);
  }

  private async assertNoZoneOverlap(companyId: string, candidate: any, exclude?: { _id?: any; zoneId?: string }) {
    const rows: any[] = await this.zones.find({ companyId, active: true }).select('zoneId pincodes polygonGeoJson bbox').lean();
    for (const row of rows ?? []) {
      if (exclude && (String(row._id) === String(exclude._id) || String(row.zoneId) === String(exclude.zoneId))) continue;
      const result = zonesOverlap(candidate, row);
      if (result.overlap) throw new BadRequestException(`Zone overlap: ${result.reason}`);
    }
  }

  async createZone(user: AuthUser, dto: ServiceZoneCreateDto) {
    const companyId = this.companyId(user);
    const name = String(dto.name ?? '').trim();
    const city = String(dto.city ?? '').trim();
    if (name.length < 2) throw new BadRequestException('name is required');
    if (city.length < 2) throw new BadRequestException('city is required');
    const pincodes = normalizeZonePincodes(dto.pincodes);
    const polygon = normalizeZonePolygon(dto.polygonGeoJson);
    const maxRoadKm = this.normalizeMaxRoadKm(dto.maxRoadKm);
    const vehicleClasses = this.normalizeVehicleClasses(dto.vehicleClasses);
    const cutoffTime = normalizeHHmm(dto.cutoffTime ?? '21:00', 'cutoffTime');
    const timezone = String(dto.timezone ?? 'Asia/Kolkata').trim() || 'Asia/Kolkata';
    if (timezone.length > 60) throw new BadRequestException('timezone is too long');
    const active = dto.active !== false;
    const candidate = { pincodes, polygonGeoJson: polygon?.polygonGeoJson, bbox: polygon?.bbox };
    if (active) await this.assertNoZoneOverlap(companyId, candidate);
    const doc: any = await this.zones.create({
      zoneId: this.newId('zone'),
      companyId,
      name,
      city,
      pincodes,
      ...(polygon ? { polygonGeoJson: polygon.polygonGeoJson, bbox: polygon.bbox } : {}),
      maxRoadKm,
      vehicleClasses,
      cutoffTime,
      timezone,
      active,
      allowApproximateDistance: dto.allowApproximateDistance === true,
      createdBy: user.sub,
    });
    const out = this.zoneDto(doc);
    await this.audit.write({
      companyId,
      actorId: user.sub,
      action: 'delivery.zone.create',
      entity: 'delivery.serviceZone',
      entityId: out.zoneId,
      after: this.auditSummary('zone', out),
    });
    return out;
  }

  async updateZone(user: AuthUser, id: string, dto: ServiceZoneUpdateDto) {
    const companyId = this.companyId(user);
    const doc: any = await this.zones.findOne({ companyId, ...this.refQuery(id, 'zoneId') });
    if (!doc) throw new NotFoundException('Service zone not found');
    const before = this.zoneDto(doc);
    if (dto.name !== undefined) {
      const name = String(dto.name).trim();
      if (name.length < 2) throw new BadRequestException('name is required');
      doc.name = name;
    }
    if (dto.city !== undefined) {
      const city = String(dto.city).trim();
      if (city.length < 2) throw new BadRequestException('city is required');
      doc.city = city;
    }
    if (dto.pincodes !== undefined) doc.pincodes = normalizeZonePincodes(dto.pincodes);
    if (dto.polygonGeoJson !== undefined) {
      const polygon = normalizeZonePolygon(dto.polygonGeoJson as any);
      if (polygon) {
        doc.polygonGeoJson = polygon.polygonGeoJson;
        doc.bbox = polygon.bbox;
      } else {
        doc.polygonGeoJson = undefined;
        doc.bbox = undefined;
      }
    }
    if (dto.maxRoadKm !== undefined) doc.maxRoadKm = this.normalizeMaxRoadKm(dto.maxRoadKm);
    if (dto.vehicleClasses !== undefined) doc.vehicleClasses = this.normalizeVehicleClasses(dto.vehicleClasses);
    if (dto.cutoffTime !== undefined) doc.cutoffTime = normalizeHHmm(dto.cutoffTime, 'cutoffTime');
    if (dto.timezone !== undefined) {
      const timezone = String(dto.timezone).trim();
      if (!timezone || timezone.length > 60) throw new BadRequestException('timezone must be 1-60 characters');
      doc.timezone = timezone;
    }
    if (dto.active !== undefined) doc.active = Boolean(dto.active);
    if (dto.allowApproximateDistance !== undefined) doc.allowApproximateDistance = Boolean(dto.allowApproximateDistance);

    if (doc.active) {
      await this.assertNoZoneOverlap(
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
      action: 'delivery.zone.update',
      entity: 'delivery.serviceZone',
      entityId: out.zoneId,
      before: this.auditSummary('zone', before),
      after: this.auditSummary('zone', out),
    });
    return out;
  }

  // ---- pricing rules -------------------------------------------------------

  private async findZoneRef(companyId: string, zoneRef: string): Promise<any> {
    const zone: any = await this.zones.findOne({ companyId, ...this.refQuery(zoneRef, 'zoneId') }).lean();
    if (!zone) throw new NotFoundException('Service zone not found');
    return zone;
  }

  private async assertNoRuleOverlap(
    companyId: string,
    candidate: { ruleId?: string; _id?: any; zoneId: string; vehicleClass: string; active: boolean; activeFrom?: Date; activeTo?: Date },
  ) {
    if (!candidate.active) return;
    const start = candidate.activeFrom ? candidate.activeFrom.getTime() : Number.NEGATIVE_INFINITY;
    const end = candidate.activeTo ? candidate.activeTo.getTime() : Number.POSITIVE_INFINITY;
    const rows: any[] = await this.pricingRules
      .find({ companyId, zoneId: candidate.zoneId, vehicleClass: candidate.vehicleClass, active: true })
      .select('ruleId activeFrom activeTo')
      .lean();
    for (const row of rows ?? []) {
      if (candidate.ruleId && String(row.ruleId) === String(candidate.ruleId)) continue;
      if (candidate._id && String(row._id) === String(candidate._id)) continue;
      const existingStart = row.activeFrom ? new Date(row.activeFrom).getTime() : Number.NEGATIVE_INFINITY;
      const existingEnd = row.activeTo ? new Date(row.activeTo).getTime() : Number.POSITIVE_INFINITY;
      if (start < existingEnd && existingStart < end) {
        throw new BadRequestException(`Pricing rule active window overlaps existing active rule ${row.ruleId}`);
      }
    }
  }

  private async normalizeRuleDto(companyId: string, dto: DeliveryPricingRuleUpsertDto, exclude?: { ruleId?: string; _id?: any }) {
    const zone = await this.findZoneRef(companyId, String(dto.zoneId || ''));
    const vehicleClass = String(dto.vehicleClass || '').trim().toUpperCase();
    if (!VEHICLE_CLASS_SET.has(vehicleClass)) throw new BadRequestException('Invalid vehicleClass');
    const baseFare = Number(dto.baseFare);
    const perKm = Number(dto.perKm);
    if (!Number.isFinite(baseFare) || baseFare < 0) throw new BadRequestException('baseFare must be >= 0');
    if (!Number.isFinite(perKm) || perKm < 0) throw new BadRequestException('perKm must be >= 0');
    const minKm = dto.minKm === undefined ? 1 : Number(dto.minKm);
    if (!Number.isFinite(minKm) || minKm < 0 || minKm > 40) throw new BadRequestException('minKm must be between 0 and 40');
    const feeField = (key: keyof DeliveryPricingRuleUpsertDto, max: number, fallback = 0) => {
      const raw = (dto as any)[key];
      if (raw === undefined || raw === null) return fallback;
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0 || value > max) {
        throw new BadRequestException(`${String(key)} must be between 0 and ${max}`);
      }
      return value;
    };
    const taxPct = feeField('taxPct', 100, 0);
    const commissionPct = feeField('commissionPct', 100, 0);
    const activeFromTo = this.normalizeActiveWindow(dto.activeFrom, dto.activeTo);
    const active = dto.active !== false;
    await this.assertNoRuleOverlap(companyId, {
      ruleId: exclude?.ruleId,
      _id: exclude?._id,
      zoneId: zone.zoneId,
      vehicleClass,
      active,
      ...activeFromTo,
    });
    return {
      zoneId: zone.zoneId,
      vehicleClass,
      baseFare: round2(baseFare),
      perKm: round2(perKm),
      minKm,
      weightSlabs: this.normalizeSlabs(dto.weightSlabs, 'weightSlabs'),
      volumeSlabs: this.normalizeSlabs(dto.volumeSlabs, 'volumeSlabs'),
      loadingFee: round2(feeField('loadingFee', 100_000)),
      helperFee: round2(feeField('helperFee', 100_000)),
      waitingFeePerMin: round2(feeField('waitingFeePerMin', 10_000)),
      fragileFee: round2(feeField('fragileFee', 100_000)),
      coldChainFee: round2(feeField('coldChainFee', 100_000)),
      nightFee: round2(feeField('nightFee', 100_000)),
      taxPct,
      cancellationPolicy: this.normalizeCancellationRules(dto.cancellationPolicy),
      commissionPct,
      ...activeFromTo,
      active,
    };
  }

  async listPricingRules(user: AuthUser, query: AdminListQueryDto = {}) {
    const companyId = this.companyId(user);
    const filter: Record<string, any> = { companyId };
    if (query.zoneId) filter.zoneId = String(query.zoneId).trim();
    if (query.status) {
      const status = String(query.status).trim().toLowerCase();
      if (['active', 'true', '1'].includes(status)) filter.active = true;
      else if (['inactive', 'false', '0'].includes(status)) filter.active = false;
    }
    if (query.q) {
      const safe = String(query.q).trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [{ ruleId: { $regex: safe, $options: 'i' } }, { zoneId: { $regex: safe, $options: 'i' } }, { vehicleClass: { $regex: safe, $options: 'i' } }];
    }
    if (query.from || query.to) {
      const range: Record<string, any> = {};
      if (query.from) range.$gte = new Date(query.from);
      if (query.to) range.$lte = new Date(query.to);
      filter.createdAt = range;
    }
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
    const rows = await this.pricingRules.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean();
    return (rows ?? []).map((row: any) => this.ruleDto(row));
  }

  async createPricingRule(user: AuthUser, dto: DeliveryPricingRuleUpsertDto) {
    const companyId = this.companyId(user);
    const normalized = await this.normalizeRuleDto(companyId, dto);
    const doc: any = await this.pricingRules.create({
      ruleId: this.newId('rule'),
      companyId,
      ...normalized,
      createdBy: user.sub,
    } as any);
    const out = this.ruleDto(doc);
    await this.audit.write({
      companyId,
      actorId: user.sub,
      action: 'delivery.pricingRule.create',
      entity: 'delivery.pricingRule',
      entityId: out.ruleId,
      after: this.auditSummary('rule', out),
    });
    return out;
  }

  async updatePricingRule(user: AuthUser, id: string, dto: DeliveryPricingRuleUpsertDto) {
    const companyId = this.companyId(user);
    const doc: any = await this.pricingRules.findOne({ companyId, ...this.refQuery(id, 'ruleId') });
    if (!doc) throw new NotFoundException('Pricing rule not found');
    const before = this.ruleDto(doc);
    const normalized = await this.normalizeRuleDto(companyId, dto, { ruleId: doc.ruleId, _id: doc._id });
    Object.assign(doc, normalized);
    doc.updatedBy = user.sub;
    await doc.save();
    const out = this.ruleDto(doc);
    await this.audit.write({
      companyId,
      actorId: user.sub,
      action: 'delivery.pricingRule.update',
      entity: 'delivery.pricingRule',
      entityId: out.ruleId,
      before: this.auditSummary('rule', before),
      after: this.auditSummary('rule', out),
    });
    return out;
  }

  // ---- slot capacity -------------------------------------------------------

  private async assertNoSlotOverlap(
    companyId: string,
    candidate: { slotId?: string; _id?: any; zoneId: string; date: string; startTime: string; endTime: string },
  ) {
    const rows: any[] = await this.slots
      .find({ companyId, zoneId: candidate.zoneId, date: candidate.date })
      .select('slotId startTime endTime')
      .lean();
    for (const row of rows ?? []) {
      if (candidate.slotId && String(row.slotId) === String(candidate.slotId)) continue;
      if (candidate._id && String(row._id) === String(candidate._id)) continue;
      if (timeRangesOverlap(candidate.startTime, candidate.endTime, row.startTime, row.endTime)) {
        throw new BadRequestException(`Slot overlaps existing slot ${row.slotId} (${row.startTime}-${row.endTime})`);
      }
    }
  }

  async listSlots(user: AuthUser, query: AdminListQueryDto = {}) {
    const companyId = this.companyId(user);
    const filter: Record<string, any> = { companyId };
    if (query.zoneId) filter.zoneId = String(query.zoneId).trim();
    if (query.q) {
      const safe = String(query.q).trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [{ slotId: { $regex: safe, $options: 'i' } }, { zoneId: { $regex: safe, $options: 'i' } }, { date: { $regex: safe, $options: 'i' } }];
    }
    if (query.from || query.to) {
      const range: Record<string, any> = {};
      if (query.from) range.$gte = String(query.from).slice(0, 10);
      if (query.to) range.$lte = String(query.to).slice(0, 10);
      filter.date = range;
    }
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 50));
    const rows = await this.slots.find(filter).sort({ date: 1, startTime: 1 }).skip((page - 1) * limit).limit(limit).lean();
    return (rows ?? []).map((row: any) => this.slotDto(row));
  }

  async createSlot(user: AuthUser, dto: DeliverySlotCreateDto) {
    const companyId = this.companyId(user);
    const zone = await this.findZoneRef(companyId, String(dto.zoneId || ''));
    const date = assertValidCalendarDate(dto.date, 'date');
    const { startTime, endTime } = assertValidTimeRange(dto.startTime, dto.endTime);
    const capacity = Number(dto.capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 10000) {
      throw new BadRequestException('capacity must be an integer between 1 and 10000');
    }
    const vehicleClasses = this.normalizeVehicleClasses(dto.vehicleClasses, zone.vehicleClasses ?? DEFAULT_LAUNCH_CLASSES);
    await this.assertNoSlotOverlap(companyId, { zoneId: zone.zoneId, date, startTime, endTime });
    const cutoffAt = computeSlotCutoffAt(date, zone);
    const doc: any = await this.slots.create({
      slotId: this.newId('slot'),
      companyId,
      zoneId: zone.zoneId,
      date,
      startTime,
      endTime,
      capacity,
      booked: 0,
      ...(cutoffAt ? { cutoffAt } : {}),
      vehicleClasses,
      vehicleClassRules: vehicleClasses,
      createdBy: user.sub,
    });
    const out = this.slotDto(doc);
    await this.audit.write({
      companyId,
      actorId: user.sub,
      action: 'delivery.slot.create',
      entity: 'delivery.slot',
      entityId: out.slotId,
      after: this.auditSummary('slot', out),
    });
    return out;
  }

  async updateSlot(user: AuthUser, id: string, dto: DeliverySlotCreateDto) {
    const companyId = this.companyId(user);
    const doc: any = await this.slots.findOne({ companyId, ...this.refQuery(id, 'slotId') });
    if (!doc) throw new NotFoundException('Delivery slot not found');
    const before = this.slotDto(doc);
    const zone = await this.findZoneRef(companyId, String(dto.zoneId || ''));
    const date = assertValidCalendarDate(dto.date, 'date');
    const { startTime, endTime } = assertValidTimeRange(dto.startTime, dto.endTime);
    const capacity = Number(dto.capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 10000) {
      throw new BadRequestException('capacity must be an integer between 1 and 10000');
    }
    const booked = Number(doc.booked ?? 0);
    if (capacity < booked) throw new BadRequestException(`capacity cannot be lower than booked (${booked})`);
    const vehicleClasses = this.normalizeVehicleClasses(dto.vehicleClasses, zone.vehicleClasses ?? DEFAULT_LAUNCH_CLASSES);
    await this.assertNoSlotOverlap(companyId, {
      slotId: doc.slotId,
      _id: doc._id,
      zoneId: zone.zoneId,
      date,
      startTime,
      endTime,
    });
    const cutoffAt = computeSlotCutoffAt(date, zone);
    doc.zoneId = zone.zoneId;
    doc.date = date;
    doc.startTime = startTime;
    doc.endTime = endTime;
    doc.capacity = capacity;
    doc.vehicleClasses = vehicleClasses;
    doc.vehicleClassRules = vehicleClasses;
    if (cutoffAt) doc.cutoffAt = cutoffAt;
    else doc.cutoffAt = undefined;
    doc.updatedBy = user.sub;
    await doc.save();
    const out = this.slotDto(doc);
    await this.audit.write({
      companyId,
      actorId: user.sub,
      action: 'delivery.slot.update',
      entity: 'delivery.slot',
      entityId: out.slotId,
      before: this.auditSummary('slot', before),
      after: this.auditSummary('slot', out),
    });
    return out;
  }
}

// Re-export for tests/clients that need the HH:mm contract pattern.
export { HHMM_RE };
