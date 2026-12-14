import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CatalogueItem, CatalogueItemDocument } from './schemas/catalogue-item.schema';
import { SaaSPlan, SaaSPlanDocument } from '../saas-billing/schemas/saas-plan.schema';
import { SubscriptionPlan, SubscriptionPlanDocument } from '../subscriptions/schemas/subscription-plan.schema';
import { PricingPlan, PricingPlanDocument } from '../content/schemas/pricing-plan.schema';
import { CaasPlan, CaasPlanDocument } from '../content/schemas/caas-plan.schema';
import { PlatformOffer, PlatformOfferDocument } from '../superadmin/schemas/platform-offer.schema';
import { SaaSPromo, SaaSPromoDocument } from '../saas-billing/schemas/saas-promo.schema';
import { Offer, OfferDocument } from '../finance/schemas/offer.schema';

const KINDS = ['saas_plan', 'caas_plan', 'public_pricing', 'public_caas', 'offer', 'tenant_offer', 'promo'];

@Injectable()
export class CatalogueProjectionService implements OnModuleInit {
  constructor(
    @InjectModel(CatalogueItem.name) private items: Model<CatalogueItemDocument>,
    @InjectModel(SaaSPlan.name) private saasPlans: Model<SaaSPlanDocument>,
    @InjectModel(SubscriptionPlan.name) private caasPlans: Model<SubscriptionPlanDocument>,
    @InjectModel(PricingPlan.name) private pricingPlans: Model<PricingPlanDocument>,
    @InjectModel(CaasPlan.name) private publicCaasPlans: Model<CaasPlanDocument>,
    @InjectModel(PlatformOffer.name) private offers: Model<PlatformOfferDocument>,
    @InjectModel(SaaSPromo.name) private promos: Model<SaaSPromoDocument>,
    @InjectModel(Offer.name) private tenantOffers: Model<OfferDocument>,
  ) {}

  async onModuleInit() {
    await this.rebuild().catch(() => null);
  }

  private async upsert(kind: string, sourceModel: string, sourceId: string, companyId: string | undefined, data: any) {
    await this.items.findOneAndUpdate(
      { sourceModel, sourceId },
      {
        $set: {
          sourceKey: `${sourceModel}:${sourceId}`,
          kind,
          companyId,
          code: String(data.code || data.slug || sourceId).toLowerCase(),
          name: String(data.name || data.title || 'Untitled'),
          description: data.description ? String(data.description) : undefined,
          priceINR: Number(data.priceINR ?? data.priceMonthlyINR ?? data.monthlyFee ?? data.monthlyPrice ?? data.price ?? 0),
          billingPeriod: String(data.billingPeriod || 'month'),
          active: data.active !== false && data.status !== 'disabled' && data.status !== 'expired',
          metadata: data.metadata || {},
          projectedAt: new Date(),
        },
      },
      { upsert: true, setDefaultsOnInsert: true },
    );
  }

  async rebuild(companyId?: string) {
    const companyFilter = companyId ? { companyId } : {};
    const seen = new Set<string>();
    const track = (sourceModel: string, sourceId: string) => {
      seen.add(`${sourceModel}:${sourceId}`);
      return sourceId;
    };
    const [saas, caas, pricing, publicCaas, offers, tenantOffers, promos] = await Promise.all([
      this.saasPlans.find().lean(),
      this.caasPlans.find(companyFilter).lean(),
      this.pricingPlans.find(companyFilter).lean(),
      this.publicCaasPlans.find(companyFilter).lean(),
      this.offers.find().lean(),
      this.tenantOffers.find(companyFilter).lean(),
      this.promos.find().lean(),
    ]);
    for (const row of saas as any[]) {
      await this.upsert('saas_plan', 'SaaSPlan', track('SaaSPlan', String(row._id)), undefined, {
        code: row.code,
        name: row.name,
        description: row.description,
        priceINR: row.priceMonthlyINR,
        billingPeriod: 'month',
        active: row.active,
        metadata: { maxVehicles: row.maxVehicles, maxDrivers: row.maxDrivers, maxLocations: row.maxLocations, featureMatrix: row.featureMatrix },
      });
    }
    for (const row of caas as any[]) {
      await this.upsert('caas_plan', 'SubscriptionPlan', track('SubscriptionPlan', String(row._id)), row.companyId, {
        code: row.code,
        name: row.name,
        description: row.description,
        priceINR: row.monthlyFee,
        billingPeriod: 'month',
        active: row.active,
        metadata: { tier: row.tier, includedKmPerMonth: row.includedKmPerMonth, allowedSwapsPerMonth: row.allowedSwapsPerMonth },
      });
    }
    for (const row of pricing as any[]) {
      await this.upsert('public_pricing', 'PricingPlan', track('PricingPlan', String(row._id)), row.companyId, {
        code: row.slug,
        name: row.name,
        description: row.description,
        priceINR: row.price,
        billingPeriod: row.period,
        active: row.active,
        metadata: { features: row.features, featured: row.featured, order: row.order, sourceId: String(row._id) },
      });
    }
    for (const row of publicCaas as any[]) {
      await this.upsert('public_caas', 'CaasPlan', track('CaasPlan', String(row._id)), row.companyId, {
        code: row.slug,
        name: row.name,
        description: row.description,
        priceINR: row.monthlyPrice,
        billingPeriod: 'month',
        active: row.active,
        metadata: {
          kmPerMonth: row.kmPerMonth,
          termMonths: row.termMonths,
          features: row.features,
          deposit: row.deposit,
          badge: row.badge,
          featured: row.featured,
          order: row.order,
          sourceId: String(row._id),
        },
      });
    }
    for (const row of offers as any[]) {
      await this.upsert('offer', 'PlatformOffer', track('PlatformOffer', String(row._id)), undefined, {
        code: row.code,
        name: row.title,
        description: row.description,
        priceINR: 0,
        billingPeriod: 'offer',
        active: row.status === 'active',
        metadata: { discountPercent: row.discountPercent, targetTier: row.targetTier, validTill: row.validTill },
      });
    }
    for (const row of tenantOffers as any[]) {
      await this.upsert('tenant_offer', 'Offer', track('Offer', String(row._id)), row.companyId, {
        code: String(row._id),
        name: row.title,
        description: row.description,
        priceINR: 0,
        billingPeriod: 'offer',
        active: row.status === 'active',
        metadata: {
          discount: row.discount,
          eligibility: row.eligibility,
          validFrom: row.validFrom,
          validTo: row.validTo,
          sourceId: String(row._id),
        },
      });
    }
    for (const row of promos as any[]) {
      await this.upsert('promo', 'SaaSPromo', track('SaaSPromo', String(row._id)), undefined, {
        code: row.code,
        name: row.code,
        description: row.description,
        priceINR: 0,
        billingPeriod: 'promo',
        active: row.active,
        metadata: { discountType: row.discountType, discountValue: row.discountValue, maxUses: row.maxUses, usedCount: row.usedCount },
      });
    }
    // Prune rows whose source document no longer exists (deleted plans).
    // A company-scoped rebuild only prunes that company plus global rows.
    const pruneFilter: any = { sourceKey: { $nin: [...seen] } };
    if (companyId) pruneFilter.$or = [{ companyId }, { companyId: { $exists: false } }, { companyId: null }];
    const pruned = await this.items.deleteMany(pruneFilter);
    return { success: true, kinds: KINDS, projected: seen.size, pruned: pruned.deletedCount || 0, projectedAt: new Date() };
  }

  list(q: any = {}) {
    const filter: any = {};
    if (q.kind) filter.kind = String(q.kind);
    if (q.companyId) filter.$or = [{ companyId: String(q.companyId) }, { companyId: { $exists: false } }, { companyId: null }];
    // `all` is reserved for platform admins (controller strips it for tenants).
    if (q.active !== 'false' && q.active !== 'all') filter.active = true;
    return this.items.find(filter).sort({ kind: 1, priceINR: 1 }).limit(500).lean();
  }
}
