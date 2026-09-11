import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Role, RoleDocument } from './schemas/role.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { CreateRoleDto, UpdateRoleDto } from './dto/role.dto';
import { AuditLogService } from '../common/audit/audit-log.service';

@Injectable()
export class RolesService {
  constructor(
    @InjectModel(Role.name) private model: Model<RoleDocument>,
    @InjectModel(User.name) private users: Model<UserDocument>,
    private auditLog: AuditLogService,
  ) {}

  async create(companyId: string, dto: CreateRoleDto, actorId?: string) {
    const created = await this.model.create({ ...dto, companyId });
    await this.auditLog.write({ companyId, actorId, action: 'role.created', entity: 'role', entityId: String(created._id), after: created.toObject() });
    return created;
  }

  list(companyId: string) {
    return this.model.find({ companyId, status: { $ne: 'deleted' } }).lean();
  }

  async update(companyId: string, id: string, dto: UpdateRoleDto, actorId?: string) {
    const existing: any = await this.model.findOne({ _id: id, companyId }).lean();
    if (!existing) throw new NotFoundException('Role not found');
    if (existing.isSystem || existing.name === 'Admin') {
      if (dto.name && dto.name !== existing.name) {
        throw new ForbiddenException('System Admin role cannot be renamed');
      }
    }
    const before = { ...existing };
    const r = await this.model.findOneAndUpdate(
      { _id: id, companyId },
      { $set: dto },
      { new: true },
    );
    if (!r) throw new NotFoundException('Role not found');
    await this.auditLog.write({ companyId, actorId, action: 'role.updated', entity: 'role', entityId: id, before, after: r.toObject() });
    return r;
  }

  async remove(companyId: string, id: string, actorId?: string) {
    const existing: any = await this.model.findOne({ _id: id, companyId }).lean();
    if (!existing) throw new NotFoundException('Role not found');
    if (existing.isSystem || existing.name === 'Admin') {
      throw new ForbiddenException('System Admin role cannot be deleted');
    }
    const refCount = await this.users.countDocuments({ companyId, roleIds: id });
    if (refCount > 0) {
      throw new BadRequestException(`Cannot delete role: assigned to ${refCount} user(s)`);
    }
    // Soft-delete + cleanup pulls
    await this.model.updateOne({ _id: id, companyId }, { $set: { status: 'deleted' } });
    await this.users.updateMany({ companyId }, { $pull: { roleIds: id } });
    await this.auditLog.write({ companyId, actorId, action: 'role.deleted', entity: 'role', entityId: id, before: existing, after: { status: 'deleted' } });
    return { success: true };
  }

  async ensureAdminRole(companyId: string, allPermissions: string[]) {
    let role = await this.model.findOne({ companyId, name: 'Admin' });
    if (!role) {
      role = await this.model.create({
        companyId,
        name: 'Admin',
        description: 'Full access',
        permissions: allPermissions,
        isSystem: true,
      });
    } else {
      role.permissions = allPermissions;
      await role.save();
    }
    return role;
  }

  async ensureDriverRole(companyId: string) {
    const driverPerms = [
      'bookings.view',
      'drivers.view',
      'driver.duty',
      'driver.trips',
      'driver.handover',
      'notifications.view',
    ];
    let role = await this.model.findOne({ companyId, name: 'Driver' });
    if (!role) {
      role = await this.model.create({
        companyId,
        name: 'Driver',
        description: 'Driver / Chauffeur operational access',
        permissions: driverPerms,
        isSystem: true,
      });
    } else {
      role.permissions = driverPerms;
      await role.save();
    }
    return role;
  }

  async ensureCustomerRole(companyId: string) {
    const customerPerms = [
      'bookings.view',
      'bookings.create',
      'payments.view',
      'customer.portal',
    ];
    let role = await this.model.findOne({ companyId, name: 'Customer' });
    if (!role) {
      role = await this.model.create({
        companyId,
        name: 'Customer',
        description: 'Customer portal and subscription access',
        permissions: customerPerms,
        isSystem: true,
      });
    } else {
      role.permissions = customerPerms;
      await role.save();
    }
    return role;
  }

  async ensureBranchManagerRole(companyId: string) {
    const hubPerms = [
      'vehicles.view',
      'vehicles.manage',
      'bookings.view',
      'bookings.create',
      'drivers.view',
      'drivers.manage',
      'customers.view',
      'customers.create',
      'leads.view',
      'leads.create',
      'leads.edit',
      'payments.view',
      'reports.view',
    ];
    let role = await this.model.findOne({ companyId, name: 'Branch Manager' });
    if (!role) {
      role = await this.model.create({
        companyId,
        name: 'Branch Manager',
        description: 'Hub / Branch Manager operations',
        permissions: hubPerms,
        isSystem: true,
      });
    } else {
      role.permissions = hubPerms;
      await role.save();
    }
    return role;
  }

  async ensureAccountantRole(companyId: string) {
    const financePerms = [
      'payments.view',
      'payments.manage',
      'invoices.view',
      'invoices.manage',
      'reports.view',
      'finance.manage',
      'customers.view',
      'bookings.view',
    ];
    let role = await this.model.findOne({ companyId, name: 'Accountant' });
    if (!role) {
      role = await this.model.create({
        companyId,
        name: 'Accountant',
        description: 'Accountant & Staff Payroll Manager',
        permissions: financePerms,
        isSystem: true,
      });
    } else {
      role.permissions = financePerms;
      await role.save();
    }
    return role;
  }

  async ensureSalesExecutiveRole(companyId: string) {
    const salesPerms = [
      'leads.view',
      'leads.create',
      'leads.edit',
      'bookings.view',
      'quotes.view',
      'vehicles.view',
      'drivers.view',
      'rides.view',
      'notifications.view',
    ];
    let role = await this.model.findOne({ companyId, name: 'Sales Executive' });
    if (!role) {
      role = await this.model.create({
        companyId,
        name: 'Sales Executive',
        description: 'Sales representative portal: personal leads, pipeline, quotes, and fleet availability',
        permissions: salesPerms,
        isSystem: true,
      });
    } else {
      role.permissions = salesPerms;
      await role.save();
    }
    return role;
  }
}
