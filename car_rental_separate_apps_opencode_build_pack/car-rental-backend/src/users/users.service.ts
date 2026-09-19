import { ForbiddenException, Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import { User, UserDocument } from './schemas/user.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { CreateUserDto, UpdateUserDto } from './dto/user.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { assertSameCompany } from '../common/utils/scope.util';
import { generateDefaultPassword } from '../common/utils/password.util';

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name) private model: Model<UserDocument>,
    @InjectModel(Role.name) private roles: Model<RoleDocument>,
  ) {}

  /** Resolve the display role label from assigned roles (avoids legacy TENANT_ADMIN default leaking to staff). */
  private async roleLabelFor(companyId: string, roleIds: string[]): Promise<string> {
    if (!roleIds || roleIds.length === 0) return 'TENANT_ADMIN';
    const roles: any[] = await this.roles.find({ _id: { $in: roleIds } }).lean();
    if (roles.some((r: any) => (r.permissions ?? []).includes('*') || r.name === 'Admin')) {
      return 'TENANT_ADMIN';
    }
    if (roles.length > 0) return roles[0].name;
    return 'STAFF';
  }

  async create(companyId: string, dto: CreateUserDto) {
    const rawPassword = (dto.password && dto.password.trim().length > 0)
      ? dto.password.trim()
      : generateDefaultPassword(dto.name, dto.phone, dto.roleIds?.length ? 'STAFF' : 'ADMIN');
    const passwordHash = await bcrypt.hash(rawPassword, 10);
    const branchIds = dto.branchIds ?? (dto.branchId ? [dto.branchId] : []);
    const allBranches = dto.allBranches ?? branchIds.length === 0;
    // A restricted member with zero branches would see nothing — reject it.
    if (!allBranches && branchIds.length === 0) {
      throw new BadRequestException('Select at least one branch, or grant all-branches access');
    }
    const roleIds = dto.roleIds ?? [];
    const created = await this.model.create({
      companyId,
      name: dto.name,
      email: dto.email.toLowerCase(),
      phone: dto.phone,
      passwordHash,
      branchIds,
      allBranches,
      roleIds,
      role: await this.roleLabelFor(companyId, roleIds),
      status: dto.status ?? 'active',
      mustChangePassword: true,
      isTemporaryPassword: true,
    });
    const obj = created.toObject() as any;
    delete obj.passwordHash;
    obj.tempPassword = rawPassword;
    return obj;
  }

  async listSalesExecutives(companyId: string) {
    const roles = await this.roles
      .find({
        $or: [{ companyId }, { isGlobal: true }],
        name: { $regex: /sales\s*(?:executive|rep)/i },
      })
      .lean();
    const roleIds = roles.map((r: any) => String(r._id));

    return this.model
      .find({
        companyId,
        status: 'active',
        role: { $ne: 'SALES_PARTNER' },
        $or: [
          { role: { $in: ['SALES_EXECUTIVE', 'Sales Executive', 'SALES_REP', 'Sales Representative'] } },
          { roleIds: { $in: roleIds } },
        ],
      })
      .select('_id name email phone role roleIds')
      .lean();
  }

  async list(companyId: string, page = 1, limit = 20, role?: string) {
    const skip = (page - 1) * limit;
    const filter: any = { companyId };
    if (role) {
      if (/sales/i.test(role)) {
        const roles = await this.roles
          .find({
            $or: [{ companyId }, { isGlobal: true }],
            name: { $regex: /sales\s*(?:executive|rep)/i },
          })
          .lean();
        const roleIds = roles.map((r: any) => String(r._id));
        filter.role = { $ne: 'SALES_PARTNER' };
        filter.$or = [
          { role: { $in: ['SALES_EXECUTIVE', 'Sales Executive', 'SALES_REP', 'Sales Representative'] } },
          { roleIds: { $in: roleIds } },
        ];
      } else {
        filter.role = role;
      }
    }
    return Promise.all([
      this.model.find(filter).skip(skip).limit(limit).select('-passwordHash').lean(),
      this.model.countDocuments(filter),
    ]);
  }

  async get(companyId: string, id: string) {
    const u = await this.model.findOne({ _id: id, companyId }).select('-passwordHash').lean();
    if (!u) throw new NotFoundException('User not found');
    return u;
  }

  async update(me: AuthUser, id: string, dto: UpdateUserDto) {
    const existing: any = await this.model.findById(id).lean();
    if (!existing) throw new NotFoundException('User not found');
    assertSameCompany(me, existing.companyId);
    // Whitelist only name, phone, branchIds, allBranches, roleIds
    // (no status/allBranches/isPlatformSuperAdmin → status has its own route;
    // allBranches is handled with consistency rules below).
    const safe: any = {};
    if (dto.name !== undefined) safe.name = dto.name;
    if (dto.phone !== undefined) safe.phone = dto.phone;
    if (dto.branchIds !== undefined) safe.branchIds = dto.branchIds;
    // Assigning concrete branches implies restricted access (unless the
    // caller explicitly keeps global access on).
    if (dto.branchIds !== undefined && dto.allBranches === undefined && dto.branchIds.length > 0) {
      safe.allBranches = false;
    }
    if (dto.allBranches !== undefined) {
      const nextAll = dto.allBranches === true;
      const nextBranches = dto.branchIds !== undefined ? dto.branchIds : (existing.branchIds ?? []);
      if (!nextAll && nextBranches.length === 0) {
        throw new BadRequestException('Select at least one branch, or grant all-branches access');
      }
      safe.allBranches = nextAll;
      // Keep the pair consistent: global access carries no branch list.
      if (nextAll) safe.branchIds = [];
      else if (dto.branchIds === undefined) safe.branchIds = nextBranches;
    }
    if (dto.roleIds !== undefined) {
      // Validate roleIds belong to same companyId
      const roles: any[] = await this.roles.find({ _id: { $in: dto.roleIds } }).lean();
      if (roles.length !== dto.roleIds.length) {
        throw new BadRequestException('One or more roleIds are invalid');
      }
      for (const r of roles) {
        if (r.companyId !== existing.companyId) {
          throw new BadRequestException('roleIds must belong to the same company');
        }
      }
      // Block self-promotion: cannot grant '*' to self unless superadmin
      const isSelf = String(me.sub) === String(id);
      if (isSelf && !me.isPlatformSuperAdmin) {
        const grantsWildcard = roles.some((r: any) => (r.permissions || []).includes('*'));
        if (grantsWildcard) {
          const myRoles: any[] = await this.roles.find({ _id: { $in: (me as any).roleIds ?? [] } }).lean();
          const alreadyWildcard = myRoles.some((r: any) => (r.permissions || []).includes('*'));
          if (!alreadyWildcard) {
            throw new ForbiddenException('Cannot grant admin wildcard to self');
          }
        }
      }
      safe.roleIds = dto.roleIds;
      // Keep the display label in sync so a staffer moved to custom roles
      // stops carrying the legacy TENANT_ADMIN marker.
      safe.role = await this.roleLabelFor(existing.companyId, dto.roleIds);
    }
    await this.model.updateOne({ _id: id }, { $set: safe });
    return this.get(existing.companyId, id);
  }

  async setStatus(me: AuthUser, id: string, status: string, transferToUserId?: string) {
    const existing: any = await this.model.findById(id).lean();
    if (!existing) throw new NotFoundException('User not found');
    assertSameCompany(me, existing.companyId);

    // Prevent deactivating the last active Admin/user of a tenant
    if (status !== 'active') {
      const otherActive = await this.model.countDocuments({
        companyId: existing.companyId,
        status: 'active',
        _id: { $ne: id },
      });
      if (otherActive === 0) {
        throw new BadRequestException('Cannot deactivate the sole active user of the company');
      }

      // Resolve transfer target user for active leads/followups
      let targetUserId = transferToUserId;
      if (targetUserId) {
        const target = await this.model.findOne({ _id: targetUserId, companyId: existing.companyId, status: 'active' }).lean();
        if (!target) throw new BadRequestException('Transfer target user not found or is inactive');
      } else {
        targetUserId = String(me.sub) !== String(id)
          ? String(me.sub)
          : String((await this.model.findOne({ companyId: existing.companyId, status: 'active', _id: { $ne: id } }).lean())?._id);
      }

      if (targetUserId) {
        try {
          const leadsCol = this.model.db.collection('leads');
          const followupsCol = this.model.db.collection('followups');
          await Promise.all([
            leadsCol.updateMany(
              { companyId: existing.companyId, assignedUserId: id, status: { $nin: ['Won', 'Lost'] } },
              { $set: { assignedUserId: targetUserId } },
            ),
            followupsCol.updateMany(
              { companyId: existing.companyId, assignedUserId: id, status: 'pending' },
              { $set: { assignedUserId: targetUserId } },
            ),
          ]);
        } catch {
          // Best-effort transfer
        }
      }
    }

    await this.model.updateOne({ _id: id }, { $set: { status } });
    return this.get(existing.companyId, id);
  }

  async unlockUser(me: AuthUser, id: string) {
    const existing: any = await this.model.findById(id).lean();
    if (!existing) throw new NotFoundException('User not found');
    if (!me.isPlatformSuperAdmin) {
      assertSameCompany(me, existing.companyId);
      if (existing.lockedBySuperAdminOnly) {
        throw new ForbiddenException('Admin accounts locked due to failed logins can only be unlocked by Platform SuperAdmin.');
      }
    }
    await this.model.updateOne(
      { _id: id },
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
    return { success: true, message: 'User account unlocked successfully' };
  }

  async incrementTokenVersion(userId: string) {
    await this.model.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
  }

  async setActiveBranch(me: AuthUser, branchId: string) {
    if (!branchId) throw new BadRequestException('branchId is required');
    const assigned = me.branchIds || [];
    // 'all' is allowed for global users AND for staff assigned to 2+ branches
    // (server still scopes every query to their branchIds). Single-branch
    // staff can never select it.
    const multiView = me.allBranches || assigned.length > 1;
    if (!me.allBranches && !assigned.includes(branchId) && !(multiView && branchId === 'all')) {
      throw new ForbiddenException('You do not have access to this branch');
    }
    await this.model.updateOne({ _id: me.sub, companyId: me.companyId }, { $set: { activeBranchId: branchId } });
    return { success: true, activeBranchId: branchId };
  }

  async seedAdmin(companyId: string, email: string, password: string) {
    const existing = await this.model.findOne({ companyId, email: email.toLowerCase() });
    if (existing) return existing;
    const passwordHash = await bcrypt.hash(password, 10);
    return this.model.create({
      companyId,
      name: 'Admin',
      email: email.toLowerCase(),
      phone: '0000000000',
      passwordHash,
      allBranches: true,
      branchIds: [],
      roleIds: [],
      status: 'active',
    });
  }

  async seedDriver(companyId: string, email: string, password: string, name = 'Marcus Vance (Driver)') {
    const existing = await this.model.findOne({ companyId, email: email.toLowerCase() });
    if (existing) return existing;
    const passwordHash = await bcrypt.hash(password, 10);
    return this.model.create({
      companyId,
      name,
      email: email.toLowerCase(),
      phone: '+1 555-0192',
      passwordHash,
      allBranches: true,
      branchIds: [],
      roleIds: [],
      status: 'active',
    });
  }

  async seedCustomer(
    companyId: string,
    email = 'customer@company.local',
    phone = '5555555555',
    password = 'Customer@123',
    name = 'Valued Customer',
  ) {
    const existing = await this.model.findOne({
      companyId,
      $or: [{ email: email.toLowerCase() }, { phone }],
    });
    // Phase 5 harden: seed-if-not-exists — never overwrite an existing hash.
    if (existing) return existing;
    const passwordHash = await bcrypt.hash(password, 10);
    return this.model.create({
      companyId,
      name,
      email: email.toLowerCase(),
      phone,
      passwordHash,
      allBranches: false,
      branchIds: [],
      roleIds: [],
      status: 'active',
    });
  }

  async seedUser(companyId: string, email: string, password: string, name: string, phone = '9999999999') {
    const existing = await this.model.findOne({ companyId, email: email.toLowerCase() });
    // Phase 5 harden: seed-if-not-exists — never overwrite an existing hash.
    if (existing) return existing;
    const passwordHash = await bcrypt.hash(password, 10);
    return this.model.create({
      companyId,
      name,
      email: email.toLowerCase(),
      phone,
      passwordHash,
      allBranches: true,
      branchIds: [],
      roleIds: [],
      status: 'active',
    });
  }
}
