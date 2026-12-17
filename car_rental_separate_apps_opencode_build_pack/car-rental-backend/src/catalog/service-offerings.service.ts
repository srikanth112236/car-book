import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ServiceOffering, ServiceOfferingDocument } from './schemas/service-offering.schema';
import { CatalogTripType, CatalogTripTypeDocument } from './schemas/trip-type.schema';
import { CompanySettings, CompanySettingsDocument } from '../settings/schemas/company-settings.schema';
import { RentalPackage, type PackageDocument } from '../bookings/schemas/package.schema';
import { AuditLogService } from '../common/audit/audit-log.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import {
  BOOKING_MODES,
  RENTAL_MODELS,
  TRIP_TYPE_CODES,
  catalogLookupKey,
  normalizeAssetClass,
  normalizeBookingMode,
  normalizeRentalModel,
  normalizeTripType,
  type AssetClassCode,
  type BookingModeCode,
  type RentalModelCode,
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
import {
  buildTripTypeCatalog,
  generateCustomCode,
  isBuiltInRentalModelCode,
  resolveRentalModelInOfferings,
  resolveTripTypeInCatalog,
  tripTypeDefinitionFor,
  type TripTypeDefinition,
} from './tenant-catalog';

export interface ServiceOfferingView {
  /** Built-in code or tenant-defined code (e.g. `custom_drone-shows`). */
  rentalModel: string;
  label: string;
  hint: string;
  mode: BookingModeCode;
  /** True once the tenant has a persisted row; false when derived from settings. */
  configured: boolean;
  /** True for tenant-defined services. */
  custom: boolean;
  enabled: boolean;
  assetClasses: AssetClassCode[];
  /** Canonical trip-type codes (built-in or tenant-defined). */
  tripTypes: string[];
  /** Labels for the offering's trip types, so callers only need the offerings list. */
  tripTypeDetails: TripTypeDefinition[];
  defaults: ServiceOfferingDefaults;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ServiceOfferingsResponse {
  offerings: ServiceOfferingView[];
  /** Built-in + tenant-defined trip types (full tenant catalogue). */
  tripTypes: TripTypeDefinition[];
  summary: { total: number; enabled: number };
}

type RentalModelDef = (typeof RENTAL_MODELS)[number];

const NUMERIC_LIMITS: Array<
  [keyof Pick<ServiceOfferingDefaults, 'minUnits' | 'includedKm' | 'deposit' | 'driverPerDay' | 'nightCharge' | 'gstRate'>, number, number]
> = [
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
    @Optional() @InjectModel(CatalogTripType.name) private readonly tripTypes?: Model<CatalogTripTypeDocument>,
    @Optional() @InjectModel(RentalPackage.name) private readonly packages?: Model<PackageDocument>,
  ) {}

  private async tripRowsFor(companyId: string): Promise<any[]> {
    if (!this.tripTypes) return [];
    try {
      const query: any = this.tripTypes.find({ companyId }).sort({ createdAt: 1 });
      const rows = typeof query?.lean === 'function' ? await query.lean() : await query;
      return Array.isArray(rows) ? rows : [];
    } catch {
      return [];
    }
  }

  private async loadContext(u: AuthUser): Promise<{
    rows: any[];
    settings: any;
    tripDefs: TripTypeDefinition[];
  }> {
    const [rows, settings, tripRows] = await Promise.all([
      this.offerings.find({ companyId: u.companyId }).lean(),
      this.settings.findOne({ companyId: u.companyId }).lean().catch(() => null),
      this.tripRowsFor(u.companyId),
    ]);
    return {
      rows: (rows || []) as any[],
      settings: settings || {},
      tripDefs: buildTripTypeCatalog(tripRows as any[]),
    };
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

  private tripDetails(codes: string[], tripDefs: readonly TripTypeDefinition[]): TripTypeDefinition[] {
    return codes
      .map((code) => tripTypeDefinitionFor(tripDefs, code))
      .filter((definition): definition is TripTypeDefinition => Boolean(definition));
  }

  private normalizeStoredTripTypes(values: any, tripDefs: readonly TripTypeDefinition[]): string[] {
    if (!Array.isArray(values)) return [];
    const result: string[] = [];
    for (const value of values) {
      const code = resolveTripTypeInCatalog(tripDefs, value);
      if (code && !result.includes(code)) result.push(code);
    }
    return result;
  }

  private normalizeStoredAssetClasses(values: any): AssetClassCode[] {
    if (!Array.isArray(values)) return [];
    return unique<AssetClassCode>(
      values
        .map((value: any) => normalizeAssetClass(value))
        .filter((value: AssetClassCode | undefined): value is AssetClassCode => Boolean(value)),
    );
  }

  private viewFromRow(
    model: RentalModelDef,
    row: any,
    settings: any,
    tripDefs: readonly TripTypeDefinition[],
  ): ServiceOfferingView {
    const assetClasses: AssetClassCode[] = Array.isArray(row.assetClasses)
      ? this.normalizeStoredAssetClasses(row.assetClasses)
      : defaultOfferingAssetClasses(model.code, settings?.enabledAssetClasses);
    const tripTypes: string[] = Array.isArray(row.tripTypes)
      ? this.normalizeStoredTripTypes(row.tripTypes, tripDefs)
      : defaultTripTypesForOffering(model.code);
    return {
      rentalModel: model.code,
      label: model.label,
      hint: model.hint,
      mode: model.mode,
      configured: true,
      custom: false,
      enabled: Boolean(row.enabled),
      assetClasses,
      tripTypes,
      tripTypeDetails: this.tripDetails(tripTypes, tripDefs),
      defaults: this.sanitizeStoredDefaults(row.defaults, defaultOfferingDefaults(model.code)),
      updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : undefined,
      updatedBy: row.updatedBy,
    };
  }

  private viewFromCustomRow(
    row: any,
    tripDefs: readonly TripTypeDefinition[],
  ): ServiceOfferingView {
    const code = String(row.rentalModel);
    const tripTypes = this.normalizeStoredTripTypes(row.tripTypes, tripDefs);
    return {
      rentalModel: code,
      label: String(row.label || code),
      hint: String(row.hint || 'Custom service'),
      mode: normalizeBookingMode(row.mode) ?? 'custom',
      configured: true,
      custom: true,
      enabled: Boolean(row.enabled),
      assetClasses: this.normalizeStoredAssetClasses(row.assetClasses),
      tripTypes,
      tripTypeDetails: this.tripDetails(tripTypes, tripDefs),
      defaults: this.sanitizeStoredDefaults(row.defaults, defaultOfferingDefaults('other')),
      updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : undefined,
      updatedBy: row.updatedBy,
    };
  }

  /** Derive the state a tenant would have before any offering rows exist. */
  private synthesize(
    model: RentalModelDef,
    settings: any,
    tripDefs: readonly TripTypeDefinition[],
  ): ServiceOfferingView {
    const enabledModels = defaultEnabledModels(settings?.rentalModels);
    const tripTypes = defaultTripTypesForOffering(model.code);
    return {
      rentalModel: model.code,
      label: model.label,
      hint: model.hint,
      mode: model.mode,
      configured: false,
      custom: false,
      enabled: enabledModels.includes(model.code),
      assetClasses: defaultOfferingAssetClasses(model.code, settings?.enabledAssetClasses),
      tripTypes,
      tripTypeDetails: this.tripDetails(tripTypes, tripDefs),
      defaults: defaultOfferingDefaults(model.code),
    };
  }

  async list(u: AuthUser): Promise<ServiceOfferingsResponse> {
    const { rows, settings, tripDefs } = await this.loadContext(u);
    const byModel = new Map(rows.map((row) => [String(row.rentalModel), row]));
    const builtIns = RENTAL_MODELS.map((model) => {
      const row = byModel.get(model.code);
      return row ? this.viewFromRow(model, row, settings, tripDefs) : this.synthesize(model, settings, tripDefs);
    });
    const customRows = rows
      .filter((row) => !isBuiltInRentalModelCode(row.rentalModel))
      .sort((a, b) => {
        const orderDiff = (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0);
        if (orderDiff !== 0) return orderDiff;
        const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return aTime - bTime;
      });
    const custom = customRows
      .filter((row) => Boolean(String(row.rentalModel || '').trim()))
      .map((row) => this.viewFromCustomRow(row, tripDefs));
    const offerings = [...builtIns, ...custom];
    return {
      offerings,
      tripTypes: [...tripDefs],
      summary: {
        total: offerings.length,
        enabled: offerings.filter((offering) => offering.enabled).length,
      },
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

  private normalizeTripTypeList(
    values: unknown,
    tripDefs: readonly TripTypeDefinition[],
    label: string,
  ): string[] {
    if (!Array.isArray(values)) throw new BadRequestException(`trip types for ${label} must be a list`);
    if (values.length > 100) throw new BadRequestException(`Too many trip types for ${label}`);
    const result: string[] = [];
    for (const value of values) {
      const code = resolveTripTypeInCatalog(tripDefs, value);
      if (!code) throw new BadRequestException(`Unknown trip type '${String(value)}' for ${label}`);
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

  private applyPatch(
    model: string,
    base: ServiceOfferingView,
    rawInput: any,
    tripDefs: readonly TripTypeDefinition[],
    existingOfferings: readonly ServiceOfferingView[],
  ): ServiceOfferingView {
    const isCustom = base.custom;
    const def = RENTAL_MODELS.find((entry) => entry.code === model);
    const labelName = isCustom ? base.label : def?.label || base.label;
    const input = rawInput === undefined || rawInput === null ? {} : rawInput;
    if (typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException(`Invalid service settings for ${labelName}`);
    }

    let label = base.label;
    if (isCustom && input.label !== undefined) {
      const nextLabel = String(input.label ?? '').trim();
      if (!nextLabel) throw new BadRequestException('Service name is required');
      if (nextLabel.length > 80) throw new BadRequestException('Service name must be 80 characters or fewer');
      if (normalizeRentalModel(nextLabel)) {
        throw new BadRequestException(`'${nextLabel}' is a built-in service name. Choose a different name.`);
      }
      const key = catalogLookupKey(nextLabel);
      if (
        existingOfferings.some(
          (offering) => offering.rentalModel !== model && catalogLookupKey(offering.label) === key,
        )
      ) {
        throw new BadRequestException(`A service named '${nextLabel}' already exists`);
      }
      label = nextLabel;
    }

    let hint = base.hint;
    if (isCustom && input.hint !== undefined) {
      const nextHint = String(input.hint ?? '').trim();
      if (nextHint.length > 160) throw new BadRequestException('Service description must be 160 characters or fewer');
      hint = nextHint;
    }

    let mode = base.mode;
    if (isCustom && input.mode !== undefined) {
      const nextMode = normalizeBookingMode(input.mode);
      if (!nextMode) {
        throw new BadRequestException(
          `mode for ${label} must be one of ${BOOKING_MODES.map((entry) => entry.code).join(', ')}`,
        );
      }
      mode = nextMode;
    }

    let enabled = base.enabled;
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== 'boolean') {
        throw new BadRequestException(`enabled for ${label} must be true or false`);
      }
      enabled = input.enabled;
    }
    let assetClasses = base.assetClasses;
    if (input.assetClasses !== undefined) {
      assetClasses = this.normalizeCodeList(input.assetClasses, normalizeAssetClass, 'vehicle type', label);
    }
    let tripTypes = base.tripTypes;
    if (input.tripTypes !== undefined) {
      tripTypes = this.normalizeTripTypeList(input.tripTypes, tripDefs, label);
    }
    let defaults = { ...base.defaults };
    if (input.defaults !== undefined) {
      defaults = this.normalizeDefaults(input.defaults, defaults, label);
    }
    if (enabled) {
      if (!assetClasses.length) throw new BadRequestException(`Select at least one vehicle type for ${label}`);
      if (!tripTypes.length) throw new BadRequestException(`Select at least one trip type for ${label}`);
    }
    return {
      ...base,
      label,
      hint,
      mode,
      enabled,
      assetClasses,
      tripTypes,
      tripTypeDetails: this.tripDetails(tripTypes, tripDefs),
      defaults,
    };
  }

  private assertAtLeastOneEnabled(offerings: ServiceOfferingView[]): void {
    if (!offerings.some((offering) => offering.enabled)) {
      throw new BadRequestException('Enable at least one service before saving');
    }
  }

  private rowFields(view: ServiceOfferingView, u: AuthUser) {
    const builtInIndex = RENTAL_MODELS.findIndex((model) => model.code === view.rentalModel);
    return {
      label: view.label,
      hint: view.hint,
      mode: view.mode,
      custom: view.custom,
      enabled: view.enabled,
      assetClasses: view.assetClasses,
      tripTypes: view.tripTypes,
      defaults: view.defaults,
      sortOrder: builtInIndex >= 0 ? builtInIndex : 100,
      updatedBy: u.sub,
    };
  }

  private auditFields(view: ServiceOfferingView) {
    return {
      label: view.label,
      custom: view.custom,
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

  private async upsertRow(u: AuthUser, view: ServiceOfferingView): Promise<void> {
    await this.offerings.updateOne(
      { companyId: u.companyId, rentalModel: view.rentalModel },
      {
        $set: this.rowFields(view, u),
        $setOnInsert: {
          companyId: u.companyId,
          rentalModel: view.rentalModel,
          branchIds: [],
          customFields: [],
          createdBy: u.sub,
        },
      },
      { upsert: true },
    );
  }

  async saveAll(u: AuthUser, body: any): Promise<ServiceOfferingsResponse> {
    const rawItems = body && typeof body === 'object' && !Array.isArray(body) ? body.offerings : undefined;
    if (!Array.isArray(rawItems)) throw new BadRequestException('offerings must be a list');
    if (rawItems.length > RENTAL_MODELS.length + 90) throw new BadRequestException('Too many offerings');
    const current = await this.list(u);
    const requested = new Map<string, any>();
    for (const item of rawItems) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new BadRequestException('Each offering must be an object');
      }
      const rawModel = item.rentalModel ?? item.model;
      const model =
        resolveRentalModelInOfferings(current.offerings, rawModel) ??
        normalizeRentalModel(rawModel);
      if (!model) throw new BadRequestException(`Unknown rental model '${String(rawModel ?? '')}'`);
      if (requested.has(model)) throw new BadRequestException(`Duplicate offering for '${model}'`);
      requested.set(model, item);
    }
    const next = current.offerings.map((offering) => {
      const patch = requested.get(offering.rentalModel);
      return patch
        ? this.applyPatch(offering.rentalModel, offering, patch, current.tripTypes, current.offerings)
        : offering;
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
      {
        enabled: current.offerings
          .filter((offering) => offering.enabled)
          .map((offering) => offering.rentalModel),
      },
      {
        enabled: next.filter((offering) => offering.enabled).map((offering) => offering.rentalModel),
        models: Array.from(requested.keys()),
      },
    );
    return this.list(u);
  }

  async updateOne(u: AuthUser, rawModel: string, patch: any): Promise<ServiceOfferingsResponse> {
    const current = await this.list(u);
    const builtIn = normalizeRentalModel(rawModel);
    const rawKey = catalogLookupKey(rawModel);
    const target =
      (builtIn ? current.offerings.find((offering) => offering.rentalModel === builtIn) : undefined) ??
      current.offerings.find(
        (offering) =>
          catalogLookupKey(offering.rentalModel) === rawKey ||
          (offering.custom && catalogLookupKey(offering.label) === rawKey),
      );
    if (!target) throw new BadRequestException(`Unknown rental model '${String(rawModel ?? '')}'`);
    const updated = this.applyPatch(target.rentalModel, target, patch, current.tripTypes, current.offerings);
    const next = current.offerings.map((offering) =>
      offering.rentalModel === target.rentalModel ? updated : offering,
    );
    this.assertAtLeastOneEnabled(next);
    await this.upsertRow(u, updated);
    await this.writeAudit(u, 'service_offering.updated', target.rentalModel, this.auditFields(target), this.auditFields(updated));
    return this.list(u);
  }

  async createCustom(
    u: AuthUser,
    body: any,
  ): Promise<ServiceOfferingsResponse & { offering: ServiceOfferingView }> {
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const label = String(input.label ?? '').trim();
    if (!label) throw new BadRequestException('Service name is required');
    if (label.length > 80) throw new BadRequestException('Service name must be 80 characters or fewer');
    if (normalizeRentalModel(label)) {
      throw new BadRequestException(`'${label}' is a built-in service name. Choose a different name.`);
    }
    const current = await this.list(u);
    const labelKey = catalogLookupKey(label);
    if (current.offerings.some((offering) => catalogLookupKey(offering.label) === labelKey)) {
      throw new BadRequestException(`A service named '${label}' already exists`);
    }
    const code = generateCustomCode(
      label,
      current.offerings.map((offering) => offering.rentalModel),
      'custom',
    );
    const draft: ServiceOfferingView = {
      rentalModel: code,
      label,
      hint: 'Custom service',
      mode: 'custom',
      configured: true,
      custom: true,
      enabled: true,
      assetClasses: [],
      tripTypes: [],
      tripTypeDetails: [],
      defaults: defaultOfferingDefaults('other'),
    };
    const created = this.applyPatch(
      code,
      draft,
      {
        label,
        hint: input.hint,
        mode: input.mode,
        enabled: input.enabled,
        assetClasses: input.assetClasses,
        tripTypes: input.tripTypes,
        defaults: input.defaults,
      },
      current.tripTypes,
      current.offerings,
    );
    await this.upsertRow(u, created);
    await this.writeAudit(u, 'service_offering.created', code, null, this.auditFields(created));
    const response = await this.list(u);
    const offering = response.offerings.find((entry) => entry.rentalModel === code) ?? created;
    return { offering, ...response };
  }

  async removeCustom(u: AuthUser, rawCode: string): Promise<ServiceOfferingsResponse> {
    const current = await this.list(u);
    const key = catalogLookupKey(rawCode);
    const target =
      current.offerings.find((offering) => offering.rentalModel === rawCode) ??
      current.offerings.find(
        (offering) => offering.custom && catalogLookupKey(offering.label) === key,
      );
    if (!target) throw new BadRequestException(`Unknown custom service '${String(rawCode ?? '')}'`);
    if (!target.custom) {
      throw new BadRequestException('Built-in services cannot be deleted. Disable the service instead.');
    }
    const usedByPackages = this.packages
      ? await this.packages
          .countDocuments({ companyId: u.companyId, rentalModel: target.rentalModel })
          .catch(() => 0)
      : 0;
    if (usedByPackages > 0) {
      throw new BadRequestException(
        `This service is used by ${usedByPackages} package(s). Delete or reassign them first.`,
      );
    }
    const next = current.offerings.filter((offering) => offering.rentalModel !== target.rentalModel);
    this.assertAtLeastOneEnabled(next);
    await this.offerings.deleteOne({ companyId: u.companyId, rentalModel: target.rentalModel });
    await this.writeAudit(u, 'service_offering.deleted', target.rentalModel, this.auditFields(target), null);
    return this.list(u);
  }

  async createTripType(
    u: AuthUser,
    body: any,
  ): Promise<ServiceOfferingsResponse & { tripType: TripTypeDefinition }> {
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const label = String(input.label ?? '').trim();
    if (!label) throw new BadRequestException('Trip type name is required');
    if (label.length > 60) throw new BadRequestException('Trip type name must be 60 characters or fewer');
    if (normalizeTripType(label)) {
      throw new BadRequestException(`'${label}' is a built-in trip type. Choose a different name.`);
    }
    const current = await this.list(u);
    const key = catalogLookupKey(label);
    if (
      current.tripTypes.some(
        (definition) =>
          catalogLookupKey(definition.label) === key ||
          catalogLookupKey(definition.shortLabel) === key ||
          catalogLookupKey(definition.code) === key,
      )
    ) {
      throw new BadRequestException(`A trip type named '${label}' already exists`);
    }
    const shortLabelRaw = String(input.shortLabel ?? '').trim();
    if (shortLabelRaw.length > 60) throw new BadRequestException('Short name must be 60 characters or fewer');
    const shortLabel = shortLabelRaw || label;
    const code = generateCustomCode(
      label,
      [...TRIP_TYPE_CODES, ...current.tripTypes.map((definition) => definition.code)],
      'custom',
    );
    if (!this.tripTypes) throw new BadRequestException('Trip type catalogue is not available');
    await this.tripTypes.create({
      companyId: u.companyId,
      code,
      label,
      shortLabel,
      custom: true,
      createdBy: u.sub,
      updatedBy: u.sub,
    });
    await this.auditLog
      .write({
        companyId: u.companyId,
        actorId: u.sub,
        action: 'catalog_trip_type.created',
        entity: 'CatalogTripType',
        entityId: code,
        before: null,
        after: { label, shortLabel, custom: true },
      })
      .catch(() => undefined);
    const response = await this.list(u);
    const tripType = response.tripTypes.find((entry) => entry.code === code) ?? {
      code,
      label,
      shortLabel,
      custom: true,
    };
    return { tripType, ...response };
  }

  async updateTripType(u: AuthUser, rawCode: string, body: any): Promise<ServiceOfferingsResponse> {
    if (!this.tripTypes) throw new BadRequestException('Trip type catalogue is not available');
    const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
    const current = await this.list(u);
    const existing = current.tripTypes.find((definition) => definition.code === rawCode);
    if (!existing) {
      if (normalizeTripType(rawCode)) throw new BadRequestException('Built-in trip types cannot be edited');
      throw new BadRequestException(`Unknown trip type '${String(rawCode ?? '')}'`);
    }
    if (!existing.custom) throw new BadRequestException('Built-in trip types cannot be edited');
    let label = existing.label;
    if (input.label !== undefined) {
      const nextLabel = String(input.label ?? '').trim();
      if (!nextLabel) throw new BadRequestException('Trip type name is required');
      if (nextLabel.length > 60) throw new BadRequestException('Trip type name must be 60 characters or fewer');
      if (normalizeTripType(nextLabel)) {
        throw new BadRequestException(`'${nextLabel}' is a built-in trip type. Choose a different name.`);
      }
      const key = catalogLookupKey(nextLabel);
      const clash = current.tripTypes.some(
        (definition) =>
          definition.code !== rawCode &&
          (catalogLookupKey(definition.label) === key ||
            catalogLookupKey(definition.shortLabel) === key ||
            catalogLookupKey(definition.code) === key),
      );
      if (clash) throw new BadRequestException(`A trip type named '${nextLabel}' already exists`);
      label = nextLabel;
    }
    let shortLabel = existing.shortLabel;
    if (input.shortLabel !== undefined) {
      const nextShort = String(input.shortLabel ?? '').trim();
      if (nextShort.length > 60) throw new BadRequestException('Short name must be 60 characters or fewer');
      shortLabel = nextShort || label;
    }
    await this.tripTypes.updateOne(
      { companyId: u.companyId, code: rawCode },
      { $set: { label, shortLabel, updatedBy: u.sub } },
    );
    await this.auditLog
      .write({
        companyId: u.companyId,
        actorId: u.sub,
        action: 'catalog_trip_type.updated',
        entity: 'CatalogTripType',
        entityId: rawCode,
        before: { label: existing.label, shortLabel: existing.shortLabel },
        after: { label, shortLabel },
      })
      .catch(() => undefined);
    return this.list(u);
  }

  async removeTripType(u: AuthUser, rawCode: string): Promise<ServiceOfferingsResponse> {
    if (!this.tripTypes) throw new BadRequestException('Trip type catalogue is not available');
    const current = await this.list(u);
    const existing = current.tripTypes.find((definition) => definition.code === rawCode);
    if (!existing) {
      if (normalizeTripType(rawCode)) throw new BadRequestException('Built-in trip types cannot be deleted');
      throw new BadRequestException(`Unknown trip type '${String(rawCode ?? '')}'`);
    }
    if (!existing.custom) throw new BadRequestException('Built-in trip types cannot be deleted');
    const usedByServices = current.offerings.filter((offering) => offering.tripTypes.includes(rawCode)).length;
    if (usedByServices > 0) {
      throw new BadRequestException(
        `This trip type is used by ${usedByServices} service(s). Remove it from them first.`,
      );
    }
    const usedByPackages = this.packages
      ? await this.packages
          .countDocuments({
            companyId: u.companyId,
            tripType: { $in: [existing.code, existing.label] },
          })
          .catch(() => 0)
      : 0;
    if (usedByPackages > 0) {
      throw new BadRequestException(
        `This trip type is used by ${usedByPackages} package(s). Remove or reassign them first.`,
      );
    }
    await this.tripTypes.deleteOne({ companyId: u.companyId, code: rawCode });
    await this.auditLog
      .write({
        companyId: u.companyId,
        actorId: u.sub,
        action: 'catalog_trip_type.deleted',
        entity: 'CatalogTripType',
        entityId: rawCode,
        before: { label: existing.label, shortLabel: existing.shortLabel },
        after: null,
      })
      .catch(() => undefined);
    return this.list(u);
  }
}
