import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { SaaSPlan, SaaSPlanDocument } from './schemas/saas-plan.schema';
import { SaaSPromo, SaaSPromoDocument } from './schemas/saas-promo.schema';
import { TenantCustomDiscount, TenantCustomDiscountDocument } from './schemas/tenant-custom-discount.schema';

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
    const count = await this.planModel.countDocuments();
    if (count === 0) {
      await this.planModel.create([
        {
          name: 'Starter Single-Location',
          code: 'starter_single',
          description: 'Single location access with unlimited vehicle management',
          priceMonthlyINR: 2999,
          priceYearlyINR: 29990,
          locationAccessMode: 'single',
          maxLocations: 1,
          features: ['Single Location (1 Branch)', 'Unlimited Vehicles', 'Full CRM & Bookings', 'Digital Rental Contracts'],
          active: true,
        },
        {
          name: 'Pro Multi-Location',
          code: 'pro_multi',
          description: 'Multi-location access up to 5 branches with team management',
          priceMonthlyINR: 7999,
          priceYearlyINR: 79990,
          locationAccessMode: 'multi',
          maxLocations: 5,
          features: ['Multi-Location (Up to 5 Branches)', 'Unlimited Vehicles', 'Team & RBAC Roles', 'AI Route Optimizer', 'Financial Ledgers'],
          active: true,
        },
        {
          name: 'Enterprise Unlimited',
          code: 'enterprise_unlimited',
          description: 'Unlimited branches, VIP priority support, and custom branding',
          priceMonthlyINR: 14999,
          priceYearlyINR: 149990,
          locationAccessMode: 'multi',
          maxLocations: 999,
          features: ['Unlimited Locations & Branches', 'Unlimited Vehicles', 'Dedicated Account Manager', 'Custom API Integrations', 'Priority 24/7 Support'],
          active: true,
        },
      ]);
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
    features?: string[];
  }) {
    const code = (dto.code || dto.name).toLowerCase().trim().replace(/[^a-z0-9]+/g, '_');
    const existing = await this.planModel.findOne({ code });
    if (existing) throw new BadRequestException(`SaaS plan with code '${code}' already exists`);

    return this.planModel.create({
      ...dto,
      code,
      active: true,
    });
  }

  async listPlansAdmin(): Promise<any[]> {
    return this.planModel.find().sort({ priceMonthlyINR: 1 }).lean();
  }

  async updatePlan(id: string, patch: Record<string, any>) {
    const plan = await this.planModel.findByIdAndUpdate(id, { $set: patch }, { new: true });
    if (!plan) throw new NotFoundException('SaaS Plan not found');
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
