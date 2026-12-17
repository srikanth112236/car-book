import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { RateCard, RateCardDocument } from './schemas/rate-card.schema';
import { PricingService, PricingResult } from './pricing.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { assertBranchAccess } from '../common/utils/scope.util';
import { round2 } from '../common/utils/money.util';
import { normalizeAssetClass, normalizeRentalModel, normalizeTripType } from '../catalog/taxonomy';
import { ServiceOfferingsService, type ServiceOfferingView } from '../catalog/service-offerings.service';
import {
  BUILTIN_TRIP_TYPE_DEFINITIONS,
  resolveRentalModelInOfferings,
  resolveTripTypeInCatalog,
  type TripTypeDefinition,
} from '../catalog/tenant-catalog';

const UNITS = ['hour', 'day', 'week', 'month', 'km', 'ton', 'lift', 'trip'];

export interface RateCardQuoteInput {
  companyId: string;
  branchId?: string;
  assetClass: string;
  customerId?: string;
  rateCardId?: string;
  rateUnit?: string;
  rentalModel?: string;
  tripType?: string;
  units?: number;
  estimatedKm?: number;
  estimatedHours?: number;
  driverDays?: number;
  toll?: number;
  parking?: number;
  nightCharge?: number;
  routeStops?: number;
  routeKm?: number;
  discount?: number;
  taxRate: number;
}

@Injectable()
export class RateCardService {
  constructor(
    @InjectModel(RateCard.name) private readonly cards: Model<RateCardDocument>,
    private readonly pricing: PricingService,
    @Optional() private readonly serviceOfferings?: ServiceOfferingsService,
  ) {}

  private async catalogFor(companyId: string): Promise<{
    offerings: ServiceOfferingView[];
    tripDefs: TripTypeDefinition[];
  }> {
    if (!this.serviceOfferings) {
      return { offerings: [], tripDefs: [...BUILTIN_TRIP_TYPE_DEFINITIONS] };
    }
    const res = await this.serviceOfferings.list({ companyId } as AuthUser);
    return {
      offerings: res.offerings,
      tripDefs: res.tripTypes?.length ? res.tripTypes : [...BUILTIN_TRIP_TYPE_DEFINITIONS],
    };
  }

  private resolveModel(raw: unknown, catalog: { offerings: ServiceOfferingView[]; tripDefs: TripTypeDefinition[] }): string | undefined {
    if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
    return normalizeRentalModel(raw) ?? resolveRentalModelInOfferings(catalog.offerings, raw);
  }

  private resolveTrip(raw: unknown, catalog: { offerings: ServiceOfferingView[]; tripDefs: TripTypeDefinition[] }): string | undefined {
    if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
    return normalizeTripType(raw) ?? resolveTripTypeInCatalog(catalog.tripDefs, raw);
  }

  async list(user: AuthUser, q: any = {}) {
    const filter: any = { companyId: user.companyId };
    if (q.assetClass) filter.assetClass = q.assetClass;
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.$or = [{ branchId: q.branchId }, { branchId: { $exists: false } }, { branchId: null }];
    } else if (!user.allBranches) {
      filter.$or = [
        { branchId: { $in: user.branchIds ?? [] } },
        { branchId: { $exists: false } },
        { branchId: null },
      ];
    }
    return this.cards.find(filter).sort({ createdAt: -1 }).lean();
  }

  async create(user: AuthUser, dto: any) {
    const assetClass = String(dto?.assetClass || '').trim();
    if (!assetClass) throw new BadRequestException('assetClass is required');
    const name = String(dto?.name || '').trim();
    if (!name) throw new BadRequestException('Rate card name is required');
    const catalog = await this.catalogFor(user.companyId);
    const rules = this.normalizeRules(dto?.rules, catalog);
    if (rules.length === 0) throw new BadRequestException('At least one rate rule is required');
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);
    return this.cards.create({
      companyId: user.companyId,
      branchId,
      assetClass,
      customerId: dto?.customerId ? String(dto.customerId) : undefined,
      name,
      active: dto?.active !== false,
      taxInclusive: Boolean(dto?.taxInclusive),
      rules,
      createdBy: user.sub,
    });
  }

  async update(user: AuthUser, id: string, dto: any) {
    const card: any = await this.cards.findOne({ _id: id, companyId: user.companyId });
    if (!card) throw new NotFoundException('Rate card not found');
    if (dto?.branchId && dto.branchId !== 'all') {
      assertBranchAccess(user, dto.branchId);
      card.branchId = String(dto.branchId);
    }
    if (dto?.assetClass) card.assetClass = String(dto.assetClass);
    if (dto?.name !== undefined) card.name = String(dto.name).trim();
    if (dto?.active !== undefined) card.active = Boolean(dto.active);
    if (dto?.taxInclusive !== undefined) card.taxInclusive = Boolean(dto.taxInclusive);
    if (dto?.customerId !== undefined) card.customerId = dto.customerId ? String(dto.customerId) : undefined;
    if (dto?.rules !== undefined) {
      const catalog = await this.catalogFor(user.companyId);
      const rules = this.normalizeRules(dto.rules, catalog);
      if (!rules.length) throw new BadRequestException('At least one rate rule is required');
      card.rules = rules;
    }
    await card.save();
    return card;
  }

  async remove(user: AuthUser, id: string) {
    const res = await this.cards.deleteOne({ _id: id, companyId: user.companyId });
    if (!res.deletedCount) throw new NotFoundException('Rate card not found');
    return { success: true };
  }

  /**
   * Dry-run preview: which packages and bookings would the supplied rules
   * apply to? Rules are matched on their optional rentalModel / tripType
   * targeting within the card's asset class and branch scope. Read-only.
   */
  async preview(user: AuthUser, dto: any) {
    const rawAsset = dto?.assetClass;
    const assetClass =
      rawAsset === undefined || rawAsset === null || String(rawAsset).trim() === ''
        ? 'car'
        : normalizeAssetClass(rawAsset);
    if (!assetClass) throw new BadRequestException(`Unknown asset class '${String(rawAsset)}'`);
    const branchId = dto?.branchId && dto.branchId !== 'all' ? String(dto.branchId) : undefined;
    if (branchId) assertBranchAccess(user, branchId);

    const catalog = await this.catalogFor(user.companyId);
    const rawRules = Array.isArray(dto?.rules) ? dto.rules.slice(0, 30) : [];
    if (!rawRules.length) throw new BadRequestException('Add at least one rate rule to preview');
    const rules = rawRules.map((r: any, index: number) => {
      let rentalModel: string | undefined;
      if (r?.rentalModel !== undefined && r?.rentalModel !== null && String(r.rentalModel).trim() !== '') {
        rentalModel = this.resolveModel(r.rentalModel, catalog);
        if (!rentalModel) throw new BadRequestException(`Unknown rental model '${String(r.rentalModel)}' in rate rule`);
      }
      let tripType: string | undefined;
      if (r?.tripType !== undefined && r?.tripType !== null && String(r.tripType).trim() !== '') {
        tripType = this.resolveTrip(r.tripType, catalog);
        if (!tripType) throw new BadRequestException(`Unknown trip type '${String(r.tripType)}' in rate rule`);
      }
      const unit = String(r?.unit || '').toLowerCase();
      return { index, unit: UNITS.includes(unit) ? unit : '', rentalModel, tripType };
    });

    const matchRuleIndexes = (rentalModel?: string | null, tripType?: string | null): number[] => {
      const model = this.resolveModel(rentalModel, catalog);
      const trip = this.resolveTrip(tripType, catalog);
      return rules
        .filter((rule) => (!rule.rentalModel || rule.rentalModel === model) && (!rule.tripType || rule.tripType === trip))
        .map((rule) => rule.index);
    };

    // Branch scope: this branch plus company-wide (branch-less) rows.
    const and: any[] = [];
    if (branchId) and.push({ $or: [{ branchId }, { branchId: { $exists: false } }, { branchId: null }] });
    // Legacy car rows without an explicit assetClass still count as car.
    and.push(
      assetClass === 'car'
        ? { $or: [{ assetClass: 'car' }, { assetClass: { $exists: false } }, { assetClass: null }] }
        : { assetClass },
    );
    const filter: any = { companyId: user.companyId, ...(and.length ? { $and: and } : {}) };

    const db = (this.cards as any).db;
    const packageCursor: any = db.collection('rentalpackages')
      .find({ ...filter, active: { $ne: false } })
      .project({ name: 1, vehicleCategory: 1, rentalModel: 1, tripType: 1, assetClass: 1 })
      .limit(200);
    const bookingCursor: any = db.collection('bookings')
      .find(filter)
      .sort({ scheduledAt: -1 })
      .project({ bookingNumber: 1, status: 1, scheduledAt: 1, rentalModel: 1, tripType: 1, assetClass: 1 })
      .limit(200);
    const [packageRows, bookingRows]: [any[], any[]] = await Promise.all([
      Promise.resolve(packageCursor.toArray()).catch(() => []),
      Promise.resolve(bookingCursor.toArray()).catch(() => []),
    ]);

    const packages = (packageRows || [])
      .map((p: any) => ({
        _id: String(p._id),
        name: String(p.name || ''),
        vehicleCategory: String(p.vehicleCategory || ''),
        rentalModel: this.resolveModel(p.rentalModel, catalog) ?? null,
        tripType: this.resolveTrip(p.tripType, catalog) ?? null,
        assetClass: String(p.assetClass || 'car'),
        ruleIndexes: matchRuleIndexes(p.rentalModel, p.tripType),
      }))
      .filter((p) => p.ruleIndexes.length > 0);
    const bookings = (bookingRows || [])
      .map((b: any) => ({
        _id: String(b._id),
        bookingNumber: String(b.bookingNumber || ''),
        status: String(b.status || ''),
        scheduledAt: b.scheduledAt || null,
        rentalModel: this.resolveModel(b.rentalModel, catalog) ?? null,
        tripType: this.resolveTrip(b.tripType, catalog) ?? null,
        ruleIndexes: matchRuleIndexes(b.rentalModel, b.tripType),
      }))
      .filter((b) => b.ruleIndexes.length > 0)
      .slice(0, 20);

    return {
      assetClass,
      branchId: branchId ?? null,
      rules: rules.map((rule) => ({
        index: rule.index,
        unit: rule.unit,
        rentalModel: rule.rentalModel ?? null,
        tripType: rule.tripType ?? null,
        label: `Rule ${rule.index + 1}`,
      })),
      packages,
      bookings,
      counts: { packages: packages.length, bookings: bookings.length },
    };
  }

  private normalizeRules(
    input: any,
    catalog: { offerings: ServiceOfferingView[]; tripDefs: TripTypeDefinition[] },
  ): Record<string, any>[] {
    if (!Array.isArray(input)) return [];
    return input
      .map((r) => {
        const unit = String(r?.unit || '').toLowerCase();
        if (!UNITS.includes(unit)) return null;
        const num = (v: any) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
        let rentalModel: string | undefined;
        if (r?.rentalModel !== undefined && r.rentalModel !== null && String(r.rentalModel).trim() !== '') {
          rentalModel = this.resolveModel(r.rentalModel, catalog);
          if (!rentalModel) throw new BadRequestException(`Unknown rental model '${String(r.rentalModel)}' in rate rule`);
        }
        let tripType: string | undefined;
        if (r?.tripType !== undefined && r.tripType !== null && String(r.tripType).trim() !== '') {
          tripType = this.resolveTrip(r.tripType, catalog);
          if (!tripType) throw new BadRequestException(`Unknown trip type '${String(r.tripType)}' in rate rule`);
        }
        return {
          unit,
          ...(rentalModel ? { rentalModel } : {}),
          ...(tripType ? { tripType } : {}),
          baseRate: num(r.baseRate),
          minUnits: num(r.minUnits),
          includedUnits: num(r.includedUnits),
          extraKmRate: num(r.extraKmRate),
          extraHourRate: num(r.extraHourRate),
          overtimeRate: num(r.overtimeRate),
          nightHalt: num(r.nightHalt),
          driverBatta: num(r.driverBatta),
          mobilisation: num(r.mobilisation),
          permitFee: num(r.permitFee),
          perStopRate: num(r.perStopRate),
          routeKmRate: num(r.routeKmRate),
        };
      })
      .filter(Boolean) as Record<string, any>[];
  }

  async findFor(input: { companyId: string; branchId?: string; assetClass: string; customerId?: string; rateCardId?: string; rentalModel?: string; tripType?: string }) {
    if (input.rateCardId) {
      const card: any = await this.cards.findOne({
        _id: input.rateCardId,
        companyId: input.companyId,
        active: true,
      }).lean();
      if (!card) throw new NotFoundException('Rate card not found');
      if (input.branchId && card.branchId && String(card.branchId) !== String(input.branchId)) {
        throw new BadRequestException('Rate card belongs to a different branch');
      }
      if (card.customerId && String(card.customerId) !== String(input.customerId || '')) {
        throw new BadRequestException('Rate card belongs to a different customer');
      }
      return card;
    }
    const filter: any = {
      companyId: input.companyId,
      assetClass: input.assetClass,
      active: true,
    };
    if (input.branchId) {
      filter.$or = [
        { branchId: input.branchId },
        { branchId: { $exists: false } },
        { branchId: null },
      ];
    }
    let cards: any[] = await this.cards.find(filter).lean();
    cards = cards.filter(
      (c) => !c.customerId || String(c.customerId) === String(input.customerId || ''),
    );
    if (!cards.length) return null;
    const score = (c: any) => {
      let s = 0;
      if (input.branchId && String(c.branchId) === String(input.branchId)) s += 4;
      if (input.customerId && String(c.customerId) === String(input.customerId)) s += 8;
      if (!c.branchId) s += 1;
      const rawModel = input.rentalModel !== undefined && input.rentalModel !== null ? String(input.rentalModel).trim() : '';
      const rawTrip = input.tripType !== undefined && input.tripType !== null ? String(input.tripType).trim() : '';
      const rentalModel = normalizeRentalModel(rawModel) ?? (rawModel || undefined);
      const tripType = normalizeTripType(rawTrip) ?? (rawTrip || undefined);
      if (rentalModel && Array.isArray(c.rules) && c.rules.some((r: any) => r.rentalModel === rentalModel)) s += 2;
      if (tripType && Array.isArray(c.rules) && c.rules.some((r: any) => r.tripType === tripType)) s += 1;
      return s;
    };
    return cards.sort((a, b) => score(b) - score(a))[0];
  }

  /** Server-side rate-card quote. Supports unit pricing plus extras and tax. */
  quote(input: RateCardQuoteInput, card: any): PricingResult & {
    rateCardId: string;
    ruleUnit: string;
    usageTerms: {
      source: string;
      unit: string;
      includedUnits: number;
      extraKmRate: number;
      extraHourRate: number;
      overtimeRate: number;
    };
  } {
    const rules: any[] = Array.isArray(card?.rules) ? card.rules : [];
    if (!rules.length) throw new BadRequestException('Rate card has no rules');
    const wanted = input.rateUnit ? String(input.rateUnit).toLowerCase() : '';
    const rawModel = input.rentalModel !== undefined && input.rentalModel !== null ? String(input.rentalModel).trim() : '';
    const rawTrip = input.tripType !== undefined && input.tripType !== null ? String(input.tripType).trim() : '';
    const rentalModel = normalizeRentalModel(rawModel) ?? (rawModel || undefined);
    const tripType = normalizeTripType(rawTrip) ?? (rawTrip || undefined);
    // Prefer rules targeting this rental model / trip type; otherwise generic rules.
    const scoped = rentalModel || tripType
      ? rules.filter(
          (r) => (!r.rentalModel || r.rentalModel === rentalModel) && (!r.tripType || r.tripType === tripType),
        )
      : rules;
    const generic = rules.filter((r) => !r.rentalModel && !r.tripType);
    const pool = scoped.length ? scoped : generic;
    if (!pool.length) {
      throw new BadRequestException(
        `Rate card has no rule for ${rentalModel ? rentalModel : 'this service'}${tripType ? ` / ${tripType}` : ''}`,
      );
    }
    const unitMatches = wanted ? pool.filter((r) => r.unit === wanted) : [];
    const candidates = unitMatches.length ? unitMatches : pool;
    const specificity = (r: any) => (r.rentalModel ? 2 : 0) + (r.tripType ? 1 : 0);
    const rule = [...candidates].sort((a, b) => specificity(b) - specificity(a))[0];
    const units = Number.isFinite(Number(input.units)) && Number(input.units) > 0
      ? Number(input.units)
      : Math.max(1, Number(rule.minUnits) || 1);
    const driverDays = Math.max(0, Number(input.driverDays) || 0);
    const driverCharge = round2((Number(rule.driverBatta) || 0) + driverDays * (Number(rule.nightHalt) || 0));
    const result = this.pricing.calculate({
      packageBasePrice: Number(rule.baseRate) || 0,
      includedKm: Number(rule.includedUnits) || 0,
      includedHours: Number(rule.includedUnits) || 0,
      extraKmRate: Number(rule.extraKmRate) || 0,
      extraHourRate: Number(rule.extraHourRate) || 0,
      estimatedKm: Number(input.estimatedKm) || 0,
      estimatedHours: Number(input.estimatedHours) || 0,
      rateUnit: rule.unit,
      units,
      minUnits: Number(rule.minUnits) || 0,
      mobilisationFee: Number(rule.mobilisation) || 0,
      driverCharge,
      toll: input.toll,
      parking: input.parking,
      nightCharge: input.nightCharge,
      routeStops: input.routeStops,
      perStopFee: Number(rule.perStopRate) || 0,
      routeKm: input.routeKm,
      routeKmRate: Number(rule.routeKmRate) || 0,
      discount: input.discount,
      taxRate: input.taxRate,
      taxInclusive: Boolean(card.taxInclusive),
    });
    return { ...result, rateCardId: String(card._id), ruleUnit: rule.unit, usageTerms: {
      source: 'rate_card',
      unit: rule.unit,
      includedUnits: Number(rule.includedUnits) || 0,
      extraKmRate: Number(rule.extraKmRate) || 0,
      extraHourRate: Number(rule.extraHourRate) || 0,
      overtimeRate: Number(rule.overtimeRate) || 0,
    } };
  }
}
