import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Expense, ExpenseDocument } from './schemas/expense.schema';
import { CreateExpenseDto, UpdateExpenseDto } from './dto/expense.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { Vehicle, VehicleDocument } from '../fleet/schemas/vehicle.schema';
import { applyBranchFence, assertBranchAccess, assertResourceBranch, mergeOrFilter } from '../common/utils/scope.util';
import { CounterService } from '../common/utils/counter.service';
import { AuditLogService } from '../common/audit/audit-log.service';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class ExpensesService {
  constructor(
    @InjectModel(Expense.name) private expenses: Model<ExpenseDocument>,
    @InjectModel(Vehicle.name) private vehicles: Model<VehicleDocument>,
    private readonly counters: CounterService,
    private readonly auditLog: AuditLogService,
  ) {}

  private canApprove(user: AuthUser): boolean {
    return Boolean(
      user.isPlatformSuperAdmin ||
        user.isTenantAdmin ||
        user.permissions?.includes('payments.manage') ||
        user.permissions?.includes('users.manage'),
    );
  }

  private async resolveVehicle(user: AuthUser, vehicleId?: string) {
    if (!vehicleId) return null;
    const vehicle: any = await this.vehicles.findOne({ _id: vehicleId, companyId: user.companyId }).lean();
    if (!vehicle) throw new BadRequestException('Vehicle not found for this company');
    return vehicle;
  }

  async list(user: AuthUser, q: any) {
    const filter: any = { companyId: user.companyId };
    if (q.branchId && q.branchId !== 'all') {
      assertBranchAccess(user, q.branchId);
      filter.branchId = q.branchId;
    } else {
      applyBranchFence(filter, user);
    }
    if (q.category && q.category !== 'all') filter.category = q.category;
    if (q.status) filter.status = q.status;
    if (q.vehicleId) filter.vehicleId = q.vehicleId;
    if (q.search) {
      const rx = new RegExp(escapeRegExp(String(q.search).slice(0, 80)), 'i');
      mergeOrFilter(filter, [{ title: rx }, { vendorName: rx }, { invoiceRef: rx }, { vehiclePlate: rx }]);
    }

    const limit = Math.min(Math.max(parseInt(q.limit ?? '200', 10) || 200, 1), 500);
    const items = await this.expenses.find(filter).sort({ date: -1, createdAt: -1 }).limit(limit).lean();
    return { success: true, data: items, meta: { count: items.length } };
  }

  private async defaultBranchId(companyId: string) {
    const branch: any = await this.expenses.db.collection('branches').findOne(
      { companyId, status: 'active', active: true },
      { sort: { isDefault: -1, createdAt: 1 } },
    );
    return branch ? String(branch._id) : undefined;
  }

  async create(user: AuthUser, dto: CreateExpenseDto) {
    if (dto.branchId) assertBranchAccess(user, dto.branchId);
    const vehicle = await this.resolveVehicle(user, dto.vehicleId);
    const expenseRef = await this.counters.next(`expense:${user.companyId}`, 'EXP-', 6);
    const branchId =
      dto.branchId ||
      vehicle?.branchId ||
      (!user.allBranches ? user.branchIds?.[0] : undefined) ||
      (await this.defaultBranchId(user.companyId));

    const doc = await this.expenses.create({
      companyId: user.companyId,
      expenseRef,
      branchId,
      vehicleId: dto.vehicleId || undefined,
      vehiclePlate:
        dto.vehiclePlate ||
        (vehicle ? `${vehicle.registrationNumber ?? ''} ${vehicle.make ?? ''} ${vehicle.model ?? ''}`.trim() : undefined),
      title: dto.title,
      category: dto.category,
      amount: dto.amount,
      paymentMode: dto.paymentMode ?? 'upi',
      vendorName: dto.vendorName,
      invoiceRef: dto.invoiceRef,
      status: 'Pending Audit',
      date: new Date(),
      notes: dto.notes,
      loggedByStaff: dto.loggedByStaff || user.name || user.email,
      city: dto.city,
      createdBy: user.sub,
    });

    return { success: true, data: doc };
  }

  async update(user: AuthUser, id: string, dto: UpdateExpenseDto) {
    const existing = await this.expenses.findOne({ _id: id, companyId: user.companyId });
    if (!existing) throw new NotFoundException('Expense not found');

    const allowed: (keyof UpdateExpenseDto)[] = [
      'title',
      'category',
      'amount',
      'paymentMode',
      'vendorName',
      'invoiceRef',
      'vehicleId',
      'vehiclePlate',
      'notes',
      'status',
    ];
    for (const key of allowed) {
      if (dto[key] !== undefined) (existing as any)[key] = dto[key];
    }

    if (dto.vehicleId) {
      const vehicle = await this.resolveVehicle(user, dto.vehicleId);
      if (vehicle && !dto.vehiclePlate) {
        existing.vehiclePlate =
          `${vehicle.registrationNumber ?? ''} ${vehicle.make ?? ''} ${vehicle.model ?? ''}`.trim();
      }
    }

    await existing.save();
    return { success: true, data: existing };
  }

  private async assertCanDecide(user: AuthUser, existing: any, overrideReason?: string) {
    if (!this.canApprove(user)) {
      throw new ForbiddenException('payments.manage is required to decide an expense');
    }
    const settings = await this.expenses.db
      .collection('companysettings')
      .findOne({ companyId: user.companyId });
    const allowOwnerOverride = settings?.approvals?.selfApproval !== 'never';
    const samePerson =
      existing.createdBy && String(existing.createdBy) === String(user.sub);
    const canOverride = Boolean((user.isTenantAdmin || user.isPlatformSuperAdmin) && allowOwnerOverride);
    if (samePerson && !canOverride) {
      throw new ForbiddenException('A different team member must decide this expense');
    }
    if (samePerson && canOverride && String(overrideReason || '').trim().length < 5) {
      throw new BadRequestException('Enter a reason for approving your own expense');
    }
  }

  async approve(user: AuthUser, id: string, overrideReason?: string) {
    const existing = await this.expenses.findOne({ _id: id, companyId: user.companyId });
    if (!existing) throw new NotFoundException('Expense not found');
    assertResourceBranch(user, existing.branchId);
    if (existing.status !== 'Pending Audit') {
      throw new BadRequestException(`Expense is ${existing.status}, not Pending Audit`);
    }
    await this.assertCanDecide(user, existing, overrideReason);
    existing.status = 'Approved';
    existing.decidedBy = user.sub;
    existing.decidedAt = new Date();
    existing.decisionReason = undefined;
    existing.overrideReason = overrideReason ? String(overrideReason).slice(0, 500) : undefined;
    await existing.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: existing.branchId,
      actorId: user.sub,
      action: 'expense.approved',
      entity: 'expense',
      entityId: String(existing._id),
      after: {
        expenseRef: existing.expenseRef,
        amount: existing.amount,
        overrideReason: existing.overrideReason,
      },
    });
    return { success: true, data: existing };
  }

  async decline(user: AuthUser, id: string, reason?: string) {
    const existing = await this.expenses.findOne({ _id: id, companyId: user.companyId });
    if (!existing) throw new NotFoundException('Expense not found');
    assertResourceBranch(user, existing.branchId);
    if (existing.status !== 'Pending Audit') {
      throw new BadRequestException(`Expense is ${existing.status}, not Pending Audit`);
    }
    const note = String(reason || '').trim();
    if (note.length < 5) throw new BadRequestException('Enter a reason for declining this expense');
    await this.assertCanDecide(user, existing, note);
    existing.status = 'Declined';
    existing.decidedBy = user.sub;
    existing.decidedAt = new Date();
    existing.decisionReason = note.slice(0, 500);
    existing.overrideReason = undefined;
    await existing.save();
    await this.auditLog.write({
      companyId: user.companyId,
      branchId: existing.branchId,
      actorId: user.sub,
      action: 'expense.declined',
      entity: 'expense',
      entityId: String(existing._id),
      after: {
        expenseRef: existing.expenseRef,
        amount: existing.amount,
        reason: existing.decisionReason,
      },
    });
    return { success: true, data: existing };
  }

  async remove(user: AuthUser, id: string) {
    const result = await this.expenses.deleteOne({ _id: id, companyId: user.companyId });
    if (!result.deletedCount) throw new NotFoundException('Expense not found');
    return { success: true };
  }
}
