import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { SaaSPlan, SaaSPlanDocument } from './schemas/saas-plan.schema';
import { SaaSPromo, SaaSPromoDocument } from './schemas/saas-promo.schema';
import { TenantCustomDiscount, TenantCustomDiscountDocument } from './schemas/tenant-custom-discount.schema';
import { SaasSubscriptionPayment, SaasSubscriptionPaymentDocument } from './schemas/saas-subscription-payment.schema';
import { RazorpayService } from '../payments/razorpay.service';
import { Branch, BranchDocument } from '../settings/schemas/branch.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { AuthUser } from '../common/decorators/current-user.decorator';

import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Lead, LeadDocument } from '../crm/schemas/lead.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { RentalPackage, PackageDocument } from '../bookings/schemas/package.schema';
import { PlatformSettings, PlatformSettingsDocument } from '../superadmin/schemas/platform-settings.schema';
import { EventsService } from '../events/events.service';

@Injectable()
export class SaasTenantBillingService {
  constructor(
    @InjectModel(Tenant.name) private tenantModel: Model<TenantDocument>,
    @InjectModel(SaaSPlan.name) private planModel: Model<SaaSPlanDocument>,
    @InjectModel(SaaSPromo.name) private promoModel: Model<SaaSPromoDocument>,
    @InjectModel(TenantCustomDiscount.name) private customDiscountModel: Model<TenantCustomDiscountDocument>,
    @InjectModel(SaasSubscriptionPayment.name) private paymentModel: Model<SaasSubscriptionPaymentDocument>,
    @InjectModel(Branch.name) private branchModel: Model<BranchDocument>,
    @InjectModel(Vehicle.name) private vehicleModel: Model<VehicleDocument>,
    @InjectModel(Customer.name) private customerModel: Model<CustomerDocument>,
    @InjectModel(Lead.name) private leadModel: Model<LeadDocument>,
    @InjectModel(Driver.name) private driverModel: Model<DriverDocument>,
    @InjectModel(Booking.name) private bookingModel: Model<BookingDocument>,
    @InjectModel(RentalPackage.name) private packageModel: Model<PackageDocument>,
    @InjectModel(PlatformSettings.name) private platformSettingsModel: Model<PlatformSettingsDocument>,
    private razorpay: RazorpayService,
    private events: EventsService,
  ) {}

  /**
   * Complete First-Time Admin Onboarding Wizard
   */
  async completeOnboarding(u: AuthUser, dto?: any) {
    const tenant = await this.tenantModel.findOne({ companyId: u.companyId });
    if (tenant) {
      tenant.onboardingCompleted = true;
      await tenant.save();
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
      }
    }

    return { status: tenant.status, tenant };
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
    const whitelistedRoutes = globalConfig?.whitelistedRoutes || ['/saas', '/auth', '/settings/export', '/tenant-support'];
    const whitelistedActions = globalConfig?.whitelistedActions || ['pay', 'export', 'support', 'logout', 'view'];

    if (!tenant) {
      // Fallback for SuperAdmin platform account
      if (u.isPlatformSuperAdmin || u.email === 'admin@platform.local') {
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
        trialExpiresAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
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

  /**
   * List Active SaaS Plans for Tenant Subscription Portal
   */
  async getActivePlans() {
    const goldPlan = await this.planModel.findOne({ code: 'gold_multi' });
    if (!goldPlan) {
      await this.planModel.deleteMany({});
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

  /**
   * Initiate Razorpay Order for ₹11 7-Day Trial Activation
   */
  async initiateTrialFeeOrder(u: AuthUser) {
    const tenant = await this.tenantModel.findOne({ companyId: u.companyId });
    if (!tenant) throw new NotFoundException('Tenant not found');

    if (tenant.trialFeePaid) {
      throw new BadRequestException('7-Day trial fee (₹11) has already been paid for this account.');
    }

    const receipt = `trial_${tenant.slug}_${Date.now().toString(36)}`;
    const order = await this.razorpay.createOrder(11, receipt, {
      companyId: u.companyId,
      paymentType: 'trial_activation',
    });

    await this.paymentModel.create({
      companyId: u.companyId,
      adminEmail: u.email,
      paymentType: 'trial_activation',
      amountINR: 11,
      amountPaise: order.amount,
      currency: 'INR',
      razorpayOrderId: order.id,
      status: 'created',
    });

    return {
      success: true,
      orderId: order.id,
      amountINR: 11,
      amountPaise: 1100,
      currency: 'INR',
      keyId: order.keyId,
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
    const expectedPaise = Math.round(Number(payment.amountINR) * 100);
    if (Number(payment.amountPaise) !== expectedPaise || expectedPaise !== 1100) {
      throw new BadRequestException('Payment amount mismatch for trial activation (expected ₹11)');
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
      tenant.trialExpiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
      await tenant.save();
    }

    return {
      success: true,
      message: '₹11 payment verified successfully! Your 7-Day Restriction-Free Trial is now active.',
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
      amountPaise: order.amount,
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

    // Increment promo code usage count if applied
    if (payment.appliedPromoCode && !payment.appliedPromoCode.startsWith('CUSTOM_VIP_')) {
      await this.promoModel.updateOne({ code: payment.appliedPromoCode }, { $inc: { usedCount: 1 } });
    }

    // Activate/Extend SaaS Plan Subscription
    const plan = await this.planModel.findById(payment.planId);
    const tenant = await this.tenantModel.findOne({ companyId: u.companyId });
    if (tenant && plan) {
      const days = payment.billingCycle === 'yearly' ? 365 : 30;
      const currentExpiry = tenant.subscriptionExpiresAt && new Date(tenant.subscriptionExpiresAt) > new Date()
        ? new Date(tenant.subscriptionExpiresAt).getTime()
        : Date.now();

      tenant.status = 'active';
      tenant.trialFeePaid = true;
      tenant.currentPlanId = String(plan._id);
      tenant.locationAccessMode = plan.locationAccessMode;
      tenant.locationLimit = plan.maxLocations;
      tenant.subscriptionExpiresAt = new Date(currentExpiry + days * 24 * 3600 * 1000);
      await tenant.save();
    }

    return {
      success: true,
      message: `SaaS Plan '${plan?.name}' Subscribed Successfully!`,
      tenant: {
        status: tenant?.status,
        planName: plan?.name,
        locationAccessMode: tenant?.locationAccessMode,
        locationLimit: tenant?.locationLimit,
        subscriptionExpiresAt: tenant?.subscriptionExpiresAt,
      },
    };
  }

  /**
   * Process Incoming Razorpay Webhook Event (e.g. from Ngrok https://kittenlike-unregardedly-cathy.ngrok-free.dev)
   */
  async processRazorpayWebhook(payload: any, signature?: string) {
    const event = payload?.event;
    // Phase 3: webhook HMAC is mandatory — reject unsigned payloads.
    const raw = JSON.stringify(payload ?? {});
    if (!this.razorpay.verifyWebhookSignature(raw, signature)) {
      return { success: false, message: 'Invalid webhook signature' };
    }
    const entity = payload?.payload?.payment?.entity || payload?.payload?.order?.entity;

    if (!entity) return { success: true, message: 'Ignored empty webhook payload' };

    const orderId = entity.order_id || entity.id;
    const paymentId = entity.id;

    const payment = await this.paymentModel.findOne({ razorpayOrderId: orderId });
    if (!payment) return { success: true, message: 'Order not found for webhook' };
    // Paid-once: never re-apply.
    if (payment.status === 'paid') return { success: true, message: 'Already processed', event, processed: false };

    payment.status = 'paid';
    payment.razorpayPaymentId = paymentId;
    payment.paidAt = new Date();
    await payment.save();

    const tenant = await this.tenantModel.findOne({ companyId: payment.companyId });
    if (tenant) {
      if (payment.paymentType === 'trial_activation') {
        tenant.trialFeePaid = true;
        tenant.status = 'trial_active';
        tenant.trialExpiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000);
        await tenant.save();
      } else if (payment.paymentType === 'plan_subscription') {
        const plan = await this.planModel.findById(payment.planId);
        if (plan) {
          const days = payment.billingCycle === 'yearly' ? 365 : 30;
          const currentExpiry = tenant.subscriptionExpiresAt && new Date(tenant.subscriptionExpiresAt) > new Date()
            ? new Date(tenant.subscriptionExpiresAt).getTime()
            : Date.now();

          tenant.status = 'active';
          tenant.currentPlanId = String(plan._id);
          tenant.locationAccessMode = plan.locationAccessMode;
          tenant.locationLimit = plan.maxLocations;
          tenant.subscriptionExpiresAt = new Date(currentExpiry + days * 24 * 3600 * 1000);
          await tenant.save();
        }
      }
    }

    return { success: true, event, processed: true };
  }
}
