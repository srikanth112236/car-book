import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { CompanySettings, CompanySettingsDocument } from '../settings/schemas/company-settings.schema';
import { Branch, BranchDocument } from '../settings/schemas/branch.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { RentalPackage, PackageDocument } from '../bookings/schemas/package.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { QuotaService } from '../common/utils/quota.service';
import { UsersService } from '../users/users.service';
import { AuditLogService } from '../common/audit/audit-log.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { invalidateTenantCache } from '../common/security/tenant-cache';

function assertSafeHttpUrl(value: string, field: string): void {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BadRequestException(`Invalid URL for '${field}'`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new BadRequestException(`URL for '${field}' must use http or https`);
  }
}

const KNOWN_ASSET_CLASSES = [
  'car', 'bike', 'threeWheeler', 'tempo', 'bus', 'truck', 'trailer', 'jcb', 'crane', 'equipment',
] as const;

const KNOWN_RENTAL_MODELS = [
  'selfDrive', 'chauffeur', 'outstation', 'airportTransfer', 'monthlySubscription',
  'corporate', 'wedding', 'tourPackage', 'busStaff', 'other',
] as const;

export const TEAM_ROLE_NAMES: Record<string, string> = {
  branchManager: 'Branch Manager',
  fleetManager: 'Fleet Manager',
  bookingAgent: 'Booking Agent',
  dispatcher: 'Dispatcher',
  accountant: 'Accountant',
  financeManager: 'Finance Manager',
  salesExecutive: 'Sales Executive',
};

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function text(value: any, max = 200): string | undefined {
  if (value === undefined || value === null) return undefined;
  const clean = String(value).trim();
  return clean ? clean.slice(0, max) : undefined;
}

function numberValue(value: any, field: string, opts: { min?: number; max?: number } = {}): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) throw new BadRequestException(`${field} must be a number`);
  if (opts.min !== undefined && numeric < opts.min) throw new BadRequestException(`${field} must be at least ${opts.min}`);
  if (opts.max !== undefined && numeric > opts.max) throw new BadRequestException(`${field} must be at most ${opts.max}`);
  return numeric;
}

@Injectable()
export class OnboardingService {
  constructor(
    @InjectModel(Tenant.name) private readonly tenants: Model<TenantDocument>,
    @InjectModel(CompanySettings.name) private readonly settings: Model<CompanySettingsDocument>,
    @InjectModel(Branch.name) private readonly branches: Model<BranchDocument>,
    @InjectModel(Vehicle.name) private readonly vehicles: Model<VehicleDocument>,
    @InjectModel(RentalPackage.name) private readonly packages: Model<PackageDocument>,
    @InjectModel(User.name) private readonly users: Model<UserDocument>,
    @InjectModel(Role.name) private readonly roles: Model<RoleDocument>,
    private readonly quotas: QuotaService,
    private readonly usersService: UsersService,
    private readonly auditLog: AuditLogService,
  ) {}

  private async tenantFor(u: AuthUser): Promise<any> {
    const tenant: any = await this.tenants.findOne({ companyId: u.companyId });
    if (!tenant) throw new NotFoundException('Tenant workspace not found');
    return tenant;
  }

  private nextRouteFor(tenant: any): string {
    if (!tenant?.onboardingCompleted) return '/admin/get-started';
    return tenant.status === 'trial_pending_payment' ? '/admin/saas-billing' : '/admin/dashboard';
  }

  async getState(u: AuthUser) {
    const tenant: any = await this.tenants.findOne({ companyId: u.companyId }).lean();
    if (!tenant) {
      return {
        completed: true,
        skipped: false,
        step: 1,
        draft: {},
        checklist: {},
        splashSeen: true,
        tenantStatus: 'unknown',
        nextRoute: '/admin/dashboard',
      };
    }
    const [company, branch, vehicleCount, packageCount, teamCount] = await Promise.all([
      this.settings.findOne({ companyId: u.companyId }).lean().catch(() => null),
      this.branches
        .findOne({ companyId: u.companyId, isDefault: true, status: { $ne: 'deleted' } })
        .lean()
        .then((row) => row || this.branches.findOne({ companyId: u.companyId, status: { $ne: 'deleted' } }).lean())
        .catch(() => null),
      this.vehicles.countDocuments({ companyId: u.companyId }).catch(() => 0),
      this.packages.countDocuments({ companyId: u.companyId }).catch(() => 0),
      this.users.countDocuments({ companyId: u.companyId, role: { $ne: 'CUSTOMER' } }).catch(() => 0),
    ]);
    const settings: any = company || {};
    const defaultBranch: any = branch || null;
    return {
      completed: Boolean(tenant.onboardingCompleted),
      completedAt: tenant.onboardingCompletedAt || null,
      skipped: Boolean(tenant.onboardingSkipped),
      step: Number(tenant.onboardingStep || 1),
      draft: tenant.onboardingDraft || {},
      checklist: tenant.onboardingChecklist || {},
      splashSeen: Boolean(tenant.setupSplashSeenAt)
        || (Boolean(tenant.onboardingCompleted) && !tenant.onboardingCompletedAt),
      tenantStatus: tenant.status || 'unknown',
      nextRoute: this.nextRouteFor(tenant),
      business: {
        companyName: settings.companyName || tenant.name || '',
        logoUrl: settings.logoUrl || '',
        website: settings.website || '',
        address: settings.address || '',
        city: settings.city || defaultBranch?.city || '',
        state: settings.state || '',
        pincode: settings.pincode || '',
        contactEmail: settings.contactEmail || tenant.adminEmail || '',
        contactPhone: settings.contactPhone || '',
        taxId: settings.taxId || '',
        gstin: settings.gstin || '',
        stateCode: settings.stateCode || '',
        currency: settings.currency || 'INR',
        timezone: settings.timezone || 'Asia/Kolkata',
        rentalModels: Array.isArray(settings.rentalModels) ? settings.rentalModels : [],
        enabledAssetClasses: Array.isArray(settings.enabledAssetClasses) && settings.enabledAssetClasses.length
          ? settings.enabledAssetClasses
          : ['car'],
        bookingRules: settings.bookingRules || {},
        paymentSettings: settings.paymentSettings || {},
        doorstepFee: settings.doorstepFee ?? 499,
        gstEnabled: Boolean(settings.gstEnabled),
        taxRate: settings.taxRate ?? 0,
      },
      branch: defaultBranch
        ? {
            id: String(defaultBranch._id),
            name: defaultBranch.name || '',
            code: defaultBranch.code || '',
            city: defaultBranch.city || '',
            address: defaultBranch.address || '',
            phone: defaultBranch.phone || '',
            email: defaultBranch.email || '',
          }
        : null,
      counts: {
        vehicles: vehicleCount,
        packages: packageCount,
        teamMembers: teamCount,
      },
    };
  }

  async saveDraft(u: AuthUser, body: { step?: number; data?: Record<string, any>; skipped?: boolean }) {
    const tenant: any = await this.tenantFor(u);
    if (tenant.onboardingCompleted) return this.getState(u);
    if (body?.step !== undefined) {
      const step = Number(body.step);
      if (!Number.isFinite(step) || step < 1 || step > 20) {
        throw new BadRequestException('step must be between 1 and 20');
      }
      tenant.onboardingStep = Math.floor(step);
    }
    if (body?.data && typeof body.data === 'object') {
      const serialized = JSON.stringify(body.data);
      if (serialized.length > 200_000) throw new BadRequestException('Onboarding draft is too large');
      tenant.onboardingDraft = { ...(tenant.onboardingDraft || {}), ...body.data };
    }
    if (body?.skipped !== undefined) tenant.onboardingSkipped = Boolean(body.skipped);
    if (!tenant.onboardingStartedAt) tenant.onboardingStartedAt = new Date();
    await tenant.save();
    return this.getState(u);
  }

  async skip(u: AuthUser) {
    const tenant: any = await this.tenantFor(u);
    if (!tenant.onboardingCompleted) {
      tenant.onboardingSkipped = true;
      if (!tenant.onboardingStartedAt) tenant.onboardingStartedAt = new Date();
      await tenant.save();
    }
    return this.getState(u);
  }

  async markSplashSeen(u: AuthUser) {
    const tenant: any = await this.tenantFor(u);
    if (!tenant.setupSplashSeenAt) {
      tenant.setupSplashSeenAt = new Date();
      await tenant.save();
    }
    return { success: true, state: await this.getState(u) };
  }

  async complete(u: AuthUser, dto: any = {}) {
    const tenant: any = await this.tenantFor(u);
    // Idempotent: repeated submissions return the completed state.
    if (tenant.onboardingCompleted) {
      return {
        success: true,
        alreadyCompleted: true,
        state: await this.getState(u),
        summary: { vehiclesCreated: 0, packagesCreated: 0, teamInvites: [] },
      };
    }

    const payload = dto && typeof dto === 'object' ? dto : {};
    const business = payload.business && typeof payload.business === 'object' ? payload.business : {};
    const branchInput = payload.branch && typeof payload.branch === 'object' ? payload.branch : {};
    const pricing = payload.pricing && typeof payload.pricing === 'object' ? payload.pricing : {};
    const existingSettings: any = (await this.settings.findOne({ companyId: u.companyId }).lean()) || {};

    // ---- Validated business profile ----
    const patch: Record<string, any> = {};
    const companyName = text(business.companyName ?? business.name, 160) || existingSettings.companyName || tenant.name;
    if (companyName) patch.companyName = companyName;
    for (const [source, target, max] of [
      ['logoUrl', 'logoUrl', 2000],
      ['website', 'website', 300],
      ['address', 'address', 400],
      ['city', 'city', 80],
      ['state', 'state', 80],
      ['contactEmail', 'contactEmail', 160],
      ['contactPhone', 'contactPhone', 40],
      ['taxId', 'taxId', 60],
      ['stateCode', 'stateCode', 2],
    ] as const) {
      const value = text(business[source], max);
      if (value === undefined) continue;
      if (source === 'logoUrl' || source === 'website') {
        const isUploadPath = source === 'logoUrl' && value.startsWith('/uploads/');
        if (value !== '' && !isUploadPath) assertSafeHttpUrl(value, target);
      }
      if (source === 'stateCode' && value !== '' && !/^\d{2}$/.test(value)) {
        throw new BadRequestException('stateCode must be a 2-digit GST state code');
      }
      if (source === 'contactEmail' && value !== '' && !EMAIL_RE.test(value)) {
        throw new BadRequestException('Please enter a valid contact email');
      }
      patch[target] = value;
    }
    if (business.gstin !== undefined) {
      const gstin = String(business.gstin || '').trim().toUpperCase();
      if (gstin && !GSTIN_RE.test(gstin)) throw new BadRequestException('gstin must be a valid 15-character GSTIN');
      patch.gstin = gstin;
    }
    if (business.pincode !== undefined) {
      const pin = String(business.pincode || '').trim();
      if (pin && !/^\d{6}$/.test(pin)) throw new BadRequestException('pincode must be a 6-digit PIN code');
      patch.pincode = pin;
    }
    if (business.currency !== undefined) {
      const currency = String(business.currency || 'INR').toUpperCase();
      if (!['INR', 'USD'].includes(currency)) throw new BadRequestException('currency must be INR or USD');
      patch.currency = currency;
    }
    if (business.timezone !== undefined) {
      const timezone = text(business.timezone, 60);
      if (timezone) patch.timezone = timezone;
    }

    const enabledAssetClasses = Array.isArray(payload.enabledAssetClasses)
      ? Array.from(new Set(payload.enabledAssetClasses.map((c: any) => String(c)).filter((c: string) => (KNOWN_ASSET_CLASSES as readonly string[]).includes(c))))
      : Array.isArray(existingSettings.enabledAssetClasses) && existingSettings.enabledAssetClasses.length
        ? existingSettings.enabledAssetClasses
        : ['car'];
    if (enabledAssetClasses.length === 0) throw new BadRequestException('Select at least one vehicle type');
    patch.enabledAssetClasses = enabledAssetClasses;

    if (Array.isArray(payload.rentalModels)) {
      patch.rentalModels = Array.from(new Set(
        payload.rentalModels.map((m: any) => String(m)).filter((m: string) => (KNOWN_RENTAL_MODELS as readonly string[]).includes(m)),
      ));
    }

    // ---- Timing, pricing & payment defaults (all editable later in Settings) ----
    const bookingRules: Record<string, any> = { ...(existingSettings.bookingRules || {}) };
    for (const key of ['minRentalHours', 'maxRentalDays', 'securityDeposit', 'extraKmRate', 'lateFee'] as const) {
      if (pricing[key] !== undefined && pricing[key] !== '') {
        bookingRules[key] = numberValue(pricing[key], key, { min: 0, max: key === 'maxRentalDays' ? 365 : 1_000_000 });
      }
    }
    const fuelPolicy = text(pricing.fuelPolicy, 80);
    if (fuelPolicy !== undefined) bookingRules.fuelPolicy = fuelPolicy;
    if (Object.keys(bookingRules).length) patch.bookingRules = bookingRules;
    if (pricing.gstEnabled !== undefined) patch.gstEnabled = Boolean(pricing.gstEnabled);
    if (pricing.taxRate !== undefined && pricing.taxRate !== '') {
      patch.taxRate = numberValue(pricing.taxRate, 'taxRate', { min: 0, max: 28 });
    }
    const doorstepFee = numberValue(pricing.doorstepFee, 'doorstepFee', { min: 0, max: 5000 });
    if (doorstepFee !== undefined) patch.doorstepFee = doorstepFee;
    if (Array.isArray(pricing.acceptedPaymentMethods)) {
      patch.paymentSettings = {
        ...(existingSettings.paymentSettings || {}),
        acceptedPaymentMethods: pricing.acceptedPaymentMethods.map((m: any) => String(m)).slice(0, 12),
      };
    }

    const savedSettings = await this.settings.findOneAndUpdate(
      { companyId: u.companyId },
      { $set: patch },
      { upsert: true, new: true },
    );

    // ---- Default location hub ----
    let branch: any = await this.branches.findOne({ companyId: u.companyId, isDefault: true, status: { $ne: 'deleted' } });
    if (!branch) branch = await this.branches.findOne({ companyId: u.companyId, status: { $ne: 'deleted' } });
    const branchPatch: Record<string, any> = {};
    for (const [source, target, max] of [
      ['name', 'name', 120], ['code', 'code', 40], ['city', 'city', 80],
      ['address', 'address', 300], ['phone', 'phone', 40], ['email', 'email', 160],
    ] as const) {
      let value = text(branchInput[source], max);
      if (value !== undefined && value !== '' && source === 'code') value = value.toUpperCase();
      if (value !== undefined && value !== '') branchPatch[target] = value;
    }
    if (branch) {
      Object.assign(branch, branchPatch);
      if (!branch.isDefault) branch.isDefault = true;
      await branch.save();
    } else {
      branch = await this.branches.create({
        companyId: u.companyId,
        name: branchPatch.name || `${companyName} Main Hub`,
        code: (branchPatch.code || 'HUB-01').toUpperCase(),
        city: branchPatch.city || text(business.city, 80) || 'Hyderabad',
        address: branchPatch.address || text(business.address, 300) || 'Main Operational Center',
        phone: branchPatch.phone || text(business.contactPhone, 40) || '0000000000',
        email: branchPatch.email,
        isDefault: true,
        active: true,
        status: 'active',
      });
    }

    // ---- Quick-add vehicles ----
    let vehiclesCreated = 0;
    let vehiclesExisting = 0;
    const vehicleInputs = Array.isArray(payload.vehicles) ? payload.vehicles.slice(0, 25) : [];
    const seenRegs = new Set<string>();
    for (const input of vehicleInputs) {
      if (!input || typeof input !== 'object') continue;
      const registrationNumber = text(input.registrationNumber, 24)?.toUpperCase().replace(/\s+/g, ' ');
      if (!registrationNumber) continue;
      if (seenRegs.has(registrationNumber)) continue;
      seenRegs.add(registrationNumber);
      const assetClass = text(input.assetClass, 30) || 'car';
      if (!(KNOWN_ASSET_CLASSES as readonly string[]).includes(assetClass)) {
        throw new BadRequestException(`Unknown vehicle type '${assetClass}'`);
      }
      if (!enabledAssetClasses.includes(assetClass)) {
        throw new BadRequestException(`Vehicle type '${assetClass}' is not selected in your fleet setup`);
      }
      const existing = await this.vehicles.findOne({ companyId: u.companyId, registrationNumber }).lean();
      if (existing) {
        vehiclesExisting += 1;
        continue;
      }
      await this.quotas.assertCanAdd(u.companyId, 'vehicle');
      const seats = numberValue(input.seats, 'seats', { min: 1, max: 60 });
      const pricePerDay = numberValue(input.pricePerDay, 'pricePerDay', { min: 0 });
      await this.vehicles.create({
        companyId: u.companyId,
        branchId: branch._id,
        registrationNumber,
        assetClass,
        model: text(input.model, 100) || text(input.assetClassLabel, 100),
        make: text(input.make, 80),
        fuelType: text(input.fuelType, 30),
        seats,
        pricePerDay,
        categoryId: text(input.categoryId, 60),
        status: 'Available',
        ownership: 'owned',
        meterType: 'km',
        featureIds: [],
        images: [],
      } as any);
      vehiclesCreated += 1;
    }

    // ---- Starter rental packages ----
    let packagesCreated = 0;
    let packagesExisting = 0;
    const packageInputs = Array.isArray(payload.packages) ? payload.packages.slice(0, 20) : [];
    const existingPackages = await this.packages.find({ companyId: u.companyId }).select('name').lean();
    const existingPackageNames = new Set(existingPackages.map((row: any) => String(row.name || '').trim().toLowerCase()));
    for (const input of packageInputs) {
      if (!input || typeof input !== 'object') continue;
      const name = text(input.name, 120);
      if (!name) continue;
      if (existingPackageNames.has(name.toLowerCase())) {
        packagesExisting += 1;
        continue;
      }
      const vehicleCategory = text(input.vehicleCategory, 60) || 'Car';
      const assetClass = text(input.assetClass, 30) || 'car';
      const hours = numberValue(input.hours, 'package hours', { min: 0, max: 10000 }) ?? 8;
      const km = numberValue(input.km, 'package km', { min: 0, max: 1_000_000 }) ?? 200;
      const basePrice = numberValue(input.basePrice, 'package basePrice', { min: 0 }) ?? 0;
      const extraKmRate = numberValue(input.extraKmRate, 'package extraKmRate', { min: 0 }) ?? 0;
      const extraHourRate = numberValue(input.extraHourRate, 'package extraHourRate', { min: 0 }) ?? 0;
      const driverAllowance = numberValue(input.driverAllowance, 'driverAllowance', { min: 0 }) ?? 0;
      const driverPerDay = numberValue(input.driverPerDay, 'driverPerDay', { min: 0 }) ?? 0;
      await this.packages.create({
        companyId: u.companyId,
        branchId: branch._id,
        name,
        vehicleCategory,
        assetClass: (KNOWN_ASSET_CLASSES as readonly string[]).includes(assetClass) ? assetClass : 'car',
        tripType: text(input.tripType, 80),
        hours,
        km,
        basePrice,
        extraKmRate,
        extraHourRate,
        driverAllowance,
        driverPerDay,
        active: true,
      });
      existingPackageNames.add(name.toLowerCase());
      packagesCreated += 1;
    }

    // ---- Optional team invitations ----
    const teamInvites: Array<{ name: string; email: string; role: string; tempPassword?: string; inviteUrl?: string }> = [];
    const teamInputs = Array.isArray(payload.team) ? payload.team.slice(0, 10) : [];
    for (const input of teamInputs) {
      if (!input || typeof input !== 'object') continue;
      const name = text(input.name, 120);
      const email = text(input.email, 160)?.toLowerCase();
      if (!name || !email || !EMAIL_RE.test(email)) continue;
      const roleName = TEAM_ROLE_NAMES[String(input.role || '')] || String(input.role || '');
      const role: any = await this.roles.findOne({
        companyId: u.companyId,
        name: new RegExp(`^${roleName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'),
        status: { $ne: 'deleted' },
      }).lean();
      if (!role) throw new BadRequestException(`Team role '${roleName}' is not available in this workspace`);
      const exists = await this.users.findOne({ companyId: u.companyId, email }).lean();
      if (exists) continue;
      const created: any = await this.usersService.create(u, {
        name,
        email,
        phone: text(input.phone, 20) || '0000000000',
        roleIds: [String(role._id)],
        allBranches: true,
      } as any);
      teamInvites.push({
        name,
        email,
        role: role.name,
        tempPassword: created?.tempPassword,
        inviteUrl: created?.inviteUrl,
      });
    }

    // ---- Finish onboarding ----
    tenant.name = companyName;
    tenant.onboardingCompleted = true;
    tenant.onboardingCompletedAt = new Date();
    tenant.onboardingSkipped = false;
    tenant.onboardingStep = 20;
    tenant.onboardingDraft = {};
    tenant.onboardingChecklist = {
      ...(tenant.onboardingChecklist || {}),
      business: true,
      fleet: true,
      rentalModels: true,
      packages: true,
      pricing: true,
      team: teamInvites.length > 0,
    };
    await tenant.save();
    invalidateTenantCache(u.companyId);

    await this.auditLog
      .write({
        companyId: u.companyId,
        branchId: String(branch._id),
        actorId: u.sub,
        action: 'onboarding.completed',
        entity: 'Tenant',
        entityId: String(tenant._id),
        before: { onboardingCompleted: false },
        after: {
          onboardingCompleted: true,
          vehiclesCreated,
          packagesCreated,
          teamInvited: teamInvites.length,
          enabledAssetClasses,
          rentalModels: patch.rentalModels ?? existingSettings.rentalModels ?? [],
        },
      })
      .catch(() => undefined);

    return {
      success: true,
      state: await this.getState(u),
      summary: {
        branchId: String(branch._id),
        vehiclesCreated,
        vehiclesExisting,
        packagesCreated,
        packagesExisting,
        teamInvites,
        enabledAssetClasses,
        rentalModels: patch.rentalModels ?? existingSettings.rentalModels ?? [],
        settingsId: savedSettings?._id ? String(savedSettings._id) : undefined,
      },
    };
  }
}
