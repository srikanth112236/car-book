import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { SaaSPlan, SaaSPlanDocument } from './schemas/saas-plan.schema';
import { SaaSPromo, SaaSPromoDocument } from './schemas/saas-promo.schema';
import { TenantCustomDiscount, TenantCustomDiscountDocument } from './schemas/tenant-custom-discount.schema';
import { SaasSubscriptionPayment, SaasSubscriptionPaymentDocument } from './schemas/saas-subscription-payment.schema';
import { SaasSubscription, SaasSubscriptionDocument } from './schemas/saas-subscription.schema';
import { SaasInvoice, SaasInvoiceDocument } from './schemas/saas-invoice.schema';
import { SaasCreditNote, SaasCreditNoteDocument } from './schemas/saas-credit-note.schema';
import { SaasWebhookEvent, SaasWebhookEventDocument } from './schemas/saas-webhook-event.schema';
import { SaasChangeOrder, SaasChangeOrderDocument } from './schemas/saas-change-order.schema';
import { SaasDunningAttempt, SaasDunningAttemptDocument } from './schemas/saas-dunning-attempt.schema';
import { SaasPromoRedemption, SaasPromoRedemptionDocument } from './schemas/saas-promo-redemption.schema';
import { RazorpayService } from '../payments/razorpay.service';
import { CounterService } from '../common/utils/counter.service';
import { Branch, BranchDocument } from '../settings/schemas/branch.schema';
import { CompanySettings, CompanySettingsDocument } from '../settings/schemas/company-settings.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { invalidateTenantCache } from '../common/security/tenant-cache';

import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Lead, LeadDocument } from '../crm/schemas/lead.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { RentalPackage, PackageDocument } from '../bookings/schemas/package.schema';
import { PlatformSettings, PlatformSettingsDocument } from '../superadmin/schemas/platform-settings.schema';
import { EventsService } from '../events/events.service';
import { QuotaService } from '../common/utils/quota.service';
import { assertBranchAccess } from '../common/utils/scope.util';
import {
  SUBSCRIPTION_FEATURES,
  SUBSCRIPTION_LIMITS,
  getFeatureCataloguePayload,
  resolveLimitOverride,
} from './feature-catalogue';

@Injectable()
export class SaasTenantBillingService {
  constructor(
    @InjectModel(Tenant.name) private tenantModel: Model<TenantDocument>,
    @InjectModel(SaaSPlan.name) private planModel: Model<SaaSPlanDocument>,
    @InjectModel(SaaSPromo.name) private promoModel: Model<SaaSPromoDocument>,
    @InjectModel(TenantCustomDiscount.name) private customDiscountModel: Model<TenantCustomDiscountDocument>,
    @InjectModel(SaasSubscriptionPayment.name) private paymentModel: Model<SaasSubscriptionPaymentDocument>,
    @InjectModel(SaasSubscription.name) private subscriptionModel: Model<SaasSubscriptionDocument>,
    @InjectModel(SaasInvoice.name) private invoiceModel: Model<SaasInvoiceDocument>,
    @InjectModel(SaasCreditNote.name) private creditNoteModel: Model<SaasCreditNoteDocument>,
    @InjectModel(SaasWebhookEvent.name) private webhookEventModel: Model<SaasWebhookEventDocument>,
    @InjectModel(SaasChangeOrder.name) private changeOrders: Model<SaasChangeOrderDocument>,
    @InjectModel(SaasDunningAttempt.name) private dunningAttempts: Model<SaasDunningAttemptDocument>,
    @InjectModel(SaasPromoRedemption.name) private promoRedemptions: Model<SaasPromoRedemptionDocument>,
    @InjectModel(Branch.name) private branchModel: Model<BranchDocument>,
    @InjectModel(CompanySettings.name) private companySettingsModel: Model<CompanySettingsDocument>,
    @InjectModel(Vehicle.name) private vehicleModel: Model<VehicleDocument>,
    @InjectModel(Customer.name) private customerModel: Model<CustomerDocument>,
    @InjectModel(Lead.name) private leadModel: Model<LeadDocument>,
    @InjectModel(Driver.name) private driverModel: Model<DriverDocument>,
    @InjectModel(Booking.name) private bookingModel: Model<BookingDocument>,
    @InjectModel(RentalPackage.name) private packageModel: Model<PackageDocument>,
    @InjectModel(PlatformSettings.name) private platformSettingsModel: Model<PlatformSettingsDocument>,
    private razorpay: RazorpayService,
    private events: EventsService,
    private counters: CounterService,
    private quotas: QuotaService,
  ) {}

  async getOnboardingState(u: AuthUser) {
    const tenant: any = await this.tenantModel
      .findOne({ companyId: u.companyId })
      .select('onboardingCompleted onboardingStep onboardingChecklist')
      .lean();
    return {
      completed: Boolean(tenant?.onboardingCompleted),
      step: Number(tenant?.onboardingStep || 1),
      checklist: tenant?.onboardingChecklist || {},
    };
  }

  async updateOnboardingState(u: AuthUser, body: { step?: number; checklist?: Record<string, any> }) {
    const update: any = {};
    if (body?.step !== undefined) {
      const step = Number(body.step);
      if (!Number.isFinite(step) || step < 1 || step > 20) {
        throw new BadRequestException('step must be between 1 and 20');
      }
      update.onboardingStep = Math.floor(step);
    }
    if (body?.checklist && typeof body.checklist === 'object') {
      update.onboardingChecklist = body.checklist;
    }
    if (Object.keys(update).length === 0) {
      return this.getOnboardingState(u);
    }
    await this.tenantModel.updateOne({ companyId: u.companyId }, { $set: update });
    return this.getOnboardingState(u);
  }

  /**
   * Complete First-Time Admin Onboarding Wizard
   */
  async completeOnboarding(u: AuthUser, dto?: any) {
    const tenant = await this.tenantModel.findOne({ companyId: u.companyId });
    if (tenant) {
      tenant.onboardingCompleted = true;
      tenant.onboardingStep = 20;
      await tenant.save();
    }

    if (Array.isArray(dto?.enabledAssetClasses)) {
      const known = ['car', 'bike', 'threeWheeler', 'tempo', 'bus', 'truck', 'trailer', 'jcb', 'crane', 'equipment'];
      const enabled = Array.from(
        new Set(dto.enabledAssetClasses.map((code: any) => String(code)).filter((code: string) => known.includes(code))),
      );
      await this.companySettingsModel.findOneAndUpdate(
        { companyId: u.companyId },
        { $set: { enabledAssetClasses: enabled } },
        { upsert: true, new: true },
      );
    }

    // Create primary default location branch for company if missing
    const existingDefault = await this.branchModel.findOne({ companyId: u.companyId, isDefault: true });
    if (!existingDefault) {
      const br = dto?.defaultBranch || {};
      await this.branchModel.create({
        companyId: u.companyId,
        name: br.name || 'Hyderabad Main Hub',
        code: br.code || 'HYD-01',
        city: br.city || 'Hyderabad',
        address: br.address || 'Hitec City Main Road',
        phone: br.phone || '+91 98765 43210',
        isDefault: true,
        active: true,
      });
    }

    return { success: true, onboardingCompleted: true };
  }

  /**
   * Safe Freeze Lifecycle Handler - Retains 100% of operational data
   */
  async wipeExpiredTenantData(companyId: string) {
    // SAFE MODE: Data is never wiped. It is preserved in Freeze Mode.
    return { success: true, message: `Operational data for company ${companyId} preserved in Freeze Mode.` };
  }

  /**
   * Check & Enforce Trial Expiration, 7-Day Warning Alerts, and Safe Freeze Lifecycle
   */
  async checkAndEnforceTenantLifecycle(u: AuthUser) {
    const tenant = await this.tenantModel.findOne({ companyId: u.companyId });
    if (!tenant) return { status: 'unknown' };

    const globalConfig = await this.platformSettingsModel.findOne({ configKey: 'global_config' }).lean();
    const warningDays = globalConfig?.warningNoticeDays ?? 7;
    const graceDays = globalConfig?.gracePeriodDays ?? 3;

    // Active paid subscriptions check
    const isPaidActive = tenant.status === 'active' && tenant.subscriptionExpiresAt && new Date(tenant.subscriptionExpiresAt) > new Date();

    // Trial/subscription deadline, regardless of current trial status.
    const subExpDate = tenant.subscriptionExpiresAt ? new Date(tenant.subscriptionExpiresAt).getTime() : 0;
    const trialExpDate = tenant.trialExpiresAt ? new Date(tenant.trialExpiresAt).getTime() : 0;
    const expDate = subExpDate > 0 && !isPaidActive ? new Date(subExpDate) : trialExpDate > 0 && !isPaidActive ? new Date(trialExpDate) : null;
    const now = Date.now();

    // 1. 7-Day Pre-Expiry Notification Check (Daily once) — in-app only (no SMTP installed).
    if (expDate) {
      const msUntilExp = new Date(expDate).getTime() - now;
      if (msUntilExp > 0 && msUntilExp <= warningDays * 86400000) {
        const lastSent = tenant.lastExpiryAlertSentAt ? new Date(tenant.lastExpiryAlertSentAt).getTime() : 0;
        if (now - lastSent > 24 * 3600 * 1000) {
          tenant.lastExpiryAlertSentAt = new Date();
          await tenant.save();
          const daysLeft = Math.max(1, Math.ceil(msUntilExp / 86400000));
          this.events.publish(
            'billing.trial_expiring_soon',
            u.companyId,
            {
              summary: `${daysLeft} day${daysLeft === 1 ? '' : 's'} left before your trial/subscription expires on ${new Date(expDate).toLocaleDateString()}.`,
              expiresAt: String(tenant.subscriptionExpiresAt || tenant.trialExpiresAt || ''),
              daysLeft,
            },
            `trial-expiring:${u.companyId}:${Math.floor(now / 86400000)}`,
          );
        }
      }
    }

    // 2. Trial Expiration & Subscription Expiration -> Freeze Mode (NEVER WIPE)
    const trialExp = tenant.trialExpiresAt ? new Date(tenant.trialExpiresAt).getTime() : 0;
    const subExp = tenant.subscriptionExpiresAt ? new Date(tenant.subscriptionExpiresAt).getTime() : 0;

    const isTrialExpired = trialExp > 0 && now > trialExp && tenant.status !== 'active';
    const isSubExpired = subExp > 0 && now > subExp && !isPaidActive;

    if (isTrialExpired || isSubExpired) {
      if (tenant.status !== 'frozen' && tenant.status !== 'suspended') {
        tenant.status = 'frozen';
        if (!tenant.gracePeriodStartedAt) {
          tenant.gracePeriodStartedAt = new Date();
        }
        await tenant.save();
        invalidateTenantCache(tenant.companyId);
      }
    }

    return { status: tenant.status, tenant };
  }

  /**
   * Background sweep: apply lifecycle rules (expiry warnings + safe freeze)
   * to every tenant. Invoked by the scheduler; never throws for one bad tenant.
   */
  async enforceAllTenantLifecycles(): Promise<{ checked: number; failed: number }> {
    const tenants = await this.tenantModel
      .find({ companyId: { $ne: 'platform_global' } })
      .select('companyId')
      .lean();
    let failed = 0;
    for (const t of tenants as any[]) {
      try {
        await this.checkAndEnforceTenantLifecycle({ companyId: t.companyId } as AuthUser);
      } catch {
        failed += 1;
      }
    }
    return { checked: tenants.length, failed };
  }

  /**
   * Fetch Tenant Admin's Current Subscription & Quota Usage
   */
  async getMySubscription(u: AuthUser) {
    await this.checkAndEnforceTenantLifecycle(u);
    let tenant = await this.tenantModel.findOne({ companyId: u.companyId }).lean();

    const globalConfig = await this.platformSettingsModel.findOne({ configKey: 'global_config' }).lean();
    const warningDays = globalConfig?.warningNoticeDays ?? 7;
    const graceDays = globalConfig?.gracePeriodDays ?? 3;
    const trialLimit = tenant?.customTrialBookingLimit ?? globalConfig?.trialBookingLimit ?? 10;
    const whitelistedRoutes = globalConfig?.whitelistedRoutes || ['/saas', '/auth', '/onboarding', '/tours', '/settings/export', '/tenant-support'];
    const whitelistedActions = globalConfig?.whitelistedActions || ['pay', 'export', 'support', 'logout', 'view'];

    if (!tenant) {
      // Fallback for SuperAdmin platform account
      if (u.isPlatformSuperAdmin) {
        return {
          tenant: {
            name: 'Platform SuperAdmin Master',
            companyId: u.companyId || 'company_platform',
            adminEmail: u.email,
            status: 'active',
            locationAccessMode: 'multi',
            locationLimit: 999,
            trialFeePaid: true,
            onboardingCompleted: true,
            trialExpiresAt: null,
            subscriptionExpiresAt: null,
          },
          quotaUsage: {
            branchesUsed: 0,
            branchLimit: 999999,
            vehiclesUsed: 0,
            vehicleLimit: 'Unlimited',
            bookingsUsed: 0,
            trialBookingLimit: 999999,
          },
          currentPlan: { name: 'Platform Master Control', locationAccessMode: 'multi', maxLocations: 999 },
          customDiscount: null,
          trialTimer: { trialActive: false, daysLeft: 0, hoursLeft: 0, msLeft: 0, expired: false, gracePeriodActive: false, graceMsLeft: 0 },
          isFrozen: false,
          isLockedOut: false,
          daysPastExpiry: 0,
          graceDays,
          whitelistedRoutes,
          whitelistedActions,
        };
      }

      // Auto-create tenant record for existing admin accounts if missing
      const companyId = u.companyId || `comp_${u.sub || Date.now()}`;
      const slug = `company-${Date.now().toString(36)}`;
      const trial = await this.trialConfig();
      const created = await this.tenantModel.create({
        name: u.name || 'My Rental Company',
        slug,
        companyId,
        adminEmail: u.email,
        adminUserId: u.sub,
        status: 'trial_active',
        locationAccessMode: 'single',
        locationLimit: 1,
        trialFeePaid: true,
        onboardingCompleted: false,
        trialExpiresAt: new Date(Date.now() + trial.trialDurationDays * 24 * 3600 * 1000),
      });
      tenant = created.toObject();
    }

    const branchCount = await this.branchModel.countDocuments({ companyId: u.companyId });
    const vehicleCount = await this.vehicleModel.countDocuments({ companyId: u.companyId });
    const bookingCount = await this.bookingModel.countDocuments({ companyId: u.companyId });

    let currentPlan: any = null;
    if (tenant.currentPlanId) {
      currentPlan = await this.planModel.findById(tenant.currentPlanId).lean();
    }

    // Check for targeted custom discount for this company
    const customDiscount =
      (await this.customDiscountModel.findOne({ companyId: u.companyId, active: true }).lean()) ||
      (await this.customDiscountModel.findOne({ adminEmail: u.email.toLowerCase(), active: true }).lean());

    // Calculate trial timer state & grace period
    const now = Date.now();
    const trialExp = tenant.trialExpiresAt ? new Date(tenant.trialExpiresAt).getTime() : 0;
    const subExp = tenant.subscriptionExpiresAt ? new Date(tenant.subscriptionExpiresAt).getTime() : 0;
    const expDateMs = subExp > 0 ? subExp : trialExp;

    const msLeft = Math.max(0, expDateMs - now);
    const daysLeft = Math.floor(msLeft / (24 * 3600 * 1000));
    const hoursLeft = Math.floor((msLeft % (24 * 3600 * 1000)) / (3600 * 1000));

    const isFrozen = tenant.status === 'frozen';
    const daysPastExpiry = expDateMs > 0 && now > expDateMs ? Math.floor((now - expDateMs) / (24 * 3600 * 1000)) : 0;
    const isLockedOut = !tenant.isLockoutBypassed && (tenant.isFrozenOverride || (isFrozen && daysPastExpiry >= graceDays));

    return {
      tenant: {
        name: tenant.name,
        companyId: tenant.companyId,
        adminEmail: tenant.adminEmail,
        status: tenant.status,
        locationAccessMode: tenant.locationAccessMode,
        locationLimit: tenant.locationLimit,
        trialFeePaid: tenant.trialFeePaid,
        onboardingCompleted: tenant.onboardingCompleted ?? false,
        trialExpiresAt: tenant.trialExpiresAt,
        gracePeriodStartedAt: tenant.gracePeriodStartedAt,
        dataWipedAt: tenant.dataWipedAt,
        subscriptionExpiresAt: tenant.subscriptionExpiresAt,
      },
      quotaUsage: {
        branchesUsed: branchCount,
        branchLimit: tenant.locationAccessMode === 'single' ? 1 : (tenant.locationLimit || 5),
        vehiclesUsed: vehicleCount,
        vehicleLimit: 'Unlimited',
        bookingsUsed: bookingCount,
        trialBookingLimit: trialLimit,
      },
      currentPlan,
      customDiscount,
      trialTimer: {
        trialActive: tenant.status === 'trial_active' && msLeft > 0,
        daysLeft,
        hoursLeft,
        msLeft,
        expired: expDateMs > 0 && now >= expDateMs,
        gracePeriodActive: isFrozen && !isLockedOut,
        graceDays,
        dataWiped: false,
      },
      isFrozen,
      isLockedOut,
      daysPastExpiry,
      graceDays,
      warningDays,
      whitelistedRoutes,
      whitelistedActions,
    };
  }

  private round2(n: number): number {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  /** SaaS plan prices are displayed tax-inclusive; break out GST for the invoice. */
  private splitInclusiveTax(total: number, isInterstate: boolean) {
    const amount = Math.max(0, this.round2(total));
    const base = this.round2(amount / 1.18);
    const tax = this.round2(amount - base);
    const cgst = isInterstate ? 0 : this.round2(tax / 2);
    const sgst = isInterstate ? 0 : this.round2(tax / 2);
    const igst = isInterstate ? tax : 0;
    return { base, cgst, sgst, igst, tax };
  }

  private async taxContext(tenant: any) {
    const branch: any = await this.branchModel
      .findOne({ companyId: tenant.companyId, isDefault: true })
      .select('gstin stateCode')
      .lean();
    const platformState = String(
      process.env.PLATFORM_STATE_CODE || String(process.env.PLATFORM_GSTIN || '').slice(0, 2) || '',
    );
    const customerState = String(branch?.stateCode || '');
    const isInterstate = Boolean(platformState && customerState && platformState !== customerState);
    return {
      branch,
      isInterstate,
      placeOfSupplyStateCode: customerState || platformState || undefined,
      gstin: branch?.gstin || undefined,
    };
  }

  private webhookKey(payload: any): string {
    const entity = payload?.payload?.payment?.entity || payload?.payload?.order?.entity || {};
    return String(
      payload?.id ||
      payload?.event_id ||
      `${payload?.event || 'unknown'}:${entity?.order_id || entity?.id || 'none'}:${entity?.id || 'none'}`,
    );
  }

  private async recordWebhook(
    payload: any,
    status: 'received' | 'processed' | 'failed' | 'retry_requested' | 'ignored',
    signatureValid: boolean,
    error?: string,
    companyId?: string,
  ) {
    try {
      const entity = payload?.payload?.payment?.entity || payload?.payload?.order?.entity || {};
      await this.webhookEventModel.findOneAndUpdate(
        { dedupeKey: this.webhookKey(payload) },
        {
          $set: {
            event: String(payload?.event || 'unknown'),
            eventId: payload?.id ? String(payload.id) : undefined,
            companyId,
            orderId: entity?.order_id || entity?.id,
            paymentId: entity?.id,
            status,
            signatureValid,
            payload: payload ?? {},
            error,
            processedAt: status === 'processed' ? new Date() : undefined,
          },
          $setOnInsert: { attempts: 0 },
        },
        { upsert: true },
      );
    } catch {
      // Webhook bookkeeping must never fail the provider response.
    }
  }

  private async incrementPromo(payment: any) {
    if (!payment?.appliedPromoCode || String(payment.appliedPromoCode).startsWith('CUSTOM_VIP_')) return;
    let redemption: any = null;
    try {
      redemption = await this.promoRedemptions.create({
        companyId: payment.companyId,
        promoCode: String(payment.appliedPromoCode),
        paymentId: payment._id ? String(payment._id) : undefined,
        razorpayOrderId: payment.razorpayOrderId,
        discountAmountINR: Number(payment.discountAmountINR || 0),
        status: 'applied',
      });
    } catch (err: any) {
      // Unique (promoCode, companyId): one redemption per tenant, replay-safe.
      if (err?.code === 11000) return;
      throw err;
    }
    const updated = await this.promoModel.findOneAndUpdate(
      {
        code: payment.appliedPromoCode,
        active: true,
        $or: [
          { maxUses: { $exists: false } },
          { maxUses: null },
          { maxUses: 0 },
          { $expr: { $lt: ['$usedCount', '$maxUses'] } },
        ],
      },
      { $inc: { usedCount: 1 } },
      { new: true },
    );
    if (!updated) {
      await this.promoRedemptions.updateOne(
        { _id: redemption._id },
        { $set: { status: 'rejected' } },
      );
    }
  }

  /**
   * One activation path for verify + webhook. Prevents the two entry points from
   * drifting (different expiry, missing invoice, duplicate promo use).
   */
  private async activatePaidPlan(payment: any): Promise<{ plan: any; tenant: any; invoice: any; subscription: any } | null> {
    const plan: any = payment.planId ? await this.planModel.findById(payment.planId) : null;
    const tenant: any = await this.tenantModel.findOne({ companyId: payment.companyId });
    if (!plan || !tenant) return null;

    const days = payment.billingCycle === 'yearly' ? 365 : 30;
    const now = Date.now();
    const startMs = tenant.subscriptionExpiresAt && new Date(tenant.subscriptionExpiresAt).getTime() > now
      ? new Date(tenant.subscriptionExpiresAt).getTime()
      : now;
    const periodStart = new Date(startMs);
    const periodEnd = new Date(startMs + days * 86400000);
    const total = Math.max(0, Number(payment.amountINR) || 0);
    const taxCtx = await this.taxContext(tenant);
    const split = this.splitInclusiveTax(total, taxCtx.isInterstate);

    let invoice: any = null;
    if (payment.razorpayPaymentId) {
      invoice = await this.invoiceModel.findOne({
        companyId: payment.companyId,
        paymentId: payment.razorpayPaymentId,
      });
    }
    if (!invoice) {
      const invoiceNumber = await this.counters.next(`saas-invoice:${payment.companyId}`, 'SI-', 6);
      invoice = await this.invoiceModel.create({
        companyId: payment.companyId,
        invoiceNumber,
        planId: String(plan._id),
        planCode: plan.code,
        planName: plan.name,
        periodStart,
        periodEnd,
        lineItems: [{
          description: `SaaS subscription — ${plan.name} (${payment.billingCycle || 'monthly'})`,
          baseAmount: split.base,
          cgst: split.cgst,
          sgst: split.sgst,
          igst: split.igst,
          totalAmount: total,
        }],
        subtotal: split.base,
        discount: 0,
        cgst: split.cgst,
        sgst: split.sgst,
        igst: split.igst,
        tax: split.tax,
        total,
        status: 'paid',
        paymentId: payment.razorpayPaymentId,
        razorpayOrderId: payment.razorpayOrderId,
        issuedAt: new Date(),
        paidAt: payment.paidAt || new Date(),
        dueAt: new Date(),
        gstin: taxCtx.gstin,
        placeOfSupplyStateCode: taxCtx.placeOfSupplyStateCode,
        isInterstate: taxCtx.isInterstate,
        notes: payment.appliedPromoCode ? `Promo: ${payment.appliedPromoCode}` : undefined,
      });
    }

    const subscription = await this.subscriptionModel.findOneAndUpdate(
      { companyId: payment.companyId },
      {
        $set: {
          planId: String(plan._id),
          planCode: plan.code,
          planName: plan.name,
          status: 'active',
          billingCycle: payment.billingCycle || 'monthly',
          priceMonthlyINR: Number(plan.priceMonthlyINR) || 0,
          pricePaidINR: total,
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
          autoRenew: true,
          cancelAtPeriodEnd: false,
          lastPaymentId: payment.razorpayPaymentId,
          lastInvoiceId: String(invoice._id),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    tenant.status = 'active';
    tenant.trialFeePaid = true;
    tenant.currentPlanId = String(plan._id);
    tenant.locationAccessMode = plan.locationAccessMode;
    tenant.locationLimit = plan.maxLocations;
    tenant.subscriptionExpiresAt = periodEnd;
    await tenant.save();
    invalidateTenantCache(tenant.companyId);
    await this.incrementPromo(payment);

    return { plan, tenant, invoice, subscription };
  }

  /** Tenant-facing invoice list. */
  async getInvoices(u: AuthUser) {
    return this.invoiceModel
      .find({ companyId: u.companyId })
      .sort({ issuedAt: -1, createdAt: -1 })
      .limit(100)
      .lean();
  }

  async getInvoice(u: AuthUser, id: string) {
    const invoice = await this.invoiceModel.findOne({ _id: id, companyId: u.companyId }).lean();
    if (!invoice) throw new NotFoundException('SaaS invoice not found');
    return invoice;
  }

  /** Plan + limits + usage for the tenant billing screen and guards. */
  async getEntitlements(u: AuthUser, branchId?: string) {
    const tenant: any = await this.tenantModel.findOne({ companyId: u.companyId }).lean();
    const usageSnapshot: any = await this.quotas.snapshot(u.companyId).catch(() => null);
    let plan: any = null;
    if (tenant?.currentPlanId) {
      plan = await this.planModel.findById(tenant.currentPlanId).lean().catch(() => null);
      if (!plan) plan = await this.planModel.findOne({ code: tenant.currentPlanId }).lean();
    }
    const effectiveBranchId = branchId && branchId !== 'all' ? String(branchId) : undefined;
    if (effectiveBranchId) assertBranchAccess(u, effectiveBranchId);
    const features = await this.quotas.resolveFeatures(u.companyId, effectiveBranchId);
    const planLimits: Record<string, number> = {};
    const limits: Record<string, number> = {};
    for (const limit of SUBSCRIPTION_LIMITS) {
      const base = limit.key === 'maxLocations'
        ? Number(plan?.maxLocations ?? tenant?.locationLimit ?? 0)
        : Number((plan as any)?.[limit.key] ?? 0);
      planLimits[limit.key] = base;
      const override = resolveLimitOverride(tenant?.limitOverrides, limit);
      limits[limit.key] = override !== undefined ? override : base;
    }
    const planFeatures: Record<string, boolean> = {};
    for (const feature of SUBSCRIPTION_FEATURES) {
      planFeatures[feature.key] = Boolean(plan?.featureMatrix?.[feature.key]);
    }
    return {
      tenantStatus: tenant?.status || 'unknown',
      plan: plan ? {
        id: String(plan._id),
        code: plan.code,
        name: plan.name,
        priceMonthlyINR: plan.priceMonthlyINR,
        priceYearlyINR: plan.priceYearlyINR,
        version: plan.updatedAt,
      } : null,
      // `limits` is effective (plan default + tenant override); `planLimits`
      // is the base plan for SuperAdmin editors and comparisons.
      limits,
      planLimits,
      planFeatures,
      catalogue: getFeatureCataloguePayload(),
      branchId: effectiveBranchId || null,
      features,
      usage: usageSnapshot?.usage || {},
      overrides: {
        limits: tenant?.limitOverrides || {},
        features: tenant?.featureOverrides || {},
      },
    };
  }

  /** Superadmin-only credit note. Reverses GST proportionally. */
  async issueCreditNote(u: AuthUser, invoiceId: string, amount?: number, reason?: string, companyId?: string) {
    const targetCompanyId = companyId || u.companyId;
    const invoice: any = await this.invoiceModel.findOne({ _id: invoiceId, companyId: targetCompanyId });
    if (!invoice) throw new NotFoundException('SaaS invoice not found');
    const total = Number(invoice.total) || 0;
    const credit = Math.max(0, Math.min(Number(amount ?? total) || 0, total));
    if (credit <= 0) throw new BadRequestException('Credit note amount must be positive');
    const ratio = total > 0 ? credit / total : 0;
    const number = await this.counters.next(`saas-credit:${targetCompanyId}`, 'CN-', 6);
    const note = await this.creditNoteModel.create({
      companyId: targetCompanyId,
      creditNoteNumber: number,
      invoiceId: String(invoice._id),
      invoiceNumber: invoice.invoiceNumber,
      amount: this.round2(credit),
      cgst: this.round2(Number(invoice.cgst || 0) * ratio),
      sgst: this.round2(Number(invoice.sgst || 0) * ratio),
      igst: this.round2(Number(invoice.igst || 0) * ratio),
      tax: this.round2(Number(invoice.tax || 0) * ratio),
      reason: reason || 'Subscription adjustment',
      status: 'issued',
      issuedAt: new Date(),
      createdBy: u.email,
    });
    if (credit >= total - 0.009) {
      invoice.status = 'refunded';
      await invoice.save();
    }
    return note;
  }

  /**
   * Superadmin invoice view. Returns the latest persisted invoice, or creates a
   * pending invoice for the current plan period. No fake GSTIN or random number.
   */
  async getOrCreateInvoiceForTenant(tenantId: string) {
    let tenant: any = null;
    if (/^[a-f0-9]{24}$/i.test(String(tenantId))) tenant = await this.tenantModel.findById(tenantId);
    if (!tenant) tenant = await this.tenantModel.findOne({ companyId: tenantId });
    if (!tenant) throw new NotFoundException('Tenant not found');

    let plan: any = null;
    if (tenant.currentPlanId) {
      plan = await this.planModel.findById(tenant.currentPlanId).catch(() => null);
      if (!plan) plan = await this.planModel.findOne({ code: tenant.currentPlanId });
    }
    if (!plan) plan = await this.planModel.findOne({ code: 'starter_single' });

    let invoice: any = await this.invoiceModel
      .findOne({ companyId: tenant.companyId })
      .sort({ issuedAt: -1, createdAt: -1 });
    if (!invoice && plan) {
      const total = Number(plan.priceMonthlyINR) || 0;
      const taxCtx = await this.taxContext(tenant);
      const split = this.splitInclusiveTax(total, taxCtx.isInterstate);
      const number = await this.counters.next(`saas-invoice:${tenant.companyId}`, 'SI-', 6);
      invoice = await this.invoiceModel.create({
        companyId: tenant.companyId,
        invoiceNumber: number,
        planId: String(plan._id),
        planCode: plan.code,
        planName: plan.name,
        periodStart: new Date(),
        periodEnd: new Date(Date.now() + 30 * 86400000),
        lineItems: [{
          description: `SaaS subscription — ${plan.name}`,
          baseAmount: split.base,
          cgst: split.cgst,
          sgst: split.sgst,
          igst: split.igst,
          totalAmount: total,
        }],
        subtotal: split.base,
        cgst: split.cgst,
        sgst: split.sgst,
        igst: split.igst,
        tax: split.tax,
        total,
        status: 'issued',
        issuedAt: new Date(),
        dueAt: new Date(Date.now() + 14 * 86400000),
        gstin: taxCtx.gstin,
        placeOfSupplyStateCode: taxCtx.placeOfSupplyStateCode,
        isInterstate: taxCtx.isInterstate,
      });
    }
    if (!invoice) throw new NotFoundException('No plan or invoice available for this tenant');

    const vendorName = process.env.PLATFORM_LEGAL_NAME || 'VedaSynk Applications India Pvt Ltd';
    return {
      id: String(invoice._id),
      invoiceNumber: invoice.invoiceNumber,
      issueDate: invoice.issuedAt || invoice.createdAt,
      dueDate: invoice.dueAt,
      sacCode: invoice.sacCode || '998313',
      status: invoice.status,
      vendor: {
        companyName: vendorName,
        address: process.env.PLATFORM_ADDRESS || 'BKC Business Hub, Bandra East, Mumbai, MH 400051',
        gstin: process.env.PLATFORM_GSTIN || 'UNREGISTERED',
        supportEmail: process.env.PLATFORM_SUPPORT_EMAIL || 'support@vedasynk.com',
      },
      customer: {
        companyName: tenant.name,
        adminEmail: tenant.adminEmail,
        companyId: tenant.companyId,
        gstin: invoice.gstin || null,
      },
      lineItems: invoice.lineItems,
      pricingSummary: {
        subtotal: invoice.subtotal,
        cgst9Percent: invoice.cgst,
        sgst9Percent: invoice.sgst,
        igst18Percent: invoice.igst,
        grandTotal: invoice.total,
        currency: 'INR (₹)',
      },
      paymentStatus: invoice.status === 'paid' ? 'PAID' : 'PENDING',
      isInterstate: invoice.isInterstate,
      placeOfSupplyStateCode: invoice.placeOfSupplyStateCode,
    };
  }

  async previewPlanChange(u: AuthUser, planId: string, billingCycle: 'monthly' | 'yearly') {
    const tenant: any = await this.tenantModel.findOne({ companyId: u.companyId }).lean();
    if (!tenant) throw new NotFoundException('Tenant not found');
    const newPlan: any = await this.planModel.findById(planId).lean();
    if (!newPlan || newPlan.active === false) throw new NotFoundException('Target plan not found');
    const currentPlan: any = tenant.currentPlanId
      ? await this.planModel.findById(tenant.currentPlanId).lean().catch(() => null)
      : null;
    const sub: any = await this.subscriptionModel.findOne({ companyId: u.companyId }).lean();
    const start = sub?.currentPeriodStart ? new Date(sub.currentPeriodStart) : new Date();
    const end = sub?.currentPeriodEnd
      ? new Date(sub.currentPeriodEnd)
      : tenant.subscriptionExpiresAt
        ? new Date(tenant.subscriptionExpiresAt)
        : new Date(Date.now() + 30 * 86400000);
    const totalMs = Math.max(1, end.getTime() - start.getTime());
    const remainingMs = Math.max(0, Math.min(totalMs, end.getTime() - Date.now()));
    const ratio = remainingMs / totalMs;
    const currentPrice = Number(
      billingCycle === 'yearly' ? currentPlan?.priceYearlyINR ?? 0 : currentPlan?.priceMonthlyINR ?? 0,
    );
    const newPrice = Number(
      billingCycle === 'yearly' ? newPlan.priceYearlyINR ?? 0 : newPlan.priceMonthlyINR ?? 0,
    );
    const credit = this.round2(currentPrice * ratio);
    const charge = this.round2(newPrice * ratio);
    return {
      fromPlan: currentPlan ? { id: String(currentPlan._id), name: currentPlan.name, code: currentPlan.code } : null,
      toPlan: { id: String(newPlan._id), name: newPlan.name, code: newPlan.code },
      billingCycle,
      periodStart: start,
      periodEnd: end,
      remainingDays: Math.max(0, Math.ceil(remainingMs / 86400000)),
      currentPrice,
      newPrice,
      creditAmountINR: credit,
      chargeAmountINR: charge,
      amountDueINR: this.round2(Math.max(0, charge - credit)),
      creditIfDowngradeINR: this.round2(Math.max(0, credit - charge)),
    };
  }

  async createChangeOrder(u: AuthUser, planId: string, billingCycle: 'monthly' | 'yearly') {
    const preview: any = await this.previewPlanChange(u, planId, billingCycle);
    const tenant: any = await this.tenantModel.findOne({ companyId: u.companyId }).lean();
    return this.changeOrders.create({
      companyId: u.companyId,
      fromPlanId: preview.fromPlan?.id,
      toPlanId: planId,
      billingCycle,
      effectiveAt: new Date(),
      creditAmountINR: preview.creditAmountINR,
      chargeAmountINR: preview.chargeAmountINR,
      amountDueINR: preview.amountDueINR,
      status: preview.amountDueINR > 0 ? 'pending_payment' : 'applied',
      createdBy: u.email,
      metadata: { tenantId: String(tenant?._id || ''), preview },
    });
  }

  listChangeOrders(u: AuthUser) {
    return this.changeOrders.find({ companyId: u.companyId }).sort({ createdAt: -1 }).limit(100).lean();
  }

  async applyChangeOrder(u: AuthUser, id: string) {
    const order: any = await this.changeOrders.findOne({ _id: id, companyId: u.companyId });
    if (!order) throw new NotFoundException('Change order not found');
    if (order.status === 'applied') return { success: true, order, applied: false, message: 'Already applied' };
    if (order.status === 'cancelled') throw new BadRequestException('Cancelled change order cannot be applied');
    const plan: any = await this.planModel.findById(order.toPlanId);
    if (!plan || plan.active === false) throw new NotFoundException('Target plan not found');
    const tenant: any = await this.tenantModel.findOne({ companyId: u.companyId });
    if (!tenant) throw new NotFoundException('Tenant not found');

    const preview = order.metadata?.preview || {};
    const credit = Number(preview.creditIfDowngradeINR || 0);
    let creditNote: any = null;
    if (credit > 0.009) {
      const latestInvoice: any = await this.invoiceModel.findOne({ companyId: u.companyId }).sort({ createdAt: -1 }).lean();
      const number = await this.counters.next(`saas-credit-note:${u.companyId}`, 'SCN-', 6);
      const split = this.splitInclusiveTax(credit, Boolean(latestInvoice?.isInterstate));
      creditNote = await this.creditNoteModel.create({
        companyId: u.companyId,
        creditNoteNumber: number,
        invoiceId: latestInvoice?._id ? String(latestInvoice._id) : 'unbilled',
        invoiceNumber: latestInvoice?.invoiceNumber,
        amount: credit,
        cgst: split.cgst,
        sgst: split.sgst,
        igst: split.igst,
        tax: split.tax,
        reason: `Plan downgrade credit: ${plan.name}`,
        status: 'issued',
        issuedAt: new Date(),
        createdBy: u.email,
      });
    }

    tenant.currentPlanId = String(plan._id);
    tenant.currentPlanCode = plan.code;
    tenant.locationAccessMode = plan.locationAccessMode || tenant.locationAccessMode;
    tenant.locationLimit = Number(plan.maxLocations ?? tenant.locationLimit ?? 1);
    await tenant.save();
    invalidateTenantCache(tenant.companyId);
    await this.subscriptionModel.updateOne(
      { companyId: u.companyId },
      { $set: { planId: String(plan._id), status: 'active', updatedAt: new Date() } },
    ).catch(() => null);
    order.status = 'applied';
    order.effectiveAt = new Date();
    order.metadata = {
      ...(order.metadata || {}),
      appliedAt: new Date().toISOString(),
      appliedBy: u.email,
      creditNoteId: creditNote?._id ? String(creditNote._id) : undefined,
    };
    await order.save();
    return { success: true, order, applied: true, creditNote };
  }

  async recordDunning(u: AuthUser, reason: string, invoiceId?: string) {
    const count = await this.dunningAttempts.countDocuments({ companyId: u.companyId });
    const attemptNo = count + 1;
    const delays = [1, 3, 7];
    const nextRetryAt = new Date(Date.now() + (delays[Math.min(attemptNo - 1, delays.length - 1)] || 7) * 86400000);
    const sub: any = await this.subscriptionModel.findOne({ companyId: u.companyId }).lean();
    const attempt = await this.dunningAttempts.create({
      companyId: u.companyId,
      subscriptionId: sub ? String(sub._id) : undefined,
      invoiceId,
      attemptNo,
      status: 'retrying',
      reason: String(reason || 'Payment failed').slice(0, 500),
      nextRetryAt,
    });
    if (sub) {
      await this.subscriptionModel.updateOne(
        { _id: sub._id },
        { $set: { status: 'past_due', metadata: { ...(sub.metadata || {}), dunning: true } } },
      );
    }
    return attempt;
  }

  listDunning(u: AuthUser) {
    return this.dunningAttempts.find({ companyId: u.companyId }).sort({ createdAt: -1 }).limit(100).lean();
  }

  listPlatformInvoices(limit = 100) {
    return this.invoiceModel.find().sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 100, 300)).lean();
  }

  /**
   * Manual finance reconciliation for a SaaS invoice. This records the money as
   * received against an existing invoice; it does not capture or refund through
   * a payment provider.
   */
  async markInvoicePaid(companyId: string, invoiceId: string, reference?: string) {
    const invoice: any = await this.invoiceModel.findOne({ _id: invoiceId, companyId });
    if (!invoice) throw new NotFoundException('SaaS invoice not found');
    if (invoice.status === 'paid') return invoice;
    if (invoice.status === 'void') throw new BadRequestException('Void invoice cannot be marked paid');
    invoice.status = 'paid';
    invoice.paidAt = new Date();
    if (reference) invoice.paymentId = String(reference).slice(0, 120);
    await invoice.save();
    return invoice;
  }

  listPlatformDunning(limit = 100) {
    return this.dunningAttempts.find().sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 100, 300)).lean();
  }

  listPlatformChangeOrders(limit = 100) {
    return this.changeOrders.find().sort({ createdAt: -1 }).limit(Math.min(Number(limit) || 100, 300)).lean();
  }

  /**
   * List Active SaaS Plans for Tenant Subscription Portal
   */
  async getActivePlans() {
    // Never delete plans to "reseed". A tenant portal request must not be able
    // to wipe superadmin-created plans or their prices.
    const planCount = await this.planModel.countDocuments();
    if (planCount === 0) {
      await this.planModel.create([
        {
          name: 'Starter Single-Location',
          code: 'starter_single',
          description: 'Single location default hub access with unlimited vehicle capacity',
          priceMonthlyINR: 2099,
          priceYearlyINR: 20990,
          locationAccessMode: 'single',
          maxLocations: 1,
          features: ['Default Primary Location (1 Branch)', 'Unlimited Vehicles', 'Full CRM & Bookings', 'Digital Rental Contracts'],
          active: true,
        },
        {
          name: 'Pro Multi-Location',
          code: 'pro_multi',
          description: 'Multi-location access up to 5 operating branches with team management',
          priceMonthlyINR: 7999,
          priceYearlyINR: 79990,
          locationAccessMode: 'multi',
          maxLocations: 5,
          features: ['Multi-Location (Up to 5 Branches)', 'Unlimited Vehicles', 'Team & Staff Role Assignments', 'AI Route Optimizer', 'Financial Ledgers'],
          active: true,
        },
        {
          name: 'Gold Multi-Location',
          code: 'gold_multi',
          description: 'Multi-location expanded access up to 10 operating branches for growing fleets',
          priceMonthlyINR: 11999,
          priceYearlyINR: 119990,
          locationAccessMode: 'multi',
          maxLocations: 10,
          features: ['Multi-Location (Up to 10 Branches)', 'Unlimited Vehicles', 'Granular Location Staff Control', 'Priority Financial Reports', 'VIP Support'],
          active: true,
        },
        {
          name: 'Enterprise Unlimited',
          code: 'enterprise_unlimited',
          description: 'Unlimited location branches, VIP priority support, and custom pricing options',
          priceMonthlyINR: 14999,
          priceYearlyINR: 149990,
          locationAccessMode: 'multi',
          maxLocations: 999,
          features: ['Unlimited Locations & Branches', 'Unlimited Vehicles', 'Custom Enterprise Pricing', 'Dedicated Account Manager', 'Custom API Integrations'],
          active: true,
        },
      ]);
    }
    return this.planModel.find({ active: { $ne: false } }).sort({ priceMonthlyINR: 1 }).lean();
  }

  async trialConfig() {
    const config: any = await this.platformSettingsModel.findOne({ configKey: 'global_config' }).lean().catch(() => null);
    const trialDurationDays = Math.max(1, Math.min(365, Number(config?.trialDurationDays ?? 7)));
    const trialFeeAmountINR = Math.max(0, Number(config?.trialFeeAmountINR ?? 11));
    return { trialDurationDays, trialFeeAmountINR };
  }

  /**
   * Initiate Razorpay Order for the configured trial activation fee.
   */
  async initiateTrialFeeOrder(u: AuthUser) {
    const tenant = await this.tenantModel.findOne({ companyId: u.companyId });
    if (!tenant) throw new NotFoundException('Tenant not found');
    const trial = await this.trialConfig();

    if (tenant.trialFeePaid) {
      throw new BadRequestException(
        `${trial.trialDurationDays}-day trial fee (₹${trial.trialFeeAmountINR}) has already been paid for this account.`,
      );
    }

    const receipt = `trial_${tenant.slug}_${Date.now().toString(36)}`;
    const order = await this.razorpay.createOrder(trial.trialFeeAmountINR, receipt, {
      companyId: u.companyId,
      paymentType: 'trial_activation',
    });

    await this.paymentModel.create({
      companyId: u.companyId,
      adminEmail: u.email,
      paymentType: 'trial_activation',
      amountINR: trial.trialFeeAmountINR,
      amountPaise: Number(order.amount),
      currency: 'INR',
      razorpayOrderId: order.id,
      status: 'created',
    });

    return {
      success: true,
      orderId: order.id,
      amountINR: trial.trialFeeAmountINR,
      amountPaise: Math.round(trial.trialFeeAmountINR * 100),
      currency: 'INR',
      keyId: order.keyId,
      trialDurationDays: trial.trialDurationDays,
    };
  }

  /**
   * Verify Razorpay Payment Signature & Activate 7-Day Restriction-Free Trial
   */
  async verifyTrialFeePayment(
    u: AuthUser,
    dto: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature?: string },
  ) {
    const payment = await this.paymentModel.findOne({
      companyId: u.companyId,
      razorpayOrderId: dto.razorpayOrderId,
    });
    if (!payment) throw new NotFoundException('Trial payment order not found');
    // Phase 3: paid-once — replaying a verify never double-activates.
    if (payment.status === 'paid') {
      const tenant = await this.tenantModel.findOne({ companyId: u.companyId });
      return { success: true, message: 'Payment already verified.', tenantStatus: tenant?.status, trialExpiresAt: tenant?.trialExpiresAt };
    }

    // Phase 3: real HMAC verification (missing signature fails) + amount match.
    const valid = this.razorpay.verifySignature(dto.razorpayOrderId, dto.razorpayPaymentId, dto.razorpaySignature);
    if (!valid) throw new BadRequestException('Razorpay payment signature verification failed');
    const trial = await this.trialConfig();
    const expectedPaise = Math.round(Number(payment.amountINR) * 100);
    if (Number(payment.amountPaise) !== expectedPaise || expectedPaise !== Math.round(trial.trialFeeAmountINR * 100)) {
      throw new BadRequestException(`Payment amount mismatch for trial activation (expected ₹${trial.trialFeeAmountINR})`);
    }

    payment.status = 'paid';
    payment.razorpayPaymentId = dto.razorpayPaymentId;
    payment.razorpaySignature = dto.razorpaySignature;
    payment.paidAt = new Date();
    await payment.save();

    // Activate 7-Day Restriction-Free Trial
    const tenant = await this.tenantModel.findOne({ companyId: u.companyId });
    if (tenant) {
      tenant.trialFeePaid = true;
      tenant.status = 'trial_active';
      tenant.trialExpiresAt = new Date(Date.now() + trial.trialDurationDays * 24 * 3600 * 1000);
      await tenant.save();
      invalidateTenantCache(tenant.companyId);
    }

    return {
      success: true,
      message: `₹${trial.trialFeeAmountINR} payment verified successfully! Your ${trial.trialDurationDays}-day restriction-free trial is now active.`,
      tenantStatus: tenant?.status,
      trialExpiresAt: tenant?.trialExpiresAt,
    };
  }

  /**
   * Validate Promo Code / Custom Discount for SaaS Checkout
   */
  async validatePromoCode(u: AuthUser, code: string, planId: string, billingCycle: 'monthly' | 'yearly') {
    const plan = await this.planModel.findById(planId).lean();
    if (!plan || !plan.active) throw new NotFoundException('SaaS plan not found or disabled');

    const basePrice = billingCycle === 'yearly' ? plan.priceYearlyINR : plan.priceMonthlyINR;
    let discountAmount = 0;
    let appliedCode = '';

    // Check Promo Code
    if (code) {
      const promo = await this.promoModel.findOne({ code: code.trim().toUpperCase(), active: true }).lean();
      if (!promo) throw new BadRequestException(`Invalid or expired promo code '${code}'`);

      if (promo.validUntil && new Date(promo.validUntil) < new Date()) {
        throw new BadRequestException(`Promo code '${code}' has expired`);
      }
      if (promo.maxUses && promo.usedCount >= promo.maxUses) {
        throw new BadRequestException(`Promo code '${code}' redemption limit reached`);
      }

      if (promo.discountType === 'percentage') {
        discountAmount = Math.round((basePrice * promo.discountValue) / 100);
      } else {
        discountAmount = Math.min(basePrice, promo.discountValue);
      }
      appliedCode = promo.code;
    }

    // Check Custom Targeted Discount keyed by companyId (fallback legacy adminEmail)
    const customDiscount =
      (await this.customDiscountModel.findOne({ companyId: u.companyId, active: true }).lean()) ||
      (await this.customDiscountModel
        .findOne({ adminEmail: u.email.toLowerCase(), active: true })
        .lean());
    if (customDiscount && !appliedCode) {
      if (customDiscount.discountPercentage) {
        discountAmount = Math.round((basePrice * customDiscount.discountPercentage) / 100);
      } else if (customDiscount.customPriceMonthly && billingCycle === 'monthly') {
        discountAmount = Math.max(0, basePrice - customDiscount.customPriceMonthly);
      }
      appliedCode = `CUSTOM_VIP_${u.email.split('@')[0].toUpperCase()}`;
    }

    const finalPrice = Math.max(0, basePrice - discountAmount);
    return {
      basePrice,
      discountAmount,
      finalPrice,
      appliedCode,
    };
  }

  /**
   * Initiate Razorpay Order for SaaS Plan Subscription
   */
  async createPlanCheckoutOrder(
    u: AuthUser,
    dto: { planId: string; billingCycle: 'monthly' | 'yearly'; promoCode?: string },
  ) {
    const calculation = await this.validatePromoCode(u, dto.promoCode || '', dto.planId, dto.billingCycle);
    const receipt = `sub_${u.companyId.substring(0, 10)}_${Date.now().toString(36)}`;

    const order = await this.razorpay.createOrder(calculation.finalPrice, receipt, {
      companyId: u.companyId,
      planId: dto.planId,
      billingCycle: dto.billingCycle,
    });

    await this.paymentModel.create({
      companyId: u.companyId,
      adminEmail: u.email,
      paymentType: 'plan_subscription',
      planId: dto.planId,
      amountINR: calculation.finalPrice,
      amountPaise: Number(order.amount),
      currency: 'INR',
      razorpayOrderId: order.id,
      billingCycle: dto.billingCycle,
      appliedPromoCode: calculation.appliedCode,
      discountAmountINR: calculation.discountAmount,
      status: 'created',
    });

    return {
      success: true,
      orderId: order.id,
      amountINR: calculation.finalPrice,
      amountPaise: Math.round(calculation.finalPrice * 100),
      currency: 'INR',
      keyId: order.keyId,
      breakdown: calculation,
    };
  }

  /**
   * Verify Razorpay Signature & Activate / Extend SaaS Plan Subscription
   */
  async verifyPlanPayment(
    u: AuthUser,
    dto: { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature?: string },
  ) {
    const payment = await this.paymentModel.findOne({
      companyId: u.companyId,
      razorpayOrderId: dto.razorpayOrderId,
    });
    if (!payment) throw new NotFoundException('Subscription payment order not found');
    // Phase 3: paid-once.
    if (payment.status === 'paid') {
      return { success: true, message: 'Payment already verified.', alreadyPaid: true };
    }

    const valid = this.razorpay.verifySignature(dto.razorpayOrderId, dto.razorpayPaymentId, dto.razorpaySignature);
    if (!valid) throw new BadRequestException('Razorpay payment signature verification failed');
    // Phase 3: amount must equal the order amount (paise).
    const expectedPaise = Math.round(Number(payment.amountINR) * 100);
    if (Number(payment.amountPaise) !== expectedPaise) {
      throw new BadRequestException('Payment amount mismatch for plan subscription');
    }

    payment.status = 'paid';
    payment.razorpayPaymentId = dto.razorpayPaymentId;
    payment.razorpaySignature = dto.razorpaySignature;
    payment.paidAt = new Date();
    await payment.save();

    const activated = await this.activatePaidPlan(payment);
    if (!activated) {
      throw new BadRequestException('Plan or tenant record is missing; payment was captured but not activated');
    }
    const { plan, tenant, invoice, subscription } = activated;

    return {
      success: true,
      message: `SaaS Plan '${plan.name}' Subscribed Successfully!`,
      invoiceId: String(invoice._id),
      invoiceNumber: invoice.invoiceNumber,
      subscriptionId: String(subscription._id),
      tenant: {
        status: tenant.status,
        planName: plan.name,
        locationAccessMode: tenant.locationAccessMode,
        locationLimit: tenant.locationLimit,
        subscriptionExpiresAt: tenant.subscriptionExpiresAt,
      },
    };
  }

  /**
   * Process Incoming Razorpay Webhook Event (e.g. from Ngrok https://kittenlike-unregardedly-cathy.ngrok-free.dev)
   */
  async processRazorpayWebhook(payload: any, signature?: string, rawBody?: Buffer | string) {
    const event = payload?.event;
    // Phase 3: webhook HMAC is mandatory — reject unsigned payloads.
    if (!rawBody) {
      return { success: false, message: 'Raw webhook body is required for signature verification' };
    }
    if (!this.razorpay.verifyWebhookSignature(rawBody, signature)) {
      await this.recordWebhook(payload, 'failed', false, 'Invalid webhook signature');
      return { success: false, message: 'Invalid webhook signature' };
    }
    const entity = payload?.payload?.payment?.entity || payload?.payload?.order?.entity;

    if (!entity) return { success: true, message: 'Ignored empty webhook payload' };

    const orderId = entity.order_id || entity.id;
    const paymentId = entity.id;

    const payment = await this.paymentModel.findOne({ razorpayOrderId: orderId });
    if (!payment) {
      await this.recordWebhook(payload, 'ignored', true, 'Order not found');
      return { success: true, message: 'Order not found for webhook' };
    }
    await this.recordWebhook(payload, 'received', true, undefined, payment.companyId);
    // Paid-once: never re-apply.
    if (payment.status === 'paid') {
      await this.recordWebhook(payload, 'processed', true, 'Already processed', payment.companyId);
      return { success: true, message: 'Already processed', event, processed: false };
    }

    payment.status = 'paid';
    payment.razorpayPaymentId = paymentId;
    payment.paidAt = new Date();
    await payment.save();

    if (payment.paymentType === 'trial_activation') {
      const tenant = await this.tenantModel.findOne({ companyId: payment.companyId });
      if (tenant) {
        const trial = await this.trialConfig();
        tenant.trialFeePaid = true;
        tenant.status = 'trial_active';
        tenant.trialExpiresAt = new Date(Date.now() + trial.trialDurationDays * 24 * 3600 * 1000);
        await tenant.save();
        invalidateTenantCache(tenant.companyId);
      }
    } else if (payment.paymentType === 'plan_subscription') {
      const activated = await this.activatePaidPlan(payment);
      if (!activated) {
        await this.recordWebhook(payload, 'failed', true, 'Plan/tenant missing', payment.companyId);
        return { success: false, message: 'Plan or tenant missing' };
      }
    }

    await this.recordWebhook(payload, 'processed', true, undefined, payment.companyId);
    return { success: true, event, processed: true };
  }
}
