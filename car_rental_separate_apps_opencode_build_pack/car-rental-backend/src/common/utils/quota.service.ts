import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Tenant, TenantDocument } from '../../tenants/schemas/tenant.schema';
import { PlatformSettings, PlatformSettingsDocument } from '../../superadmin/schemas/platform-settings.schema';
import { SaaSPlan, SaaSPlanDocument } from '../../saas-billing/schemas/saas-plan.schema';
import { entitlementsCache } from '../security/tenant-cache';

export type QuotaResource =
  | 'vehicle'
  | 'driver'
  | 'staff'
  | 'branch'
  | 'booking'
  | 'customer'
  | 'lead';

const RESOURCE_LABEL: Record<QuotaResource, string> = {
  vehicle: 'vehicles',
  driver: 'drivers',
  staff: 'staff accounts',
  branch: 'locations',
  booking: 'bookings this month',
  customer: 'customers',
  lead: 'leads',
};

/**
 * Central SaaS quota enforcement. Every creation path must call this so plan
 * limits are real, not just numbers stored on the tenant document.
 */
@Injectable()
export class QuotaService {
  constructor(
    @InjectModel(Tenant.name) private tenants: Model<TenantDocument>,
    @InjectModel(PlatformSettings.name) private platform: Model<PlatformSettingsDocument>,
    @InjectModel(SaaSPlan.name) private plans: Model<SaaSPlanDocument>,
  ) {}

  private isPaidActive(tenant: any): boolean {
    return Boolean(
      tenant &&
      tenant.status === 'active' &&
      (!tenant.subscriptionExpiresAt || new Date(tenant.subscriptionExpiresAt).getTime() > Date.now()),
    );
  }

  private planLimit(plan: any, resource: QuotaResource): number | null {
    if (!plan) return null;
    if (resource === 'vehicle') return Number(plan.maxVehicles ?? 0);
    if (resource === 'driver') return Number(plan.maxDrivers ?? 0);
    if (resource === 'staff') return Number(plan.maxStaff ?? 0);
    if (resource === 'branch') return Number(plan.maxLocations ?? 0);
    if (resource === 'booking') return Number(plan.maxBookingsPerMonth ?? 0);
    if (resource === 'customer') return Number(plan.maxCustomers ?? 0);
    if (resource === 'lead') return Number(plan.maxLeads ?? 0);
    return null;
  }

  private trialLimit(tenant: any, resource: QuotaResource, config: any): number {
    const custom =
      resource === 'vehicle' ? tenant.customTrialVehicleLimit :
      resource === 'driver' ? tenant.customTrialDriverLimit :
      resource === 'staff' ? tenant.customTrialStaffLimit :
      resource === 'branch' ? tenant.customTrialBranchLimit :
      resource === 'booking' ? tenant.customTrialBookingLimit :
      undefined;
    if (Number.isFinite(Number(custom)) && Number(custom) >= 0) return Number(custom);

    if (resource === 'vehicle') return Number(config?.trialVehicleLimit ?? 3);
    if (resource === 'driver') return Number(config?.trialDriverLimit ?? 2);
    if (resource === 'staff') return Number(config?.trialStaffLimit ?? 2);
    if (resource === 'branch') return Number(config?.trialBranchLimit ?? 1);
    if (resource === 'booking') return Number(config?.trialBookingLimit ?? 10);
    if (resource === 'customer') return Number(config?.defaultTrialCustomerLimit ?? 25);
    if (resource === 'lead') return Number(config?.defaultTrialLeadLimit ?? 30);
    return 0;
  }

  private overrideKey(resource: QuotaResource): string {
    if (resource === 'booking') return 'bookingsPerMonth';
    if (resource === 'customer') return 'customers';
    if (resource === 'lead') return 'leads';
    if (resource === 'branch') return 'branches';
    return `${resource}s`;
  }

  private limitFor(tenant: any, resource: QuotaResource, config: any): number {
    const override = tenant?.limitOverrides?.[this.overrideKey(resource)];
    if (Number.isFinite(Number(override)) && Number(override) >= 0) return Number(override);

    if (this.isPaidActive(tenant)) {
      // Plan lookup is async and handled by assertCanAdd/snapshot. A paid
      // tenant without a resolved plan is treated as unlimited.
      return 0;
    }

    return this.trialLimit(tenant, resource, config);
  }

  private async currentCount(companyId: string, resource: QuotaResource, db: any): Promise<number> {
    if (resource === 'vehicle') return db.collection('vehicles').countDocuments({ companyId });
    if (resource === 'driver') return db.collection('drivers').countDocuments({ companyId, status: { $ne: 'deleted' } });
    if (resource === 'branch') return db.collection('branches').countDocuments({ companyId, status: { $ne: 'deleted' } });
    if (resource === 'customer') return db.collection('customers').countDocuments({ companyId });
    if (resource === 'lead') return db.collection('leads').countDocuments({ companyId });
    if (resource === 'booking') {
      const start = new Date();
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
      return db.collection('bookings').countDocuments({ companyId, createdAt: { $gte: start } });
    }
    return db.collection('users').countDocuments({ companyId, role: { $ne: 'CUSTOMER' }, status: { $ne: 'inactive' } });
  }

  private async entitlementBundle(companyId: string): Promise<any> {
    let bundle: any = entitlementsCache.get(String(companyId));
    if (!bundle) {
      const tenant: any = await this.tenants.findOne({ companyId }).lean();
      let plan: any = null;
      if (tenant?.currentPlanId) {
        plan = await this.plans.findById(tenant.currentPlanId).lean().catch(() => null);
        if (!plan) plan = await this.plans.findOne({ code: tenant.currentPlanId }).lean();
      }
      const flagRows: any[] = await this.tenants.db
        .collection('featureflags')
        .find({ companyId })
        .toArray()
        .catch(() => []);
      const flags: Record<string, boolean> = {};
      for (const row of flagRows) flags[String(row.key)] = Boolean(row.enabled);
      bundle = {
        tenantOverrides: tenant?.featureOverrides || {},
        planFeatures: plan?.featureMatrix || {},
        flags,
      };
      entitlementsCache.set(String(companyId), bundle);
    }
    return bundle;
  }

  private async branchFeatureOverrides(companyId: string, branchId?: string): Promise<Record<string, boolean>> {
    if (!branchId || branchId === 'all') return {};
    try {
      const branchConfig: any = await this.tenants.db
        .collection('branchconfigs')
        .findOne({ companyId, branchId: String(branchId) }, { projection: { featureOverrides: 1 } });
      return branchConfig?.featureOverrides || {};
    } catch {
      return {};
    }
  }

  private resolveFeatureFromBundle(
    bundle: any,
    branchOverrides: Record<string, boolean>,
    key: string,
  ): boolean {
    for (const source of [bundle.tenantOverrides, branchOverrides, bundle.planFeatures, bundle.flags]) {
      if (source && source[key] !== undefined && source[key] !== null) return Boolean(source[key]);
    }
    return false;
  }

  /**
   * Single feature resolver (S6). Precedence:
   * tenant override > branch override > plan matrix > legacy company flag > default(false).
   * Cached per company for 30s and cleared by invalidateTenantCache() (which
   * also publishes across pods when Redis is available).
   */
  async resolveFeature(companyId: string, key: string, branchId?: string): Promise<boolean> {
    const bundle = await this.entitlementBundle(companyId);
    const branchOverrides = await this.branchFeatureOverrides(companyId, branchId);
    return this.resolveFeatureFromBundle(bundle, branchOverrides, key);
  }

  /**
   * Effective feature map for UI gates — uses the exact same precedence as
   * resolveFeature so frontend visibility and backend enforcement cannot drift.
   */
  async resolveFeatures(companyId: string, branchId?: string): Promise<Record<string, boolean>> {
    const bundle = await this.entitlementBundle(companyId);
    const branchOverrides = await this.branchFeatureOverrides(companyId, branchId);
    const keys = new Set<string>([
      ...Object.keys(bundle.tenantOverrides || {}),
      ...Object.keys(branchOverrides || {}),
      ...Object.keys(bundle.planFeatures || {}),
      ...Object.keys(bundle.flags || {}),
    ]);
    const out: Record<string, boolean> = {};
    for (const key of keys) {
      out[key] = this.resolveFeatureFromBundle(bundle, branchOverrides, key);
    }
    return out;
  }

  async featureEnabled(companyId: string, key: string): Promise<boolean | null> {
    const tenant: any = await this.tenants.findOne({ companyId }).lean();
    if (!tenant) return null;
    if (tenant.featureOverrides && tenant.featureOverrides[key] !== undefined) {
      return Boolean(tenant.featureOverrides[key]);
    }
    let plan: any = null;
    if (tenant.currentPlanId) {
      plan = await this.plans.findById(tenant.currentPlanId).lean().catch(() => null);
      if (!plan) plan = await this.plans.findOne({ code: tenant.currentPlanId }).lean();
    }
    if (plan?.featureMatrix && plan.featureMatrix[key] !== undefined) {
      return Boolean(plan.featureMatrix[key]);
    }
    return null;
  }

  async assertRevenue(companyId: string, amount: number): Promise<void> {
    if (!companyId || !Number.isFinite(Number(amount)) || Number(amount) <= 0) return;
    const tenant: any = await this.tenants.findOne({ companyId }).lean();
    if (!tenant || this.isPaidActive(tenant)) return;
    const config: any = await this.platform.findOne({ configKey: 'global_config' }).lean();
    const override = tenant.limitOverrides?.monthlyRevenueINR;
    const custom = tenant.customTrialMonthlyRevenueCapINR;
    const limit = Number.isFinite(Number(override)) && Number(override) >= 0
      ? Number(override)
      : Number.isFinite(Number(custom)) && Number(custom) >= 0
        ? Number(custom)
        : Number(config?.defaultTrialMonthlyRevenueCapINR ?? 0);
    if (!Number.isFinite(limit) || limit <= 0) return;
    const start = new Date();
    start.setDate(1);
    start.setHours(0, 0, 0, 0);
    const rows: any[] = await (this.tenants as any).db.collection('payments').aggregate([
      { $match: { companyId, status: 'Paid', createdAt: { $gte: start } } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]).toArray();
    const used = Number(rows?.[0]?.total || 0);
    if (used + Number(amount) > limit) {
      throw new ForbiddenException(
        `Trial monthly revenue cap reached: ₹${used.toLocaleString('en-IN')} of ₹${limit.toLocaleString('en-IN')}. Upgrade the plan to collect more.`,
      );
    }
  }

  async assertCanAdd(companyId: string, resource: QuotaResource, increment = 1): Promise<void> {
    if (!companyId) return;
    const tenant: any = await this.tenants.findOne({ companyId }).lean();
    if (!tenant) return;
    const config: any = await this.platform.findOne({ configKey: 'global_config' }).lean();

    const override = tenant.limitOverrides?.[this.overrideKey(resource)];
    const hasOverride = Number.isFinite(Number(override)) && Number(override) >= 0;
    let limit = hasOverride ? Number(override) : this.limitFor(tenant, resource, config);
    if (!hasOverride && this.isPaidActive(tenant) && tenant.currentPlanId) {
      const plan: any = await this.plans.findById(tenant.currentPlanId).lean().catch(() => null);
      const planLimit = this.planLimit(plan, resource);
      if (planLimit !== null) limit = planLimit;
      // A paid legacy tenant without a plan document has no artificial cap.
      if (!plan) limit = 0;
    }

    if (!Number.isFinite(limit) || limit <= 0) return; // 0 = unlimited
    const count = await this.currentCount(companyId, resource, (this.tenants as any).db);
    if (count + Math.max(1, increment) > limit) {
      throw new ForbiddenException(
        `Plan limit reached: ${count}/${limit} ${RESOURCE_LABEL[resource]}. Upgrade the workspace plan to add more.`,
      );
    }
  }

  async snapshot(companyId: string): Promise<any> {
    const tenant: any = await this.tenants.findOne({ companyId }).lean();
    const config: any = await this.platform.findOne({ configKey: 'global_config' }).lean();
    let plan: any = null;
    if (tenant?.currentPlanId) {
      plan = await this.plans.findById(tenant.currentPlanId).lean().catch(() => null);
      if (!plan) plan = await this.plans.findOne({ code: tenant.currentPlanId }).lean();
    }
    const limits: Record<string, number> = {};
    const usage: Record<string, number> = {};
    for (const resource of ['vehicle', 'driver', 'staff', 'branch', 'booking', 'customer', 'lead'] as QuotaResource[]) {
      const override = tenant?.limitOverrides?.[this.overrideKey(resource)];
      const hasOverride = Number.isFinite(Number(override)) && Number(override) >= 0;
      let limit = hasOverride ? Number(override) : this.limitFor(tenant ?? {}, resource, config);
      if (!hasOverride && this.isPaidActive(tenant) && plan) {
        const p = this.planLimit(plan, resource);
        if (p !== null) limit = p;
      }
      limits[resource] = limit;
      usage[resource] = await this.currentCount(companyId, resource, (this.tenants as any).db);
    }
    return { tenant, plan, limits, usage };
  }
}
