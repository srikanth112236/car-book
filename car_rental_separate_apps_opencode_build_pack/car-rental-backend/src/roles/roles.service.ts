import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Role, RoleDocument } from './schemas/role.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { CreateRoleDto, UpdateRoleDto, ALL_PERMISSIONS } from './dto/role.dto';
import { AuditLogService } from '../common/audit/audit-log.service';
import { invalidateRoleCache } from '../common/security/role-cache';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { isPlatformRoleName } from '../common/auth/roles';

@Injectable()
export class RolesService {
  constructor(
    @InjectModel(Role.name) private model: Model<RoleDocument>,
    @InjectModel(User.name) private users: Model<UserDocument>,
    private auditLog: AuditLogService,
  ) {}

  /**
   * Tenant roles must never shadow platform role names or grant permissions
   * the actor does not hold. Without this, `roles.manage` is a self-service
   * path to `*` or to a "SUPERADMIN" role that the auth guard would trust.
   */
  private assertRoleChangeAllowed(actor: AuthUser | undefined, dto: Partial<CreateRoleDto | UpdateRoleDto>) {
    if (dto.name !== undefined) {
      const name = String(dto.name || '').trim();
      if (!name) throw new BadRequestException('Role name is required');
      if (isPlatformRoleName(name)) {
        throw new BadRequestException('That role name is reserved for platform staff');
      }
      dto.name = name;
    }
    if (dto.permissions === undefined) return;
    if (!Array.isArray(dto.permissions)) {
      throw new BadRequestException('permissions must be an array');
    }
    const unique = [...new Set(dto.permissions.map((p) => String(p).trim()).filter(Boolean))];
    const actorWildcard =
      actor?.isPlatformSuperAdmin === true || (actor?.permissions ?? []).includes('*');
    const unknown = unique.filter((p) => p !== '*' && !ALL_PERMISSIONS.includes(p));
    if (unknown.length) {
      throw new BadRequestException(`Unknown permission(s): ${unknown.slice(0, 10).join(', ')}`);
    }
    if (!actorWildcard) {
      const held = new Set(actor?.permissions ?? []);
      const escalated = unique.filter((p) => p === '*' || !held.has(p));
      if (escalated.length) {
        throw new ForbiddenException(
          `Cannot grant permission(s) you do not hold: ${escalated.slice(0, 10).join(', ')}`,
        );
      }
    }
    dto.permissions = unique;
  }

  async create(companyId: string, dto: CreateRoleDto, actorId?: string, actor?: AuthUser) {
    this.assertRoleChangeAllowed(actor, dto);
    const created = await this.model.create({ ...dto, companyId });
    invalidateRoleCache();
    await this.auditLog.write({ companyId, actorId, action: 'role.created', entity: 'role', entityId: String(created._id), after: created.toObject() });
    return created;
  }

  list(companyId: string) {
    return this.model.find({ companyId, status: { $ne: 'deleted' } }).lean();
  }

  async update(companyId: string, id: string, dto: UpdateRoleDto, actorId?: string, actor?: AuthUser) {
    const existing: any = await this.model.findOne({ _id: id, companyId }).lean();
    if (!existing) throw new NotFoundException('Role not found');
    this.assertRoleChangeAllowed(actor, dto);
    const actorWildcard =
      actor?.isPlatformSuperAdmin === true || (actor?.permissions ?? []).includes('*');
    if (existing.isSystem || existing.name === 'Admin') {
      if (dto.name && dto.name !== existing.name) {
        throw new ForbiddenException('System Admin role cannot be renamed');
      }
      if (dto.permissions !== undefined && !actorWildcard) {
        throw new ForbiddenException('Only a tenant owner can change a system role');
      }
    }
    const before = { ...existing };
    const r = await this.model.findOneAndUpdate(
      { _id: id, companyId },
      { $set: dto },
      { new: true },
    );
    if (!r) throw new NotFoundException('Role not found');
    invalidateRoleCache();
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
    invalidateRoleCache();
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
      'bookings.edit',
      'vehicles.view',
      'drivers.view',
      'rides.view',
      'rides.manage',
      'driver.duty',
      'driver.trips',
      'driver.handover',
      'inspection.verify',
      'notifications.view',
      'branches.view',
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
    // Customer access is intentionally portal-only. Granting bookings/payments
    // here would let a portal user enter the staff shell.
    const customerPerms = ['customer.portal'];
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
      'bookings.edit',
      'bookings.confirm',
      'bookings.cancel',
      'quotes.view',
      'quotes.create',
      'drivers.view',
      'drivers.manage',
      'drivers.assign',
      'rides.view',
      'rides.manage',
      'customers.view',
      'customers.create',
      'customers.edit',
      'leads.view',
      'leads.create',
      'leads.edit',
      'leads.assign',
      'payments.view',
      'reports.view',
      'notifications.view',
      'branches.view',
      'inspection.view',
      'inspection.manage',
      'inspection.verify',
      'kyc.view',
      'kyc.verify',
      'vehicle.documents',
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
      'payments.refund',
      'invoices.view',
      'invoices.create',
      'invoices.manage',
      'reports.view',
      'reports.export',
      'finance.manage',
      'customers.view',
      'bookings.view',
      'notifications.view',
      'branches.view',
      'driver.payroll',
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
      'leads.assign',
      'customers.view',
      'customers.create',
      'customers.edit',
      'bookings.view',
      'bookings.create',
      'quotes.view',
      'quotes.create',
      'vehicles.view',
      'drivers.view',
      'rides.view',
      'notifications.view',
      'branches.view',
    ];
    return this.ensureRole(companyId, 'Sales Executive', 'Sales representative portal: leads, customers, quotes and fleet availability', salesPerms);
  }

  async ensureFleetManagerRole(companyId: string) {
    return this.ensureRole(companyId, 'Fleet Manager', 'Fleet, drivers, dispatch and ride operations', [
      'vehicles.view',
      'vehicles.manage',
      'drivers.view',
      'drivers.manage',
      'drivers.assign',
      'rides.view',
      'rides.manage',
      'bookings.view',
      'notifications.view',
      'branches.view',
      'inspection.view',
      'inspection.manage',
      'inspection.verify',
      'vehicle.documents',
      'driver.payroll',
    ]);
  }

  async ensureBookingAgentRole(companyId: string) {
    return this.ensureRole(companyId, 'Booking Agent', 'Reservations, quotes and customer booking support', [
      'bookings.view',
      'bookings.create',
      'bookings.edit',
      'bookings.confirm',
      'bookings.cancel',
      'quotes.view',
      'quotes.create',
      'customers.view',
      'customers.create',
      'vehicles.view',
      'drivers.view',
      'notifications.view',
      'branches.view',
      'inspection.view',
      'inspection.manage',
      'inspection.verify',
      'kyc.view',
    ]);
  }

  async ensureDispatcherRole(companyId: string) {
    return this.ensureRole(companyId, 'Dispatcher', 'Live dispatch, driver assignment and ride execution', [
      'bookings.view',
      'bookings.edit',
      'drivers.view',
      'drivers.assign',
      'rides.view',
      'rides.manage',
      'vehicles.view',
      'notifications.view',
      'branches.view',
      'inspection.view',
      'inspection.verify',
    ]);
  }

  async ensureBillingManagerRole(companyId: string) {
    return this.ensureRole(companyId, 'Finance Manager', 'SaaS billing, invoices and financial reporting', [
      'payments.view',
      'payments.manage',
      'invoices.view',
      'invoices.create',
      'invoices.manage',
      'reports.view',
      'reports.export',
      'finance.manage',
      'notifications.view',
      'branches.view',
    ]);
  }

  private async ensureRole(companyId: string, name: string, description: string, permissions: string[]) {
    let role = await this.model.findOne({ companyId, name });
    if (!role) {
      role = await this.model.create({ companyId, name, description, permissions, isSystem: true });
    } else {
      role.permissions = permissions;
      await role.save();
    }
    invalidateRoleCache();
    return role;
  }
}

