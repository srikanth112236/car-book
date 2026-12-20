import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Role, RoleDocument } from './schemas/role.schema';
import { User, UserDocument } from '../users/schemas/user.schema';
import { CreateRoleDto, UpdateRoleDto, ALL_PERMISSIONS } from './dto/role.dto';
import { SYSTEM_ROLE_DEFINITIONS, systemRoleDefinition } from './system-role-definitions';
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
    const perms = Array.isArray(allPermissions) && allPermissions.length ? allPermissions : [...ALL_PERMISSIONS];
    return this.ensureRole(companyId, 'Admin', 'Full access', perms);
  }

  async ensureDriverRole(companyId: string) {
    return this.ensureDefinitionRole(companyId, 'Driver');
  }

  async ensureCustomerRole(companyId: string) {
    return this.ensureDefinitionRole(companyId, 'Customer');
  }

  async ensureVendorAdminRole(companyId: string) {
    return this.ensureDefinitionRole(companyId, 'Vendor Admin');
  }

  async ensureVendorStaffRole(companyId: string) {
    return this.ensureDefinitionRole(companyId, 'Vendor Staff');
  }

  async ensureBranchManagerRole(companyId: string) {
    return this.ensureDefinitionRole(companyId, 'Branch Manager');
  }

  async ensureAccountantRole(companyId: string) {
    return this.ensureDefinitionRole(companyId, 'Accountant');
  }

  async ensureSalesExecutiveRole(companyId: string) {
    return this.ensureDefinitionRole(companyId, 'Sales Executive');
  }

  async ensureFleetManagerRole(companyId: string) {
    return this.ensureDefinitionRole(companyId, 'Fleet Manager');
  }

  async ensureBookingAgentRole(companyId: string) {
    return this.ensureDefinitionRole(companyId, 'Booking Agent');
  }

  async ensureDispatcherRole(companyId: string) {
    return this.ensureDefinitionRole(companyId, 'Dispatcher');
  }

  async ensureBillingManagerRole(companyId: string) {
    return this.ensureDefinitionRole(companyId, 'Finance Manager');
  }

  private async ensureDefinitionRole(companyId: string, name: string) {
    const def = systemRoleDefinition(name);
    if (!def) throw new BadRequestException(`Unknown system role '${name}'`);
    return this.ensureRole(companyId, def.name, def.description, def.permissions);
  }

  /**
   * Compare the tenant's persisted system roles against the canonical
   * definitions (Phase 8). Admin wildcard ('*') satisfies every permission;
   * marketplace roles reflect the live capability matrix.
   */
  async systemRoleSyncStatus(companyId: string) {
    if (!companyId || companyId === 'platform_global') {
      return {
        companyId: companyId || '',
        applies: false,
        inSync: true,
        totalRoles: 0,
        outOfSync: 0,
        roles: [] as any[],
      };
    }
    const rows: any[] = await this.model
      .find({ companyId, status: { $ne: 'deleted' } })
      .lean()
      .catch(() => []);
    const byName = new Map(rows.map((row) => [String(row.name), row]));
    const roles = SYSTEM_ROLE_DEFINITIONS.map((def) => {
      const row: any = byName.get(def.name);
      const actual: string[] = Array.isArray(row?.permissions) ? row.permissions.map(String) : [];
      const actualSet = new Set(actual);
      const wildcard = actualSet.has('*');
      const expected = def.permissions;
      const missing = wildcard && def.name === 'Admin' ? [] : expected.filter((perm) => !actualSet.has(perm));
      const extra = def.name === 'Admin' ? [] : actual.filter((perm) => perm !== '*' && !expected.includes(perm));
      const exists = Boolean(row);
      return {
        name: def.name,
        description: def.description,
        exists,
        inSync: exists && missing.length === 0 && extra.length === 0,
        permissions: actual,
        expectedPermissions: expected,
        missingPermissions: missing,
        extraPermissions: extra,
        marketplacePermissions: actual.filter((perm) => perm.startsWith('marketplace.')),
      };
    });
    const outOfSync = roles.filter((role) => !role.inSync).length;
    return {
      companyId,
      applies: true,
      inSync: outOfSync === 0,
      totalRoles: roles.length,
      outOfSync,
      roles,
    };
  }

  /** Reconcile all tenant system roles with the canonical definitions. */
  async syncSystemRoles(companyId: string, actorId?: string) {
    if (!companyId || companyId === 'platform_global') {
      throw new BadRequestException('Choose a tenant workspace to sync roles');
    }
    await this.ensureAdminRole(companyId, ALL_PERMISSIONS);
    await this.ensureVendorAdminRole(companyId);
    await this.ensureVendorStaffRole(companyId);
    await this.ensureCustomerRole(companyId);
    await this.ensureDriverRole(companyId);
    await this.ensureBranchManagerRole(companyId);
    await this.ensureFleetManagerRole(companyId);
    await this.ensureBookingAgentRole(companyId);
    await this.ensureDispatcherRole(companyId);
    await this.ensureAccountantRole(companyId);
    await this.ensureSalesExecutiveRole(companyId);
    await this.ensureBillingManagerRole(companyId);
    invalidateRoleCache();
    const status = await this.systemRoleSyncStatus(companyId);
    await this.auditLog
      .write({
        companyId,
        actorId,
        action: 'roles.synced',
        entity: 'role',
        entityId: companyId,
        after: { totalRoles: status.totalRoles, outOfSync: status.outOfSync },
      })
      .catch(() => undefined);
    return { success: true, ...status };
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

