import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { SaaSPlan, SaaSPlanDocument } from './schemas/saas-plan.schema';
import { SaaSPromo, SaaSPromoDocument } from './schemas/saas-promo.schema';
import { TenantCustomDiscount, TenantCustomDiscountDocument } from './schemas/tenant-custom-discount.schema';
import { invalidateTenantCache } from '../common/security/tenant-cache';
import {
  RECOMMENDED,
  SUBSCRIPTION_FEATURES,
  SUBSCRIPTION_LIMITS,
  getFeatureCataloguePayload,
} from './feature-catalogue';

export { RECOMMENDED, SUBSCRIPTION_FEATURES, SUBSCRIPTION_LIMITS } from './feature-catalogue';

@Injectable()
export class SaasPlanAdminService implements OnModuleInit {
  constructor(
    @InjectModel(SaaSPlan.name) private planModel: Model<SaaSPlanDocument>,
    @InjectModel(SaaSPromo.name) private promoModel: Model<SaaSPromoDocument>,
    @InjectModel(TenantCustomDiscount.name) private customDiscountModel: Model<TenantCustomDiscountDocument>,
  ) {}

  async onModuleInit() {
    await this.seedDefaultPlans();
  }

  /**
   * Seed default SaaS plans if database has no plans
   */
  async seedDefaultPlans() {
    const definitions = [
      {
        name: 'Starter Single-Location',
        code: 'starter_single',
        description: 'Single location, 50 vehicles, CRM and GST invoicing',
        priceMonthlyINR: 2999,
        priceYearlyINR: 29990,
        locationAccessMode: 'single',
        maxLocations: 1,
        features: ['Single Location (1 Branch)', '50 Vehicles', 'Full CRM & Bookings', 'GST Invoices', 'Digital Rental Contracts'],
        active: true,
      },
      {
        name: 'Pro Multi-Location',
        code: 'pro_multi',
        description: 'Up to 5 branches, 250 vehicles, dispatch, online payments and API',
        priceMonthlyINR: 7999,
        priceYearlyINR: 79990,
        locationAccessMode: 'multi',
        maxLocations: 5,
        features: ['Up to 5 Branches', '250 Vehicles', 'Dispatch & Driver Duty', 'Online Payments', 'API & Webhooks', 'Custom Branding'],
        active: true,
      },
      {
        name: 'Gold Multi-Location',
        code: 'gold_multi',
        description: 'Up to 10 branches, 1,000 vehicles, e-invoice/e-way and priority support',
        priceMonthlyINR: 11999,
        priceYearlyINR: 119990,
        locationAccessMode: 'multi',
        maxLocations: 10,
        features: ['Up to 10 Branches', '1,000 Vehicles', 'E-invoice / E-way Bill', 'WhatsApp & SMS', 'Priority Support'],
        active: true,
      },
      {
        name: 'Enterprise Unlimited',
        code: 'enterprise_unlimited',
        description: 'Unlimited branches, vehicles, SSO and dedicated account manager',
        priceMonthlyINR: 14999,
        priceYearlyINR: 149990,
        locationAccessMode: 'multi',
        maxLocations: 999,
        features: ['Unlimited Branches', 'Unlimited Vehicles', 'SSO / Enterprise Identity', 'Dedicated Account Manager', 'Custom API Integrations'],
        active: true,
      },
    ];
    for (const definition of definitions) {
      const recommended = RECOMMENDED[definition.code];
      const existing: any = await this.planModel.findOne({ code: definition.code });
      if (!existing) {
        await this.planModel.create({
          ...definition,
          ...(recommended?.limits || {}),
          featureMatrix: recommended?.features || {},
        });
        continue;
      }
      // Never overwrite prices, limits or custom features. Only fill a missing
      // matrix so existing tenants become compatible with the UI immediately.
      if (!existing.featureMatrix || Object.keys(existing.featureMatrix).length === 0) {
        existing.featureMatrix = recommended?.features || {};
        await existing.save();
      }
    }
  }

  // ---- SaaS Plans CRUD ----
  async createPlan(dto: {
    name: string;
    code: string;
    description?: string;
    priceMonthlyINR: number;
    priceYearlyINR: number;
    locationAccessMode: 'single' | 'multi';
    maxLocations: number;
    maxVehicles?: number;
    maxDrivers?: number;
    maxStaff?: number;
    maxBookingsPerMonth?: number;
    maxCustomers?: number;
    maxLeads?: number;
    storageMb?: number;
    apiCallsPerMonth?: number;
    features?: string[];
    featureMatrix?: Record<string, boolean>;
  }) {
    const code = (dto.code || dto.name).toLowerCase().trim().replace(/[^a-z0-9]+/g, '_');
    const existing = await this.planModel.findOne({ code });
    if (existing) throw new BadRequestException(`SaaS plan with code '${code}' already exists`);

    return this.planModel.create({
      ...this.normalizePlanPatch(dto),
      code,
      active: true,
    });
  }

  async listPlansAdmin(): Promise<any[]> {
    return this.planModel.find().sort({ priceMonthlyINR: 1 }).lean();
  }

  async getSubscriptionMatrix() {
    const plans = await this.listPlansAdmin();
    const features = SUBSCRIPTION_FEATURES.map((f) => ({ ...f }));
    return {
      plans: plans.map((plan: any) => ({
        ...plan,
        featureMatrix: Object.fromEntries(features.map((f) => [f.key, Boolean(plan.featureMatrix?.[f.key])])),
      })),
      featureColumns: features,
      limitColumns: SUBSCRIPTION_LIMITS.map((limit) => ({ ...limit })),
      catalogue: getFeatureCataloguePayload(),
      governance: {
        writeRole: 'SUPERADMIN',
        tenantAccess: 'read-only entitlement resolution',
        notes: 'Only SuperAdmin may change plan prices, limits or feature gates. Tenant APIs consume the persisted plan but cannot write it.',
      },
    };
  }

  async applyRecommendedMatrix(codes?: string[]) {
    const wanted = Array.isArray(codes) && codes.length ? new Set(codes.map(String)) : null;
    const updated: string[] = [];
    for (const [code, recommended] of Object.entries(RECOMMENDED)) {
      if (wanted && !wanted.has(code)) continue;
      const plan: any = await this.planModel.findOne({ code });
      if (!plan) continue;
      plan.set({
        ...recommended.limits,
        featureMatrix: {
          ...Object.fromEntries(SUBSCRIPTION_FEATURES.map((f) => [f.key, false])),
          ...recommended.features,
        },
      });
      plan.version = Number(plan.version || 1) + 1;
      await plan.save();
      updated.push(code);
    }
    if (updated.length) invalidateTenantCache();
    return { success: true, updated, message: `Applied recommended limit/feature matrix to ${updated.length} plan(s).` };
  }

  private normalizePlanPatch(patch: Record<string, any>) {
    const planLimitKeys = SUBSCRIPTION_LIMITS.map((limit) => limit.key);
    const allowed = new Set([
      'name', 'code', 'description', 'priceMonthlyINR', 'priceYearlyINR',
      'locationAccessMode', ...planLimitKeys,
      'features', 'featureMatrix', 'active', 'razorpayPlanIdMonthly', 'razorpayPlanIdYearly',
    ]);
    const numericKeys = new Set(['priceMonthlyINR', 'priceYearlyINR', ...planLimitKeys]);
    const out: Record<string, any> = {};
    for (const [key, value] of Object.entries(patch || {})) {
      if (!allowed.has(key)) continue;
      if (key === 'featureMatrix') {
        const matrix: Record<string, boolean> = {};
        for (const feature of SUBSCRIPTION_FEATURES) {
          matrix[feature.key] = Boolean((value as any)?.[feature.key]);
        }
        out.featureMatrix = matrix;
      } else if (numericKeys.has(key)) {
        const num = Number(value);
        if (!Number.isFinite(num) || num < 0) throw new BadRequestException(`${key} must be a non-negative number`);
        out[key] = num;
      } else if (key === 'features') {
        out.features = Array.isArray(value) ? value.map(String).slice(0, 100) : [];
      } else if (key === 'locationAccessMode') {
        if (!['single', 'multi'].includes(String(value))) throw new BadRequestException('locationAccessMode must be single or multi');
        out[key] = value;
      } else if (key === 'active') {
        out.active = Boolean(value);
      } else if (value !== undefined) {
        out[key] = typeof value === 'string' ? value : String(value);
      }
    }
    if (out.code) out.code = String(out.code).toLowerCase().trim().replace(/[^a-z0-9]+/g, '_');
    return out;
  }

  async updatePlan(id: string, patch: Record<string, any>) {
    // Plan edits are versioned so a subscription/invoice can prove which
    // commercial snapshot it was sold under.
    const safePatch = this.normalizePlanPatch(patch);
    const plan = await this.planModel.findByIdAndUpdate(
      id,
      { $set: safePatch, $inc: { version: 1 } },
      { new: true },
    );
    if (!plan) throw new NotFoundException('SaaS Plan not found');
    invalidateTenantCache();
    return plan;
  }

  // ---- Promotional Offers CRUD ----
  async createPromo(dto: {
    code: string;
    discountType: 'percentage' | 'flat';
    discountValue: number;
    validUntil?: Date;
    maxUses?: number;
    description?: string;
  }) {
    const code = dto.code.trim().toUpperCase();
    const existing = await this.promoModel.findOne({ code });
    if (existing) throw new BadRequestException(`Promo code '${code}' already exists`);

    return this.promoModel.create({
      ...dto,
      code,
      active: true,
    });
  }

  async listPromosAdmin(): Promise<any[]> {
    return this.promoModel.find().sort({ createdAt: -1 }).lean();
  }

  async updatePromo(id: string, patch: Record<string, any>) {
    const promo = await this.promoModel.findByIdAndUpdate(id, { $set: patch }, { new: true });
    if (!promo) throw new NotFoundException('Promo code not found');
    return promo;
  }

  // ---- Person-Specific Targeted Custom Discounts CRUD ----
  async createCustomDiscount(dto: {
    adminEmail: string;
    companyId: string;
    discountPercentage?: number;
    customPriceMonthly?: number;
    reason?: string;
    createdBy?: string;
  }) {
    const email = dto.adminEmail.toLowerCase().trim();
    if (!email) throw new BadRequestException('Admin email is required');
    if (!dto.companyId) throw new BadRequestException('companyId is required');

    const existing = await this.customDiscountModel.findOne({ companyId: dto.companyId });
    if (existing) {
      Object.assign(existing, { ...dto, adminEmail: email, active: true });
      await existing.save();
      return existing;
    }
    return this.customDiscountModel.create({
      ...dto,
      adminEmail: email,
      active: true,
    });
  }

  async listCustomDiscountsAdmin(): Promise<any[]> {
    return this.customDiscountModel.find().sort({ createdAt: -1 }).lean();
  }
}
