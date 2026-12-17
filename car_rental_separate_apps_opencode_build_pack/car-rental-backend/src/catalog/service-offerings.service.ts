import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ServiceOffering, ServiceOfferingDocument } from './schemas/service-offering.schema';
import { CompanySettings, CompanySettingsDocument } from '../settings/schemas/company-settings.schema';
import { AuditLogService } from '../common/audit/audit-log.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import {
  RENTAL_MODELS,
  normalizeAssetClass,
  normalizeRentalModel,
  normalizeTripType,
  type AssetClassCode,
  type BookingModeCode,
  type RentalModelCode,
  type TripTypeCode,
} from './taxonomy';
import {
  RATE_UNITS,
  defaultEnabledModels,
  defaultOfferingAssetClasses,
  defaultOfferingDefaults,
  defaultTripTypesForOffering,
  isRateUnit,
  rentalModelDef,
  type ServiceOfferingDefaults,
} from './offering-defaults';
import { resolveBookable, type BookabilityInput, type BookabilityResolution } from './bookability';

export interface ServiceOfferingView {
  rentalModel: RentalModelCode;
  label: string;
  hint: string;
  mode: BookingModeCode;
  /** True once the tenant has a persisted row; false when derived from settings. */
  configured: boolean;
  enabled: boolean;
  assetClasses: AssetClassCode[];
  tripTypes: TripTypeCode[];
  defaults: ServiceOfferingDefaults;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ServiceOfferingsResponse {
  offerings: ServiceOfferingView[];
  summary: { total: number; enabled: number };
}

type RentalModelDef = (typeof RENTAL_MODELS)[number];

const NUMERIC_LIMITS: Array<[keyof Pick<ServiceOfferingDefaults, 'minUnits' | 'includedKm' | 'deposit' | 'driverPerDay' | 'nightCharge' | 'gstRate'>, number, number]> = [
  ['minUnits', 0, 10_000],
  ['includedKm', 0, 1_000_000],
  ['deposit', 0, 10_000_000],
  ['driverPerDay', 0, 1_000_000],
  ['nightCharge', 0, 1_000_000],
  ['gstRate', 0, 28],
];

function unique<T>(values: T[]): T[] {
  return Array.from(new Set(values));
}

@Injectable()
export class ServiceOfferingsService {
  constructor(
    @InjectModel(ServiceOffering.name) private readonly offerings: Model<ServiceOfferingDocument>,
    @InjectModel(CompanySettings.name) private readonly settings: Model<CompanySettingsDocument>,
    private readonly auditLog: AuditLogService,
  ) {}

  private async loadContext(u: AuthUser): Promise<{ rows: any[]; settings: any }> {
    const [rows, settings] = await Promise.all([
      this.offerings.find({ companyId: u.companyId }).lean(),
      this.settings.findOne({ companyId: u.companyId }).lean().catch(() => null),
    ]);
    return { rows: (rows || []) as any[], settings: settings || {} };
  }

  private sanitizeStoredDefaults(stored: any, base: ServiceOfferingDefaults): ServiceOfferingDefaults {
    const next = { ...base };
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return next;
    if (isRateUnit(stored.rateUnit)) next.rateUnit = stored.rateUnit;
    if (typeof stored.driverIncluded === 'boolean') next.driverIncluded = stored.driverIncluded;
    for (const [key, min, max] of NUMERIC_LIMITS) {
      if (stored[key] === undefined) continue;
      const value = Number(stored[key]);
      if (Number.isFinite(value) && value >= min && value <= max) next[key] = value;
    }
    return next;
  }

  private viewFromRow(model: RentalModelDef, row: any, settings: any): ServiceOfferingView {
    const code = model.code;
    const assetClasses: AssetClassCode[] = Array.isArray(row.assetClasses)
      ? unique<AssetClassCode>(
          row.assetClasses
            .map((value: any) => normalizeAssetClass(value))
            .filter((value): value is AssetClassCode => Boolean(value)),
        )
      : defaultOfferingAssetClasses(code, settings?.enabledAssetClasses);
    const tripTypes: TripTypeCode[] = Array.isArray(row.tripTypes)
      ? unique<TripTypeCode>(
          row.tripTypes
            .map((value: any) => normalizeTripType(value))
            .filter((value): value is TripTypeCode => Boolean(value)),
        )
      : defaultTripTypesForOffering(code);
    return {
      rentalModel: code,
      label: model.label,
      hint: model.hint,
      mode: model.mode,
      configured: true,
      enabled: Boolean(row.enabled),
      assetClasses,
      tripTypes,
      defaults: this.sanitizeStoredDefaults(row.defaults, defaultOfferingDefaults(code)),
      updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : undefined,
      updatedBy: row.updatedBy,
    };
  }

  /** Derive the state a tenant would have before any offering rows exist. */
  private synthesize(model: RentalModelDef, settings: any): ServiceOfferingView {
    const enabledModels = defaultEnabledModels(settings?.rentalModels);
    return {
      rentalModel: model.code,
      label: model.label,
      hint: model.hint,
      mode: model.mode,
      configured: false,
      enabled: enabledModels.includes(model.code),
      assetClasses: defaultOfferingAssetClasses(model.code, settings?.enabledAssetClasses),
      tripTypes: defaultTripTypesForOffering(model.code),
      defaults: defaultOfferingDefaults(model.code),
    };
  }

  async list(u: AuthUser): Promise<ServiceOfferingsResponse> {
    const { rows, settings } = await this.loadContext(u);
    const byModel = new Map(rows.map((row) => [String(row.rentalModel), row]));
    const offerings = RENTAL_MODELS.map((model) => {
      const row = byModel.get(model.code);
      return row ? this.viewFromRow(model, row, settings) : this.synthesize(model, settings);
    });
    return {
      offerings,
      summary: { total: offerings.length, enabled: offerings.filter((offering) => offering.enabled).length },
    };
  }

  /**
   * Strict asset-class × model × trip-type gate for new quotes, packages and
   * bookings. Existing documents are never touched.
   */
  async assertBookable(companyId: string, input: BookabilityInput): Promise<BookabilityResolution> {
    const { offerings } = await this.list({ companyId } as AuthUser);
    return resolveBookable({ offerings, ...input });
  }

  private normalizeCodeList<T extends string>(
    values: unknown,
    normalizer: (value: unknown) => T | undefined,
    noun: string,
    label: string,
  ): T[] {
    if (!Array.isArray(values)) throw new BadRequestException(`${noun}s for ${label} must be a list`);
    if (values.length > 100) throw new BadRequestException(`Too many ${noun}s for ${label}`);
    const result: T[] = [];
    for (const value of values) {
      const code = normalizer(value);
      if (!code) throw new BadRequestException(`Unknown ${noun} '${String(value)}' for ${label}`);
      if (!result.includes(code)) result.push(code);
    }
    return result;
  }

  private normalizeDefaults(rawInput: any, base: ServiceOfferingDefaults, label: string): ServiceOfferingDefaults {
    if (rawInput === null || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
      throw new BadRequestException(`defaults for ${label} must be an object`);
    }
    const next = { ...base };
    if (rawInput.rateUnit !== undefined) {
      const unit = String(rawInput.rateUnit ?? '').trim().toLowerCase();
      if (!isRateUnit(unit)) {
        throw new BadRequestException(`rateUnit for ${label} must be one of ${RATE_UNITS.join(', ')}`);
      }
      next.rateUnit = unit;
    }
    for (const [key, min, max] of NUMERIC_LIMITS) {
      if (rawInput[key] === undefined) continue;
      const value = Number(rawInput[key]);
      if (!Number.isFinite(value) || value < min || value > max) {
        throw new BadRequestException(`${key} for ${label} must be a number between ${min} and ${max}`);
      }
      next[key] = value;
    }
    if (rawInput.driverIncluded !== undefined) {
      if (typeof rawInput.driverIncluded !== 'boolean') {
        throw new BadRequestException(`driverIncluded for ${label} must be true or false`);
      }
      next.driverIncluded = rawInput.driverIncluded;
    }
    return next;
  }

  private applyPatch(model: RentalModelCode, base: ServiceOfferingView, rawInput: any): ServiceOfferingView {
    const def = rentalModelDef(model);
    const input = rawInput === undefined || rawInput === null ? {} : rawInput;
    if (typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException(`Invalid service settings for ${def.label}`);
    }
    let enabled = base.enabled;
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== 'boolean') {
        throw new BadRequestException(`enabled for ${def.label} must be true or false`);
      }
      enabled = input.enabled;
    }
    let assetClasses = base.assetClasses;
    if (input.assetClasses !== undefined) {
      assetClasses = this.normalizeCodeList(input.assetClasses, normalizeAssetClass, 'vehicle type', def.label);
    }
    let tripTypes = base.tripTypes;
    if (input.tripTypes !== undefined) {
      tripTypes = this.normalizeCodeList(input.tripTypes, normalizeTripType, 'trip type', def.label);
    }
    let defaults = { ...base.defaults };
    if (input.defaults !== undefined) {
      defaults = this.normalizeDefaults(input.defaults, defaults, def.label);
    }
    if (enabled) {
      if (!assetClasses.length) throw new BadRequestException(`Select at least one vehicle type for ${def.label}`);
      if (!tripTypes.length) throw new BadRequestException(`Select at least one trip type for ${def.label}`);
    }
    return { ...base, enabled, assetClasses, tripTypes, defaults };
  }

  private assertAtLeastOneEnabled(offerings: ServiceOfferingView[]): void {
    if (!offerings.some((offering) => offering.enabled)) {
      throw new BadRequestException('Enable at least one service before saving');
    }
  }

  private rowFields(view: ServiceOfferingView, u: AuthUser) {
    return {
      label: view.label,
      mode: view.mode,
      enabled: view.enabled,
      assetClasses: view.assetClasses,
      tripTypes: view.tripTypes,
      defaults: view.defaults,
      sortOrder: RENTAL_MODELS.findIndex((model) => model.code === view.rentalModel),
      updatedBy: u.sub,
    };
  }

  private auditFields(view: ServiceOfferingView) {
    return {
      enabled: view.enabled,
      assetClasses: view.assetClasses,
      tripTypes: view.tripTypes,
      defaults: view.defaults,
    };
  }

  private async writeAudit(u: AuthUser, action: string, entityId: string, before: any, after: any): Promise<void> {
    await this.auditLog
      .write({
        companyId: u.companyId,
        branchId: u.activeBranchId && u.activeBranchId !== 'all' ? u.activeBranchId : undefined,
        actorId: u.sub,
        action,
        entity: 'ServiceOffering',
        entityId,
        before,
        after,
      })
      .catch(() => undefined);
  }

  async saveAll(u: AuthUser, body: any): Promise<ServiceOfferingsResponse> {
    const rawItems = body && typeof body === 'object' && !Array.isArray(body) ? body.offerings : undefined;
    if (!Array.isArray(rawItems)) throw new BadRequestException('offerings must be a list');
    if (rawItems.length > RENTAL_MODELS.length) throw new BadRequestException('Too many offerings');
    const requested = new Map<RentalModelCode, any>();
    for (const item of rawItems) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new BadRequestException('Each offering must be an object');
      }
      const rawModel = item.rentalModel ?? item.model;
      const model = normalizeRentalModel(rawModel);
      if (!model) throw new BadRequestException(`Unknown rental model '${String(rawModel ?? '')}'`);
      if (requested.has(model)) throw new BadRequestException(`Duplicate offering for '${model}'`);
      requested.set(model, item);
    }
    const current = await this.list(u);
    const currentByModel = new Map(current.offerings.map((offering) => [offering.rentalModel, offering]));
    const next = RENTAL_MODELS.map((model) => {
      const base = currentByModel.get(model.code)!;
      const patch = requested.get(model.code);
      return patch ? this.applyPatch(model.code, base, patch) : base;
    });
    this.assertAtLeastOneEnabled(next);
    if (!requested.size) return current;

    const ops = next.map((view) => ({
      updateOne: {
        filter: { companyId: u.companyId, rentalModel: view.rentalModel },
        update: {
          $set: this.rowFields(view, u),
          $setOnInsert: {
            companyId: u.companyId,
            rentalModel: view.rentalModel,
            branchIds: [],
            customFields: [],
            createdBy: u.sub,
          },
        },
        upsert: true,
      },
    }));
    await this.offerings.bulkWrite(ops as any, { ordered: true });
    await this.writeAudit(
      u,
      'service_offerings.updated',
      u.companyId,
      { enabled: current.offerings.filter((offering) => offering.enabled).map((offering) => offering.rentalModel) },
      {
        enabled: next.filter((offering) => offering.enabled).map((offering) => offering.rentalModel),
        models: Array.from(requested.keys()),
      },
    );
    return this.list(u);
  }

  async updateOne(u: AuthUser, rawModel: string, patch: any): Promise<ServiceOfferingsResponse> {
    const model = normalizeRentalModel(rawModel);
    if (!model) throw new BadRequestException(`Unknown rental model '${String(rawModel ?? '')}'`);
    const current = await this.list(u);
    const base = current.offerings.find((offering) => offering.rentalModel === model)!;
    const updated = this.applyPatch(model, base, patch);
    const next = current.offerings.map((offering) => (offering.rentalModel === model ? updated : offering));
    this.assertAtLeastOneEnabled(next);

    await this.offerings.updateOne(
      { companyId: u.companyId, rentalModel: model },
      {
        $set: this.rowFields(updated, u),
        $setOnInsert: {
          companyId: u.companyId,
          rentalModel: model,
          branchIds: [],
          customFields: [],
          createdBy: u.sub,
        },
      },
      { upsert: true },
    );
    await this.writeAudit(u, 'service_offering.updated', model, this.auditFields(base), this.auditFields(updated));
    return this.list(u);
  }
}
