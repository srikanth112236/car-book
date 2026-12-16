import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CompanySettings, CompanySettingsDocument } from './schemas/company-settings.schema';
import { Branch, BranchDocument } from './schemas/branch.schema';
import { BranchTransferRequest, BranchTransferRequestDocument } from './schemas/branch-transfer-request.schema';
import { DEFAULT_FLAGS, FeatureFlag, FeatureFlagDocument } from './schemas/feature-flag.schema';
import { Tenant, TenantDocument } from '../tenants/schemas/tenant.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Booking, BookingDocument } from '../bookings/schemas/booking.schema';
import { Quote, QuoteDocument } from '../bookings/schemas/quote.schema';
import { Payment, PaymentDocument } from '../finance/schemas/payment.schema';
import { Invoice, InvoiceDocument } from '../finance/schemas/invoice.schema';
import { Customer, CustomerDocument } from '../crm/schemas/customer.schema';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { Driver, DriverDocument } from '../fleet/schemas/driver.schema';
import { CustomerSubscription, CustomerSubscriptionDocument } from '../subscriptions/schemas/customer-subscription.schema';
import { AuditLogService } from '../common/audit/audit-log.service';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { BranchConfigService } from './branch-config.service';
import { CounterService } from '../common/utils/counter.service';
import { normalizeAssetClass, normalizeRentalModel, type AssetClassCode, type RentalModelCode } from '../catalog/taxonomy';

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
    @InjectModel(BranchTransferRequest.name) private transferRequests: Model<BranchTransferRequestDocument>,
    @InjectModel(FeatureFlag.name) private flags: Model<FeatureFlagDocument>,
    @InjectModel(Tenant.name) private tenants: Model<TenantDocument>,
    @InjectModel(User.name) private users: Model<UserDocument>,
    @InjectModel(Booking.name) private bookings: Model<BookingDocument>,
    @InjectModel(Quote.name) private quotes: Model<QuoteDocument>,
    @InjectModel(Payment.name) private payments: Model<PaymentDocument>,
    @InjectModel(Invoice.name) private invoices: Model<InvoiceDocument>,
    @InjectModel(Customer.name) private customers: Model<CustomerDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    @InjectModel(Driver.name) private drivers: Model<DriverDocument>,
    @InjectModel(CustomerSubscription.name) private subscriptions: Model<CustomerSubscriptionDocument>,
    private auditLog: AuditLogService,
    private branchConfig: BranchConfigService,
    private counters: CounterService,
  ) {}

  /** Branch staff may only use Settings when their branch allows it. */
  async assertSettingsAccess(user: AuthUser) {
    if (user.allBranches || user.isTenantAdmin || user.isPlatformSuperAdmin) return;
    const activeBranchId = (user as any).activeBranchId;
    if (activeBranchId && activeBranchId !== 'all') {
      const allowed = await this.branches.exists({
        _id: activeBranchId,
        companyId: user.companyId,
        allowSettingsAccess: true,
        status: { $ne: 'deleted' },
      });
      if (!allowed) throw new ForbiddenException('Settings access is disabled for this branch');
      return;
    }
    const allowedCount = await this.branches.countDocuments({
      companyId: user.companyId,
      _id: { $in: (user.branchIds ?? []) as any },
      allowSettingsAccess: true,
      status: { $ne: 'deleted' },
    });
    if (!allowedCount) throw new ForbiddenException('Settings access is disabled for your branch');
  }

  // ---- Company settings (upsert single doc per company) ----
  getSettings(companyId: string) {
    return this.settings.findOne({ companyId }).lean();
  }

  async updateSettings(companyId: string, patch: Record<string, any>) {
    const allowed = [
      'companyName', 'logoUrl', 'website', 'address', 'city', 'state', 'pincode', 'contactEmail', 'contactPhone',
      'taxId', 'taxRate', 'currency', 'displayCurrency', 'locale', 'timezone', 'bookingRules',
      'doorstepFee',
      'cancellationPolicy', 'rewardRules', 'referralRules',
      'paymentSettings', 'notificationSettings', 'approvals', 'integrations',
      'leadScoringRules', 'gstin', 'stateCode', 'gstEnabled',
      'enabledAssetClasses', 'rentalModels',
    ];
    const safe: Record<string, any> = {};
    for (const k of allowed) if (patch[k] !== undefined) safe[k] = patch[k];
    if (safe.enabledAssetClasses !== undefined) {
      const list = Array.isArray(safe.enabledAssetClasses) ? safe.enabledAssetClasses : [];
      safe.enabledAssetClasses = Array.from(
        new Set(
          list
            .map((code: any) => normalizeAssetClass(code))
            .filter((code: AssetClassCode | undefined): code is AssetClassCode => Boolean(code)),
        ),
      );
    }
    // Phase 5 harden: currency enum, taxRate 0-28, URL validation.
    if (safe.currency !== undefined && !['INR', 'USD'].includes(safe.currency)) {
      throw new ForbiddenException(`Currency '${safe.currency}' not allowed (INR/USD only)`);
    }
    if (
      safe.displayCurrency !== undefined &&
      !['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'].includes(
        String(safe.displayCurrency || '').toUpperCase(),
      )
    ) {
      throw new BadRequestException(
        `displayCurrency '${safe.displayCurrency}' not allowed`,
      );
    }
    if (safe.displayCurrency !== undefined) {
      safe.displayCurrency = String(safe.displayCurrency || '').toUpperCase();
    }
    if (safe.locale !== undefined && !['en-IN', 'en-US', 'en-GB', 'hi-IN'].includes(safe.locale)) {
      throw new BadRequestException(`Locale '${safe.locale}' not allowed (en-IN/en-US/en-GB/hi-IN)`);
    }
    if (safe.taxRate !== undefined) {
      const t = Number(safe.taxRate);
      if (!Number.isFinite(t) || t < 0 || t > 28) {
        throw new ForbiddenException('taxRate must be between 0 and 28');
      }
      safe.taxRate = t;
    }
    if (safe.doorstepFee !== undefined) {
      const fee = Number(safe.doorstepFee);
      if (!Number.isFinite(fee) || fee < 0 || fee > 5000) {
        throw new ForbiddenException('doorstepFee must be between 0 and 5000');
      }
      safe.doorstepFee = fee;
    }
    if (safe.gstin !== undefined && safe.gstin !== '' && safe.gstin !== null) {
      const g = String(safe.gstin).trim().toUpperCase();
      if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) {
        throw new ForbiddenException('gstin must be a valid 15-character GSTIN');
      }
      safe.gstin = g;
    }
    if (safe.stateCode !== undefined && safe.stateCode !== '' && safe.stateCode !== null) {
      const s = String(safe.stateCode).trim();
      if (!/^[0-9]{2}$/.test(s)) throw new ForbiddenException('stateCode must be a 2-digit GST state code');
      safe.stateCode = s;
    }
    if (safe.rentalModels !== undefined) {
      const list = Array.isArray(safe.rentalModels) ? safe.rentalModels : [];
      safe.rentalModels = Array.from(
        new Set(
          list
            .map((code: any) => normalizeRentalModel(code))
            .filter((code: RentalModelCode | undefined): code is RentalModelCode => Boolean(code)),
        ),
      );
    }
    if (safe.pincode !== undefined && safe.pincode !== '' && safe.pincode !== null) {
      const pin = String(safe.pincode).trim();
      if (!/^\d{6}$/.test(pin)) throw new BadRequestException('pincode must be a 6-digit PIN code');
      safe.pincode = pin;
    }
    for (const urlKey of ['logoUrl', 'website'] as const) {
      if (safe[urlKey] !== undefined && safe[urlKey] !== '' && safe[urlKey] !== null) {
        assertSafeHttpUrl(String(safe[urlKey]), urlKey);
        safe[urlKey] = String(safe[urlKey]);
      }
    }
    const integrations = safe.integrations as Record<string, any> | undefined;
    if (integrations?.googleReviewUrl) {
      assertSafeHttpUrl(String(integrations.googleReviewUrl), 'integrations.googleReviewUrl');
    }
    const updated = await this.settings.findOneAndUpdate(
      { companyId },
      { $set: safe },
      { upsert: true, new: true },
    );
    this.branchConfig.invalidate(companyId);
    return updated;
  }

  // ---- Branches (require multiBranch flag & SaaS location limits) ----
  async createBranch(companyId: string, dto: any) {
    const tenant = await this.tenants.findOne({ companyId }).lean();
    if (tenant) {
      // Soft-deleted branches must not consume plan locations. Otherwise every
      // temporary/test branch permanently reduces the tenant's usable quota.
      const existingBranchCount = await this.branches.countDocuments({ companyId, status: { $ne: 'deleted' } });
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
    const timezone = dto.timezone ? String(dto.timezone) : 'Asia/Kolkata';
    if (!/^[A-Za-z_]+\/[A-Za-z_]+$/.test(timezone)) {
      throw new BadRequestException('timezone must be a valid IANA timezone such as Asia/Kolkata');
    }
    if (dto.parentBranchId) {
      const parent = await this.branches.findOne({ _id: dto.parentBranchId, companyId, status: { $ne: 'deleted' } }).lean();
      if (!parent) throw new BadRequestException('parentBranchId must belong to this company');
    }
    const invoicePrefix = dto.invoicePrefix ? String(dto.invoicePrefix).trim().toUpperCase() : undefined;
    if (invoicePrefix) {
      const exists = await this.branches.exists({ companyId, invoicePrefix, status: { $ne: 'deleted' } });
      if (exists) throw new BadRequestException(`invoicePrefix '${invoicePrefix}' is already used by another branch`);
    }

    const branch = await this.branches.create({
      companyId,
      ...dto,
      assignedStaffIds,
      allowSettingsAccess,
      timezone,
      invoicePrefix,
      parentBranchId: dto.parentBranchId || undefined,
      active: dto.active !== undefined ? Boolean(dto.active) : true,
    });

    if (assignedStaffIds.length > 0) {
      await this.users.updateMany(
        { _id: { $in: assignedStaffIds }, companyId, role: { $ne: 'CUSTOMER' } },
        {
          $addToSet: { branchIds: String(branch._id) },
          $set: { allBranches: false },
        },
      );
    }
    await this.auditLog.write({
      companyId,
      action: 'branch.created',
      entity: 'branch',
      entityId: String(branch._id),
      after: branch.toObject ? branch.toObject() : branch,
    });

    this.branchConfig.invalidate(companyId);
    return branch;
  }

  getBranchConfig(companyId: string, branchId: string) {
    return this.branchConfig.getAdmin(companyId, branchId);
  }

  updateBranchConfig(companyId: string, branchId: string, patch: Record<string, any>, actorId?: string) {
    return this.branchConfig.update(companyId, branchId, patch, actorId);
  }

  copyBranchConfig(companyId: string, targetBranchId: string, sourceBranchId: string, actorId?: string) {
    return this.branchConfig.copy(companyId, targetBranchId, sourceBranchId, actorId);
  }

  async listBranches(companyId: string, user?: AuthUser) {    const filter: any = { companyId, status: { $ne: 'deleted' } };
    if (user && !user.allBranches) {
      filter._id = { $in: user.branchIds || [] };
    }
    let list = await this.branches
      .find(filter)
      .sort({ isDefault: -1, createdAt: 1 })
      .lean();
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
    if (dto.timezone !== undefined) {
      const timezone = String(dto.timezone);
      if (!/^[A-Za-z_]+\/[A-Za-z_]+$/.test(timezone)) {
        throw new BadRequestException('timezone must be a valid IANA timezone such as Asia/Kolkata');
      }
      patch.timezone = timezone;
    }
    if (dto.invoicePrefix !== undefined) {
      const invoicePrefix = dto.invoicePrefix ? String(dto.invoicePrefix).trim().toUpperCase() : null;
      if (invoicePrefix) {
        const exists = await this.branches.exists({
          companyId,
          invoicePrefix,
          _id: { $ne: id },
          status: { $ne: 'deleted' },
        });
        if (exists) throw new BadRequestException(`invoicePrefix '${invoicePrefix}' is already used by another branch`);
      }
      patch.invoicePrefix = invoicePrefix;
    }
    if (dto.parentBranchId !== undefined) {
      const parentBranchId = dto.parentBranchId || null;
      if (parentBranchId) {
        if (String(parentBranchId) === String(id)) {
          throw new BadRequestException('A branch cannot be its own parent');
        }
        let cursor = String(parentBranchId);
        for (let depth = 0; depth < 25 && cursor; depth += 1) {
          if (cursor === String(id)) {
            throw new BadRequestException('Branch hierarchy cannot contain a cycle');
          }
          const parent: any = await this.branches.findOne({ _id: cursor, companyId }).select('parentBranchId').lean();
          if (!parent) {
            if (depth === 0) throw new BadRequestException('parentBranchId must belong to this company');
            break;
          }
          cursor = parent.parentBranchId ? String(parent.parentBranchId) : '';
        }
      }
      patch.parentBranchId = parentBranchId;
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
        { companyId, _id: { $in: patch.assignedStaffIds }, role: { $ne: 'CUSTOMER' } },
        { $addToSet: { branchIds: id }, $set: { allBranches: false } },
      );
      if (patch.assignedStaffIds.length === 0) {
        // Keep the two sides consistent when all staff are detached.
        await this.users.updateMany({ companyId, branchIds: id }, { $pull: { branchIds: id } });
      }
    }
    await this.auditLog.write({ companyId, actorId, action: 'branch.updated', entity: 'branch', entityId: id, before, after: updated?.toObject() });

    this.branchConfig.invalidate(companyId);
    return updated;
  }

  private readonly transferEntityKeys = [
    'bookings', 'customers', 'vehicles', 'drivers', 'invoices', 'payments', 'quotes', 'subscriptions',
  ];

  private transferModels(): Record<string, Model<any>> {
    return {
      bookings: this.bookings,
      customers: this.customers,
      vehicles: this.vehicles,
      drivers: this.drivers,
      invoices: this.invoices,
      payments: this.payments,
      quotes: this.quotes,
      subscriptions: this.subscriptions,
    };
  }

  private assertTransferVisible(user: AuthUser, sourceBranchId: string, targetBranchId: string) {
    if (user.allBranches || user.isTenantAdmin || user.isPlatformSuperAdmin) return;
    const ids = new Set((user.branchIds ?? []).map(String));
    if (!ids.has(String(sourceBranchId)) && !ids.has(String(targetBranchId))) {
      throw new ForbiddenException('You do not have access to either branch in this transfer');
    }
  }

  private assertTransferExecutable(user: AuthUser, sourceBranchId: string, targetBranchId: string) {
    if (user.allBranches || user.isTenantAdmin || user.isPlatformSuperAdmin) return;
    const ids = new Set((user.branchIds ?? []).map(String));
    if (!ids.has(String(sourceBranchId)) || !ids.has(String(targetBranchId))) {
      throw new ForbiddenException('You need access to both the source and target branch to approve this transfer');
    }
  }

  private async loadTransferBranches(companyId: string, sourceBranchId: string, targetBranchId: string) {
    const source: any = await this.branches.findOne({ _id: sourceBranchId, companyId, status: { $ne: 'deleted' } }).lean();
    const target: any = await this.branches.findOne({ _id: targetBranchId, companyId, status: { $ne: 'deleted' } }).lean();
    if (!source) throw new NotFoundException('Source branch not found');
    if (!target) throw new NotFoundException('Target branch not found');
    if (String(source._id) === String(target._id)) {
      throw new BadRequestException('Source and target branch must be different');
    }
    if (target.active === false || target.status === 'inactive') {
      throw new BadRequestException('Target branch must be active');
    }
    return { source, target };
  }

  private async transferCounts(
    companyId: string,
    sourceBranchId: string,
    entities: string[],
    moveStaff: boolean,
  ) {
    const counts: Record<string, number> = {};
    const models = this.transferModels();
    for (const key of entities) {
      const model = models[key];
      if (!model) continue;
      const filter: any = key === 'drivers'
        ? { companyId, $or: [{ branchId: sourceBranchId }, { branchIds: sourceBranchId }] }
        : { companyId, branchId: sourceBranchId };
      counts[key] = await model.countDocuments(filter);
    }
    if (moveStaff) {
      counts.staff = await this.users.countDocuments({
        companyId,
        role: { $ne: 'CUSTOMER' },
        branchIds: sourceBranchId,
      });
    }
    return counts;
  }

  private async executeTransfer(
    user: AuthUser,
    sourceBranchId: string,
    targetBranchId: string,
    entities: string[],
    moveStaff: boolean,
  ) {
    const companyId = user.companyId;
    const counts = await this.transferCounts(companyId, sourceBranchId, entities, moveStaff);
    const models = this.transferModels();
    for (const key of entities) {
      const model = models[key];
      if (!model) continue;
      if (key === 'drivers') {
        await model.updateMany(
          { companyId, $or: [{ branchId: sourceBranchId }, { branchIds: sourceBranchId }] },
          { $set: { branchId: targetBranchId, branchIds: [targetBranchId] } },
        );
      } else {
        await model.updateMany(
          { companyId, branchId: sourceBranchId },
          { $set: { branchId: targetBranchId } },
        );
      }
    }

    if (moveStaff) {
      const staffToMove: any[] = await this.users
        .find({ companyId, role: { $ne: 'CUSTOMER' }, branchIds: sourceBranchId })
        .select('_id')
        .lean();
      const ids = staffToMove.map((row) => row._id);
      if (ids.length) {
        await this.users.updateMany(
          { _id: { $in: ids } },
          { $pull: { branchIds: sourceBranchId } },
        );
        await this.users.updateMany(
          { _id: { $in: ids } },
          { $addToSet: { branchIds: targetBranchId }, $set: { allBranches: false } },
        );
      }
      await this.users.updateMany(
        { companyId, activeBranchId: sourceBranchId },
        { $set: { activeBranchId: targetBranchId } },
      );
    }

    await this.auditLog.write({
      companyId,
      actorId: user.sub,
      action: 'branch.records_transferred',
      entity: 'branch',
      entityId: sourceBranchId,
      before: { sourceBranchId },
      after: { targetBranchId, counts },
    });
    return counts;
  }

  private async decorateTransferRequests(companyId: string, rows: any[]) {
    const ids = [...new Set(rows.flatMap((row) => [String(row.sourceBranchId), String(row.targetBranchId)]))];
    const branches: any[] = ids.length
      ? await this.branches.find({ companyId, _id: { $in: ids } }).select('name code city').lean()
      : [];
    const byId = new Map(branches.map((branch) => [String(branch._id), branch]));
    return rows.map((row) => ({
      ...row,
      sourceBranch: byId.get(String(row.sourceBranchId)) ?? null,
      targetBranch: byId.get(String(row.targetBranchId)) ?? null,
    }));
  }

  private async findTransferRequest(companyId: string, id: string) {
    if (!/^[a-f0-9]{24}$/i.test(String(id))) throw new NotFoundException('Transfer request not found');
    const request: any = await this.transferRequests.findOne({ _id: id, companyId });
    if (!request) throw new NotFoundException('Transfer request not found');
    return request;
  }

  /**
   * Controlled branch transfer workflow. Dry-run returns counts; a real
   * request creates a Pending approval request. Approval executes the move;
   * rejection/cancellation never touches records. Branch fences are checked
   * again at request, approve and execute time.
   */
  async transferBranchRecords(
    user: AuthUser,
    sourceBranchId: string,
    dto: {
      targetBranchId: string;
      entities?: string[];
      moveStaff?: boolean;
      dryRun?: boolean;
    },
  ) {
    const companyId = user.companyId;
    const targetBranchId = String(dto?.targetBranchId || '');
    const { source, target } = await this.loadTransferBranches(companyId, sourceBranchId, targetBranchId);
    this.assertTransferExecutable(user, String(source._id), String(target._id));

    const requested = Array.isArray(dto?.entities) && dto.entities.length
      ? dto.entities.filter((key) => this.transferEntityKeys.includes(key))
      : this.transferEntityKeys;
    const moveStaff = Boolean(dto?.moveStaff);
    const counts = await this.transferCounts(companyId, sourceBranchId, requested, moveStaff);

    if (dto?.dryRun) {
      return { success: true, dryRun: true, sourceBranchId, targetBranchId, counts };
    }

    const requestNumber = await this.counters.next(`branchTransfer:${companyId}`, 'TRF-', 6);
    const request = await this.transferRequests.create({
      companyId,
      requestNumber,
      sourceBranchId,
      targetBranchId,
      entities: requested,
      moveStaff,
      counts,
      status: 'Pending',
      requestedBy: user.sub,
      requestedByName: user.name || user.email,
      requestedAt: new Date(),
    });

    await this.auditLog.write({
      companyId,
      actorId: user.sub,
      action: 'branch.transfer_requested',
      entity: 'branchTransferRequest',
      entityId: String(request._id),
      after: { requestNumber, sourceBranchId, targetBranchId, entities: requested, moveStaff, counts },
    });

    return {
      success: true,
      dryRun: false,
      approvalRequired: true,
      sourceBranchId,
      targetBranchId,
      counts,
      request: request.toObject ? request.toObject() : request,
      message: 'Transfer request submitted for approval',
    };
  }

  async listTransferRequests(user: AuthUser, status?: string) {
    const filter: any = { companyId: user.companyId };
    if (status && ['Pending', 'Approved', 'Rejected', 'Cancelled', 'Completed', 'Failed'].includes(status)) {
      filter.status = status;
    }
    if (!user.allBranches && !user.isTenantAdmin && !user.isPlatformSuperAdmin) {
      const branchIds = user.branchIds ?? [];
      filter.$or = [
        { sourceBranchId: { $in: branchIds } },
        { targetBranchId: { $in: branchIds } },
      ];
    }
    const rows: any[] = await this.transferRequests.find(filter).sort({ requestedAt: -1 }).limit(100).lean();
    return this.decorateTransferRequests(user.companyId, rows);
  }

  async getTransferRequest(user: AuthUser, id: string) {
    const request = await this.findTransferRequest(user.companyId, id);
    this.assertTransferVisible(user, request.sourceBranchId, request.targetBranchId);
    const [decorated] = await this.decorateTransferRequests(user.companyId, [request.toObject()]);
    return decorated;
  }

  async approveTransferRequest(user: AuthUser, id: string) {
    const request: any = await this.findTransferRequest(user.companyId, id);
    if (request.status !== 'Pending') {
      throw new BadRequestException(`Transfer request is ${request.status}, only Pending requests can be approved`);
    }
    if (request.requestedBy === user.sub && !user.isTenantAdmin && !user.isPlatformSuperAdmin) {
      throw new ForbiddenException('A second approver is required for this transfer request');
    }
    this.assertTransferExecutable(user, request.sourceBranchId, request.targetBranchId);
    const { source, target } = await this.loadTransferBranches(
      user.companyId,
      request.sourceBranchId,
      request.targetBranchId,
    );

    const approved = await this.transferRequests.findOneAndUpdate(
      { _id: request._id, companyId: user.companyId, status: 'Pending' },
      {
        $set: {
          status: 'Approved',
          decidedBy: user.sub,
          decidedByName: user.name || user.email,
          decidedAt: new Date(),
          selfApproved: request.requestedBy === user.sub,
        },
      },
      { new: true },
    );
    if (!approved) throw new BadRequestException('Transfer request is no longer pending');

    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'branch.transfer_approved',
      entity: 'branchTransferRequest',
      entityId: String(approved._id),
      after: {
        requestNumber: approved.requestNumber,
        sourceBranchId: String(source._id),
        targetBranchId: String(target._id),
        selfApproved: Boolean(approved.selfApproved),
      },
    });

    try {
      const countsAtExecution = await this.executeTransfer(
        user,
        String(source._id),
        String(target._id),
        approved.entities ?? [],
        Boolean(approved.moveStaff),
      );
      approved.status = 'Completed';
      approved.countsAtExecution = countsAtExecution;
      approved.executedAt = new Date();
      await approved.save();

      await this.auditLog.write({
        companyId: user.companyId,
        actorId: user.sub,
        action: 'branch.transfer_completed',
        entity: 'branchTransferRequest',
        entityId: String(approved._id),
        after: { requestNumber: approved.requestNumber, countsAtExecution },
      });
      return approved.toObject();
    } catch (error: any) {
      approved.status = 'Failed';
      approved.executionError = String(error?.message || error).slice(0, 500);
      await approved.save();
      await this.auditLog.write({
        companyId: user.companyId,
        actorId: user.sub,
        action: 'branch.transfer_failed',
        entity: 'branchTransferRequest',
        entityId: String(approved._id),
        after: { requestNumber: approved.requestNumber, error: approved.executionError },
      });
      throw new BadRequestException(`Transfer execution failed: ${approved.executionError}`);
    }
  }

  async rejectTransferRequest(user: AuthUser, id: string, reason?: string) {
    const request: any = await this.findTransferRequest(user.companyId, id);
    if (request.status !== 'Pending') {
      throw new BadRequestException(`Transfer request is ${request.status}, only Pending requests can be rejected`);
    }
    this.assertTransferVisible(user, request.sourceBranchId, request.targetBranchId);
    const rejected = await this.transferRequests.findOneAndUpdate(
      { _id: request._id, companyId: user.companyId, status: 'Pending' },
      {
        $set: {
          status: 'Rejected',
          decidedBy: user.sub,
          decidedByName: user.name || user.email,
          decidedAt: new Date(),
          rejectionReason: String(reason || 'Rejected').slice(0, 500),
        },
      },
      { new: true },
    );
    if (!rejected) throw new BadRequestException('Transfer request is no longer pending');

    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'branch.transfer_rejected',
      entity: 'branchTransferRequest',
      entityId: String(rejected._id),
      after: { requestNumber: rejected.requestNumber, rejectionReason: rejected.rejectionReason },
    });
    return rejected.toObject();
  }

  async cancelTransferRequest(user: AuthUser, id: string) {
    const request: any = await this.findTransferRequest(user.companyId, id);
    if (request.status !== 'Pending') {
      throw new BadRequestException(`Transfer request is ${request.status}, only Pending requests can be cancelled`);
    }
    this.assertTransferVisible(user, request.sourceBranchId, request.targetBranchId);
    if (request.requestedBy !== user.sub && !user.isTenantAdmin && !user.isPlatformSuperAdmin) {
      throw new ForbiddenException('Only the requester or a tenant admin can cancel this request');
    }
    const cancelled = await this.transferRequests.findOneAndUpdate(
      { _id: request._id, companyId: user.companyId, status: 'Pending' },
      {
        $set: {
          status: 'Cancelled',
          cancelledBy: user.sub,
          cancelledAt: new Date(),
        },
      },
      { new: true },
    );
    if (!cancelled) throw new BadRequestException('Transfer request is no longer pending');

    await this.auditLog.write({
      companyId: user.companyId,
      actorId: user.sub,
      action: 'branch.transfer_cancelled',
      entity: 'branchTransferRequest',
      entityId: String(cancelled._id),
      after: { requestNumber: cancelled.requestNumber },
    });
    return cancelled.toObject();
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
    const dependentCollections = [
      'bookings', 'leads', 'customers', 'quotes', 'vehicles', 'drivers',
      'payments', 'invoices', 'expenses', 'customersubscriptions', 'campaigns',
      'followups', 'rides', 'rewardtxns', 'referrals',
    ];
    const counts = await Promise.all(
      dependentCollections.map((name) =>
        this.branches.db.collection(name).countDocuments({
          companyId,
          status: { $ne: 'deleted' },
          $or: [{ branchId: id }, { branchIds: id }],
        }),
      ),
    );
    const refs = Object.fromEntries(dependentCollections.map((name, i) => [name, counts[i]]));
    const referenced = Object.entries(refs).filter(([, count]) => count > 0);
    const userRefs = await this.users.countDocuments({ companyId, branchIds: id });
    if (referenced.length > 0 || userRefs > 0) {
      const detail = referenced.map(([name, count]) => `${count} ${name}`).join(', ');
      throw new BadRequestException(
        `Cannot delete branch: referenced by ${detail || 'records'}${userRefs ? `, ${userRefs} user(s)` : ''}. Reassign or archive those records first.`,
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
