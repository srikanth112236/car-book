import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomBytes } from 'node:crypto';
import { Model } from 'mongoose';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import type { RiderPlanUpsertDto } from '../contracts/admin.dto';
import {
  DELIVERY_VEHICLE_CLASSES,
  RIDER_PLAN_DURATION_TYPES,
  type DeliveryVehicleClass,
  type RiderPlanDurationType,
} from '../contracts/common.dto';
import type { RiderPlanDto } from '../contracts/rider.dto';
import { ServiceZone, ServiceZoneDocument } from '../admin/schemas/service-zone.schema';
import { RiderPlan, RiderPlanDocument } from './schemas/rider-plan.schema';
import {
  RIDER_PLAN_LAUNCH_CLASSES,
  RIDER_PLAN_MAX_ZONES,
  RIDER_PLAN_DEFAULT_PRIORITY_WEIGHT,
  RIDER_PLAN_DEFAULT_QUOTA,
  computeRiderPlanTotals,
  isValidRiderPlanCode,
  normalizeRiderPlanCode,
  resolveRiderPlanDurationHours,
  roundRiderMoney,
  toRiderPlanDto,
} from './rider-plan.rules';

const VEHICLE_CLASS_SET = new Set<string>(DELIVERY_VEHICLE_CLASSES);
const DURATION_TYPE_SET = new Set<string>(RIDER_PLAN_DURATION_TYPES);
const OBJECT_ID_RE = /^[a-fA-F0-9]{24}$/;

/**
 * Rider plan catalog admin CRUD (Chunk 5.5): Daily/Weekly/Monthly plans with
 * duration validation (rolling hours from durationType per D5), price/GST
 * totals, vehicle classes, zones, fair-use quota, commission override,
 * priority weight, active window and tenant-scoped audit trail.
 */
@Injectable()
export class RiderPlanAdminService {
  constructor(
    @InjectModel(RiderPlan.name) private readonly plans: Model<RiderPlanDocument>,
    @InjectModel(ServiceZone.name) private readonly zones: Model<ServiceZoneDocument>,
    private readonly audit: AuditLogService,
  ) {}

  private companyId(user: AuthUser): string {
    const id = String(user?.companyId ?? '').trim();
    if (!id) throw new ForbiddenException('No company scope');
    return id;
  }

  private newPlanId(): string {
    return `plan_${Date.now().toString(36)}_${randomBytes(4).toString('hex')}`;
  }

  private auditSummary(dto: RiderPlanDto): Record<string, any> {
    return {
      planId: dto.planId,
      code: dto.code,
      name: dto.name,
      durationType: dto.durationType,
      durationHours: dto.durationHours,
      price: dto.price,
      gstPct: dto.gstPct,
      taxAmount: dto.taxAmount,
      totalPrice: dto.totalPrice,
      vehicleClasses: dto.vehicleClasses,
      zoneIds: dto.zoneIds,
      jobQuotaFairUse: dto.jobQuotaFairUse,
      ...(dto.commissionRate !== undefined ? { commissionRate: dto.commissionRate } : {}),
      priorityDispatchWeight: dto.priorityDispatchWeight,
      autoRenewAllowed: dto.autoRenewAllowed,
      gracePeriodHours: dto.gracePeriodHours,
      ...(dto.refundPolicy ? { refundPolicy: dto.refundPolicy } : {}),
      ...(dto.activeFrom ? { activeFrom: dto.activeFrom } : {}),
      ...(dto.activeTo ? { activeTo: dto.activeTo } : {}),
      active: dto.active !== false,
    };
  }

  private parseOptionalDate(value: unknown, label: string): Date | undefined {
    if (value === undefined || value === null || String(value).trim() === '') return undefined;
    const parsed = value instanceof Date ? value : new Date(String(value));
    if (!Number.isFinite(parsed.getTime())) {
      throw new BadRequestException(`${label} must be a valid ISO date`);
    }
    return parsed;
  }

  private normalizeVehicleClasses(
    input: DeliveryVehicleClass[] | string[] | undefined,
    fallback: string[] = RIDER_PLAN_LAUNCH_CLASSES,
  ): string[] {
    if (input === undefined) return [...fallback];
    if (!Array.isArray(input)) throw new BadRequestException('vehicleClasses must be an array');
    const out = new Set<string>();
    for (const raw of input) {
      const value = String(raw ?? '').trim().toUpperCase();
      if (!VEHICLE_CLASS_SET.has(value)) {
        throw new BadRequestException(
          `Unknown vehicleClass '${raw}' (allowed: ${DELIVERY_VEHICLE_CLASSES.join(', ')})`,
        );
      }
      out.add(value);
    }
    if (out.size === 0) {
      throw new BadRequestException('vehicleClasses must contain at least one vehicle class');
    }
    return [...out];
  }

  private async normalizeZoneIds(
    companyId: string,
    input: string[] | undefined,
    fallback: string[] = [],
  ): Promise<string[]> {
    if (input === undefined) return [...fallback];
    if (!Array.isArray(input)) throw new BadRequestException('zoneIds must be an array');
    const ids = Array.from(
      new Set(
        input
          .map((entry) => String(entry ?? '').trim())
          .filter((entry) => Boolean(entry)),
      ),
    );
    if (ids.length > RIDER_PLAN_MAX_ZONES) {
      throw new BadRequestException(`zoneIds must contain at most ${RIDER_PLAN_MAX_ZONES} zones`);
    }
    for (const zoneId of ids) {
      if (zoneId.length < 2 || zoneId.length > 80) {
        throw new BadRequestException(`zoneId '${zoneId}' must be 2-80 characters`);
      }
      const zone: any = await this.zones.findOne({ companyId, zoneId }).lean();
      if (!zone) {
        throw new BadRequestException(`Unknown zoneId '${zoneId}' for this company`);
      }
    }
    return ids;
  }

  private normalizePlan(
    companyId: string,
    dto: RiderPlanUpsertDto,
    existing?: any,
  ): Promise<Record<string, any>> {
    return (async () => {
      const code = normalizeRiderPlanCode(dto?.code !== undefined ? dto.code : existing?.code);
      if (!isValidRiderPlanCode(code)) {
        throw new BadRequestException(
          'code must be 2-40 characters: letters, digits, underscore or hyphen (stored uppercase)',
        );
      }
      const name = String(dto?.name !== undefined ? dto.name : existing?.name ?? '').trim();
      if (name.length < 2 || name.length > 80) {
        throw new BadRequestException('name must be 2-80 characters');
      }
      const durationTypeRaw = String(
        dto?.durationType !== undefined ? dto.durationType : existing?.durationType ?? '',
      )
        .trim()
        .toLowerCase() as RiderPlanDurationType;
      if (!DURATION_TYPE_SET.has(durationTypeRaw)) {
        throw new BadRequestException(
          `Invalid durationType '${durationTypeRaw}' (allowed: ${RIDER_PLAN_DURATION_TYPES.join(', ')})`,
        );
      }
      const durationHours = resolveRiderPlanDurationHours(durationTypeRaw);
      if (!Number.isFinite(durationHours) || durationHours < 1 || durationHours > 8760) {
        throw new BadRequestException('durationHours must be between 1 and 8760');
      }

      const priceRaw = Number(dto?.price !== undefined ? dto.price : existing?.price);
      if (!Number.isFinite(priceRaw) || priceRaw < 0 || priceRaw > 1_000_000) {
        throw new BadRequestException('price must be between 0 and 1000000');
      }
      const gstRaw = Number(dto?.gstPct !== undefined ? dto.gstPct : existing?.gstPct);
      if (!Number.isFinite(gstRaw) || gstRaw < 0 || gstRaw > 100) {
        throw new BadRequestException('gstPct must be between 0 and 100');
      }
      const price = roundRiderMoney(priceRaw);
      const gstPct = roundRiderMoney(gstRaw);
      computeRiderPlanTotals(price, gstPct);

      const vehicleClasses = this.normalizeVehicleClasses(
        dto?.vehicleClasses !== undefined ? dto.vehicleClasses : undefined,
        existing?.vehicleClasses?.length ? existing.vehicleClasses : RIDER_PLAN_LAUNCH_CLASSES,
      );
      const zoneIds = await this.normalizeZoneIds(
        companyId,
        dto?.zoneIds !== undefined ? dto.zoneIds : undefined,
        existing?.zoneIds ?? [],
      );

      let jobQuotaFairUse = RIDER_PLAN_DEFAULT_QUOTA;
      if (dto?.jobQuotaFairUse !== undefined) {
        const quota = Number(dto.jobQuotaFairUse);
        if (!Number.isInteger(quota) || quota < 0 || quota > 1000) {
          throw new BadRequestException('jobQuotaFairUse must be an integer between 0 and 1000');
        }
        jobQuotaFairUse = quota;
      } else if (existing?.jobQuotaFairUse !== undefined && existing?.jobQuotaFairUse !== null) {
        jobQuotaFairUse = Number(existing.jobQuotaFairUse);
      }

      let commissionRate: number | undefined;
      if (dto?.commissionRate !== undefined) {
        const parsed = Number(dto.commissionRate);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
          throw new BadRequestException('commissionRate must be between 0 and 100');
        }
        commissionRate = roundRiderMoney(parsed);
      } else if (existing?.commissionRate !== undefined && existing?.commissionRate !== null) {
        commissionRate = roundRiderMoney(Number(existing.commissionRate));
      }

      let priorityDispatchWeight = RIDER_PLAN_DEFAULT_PRIORITY_WEIGHT;
      if (dto?.priorityDispatchWeight !== undefined) {
        const parsed = Number(dto.priorityDispatchWeight);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 10) {
          throw new BadRequestException('priorityDispatchWeight must be between 0 and 10');
        }
        priorityDispatchWeight = roundRiderMoney(parsed);
      } else if (
        existing?.priorityDispatchWeight !== undefined &&
        existing?.priorityDispatchWeight !== null
      ) {
        priorityDispatchWeight = Number(existing.priorityDispatchWeight);
      }

      let autoRenewAllowed = false;
      if (dto?.autoRenewAllowed !== undefined) autoRenewAllowed = Boolean(dto.autoRenewAllowed);
      else if (existing?.autoRenewAllowed !== undefined) autoRenewAllowed = Boolean(existing.autoRenewAllowed);

      let gracePeriodHours = 0;
      if (dto?.gracePeriodHours !== undefined) {
        const parsed = Number(dto.gracePeriodHours);
        if (!Number.isInteger(parsed) || parsed < 0 || parsed > 720) {
          throw new BadRequestException('gracePeriodHours must be an integer between 0 and 720');
        }
        gracePeriodHours = parsed;
      } else if (existing?.gracePeriodHours !== undefined && existing?.gracePeriodHours !== null) {
        gracePeriodHours = Number(existing.gracePeriodHours);
      }

      let refundPolicy: string | undefined;
      if (dto?.refundPolicy !== undefined) {
        const text = String(dto.refundPolicy ?? '').trim();
        if (text.length > 500) throw new BadRequestException('refundPolicy must be at most 500 characters');
        refundPolicy = text || undefined;
      } else if (existing?.refundPolicy) {
        refundPolicy = String(existing.refundPolicy);
      }

      const activeFrom =
        dto?.activeFrom !== undefined
          ? this.parseOptionalDate(dto.activeFrom, 'activeFrom')
          : existing?.activeFrom instanceof Date
            ? existing.activeFrom
            : existing?.activeFrom
              ? new Date(existing.activeFrom)
              : undefined;
      const activeTo =
        dto?.activeTo !== undefined
          ? this.parseOptionalDate(dto.activeTo, 'activeTo')
          : existing?.activeTo instanceof Date
            ? existing.activeTo
            : existing?.activeTo
              ? new Date(existing.activeTo)
              : undefined;
      if (activeFrom && activeTo && activeFrom.getTime() >= activeTo.getTime()) {
        throw new BadRequestException('activeFrom must be before activeTo');
      }
      const active =
        dto?.active !== undefined
          ? Boolean(dto.active)
          : existing?.active !== undefined
            ? Boolean(existing.active)
            : true;

      return {
        code,
        name,
        durationType: durationTypeRaw,
        durationHours,
        price,
        gstPct,
        vehicleClasses,
        zoneIds,
        jobQuotaFairUse,
        ...(commissionRate !== undefined ? { commissionRate } : {}),
        priorityDispatchWeight,
        autoRenewAllowed,
        gracePeriodHours,
        ...(refundPolicy ? { refundPolicy } : {}),
        ...(activeFrom ? { activeFrom } : {}),
        ...(activeTo ? { activeTo } : {}),
        active,
      };
    })();
  }

  async listPlans(user: AuthUser): Promise<RiderPlanDto[]> {
    const companyId = this.companyId(user);
    const rows: any[] = await this.plans.find({ companyId }).sort({ createdAt: -1 }).lean();
    return (rows ?? []).map((row) => toRiderPlanDto(row));
  }

  async createPlan(user: AuthUser, dto: RiderPlanUpsertDto): Promise<RiderPlanDto> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Rider plan payload is required');
    const companyId = this.companyId(user);
    const normalized = await this.normalizePlan(companyId, dto);
    const duplicate: any = await this.plans
      .findOne({ companyId, code: normalized.code })
      .lean();
    if (duplicate) {
      throw new ConflictException({
        code: 'RIDER_PLAN_CODE_EXISTS',
        message: `Rider plan code '${normalized.code}' already exists for this company`,
      });
    }
    let doc: any;
    try {
      doc = await this.plans.create({
        planId: this.newPlanId(),
        companyId,
        ...normalized,
        createdBy: user.sub,
      } as any);
    } catch (error: any) {
      if (error?.code === 11000) {
        throw new ConflictException({
          code: 'RIDER_PLAN_CODE_EXISTS',
          message: `Rider plan code '${normalized.code}' already exists for this company`,
        });
      }
      throw error;
    }
    const out = toRiderPlanDto(doc);
    await this.audit.write({
      companyId,
      actorId: user.sub,
      action: 'delivery.riderPlan.create',
      entity: 'delivery.riderPlan',
      entityId: out.planId,
      after: this.auditSummary(out),
    });
    return out;
  }

  async updatePlan(user: AuthUser, id: string, dto: RiderPlanUpsertDto): Promise<RiderPlanDto> {
    if (!dto || typeof dto !== 'object') throw new BadRequestException('Rider plan payload is required');
    const companyId = this.companyId(user);
    const ref = String(id ?? '').trim();
    if (!ref) throw new BadRequestException('Rider plan id is required');
    let doc: any = await this.plans.findOne({ companyId, planId: ref });
    if (!doc && OBJECT_ID_RE.test(ref)) {
      doc = await this.plans.findOne({ companyId, _id: ref });
    }
    if (!doc) throw new NotFoundException('Rider plan not found');
    const before = toRiderPlanDto(doc);
    const normalized = await this.normalizePlan(companyId, dto, doc);
    const duplicate: any = await this.plans
      .findOne({ companyId, code: normalized.code })
      .lean();
    if (duplicate && String(duplicate.planId) !== String(doc.planId)) {
      throw new ConflictException({
        code: 'RIDER_PLAN_CODE_EXISTS',
        message: `Rider plan code '${normalized.code}' already exists for this company`,
      });
    }
    if (normalized.refundPolicy === undefined && before.refundPolicy) {
      doc.refundPolicy = undefined;
    }
    if (normalized.commissionRate === undefined && before.commissionRate !== undefined) {
      doc.commissionRate = undefined;
    }
    Object.assign(doc, normalized);
    doc.updatedBy = user.sub;
    try {
      await doc.save();
    } catch (error: any) {
      if (error?.code === 11000) {
        throw new ConflictException({
          code: 'RIDER_PLAN_CODE_EXISTS',
          message: `Rider plan code '${normalized.code}' already exists for this company`,
        });
      }
      throw error;
    }
    const out = toRiderPlanDto(doc);
    await this.audit.write({
      companyId,
      actorId: user.sub,
      action: 'delivery.riderPlan.update',
      entity: 'delivery.riderPlan',
      entityId: out.planId,
      before: this.auditSummary(before),
      after: this.auditSummary(out),
    });
    return out;
  }
}
