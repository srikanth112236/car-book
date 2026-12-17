import { ForbiddenException, Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { User, UserDocument } from './schemas/user.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { QuotaService } from '../common/utils/quota.service';
import { CreateUserDto, UpdateSelfDto, UpdateUserDto } from './dto/user.dto';
import { AuthUser } from '../common/decorators/current-user.decorator';
import { assertSameCompany, canAccessAnyBranch } from '../common/utils/scope.util';
import { generateDefaultPassword } from '../common/utils/password.util';
import { isPlatformRoleName } from '../common/auth/roles';
import { EventsService } from '../events/events.service';
import { sanitizeNotificationPreferences } from '../notifications/notification-preferences';

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name) private model: Model<UserDocument>,
    @InjectModel(Role.name) private roles: Model<RoleDocument>,
    private quotas: QuotaService,
    private events: EventsService,
  ) {}

  /** Resolve the display role label from assigned roles (avoids legacy TENANT_ADMIN default leaking to staff). */
  private async roleLabelFor(companyId: string, roleIds: string[]): Promise<string> {
    if (!roleIds || roleIds.length === 0) return 'STAFF';
    const roles: any[] = await this.roles.find({ _id: { $in: roleIds }, companyId }).lean();
    if (roles.some((r: any) => (r.permissions ?? []).includes('*') || r.name === 'Admin')) {
      return 'TENANT_ADMIN';
    }
    if (roles.length > 0) {
      const name = String(roles[0].name || 'STAFF');
      return isPlatformRoleName(name) ? 'STAFF' : name;
    }
    return 'STAFF';
  }

  private assertCanAssignRoles(actor: AuthUser, roles: any[]) {
    const wildcard = actor.isPlatformSuperAdmin === true || (actor.permissions ?? []).includes('*');
    if (wildcard) return;
    const held = new Set(actor.permissions ?? []);
    const escalated = roles.flatMap((r: any) =>
      (r.permissions ?? []).filter((p: string) => p === '*' || !held.has(p)),
    );
    if (escalated.length) {
      throw new ForbiddenException(
        `Cannot assign a role with permission(s) you do not hold: ${[...new Set(escalated)].slice(0, 10).join(', ')}`,
      );
    }
  }

  private async revokeSessions(userId: string, companyId: string, reason: string) {
    await this.model.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
    this.events.publish('auth.sessions_revoked', companyId, { userId, reason });
  }

  private inviteLink(token: string): string {
    const base = String(process.env.WEB_URL || 'http://localhost:5173').split(',')[0].trim();
    return `${base}/accept-invite?token=${encodeURIComponent(token)}`;
  }

  async create(me: AuthUser, dto: CreateUserDto) {
    const companyId = me.companyId;
    // Friendly duplicate handling: explain how to reach the existing account
    // instead of surfacing a raw E11000 duplicate-key error.
    const email = String(dto.email || '').trim().toLowerCase();
    if (!email) throw new BadRequestException('Email is required');
    const existingUser: any = await this.model
      .findOne({ companyId, email })
      .select('_id role roleIds status')
      .lean();
    if (existingUser) {
      const roleFromIds = await this.roleLabelFor(companyId, (existingUser.roleIds ?? []).map(String));
      const portalCustomer =
        String(existingUser.role || '').toUpperCase() === 'CUSTOMER' ||
        roleFromIds.toUpperCase() === 'CUSTOMER';
      const inactive = Boolean(existingUser.status && existingUser.status !== 'active');
      throw new ConflictException({
        message: portalCustomer
          ? `A customer portal login already exists for this email${inactive ? ' (inactive)' : ''}. Open the customer record and use its Portal access card to resend the invite or reset the temporary password.`
          : `A user with this email already exists in this workspace (${roleFromIds}${inactive ? ', inactive' : ''}). ${inactive ? 'Reactivate the existing user instead of creating a duplicate.' : 'Edit the existing user instead of creating a duplicate.'}`,
        code: portalCustomer ? 'PORTAL_USER_EXISTS' : 'USER_EMAIL_EXISTS',
        conflicts: {
          existingUserId: String(existingUser._id),
          existingRole: portalCustomer ? 'CUSTOMER' : roleFromIds,
          inactive,
        },
      });
    }
    await this.quotas.assertCanAdd(companyId, 'staff');
    const roleIds = dto.roleIds ?? [];
    if (roleIds.length === 0) {
      throw new BadRequestException('Select at least one role for this user');
    }
    if (roleIds.some((id) => !isValidObjectId(id))) {
      throw new BadRequestException('One or more roleIds are invalid');
    }
    const assignedRoles: any[] = await this.roles.find({
      _id: { $in: roleIds },
      companyId,
      status: { $ne: 'deleted' },
    }).lean();
    if (assignedRoles.length !== roleIds.length) {
      throw new BadRequestException('roleIds must belong to this company');
    }
    this.assertCanAssignRoles(me, assignedRoles);

    const inviteToken = crypto.randomBytes(32).toString('hex');
    const inviteTokenHash = crypto.createHash('sha256').update(inviteToken).digest('hex');
    const inviteExpiresAt = new Date(Date.now() + 7 * 86400000);
    const rawPassword = (dto.password && dto.password.trim().length > 0)
      ? dto.password.trim()
      : generateDefaultPassword(dto.name, dto.phone, 'STAFF');
    const passwordHash = await bcrypt.hash(rawPassword, 10);
    const branchIds = dto.branchIds ?? (dto.branchId ? [dto.branchId] : []);
    await this.validateBranchIds(companyId, branchIds);
    const allBranches = dto.allBranches ?? branchIds.length === 0;
    // A restricted member with zero branches would see nothing — reject it.
    if (!allBranches && branchIds.length === 0) {
      throw new BadRequestException('Select at least one branch, or grant all-branches access');
    }
    const created = await this.model.create({
      companyId,
      name: dto.name,
      email,
      phone: dto.phone,
      passwordHash,
      branchIds,
      allBranches,
      roleIds,
      role: await this.roleLabelFor(companyId, roleIds),
      status: dto.status ?? 'active',
      mustChangePassword: true,
      isTemporaryPassword: true,
      inviteTokenHash,
      inviteExpiresAt,
    });
    if (!allBranches && branchIds.length) {
      await this.model.db.collection('branches').updateMany(
        { companyId, _id: { $in: branchIds.map((b) => new Types.ObjectId(b)) } },
        { $addToSet: { assignedStaffIds: String(created._id) } } as any,
      );
    }
    const obj = created.toObject() as any;
    delete obj.passwordHash;
    delete obj.inviteTokenHash;
    obj.tempPassword = rawPassword;
    obj.inviteToken = inviteToken;
    obj.inviteUrl = this.inviteLink(inviteToken);
    obj.inviteExpiresAt = inviteExpiresAt;
    return obj;
  }

  async setBranchRoles(me: AuthUser, id: string, branchRoleIds: Record<string, string[]>) {
    const target: any = await this.model.findOne({ _id: id, companyId: me.companyId }).select('email').lean();
    if (!target) throw new NotFoundException('User not found');
    const map: Record<string, string[]> = {};
    for (const [branchId, roleIds] of Object.entries(branchRoleIds || {})) {
      if (!isValidObjectId(branchId) || !Array.isArray(roleIds)) continue;
      const valid = await this.roles.find({
        _id: { $in: roleIds.filter((r) => isValidObjectId(r)) },
        companyId: me.companyId,
        status: { $ne: 'deleted' },
      }).select('_id').lean();
      map[branchId] = valid.map((r: any) => String(r._id));
    }
    await this.model.db.collection('workspacememberships').updateOne(
      { userId: String(id), companyId: me.companyId },
      { $set: { branchRoleIds: map, updatedAt: new Date() } },
    );
    return { success: true, userId: id, branchRoleIds: map };
  }

  async resendInvite(me: AuthUser, id: string) {
    const user: any = await this.model.findOne({ _id: id, companyId: me.companyId, role: { $ne: 'CUSTOMER' } });
    if (!user) throw new NotFoundException('Staff user not found');
    if (user.status === 'inactive') throw new BadRequestException('Reactivate the user before inviting them');
    const token = crypto.randomBytes(32).toString('hex');
    user.inviteTokenHash = crypto.createHash('sha256').update(token).digest('hex');
    user.inviteExpiresAt = new Date(Date.now() + 7 * 86400000);
    await user.save();
    return {
      success: true,
      userId: String(user._id),
      email: user.email,
      inviteToken: token,
      inviteUrl: this.inviteLink(token),
      expiresAt: user.inviteExpiresAt,
    };
  }

  async revokeInvite(me: AuthUser, id: string) {
    const user: any = await this.model.findOne({ _id: id, companyId: me.companyId, role: { $ne: 'CUSTOMER' } });
    if (!user) throw new NotFoundException('Staff user not found');
    user.inviteTokenHash = undefined;
    user.inviteExpiresAt = undefined;
    await user.save();
    return { success: true, userId: String(user._id), inviteRevoked: true };
  }

  async listSalesExecutives(user: AuthUser) {
    const companyId = user.companyId;
    const roles = await this.roles
      .find({
        $or: [{ companyId }, { isGlobal: true }],
        name: { $regex: /sales\s*(?:executive|rep)/i },
      })
      .lean();
    const roleIds = roles.map((r: any) => String(r._id));
    const filter: any = {
      companyId,
      status: 'active',
      role: { $ne: 'SALES_PARTNER' },
      $or: [
        { role: { $in: ['SALES_EXECUTIVE', 'Sales Executive', 'SALES_REP', 'Sales Representative'] } },
        { roleIds: { $in: roleIds } },
      ],
    };
    if (!user.allBranches) {
      filter.$and = [{ $or: filter.$or }, { branchIds: { $in: user.branchIds ?? [] } }];
      delete filter.$or;
    }
    return this.model
      .find(filter)
      .select('_id name email phone role roleIds branchIds allBranches')
      .lean();
  }

  async list(user: AuthUser, page = 1, limit = 20, role?: string) {
    const companyId = user.companyId;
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
    if (!user.allBranches) {
      filter.$and = [...(filter.$and ?? []), { branchIds: { $in: user.branchIds ?? [] } }];
    }
    return Promise.all([
      this.model.find(filter).skip(skip).limit(limit).select('-passwordHash').lean(),
      this.model.countDocuments(filter),
    ]);
  }

  private assertUserBranch(me: AuthUser, target: any) {
    if (me.allBranches) return;
    if (String(target._id) === String(me.sub)) return;
    if (!canAccessAnyBranch(me, target.branchIds ?? [])) {
      throw new NotFoundException('User not found');
    }
  }

  private async validateBranchIds(companyId: string, branchIds: string[]) {
    if (!branchIds.length) return;
    if (branchIds.some((id) => !isValidObjectId(id))) {
      throw new BadRequestException('One or more branchIds are invalid');
    }
    const ids = branchIds.map((id) => new Types.ObjectId(id));
    const valid = await this.model.db.collection('branches').countDocuments({
      companyId,
      _id: { $in: ids },
      status: { $ne: 'deleted' },
    });
    if (valid !== branchIds.length) {
      throw new BadRequestException('One or more branchIds are invalid for this company');
    }
  }

  async get(me: AuthUser, id: string) {
    const u = await this.model.findOne({ _id: id, companyId: me.companyId }).select('-passwordHash').lean();
    if (!u) throw new NotFoundException('User not found');
    this.assertUserBranch(me, u);
    return u;
  }

  async updateSelf(me: AuthUser, dto: UpdateSelfDto) {
    const safe: any = {};
    if (dto.name !== undefined) {
      const name = String(dto.name).trim();
      if (!name) throw new BadRequestException('Name is required');
      safe.name = name.slice(0, 120);
    }
    if (dto.phone !== undefined) {
      const phone = String(dto.phone).trim();
      if (!phone) throw new BadRequestException('Phone is required');
      safe.phone = phone.slice(0, 32);
    }
    if (dto.avatar !== undefined) {
      const avatar = String(dto.avatar || '').trim();
      if (avatar && !/^(https?:\/\/|data:image\/)/i.test(avatar)) {
        throw new BadRequestException('Avatar must be an http(s) URL or an image data URL');
      }
      safe.avatar = avatar.slice(0, 2_000_000);
    }
    if (dto.designation !== undefined) safe.designation = String(dto.designation || '').slice(0, 120);
    if (dto.department !== undefined) safe.department = String(dto.department || '').slice(0, 120);
    if (dto.notificationPreferences !== undefined) {
      const current: any = await this.model.findById(me.sub).select('notificationPreferences').lean();
      safe.notificationPreferences = sanitizeNotificationPreferences(
        dto.notificationPreferences,
        (current as any)?.notificationPreferences || {},
      );
    }
    if (Object.keys(safe).length === 0) {
      throw new BadRequestException('No profile fields to update');
    }
    const updated = await this.model
      .findByIdAndUpdate(me.sub, { $set: safe }, { new: true })
      .select('-passwordHash')
      .lean();
    if (!updated) throw new NotFoundException('User not found');
    return updated;
  }

  async update(me: AuthUser, id: string, dto: UpdateUserDto) {
    const existing: any = await this.model.findById(id).lean();
    if (!existing) throw new NotFoundException('User not found');
    assertSameCompany(me, existing.companyId);
    this.assertUserBranch(me, existing);
    if (dto.branchIds !== undefined) {
      await this.validateBranchIds(existing.companyId, dto.branchIds);
    }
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
      const roles: any[] = await this.roles.find({ _id: { $in: dto.roleIds }, companyId: existing.companyId }).lean();
      if (roles.length !== dto.roleIds.length) {
        throw new BadRequestException('One or more roleIds are invalid');
      }
      const isSelf = String(me.sub) === String(id);
      const actorWildcard =
        me.isPlatformSuperAdmin === true || (me.permissions ?? []).includes('*');
      if (isSelf && !actorWildcard) {
        throw new ForbiddenException('You cannot change your own roles');
      }
      this.assertCanAssignRoles(me, roles);
      safe.roleIds = dto.roleIds;
      // Keep the display label in sync so a staffer moved to custom roles
      // stops carrying the legacy TENANT_ADMIN marker.
      safe.role = await this.roleLabelFor(existing.companyId, dto.roleIds);
    }
    await this.model.updateOne({ _id: id }, { $set: safe });
    if (
      dto.roleIds !== undefined ||
      dto.branchIds !== undefined ||
      dto.allBranches !== undefined
    ) {
      // Existing JWT claims and socket rooms are stale after an access change.
      // Force a re-login/reconnect so the next request re-derives scope.
      await this.revokeSessions(String(id), existing.companyId, 'access_changed');
    }
    if (safe.branchIds !== undefined || safe.allBranches !== undefined) {
      // Keep branch.assignedStaffIds in sync with the authoritative user record.
      await this.model.db.collection('branches').updateMany(
        { companyId: existing.companyId },
        { $pull: { assignedStaffIds: String(id) } } as any,
      );
      if (safe.allBranches !== true && Array.isArray(safe.branchIds) && safe.branchIds.length) {
        await this.model.db.collection('branches').updateMany(
          { companyId: existing.companyId, _id: { $in: safe.branchIds.map((b: string) => new Types.ObjectId(b)) } },
          { $addToSet: { assignedStaffIds: String(id) } } as any,
        );
      }
    }
    return this.get(me, id);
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
    if (status !== 'active') {
      await this.revokeSessions(String(id), existing.companyId, 'status_changed');
    }
    return this.get({ companyId: existing.companyId, allBranches: true } as any, id);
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
      role: 'TENANT_ADMIN',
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
      role: 'DRIVER',
      status: 'active',
    });
  }

  async seedCustomer(
    companyId: string,
    email: string,
    phone: string,
    password: string,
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
      role: 'CUSTOMER',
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
      role: companyId === 'platform_global' ? 'SUPERADMIN' : 'STAFF',
      status: 'active',
    });
  }
}
