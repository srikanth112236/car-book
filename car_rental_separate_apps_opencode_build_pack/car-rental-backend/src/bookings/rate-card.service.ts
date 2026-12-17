import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { RateCard, RateCardDocument } from './schemas/rate-card.schema';
import { PricingService, PricingResult } from './pricing.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { assertBranchAccess } from '../common/utils/scope.util';
import { round2 } from '../common/utils/money.util';
import { normalizeRentalModel, normalizeTripType } from '../catalog/taxonomy';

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
  ) {}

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
    const rules = this.normalizeRules(dto?.rules);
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
      const rules = this.normalizeRules(dto.rules);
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

  private normalizeRules(input: any): Record<string, any>[] {
    if (!Array.isArray(input)) return [];
    return input
      .map((r) => {
        const unit = String(r?.unit || '').toLowerCase();
        if (!UNITS.includes(unit)) return null;
        const num = (v: any) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
        let rentalModel: string | undefined;
        if (r?.rentalModel !== undefined && r.rentalModel !== null && String(r.rentalModel).trim() !== '') {
          rentalModel = normalizeRentalModel(r.rentalModel);
          if (!rentalModel) throw new BadRequestException(`Unknown rental model '${String(r.rentalModel)}' in rate rule`);
        }
        let tripType: string | undefined;
        if (r?.tripType !== undefined && r.tripType !== null && String(r.tripType).trim() !== '') {
          tripType = normalizeTripType(r.tripType);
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
      if (input.rentalModel && Array.isArray(c.rules) && c.rules.some((r: any) => r.rentalModel === input.rentalModel)) s += 2;
      if (input.tripType && Array.isArray(c.rules) && c.rules.some((r: any) => r.tripType === input.tripType)) s += 1;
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
    const rentalModel = normalizeRentalModel(input.rentalModel);
    const tripType = normalizeTripType(input.tripType);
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
