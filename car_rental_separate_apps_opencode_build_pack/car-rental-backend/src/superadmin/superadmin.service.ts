import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';
import { RedisService } from '../redis/redis.service';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import {
  TenantUsageSnapshot,
  TenantUsageSnapshotDocument,
} from '../tenants/schemas/tenant-usage-snapshot.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { EmailCredentialsService } from '../notifications/email-credentials.service';
import { EventsService } from '../events/events.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { SaaSPlan, SaaSPlanDocument } from '../saas-billing/schemas/saas-plan.schema';
import { SaasSubscriptionPayment, SaasSubscriptionPaymentDocument } from '../saas-billing/schemas/saas-subscription-payment.schema';
import { SaasWebhookEvent, SaasWebhookEventDocument } from '../saas-billing/schemas/saas-webhook-event.schema';

import { Branch, BranchDocument } from '../settings/schemas/branch.schema';

import { LoginAudit, LoginAuditDocument } from '../auth/schemas/login-audit.schema';
import { AppNotification, NotificationDocument } from '../notifications/schemas/notification.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { SuperadminTeam, SuperadminTeamDocument } from './schemas/superadmin-team.schema';
import { SupportTicket, SupportTicketDocument } from './schemas/support-ticket.schema';
import { EnterpriseContract, EnterpriseContractDocument } from './schemas/enterprise-contract.schema';
import { SaasInvoice, SaasInvoiceDocument } from '../saas-billing/schemas/saas-invoice.schema';
import { SaasCreditNote, SaasCreditNoteDocument } from '../saas-billing/schemas/saas-credit-note.schema';
import {
  VehicleIncident,
  VehicleIncidentDocument,
} from '../fleet/schemas/vehicle-incident.schema';
import { Settlement, SettlementDocument } from './schemas/settlement.schema';
import { PlatformOffer, PlatformOfferDocument } from './schemas/platform-offer.schema';
import { TenantCustomDiscount, TenantCustomDiscountDocument } from '../saas-billing/schemas/tenant-custom-discount.schema';
import { RolesService } from '../roles/roles.service';
import { CounterService } from '../common/utils/counter.service';
import { generateDefaultPassword } from '../common/utils/password.util';
import { PlatformSettings, PlatformSettingsDocument } from './schemas/platform-settings.schema';
import { DltTemplate, DltTemplateDocument } from './schemas/dlt-template.schema';
import { KnowledgeArticle, KnowledgeArticleDocument } from './schemas/knowledge-article.schema';
import { ALL_PERMISSIONS } from '../roles/dto/role.dto';
import { Upload, UploadDocument } from '../uploads/schemas/upload.schema';
import { StorageProvider, assertMagicBytes } from '../uploads/storage.provider';
import { invalidateTenantCache } from '../common/security/tenant-cache';
import { WorkspaceMembership, WorkspaceMembershipDocument } from '../auth/schemas/workspace-membership.schema';
import { SaasTenantBillingService } from '../saas-billing/saas-tenant-billing.service';
import {
  KNOWN_FEATURE_KEYS,
  SUBSCRIPTION_FEATURES,
  SUBSCRIPTION_LIMITS,
  canonicalLimitOverrideKey,
  getFeatureCataloguePayload,
} from '../saas-billing/feature-catalogue';
import { AccountsService } from '../accounts/accounts.service';
import { AuditLogService } from '../common/audit/audit-log.service';
import { MetricsService } from '../common/metrics/metrics.service';
import { hostname } from 'os';
import { RevenueSnapshot, RevenueSnapshotDocument } from './schemas/revenue-snapshot.schema';

export function parseSlaUptime(value?: string): number {
  const parsed = Number.parseFloat(String(value ?? '99.9').replace('%', '').trim());
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100) return 99.9;
  return parsed;
}

function round2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/**
 * SLA credit is the contract value prorated by downtime above the uptime
 * allowance, capped at the contract value. Pure so it is testable without a DB.
 */
export function computeSlaCredit(input: {
  contractValueINR: number;
  totalMinutes: number;
  downtimeMinutes: number;
  slaUptime?: string;
}) {
  const total = Math.max(1, Number(input.totalMinutes) || 0);
  const allowed = Math.max(0, total * (1 - parseSlaUptime(input.slaUptime) / 100));
  const downtime = Math.max(0, Number(input.downtimeMinutes) || 0);
  const excess = Math.max(0, downtime - allowed);
  const contractValue = Math.max(0, Number(input.contractValueINR) || 0);
  const uncappedINR = contractValue * (excess / total);
  return {
    totalMinutes: round2(total),
    allowedMinutes: round2(allowed),
    downtimeMinutes: round2(downtime),
    excessMinutes: round2(excess),
    uncappedINR: round2(uncappedINR),
    creditINR: round2(Math.min(contractValue, uncappedINR)),
  };
}

@Injectable()
export class SuperadminService implements OnModuleInit {
  constructor(
    @InjectModel(Tenant.name) private tenants: Model<TenantDocument>,
    @InjectModel(TenantUsageSnapshot.name)
    private usageSnapshots: Model<TenantUsageSnapshotDocument>,
    @InjectModel(User.name) private users: Model<UserDocument>,
    @InjectModel(Role.name) private roles: Model<RoleDocument>,
    @InjectModel(SaaSPlan.name) private plans: Model<SaaSPlanDocument>,
    @InjectModel(SaasSubscriptionPayment.name) private payments: Model<SaasSubscriptionPaymentDocument>,
    @InjectModel(SaasWebhookEvent.name) private webhookEvents: Model<SaasWebhookEventDocument>,
    @InjectModel(Branch.name) private branchModel: Model<BranchDocument>,
    @InjectModel(LoginAudit.name) private audits: Model<LoginAuditDocument>,
    @InjectModel(AppNotification.name) private notifications: Model<NotificationDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(Customer.name) private customerModel: Model<CustomerDocument>,
    @InjectModel(SuperadminTeam.name) private teamModel: Model<SuperadminTeamDocument>,
    @InjectModel(SupportTicket.name) private ticketModel: Model<SupportTicketDocument>,
    @InjectModel(EnterpriseContract.name) private contractModel: Model<EnterpriseContractDocument>,
    @InjectModel(SaasInvoice.name) private saasInvoices: Model<SaasInvoiceDocument>,
    @InjectModel(SaasCreditNote.name) private saasCreditNotes: Model<SaasCreditNoteDocument>,
    @InjectModel(VehicleIncident.name) private incidents: Model<VehicleIncidentDocument>,
    @InjectModel(Settlement.name) private settlementModel: Model<SettlementDocument>,
    @InjectModel(PlatformOffer.name) private offerModel: Model<PlatformOfferDocument>,
    @InjectModel(TenantCustomDiscount.name) private discountModel: Model<TenantCustomDiscountDocument>,
    @InjectModel(PlatformSettings.name) private platformSettingsModel: Model<PlatformSettingsDocument>,
    @InjectModel(DltTemplate.name) private dltTemplates: Model<DltTemplateDocument>,
    @InjectModel(KnowledgeArticle.name) private knowledgeArticles: Model<KnowledgeArticleDocument>,
    @InjectModel(Upload.name) private uploads: Model<UploadDocument>,
    @InjectModel(WorkspaceMembership.name) private memberships: Model<WorkspaceMembershipDocument>,
    @InjectModel(RevenueSnapshot.name) private revenueSnapshots: Model<RevenueSnapshotDocument>,
    private storage: StorageProvider,
    private emailCredentials: EmailCredentialsService,
    private jwt: JwtService,
    private config: ConfigService,
    private rolesService: RolesService,
    private counters: CounterService,
    @InjectConnection() private readonly conn: Connection,
    private readonly redis: RedisService,
    private readonly saasBilling: SaasTenantBillingService,
    private readonly accounts: AccountsService,
    private readonly auditLog: AuditLogService,
    private readonly metrics: MetricsService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly events?: EventsService,
  ) {}

  /** Lazy lookup breaks the QueueService ↔ SuperadminService ↔ NotificationsService cycle. */
  private async notificationDelivery(): Promise<NotificationsService> {
    const { NotificationsService } = await import('../notifications/notifications.service');
    return this.moduleRef.get(NotificationsService, { strict: false });
  }

  async onModuleInit() {
    try {
      await this.ticketModel.collection.dropIndex('ticketNumber_1');
    } catch {
      // Legacy index might not exist or already dropped
    }
  }

  private async platformTeamUserIds(): Promise<string[]> {
    const users: any[] = await this.users
      .find({
        companyId: 'platform_global',
        status: 'active',
        role: { $in: ['SUPERADMIN', 'SUPPORT_ENGINEER', 'BILLING_MANAGER'] },
      })
      .select('_id')
      .lean();
    return users.map((user) => String(user._id));
  }

  private async notifyPlatformTeam(input: {
    event: string;
    title: string;
    body: string;
    data?: Record<string, any>;
    idempotencyKey?: string;
  }) {
    const ids = await this.platformTeamUserIds();
    const targets: Array<string | undefined> = ids.length ? ids : [undefined];
    const notifications = await this.notificationDelivery();
    for (const userId of targets) {
      const suffix = userId || 'all';
      await notifications
        .notify('platform_global', {
          event: input.event,
          channel: 'in-app',
          userId,
          title: input.title,
          body: input.body,
          data: input.data,
          internal: true,
          idempotencyKey: input.idempotencyKey
            ? `${input.idempotencyKey}:${suffix}`
            : undefined,
        })
        .catch(() => null);
    }
  }

  private async notifyTenantAdmin(
    companyId: string | undefined,
    adminEmail: string | undefined,
    input: {
      event: string;
      title: string;
      body: string;
      data?: Record<string, any>;
      idempotencyKey?: string;
    },
  ) {
    const cid = String(companyId || '').trim();
    if (!cid) return;
    let userId: string | undefined;
    try {
      const tenant: any = await this.tenants
        .findOne({ companyId: cid })
        .select('adminUserId adminEmail')
        .lean();
      if (tenant?.adminUserId) userId = String(tenant.adminUserId);
      if (!userId && (adminEmail || tenant?.adminEmail)) {
        const email = String(adminEmail || tenant.adminEmail).toLowerCase().trim();
        const user: any = await this.users
          .findOne({ companyId: cid, email })
          .select('_id')
          .lean();
        if (user?._id) userId = String(user._id);
      }
    } catch {
      userId = undefined;
    }
    const notifications = await this.notificationDelivery();
    await notifications
      .notify(cid, {
        event: input.event,
        channel: 'in-app',
        userId,
        title: input.title,
        body: input.body,
        data: input.data,
        internal: true,
        idempotencyKey: input.idempotencyKey,
      })
      .catch(() => null);
  }

  private async notifyPartnerEmail(
    partnerEmail: string | undefined,
    input: {
      event: string;
      title: string;
      body: string;
      data?: Record<string, any>;
      idempotencyKey?: string;
    },
  ) {
    const email = String(partnerEmail || '').toLowerCase().trim();
    let userId: string | undefined;
    let companyId = 'platform_global';
    if (email) {
      const user: any = await this.users
        .findOne({ email, status: 'active' })
        .select('_id companyId')
        .lean();
      if (user?._id) {
        userId = String(user._id);
        if (user.companyId) companyId = String(user.companyId);
      }
    }
    const notifications = await this.notificationDelivery();
    await notifications
      .notify(companyId, {
        event: input.event,
        channel: 'in-app',
        userId,
        title: input.title,
        body: input.body,
        data: { ...(input.data || {}), partnerEmail: email || undefined },
        internal: true,
        idempotencyKey: input.idempotencyKey,
      })
      .catch(() => null);
  }

  /**
   * SuperAdmin creates a new Tenant Admin Account
   */
  private async assertPublicRegistrationAllowed(dto: { website?: string; turnstileToken?: string }) {
    if (dto.website && String(dto.website).trim()) {
      throw new BadRequestException('Registration could not be completed');
    }
    const secret = process.env.TURNSTILE_SECRET;
    if (!secret) return;
    if (!dto.turnstileToken) {
      throw new BadRequestException('Bot verification is required');
    }
    try {
      const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret, response: dto.turnstileToken }).toString(),
      });
      const result: any = await response.json();
      if (!result?.success) throw new Error('turnstile failed');
    } catch {
      throw new BadRequestException('Bot verification failed');
    }
  }

  async registerTenant(dto: {
    name: string;
    email: string;
    phone: string;
    password: string;
    companyName: string;
    website?: string;
    turnstileToken?: string;
  }) {
    await this.assertPublicRegistrationAllowed(dto);
    const email = (dto.email || '').trim().toLowerCase();
    const existing: any = await this.users.findOne({ email }).select('+passwordHash');
    let existingUserId: string | undefined;
    if (existing) {
      // Existing identity → add a new business workspace, but only after proving
      // ownership of the account with the current password.
      const ok = dto.password ? await bcrypt.compare(dto.password, existing.passwordHash) : false;
      if (!ok) {
        throw new BadRequestException(`A user with email '${email}' already exists. Sign in with that account to add another business.`);
      }
      existingUserId = String(existing._id);
    }
    const result: any = await this.createTenantAndAdmin({
      name: dto.companyName,
      adminEmail: dto.email,
      adminName: dto.name,
      adminPhone: dto.phone,
      adminPassword: dto.password,
      locationAccessMode: 'single',
      locationLimit: 1,
    }, existingUserId);
    if (process.env.AUTH_REQUIRE_EMAIL_VERIFICATION === 'true' && result?.adminUser?.id) {
      const token = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      await this.users.updateOne(
        { _id: result.adminUser.id },
        {
          $set: {
            emailVerified: false,
            emailVerificationTokenHash: tokenHash,
            emailVerificationExpiresAt: new Date(Date.now() + 24 * 3600 * 1000),
          },
        },
      );
      const baseUrl = process.env.WEB_URL || 'http://localhost:5174';
      await this.emailCredentials.sendEmailVerification(
        dto.email,
        dto.name,
        `${baseUrl.split(',')[0].trim()}/verify-email?token=${token}`,
      );
      return { ...result, verificationRequired: true };
    }
    return result;
  }

  async createTenantAndAdmin(dto: {
    name: string;
    adminEmail: string;
    adminName: string;
    adminPhone: string;
    adminPassword?: string;
    planCode?: string;
    locationAccessMode?: 'single' | 'multi';
    locationLimit?: number;
    referralPromoCode?: string;
    partnerId?: string;
  }, existingUserId?: string) {
    const email = (dto.adminEmail || '').trim().toLowerCase();
    if (!email) throw new BadRequestException('Admin email is required');

    const existingUser: any = await this.users.findOne({ email }).select('+passwordHash');
    if (
      existingUser &&
      (existingUser.isPlatformSuperAdmin ||
        ['SUPERADMIN', 'SUPPORT_ENGINEER'].includes(String(existingUser.role || '').toUpperCase()))
    ) {
      throw new BadRequestException('Platform Console staff cannot be assigned as a tenant admin');
    }
    if (existingUser && !existingUserId) {
      throw new BadRequestException(`A user with email '${email}' already exists`);
    }
    if (existingUserId && (!existingUser || String(existingUser._id) !== String(existingUserId))) {
      throw new BadRequestException('Existing account could not be resolved');
    }

    const slug = dto.name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || `tenant-${Date.now()}`;

    const existingTenant = await this.tenants.findOne({ slug });
    if (existingTenant) {
      throw new BadRequestException(`Company with name '${dto.name}' already exists`);
    }

    // Resolve Sales Partner if promoCode or partnerId provided
    let partnerDoc: any = null;
    if (dto.partnerId) {
      partnerDoc = await this.teamModel.findById(dto.partnerId);
    }
    if (!partnerDoc && dto.referralPromoCode) {
      const cleanCode = dto.referralPromoCode.trim().toUpperCase();
      // Phase 5 harden: promo codes resolve from DB only — no hardcoded bypass.
      partnerDoc = await this.teamModel.findOne({ promoCode: cleanCode, role: 'SALES_PARTNER' });
    }

    const companyId = `comp_${slug}_${Date.now().toString(36)}`;
    const tempPassword = dto.adminPassword || generateDefaultPassword(dto.adminName || dto.name, dto.adminPhone, 'TENANT_ADMIN');
    const passwordHash = await bcrypt.hash(tempPassword, 10);
    const mustChangePassword = !dto.adminPassword;

    // Create the admin identity, or reuse an existing identity when the same
    // client is adding a second business.
    let adminUser: any = existingUser;
    if (!adminUser) {
      adminUser = await this.users.create({
        companyId,
        name: dto.adminName || dto.name,
        email,
        phone: dto.adminPhone || '0000000000',
        passwordHash,
        status: 'active',
        allBranches: true,
        roleIds: [],
        mustChangePassword,
        isTemporaryPassword: mustChangePassword,
      });
    }

    const accountId = await this.accounts.ensureForOwner(
      String(adminUser._id),
      dto.name,
      email,
    );

    // Lookup SaaS Plan if planCode provided, otherwise match by mode & limit
    let plan = dto.planCode ? await this.plans.findOne({ code: dto.planCode }) : null;
    if (!plan && dto.locationAccessMode) {
      plan = await this.plans.findOne({
        locationAccessMode: dto.locationAccessMode,
        maxLocations: dto.locationLimit || (dto.locationAccessMode === 'multi' ? 5 : 1),
      });
    }
    if (!plan) {
      plan = await this.plans.findOne({ code: 'starter_single' });
    }

    const mode = plan ? plan.locationAccessMode : (dto.locationAccessMode || 'single');
    const limit = plan ? plan.maxLocations : (dto.locationLimit || (mode === 'multi' ? 5 : 1));
    const currentPlanId = plan ? String(plan._id) : undefined;

    // Create Tenant Document (Phase 5 harden: never persist plaintext temp password)
    const tenant = await this.tenants.create({
      name: dto.name,
      slug,
      companyId,
      accountId,
      adminEmail: email,
      adminUserId: String(adminUser._id),
      status: 'trial_pending_payment',
      locationAccessMode: mode,
      locationLimit: limit,
      currentPlanId,
      trialFeePaid: false,
      referredByPartnerId: partnerDoc ? String(partnerDoc._id) : undefined,
      referralPromoCode: partnerDoc?.promoCode || dto.referralPromoCode,
    });

    // Link tenant to Partner's referredTenantIds if partner found
    if (partnerDoc) {
      const tIdStr = String(tenant._id);
      if (!partnerDoc.referredTenantIds.includes(tIdStr)) {
        partnerDoc.referredTenantIds.push(tIdStr);
        await partnerDoc.save();
      }
    }

    // Create primary default location branch for tenant
    await this.branchModel.create({
      companyId,
      name: `${dto.name} Main Hub`,
      code: 'HUB-01',
      city: dto.name,
      address: 'Main Operational Center',
      phone: dto.adminPhone || '9876543210',
      isDefault: true,
      active: true,
    });

    // Create default 'Admin' role for company and assign to admin user
    // Phase 4: create all 5 roles via ensure* helpers
    const adminRole = await this.rolesService.ensureAdminRole(companyId, ALL_PERMISSIONS);
    await this.rolesService.ensureDriverRole(companyId);
    await this.rolesService.ensureCustomerRole(companyId);
    await this.rolesService.ensureBranchManagerRole(companyId);
    await this.rolesService.ensureAccountantRole(companyId);
    await this.rolesService.ensureFleetManagerRole(companyId);
    await this.rolesService.ensureBookingAgentRole(companyId);
    await this.rolesService.ensureSalesExecutiveRole(companyId);
    await this.rolesService.ensureDispatcherRole(companyId);
    await this.rolesService.ensureBillingManagerRole(companyId);

    if (!existingUser) {
      await this.users.updateOne(
        { _id: adminUser._id },
        { $set: { roleIds: [String(adminRole._id)], allBranches: true, role: 'TENANT_ADMIN' } },
      );
    }

    // Membership is the source of truth for workspace access and permissions.
    await this.memberships.updateOne(
      { userId: String(adminUser._id), companyId },
      {
        $set: {
          accountId,
          roleIds: [String(adminRole._id)],
          branchIds: [],
          allBranches: true,
          isOwner: true,
          status: 'active',
        },
      },
      { upsert: true },
    );

    // Dispatch email credentials when the account was created with a generated
    // password. Self-service signup already knows its chosen password.
    if (mustChangePassword && !existingUser) {
      await this.emailCredentials.sendAdminCredentials(email, dto.adminName, dto.name, tempPassword);
    }

    return {
      success: true,
      message: existingUser
        ? `Business '${dto.name}' added to ${email}. Switch workspace to open it.`
        : `Tenant '${dto.name}' created successfully. Login credentials sent to ${email}.`,
      tenant,
      adminUser: {
        id: String(adminUser._id),
        email: adminUser.email,
        name: adminUser.name,
        companyId,
      },
      // Phase 5 harden: returned once at creation; never persisted.
      tempPassword: existingUser ? undefined : tempPassword,
      referredByPartner: partnerDoc ? { name: partnerDoc.name, promoCode: partnerDoc.promoCode } : null,
    };
  }

  /**
   * Onboard Tenant Admin directly from Sales Partner Portal
   */
  async createTenantByPartner(partnerEmail: string, dto: any) {
    const email = (partnerEmail || '').toLowerCase().trim();
    if (!email) throw new BadRequestException('Partner email is required');
    const partner = await this.teamModel.findOne({ email });
    if (!partner?.promoCode) throw new BadRequestException('Sales partner not found');

    const promoCode = partner.promoCode;
    const partnerId = partner ? String(partner._id) : undefined;

    return this.createTenantAndAdmin({
      ...dto,
      referralPromoCode: promoCode,
      partnerId,
    });
  }

  /**
   * Track & List all registered Tenants / Admins
   */
  async listTenants(): Promise<any[]> {
    const tenants = await this.tenants.find().sort({ createdAt: -1 }).lean();
    return Promise.all(
      tenants.map(async (t: any) => {
        const userCount = await this.users.countDocuments({ companyId: t.companyId });
        let currentPlan: any = null;
        if (t.currentPlanId) {
          currentPlan = await this.plans.findById(t.currentPlanId).lean();
        }
        const lastPayment = await this.payments
          .findOne({ companyId: t.companyId, status: 'paid' })
          .sort({ paidAt: -1 })
          .lean();

        // Admin contact lives on the users collection (tenant doc only stores adminEmail).
        // Resolve admin user by adminUserId first, fallback to companyId+email for legacy rows.
        let adminUser: any = null;
        try {
          if (t.adminUserId) {
            adminUser = await this.users.findById(t.adminUserId).lean();
          }
          if (!adminUser && t.companyId) {
            adminUser = await this.users
              .findOne({ companyId: t.companyId, email: (t.adminEmail || '').toLowerCase().trim() })
              .lean();
          }
          if (!adminUser && t.companyId) {
            adminUser = await this.users.findOne({ companyId: t.companyId }).sort({ createdAt: 1 }).lean();
          }
        } catch {
          adminUser = null;
        }

        const adminPhone: string | undefined = adminUser?.phone;
        const adminName: string | undefined = adminUser?.name;

        return {
          ...t,
          userCount,
          adminName,
          adminPhone,
          // alias kept for frontend convenience
          adminMobile: adminPhone,
          currentPlanName: currentPlan?.name || (t.locationAccessMode === 'multi' ? 'Pro Multi-Location' : 'Starter Single-Location'),
          lastPayment,
        };
      }),
    );
  }

  /**
   * SuperAdmin manually activates or extends a tenant subscription
   */
  async manualActivateTenantSubscription(tenantId: string, days: number = 30, planId?: string) {
    const tenant = await this.tenants.findById(tenantId);
    if (!tenant) throw new NotFoundException('Tenant not found');

    tenant.status = 'active';
    tenant.trialFeePaid = true;
    invalidateTenantCache(tenant.companyId);
    if (planId) {
      tenant.currentPlanId = planId;
      const plan = await this.plans.findById(planId);
      if (plan) {
        tenant.locationAccessMode = plan.locationAccessMode;
        tenant.locationLimit = plan.maxLocations;
      }
    }
    const currentExpiry = tenant.subscriptionExpiresAt && new Date(tenant.subscriptionExpiresAt) > new Date()
      ? new Date(tenant.subscriptionExpiresAt).getTime()
      : Date.now();
    tenant.subscriptionExpiresAt = new Date(currentExpiry + days * 24 * 3600 * 1000);
    await tenant.save();
    return tenant;
  }

  /**
   * SuperAdmin updates Single vs Multi-Location access & limit
   */
  async updateTenantLocationAccess(
    tenantId: string,
    dto: { planCode?: string; locationAccessMode?: 'single' | 'multi'; locationLimit?: number },
  ) {
    const tenant = await this.tenants.findById(tenantId);
    if (!tenant) throw new NotFoundException('Tenant not found');

    let plan = dto.planCode ? await this.plans.findOne({ code: dto.planCode }) : null;
    if (!plan && dto.locationAccessMode) {
      plan = await this.plans.findOne({
        locationAccessMode: dto.locationAccessMode,
        maxLocations: dto.locationLimit || (dto.locationAccessMode === 'multi' ? 5 : 1),
      });
    }

    if (plan) {
      tenant.currentPlanId = String(plan._id);
      tenant.locationAccessMode = plan.locationAccessMode;
      tenant.locationLimit = plan.maxLocations;
    } else {
      if (dto.locationAccessMode) tenant.locationAccessMode = dto.locationAccessMode;
      if (dto.locationLimit !== undefined) {
        tenant.locationLimit = dto.locationLimit;
      } else if (dto.locationAccessMode === 'single') {
        tenant.locationLimit = 1;
      }
    }

    await tenant.save();
    return tenant;
  }

  /**
   * SuperAdmin updates tenant name, email, phone, and SaaS subscription plan
   */
  async updateTenantDetails(
    tenantId: string,
    dto: {
      name?: string;
      adminEmail?: string;
      adminPhone?: string;
      planCode?: string;
      locationAccessMode?: 'single' | 'multi';
      locationLimit?: number;
    },
  ) {
    const tenant = await this.tenants.findById(tenantId);
    if (!tenant) throw new NotFoundException('Tenant not found');

    if (dto.name) tenant.name = dto.name;
    if (dto.adminEmail) {
      const email = dto.adminEmail.trim().toLowerCase();
      tenant.adminEmail = email;
      await this.users.updateOne({ _id: tenant.adminUserId }, { $set: { email } });
      // Migrate TenantCustomDiscount keyed by companyId on admin change
      await this.discountModel.updateMany(
        { companyId: tenant.companyId },
        { $set: { adminEmail: email } },
      );
    }
    if (dto.adminPhone) {
      await this.users.updateOne({ _id: tenant.adminUserId }, { $set: { phone: dto.adminPhone } });
    }

    if (dto.planCode) {
      const plan = await this.plans.findOne({ code: dto.planCode });
      if (plan) {
        tenant.currentPlanId = String(plan._id);
        tenant.locationAccessMode = plan.locationAccessMode;
        tenant.locationLimit = plan.maxLocations;
      }
    } else if (dto.locationAccessMode) {
      tenant.locationAccessMode = dto.locationAccessMode;
      tenant.locationLimit = dto.locationAccessMode === 'single' ? 1 : (dto.locationLimit || tenant.locationLimit || 5);
    }

    await tenant.save();
    return tenant;
  }

  /**
   * SuperAdmin deletes / purges tenant account
   */
  async deleteTenant(tenantId: string) {
    const tenant = await this.tenants.findById(tenantId);
    if (!tenant) throw new NotFoundException('Tenant not found');

    const companyId = tenant.companyId;

    // 1. Delete private files from disk before removing their DB records.
    try {
      const files: any[] = await this.uploads.find({ companyId }).select('fileRef').lean();
      for (const f of files) {
        if (f?.fileRef) await this.storage.deleteFile(String(f.fileRef));
      }
    } catch {
      // Storage purge is best-effort; the deletion is still recorded below.
    }

    // Global / system collections that are not scoped to a single tenant's operational data.
    // Security records are retained in redacted form (statutory audit trail) instead of deleted.
    const globalCollections = new Set([
      'tenants',
      'saasplans',
      'superadminteams',
      'settlements',
      'platformoffers',
      'counters',
      'system.views',
      'system.profile',
    ]);
    const retainedAuditCollections = new Set(['auditlogs', 'loginaudits', 'consentrecords']);

    try {
      const db = (this.tenants as any).db;
      const allCols: any[] = typeof db?.collections === 'function' ? await db.collections() : Object.values(db?.collections || {});
      const deletePromises = (allCols || [])
        .filter((c: any) => c?.collectionName && !globalCollections.has(String(c.collectionName).toLowerCase()))
        .filter((c: any) => !retainedAuditCollections.has(String(c.collectionName).toLowerCase()))
        .map((c: any) => c.deleteMany({ companyId }).catch(() => null));
      await Promise.all(deletePromises);

      // Retain the security trail but remove direct identifiers.
      await Promise.all([
        db.collection('auditlogs').updateMany(
          { companyId },
          { $set: { actorId: 'purged', before: null, after: null } },
        ).catch(() => null),
        db.collection('loginaudits').updateMany(
          { companyId },
          { $set: { email: 'purged', userId: 'purged', ip: null, userAgent: null, reason: 'tenant purged' } },
        ).catch(() => null),
        db.collection('consentrecords').updateMany(
          { companyId },
          { $set: { consentId: 'purged', ip: null, userAgent: null } },
        ).catch(() => null),
      ]);
    } catch {
      // Fallback explicit collection cleanup
      await Promise.all([
        this.users.deleteMany({ companyId }),
        this.bookings.deleteMany({ companyId }),
        this.vehicles.deleteMany({ companyId }),
        this.branchModel.deleteMany({ companyId }),
        this.customerModel.deleteMany({ companyId }),
        this.roles.deleteMany({ companyId }),
        this.notifications.deleteMany({ companyId }),
        this.ticketModel.deleteMany({ companyId }),
        this.discountModel.deleteMany({ companyId }),
        this.uploads.deleteMany({ companyId }),
      ]);
    }

    // Finally delete the tenant record itself
    await this.tenants.deleteOne({ _id: tenantId });
    invalidateTenantCache(companyId);

    return { success: true, message: `Tenant account '${tenant.name}' and all associated tenant data purged completely.` };
  }

  /**
   * Update Tenant Status (Active / Suspended)
   */
  async updateTenantStatus(tenantId: string, status: string) {
    const tenant = await this.tenants.findById(tenantId);
    if (!tenant) throw new NotFoundException('Tenant not found');

    // past_due: set when expired but within grace (7d after subscriptionExpiresAt)
    let effectiveStatus = status;
    if (status === 'expired' && tenant.subscriptionExpiresAt) {
      const graceMs = 7 * 24 * 3600 * 1000;
      if (Date.now() - new Date(tenant.subscriptionExpiresAt).getTime() < graceMs) {
        effectiveStatus = 'past_due';
      }
    }
    tenant.status = effectiveStatus;
    await tenant.save();
    invalidateTenantCache(tenant.companyId);

    // Suspend / reactivate ALL users of the company
    if (effectiveStatus === 'suspended') {
      await this.users.updateMany({ companyId: tenant.companyId }, { $set: { status: 'suspended' } });
    } else if (effectiveStatus === 'active' || effectiveStatus === 'trial_active') {
      await this.users.updateMany({ companyId: tenant.companyId, status: 'suspended' }, { $set: { status: 'active' } });
    }

    return tenant;
  }

  /**
   * Platform Analytics Dashboard stats
   */
  async getAnalytics() {
    const totalTenants = await this.tenants.countDocuments();
    const activeTenants = await this.tenants.countDocuments({ status: { $in: ['active', 'trial_active'] } });
    const pendingTrialTenants = await this.tenants.countDocuments({ status: 'trial_pending_payment' });
    const suspendedTenants = await this.tenants.countDocuments({ status: 'suspended' });

    const singleLocationCount = await this.tenants.countDocuments({ locationAccessMode: 'single' });
    const multiLocationCount = await this.tenants.countDocuments({ locationAccessMode: 'multi' });
    const totalAdmins = await this.users.countDocuments();

    // Financial BI Metrics are ledger/plan-derived, never a fabricated ARPU.
    const paidTenants: any[] = await this.tenants
      .find({ status: 'active' })
      .select('currentPlanId')
      .lean();
    const planRows: any[] = await this.plans.find().select('priceMonthlyINR code').lean();
    const planPrice = new Map(planRows.map((p) => [String(p._id), Number(p.priceMonthlyINR) || 0]));
    const planPriceByCode = new Map(planRows.map((p) => [String(p.code), Number(p.priceMonthlyINR) || 0]));
    const activePaidCount = paidTenants.length;
    const mrr = paidTenants.reduce(
      (sum, t) => sum + (planPrice.get(String(t.currentPlanId)) ?? planPriceByCode.get(String(t.currentPlanId)) ?? 0),
      0,
    );
    const arr = mrr * 12;
    const arpu = activePaidCount > 0 ? Math.round(mrr / activePaidCount) : 0;
    const churnRate = totalTenants > 0 ? Number(((suspendedTenants / totalTenants) * 100).toFixed(1)) : 0;
    const activeTrialCount = await this.tenants.countDocuments({ status: 'trial_active' });
    const convertedTrialCount = await this.tenants.countDocuments({
      status: 'active',
      trialFeePaid: true,
    });
    const trialBase = activeTrialCount + convertedTrialCount;
    const trialConversionRate = trialBase > 0
      ? Number(((convertedTrialCount / trialBase) * 100).toFixed(1))
      : 0;
    const pastDueCount = await this.tenants.countDocuments({ status: 'past_due' });
    const totalVehicles = await this.vehicles.countDocuments();

    const gmvAgg: any[] = await this.bookings.aggregate([
      {
        $group: {
          _id: null,
          total: {
            $sum: {
              $ifNull: ['$pricingSnapshot.total', { $ifNull: ['$totalPrice', 0] }],
            },
          },
        },
      },
    ]);
    const totalGmv = Number(gmvAgg?.[0]?.total ?? 0);

    return {
      totalTenants,
      activeTenants,
      activePaidTenants: activePaidCount,
      pendingTrialTenants,
      suspendedTenants,
      singleLocationCount,
      multiLocationCount,
      totalAdmins,
      mrr,
      arr,
      arpu,
      churnRate,
      activeTrialCount,
      convertedTrialCount,
      trialConversionRate,
      pastDueCount,
      totalVehicles,
      totalGmv,
    };
  }

  /**
   * Persist a monthly revenue snapshot. Churn is calculated against the
   * previous snapshot's active tenant IDs, so it is period-based rather than
   * a lifetime suspended/active ratio.
   */
  async generateRevenueSnapshot(period?: string, generatedBy?: string) {
    const selectedPeriod =
      period && /^\d{4}-\d{2}$/.test(String(period))
        ? String(period)
        : new Date().toISOString().slice(0, 7);
    const metrics: any = await this.getAnalytics();
    const activeTenantIds = (
      await this.tenants
        .find({ status: { $in: ['active', 'trial_active'] } })
        .select('_id')
        .lean()
    ).map((t: any) => String(t._id));
    const previous: any = await this.revenueSnapshots
      .findOne({ period: { $lt: selectedPeriod } })
      .select('+activeTenantIds')
      .sort({ period: -1 })
      .lean();
    const previousActive = new Set<string>((previous?.activeTenantIds || []).map(String));
    const currentActive = new Set<string>(activeTenantIds);
    const churnedTenants = previous ? [...previousActive].filter((id) => !currentActive.has(id)).length : 0;
    const newTenants = previous ? [...currentActive].filter((id) => !previousActive.has(id)).length : 0;
    const churnRate = previousActive.size
      ? Math.round((churnedTenants / previousActive.size) * 10000) / 100
      : 0;
    return this.revenueSnapshots.findOneAndUpdate(
      { period: selectedPeriod },
      {
        $set: {
          period: selectedPeriod,
          currency: 'INR',
          mrr: Number(metrics.mrr || 0),
          arr: Number(metrics.arr || 0),
          arpu: Number(metrics.arpu || 0),
          activeTenants: Number(metrics.activeTenants || 0),
          activePaidTenants: Number(metrics.activePaidTenants || 0),
          activeTrialTenants: Number(metrics.activeTrialCount || 0),
          suspendedTenants: Number(metrics.suspendedTenants || 0),
          newTenants,
          churnedTenants,
          churnRate,
          trialConversionRate: Number(metrics.trialConversionRate || 0),
          totalGmv: Number(metrics.totalGmv || 0),
          activeTenantIds,
          generatedBy,
          generatedAt: new Date(),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }

  async listRevenueSnapshots(limit = 24) {
    const take = Math.max(1, Math.min(60, Number(limit) || 24));
    const data = await this.revenueSnapshots
      .find()
      .select('-activeTenantIds')
      .sort({ period: -1 })
      .limit(take)
      .lean();
    return { data, latest: data[0] || null, previous: data[1] || null };
  }

  /**
   * Detailed Subscription Analytics Roster & Best Plan Identifier
   */
  listPlatformInvoices(limit = 100) {
    return this.saasBilling.listPlatformInvoices(limit);
  }

  listPlatformDunning(limit = 100) {
    return this.saasBilling.listPlatformDunning(limit);
  }

  listPlatformChangeOrders(limit = 100) {
    return this.saasBilling.listPlatformChangeOrders(limit);
  }

  listPlatformPayments(limit = 100) {
    return this.payments
      .find()
      .sort({ createdAt: -1 })
      .limit(Math.min(Number(limit) || 100, 300))
      .lean();
  }

  async getPlatformBillingPlans() {
    return this.plans.find({ active: { $ne: false } }).sort({ priceMonthlyINR: 1 }).lean();
  }

  async getTenantBillingInvoice(tenantId: string, invoiceId: string) {
    const tenant = await this.resolveTenant(tenantId);
    return this.saasBilling.getInvoice(
      { companyId: tenant.companyId, email: 'platform-billing' } as AuthUser,
      invoiceId,
    );
  }

  async markTenantInvoicePaid(tenantId: string, invoiceId: string, reference: string | undefined, actor?: AuthUser) {
    const tenant = await this.resolveTenant(tenantId);
    const invoice: any = await this.saasBilling.markInvoicePaid(tenant.companyId, invoiceId, reference);
    await this.auditLog.write({
      companyId: tenant.companyId,
      actorId: actor?.sub,
      action: 'billing.invoice.mark_paid',
      entity: 'saas_invoice',
      entityId: String(invoice._id),
      after: { invoiceNumber: invoice.invoiceNumber, reference, status: invoice.status },
    });
    return invoice;
  }

  async retryTenantDunning(tenantId: string, invoiceId: string | undefined, reason: string | undefined, actor?: AuthUser) {
    const tenant = await this.resolveTenant(tenantId);
    const attempt: any = await this.saasBilling.recordDunning(
      { companyId: tenant.companyId, email: actor?.email || 'platform-billing' } as AuthUser,
      reason || 'Manual retry from billing operations',
      invoiceId,
    );
    await this.auditLog.write({
      companyId: tenant.companyId,
      actorId: actor?.sub,
      action: 'billing.dunning.retry',
      entity: 'saas_dunning_attempt',
      entityId: String(attempt._id),
      after: { invoiceId, reason, attemptNo: attempt.attemptNo },
    });
    return attempt;
  }

  async previewTenantPlanChange(tenantId: string, planId: string, billingCycle: 'monthly' | 'yearly' = 'monthly') {
    const tenant = await this.resolveTenant(tenantId);
    return this.saasBilling.previewPlanChange(
      { companyId: tenant.companyId, email: 'platform-billing' } as AuthUser,
      planId,
      billingCycle,
    );
  }

  async createTenantChangeOrder(
    tenantId: string,
    planId: string,
    billingCycle: 'monthly' | 'yearly' = 'monthly',
    actor?: AuthUser,
  ) {
    const tenant = await this.resolveTenant(tenantId);
    const order: any = await this.saasBilling.createChangeOrder(
      { companyId: tenant.companyId, email: actor?.email || 'platform-billing' } as AuthUser,
      planId,
      billingCycle,
    );
    await this.auditLog.write({
      companyId: tenant.companyId,
      actorId: actor?.sub,
      action: 'billing.change_order.created',
      entity: 'saas_change_order',
      entityId: String(order._id),
      after: { planId, billingCycle, status: order.status, amountDueINR: order.amountDueINR },
    });
    return order;
  }

  async applyTenantChangeOrder(tenantId: string, orderId: string, actor?: AuthUser) {
    const tenant = await this.resolveTenant(tenantId);
    const result: any = await this.saasBilling.applyChangeOrder(
      { companyId: tenant.companyId, email: actor?.email || 'platform-billing' } as AuthUser,
      orderId,
    );
    await this.auditLog.write({
      companyId: tenant.companyId,
      actorId: actor?.sub,
      action: 'billing.change_order.applied',
      entity: 'saas_change_order',
      entityId: orderId,
      after: { applied: result?.applied !== false, planId: result?.order?.toPlanId },
    });
    return result;
  }

  async getSubscriptionRoster() {
    const tenantsList = await this.tenants.find().sort({ createdAt: -1 }).lean();
    const plansList = await this.plans.find().lean();
    const planMap = new Map(plansList.map((p) => [String(p._id), p]));
    const planCodeMap = new Map(plansList.map((p) => [p.code, p]));

    let totalSubscribers = 0;
    let activePaidTenants = 0;
    let freeTrialTenants = 0;
    let expiredTenants = 0;
    const planAdoption: Record<string, { code: string; name: string; tenantCount: number; estRevenue: number }> = {};

    for (const p of plansList) {
      planAdoption[p.code] = { code: p.code, name: p.name, tenantCount: 0, estRevenue: 0 };
    }

    const roster = tenantsList.map((t: any) => {
      totalSubscribers++;
      const isTrial = t.status === 'trial_pending_payment' || t.status === 'trial_active';
      const isPaid = t.status === 'active';
      const isExpired = ['suspended', 'expired', 'frozen', 'trial_expired', 'expired_wiped'].includes(String(t.status));

      if (isTrial) freeTrialTenants++;
      if (isPaid) activePaidTenants++;
      if (isExpired) expiredTenants++;

      let planObj = planMap.get(String(t.currentPlanId)) || planCodeMap.get(t.locationAccessMode === 'multi' ? 'business_multi' : 'starter_single');
      const planCode = planObj ? planObj.code : 'starter_single';

      if (!planAdoption[planCode]) {
        planAdoption[planCode] = { code: planCode, name: planObj?.name || planCode, tenantCount: 0, estRevenue: 0 };
      }
      planAdoption[planCode].tenantCount++;
      planAdoption[planCode].estRevenue += (planObj?.priceMonthlyINR ?? 0);

      return {
        ...t,
        planName: planObj?.name || 'Starter Plan',
        planCode,
        monthlyPrice: planObj?.priceMonthlyINR ?? 0,
        isTrial,
        isPaid,
        isExpired,
      };
    });

    let bestPlan = { code: 'starter_single', name: 'Starter Plan', tenantCount: 0, estRevenue: 0 };
    for (const code in planAdoption) {
      if (planAdoption[code].tenantCount > bestPlan.tenantCount || planAdoption[code].estRevenue > bestPlan.estRevenue) {
        bestPlan = planAdoption[code];
      }
    }

    return {
      summary: {
        totalSubscribers,
        activePaidTenants,
        freeTrialTenants,
        expiredTenants,
        bestPerformingPlan: bestPlan,
      },
      planAdoption: Object.values(planAdoption),
      roster,
    };
  }

  /**
   * Platform Offers CRUD & Global Announcement Engine
   */
  async getBroadcastOffers() {
    let offers = await this.offerModel.find().sort({ createdAt: -1 }).lean();
    if (offers.length === 0) {
      await this.offerModel.create([
        { title: '🚀 Annual SaaS Upgrade - 30% Extra Fleet Limit', code: 'ANNUAL30', discountPercent: 30, validTill: new Date('2026-10-31'), targetTier: 'all', description: 'Upgrade your billing to annual payment and unlock 30% additional active vehicle capacity on your tenant account.', status: 'active' },
        { title: '⚡ OBD-II Telematics & Fastag Integration Bundle', code: 'FASTAG100', discountPercent: 100, validTill: new Date('2026-09-30'), targetTier: 'pro_multi', description: 'Zero setup fee for instant NHAI Fastag auto-toll collection and GPS OBD-II telematics data stream.', status: 'active' },
      ]);
      offers = await this.offerModel.find().sort({ createdAt: -1 }).lean();
    }
    return offers;
  }

  async broadcastOffer(dto: { title: string; body?: string; description?: string; code: string; discountPercent: number; targetTier?: string; validTill?: Date }) {
    const code = (dto.code || `PROMO-${Date.now()}`).toUpperCase().trim();
    const existing = await this.offerModel.findOne({ code });
    let offer;

    if (existing) {
      existing.title = dto.title;
      existing.discountPercent = Number(dto.discountPercent) || 10;
      existing.description = dto.description || dto.body || existing.description;
      existing.targetTier = dto.targetTier || 'all';
      existing.status = 'active';
      await existing.save();
      offer = existing;
    } else {
      offer = await this.offerModel.create({
        title: dto.title,
        code,
        discountPercent: Number(dto.discountPercent) || 10,
        description: dto.description || dto.body || 'Special Platform Discount',
        targetTier: dto.targetTier || 'all',
        validTill: dto.validTill || new Date(Date.now() + 30 * 86400000),
        status: 'active',
      });
    }

    // Broadcast to all active tenant admins
    const notifications = await this.notificationDelivery();
    const tenants = await this.tenants.find({ status: { $ne: 'deleted' } }).lean();
    for (const t of tenants) {
      await notifications.notify(t.companyId, {
        userId: t.adminUserId ? String(t.adminUserId) : undefined,
        event: 'superadmin.broadcast_offer',
        channel: 'in-app',
        internal: true,
        title: `📢 Special Offer: ${dto.title}`,
        body: dto.description || dto.body || `Use code ${code} for ${dto.discountPercent}% OFF!`,
        data: { code, discountPercent: dto.discountPercent, broadcastAt: new Date() },
      });
    }

    return { success: true, offer, message: `Offer '${code}' created & broadcasted to ${tenants.length} tenant admins.` };
  }

  async updateBroadcastOffer(id: string, dto: any) {
    const updated = await this.offerModel.findByIdAndUpdate(id, { $set: dto }, { new: true });
    return { success: true, offer: updated, message: 'Offer updated successfully.' };
  }

  async deleteBroadcastOffer(id: string) {
    await this.offerModel.findByIdAndDelete(id);
    return { success: true, message: 'Offer deleted successfully.' };
  }

  /**
   * Security Audit Logs (Latest first)
   */
  async getAuditLogs(page = 1, limit = 50) {
    const p = Math.max(1, page);
    const l = Math.min(limit, 100);
    const [items, total] = await Promise.all([
      this.audits.find().sort({ createdAt: -1 }).skip((p - 1) * l).limit(l).lean(),
      this.audits.countDocuments(),
    ]);
    return { data: items, meta: { total, page: p, limit: l, pages: Math.ceil(total / l) } };
  }

  /**
   * Platform System Health Monitor
   */
  async getSystemHealth() {
    const mem = process.memoryUsage();
    const mongoOk = this.conn.readyState === 1;
    const redisPing = await this.redis.ping();
    const redisOk = redisPing === 'PONG' || this.redis.ready;
    const slo = await this.metrics.snapshot();
    return {
      status: mongoOk && redisOk ? 'healthy' : 'degraded',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      instance: { pid: process.pid, hostname: hostname() },
      nodeVersion: process.version,
      slo,
      memoryUsage: {
        rssMb: Math.round(mem.rss / (1024 * 1024)),
        heapTotalMb: Math.round(mem.heapTotal / (1024 * 1024)),
        heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      },
      environment: process.env.NODE_ENV ?? 'development',
      mongodb: { status: mongoOk ? 'connected' : 'disconnected' },
      redis: { status: redisOk ? 'active' : redisPing === 'disabled' ? 'disabled' : 'unreachable' },
    };
  }

  /**
   * Unlock Tenant Admin User Account
   */
  async unlockTenantAdmin(tenantId: string) {
    const tenant = await this.tenants.findById(tenantId);
    if (!tenant) throw new NotFoundException('Tenant not found');

    await this.users.updateOne(
      { _id: tenant.adminUserId },
      {
        $set: {
          status: 'active',
          isLocked: false,
          failedLoginAttempts: 0,
          lockedAt: null,
          lockedBySuperAdminOnly: false,
        },
      },
    );

    if (tenant.status === 'suspended') {
      tenant.status = 'active';
      await tenant.save();
      invalidateTenantCache(tenant.companyId);
    }

    return { success: true, message: `Admin account for ${tenant.name} unlocked successfully.` };
  }

  /**
   * Change SuperAdmin Password
   */
  async changeSuperAdminPassword(userId: string, currentPass: string, newPass: string) {
    const user = await this.users.findById(userId).select('+passwordHash');
    if (!user) throw new NotFoundException('User not found');

    const ok = await bcrypt.compare(currentPass, user.passwordHash);
    if (!ok) throw new BadRequestException('Current password is incorrect');

    user.passwordHash = await bcrypt.hash(newPass, 10);
    user.mustChangePassword = false;
    user.isTemporaryPassword = false;
    user.tokenVersion = (user.tokenVersion || 0) + 1;
    await user.save();

    return { success: true, message: 'Password updated successfully' };
  }

  /**
   * Support Impersonation Mode (Generates support token for SuperAdmin to view tenant console)
   */
  async getTenant360(tenantId: string) {
    const tenant: any = await this.resolveTenant(tenantId);
    if (!tenant) throw new NotFoundException('Tenant not found');
    const companyId = tenant.companyId;
    const user = { companyId } as AuthUser;
    const [entitlements, invoices, tickets, contracts, saasPayments, audits, counts, memberships] = await Promise.all([
      this.saasBilling.getEntitlements(user).catch(() => null),
      this.saasBilling.getInvoices(user).catch(() => []),
      this.ticketModel.find({ companyId }).sort({ createdAt: -1 }).limit(10).lean(),
      this.contractModel.find({ companyId }).sort({ createdAt: -1 }).limit(10).lean(),
      this.payments.find({ companyId }).sort({ createdAt: -1 }).limit(10).lean(),
      this.audits.find({ companyId }).sort({ createdAt: -1 }).limit(20).lean(),
      Promise.all([
        this.branchModel.countDocuments({ companyId, status: { $ne: 'deleted' } }),
        this.vehicles.countDocuments({ companyId }),
        this.bookings.countDocuments({ companyId }),
        this.customerModel.countDocuments({ companyId }),
        this.users.countDocuments({ companyId, status: 'active' }),
      ]),
      this.memberships.find({ companyId, status: 'active' }).select('userId roleIds branchIds allBranches isOwner').limit(50).lean(),
    ]);
    return {
      tenant,
      plan: entitlements?.plan || null,
      limits: entitlements?.limits || {},
      usage: entitlements?.usage || {},
      features: entitlements?.features || {},
      invoices,
      saasPayments,
      tickets,
      contracts,
      audits,
      memberships,
      counts: {
        branches: counts[0],
        vehicles: counts[1],
        bookings: counts[2],
        customers: counts[3],
        activeUsers: counts[4],
      },
    };
  }

  async impersonateTenantAdmin(tenantId: string, actor?: AuthUser, options: { reason?: string; minutes?: number } = {}) {
    const reason = String(options?.reason || '').trim();
    if (reason.length < 5) throw new BadRequestException('An explicit impersonation reason (min 5 chars) is required');
    const minutes = Math.max(5, Math.min(60, Number(options?.minutes) || 10));
    const isValidId = /^[a-f0-9]{24}$/i.test(String(tenantId || ''));
    const tenant: any = isValidId
      ? await this.tenants.findById(tenantId)
      : await this.tenants.findOne({ companyId: tenantId });
    if (!tenant) throw new NotFoundException('Tenant not found');

    // Always impersonate the tenant owner — never "the first user in the tenant"
    // (which could be a driver or a customer).
    let adminUser: any = null;
    if (tenant.adminUserId && /^[a-f0-9]{24}$/i.test(String(tenant.adminUserId))) {
      adminUser = await this.users.findById(tenant.adminUserId).select('+passwordHash');
    }
    if (!adminUser) {
      adminUser = await this.users.findOne({
        companyId: tenant.companyId,
        $or: [{ role: 'TENANT_ADMIN' }, { email: tenant.adminEmail }],
      }).select('+passwordHash');
    }
    if (!adminUser) throw new NotFoundException(`Admin user for company '${tenant.name}' not found`);

    const secret = this.config.get<string>('app.jwtAccessSecret') || this.config.get<string>('JWT_SECRET');
    if (!secret) throw new BadRequestException('JWT secret is not configured');
    const accessToken = this.jwt.sign(
      {
        sub: String(adminUser._id),
        email: adminUser.email,
        companyId: adminUser.companyId,
        permissions: ['*'],
        isTenantAdmin: true,
        impersonated: true,
        impersonatedBy: actor?.sub ? String(actor.sub) : undefined,
        impersonationReason: reason,
        impersonationExpiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
        tv: adminUser.tokenVersion ?? 0,
        aud: 'impersonate',
      },
      { secret, expiresIn: `${minutes}m` },
    );

    await this.audits.create({
      companyId: tenant.companyId,
      userId: String(adminUser._id),
      email: adminUser.email,
      ip: 'support-console',
      userAgent: `Support impersonation by ${actor?.email ?? 'unknown'}`,
      success: true,
      reason: `Support session for '${tenant.name}' opened by ${actor?.email ?? 'unknown'} (${actor?.sub ?? '-'}): ${reason}`,
    });

    return {
      accessToken,
      expiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
      reason,
      user: {
        id: adminUser._id,
        email: adminUser.email,
        name: adminUser.name,
        companyId: adminUser.companyId,
        companyName: tenant.name,
        role: adminUser.role || 'TENANT_ADMIN',
        isImpersonated: true,
        impersonatedBy: actor?.sub ? String(actor.sub) : undefined,
      },
    };
  }

  /**
   * B2B SaaS Tax Invoice Generator for Tenant Subscription Payments (SAC Code 998313)
   */
  async generateSaaSInvoice(tenantId: string) {
    return this.saasBilling.getOrCreateInvoiceForTenant(tenantId);
  }

  private async resolveTenant(tenantId: string): Promise<any> {
    const tenant = /^[a-f0-9]{24}$/i.test(String(tenantId))
      ? await this.tenants.findById(tenantId)
      : await this.tenants.findOne({ companyId: tenantId });
    if (!tenant) throw new NotFoundException('Tenant not found');
    return tenant;
  }

  async getTenantEntitlements(tenantId: string) {
    const tenant = await this.resolveTenant(tenantId);
    const entitlements: any = await this.saasBilling.getEntitlements({ companyId: tenant.companyId } as AuthUser);
    return {
      ...entitlements,
      catalogue: getFeatureCataloguePayload(),
      tenant: {
        id: String(tenant._id),
        name: tenant.name,
        companyId: tenant.companyId,
        status: tenant.status,
        planId: tenant.currentPlanId || null,
        subscriptionExpiresAt: tenant.subscriptionExpiresAt || null,
        trialExpiresAt: tenant.trialExpiresAt || null,
        locationAccessMode: tenant.locationAccessMode || 'single',
        locationLimit: tenant.locationLimit ?? 1,
      },
    };
  }

  async updateTenantEntitlements(
    tenantId: string,
    body: { limitOverrides?: Record<string, number | null>; featureOverrides?: Record<string, boolean | null> },
  ) {
    const tenant = await this.resolveTenant(tenantId);
    const limits: Record<string, number> = { ...(tenant.limitOverrides || {}) };
    const features: Record<string, boolean> = { ...(tenant.featureOverrides || {}) };

    for (const [rawKey, value] of Object.entries(body?.limitOverrides || {})) {
      const key = canonicalLimitOverrideKey(rawKey);
      if (!key) throw new BadRequestException(`Unknown limit override key '${rawKey}'`);
      const definition = SUBSCRIPTION_LIMITS.find(
        (limit) => limit.overrideKey === key || limit.key === key,
      );
      // Clear any legacy alias (plan column key or canonical override key) so
      // "inherit plan" cannot leave a stale duplicate behind.
      delete limits[rawKey];
      delete limits[key];
      if (definition?.key) delete limits[definition.key];
      if (definition?.overrideKey) delete limits[definition.overrideKey];
      if (value === null || value === undefined) continue;
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric < 0) {
        throw new BadRequestException(`Invalid limit override for '${rawKey}'`);
      }
      limits[key] = numeric;
    }
    for (const [rawKey, value] of Object.entries(body?.featureOverrides || {})) {
      const key = String(rawKey || '').trim();
      if (!key) continue;
      if (!KNOWN_FEATURE_KEYS.has(key)) {
        throw new BadRequestException(`Unknown feature key '${rawKey}'`);
      }
      if (value === null || value === undefined) delete features[key];
      else features[key] = Boolean(value);
    }

    tenant.limitOverrides = limits;
    tenant.featureOverrides = features;
    await tenant.save();
    invalidateTenantCache(tenant.companyId);
    return {
      success: true,
      companyId: tenant.companyId,
      limitOverrides: limits,
      featureOverrides: features,
    };
  }

  async issueTenantCreditNote(
    tenantId: string,
    invoiceId: string,
    amount?: number,
    reason?: string,
    actor?: AuthUser,
  ) {
    const tenant = await this.resolveTenant(tenantId);
    const note: any = await this.saasBilling.issueCreditNote(
      { companyId: tenant.companyId, email: actor?.email || 'platform-billing' } as AuthUser,
      invoiceId,
      amount,
      reason,
      tenant.companyId,
    );
    await this.auditLog.write({
      companyId: tenant.companyId,
      actorId: actor?.sub,
      action: 'billing.credit_note.issued',
      entity: 'saas_credit_note',
      entityId: String(note._id),
      after: { invoiceId, amount: note.amount, reason: note.reason },
    });
    return note;
  }

  /**
   * Razorpay Subscription Webhook Event Audit Log & Auto-Retry Engine
   */
  async getWebhookLogs() {
    const rows: any[] = await this.webhookEvents.find().sort({ createdAt: -1 }).limit(100).lean();
    return rows.map((row) => ({
      id: String(row._id),
      event: row.event,
      companyId: row.companyId,
      amount: Number(row.payload?.payload?.payment?.entity?.amount || 0) / 100,
      status: row.status,
      attempts: row.attempts ?? 0,
      lastError: row.error,
      createdAt: row.createdAt,
    }));
  }

  async retryWebhook(logId: string) {
    const event = await this.webhookEvents.findByIdAndUpdate(
      logId,
      { $set: { status: 'retry_requested', error: undefined }, $inc: { attempts: 1 } },
      { new: true },
    );
    if (!event) throw new NotFoundException(`Webhook event '${logId}' not found`);
    return { success: true, message: 'Webhook event queued for retry', event };
  }

  /**
   * Modular Feature Flag Matrix per SaaS Plan Tier
   */
  async getFeatureMatrix() {
    const defaults: Record<string, boolean> = Object.fromEntries(
      SUBSCRIPTION_FEATURES.map((feature) => [feature.key, false]),
    );
    const plans = await this.plans.find().sort({ priceMonthlyINR: 1 }).lean();
    return plans.map((plan: any) => ({
      code: plan.code,
      name: plan.name,
      features: { ...defaults, ...(plan.featureMatrix ?? {}) },
    }));
  }

  async updateFeatureMatrix(planCode: string, features: any) {
    const matrix: Record<string, boolean> = {};
    for (const feature of SUBSCRIPTION_FEATURES) {
      matrix[feature.key] = Boolean(features?.[feature.key]);
    }
    const plan = await this.plans.findOneAndUpdate(
      { code: planCode },
      { $set: { featureMatrix: matrix }, $inc: { version: 1 } },
      { new: true },
    );
    if (!plan) throw new NotFoundException(`SaaS plan '${planCode}' not found`);
    invalidateTenantCache();
    return { success: true, planCode, features: plan.featureMatrix ?? {}, message: `Feature matrix updated for plan tier '${planCode}'.` };
  }

  /**
   * Platform Communication Gateway Health (DLT SMS & Meta WhatsApp API)
   */
  async getGatewayHealth() {
    const smsConfigured = Boolean(
      (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER) ||
      process.env.SMS_WEBHOOK_URL,
    );
    const whatsappConfigured = Boolean(
      (process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID) ||
      process.env.WHATSAPP_WEBHOOK_URL,
    );
    const emailConfigured = Boolean(
      process.env.RESEND_API_KEY || process.env.SENDGRID_API_KEY || process.env.EMAIL_WEBHOOK_URL,
    );
    const pushConfigured = Boolean(process.env.PUSH_KEY || process.env.PUSH_WEBHOOK_URL);
    const status = (ok: boolean) => (ok ? 'CONFIGURED' : 'NOT_CONFIGURED');
    return {
      dltSms: {
        provider: process.env.SMS_WEBHOOK_URL ? 'SMS Webhook' : 'Twilio',
        status: status(smsConfigured),
        configured: smsConfigured,
        fromNumberConfigured: Boolean(process.env.TWILIO_FROM_NUMBER),
      },
      whatsApp: {
        provider: process.env.WHATSAPP_WEBHOOK_URL ? 'WhatsApp Webhook' : 'Meta WhatsApp Cloud API',
        status: status(whatsappConfigured),
        configured: whatsappConfigured,
        phoneNumberIdConfigured: Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID),
      },
      emailSmtp: {
        provider: process.env.RESEND_API_KEY ? 'Resend' : process.env.SENDGRID_API_KEY ? 'SendGrid' : process.env.EMAIL_WEBHOOK_URL ? 'Email Webhook' : 'None',
        status: status(emailConfigured),
        configured: emailConfigured,
      },
      push: {
        provider: process.env.PUSH_WEBHOOK_URL ? 'Push Webhook' : 'Expo Push',
        status: status(pushConfigured),
        configured: pushConfigured,
      },
      turnstile: {
        status: status(Boolean(process.env.TURNSTILE_SECRET)),
        configured: Boolean(process.env.TURNSTILE_SECRET),
      },
      razorpay: {
        status: status(Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)),
        configured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
      },
      database: { status: 'CONNECTED' },
      generatedAt: new Date().toISOString(),
    };
  }

  /**
   * SuperAdmin Team & Sales Partner Recurring Commission Engine
   * Calculates monthly commissions ONLY for referred tenants whose subscription is ACTIVE.
   */
  async getSuperadminTeam(): Promise<any[]> {
    let teamList = await this.teamModel.find().lean();
    if (teamList.length === 0) {
      // Seed initial team members if empty
      await this.teamModel.create([
        { name: 'Rahul Sharma', email: 'rahul.sharma@vedasynk.com', role: 'SUPERADMIN', status: 'active', phone: '+91 98765 11111' },
        { name: 'Priya Verma', email: 'priya.v@vedasynk.com', role: 'SUPPORT_ENGINEER', status: 'active', phone: '+91 98765 22222' },
        { name: 'Amit Patel (Sales Partner)', email: 'amit.patel@partner.com', role: 'SALES_PARTNER', promoCode: 'AMIT10', commissionType: 'percentage', commissionValue: 10, status: 'active', phone: '+91 98765 33333' },      ]);
      teamList = await this.teamModel.find().lean();
    }

    const allTenants = await this.tenants.find().lean();
    const tenantMap = new Map(allTenants.map((t) => [String(t._id), t]));
    const plansList = await this.plans.find().lean();
    const planMap = new Map(
      plansList.flatMap((plan) => [
        [String(plan._id), plan] as [string, any],
        [plan.code, plan] as [string, any],
      ]),
    );

    return Promise.all(
      teamList.map(async (member) => {
        let totalActiveCommissionINR = 0;
        let activeReferredCount = 0;
        let freeTrialCount = 0;
        let inactiveReferredCount = 0;

        const referrals = (member.referredTenantIds || []).map((tId) => {
          const tenant = tenantMap.get(tId);
          if (!tenant) return null;

          const isTenantActive = tenant.status === 'active';
          const isTrial = tenant.status === 'trial_pending_payment' || tenant.status === 'trial_active' || tenant.status === 'trial_expired';

          const plan = planMap.get(String(tenant.currentPlanId || ''));
          const planPrice = Number(plan?.priceMonthlyINR ?? 0);

          let calculatedCommission = 0;
          let statusNote = 'In Free Trial (₹0 Comm)';

          if (isTenantActive) {
            activeReferredCount++;
            calculatedCommission = member.commissionType === 'percentage'
              ? Math.round(planPrice * (member.commissionValue / 100))
              : member.commissionValue;
            totalActiveCommissionINR += calculatedCommission;
            statusNote = `Active Paid (${member.commissionType === 'percentage' ? `${member.commissionValue}%` : `₹${member.commissionValue}`} share earned)`;
          } else if (isTrial) {
            freeTrialCount++;
            statusNote = 'In Free Trial (₹0 Comm)';
          } else {
            inactiveReferredCount++;
            statusNote = `Halted (${tenant.status})`;
          }

          return {
            tenantId: tenant._id,
            companyId: tenant.companyId,
            tenantName: tenant.name,
            adminEmail: tenant.adminEmail,
            subscriptionStatus: tenant.status,
            locationAccessMode: tenant.locationAccessMode || 'single',
            locationLimit: tenant.locationLimit || 1,
            isCommissionActive: isTenantActive,
            isTrial,
            planId: plan ? String(plan._id) : null,
            planCode: plan?.code || null,
            planName: plan?.name || 'Unassigned plan',
            monthlyPlanPrice: planPrice,
            commissionType: member.commissionType,
            commissionValue: member.commissionValue,
            monthlyCommissionEarned: calculatedCommission,
            statusNote,
          };
        }).filter(Boolean);

        // Phase 5 harden: promo codes come from DB only — no hardcoded fallback.
        const promoCode = member.promoCode ?? undefined;

        return {
          ...member,
          promoCode,
          totalActiveCommissionINR,
          activeReferredCount,
          freeTrialCount,
          inactiveReferredCount,
          totalReferredCount: referrals.length,
          referrals,
        };
      }),
    );
  }

  async createSuperadminTeamMember(body: any) {
    const email = (body.email || '').toLowerCase().trim();
    if (!email) throw new BadRequestException('Team member email is required');
    const existing = await this.teamModel.findOne({ email });
    if (existing) throw new BadRequestException('Team member email already registered');
    const existingUser = await this.users.findOne({ email }).lean();
    if (existingUser) throw new BadRequestException('A login already exists for this email');

    const role = body.role || 'SALES_PARTNER';
    if (!['SUPERADMIN', 'SUPPORT_ENGINEER', 'BILLING_MANAGER', 'SALES_PARTNER'].includes(role)) {
      throw new BadRequestException('Invalid platform team role');
    }
    const promoCode = body.promoCode ? body.promoCode.trim().toUpperCase() : `${String(body.name || 'Partner').split(' ')[0].toUpperCase()}10`;
    const tempPassword = body.password || generateDefaultPassword(body.name || role, body.phone || '0000000000', 'STAFF');
    const passwordHash = await bcrypt.hash(tempPassword, 10);

    const member = await this.teamModel.create({
      name: body.name,
      email,
      role,
      promoCode,
      commissionType: body.commissionType || 'percentage',
      commissionValue: Number(body.commissionValue) || 10,
      status: 'active',
      phone: body.phone,
      assignedTenantIds: Array.isArray(body.assignedTenantIds) ? body.assignedTenantIds.map(String) : [],
    });

    await this.users.create({
      companyId: 'platform_global',
      name: body.name,
      email,
      phone: body.phone || '0000000000',
      passwordHash,
      status: 'active',
      allBranches: true,
      branchIds: [],
      roleIds: [],
      role,
      mustChangePassword: true,
      isTemporaryPassword: true,
    });

    return {
      ...member.toObject(),
      credentials: {
        email,
        temporaryPassword: tempPassword,
        mustChangePassword: true,
      },
    };
  }

  async activateTeamMember(id: string) {
    const member: any = await this.teamModel.findById(id);
    if (!member) throw new NotFoundException('Team member not found');
    const email = String(member.email || '').toLowerCase().trim();
    if (!email) throw new BadRequestException('Team member email is required');
    let temporaryPassword: string | undefined;
    const existingUser: any = await this.users.findOne({ companyId: 'platform_global', email }).lean();
    if (!existingUser) {
      temporaryPassword = generateDefaultPassword(member.name || member.role, member.phone || '0000000000', 'STAFF');
      const passwordHash = await bcrypt.hash(temporaryPassword, 10);
      await this.users.create({
        companyId: 'platform_global',
        name: member.name,
        email,
        phone: member.phone || '0000000000',
        passwordHash,
        status: 'active',
        allBranches: true,
        branchIds: [],
        roleIds: [],
        role: member.role,
        isPlatformSuperAdmin: member.role === 'SUPERADMIN',
        mustChangePassword: true,
        isTemporaryPassword: true,
      });
    }
    member.status = 'active';
    await member.save();
    if (temporaryPassword) {
      await this.emailCredentials.sendPartnerApproved(email, member.name, temporaryPassword);
    }
    return {
      success: true,
      member,
      ...(temporaryPassword
        ? { credentials: { email, temporaryPassword, mustChangePassword: true } }
        : {}),
    };
  }

  async updatePartnerCompliance(
    id: string,
    body: { kycStatus?: string; kycDocumentRef?: string; clawbackDays?: number; payoutMethod?: string; payoutDetails?: string; partnerTier?: string },
    actorEmail?: string,
  ) {
    const member: any = await this.teamModel.findById(id);
    if (!member) throw new NotFoundException('Team member not found');
    if (body?.kycStatus !== undefined) {
      if (!['pending', 'verified', 'rejected'].includes(String(body.kycStatus))) {
        throw new BadRequestException('Invalid KYC status');
      }
      member.kycStatus = body.kycStatus;
      if (body.kycStatus === 'verified') {
        member.kycVerifiedAt = new Date();
        member.kycVerifiedBy = actorEmail;
      }
    }
    if (body?.kycDocumentRef !== undefined) member.kycDocumentRef = body.kycDocumentRef ? String(body.kycDocumentRef).slice(0, 500) : undefined;
    if (body?.clawbackDays !== undefined) member.clawbackDays = Math.max(0, Math.min(365, Number(body.clawbackDays) || 0));
    if (body?.payoutMethod !== undefined) member.payoutMethod = body.payoutMethod ? String(body.payoutMethod).slice(0, 120) : undefined;
    if (body?.payoutDetails !== undefined) member.payoutDetails = body.payoutDetails ? String(body.payoutDetails).slice(0, 2000) : undefined;
    if (body?.partnerTier !== undefined) {
      if (!['bronze', 'silver', 'gold', 'platinum'].includes(String(body.partnerTier))) {
        throw new BadRequestException('Invalid partner tier');
      }
      member.partnerTier = body.partnerTier;
    }
    await member.save();
    return member;
  }

  async recordPartnerClawback(
    id: string,
    body: { amount?: number; reason?: string; referralTenantId?: string },
    actorEmail?: string,
  ) {
    const member: any = await this.teamModel.findById(id);
    if (!member) throw new NotFoundException('Team member not found');
    if (member.role !== 'SALES_PARTNER') throw new BadRequestException('Clawbacks apply to sales partners only');
    const amount = Number(body?.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('A positive clawback amount is required');
    if (!body?.reason) throw new BadRequestException('Clawback reason is required');
    member.clawbackRecords = [
      ...(member.clawbackRecords || []),
      {
        amount,
        reason: String(body.reason).slice(0, 1000),
        referralTenantId: body.referralTenantId ? String(body.referralTenantId) : undefined,
        recordedBy: actorEmail,
        recordedAt: new Date(),
      },
    ];
    member.clawbackTotal = Number(member.clawbackTotal || 0) + amount;
    await member.save();
    return member;
  }

  async getPartnerStatement(id: string) {
    const team: any[] = await this.getSuperadminTeam();
    const partner = team.find((m) => String(m._id) === String(id));
    if (!partner) throw new NotFoundException('Partner not found');
    const gross = Number(partner.totalActiveCommissionINR || 0);
    const clawback = Number(partner.clawbackTotal || 0);
    return {
      partner: {
        id: partner._id,
        name: partner.name,
        email: partner.email,
        promoCode: partner.promoCode,
        tier: partner.partnerTier || 'bronze',
        kycStatus: partner.kycStatus || 'pending',
        payoutMethod: partner.payoutMethod,
      },
      referrals: partner.referrals || [],
      totals: {
        grossCommissionINR: gross,
        clawbackINR: clawback,
        netCommissionINR: Math.max(0, Math.round((gross - clawback) * 100) / 100),
      },
      clawbackRecords: partner.clawbackRecords || [],
      generatedAt: new Date().toISOString(),
    };
  }

  async applyPartner(body: { name: string; email: string; phone: string; companyName?: string; promoCode?: string }) {
    // Controller DTO validates shape; cap lengths again here before persisting.
    const email = String(body.email || '').toLowerCase().trim().slice(0, 180);
    if (!email) throw new BadRequestException('Email is required');
    const name = String(body.name || '').trim().slice(0, 120);
    const phone = String(body.phone || '').trim().slice(0, 20);
    if (!name || !phone) throw new BadRequestException('Name and phone are required');
    const existing = await this.teamModel.findOne({ email }).lean();
    if (existing) throw new BadRequestException('A partner application or account already exists for this email');
    const requested = String(body.promoCode || '').trim().toUpperCase().slice(0, 40);
    const promoCode = /^[A-Z0-9_-]{3,40}$/.test(requested) ? requested : `${name.split(' ')[0].toUpperCase()}10`;
    const member = await this.teamModel.create({
      name,
      email,
      phone,
      role: 'SALES_PARTNER',
      promoCode,
      commissionType: 'percentage',
      commissionValue: 10,
      status: 'inactive',
      assignedTenantIds: [],
    });
    await this.emailCredentials.sendPartnerApplicationReceived(email, body.name);
    try {
      await this.notifyPlatformTeam({
        event: 'partner.application',
        title: 'New Sales Partner application',
        body: `${body.name} (${email}) applied to become a sales partner. Review and activate from Team Roster.`,
        data: { applicationId: String(member._id), email },
      });
    } catch {
      /* notification is non-blocking */
    }
    return { success: true, message: 'Partner application received for review.', applicationId: String(member._id) };
  }

  async assignReferredTenant(partnerId: string, tenantId: string) {
    const member = await this.teamModel.findById(partnerId);
    if (!member) throw new NotFoundException('Team member not found');

    if (member.role === 'SUPPORT_ENGINEER') {
      if (!member.assignedTenantIds.includes(tenantId)) {
        member.assignedTenantIds.push(tenantId);
        await member.save();
      }
      return { success: true, message: 'Tenant assigned to support engineer' };
    }
    if (!member.referredTenantIds.includes(tenantId)) {
      member.referredTenantIds.push(tenantId);
      await member.save();
    }
    return { success: true, message: 'Referred tenant linked to partner successfully' };
  }

  private async supportAssignedTenantIds(user: AuthUser): Promise<string[]> {
    const member: any = await this.teamModel.findOne({
      email: (user.email || '').toLowerCase().trim(),
      role: 'SUPPORT_ENGINEER',
    }).select('assignedTenantIds').lean();
    return (member?.assignedTenantIds ?? []).map(String);
  }

  async assertSupportTenantAccess(user: AuthUser, tenantId?: string) {
    if (user.isPlatformSuperAdmin) return;
    if (!tenantId) throw new ForbiddenException('Tenant context is required');
    if ((user.role === 'TENANT_ADMIN' || user.isTenantAdmin) && String(tenantId) === String(user.companyId)) return;
    if (user.role === 'SUPPORT_ENGINEER') {
      const assigned = await this.supportAssignedTenantIds(user);
      if (assigned.includes(String(tenantId))) return;
    }
    throw new ForbiddenException('Support access is not assigned to this tenant');
  }

  private async assertTicketAccess(user: AuthUser, ticket: any) {
    const tenantId = ticket?.companyId || ticket?.tenantId;
    await this.assertSupportTenantAccess(user, tenantId);
  }

  /** Role-scoped support ticket list: superadmin all, tenant admin own, support only assigned tenants. */
  async getSupportTicketsForUser(user: AuthUser): Promise<any[]> {
    if (user.role === 'SUPPORT_ENGINEER' && !user.isPlatformSuperAdmin) {
      const assigned = await this.supportAssignedTenantIds(user);
      const all = await this.getSupportEngineerWorkspace();
      return all.filter((t: any) =>
        [t.companyId, t.tenantId].map(String).some((tenantId) => assigned.includes(tenantId)),
      );
    }
    const all = await this.getSupportTickets();
    if (user.isPlatformSuperAdmin) return all;
    if (user.role === 'TENANT_ADMIN' || user.isTenantAdmin) {
      return all.filter((t) => String(t.companyId || t.tenantId) === String(user.companyId));
    }
    throw new ForbiddenException('Support access denied');
  }

  async getTenantSupportTicketsForUser(user: AuthUser, tenantId: string) {
    await this.assertSupportTenantAccess(user, tenantId);
    return this.getTenantSupportTickets(tenantId);
  }

  async getTenantPayoutsForUser(user: AuthUser, tenantId: string) {
    if (!user.isPlatformSuperAdmin) {
      if (!(user.role === 'TENANT_ADMIN' || user.isTenantAdmin) || String(tenantId) !== String(user.companyId)) {
        throw new ForbiddenException('Tenant payout access denied');
      }
    }
    return this.getTenantPayoutSettlements(tenantId);
  }

  async createSupportTicketForUser(user: AuthUser, body: any) {
    const tenantId = user.isPlatformSuperAdmin
      ? (body.tenantId || body.companyId)
      : (user.companyId);
    await this.assertSupportTenantAccess(user, tenantId);
    return this.createSupportTicket({
      ...body,
      tenantId,
      companyId: tenantId,
      senderName: user.name || user.email,
    });
  }

  async updateTicketStatusForUser(user: AuthUser, id: string, body: any) {
    const ticket = await this.findTicketDocument(id);
    if (!ticket) throw new NotFoundException('Ticket not found');
    await this.assertTicketAccess(user, ticket);
    return this.updateTicketStatus(id, body.status, body.assignedTo, body.priority, ticket.companyId);
  }

  async escalateTicketForUser(user: AuthUser, id: string, body: { reason?: string }) {
    const ticket: any = await this.findTicketDocument(id);
    if (!ticket) throw new NotFoundException('Ticket not found');
    await this.assertTicketAccess(user, ticket);
    if (['resolved', 'closed'].includes(String(ticket.status))) {
      throw new BadRequestException('Resolved or closed tickets cannot be escalated');
    }
    ticket.escalationLevel = Math.min(3, Number(ticket.escalationLevel || 0) + 1);
    ticket.escalationReason = body?.reason ? String(body.reason).slice(0, 1000) : 'Escalated by support team';
    ticket.escalatedAt = new Date();
    ticket.escalatedBy = user.email || user.sub;
    if (ticket.status === 'open') ticket.status = 'in_progress';
    await ticket.save();
    return ticket;
  }

  async submitTicketCsatForUser(user: AuthUser, id: string, body: { rating: number; comment?: string }) {
    const ticket: any = await this.findTicketDocument(id);
    if (!ticket) throw new NotFoundException('Ticket not found');
    if (user.isPlatformSuperAdmin || user.role === 'SUPPORT_ENGINEER') {
      throw new ForbiddenException('CSAT is submitted by the tenant, not support staff');
    }
    if (String(ticket.companyId) !== String(user.companyId) && String(ticket.tenantId) !== String(user.companyId)) {
      throw new ForbiddenException('CSAT access denied');
    }
    if (!['resolved', 'closed'].includes(String(ticket.status))) {
      throw new BadRequestException('CSAT can only be submitted after the ticket is resolved');
    }
    const rating = Number(body?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      throw new BadRequestException('Rating must be an integer from 1 to 5');
    }
    ticket.csatRating = rating;
    ticket.csatComment = body?.comment ? String(body.comment).slice(0, 2000) : undefined;
    ticket.csatSubmittedAt = new Date();
    await ticket.save();
    return ticket;
  }

  async deleteSupportTicketForUser(user: AuthUser, id: string) {
    const ticket = await this.findTicketDocument(id);
    if (!ticket) return { success: true };
    await this.assertTicketAccess(user, ticket);
    return this.deleteSupportTicket(id);
  }

  async addTicketCommentForUser(user: AuthUser, id: string, text: string) {
    const ticket = await this.findTicketDocument(id);
    if (!ticket) throw new NotFoundException('Ticket not found');
    await this.assertTicketAccess(user, ticket);
    const senderRole: 'TENANT_ADMIN' | 'SUPPORT_ENGINEER' | 'SUPERADMIN' = user.isPlatformSuperAdmin
      ? 'SUPERADMIN'
      : user.role === 'SUPPORT_ENGINEER'
        ? 'SUPPORT_ENGINEER'
        : 'TENANT_ADMIN';
    return this.addTicketComment(
      id,
      user.name || user.email,
      senderRole,
      String(text || '').slice(0, 4000),
      ticket.companyId,
    );
  }

  async getSupportEngineerWorkspaceForUser(user: AuthUser) {
    if (!user.isPlatformSuperAdmin && user.role !== 'SUPPORT_ENGINEER') {
      throw new ForbiddenException('Support workspace access denied');
    }
    const all = await this.getSupportEngineerWorkspace();
    if (user.isPlatformSuperAdmin) return all;
    const assigned = await this.supportAssignedTenantIds(user);
    return all.filter((t: any) => assigned.includes(String(t.companyId || t.tenantId)));
  }

  private redactEmail(email?: string) {
    if (!email) return null;
    const [local, domain] = String(email).split('@');
    if (!local || !domain) return '***';
    return `${local.slice(0, 1)}***@${domain}`;
  }

  private redactPhone(phone?: string) {
    if (!phone) return null;
    const value = String(phone).replace(/\s+/g, '');
    return value.length > 4 ? `${'*'.repeat(Math.max(0, value.length - 4))}${value.slice(-4)}` : '****';
  }

  private redactTextPII(value: string) {
    return String(value || '')
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
      .replace(/\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, '[redacted-pan]')
      .replace(/\b\d{4}\s?\d{4}\s?\d{4}\b/g, '[redacted-aadhaar]')
      .replace(/(?<!\d)(?:\+?\d[\d\s-]{8,}\d)(?!\d)/g, '[redacted-phone]');
  }

  async redactSupportTicketForUser(user: AuthUser, id: string, body: { reason?: string } = {}) {
    if (!user.isPlatformSuperAdmin && user.role !== 'SUPPORT_ENGINEER') {
      throw new ForbiddenException('Only support staff can redact ticket PII');
    }
    const ticket: any = await this.findTicketDocument(id);
    if (!ticket) throw new NotFoundException('Ticket not found');
    await this.assertTicketAccess(user, ticket);
    const reason = String(body?.reason || 'PII redaction requested during support handling').slice(0, 500);
    const descriptionLength = String(ticket.description || '').length;
    const commentCount = (ticket.comments || []).length;
    ticket.description = this.redactTextPII(ticket.description);
    for (const comment of ticket.comments || []) {
      comment.text = this.redactTextPII(comment.text);
    }
    ticket.redactedAt = new Date();
    ticket.redactedBy = user.email || user.sub;
    ticket.redactionReason = reason;
    await ticket.save();
    await this.auditLog.write({
      companyId: ticket.companyId || ticket.tenantId,
      actorId: user.sub,
      action: 'support.ticket.redact_pii',
      entity: 'support_ticket',
      entityId: String(ticket._id),
      before: { descriptionLength, commentCount },
      after: { redactedAt: ticket.redactedAt, reason, descriptionLength: String(ticket.description || '').length },
    });
    return { success: true, message: 'Ticket PII redacted and audit-logged', ticket };
  }

  /**
   * Ticket 360 is a support-only operational view. It deliberately masks
   * tenant contact PII while keeping the information needed to resolve the
   * ticket: plan, SLA, escalation, related incidents and recent changes.
   */
  async getSupportTicket360ForUser(user: AuthUser, id: string) {
    const ticket: any = await this.findTicketDocument(id);
    if (!ticket) throw new NotFoundException('Ticket not found');
    await this.assertTicketAccess(user, ticket);
    const companyId = ticket.companyId || ticket.tenantId;
    const tenant: any = companyId ? await this.resolveTenant(companyId).catch(() => null) : null;
    const plan: any = tenant?.currentPlanId
      ? await this.plans.findById(tenant.currentPlanId).lean().catch(() => null)
      : null;
    const now = Date.now();
    const firstDue = ticket.firstResponseDueAt ? new Date(ticket.firstResponseDueAt).getTime() : 0;
    const resolutionDue = ticket.resolutionDueAt ? new Date(ticket.resolutionDueAt).getTime() : 0;
    const hasStaffReply = (ticket.comments || []).some((comment: any) =>
      comment.senderRole === 'SUPPORT_ENGINEER' || comment.senderRole === 'SUPERADMIN');
    const firstBreached = !hasStaffReply && !ticket.firstRespondedAt && firstDue > 0 && firstDue < now;
    const resolutionBreached = !['resolved', 'closed'].includes(String(ticket.status)) && resolutionDue > 0 && resolutionDue < now;
    const relatedTickets = companyId
      ? await this.ticketModel
        .find({ $or: [{ companyId }, { tenantId: companyId }], _id: { $ne: ticket._id } })
        .sort({ createdAt: -1 })
        .limit(5)
        .lean()
      : [];
    const recentChanges = companyId
      ? await this.auditLog.list(companyId, { limit: '10' }).catch(() => ({ data: [], meta: null }))
      : { data: [], meta: null };
    const search = String(ticket.subject || '').trim().split(/\s+/).filter(Boolean).slice(0, 6);
    const kbFilter: any = { published: true };
    if (search.length) {
      kbFilter.$or = search.flatMap((word) => [
        { title: { $regex: word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } },
        { body: { $regex: word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } },
        { tags: { $regex: word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } },
      ]);
    }
    const kbSuggestions = await this.knowledgeArticles.find(kbFilter).limit(5).lean().catch(() => []);
    const escalationLabels = ['Tier 1 — Support', 'Tier 2 — Support Lead', 'Tier 3 — Engineering', 'Tier 4 — Platform Incident'];
    return {
      ticket: {
        ...(typeof ticket.toObject === 'function' ? ticket.toObject() : ticket),
        adminEmail: this.redactEmail(ticket.adminEmail),
      },
      tenant: tenant ? {
        name: tenant.name,
        companyId: tenant.companyId,
        status: tenant.status,
        planName: plan?.name || tenant.currentPlanCode || 'Unassigned plan',
        planCode: plan?.code || tenant.currentPlanCode || null,
        subscriptionExpiresAt: tenant.subscriptionExpiresAt || null,
        adminEmail: this.redactEmail(tenant.adminEmail),
        adminPhone: this.redactPhone(tenant.adminPhone),
      } : {
        name: ticket.tenantName,
        companyId,
        status: 'unavailable',
        planName: 'Unavailable',
        adminEmail: this.redactEmail(ticket.adminEmail),
      },
      sla: {
        now: new Date().toISOString(),
        firstResponseDueAt: ticket.firstResponseDueAt || null,
        resolutionDueAt: ticket.resolutionDueAt || null,
        firstRespondedAt: ticket.firstRespondedAt || null,
        resolvedAt: ticket.resolvedAt || null,
        firstResponseBreached: firstBreached || Boolean(ticket.isFirstResponseBreached),
        resolutionBreached: resolutionBreached || Boolean(ticket.isResolutionBreached),
        firstResponseHoursLeft: firstDue ? Math.max(0, Math.round((firstDue - now) / 3600000)) : null,
        resolutionHoursLeft: resolutionDue ? Math.max(0, Math.round((resolutionDue - now) / 3600000)) : null,
      },
      escalation: {
        level: Number(ticket.escalationLevel || 0),
        label: escalationLabels[Math.min(3, Math.max(0, Number(ticket.escalationLevel || 0) - 1))] || 'Not escalated',
        nextLabel: escalationLabels[Math.min(3, Number(ticket.escalationLevel || 0))] || 'Maximum tier reached',
        reason: ticket.escalationReason || null,
        escalatedAt: ticket.escalatedAt || null,
        escalatedBy: ticket.escalatedBy || null,
        ladder: escalationLabels,
      },
      relatedTickets: relatedTickets.map((row: any) => ({
        ticketId: row.ticketId || row.ticketNumber,
        subject: row.subject,
        status: row.status,
        priority: row.priority,
        createdAt: row.createdAt,
      })),
      recentChanges: (recentChanges.data || []).map((row: any) => ({
        _id: row._id,
        action: row.action,
        entity: row.entity,
        entityId: row.entityId,
        actorId: row.actorId,
        at: row.at || row.createdAt,
      })),
      kbSuggestions,
      redaction: { piiSafe: true, adminEmailMasked: true, adminPhoneMasked: true },
    };
  }

  async getSupportCsatQueueForUser(user: AuthUser) {
    if (!user.isPlatformSuperAdmin && user.role !== 'SUPPORT_ENGINEER') {
      throw new ForbiddenException('Support CSAT access denied');
    }
    const assigned = user.isPlatformSuperAdmin ? null : await this.supportAssignedTenantIds(user);
    const tickets: any[] = (await this.getSupportEngineerWorkspace()).filter((ticket: any) => {
      if (!assigned) return true;
      return [ticket.companyId, ticket.tenantId].map(String).some((id) => assigned.includes(id));
    });
    const resolved = tickets.filter((ticket) => ['resolved', 'closed'].includes(String(ticket.status)));
    const pending = resolved
      .filter((ticket) => !ticket.csatRating)
      .sort((a, b) => new Date(a.resolvedAt || a.createdAt).getTime() - new Date(b.resolvedAt || b.createdAt).getTime());
    const recent = resolved
      .filter((ticket) => ticket.csatRating)
      .sort((a, b) => new Date(b.csatSubmittedAt || b.resolvedAt).getTime() - new Date(a.csatSubmittedAt || a.resolvedAt).getTime());
    const ratings = recent.map((ticket) => Number(ticket.csatRating)).filter((rating) => rating >= 1 && rating <= 5);
    const distribution = [1, 2, 3, 4, 5].reduce((acc: Record<string, number>, rating) => {
      acc[String(rating)] = ratings.filter((value) => value === rating).length;
      return acc;
    }, {});
    return {
      generatedAt: new Date().toISOString(),
      summary: {
        resolved: resolved.length,
        responses: ratings.length,
        pending: pending.length,
        average: ratings.length ? Number((ratings.reduce((sum, value) => sum + value, 0) / ratings.length).toFixed(2)) : 0,
        lowScores: ratings.filter((value) => value <= 2).length,
        distribution,
      },
      pending: pending.slice(0, 50).map((ticket) => ({
        ticketId: ticket.ticketId,
        tenantName: ticket.tenantName,
        subject: ticket.subject,
        resolvedAt: ticket.resolvedAt,
        assignedTo: ticket.assignedTo || 'Unassigned',
      })),
      recent: recent.slice(0, 50).map((ticket) => ({
        ticketId: ticket.ticketId,
        tenantName: ticket.tenantName,
        subject: ticket.subject,
        rating: ticket.csatRating,
        comment: ticket.csatComment,
        submittedAt: ticket.csatSubmittedAt,
        assignedTo: ticket.assignedTo || 'Unassigned',
      })),
    };
  }

  async searchKnowledgeArticlesForUser(user: AuthUser, query?: string, category?: string) {
    if (!user.isPlatformSuperAdmin && user.role !== 'SUPPORT_ENGINEER') {
      throw new ForbiddenException('Knowledge base access denied');
    }
    const filter: any = { published: true };
    if (category) filter.category = String(category);
    const q = String(query || '').trim();
    if (q) {
      const safe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { title: { $regex: safe, $options: 'i' } },
        { body: { $regex: safe, $options: 'i' } },
        { tags: { $regex: safe, $options: 'i' } },
        { category: { $regex: safe, $options: 'i' } },
      ];
    }
    return this.knowledgeArticles.find(filter).sort({ category: 1, title: 1 }).limit(30).lean();
  }

  /** Real SLA analytics from the assigned support queue. */
  async getSupportAnalyticsForUser(user: AuthUser) {
    if (!user.isPlatformSuperAdmin && user.role !== 'SUPPORT_ENGINEER') {
      throw new ForbiddenException('Support analytics access denied');
    }
    const assigned = user.isPlatformSuperAdmin ? null : await this.supportAssignedTenantIds(user);
    const tickets: any[] = (await this.getSupportEngineerWorkspace()).filter((t: any) => {
      if (!assigned) return true;
      return [t.companyId, t.tenantId].map(String).some((id) => assigned.includes(id));
    });
    const now = Date.now();
    const resolved = tickets.filter((t) => ['resolved', 'closed'].includes(String(t.status)));
    const open = tickets.filter((t) => !['resolved', 'closed'].includes(String(t.status)));
    const firstBreached = tickets.filter((t) => {
      const due = t.firstResponseDueAt ? new Date(t.firstResponseDueAt).getTime() : 0;
      const replied = Boolean(t.firstRespondedAt || (t.comments || []).some((c: any) =>
        c.senderRole === 'SUPPORT_ENGINEER' || c.senderRole === 'SUPERADMIN'));
      return !replied && due > 0 && due < now;
    });
    const resolutionBreached = open.filter((t) => {
      const due = t.resolutionDueAt ? new Date(t.resolutionDueAt).getTime() : 0;
      return due > 0 && due < now;
    });
    const responseSamples = tickets
      .filter((t) => t.firstRespondedAt && t.createdAt)
      .map((t) => Math.max(0, new Date(t.firstRespondedAt).getTime() - new Date(t.createdAt).getTime()) / 60000);
    const avgFirstResponseMins = responseSamples.length
      ? Math.round(responseSamples.reduce((sum, value) => sum + value, 0) / responseSamples.length)
      : 0;
    const byEngineer = new Map<string, any>();
    for (const t of tickets) {
      const name = t.assignedTo || 'Unassigned';
      const row = byEngineer.get(name) || { name, assigned: 0, resolved: 0, breached: 0 };
      row.assigned += 1;
      if (['resolved', 'closed'].includes(String(t.status))) row.resolved += 1;
      if (firstBreached.includes(t) || resolutionBreached.includes(t)) row.breached += 1;
      byEngineer.set(name, row);
    }
    const total = tickets.length || 0;
    const csatRatings = tickets
      .map((t) => Number(t.csatRating))
      .filter((rating) => Number.isFinite(rating) && rating >= 1 && rating <= 5);
    const avgCsat = csatRatings.length
      ? Number((csatRatings.reduce((sum, value) => sum + value, 0) / csatRatings.length).toFixed(2))
      : 0;
    return {
      generatedAt: new Date().toISOString(),
      totals: {
        total,
        open: open.length,
        resolved: resolved.length,
        firstResponseBreaches: firstBreached.length,
        resolutionBreaches: resolutionBreached.length,
        avgFirstResponseMins,
        avgCsat,
        csatResponses: csatRatings.length,
        firstResponseCompliance: total ? Number((((total - firstBreached.length) / total) * 100).toFixed(1)) : 100,
        resolutionCompliance: total ? Number((((total - resolutionBreached.length) / total) * 100).toFixed(1)) : 100,
      },
      byEngineer: [...byEngineer.values()].sort((a, b) => b.assigned - a.assigned),
      queue: tickets.slice(0, 20).map((t) => ({
        ticketId: t.ticketId,
        tenantName: t.tenantName,
        subject: t.subject,
        status: t.status,
        priority: t.priority,
        assignedTo: t.assignedTo || 'Unassigned',
        createdAt: t.createdAt,
      })),
    };
  }

  /** Assigned-tenant diagnostics built from real database counts. */
  async runSupportDiagnosticsForUser(user: AuthUser, tenantId: string) {
    await this.assertSupportTenantAccess(user, tenantId);
    const started = Date.now();
    const isValidId = /^[a-f0-9]{24}$/i.test(String(tenantId || ''));
    const tenant: any = await this.tenants.findOne({
      $or: [
        { companyId: tenantId },
        ...(isValidId ? [{ _id: tenantId }] : []),
      ],
    } as any).lean();
    const ticket: any = !tenant
      ? await this.ticketModel.findOne({ $or: [{ companyId: tenantId }, { tenantId }] }).lean()
      : null;
    const companyId = tenant?.companyId || ticket?.companyId || ticket?.tenantId || tenantId;
    const [users, bookings, vehicles, customers, tickets, openTickets] = await Promise.all([
      this.users.countDocuments({ companyId }),
      this.bookings.countDocuments({ companyId }),
      this.vehicles.countDocuments({ companyId }),
      this.customerModel.countDocuments({ companyId }),
      this.ticketModel.countDocuments({ $or: [{ companyId }, { tenantId: companyId }] }),
      this.ticketModel.countDocuments({
        $or: [{ companyId }, { tenantId: companyId }],
        status: { $nin: ['resolved', 'closed'] },
      }),
    ]);
    const plan: any = tenant?.currentPlanId
      ? await this.plans.findById(tenant.currentPlanId).lean().catch(() => null)
      : null;
    const latencyMs = Date.now() - started;
    return {
      generatedAt: new Date().toISOString(),
      tenantId,
      companyId,
      tenantName: tenant?.name || ticket?.tenantName || 'Assigned tenant',
      status: 'OPERATIONAL',
      latencyMs,
      plan: plan ? { id: String(plan._id), name: plan.name, code: plan.code } : null,
      tenantStatus: tenant?.status || 'unavailable',
      redaction: {
        piiSafe: true,
        contactsExcluded: true,
        note: 'Diagnostics contain counts and configuration status only. Tenant admin emails, phones and customer records are not returned.',
      },
      database: {
        status: 'CONNECTED',
        users,
        bookings,
        vehicles,
        customers,
      },
      support: {
        status: openTickets > 0 ? 'ATTENTION' : 'HEALTHY',
        totalTickets: tickets,
        openTickets,
      },
      integrations: {
        telematics: 'NOT_CONFIGURED',
        fastag: 'NOT_CONFIGURED',
        whatsapp: process.env.WHATSAPP_TOKEN ? 'CONFIGURED' : 'NOT_CONFIGURED',
        razorpay: process.env.RAZORPAY_KEY_ID ? 'CONFIGURED' : 'NOT_CONFIGURED',
      },
      message: 'Counts are live database values. Telematics/Fastag show NOT_CONFIGURED until tenant integration credentials are provisioned.',
    };
  }

  /**
   * Platform Support Ticket Desk with 6h First Response & 72h Resolution SLA Engine
   */
  async getSupportTickets(companyId?: string): Promise<any[]> {
    const filter: any = {};
    if (companyId) filter.$or = [{ companyId }, { tenantId: companyId }];
    let tickets = await this.ticketModel.find(filter).sort({ createdAt: -1 }).lean();
    if (tickets.length === 0 && !companyId) {
      const now = new Date();
      await this.ticketModel.create([
        {
          ticketId: 'TK-1001',
          tenantId: 'COMP-101',
          companyId: 'COMP-101',
          tenantName: 'Metro Car Rentals',
          adminEmail: 'admin@metro.com',
          subject: 'OBD-II Telematics Data Feed Sync Delay',
          category: 'Vehicle Telematics',
          description: 'Vehicle GPS latency is around 30 seconds instead of real-time.',
          priority: 'HIGH',
          status: 'in_progress',
          assignedTo: 'Rahul Sharma (Support Engineer)',
          firstResponseDueAt: new Date(now.getTime() + 2 * 3600 * 1000), // 2h left
          resolutionDueAt: new Date(now.getTime() + 48 * 3600 * 1000),
          comments: [
            { senderName: 'Metro Admin', senderRole: 'TENANT_ADMIN', text: 'Vehicle GPS latency is around 30 seconds.', createdAt: now },
            { senderName: 'Rahul Sharma', senderRole: 'SUPPORT_ENGINEER', text: 'Investigating Telematics MQTT Gateway socket throughput.', createdAt: new Date(now.getTime() + 15 * 60 * 1000) },
          ],
        },
        {
          ticketId: 'TK-1002',
          tenantId: 'COMP-102',
          companyId: 'COMP-102',
          tenantName: 'Speedy Fleet India',
          adminEmail: 'contact@speedy.in',
          subject: 'Razorpay Route Settlement Tax Invoice Request',
          category: 'Billing & SaaS Subscription',
          description: 'Need help generating August B2B GST tax invoice under SAC 998313.',
          priority: 'LOW',
          status: 'resolved',
          assignedTo: 'Priya Verma (Billing Support)',
          firstResponseDueAt: new Date(now.getTime() - 24 * 3600 * 1000),
          resolutionDueAt: new Date(now.getTime() - 12 * 3600 * 1000),
          firstRespondedAt: new Date(now.getTime() - 23 * 3600 * 1000),
          resolvedAt: new Date(now.getTime() - 10 * 3600 * 1000),
          comments: [
            { senderName: 'Speedy Admin', senderRole: 'TENANT_ADMIN', text: 'Need August GST invoice.', createdAt: new Date(now.getTime() - 24 * 3600 * 1000) },
            { senderName: 'Priya Verma', senderRole: 'SUPPORT_ENGINEER', text: 'Generated and available under /admin/saas-invoices.', createdAt: new Date(now.getTime() - 10 * 3600 * 1000) },
          ],
        },
      ]);
      tickets = await this.ticketModel.find().sort({ createdAt: -1 }).lean();
    }

    const now = Date.now();
    return tickets.map((t) => {
      const firstDue = t.firstResponseDueAt ? new Date(t.firstResponseDueAt).getTime() : now + 6 * 3600 * 1000;
      const resDue = t.resolutionDueAt ? new Date(t.resolutionDueAt).getTime() : now + 72 * 3600 * 1000;
      
      const hasStaffReply = (t.comments || []).some((c: any) => c.senderRole === 'SUPPORT_ENGINEER' || c.senderRole === 'SUPERADMIN');
      const isFirstBreached = !hasStaffReply && !t.firstRespondedAt && firstDue < now;
      const isResBreached = t.status !== 'resolved' && t.status !== 'closed' && resDue < now;

      return {
        ...t,
        ticketNumber: t.ticketId || (t as any).ticketNumber,
        isFirstResponseBreached: isFirstBreached,
        isResolutionBreached: isResBreached,
        firstResponseHoursLeft: Math.max(0, Math.round((firstDue - now) / (3600 * 1000))),
        resolutionHoursLeft: Math.max(0, Math.round((resDue - now) / (3600 * 1000))),
      };
    });
  }

  async createSupportTicket(body: any) {
    const now = new Date();
    
    // Scan max numerical ticketId in MongoDB to allocate next sequential number
    const allTickets = await this.ticketModel.find({}, { ticketId: 1, ticketNumber: 1 }).lean();
    let maxNum = 1000;
    for (const t of allTickets) {
      const idStr = t.ticketId || (t as any).ticketNumber || '';
      const numMatch = idStr.match(/\d+/);
      if (numMatch) {
        const val = parseInt(numMatch[0], 10);
        if (!isNaN(val) && val > maxNum) maxNum = val;
      }
    }
    const nextNum = maxNum + 1;
    const primaryTicketId = `TK-${nextNum}`;

    // Sanitize priority enum to match ['LOW', 'MEDIUM', 'HIGH', 'URGENT']
    let cleanPriority = String(body.priority || 'MEDIUM').toUpperCase().trim();
    if (!['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(cleanPriority)) {
      cleanPriority = 'MEDIUM';
    }

    const slaHours: Record<string, { first: number; resolve: number }> = {
      URGENT: { first: 1, resolve: 8 },
      HIGH: { first: 4, resolve: 24 },
      MEDIUM: { first: 6, resolve: 72 },
      LOW: { first: 12, resolve: 120 },
    };
    const sla = slaHours[cleanPriority] || slaHours.MEDIUM;
    const payload = {
      tenantId: body.tenantId || body.companyId || 'unknown',
      companyId: body.companyId || body.tenantId || undefined,
      tenantName: body.tenantName || 'Apex Fleet Admin',
      adminEmail: body.adminEmail || 'admin@apexmobility.com',
      subject: body.subject || 'Technical Support Request',
      description: body.description || body.message || body.subject || 'Technical Support Request',
      category: body.category || 'General',
      priority: cleanPriority,
      status: 'open',
      firstResponseDueAt: new Date(now.getTime() + sla.first * 3600 * 1000),
      resolutionDueAt: new Date(now.getTime() + sla.resolve * 3600 * 1000),
      comments: [
        {
          senderName: body.senderName || 'Tenant Admin',
          senderRole: 'TENANT_ADMIN' as const,
          text: body.message || body.description || body.subject || 'Ticket created',
          createdAt: now,
        },
      ],
    };

    let newTicket: any = null;
    try {
      newTicket = await this.ticketModel.create({
        ...payload,
        ticketId: primaryTicketId,
        ticketNumber: primaryTicketId,
      });
    } catch {
      // Fallback with unique suffix if primary ticketId or ticketNumber hits legacy unique index collision
      const fallbackId = `TK-${nextNum}-${Date.now().toString().slice(-4)}${Math.floor(Math.random() * 100)}`;
      try {
        newTicket = await this.ticketModel.create({
          ...payload,
          ticketId: fallbackId,
          ticketNumber: fallbackId,
        });
      } catch {
        const randId = `TK-${Date.now()}`;
        newTicket = await this.ticketModel.create({
          ...payload,
          ticketId: randId,
          ticketNumber: randId,
        });
      }
    }

    // Notify SuperAdmin & Support Team of new ticket
    await this.notifyPlatformTeam({
        event: 'support.new_ticket',
        title: `🎟️ New Support Ticket (${newTicket.ticketId})`,
        body: `New ${body.priority || 'MEDIUM'} priority ticket from ${body.tenantName || 'Tenant Admin'}: ${body.subject}`,
        data: { ticketId: newTicket.ticketId, tenantId: body.tenantId || 'COMP-101', deepLink: '/superadmin/support-tickets' },
    });

    return newTicket;
  }

  private async findTicketDocument(id: string) {
    if (!id) return null;
    try {
      let doc = await this.ticketModel.findOne({
        $or: [{ ticketId: id }, { ticketNumber: id }],
      }).exec();
      if (doc) return doc;

      if (/^[0-9a-fA-F]{24}$/.test(id)) {
        doc = await this.ticketModel.findById(id).exec();
        if (doc) return doc;
      }
      return null;
    } catch {
      return null;
    }
  }

  async addTicketComment(ticketId: string, senderName: string, senderRole: 'TENANT_ADMIN' | 'SUPPORT_ENGINEER' | 'SUPERADMIN', text: string, companyId?: string) {
    let ticket = await this.findTicketDocument(ticketId);
    if (!ticket) {
      // Create on demand if not found in db yet
      const allTickets = await this.ticketModel.find({}, { ticketId: 1 }).lean();
      const existingIds = new Set(allTickets.map((t) => t.ticketId));
      let num = 1001;
      while (existingIds.has(`TK-${num}`)) {
        num++;
      }
      const newId = `TK-${num}`;

      ticket = await this.ticketModel.create({
        ticketId: ticketId.startsWith('TK-') && !existingIds.has(ticketId) ? ticketId : newId,
        tenantId: companyId || 'unknown',
        companyId: companyId || undefined,
        tenantName: 'Apex Mobility Fleet',
        adminEmail: 'admin@apexmobility.com',
        subject: 'General Technical Query',
        description: text,
        category: 'General',
        priority: 'MEDIUM',
        status: 'in_progress',
        comments: [],
      });
    }

    const now = new Date();
    ticket.comments.push({ senderName, senderRole, text, createdAt: now });

    if ((senderRole === 'SUPPORT_ENGINEER' || senderRole === 'SUPERADMIN') && !ticket.firstRespondedAt) {
      ticket.firstRespondedAt = now;
      if (ticket.firstResponseDueAt && new Date(ticket.firstResponseDueAt).getTime() < now.getTime()) {
        ticket.isFirstResponseBreached = true;
      }
      if (ticket.status === 'open') ticket.status = 'in_progress';
    }

    await ticket.save();

    // Trigger bidirectional notification
    if (senderRole === 'TENANT_ADMIN') {
      await this.notifyPlatformTeam({
        event: 'support.ticket_reply',
        title: `💬 Tenant Reply on Ticket ${ticket.ticketId}`,
        body: `${senderName}: ${text}`,
        data: { ticketId: ticket.ticketId, deepLink: '/superadmin/support-tickets' },
      });
    } else {
      await this.notifyTenantAdmin(ticket.companyId || ticket.tenantId, ticket.adminEmail, {
        event: 'support.ticket_reply',
        title: `💬 Support Reply on Ticket ${ticket.ticketId}`,
        body: `${senderName}: ${text}`,
        data: { ticketId: ticket.ticketId, deepLink: '/admin/tenant-support' },
      });
    }

    return { success: true, ticket, message: 'Comment added to ticket thread' };
  }

  async updateTicketStatus(id: string, status?: string, assignedTo?: string, priority?: string, companyId?: string) {
    let ticket = await this.findTicketDocument(id);
    if (!ticket) {
      ticket = await this.ticketModel.create({
        ticketId: id.startsWith('TK-') ? id : `TK-${Math.floor(1000 + Math.random() * 9000)}`,
        tenantId: companyId || 'unknown',
        companyId: companyId || undefined,
        tenantName: 'Apex Mobility Fleet',
        adminEmail: 'admin@apexmobility.com',
        subject: 'Support Ticket Query',
        description: 'General Ticket Query',
        category: 'General',
        priority: priority || 'MEDIUM',
        status: status || 'open',
        comments: [],
      });
    }

    if (status) ticket.status = status;
    if (assignedTo !== undefined) ticket.assignedTo = assignedTo;
    if (priority) ticket.priority = priority;

    if (status === 'resolved' || status === 'closed') {
      ticket.resolvedAt = new Date();
      if (ticket.resolutionDueAt && new Date(ticket.resolutionDueAt).getTime() < ticket.resolvedAt.getTime()) {
        ticket.isResolutionBreached = true;
      }
      if (!ticket.firstRespondedAt) ticket.isFirstResponseBreached = true;
    }
    await ticket.save();

    // Notify Tenant Admin of status update
    await this.notifyTenantAdmin(ticket.companyId || ticket.tenantId, ticket.adminEmail, {
      event: 'support.ticket_status_update',
      title: `✅ Ticket ${ticket.ticketId || id} Updated`,
      body: `Your support ticket '${ticket.subject}' status has been updated to '${(status || ticket.status).replace('_', ' ').toUpperCase()}'.`,
      data: { ticketId: ticket.ticketId || id, status: status || ticket.status, deepLink: '/admin/tenant-support' },
    });

    return { success: true, message: `Ticket ${ticket.ticketId || id} updated successfully` };
  }

  async deleteSupportTicket(id: string) {
    const ticket = await this.findTicketDocument(id);
    if (!ticket) {
      return { success: true, message: 'Ticket deleted successfully.' };
    }

    // Rule: Delete ONLY if unassigned and no actions taken
    const isAssigned = ticket.assignedTo && ticket.assignedTo !== 'Unassigned' && ticket.assignedTo.trim() !== '';
    const commentsCount = (ticket.comments || []).length;
    const hasStatusChange = ticket.status !== 'open';
    const hasStaffReply = (ticket.comments || []).some(
      (c: any) => c.senderRole === 'SUPPORT_ENGINEER' || c.senderRole === 'SUPERADMIN',
    );

    if (isAssigned || hasStatusChange || hasStaffReply || commentsCount > 1) {
      throw new BadRequestException(
        'Cannot delete ticket: Action has already been taken on this ticket or a support engineer has been assigned.',
      );
    }

    await this.ticketModel.deleteOne({ _id: ticket._id });
    return { success: true, message: `Ticket ${ticket.ticketId || id} deleted successfully.` };
  }

  /**
   * Enterprise Contract SLA Manager
   */
  async costGovernance() {
    const tenants: any[] = await this.tenants.find().sort({ createdAt: -1 }).lean();
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const rows: any[] = [];
    for (const tenant of tenants) {
      const [bookings, customers, vehicles, staff, storageAgg, snapshots] = await Promise.all([
        this.bookings.countDocuments({ companyId: tenant.companyId, createdAt: { $gte: monthStart } }),
        this.customerModel.countDocuments({ companyId: tenant.companyId }),
        this.vehicles.countDocuments({ companyId: tenant.companyId }),
        this.users.countDocuments({ companyId: tenant.companyId }),
        this.uploads.aggregate([
          { $match: { companyId: tenant.companyId } },
          { $group: { _id: null, bytes: { $sum: '$size' } } },
        ]),
        this.usageSnapshots.find({ companyId: tenant.companyId }).sort({ day: -1 }).limit(7).lean(),
      ]);
      let plan: any = null;
      if (tenant.currentPlanId) {
        plan = await this.plans.findById(tenant.currentPlanId).lean().catch(() => null);
        if (!plan) plan = await this.plans.findOne({ code: tenant.currentPlanId }).lean();
      }
      const estimatedCostINR = Number(plan?.priceMonthlyINR ?? 0);
      const budgetINR = Number(tenant.budgetMonthlyINR ?? 0);
      const storageBytes = Number(storageAgg?.[0]?.bytes ?? 0);
      const alerts: string[] = [];
      if (budgetINR > 0 && estimatedCostINR >= budgetINR) alerts.push('over_budget');
      else if (
        budgetINR > 0 &&
        estimatedCostINR >= budgetINR * (Number(tenant.budgetAlertPercent ?? 80) / 100)
      ) {
        alerts.push('budget_near');
      }
      if (plan?.maxBookingsPerMonth && bookings >= Number(plan.maxBookingsPerMonth) * 0.8) alerts.push('booking_quota_near');
      if (plan?.storageMb && storageBytes >= Number(plan.storageMb) * 1024 * 1024 * 0.8) {
        alerts.push('storage_quota_near');
      }
      const priorAvg =
        snapshots.length > 1
          ? snapshots.slice(1).reduce((sum: number, row: any) => sum + Number(row.bookings || 0), 0) /
            (snapshots.length - 1)
          : 0;
      if (priorAvg > 0 && bookings > priorAvg * 2 && bookings >= 20) alerts.push('usage_spike');
      rows.push({
        tenantId: String(tenant._id),
        companyId: tenant.companyId,
        name: tenant.name,
        status: tenant.status,
        plan: plan?.name || null,
        costTags: tenant.costTags || [],
        costCenter: tenant.costCenter || null,
        budgetMonthlyINR: budgetINR,
        budgetAlertPercent: Number(tenant.budgetAlertPercent ?? 80),
        bookings,
        customers,
        vehicles,
        staff,
        storageBytes,
        estimatedCostINR,
        alerts,
        lastSnapshotDay: snapshots[0]?.day || null,
      });
    }
    return {
      generatedAt: new Date(),
      totals: {
        tenants: rows.length,
        estimatedCostINR: rows.reduce((sum, row) => sum + row.estimatedCostINR, 0),
        budgetINR: rows.reduce((sum, row) => sum + row.budgetMonthlyINR, 0),
        alerts: rows.reduce((sum, row) => sum + row.alerts.length, 0),
      },
      tenants: rows,
    };
  }

  async updateTenantCostGovernance(id: string, body: any) {
    const tenant: any = await this.resolveTenant(id).catch(() => null);
    if (!tenant) throw new NotFoundException('Tenant not found');
    if (body?.costTags !== undefined) {
      tenant.costTags = Array.isArray(body.costTags)
        ? body.costTags.map((tag: any) => String(tag).trim().slice(0, 40)).filter(Boolean).slice(0, 20)
        : [];
    }
    if (body?.costCenter !== undefined) tenant.costCenter = body.costCenter ? String(body.costCenter).slice(0, 80) : undefined;
    if (body?.budgetMonthlyINR !== undefined) {
      tenant.budgetMonthlyINR = Math.max(0, Number(body.budgetMonthlyINR) || 0);
    }
    if (body?.budgetAlertPercent !== undefined) {
      tenant.budgetAlertPercent = Math.min(100, Math.max(1, Number(body.budgetAlertPercent) || 80));
    }
    await tenant.save();
    return { success: true, tenantId: String(tenant._id), companyId: tenant.companyId };
  }

  async getTenantCostUsage(id: string) {
    const tenant: any = await this.resolveTenant(id).catch(() => null);
    if (!tenant) throw new NotFoundException('Tenant not found');
    const history = await this.usageSnapshots
      .find({ companyId: tenant.companyId })
      .sort({ day: -1 })
      .limit(90)
      .lean();
    return { companyId: tenant.companyId, history };
  }

  async snapshotTenantUsage() {
    const tenants: any[] = await this.tenants.find().lean();
    const day = new Date().toISOString().slice(0, 10);
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    let snapshots = 0;
    for (const tenant of tenants) {
      const [bookings, customers, vehicles, staff, storageAgg] = await Promise.all([
        this.bookings.countDocuments({ companyId: tenant.companyId, createdAt: { $gte: monthStart } }),
        this.customerModel.countDocuments({ companyId: tenant.companyId }),
        this.vehicles.countDocuments({ companyId: tenant.companyId }),
        this.users.countDocuments({ companyId: tenant.companyId }),
        this.uploads.aggregate([
          { $match: { companyId: tenant.companyId } },
          { $group: { _id: null, bytes: { $sum: '$size' } } },
        ]),
      ]);
      let plan: any = null;
      if (tenant.currentPlanId) {
        plan = await this.plans.findById(tenant.currentPlanId).lean().catch(() => null);
        if (!plan) plan = await this.plans.findOne({ code: tenant.currentPlanId }).lean();
      }
      await this.usageSnapshots.updateOne(
        { companyId: tenant.companyId, day },
        {
          $set: {
            bookings,
            customers,
            vehicles,
            staff,
            storageBytes: Number(storageAgg?.[0]?.bytes ?? 0),
            estimatedCostINR: Number(plan?.priceMonthlyINR ?? 0),
            budgetINR: Number(tenant.budgetMonthlyINR ?? 0),
            costTags: tenant.costTags || [],
            alerts: [],
          },
        },
        { upsert: true },
      );
      snapshots += 1;
    }
    return { success: true, day, snapshots };
  }

  async getEnterpriseContracts() {
    // No synthetic seeding: an empty contract ledger is the truthful state.
    return this.contractModel.find().sort({ createdAt: -1 }).lean();
  }

  async getEnterpriseContract(id: string) {
    const contract: any = await this.contractModel.findById(id).lean();
    if (!contract) throw new NotFoundException('Enterprise contract not found');
    const invoiceIds = (contract.linkedInvoiceIds || []).filter(Boolean);
    const creditIds = (contract.linkedCreditNoteIds || []).filter(Boolean);
    const [invoices, creditNotes] = await Promise.all([
      invoiceIds.length
        ? this.saasInvoices
            .find({ _id: { $in: invoiceIds }, companyId: contract.companyId })
            .sort({ issuedAt: -1 })
            .lean()
        : [],
      creditIds.length
        ? this.saasCreditNotes
            .find({ _id: { $in: creditIds }, companyId: contract.companyId })
            .sort({ issuedAt: -1 })
            .lean()
        : [],
    ]);
    const timeline: any[] = [
      ...(contract.renewalHistory || []).map((row: any) => ({
        type: 'renewal',
        at: row.renewedAt,
        title: `Renewed for ${row.months} months`,
        detail: row.previousValue != null ? `Previous value ₹${Number(row.previousValue).toLocaleString('en-IN')}` : '',
      })),
      ...(contract.reminders || []).map((row: any) => ({
        type: 'reminder',
        at: row.sentAt,
        title: `Renewal reminder (${row.daysBefore} days before)`,
        detail: row.status || 'due',
      })),
      ...creditNotes.map((row: any) => ({
        type: 'sla-credit',
        at: row.issuedAt,
        title: `Credit note ${row.creditNoteNumber}`,
        detail: `₹${Number(row.amount || 0).toLocaleString('en-IN')} · ${row.reason || 'SLA credit'}`,
      })),
      ...invoices.map((row: any) => ({
        type: 'invoice',
        at: row.issuedAt,
        title: `Invoice ${row.invoiceNumber}`,
        detail: `₹${Number(row.total || 0).toLocaleString('en-IN')} · ${row.status}`,
      })),
    ]
      .filter((row) => row.at)
      .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    const end = new Date(contract.endDate).getTime();
    return {
      contract,
      invoices,
      creditNotes,
      timeline,
      daysToRenewal: Math.ceil((end - Date.now()) / 86_400_000),
    };
  }

  async linkContractInvoice(id: string, invoiceId: string) {
    const contract: any = await this.contractModel.findById(id);
    if (!contract) throw new NotFoundException('Enterprise contract not found');
    const invoice: any = await this.saasInvoices.findOne({
      _id: invoiceId,
      companyId: contract.companyId,
    });
    if (!invoice) throw new NotFoundException('SaaS invoice not found for this contract tenant');
    contract.linkedInvoiceIds = Array.from(
      new Set([...(contract.linkedInvoiceIds || []), String(invoice._id)]),
    );
    await contract.save();
    return this.getEnterpriseContract(id);
  }

  async previewContractSlaCredit(id: string, invoiceId?: string) {
    const contract: any = await this.contractModel.findById(id).lean();
    if (!contract) throw new NotFoundException('Enterprise contract not found');
    const start = new Date(contract.startDate).getTime();
    const end = new Date(contract.endDate).getTime();
    const totalMinutes = Math.max(1, Math.ceil((end - start) / 60_000));
    const incidents: any[] = await this.incidents
      .find({
        companyId: contract.companyId,
        $or: [
          { downtimeStart: { $gte: new Date(start), $lte: new Date(end) } },
          { reportedAt: { $gte: new Date(start), $lte: new Date(end) } },
        ],
      })
      .select('downtimeStart downtimeEnd reportedAt updatedAt status')
      .lean();
    let downtimeMinutes = 0;
    for (const incident of incidents) {
      const from = new Date(incident.downtimeStart || incident.reportedAt || 0).getTime();
      const to = new Date(incident.downtimeEnd || incident.updatedAt || Date.now()).getTime();
      if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
        downtimeMinutes += (to - from) / 60_000;
      }
    }
    const calc = computeSlaCredit({
      contractValueINR: contract.contractValueINR,
      totalMinutes,
      downtimeMinutes,
      slaUptime: contract.slaUptime,
    });
    let invoiceTotal: number | undefined;
    let creditINR = calc.creditINR;
    if (invoiceId) {
      const invoice: any = await this.saasInvoices
        .findOne({ _id: invoiceId, companyId: contract.companyId })
        .lean();
      if (!invoice) throw new NotFoundException('SaaS invoice not found for this contract tenant');
      invoiceTotal = Number(invoice.total) || 0;
      creditINR = round2(Math.min(creditINR, invoiceTotal));
    }
    return { ...calc, creditINR, invoiceId, invoiceTotal, incidents: incidents.length };
  }

  async issueContractSlaCredit(
    id: string,
    invoiceId: string,
    reason: string | undefined,
    actor: AuthUser,
  ) {
    if (!invoiceId) throw new BadRequestException('Link a SaaS invoice before issuing an SLA credit');
    const contract: any = await this.contractModel.findById(id);
    if (!contract) throw new NotFoundException('Enterprise contract not found');
    const preview = await this.previewContractSlaCredit(id, invoiceId);
    if (preview.creditINR <= 0) {
      throw new BadRequestException('No SLA credit is due for this contract period');
    }
    const existing = await this.saasCreditNotes.exists({
      companyId: contract.companyId,
      invoiceId,
      reason: /^SLA credit/i,
    });
    if (existing) {
      throw new BadRequestException('An SLA credit has already been issued for this invoice');
    }
    const note = await this.saasBilling.issueCreditNote(
      actor,
      invoiceId,
      preview.creditINR,
      reason || `SLA credit: ${preview.excessMinutes} minutes above the ${contract.slaUptime} allowance`,
      contract.companyId,
    );
    contract.slaCreditINR = round2(Number(contract.slaCreditINR || 0) + Number(note.amount || 0));
    contract.slaCreditReason = reason || 'SLA credit';
    contract.slaCreditIssuedAt = new Date();
    contract.slaCreditNoteId = String(note._id);
    contract.linkedCreditNoteIds = Array.from(
      new Set([...(contract.linkedCreditNoteIds || []), String(note._id)]),
    );
    await contract.save();
    await this.auditLog.write({
      companyId: contract.companyId,
      actorId: actor?.sub,
      action: 'contract.sla_credit.issued',
      entity: 'enterprise_contract',
      entityId: String(contract._id),
      after: { creditNoteId: String(note._id), amount: note.amount },
    });
    return { contract, creditNote: note, preview };
  }

  /**
   * Daily renewal-reminder sweep. Records one reminder per contract per UTC day
   * and expires active contracts whose end date has passed. Safe to re-run.
   */
  async runContractRenewalReminders(now = new Date()) {
    const horizon = new Date(now.getTime() + 60 * 86_400_000);
    const contracts: any[] = await this.contractModel.find({
      status: 'active',
      endDate: { $lte: horizon },
    });
    const today = now.toISOString().slice(0, 10);
    let reminders = 0;
    let expired = 0;
    let notifications = 0;
    for (const contract of contracts) {
      const end = new Date(contract.endDate);
      if (end.getTime() < now.getTime()) {
        contract.status = 'expired';
        await contract.save();
        expired += 1;
        continue;
      }
      const daysBefore = Math.ceil((end.getTime() - now.getTime()) / 86_400_000);
      const window = Math.max(1, Number(contract.renewalReminderDays ?? 30));
      if (daysBefore > window) continue;
      const last = contract.lastReminderAt
        ? new Date(contract.lastReminderAt).toISOString().slice(0, 10)
        : null;
      if (last === today) continue;
      contract.reminders = [
        ...(contract.reminders || []),
        { sentAt: now, daysBefore, status: 'due', channel: 'in-app' },
      ];
      contract.lastReminderAt = now;
      await contract.save();
      reminders += 1;
      if (contract.companyId) {
        this.events?.publish(
          'contract.renewal_due',
          String(contract.companyId),
          {
            contractId: String(contract._id),
            contractNumber: contract.contractNumber,
            tenantName: contract.tenantName,
            endDate: end.toISOString(),
            daysBefore,
            summary: `Contract ${contract.contractNumber} for ${contract.tenantName} ends in ${daysBefore} day${daysBefore === 1 ? '' : 's'}.`,
          },
          `contract-renewal:${String(contract._id)}:${today}`,
        );
        notifications += 1;
      }
    }
    return { checked: contracts.length, reminders, expired, notifications };
  }

  async deleteEnterpriseContract(id: string) {
    const deleted = await this.contractModel.findByIdAndDelete(id);
    if (!deleted) throw new NotFoundException('Enterprise contract not found');
    return { success: true, deleted: true };
  }

  async renewEnterpriseContract(id: string, body: { months?: number; contractValueINR?: number; accountManager?: string }) {
    const contract: any = await this.contractModel.findById(id);
    if (!contract) throw new NotFoundException('Enterprise contract not found');
    const months = Math.max(1, Math.min(60, Number(body?.months) || 12));
    const now = new Date();
    const previousEnd = contract.endDate;
    contract.renewalHistory = [
      ...(contract.renewalHistory || []),
      {
        renewedAt: now,
        previousEnd,
        months,
        previousValue: contract.contractValueINR,
      },
    ];
    contract.startDate = now;
    contract.endDate = new Date(now.getTime() + months * 30 * 86_400_000);
    contract.status = 'active';
    contract.lastReminderAt = undefined;
    if (body?.contractValueINR !== undefined) contract.contractValueINR = Math.max(0, Number(body.contractValueINR) || 0);
    if (body?.accountManager) contract.accountManager = String(body.accountManager).slice(0, 160);
    await contract.save();
    return contract;
  }

  async terminateEnterpriseContract(id: string, body: { reason?: string; slaCreditINR?: number }) {
    const contract: any = await this.contractModel.findById(id);
    if (!contract) throw new NotFoundException('Enterprise contract not found');
    contract.status = 'terminated';
    contract.terminatedAt = new Date();
    contract.terminationReason = body?.reason ? String(body.reason).slice(0, 1000) : 'Terminated by platform admin';
    contract.slaCreditINR = Math.max(0, Number(body?.slaCreditINR) || 0);
    await contract.save();
    return contract;
  }

  async createEnterpriseContract(body: any) {
    const count = await this.contractModel.countDocuments();
    const startDate = body.startDate ? new Date(body.startDate) : new Date();
    const endDate = body.endDate
      ? new Date(body.endDate)
      : new Date(startDate.getTime() + 365 * 86_400_000);
    if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime())) {
      throw new BadRequestException('startDate and endDate must be valid dates');
    }
    if (endDate <= startDate) throw new BadRequestException('endDate must be after startDate');
    return this.contractModel.create({
      contractNumber: `ENT-2026-${count + 1}`,
      tenantName: body.tenantName,
      adminEmail: body.adminEmail,
      companyId: body.companyId,
      contractValueINR: Math.max(0, Number(body.contractValueINR) || 0),
      billingCycle: body.billingCycle || 'yearly',
      slaUptime: body.slaUptime || '99.9%',
      startDate,
      endDate,
      renewalReminderDays: Math.max(1, Number(body.renewalReminderDays) || 30),
      accountManager: body.accountManager || 'Rahul Sharma',
      status: 'active',
    });
  }

  /**
   * Razorpay Route Vendor Settlement Hub - 100% Live Real-time MongoDB Engine
   */
  async getPayoutSettlements(companyId?: string) {
    const dbFilter: any = {};
    if (companyId) dbFilter.companyId = companyId;
    const settlements = await this.settlementModel.find(dbFilter).sort({ createdAt: -1 }).lean();

    // Never seed synthetic settlements: the payout ledger must reflect real
    // settlement records only. Empty state is the truthful empty state.
    return settlements.sort((a, b) => {
      const aIsPending = a.status === 'pending';
      const bIsPending = b.status === 'pending';
      if (aIsPending && !bIsPending) return -1;
      if (!aIsPending && bIsPending) return 1;
      return new Date((b as any).createdAt || b.processedAt || 0).getTime() - new Date((a as any).createdAt || a.processedAt || 0).getTime();
    });
  }

  async processVendorSettlement(id: string) {
    const settlement: any = await this.settlementModel.findById(id);
    if (!settlement) throw new NotFoundException('Settlement not found');
    if (settlement.status === 'processed') {
      return { success: true, alreadyProcessed: true, message: 'Settlement was already processed.' };
    }
    // A payout is only "processed" when the provider confirms it. Marking it
    // processed without a Razorpay Route transfer id would fake money movement.
    if (!settlement.razorpayRouteTransferId) {
      throw new BadRequestException(
        'Settlement has no provider transfer reference. Complete the Razorpay Route transfer first; the provider webhook marks it processed.',
      );
    }
    settlement.status = 'processed';
    settlement.processedAt = new Date();
    await settlement.save();
    return {
      success: true,
      message: 'Vendor settlement marked processed against its provider transfer reference.',
    };
  }

  async getSettlementReconciliation() {
    const settlements: any[] = await this.settlementModel.find().sort({ createdAt: -1 }).limit(1000).lean();
    const exceptions: any[] = [];
    let processed = 0;
    let pending = 0;
    let failed = 0;
    let total = 0;
    for (const settlement of settlements) {
      const amount = Number(settlement.netPayout ?? settlement.grossAmount ?? 0);
      total += amount;
      if (settlement.status === 'processed') processed += 1;
      else if (settlement.status === 'pending') pending += 1;
      else if (settlement.status === 'failed') failed += 1;
      if (settlement.status === 'processed' && !settlement.razorpayRouteTransferId) {
        exceptions.push({
          settlementId: settlement.settlementId,
          type: 'processed_without_provider_reference',
          amount,
        });
      }
      if (settlement.status === 'pending' && settlement.razorpayRouteTransferId && settlement.razorpayRouteTransferId !== 'PENDING_SUPERADMIN_APPROVAL') {
        exceptions.push({
          settlementId: settlement.settlementId,
          type: 'pending_with_provider_reference',
          amount,
        });
      }
      if (settlement.status === 'failed') {
        exceptions.push({ settlementId: settlement.settlementId, type: 'failed_settlement', amount });
      }
    }
    return {
      generatedAt: new Date().toISOString(),
      totals: {
        settlements: settlements.length,
        processed,
        pending,
        failed,
        amount: Math.round(total * 100) / 100,
        exceptions: exceptions.length,
      },
      exceptions,
    };
  }

  /**
   * Tenant Support Center Methods
   */
  async getTenantSupportTickets(tenantId: string): Promise<any[]> {
    return this.ticketModel
      .find({ $or: [{ companyId: tenantId }, { tenantId }] })
      .sort({ createdAt: -1 })
      .lean();
  }

  async createTenantSupportTicket(tenantId: string, body: any) {
    return this.createSupportTicket({ ...body, tenantId });
  }

  /**
   * Tenant Vendor Settlement Ledger
   */
  async getTenantPayoutSettlements(tenantId: string) {
    if (!tenantId) return [];
    return this.settlementModel.find({ companyId: tenantId }).sort({ createdAt: -1 }).lean();
  }

  /**
   * Sales Partner & Referral Portal Methods
   */
  /**
   * Sales Partner & Referral Portal Methods - 100% Live DB Data
   */
  async getPartnerDashboard(partnerEmail: string) {
    const email = (partnerEmail || '').toLowerCase().trim();
    if (!email) throw new BadRequestException('Partner email is required');

    const team = await this.getSuperadminTeam();
    const partner = team.find((m) => m.email?.toLowerCase() === email);
    if (!partner) throw new NotFoundException('Partner account not found');

    const settlements = await this.settlementModel.find({ partnerEmail: email }).sort({ createdAt: -1 }).lean();
    const lifetimePaid = settlements
      .filter((row) => ['processed', 'paid'].includes(String(row.status)))
      .reduce((sum, row) => sum + Number(row.netPayout || row.grossAmount || 0), 0);
    const pendingPayout = settlements
      .filter((row) => row.status === 'pending')
      .reduce((sum, row) => sum + Number(row.netPayout || row.grossAmount || 0), 0);
    const referrals = partner?.referrals || [];
    const monthlyEarnings = Number(partner?.totalActiveCommissionINR || 0);
    const weeklyEarnings = Math.round(monthlyEarnings / 4);
    const clawbackTotal = Number(partner.clawbackTotal || 0);

    return {
      id: String(partner._id),
      name: partner.name,
      email,
      role: 'SALES_PARTNER',
      promoCode: partner.promoCode ?? null,
      commissionType: partner.commissionType,
      commissionValue: partner.commissionValue,
      partnerTier: partner.partnerTier || 'bronze',
      kycStatus: partner.kycStatus || 'pending',
      kycDocumentRef: partner.kycDocumentRef || null,
      kycSubmittedAt: partner.kycSubmittedAt || null,
      kycVerifiedAt: partner.kycVerifiedAt || null,
      kycVerifiedBy: partner.kycVerifiedBy || null,
      clawbackDays: partner.clawbackDays ?? 90,
      clawbackTotal,
      clawbackRecords: partner.clawbackRecords || [],
      payoutMethod: partner.payoutMethod || null,
      payoutDetails: partner.payoutDetails || null,
      payoutBankAccount: partner.payoutBankAccount || null,
      payoutUpiId: partner.payoutUpiId || null,
      payoutAccountName: partner.payoutAccountName || null,
      payoutIfsc: partner.payoutIfsc || null,
      weeklyEarnings,
      monthlyEarnings,
      lifetimePaidINR: lifetimePaid,
      pendingPayoutINR: pendingPayout,
      allTimeEarnings: lifetimePaid,
      referrals,
    };
  }

  async updatePartnerKycForUser(partnerEmail: string, body: { kycDocumentRef?: string }) {
    const email = (partnerEmail || '').toLowerCase().trim();
    const documentRef = String(body?.kycDocumentRef || '').trim();
    if (!email) throw new BadRequestException('Partner email is required');
    if (!documentRef) throw new BadRequestException('A KYC document reference is required');
    const member: any = await this.teamModel.findOne({ email, role: 'SALES_PARTNER' });
    if (!member) throw new NotFoundException('Partner account not found');
    member.kycDocumentRef = documentRef.slice(0, 500);
    member.kycStatus = 'pending';
    member.kycSubmittedAt = new Date();
    member.kycVerifiedAt = undefined;
    member.kycVerifiedBy = undefined;
    await member.save();
    await this.auditLog.write({
      companyId: 'SUPERADMIN',
      actorId: email,
      action: 'partner.kyc.submitted',
      entity: 'partner',
      entityId: String(member._id),
      after: { kycStatus: 'pending', documentRefProvided: true },
    });
    return {
      success: true,
      message: 'KYC document submitted for verification.',
      kycStatus: member.kycStatus,
      kycDocumentRef: member.kycDocumentRef,
      kycSubmittedAt: member.kycSubmittedAt,
    };
  }

  async uploadPartnerKycDocument(partnerEmail: string, file?: Express.Multer.File) {
    const email = (partnerEmail || '').toLowerCase().trim();
    if (!email) throw new BadRequestException('Partner email is required');
    if (!file) throw new BadRequestException('No KYC file provided');
    if (file.size > 10 * 1024 * 1024) throw new BadRequestException('KYC file exceeds 10 MB');
    const allowedMime = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
    if (!allowedMime.has(file.mimetype)) throw new BadRequestException('KYC file must be PDF, JPG, PNG or WebP');
    const ext = String(file.originalname || '').split('.').pop()?.toLowerCase();
    if (!ext || !['pdf', 'jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
      throw new BadRequestException('Invalid KYC file extension');
    }
    assertMagicBytes(file.buffer, file.mimetype);
    const member: any = await this.teamModel.findOne({ email, role: 'SALES_PARTNER' });
    if (!member) throw new NotFoundException('Partner account not found');
    const stored = await this.storage.savePrivate(
      file.buffer,
      file.originalname,
      file.mimetype,
      'kyc',
      30 * 24 * 3600,
      `partner-${member._id}`,
    );
    member.kycDocumentRef = stored.fileRef;
    member.kycStatus = 'pending';
    member.kycSubmittedAt = new Date();
    member.kycVerifiedAt = undefined;
    member.kycVerifiedBy = undefined;
    await member.save();
    await this.auditLog.write({
      companyId: 'SUPERADMIN',
      actorId: email,
      action: 'partner.kyc.uploaded',
      entity: 'partner',
      entityId: String(member._id),
      after: { kycStatus: 'pending', fileRef: stored.fileRef, mime: stored.mime, size: stored.size },
    });
    return {
      success: true,
      message: 'KYC document uploaded for verification.',
      kycStatus: member.kycStatus,
      kycDocumentRef: member.kycDocumentRef,
      kycSubmittedAt: member.kycSubmittedAt,
      url: stored.url,
    };
  }

  async updatePartnerPayoutMethodForUser(
    partnerEmail: string,
    body: { method?: string; bankAccount?: string; upiId?: string; accountName?: string; ifsc?: string },
  ) {
    const email = (partnerEmail || '').toLowerCase().trim();
    if (!email) throw new BadRequestException('Partner email is required');
    const method = String(body?.method || '').toLowerCase();
    if (!['bank', 'upi'].includes(method)) throw new BadRequestException('Payout method must be bank or upi');
    const member: any = await this.teamModel.findOne({ email, role: 'SALES_PARTNER' });
    if (!member) throw new NotFoundException('Partner account not found');

    if (method === 'bank') {
      const bankAccount = String(body?.bankAccount || '').replace(/\s+/g, '');
      const ifsc = String(body?.ifsc || '').trim().toUpperCase();
      if (!/^\d{6,20}$/.test(bankAccount)) throw new BadRequestException('A valid bank account number is required');
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw new BadRequestException('A valid IFSC code is required');
      member.payoutBankAccount = bankAccount;
      member.payoutIfsc = ifsc;
      member.payoutAccountName = body?.accountName ? String(body.accountName).slice(0, 120) : member.name;
      member.payoutUpiId = undefined;
    } else {
      const upiId = String(body?.upiId || '').trim();
      if (!/^[A-Za-z0-9._-]{2,}@[A-Za-z0-9.-]{2,}$/.test(upiId)) throw new BadRequestException('A valid UPI ID is required');
      member.payoutUpiId = upiId.slice(0, 120);
      member.payoutBankAccount = undefined;
      member.payoutIfsc = undefined;
      member.payoutAccountName = undefined;
    }
    member.payoutMethod = method;
    member.payoutDetails = method === 'bank'
      ? `${member.payoutAccountName} · ${member.payoutIfsc} · ${String(member.payoutBankAccount).slice(-4).padStart(String(member.payoutBankAccount).length, '*')}`
      : member.payoutUpiId;
    await member.save();
    await this.auditLog.write({
      companyId: 'SUPERADMIN',
      actorId: email,
      action: 'partner.payout_method.updated',
      entity: 'partner',
      entityId: String(member._id),
      after: { method, accountEnding: method === 'bank' ? String(member.payoutBankAccount).slice(-4) : undefined },
    });
    return {
      success: true,
      message: 'Payout method updated.',
      payoutMethod: member.payoutMethod,
      payoutDetails: member.payoutDetails,
      bankAccount: member.payoutBankAccount || null,
      upiId: member.payoutUpiId || null,
      accountName: member.payoutAccountName || null,
      ifsc: member.payoutIfsc || null,
    };
  }

  async getPartnerStatementForUser(partnerEmail: string) {
    const dashboard: any = await this.getPartnerDashboard(partnerEmail);
    const ledger: any = await this.getPartnerPayoutLedger(partnerEmail);
    return {
      generatedAt: new Date().toISOString(),
      partner: {
        id: dashboard.id,
        name: dashboard.name,
        email: dashboard.email,
        promoCode: dashboard.promoCode,
        tier: dashboard.partnerTier,
        commissionType: dashboard.commissionType,
        commissionValue: dashboard.commissionValue,
        kycStatus: dashboard.kycStatus,
        kycDocumentRef: dashboard.kycDocumentRef,
        kycSubmittedAt: dashboard.kycSubmittedAt,
        kycVerifiedAt: dashboard.kycVerifiedAt,
        clawbackDays: dashboard.clawbackDays,
        payoutMethod: dashboard.payoutMethod,
        payoutDetails: dashboard.payoutDetails,
        payoutBankAccount: dashboard.payoutBankAccount,
        payoutUpiId: dashboard.payoutUpiId,
        payoutAccountName: dashboard.payoutAccountName,
        payoutIfsc: dashboard.payoutIfsc,
      },
      summary: {
        monthlyCommissionINR: dashboard.monthlyEarnings,
        weeklyEstimateINR: dashboard.weeklyEarnings,
        lifetimePaidINR: ledger.lifetimePaid,
        pendingPayoutINR: ledger.pendingHold,
        availableBalanceINR: ledger.availableBalance,
        clawbackTotalINR: dashboard.clawbackTotal,
        activeReferrals: (dashboard.referrals || []).filter((row: any) => row.isCommissionActive).length,
        totalReferrals: (dashboard.referrals || []).length,
      },
      referralLines: (dashboard.referrals || []).map((row: any) => ({
        tenantId: row.tenantId,
        companyId: row.companyId,
        tenantName: row.tenantName,
        adminEmail: row.adminEmail,
        planName: row.planName,
        planCode: row.planCode,
        planPriceINR: row.monthlyPlanPrice,
        subscriptionStatus: row.subscriptionStatus,
        commissionType: row.commissionType,
        commissionValue: row.commissionValue,
        commissionINR: row.monthlyCommissionEarned,
        eligible: row.isCommissionActive,
        commissionBasis: row.commissionType === 'percentage'
          ? `${row.commissionValue}% of ₹${Number(row.monthlyPlanPrice || 0).toLocaleString('en-IN')}/mo`
          : `Flat ₹${Number(row.commissionValue || 0).toLocaleString('en-IN')}/mo`,
        reason: row.statusNote,
      })),
      payouts: ledger.payouts || [],
      clawbacks: dashboard.clawbackRecords || [],
      rules: {
        commissionType: dashboard.commissionType,
        commissionValue: dashboard.commissionValue,
        clawbackDays: dashboard.clawbackDays,
        note: 'Commission is calculated only for referred tenants with an active paid subscription. Clawbacks are recorded against refunded or cancelled subscriptions.',
      },
    };
  }

  /**
   * SuperAdmin Partner Commissions Hub Analytics (Weekly / Monthly / All-Time)
   */
  async getPartnerCommissionsAnalytics(timeframe: 'weekly' | 'monthly' | 'all' = 'monthly') {
    const team = await this.getSuperadminTeam();
    const partners = team.filter((m) => m.role === 'SALES_PARTNER');
    const settlements = await this.settlementModel.find().lean();
    const byPartner = new Map<string, any[]>();
    for (const settlement of settlements) {
      const email = String(settlement.partnerEmail || '').toLowerCase();
      if (!email) continue;
      byPartner.set(email, [...(byPartner.get(email) || []), settlement]);
    }

    let totalWeeklyCommissions = 0;
    let totalMonthlyCommissions = 0;
    let totalLifetimePaid = 0;

    const partnerAnalytics = partners.map((p) => {
      const settlementsForPartner = byPartner.get(String(p.email || '').toLowerCase()) || [];
      const lifetimePaid = settlementsForPartner
        .filter((row) => ['processed', 'paid'].includes(String(row.status)))
        .reduce((sum, row) => sum + Number(row.netPayout || row.grossAmount || 0), 0);
      const pendingPayout = settlementsForPartner
        .filter((row) => row.status === 'pending')
        .reduce((sum, row) => sum + Number(row.netPayout || row.grossAmount || 0), 0);
      const monthlyEarnings = Number(p.totalActiveCommissionINR || 0);
      const weeklyEarnings = Math.round(monthlyEarnings / 4);
      const clawbackTotal = Number(p.clawbackTotal || 0);

      totalWeeklyCommissions += weeklyEarnings;
      totalMonthlyCommissions += monthlyEarnings;
      totalLifetimePaid += lifetimePaid;

      const displayEarnings = timeframe === 'weekly' ? weeklyEarnings : timeframe === 'all' ? lifetimePaid : monthlyEarnings;

      return {
        ...p,
        weeklyEarnings,
        monthlyEarnings,
        lifetimePaid,
        pendingPayout,
        clawbackTotal,
        allTimeEarnings: lifetimePaid,
        displayEarnings,
        timeframe,
      };
    });

    return {
      timeframe,
      totalWeeklyCommissions,
      totalMonthlyCommissions,
      totalLifetimePaid,
      totalAllTimeCommissions: totalLifetimePaid,
      activePartnerCount: partners.length,
      partners: partnerAnalytics,
    };
  }

  /**
   * Real-time Partner Payout Ledger & Withdrawal Engine (MongoDB Persisted)
   */
  async getPartnerPayoutLedger(partnerEmail: string) {
    const email = (partnerEmail || '').toLowerCase().trim();
    if (!email) throw new BadRequestException('Partner email is required');
    const dashboard = await this.getPartnerDashboard(email);

    const settlements = await this.settlementModel.find({
      partnerEmail: email,
    }).sort({ createdAt: -1 }).lean();

    const totalPaid = settlements
      .filter((s) => ['processed', 'paid'].includes(String(s.status)))
      .reduce((sum, s) => sum + (s.netPayout || s.grossAmount || 0), 0);

    const totalPending = settlements
      .filter((s) => s.status === 'pending')
      .reduce((sum, s) => sum + (s.netPayout || s.grossAmount || 0), 0);

    const now = new Date();
    const cycleStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const cyclePaid = settlements
      .filter((s) => ['processed', 'paid'].includes(String(s.status)))
      .filter((s) => new Date(s.processedAt || (s as any).createdAt || 0) >= cycleStart)
      .reduce((sum, s) => sum + (s.netPayout || s.grossAmount || 0), 0);
    const cyclePending = settlements
      .filter((s) => s.status === 'pending')
      .reduce((sum, s) => sum + (s.netPayout || s.grossAmount || 0), 0);
    const rawMonthly = dashboard.monthlyEarnings || 0;
    const availableBalance = Math.max(0, rawMonthly - cyclePaid - cyclePending);

    const payouts = settlements.map((s) => {
      let statusStr = (s.status || 'processed').toLowerCase();
      let statusLabel = 'PAID';
      if (statusStr === 'pending') statusLabel = 'PENDING APPROVAL';
      else if (statusStr === 'rejected') statusLabel = 'REJECTED';
      else if (statusStr === 'processed' || statusStr === 'paid') statusLabel = 'PAID';
      else statusLabel = statusStr.toUpperCase();

      return {
        dbId: String(s._id),
        id: s.settlementId || String(s._id),
        date: new Date(s.processedAt || (s as any).createdAt || Date.now()).toISOString().split('T')[0],
        amount: s.netPayout || s.grossAmount || 0,
        status: statusLabel,
        rawStatus: statusStr,
        method: 'Razorpay Route (Direct Bank)',
        reference: s.razorpayRouteTransferId || (statusStr === 'pending' ? 'PENDING_SUPERADMIN_APPROVAL' : '—'),
        tenantName: s.tenantName,
      };
    });

    return {
      partnerName: dashboard.name,
      partnerEmail: email,
      promoCode: dashboard.promoCode,
      availableBalance,
      pendingHold: totalPending,
      totalPaid,
      lifetimePaid: totalPaid,
      lifetimePending: totalPending,
      cycleStart: cycleStart.toISOString(),
      cyclePaid,
      weeklyEarnings: dashboard.weeklyEarnings,
      monthlyEarnings: dashboard.monthlyEarnings,
      allTimeEarnings: dashboard.lifetimePaidINR,
      partnerTier: dashboard.partnerTier,
      kycStatus: dashboard.kycStatus,
      payoutMethod: dashboard.payoutMethod,
      payoutDetails: dashboard.payoutDetails,
      bankAccount: dashboard.payoutBankAccount || '',
      upiId: dashboard.payoutUpiId || '',
      accountName: dashboard.payoutAccountName || '',
      ifsc: dashboard.payoutIfsc || '',
      clawbackTotal: dashboard.clawbackTotal,
      clawbackRecords: dashboard.clawbackRecords || [],
      payouts,
    };
  }

  async requestPartnerPayout(partnerEmail: string, body?: any) {
    const email = (partnerEmail || '').toLowerCase().trim();
    if (!email) throw new BadRequestException('Partner email is required');
    const ledger = await this.getPartnerPayoutLedger(email);

    const requestedAmount = Number(body?.amount);
    const amount = !isNaN(requestedAmount) && requestedAmount > 0 ? requestedAmount : ledger.availableBalance;
    if (amount <= 0) {
      throw new BadRequestException('No available balance to withdraw');
    }

    if (amount > ledger.availableBalance) {
      throw new BadRequestException(
        `Requested amount ₹${amount.toLocaleString('en-IN')} exceeds available balance ₹${ledger.availableBalance.toLocaleString('en-IN')} (accounting for pending hold of ₹${ledger.pendingHold.toLocaleString('en-IN')}).`,
      );
    }

    const isPartial = amount < ledger.availableBalance;
    const remainingBalance = Math.max(0, ledger.availableBalance - amount);

    // Atomic PAY- id via counters collection (no countDocuments race)
    const settlementId = await this.counters.next('settlement:partner', 'PAY-', 4);

    const newPayout = await this.settlementModel.create({
      settlementId,
      companyId: 'SUPERADMIN',
      partnerEmail: email,
      tenantName: `${ledger.partnerName} (${isPartial ? 'Partial Withdrawal Request' : 'Full Balance Payout Request'})`,
      grossAmount: amount,
      platformFee: 0,
      netPayout: amount,
      razorpayRouteTransferId: 'PENDING_SUPERADMIN_APPROVAL',
      status: 'pending',
      processedAt: null,
    });

    // Notify SuperAdmin team of pending payout approval task
    await this.notifyPlatformTeam({
        event: 'partner.payout_requested',
        title: `💸 New Payout Request: ${ledger.partnerName}`,
        body: `${ledger.partnerName} requested ₹${amount.toLocaleString('en-IN')} withdrawal. SuperAdmin approval required before Razorpay transfer.`,
        data: { settlementId, partnerEmail: email, amount },
    });

    return {
      success: true,
      message: `Payout request of ₹${amount.toLocaleString('en-IN')} submitted successfully! Status: PENDING SUPERADMIN APPROVAL. Fund hold placed.`,
      remainingBalance,
      payout: {
        id: newPayout.settlementId,
        date: new Date().toISOString().split('T')[0],
        amount,
        status: 'PENDING APPROVAL',
        method: 'Razorpay Route (Instant Bank Transfer)',
        reference: 'PENDING_SUPERADMIN_APPROVAL',
      },
    };
  }

  async approvePartnerPayout(id: string) {
    let settlement = await this.settlementModel.findOne({
      $or: [{ settlementId: id }, { _id: /^[0-9a-fA-F]{24}$/.test(id) ? id : null }],
    });

    if (!settlement) {
      throw new NotFoundException(`Payout settlement request '${id}' not found.`);
    }

    if (settlement.status !== 'pending') {
      throw new BadRequestException(`Settlement '${id}' is already ${settlement.status.toUpperCase()}. Cannot re-approve.`);
    }

    const trfId = `rrp_trf_${Date.now().toString().slice(-7)}`;
    settlement.status = 'processed';
    settlement.processedAt = new Date();
    settlement.razorpayRouteTransferId = trfId;
    await settlement.save();

    // Send confirmation notification to Sales Partner
    await this.notifyPartnerEmail(settlement.partnerEmail, {
      event: 'partner.payout_approved',
      title: '✅ Payout Request Approved & Transferred',
      body: `Your payout request of ₹${settlement.netPayout.toLocaleString('en-IN')} was approved by SuperAdmin and processed via Razorpay Route. Reference ID: ${trfId}`,
      data: { settlementId: settlement.settlementId, amount: settlement.netPayout, referenceId: trfId },
    });

    return {
      success: true,
      message: `Partner payout request '${settlement.settlementId}' approved! ₹${settlement.netPayout.toLocaleString('en-IN')} transferred via Razorpay Route (${trfId}).`,
      payout: settlement,
    };
  }

  async rejectPartnerPayout(id: string, body?: { reason?: string }) {
    let settlement = await this.settlementModel.findOne({
      $or: [{ settlementId: id }, { _id: /^[0-9a-fA-F]{24}$/.test(id) ? id : null }],
    });

    if (!settlement) {
      throw new NotFoundException(`Payout settlement request '${id}' not found.`);
    }

    if (settlement.status !== 'pending') {
      throw new BadRequestException(`Settlement '${id}' is already ${settlement.status.toUpperCase()}. Cannot reject.`);
    }

    settlement.status = 'rejected';
    settlement.processedAt = new Date();
    await settlement.save();

    // Send rejection notification & release hold
    await this.notifyPartnerEmail(settlement.partnerEmail, {
      event: 'partner.payout_rejected',
      title: '❌ Payout Request Declined',
      body: `Your payout request of ₹${settlement.netPayout.toLocaleString('en-IN')} was rejected by SuperAdmin. ${body?.reason ? `Reason: ${body.reason}` : 'The pending hold has been released back to your available balance.'}`,
      data: { settlementId: settlement.settlementId, amount: settlement.netPayout },
    });

    return {
      success: true,
      message: `Partner payout request '${settlement.settlementId}' rejected. Hold released back to wallet balance.`,
      payout: settlement,
    };
  }

  /**
   * Real-time Partner Growth Analytics & Conversion Funnel (100% DB Dynamic)
   */
  async getPartnerAnalyticsData(partnerEmail: string) {
    const email = (partnerEmail || '').toLowerCase().trim();
    if (!email) throw new BadRequestException('Partner email is required');
    const dashboard = await this.getPartnerDashboard(email);

    const referrals = dashboard.referrals || [];
    const totalReferred = referrals.length;
    const freeTrialCount = referrals.filter((r: any) => r.isTrial).length;
    const activePaidCount = referrals.filter((r: any) => r.isCommissionActive).length;

    const trialRate = totalReferred > 0 ? ((freeTrialCount / totalReferred) * 100).toFixed(1) : '0';
    const paidConversionRate = totalReferred > 0 ? ((activePaidCount / totalReferred) * 100).toFixed(1) : '0';

    const conversionFunnel = [
      { stage: 'Referred operators', count: totalReferred, rate: '100%', description: 'Tenant accounts linked to your promo code' },
      { stage: 'Trial operators', count: freeTrialCount, rate: `${trialRate}%`, description: 'Referred tenants currently in a trial state' },
      { stage: 'Active paid subscriptions', count: activePaidCount, rate: `${paidConversionRate}%`, description: 'Referred tenants currently paying and earning commission' },
    ];

    const planGroups = new Map<string, { tier: string; activeCount: number; commissionMonthly: number }>();
    for (const referral of referrals) {
      const key = referral.planCode || referral.planName || 'unassigned';
      const row = planGroups.get(key) || {
        tier: referral.planName || 'Unassigned plan',
        activeCount: 0,
        commissionMonthly: 0,
      };
      if (referral.isCommissionActive) {
        row.activeCount += 1;
        row.commissionMonthly += Number(referral.monthlyCommissionEarned || 0);
      }
      planGroups.set(key, row);
    }
    const total = Math.max(1, referrals.length);
    const planAdoption = [...planGroups.values()].map((row) => ({
      tier: row.tier,
      percentage: `${Math.round((row.activeCount / total) * 100)}%`,
      activeCount: row.activeCount,
      commissionMonthly: `₹${row.commissionMonthly.toLocaleString('en-IN')}`,
    }));

    return {
      partnerName: dashboard.name,
      partnerEmail: email,
      promoCode: dashboard.promoCode,
      totalReferred,
      freeTrialCount,
      activePaidCount,
      monthlyEarnings: dashboard.monthlyEarnings,
      weeklyEarnings: dashboard.weeklyEarnings,
      lifetimePaidINR: dashboard.lifetimePaidINR,
      pendingPayoutINR: dashboard.pendingPayoutINR,
      clawbackTotalINR: dashboard.clawbackTotal,
      allTimeEarnings: dashboard.lifetimePaidINR,
      conversionFunnel,
      planAdoption,
    };
  }

  /**
   * Support Engineer Workspace Queue
   */
  async getSupportEngineerWorkspace() {
    return this.ticketModel.find().sort({ createdAt: -1 }).lean();
  }

  /**
   * Govt DLT SMS & WhatsApp Template Approval Hub
   */
  async getDltTemplates() {
    let rows = await this.dltTemplates.find({ active: true }).sort({ provider: 1, templateName: 1 }).lean();
    if (rows.length === 0) {
      await this.dltTemplates.create([
        { provider: 'DLT SMS (VDASNK)', templateName: 'OTP Authentication', templateId: '14071618291028374', entityId: '100129384726', sampleText: 'Your verification OTP for car booking is {#var#}. Valid for 10 mins.', status: 'APPROVED' },
        { provider: 'DLT SMS (VDASNK)', templateName: 'Booking Confirmation', templateId: '14071618291028999', entityId: '100129384726', sampleText: 'Booking {#var#} confirmed! Vehicle: {#var#}, Pickup: {#var#}.', status: 'APPROVED' },
        { provider: 'WhatsApp Cloud API', templateName: 'rental_agreement_signed', category: 'UTILITY', language: 'en_US', sampleText: 'Hello {{1}}, your digital rental contract for vehicle {{2}} is ready.', status: 'APPROVED' },
        { provider: 'WhatsApp Cloud API', templateName: 'payment_reminder_v2', category: 'PAYMENT', language: 'en_US', sampleText: 'Dear {{1}}, your monthly subscription invoice of {{2}} is due.', status: 'PENDING_APPROVAL' },
      ]);
      rows = await this.dltTemplates.find({ active: true }).sort({ provider: 1, templateName: 1 }).lean();
    }
    return rows.map((row: any) => ({ ...row, id: String(row._id) }));
  }

  async upsertDltTemplate(body: any, updatedBy?: string) {
    const provider = String(body?.provider || '').trim();
    const templateName = String(body?.templateName || '').trim();
    if (!provider || !templateName || !body?.sampleText) {
      throw new BadRequestException('provider, templateName and sampleText are required');
    }
    return this.dltTemplates.findOneAndUpdate(
      { provider, templateName },
      {
        $set: {
          provider,
          templateName,
          templateId: body.templateId ? String(body.templateId) : undefined,
          entityId: body.entityId ? String(body.entityId) : undefined,
          category: body.category ? String(body.category) : undefined,
          language: body.language ? String(body.language) : undefined,
          sampleText: String(body.sampleText).slice(0, 1000),
          status: body.status ? String(body.status) : 'PENDING_APPROVAL',
          active: body.active !== false,
          updatedBy,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }

  listKnowledgeArticles(includeDrafts = false) {
    const filter = includeDrafts ? {} : { published: true };
    return this.knowledgeArticles.find(filter).sort({ category: 1, title: 1 }).lean();
  }

  async upsertKnowledgeArticle(body: any, updatedBy?: string) {
    const title = String(body?.title || '').trim();
    const bodyText = String(body?.body || '').trim();
    if (!title || !bodyText) throw new BadRequestException('title and body are required');
    const slug = String(body?.slug || title)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 120);
    return this.knowledgeArticles.findOneAndUpdate(
      { slug },
      {
        $set: {
          slug,
          title: title.slice(0, 200),
          body: bodyText.slice(0, 20000),
          category: body?.category ? String(body.category).slice(0, 80) : 'General',
          tags: Array.isArray(body?.tags) ? body.tags.slice(0, 20).map(String) : [],
          published: Boolean(body?.published),
          updatedBy,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }

  /**
   * SuperAdmin: Get Global Platform Free Trial & Expiration Policies
   */
  async getPlatformSettings(): Promise<PlatformSettingsDocument> {
    let settings = await this.platformSettingsModel.findOne({ configKey: 'global_config' });
    if (!settings) {
      settings = await this.platformSettingsModel.create({
        configKey: 'global_config',
        trialBookingLimit: 10,
        defaultTrialBookingLimit: 10,
        trialVehicleLimit: 3,
        defaultTrialVehicleLimit: 3,
        trialDriverLimit: 2,
        defaultTrialDriverLimit: 2,
        trialBranchLimit: 1,
        defaultTrialBranchLimit: 1,
        trialStaffLimit: 2,
        defaultTrialStaffLimit: 2,
        defaultTrialCustomerLimit: 25,
        defaultTrialLeadLimit: 30,
        defaultTrialMonthlyRevenueCapINR: 50000,
        trialDurationDays: 7,
        trialFeeRequired: true,
        trialFeeAmountINR: 11,
        trialMarketingAllowed: 'test_only',
        trialExportAllowed: 'sample_only',
        warningNoticeDays: 7,
        expiryWarningDays: 7,
        gracePeriodDays: 3,
        freezeGraceDays: 3,
        autoLockoutSuspensionDays: 14,
        enableDailyExpiryAlertCron: true,
        allowDataExportInFreezeMode: true,
        allowPromotionsInTrial: false,
        allowWhatsAppDispatchGlobally: false,
        allowCustomDiscountsInTrial: true,
        allowCustomerPortalInTrial: true,
        allowOnlinePaymentGatewayInTrial: false,
        whitelistedRoutes: ['/saas', '/auth', '/onboarding', '/tours', '/settings/export', '/tenant-support', '/users/profile', '/users/me'],
        whitelistedActions: ['pay', 'export', 'support', 'logout', 'view'],
      });
    } else {
      // Ensure defaults for any newly added governance fields on existing records
      let changed = false;
      const defaults: Partial<PlatformSettings> = {
        defaultTrialBookingLimit: settings.defaultTrialBookingLimit ?? settings.trialBookingLimit ?? 10,
        defaultTrialVehicleLimit: settings.defaultTrialVehicleLimit ?? settings.trialVehicleLimit ?? 3,
        defaultTrialDriverLimit: settings.defaultTrialDriverLimit ?? settings.trialDriverLimit ?? 2,
        defaultTrialBranchLimit: settings.defaultTrialBranchLimit ?? settings.trialBranchLimit ?? 1,
        defaultTrialStaffLimit: settings.defaultTrialStaffLimit ?? settings.trialStaffLimit ?? 2,
        defaultTrialCustomerLimit: settings.defaultTrialCustomerLimit ?? 25,
        defaultTrialLeadLimit: settings.defaultTrialLeadLimit ?? 30,
        defaultTrialMonthlyRevenueCapINR: settings.defaultTrialMonthlyRevenueCapINR ?? 50000,
        expiryWarningDays: settings.expiryWarningDays ?? settings.warningNoticeDays ?? 7,
        freezeGraceDays: settings.freezeGraceDays ?? settings.gracePeriodDays ?? 3,
        autoLockoutSuspensionDays: settings.autoLockoutSuspensionDays ?? 14,
        enableDailyExpiryAlertCron: settings.enableDailyExpiryAlertCron ?? true,
        allowDataExportInFreezeMode: settings.allowDataExportInFreezeMode ?? true,
        allowPromotionsInTrial: settings.allowPromotionsInTrial ?? false,
        allowWhatsAppDispatchGlobally: settings.allowWhatsAppDispatchGlobally ?? false,
        allowCustomDiscountsInTrial: settings.allowCustomDiscountsInTrial ?? true,
        allowCustomerPortalInTrial: settings.allowCustomerPortalInTrial ?? true,
        allowOnlinePaymentGatewayInTrial: settings.allowOnlinePaymentGatewayInTrial ?? false,
      };

      for (const [k, v] of Object.entries(defaults)) {
        if ((settings as any)[k] === undefined) {
          (settings as any)[k] = v;
          changed = true;
        }
      }
      if (changed) {
        await settings.save();
      }
    }
    return settings;
  }

  /**
   * SuperAdmin: Update Global Platform Free Trial & Expiration Policies
   */
  async updatePlatformSettings(dto: Partial<PlatformSettings>, updatedBy?: string): Promise<PlatformSettingsDocument> {
    let settings = await this.platformSettingsModel.findOne({ configKey: 'global_config' });
    
    // Synchronize aliases between legacy and UI keys
    if (dto.defaultTrialBookingLimit !== undefined) dto.trialBookingLimit = dto.defaultTrialBookingLimit;
    if (dto.trialBookingLimit !== undefined && dto.defaultTrialBookingLimit === undefined) dto.defaultTrialBookingLimit = dto.trialBookingLimit;

    if (dto.defaultTrialVehicleLimit !== undefined) dto.trialVehicleLimit = dto.defaultTrialVehicleLimit;
    if (dto.trialVehicleLimit !== undefined && dto.defaultTrialVehicleLimit === undefined) dto.defaultTrialVehicleLimit = dto.trialVehicleLimit;

    if (dto.defaultTrialDriverLimit !== undefined) dto.trialDriverLimit = dto.defaultTrialDriverLimit;
    if (dto.trialDriverLimit !== undefined && dto.defaultTrialDriverLimit === undefined) dto.defaultTrialDriverLimit = dto.trialDriverLimit;

    if (dto.defaultTrialBranchLimit !== undefined) dto.trialBranchLimit = dto.defaultTrialBranchLimit;
    if (dto.trialBranchLimit !== undefined && dto.defaultTrialBranchLimit === undefined) dto.defaultTrialBranchLimit = dto.trialBranchLimit;

    if (dto.defaultTrialStaffLimit !== undefined) dto.trialStaffLimit = dto.defaultTrialStaffLimit;
    if (dto.trialStaffLimit !== undefined && dto.defaultTrialStaffLimit === undefined) dto.defaultTrialStaffLimit = dto.trialStaffLimit;

    if (dto.expiryWarningDays !== undefined) dto.warningNoticeDays = dto.expiryWarningDays;
    if (dto.warningNoticeDays !== undefined && dto.expiryWarningDays === undefined) dto.expiryWarningDays = dto.warningNoticeDays;

    if (dto.freezeGraceDays !== undefined) dto.gracePeriodDays = dto.freezeGraceDays;
    if (dto.gracePeriodDays !== undefined && dto.freezeGraceDays === undefined) dto.freezeGraceDays = dto.gracePeriodDays;

    if (!settings) {
      settings = new this.platformSettingsModel({ configKey: 'global_config', ...dto, updatedBy });
    } else {
      Object.assign(settings, dto);
      if (updatedBy) settings.updatedBy = updatedBy;
    }
    await settings.save();
    return settings;
  }

  /**
   * SuperAdmin: Update Custom Free Trial Quotas & Overrides for a Specific Tenant
   */
  async updateTenantTrialOverrides(
    companyId: string,
    dto: {
      customTrialBookingLimit?: number | null;
      customTrialVehicleLimit?: number | null;
      customTrialDriverLimit?: number | null;
      customTrialBranchLimit?: number | null;
      customTrialStaffLimit?: number | null;
      extendTrialDays?: number;
      unfreeze?: boolean;
      bypassLockout?: boolean;
    },
  ) {
    const tenant = await this.tenants.findOne({ companyId });
    if (!tenant) throw new NotFoundException(`Tenant ${companyId} not found`);

    // null clears the override so the tenant inherits the global default again.
    const applyOverride = (key: 'customTrialBookingLimit' | 'customTrialVehicleLimit' | 'customTrialDriverLimit' | 'customTrialBranchLimit' | 'customTrialStaffLimit', value?: number | null) => {
      if (value === undefined) return;
      if (value === null) {
        (tenant as any)[key] = undefined;
      } else {
        (tenant as any)[key] = value;
      }
    };
    applyOverride('customTrialBookingLimit', dto.customTrialBookingLimit);
    applyOverride('customTrialVehicleLimit', dto.customTrialVehicleLimit);
    applyOverride('customTrialDriverLimit', dto.customTrialDriverLimit);
    applyOverride('customTrialBranchLimit', dto.customTrialBranchLimit);
    applyOverride('customTrialStaffLimit', dto.customTrialStaffLimit);

    // extendTrialDays drives tenant.trialExpiresAt into the future and revives
    // an expired/frozen trial so extended tenants keep working.
    if (dto.extendTrialDays !== undefined && dto.extendTrialDays > 0) {
      const currentExp = tenant.trialExpiresAt ? new Date(tenant.trialExpiresAt).getTime() : Date.now();
      const baseTime = Math.max(currentExp, Date.now());
      tenant.trialExpiresAt = new Date(baseTime + dto.extendTrialDays * 86400000);
      if (tenant.status === 'frozen' || tenant.status === 'trial_expired' || tenant.status === 'expired_wiped') {
        tenant.status = 'trial_active';
      }
    }

    // unfreeze: true stays explicit and also clears the freeze override;
    // unfreeze: false forces Freeze Mode for this tenant.
    if (dto.unfreeze === true) {
      if (tenant.status === 'frozen' || tenant.status === 'past_due' || tenant.status === 'trial_expired') {
        tenant.status = tenant.trialExpiresAt && new Date(tenant.trialExpiresAt).getTime() > Date.now() ? 'trial_active' : 'active';
      }
      tenant.isFrozenOverride = false;
    } else if (dto.unfreeze === false) {
      tenant.isFrozenOverride = true;
    }

    if (dto.bypassLockout !== undefined) {
      tenant.isLockoutBypassed = dto.bypassLockout;
    }

    await tenant.save();
    return { success: true, message: `Tenant ${companyId} trial limits updated successfully`, tenant };
  }
}

