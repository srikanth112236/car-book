import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CompanySettings, CompanySettingsDocument } from './schemas/company-settings.schema';
import { Branch, BranchDocument } from './schemas/branch.schema';
import { DEFAULT_FLAGS, FeatureFlag, FeatureFlagDocument } from './schemas/feature-flag.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { AuditLogService } from '../common/audit/audit-log.service';

/** Phase 5 harden: only http(s) URLs, reject javascript:/data: schemes. */
function assertSafeHttpUrl(value: string, field: string): void {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new ForbiddenException(`Invalid URL for '${field}'`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new ForbiddenException(`URL for '${field}' must use http(s)`);
  }
}

@Injectable()
export class SettingsService {  constructor(
    @InjectModel(CompanySettings.name) private settings: Model<CompanySettingsDocument>,
    @InjectModel(Branch.name) private branches: Model<BranchDocument>,
    @InjectModel(FeatureFlag.name) private flags: Model<FeatureFlagDocument>,
    @InjectModel(Tenant.name) private tenants: Model<TenantDocument>,
    @InjectModel(User.name) private users: Model<UserDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    private auditLog: AuditLogService,
  ) {}

  // ---- Company settings (upsert single doc per company) ----
  getSettings(companyId: string) {
    return this.settings.findOne({ companyId }).lean();
  }

  async updateSettings(companyId: string, patch: Record<string, any>) {
    const allowed = [
      'companyName', 'logoUrl', 'address', 'contactEmail', 'contactPhone',
      'taxId', 'taxRate', 'currency', 'timezone', 'bookingRules',
      'cancellationPolicy', 'rewardRules', 'referralRules',
      'paymentSettings', 'notificationSettings', 'integrations',
      'leadScoringRules',
    ];
    const safe: Record<string, any> = {};
    for (const k of allowed) if (patch[k] !== undefined) safe[k] = patch[k];
    // Phase 5 harden: currency enum, taxRate 0–28, URL validation.
    if (safe.currency !== undefined && !['INR', 'USD'].includes(safe.currency)) {
      throw new ForbiddenException(`Currency '${safe.currency}' not allowed (INR/USD only)`);
    }
    if (safe.taxRate !== undefined) {
      const t = Number(safe.taxRate);
      if (!Number.isFinite(t) || t < 0 || t > 28) {
        throw new ForbiddenException('taxRate must be between 0 and 28');
      }
      safe.taxRate = t;
    }
    for (const urlKey of ['logoUrl'] as const) {
      if (safe[urlKey] !== undefined && safe[urlKey] !== '' && safe[urlKey] !== null) {
        assertSafeHttpUrl(String(safe[urlKey]), urlKey);
        safe[urlKey] = String(safe[urlKey]);
      }
    }
    const integrations = safe.integrations as Record<string, any> | undefined;
    if (integrations?.googleReviewUrl) {
      assertSafeHttpUrl(String(integrations.googleReviewUrl), 'integrations.googleReviewUrl');
    }
    return this.settings.findOneAndUpdate(
      { companyId },
      { $set: safe },
      { upsert: true, new: true },
    );
  }

  // ---- Branches (require multiBranch flag & SaaS location limits) ----
  async createBranch(companyId: string, dto: any) {
    const tenant = await this.tenants.findOne({ companyId }).lean();
    if (tenant) {
      const existingBranchCount = await this.branches.countDocuments({ companyId });
      if (tenant.locationAccessMode === 'single' && existingBranchCount >= 1) {
        throw new ForbiddenException(
          'Your Single-Location plan allows only 1 location. Upgrade your SaaS plan to Multi-Location to add more branches.',
        );
      }
      if (tenant.locationAccessMode === 'multi' && tenant.locationLimit > 0 && existingBranchCount >= tenant.locationLimit) {
        throw new ForbiddenException(
          `Your SaaS plan allows a maximum of ${tenant.locationLimit} locations. Upgrade your plan to expand.`,
        );
      }
    }

    const assignedStaffIds = Array.isArray(dto.assignedStaffIds) ? dto.assignedStaffIds : [];
    const allowSettingsAccess = dto.allowSettingsAccess !== undefined ? Boolean(dto.allowSettingsAccess) : true;

    const branch = await this.branches.create({
      companyId,
      ...dto,
      assignedStaffIds,
      allowSettingsAccess,
      active: dto.active !== undefined ? Boolean(dto.active) : true,
    });

    if (assignedStaffIds.length > 0) {
      await this.users.updateMany(
        { _id: { $in: assignedStaffIds }, companyId },
        { $addToSet: { branchIds: String(branch._id) } },
      );
    }

    return branch;
  }

  async listBranches(companyId: string) {
    let list = await this.branches.find({ companyId }).sort({ isDefault: -1, createdAt: 1 }).lean();
    if (list.length === 0 && companyId) {
      const tenant = await this.tenants.findOne({ companyId }).lean();
      const defaultName = tenant?.name ? `${tenant.name} Main Hub` : 'Hyderabad Main Hub';
      const created = await this.branches.create({
        companyId,
        name: defaultName,
        code: 'HYD-01',
        city: tenant?.name || 'Hyderabad',
        address: 'Hitec City Main Hub',
        phone: tenant?.adminEmail || '+91 98765 43210',
        isDefault: true,
        allowSettingsAccess: true,
        active: true,
      });
      list = [created.toObject() as any];
    }
    return list;
  }

  async updateBranch(companyId: string, id: string, dto: any, actorId?: string) {
    const before: any = await this.branches.findOne({ _id: id, companyId }).lean();
    if (!before) throw new NotFoundException('Branch not found');

    const patch: any = {};
    if (dto.name !== undefined) patch.name = dto.name;
    if (dto.code !== undefined) patch.code = dto.code;
    if (dto.city !== undefined) patch.city = dto.city;
    if (dto.address !== undefined) patch.address = dto.address;
    if (dto.phone !== undefined) patch.phone = dto.phone;
    if (dto.email !== undefined) patch.email = dto.email;
    if (dto.active !== undefined) patch.active = Boolean(dto.active);
    if (dto.status !== undefined) patch.status = dto.status;
    if (dto.assignedStaffIds !== undefined) {
      patch.assignedStaffIds = Array.isArray(dto.assignedStaffIds) ? dto.assignedStaffIds : [];
    }
    if (dto.allowSettingsAccess !== undefined) {
      patch.allowSettingsAccess = Boolean(dto.allowSettingsAccess);
    }

    const updated = await this.branches.findOneAndUpdate(
      { _id: id, companyId },
      { $set: patch },
      { new: true },
    );

    if (patch.assignedStaffIds !== undefined) {
      // Bi-directional sync: pull removed staff, add newly assigned staff
      await this.users.updateMany(
        { companyId, _id: { $nin: patch.assignedStaffIds }, branchIds: id },
        { $pull: { branchIds: id } },
      );
      await this.users.updateMany(
        { companyId, _id: { $in: patch.assignedStaffIds } },
        { $addToSet: { branchIds: id } },
      );
    }
    await this.auditLog.write({ companyId, actorId, action: 'branch.updated', entity: 'branch', entityId: id, before, after: updated?.toObject() });

    return updated;
  }

  async deleteBranch(companyId: string, id: string, actorId?: string) {
    const branch: any = await this.branches.findOne({ _id: id, companyId }).lean();
    if (!branch) {
      const { NotFoundException } = await import('@nestjs/common');
      throw new NotFoundException('Branch not found');
    }
    if (branch.isDefault) {
      throw new ForbiddenException('The primary default location branch cannot be deleted.');
    }
    const [bookingRefs, userRefs] = await Promise.all([
      this.bookings.countDocuments({ companyId, branchId: id }),
      this.users.countDocuments({ companyId, branchIds: id }),
    ]);
    if (bookingRefs > 0 || userRefs > 0) {
      throw new BadRequestException(
        `Cannot delete branch: referenced by ${bookingRefs} booking(s) and ${userRefs} user(s)`,
      );
    }
    // Soft-delete + pull branchIds cleanup
    await this.branches.updateOne({ _id: id, companyId }, { $set: { status: 'deleted', active: false } });
    await this.users.updateMany({ companyId }, { $pull: { branchIds: id } });
    await this.auditLog.write({ companyId, actorId, action: 'branch.deleted', entity: 'branch', entityId: id, before: branch, after: { status: 'deleted' } });
    return { success: true, message: 'Branch deleted successfully' };
  }

  // ---- Feature flags (developer-controlled; only features.manage) ----
  async getFlags(companyId: string): Promise<Record<string, boolean>> {
    const rows = await this.flags.find({ companyId }).lean();
    const out = { ...DEFAULT_FLAGS };
    for (const r of rows) out[r.key] = r.enabled;
    return out;
  }

  async isEnabled(companyId: string, key: string): Promise<boolean> {
    const row = await this.flags.findOne({ companyId, key }).lean();
    if (row) return row.enabled;
    return DEFAULT_FLAGS[key] ?? false;
  }

  async requireFlag(companyId: string, key: string) {
    const on = await this.isEnabled(companyId, key);
    if (!on) {
      const { ForbiddenException } = await import('@nestjs/common');
      throw new ForbiddenException(`Feature '${key}' is disabled`);
    }
  }

  async setFlag(companyId: string, key: string, enabled: boolean, updatedBy?: string, reason?: string) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_FLAGS, key)) {
      throw new BadRequestException(`Unknown feature flag: '${key}'`);
    }
    return this.flags.findOneAndUpdate(
      { companyId, key },
      { $set: { enabled, updatedBy, reason } },
      { upsert: true, new: true },
    );
  }
}
