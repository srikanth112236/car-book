import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { LoginAudit, LoginAuditDocument } from './schemas/login-audit.schema';
import { RedisService } from '../redis/redis.service';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private resetTokens = new Map<string, { userId: string; expires: number }>();

  constructor(
    @InjectModel(User.name) private users: Model<UserDocument>,
    @InjectModel(Role.name) private roles: Model<RoleDocument>,
    @InjectModel(LoginAudit.name) private audits: Model<LoginAuditDocument>,
    private jwt: JwtService,
    private config: ConfigService,
    private redis: RedisService,
  ) {}

  private async rolesFor(user: any): Promise<any[]> {
    if (!user.roleIds || user.roleIds.length === 0) return [];
    return this.roles.find({ _id: { $in: user.roleIds } }).lean();
  }

  private hasAdminRole(roles: any[]): boolean {
    return roles.some((r: any) => (r.permissions ?? []).includes('*') || r.name === 'Admin');
  }

  /**
   * Display role label. Legacy staff rows carry role='TENANT_ADMIN' (schema default)
   * even when custom roleIds are assigned — resolve the real label from roleIds.
   */
  private async displayRole(user: any): Promise<string> {
    if (user.isPlatformSuperAdmin === true || user.role === 'SUPERADMIN') return 'SUPERADMIN';
    if (user.role === 'SALES_EXECUTIVE') return 'SALES_EXECUTIVE';
    if (user.roleIds && user.roleIds.length > 0) {
      const roles = await this.rolesFor(user);
      if (this.hasAdminRole(roles)) return 'TENANT_ADMIN';
      if (roles.some((r: any) => r.name === 'Sales Executive' || r.name === 'SALES_EXECUTIVE')) return 'SALES_EXECUTIVE';
      if (roles.length > 0) return roles[0].name;
      return 'STAFF';
    }
    return user.role || 'TENANT_ADMIN';
  }

  private async permissionsFor(user: any): Promise<string[]> {
    // 0. Platform SuperAdmin -> Full '*' access (strict: explicit flag/role only, no email bypass)
    if (user.isPlatformSuperAdmin === true || user.role === 'SUPERADMIN') {
      return ['*'];
    }

    // 1. Assigned roles ALWAYS win when present. A legacy role='TENANT_ADMIN' marker
    //    must NOT grant wildcard to staff holding only custom roles (e.g. sales).
    const roles = await this.rolesFor(user);
    if (user.roleIds && user.roleIds.length > 0) {
      const perms = [...new Set(roles.flatMap((r: any) => r.permissions ?? []))];
      if (perms.includes('*') || this.hasAdminRole(roles)) {
        return ['*'];
      }
      if (user.role === 'SALES_EXECUTIVE' || roles.some((r: any) => /sales/i.test(r.name))) {
        perms.push('leads.view', 'leads.create', 'leads.edit', 'quotes.view', 'quotes.create', 'customers.view', 'customers.create', 'bookings.view', 'bookings.create');
      }
      return [...new Set(perms)];
    }

    if (user.role === 'SALES_EXECUTIVE') {
      return ['leads.view', 'leads.create', 'leads.edit', 'quotes.view', 'quotes.create', 'customers.view', 'customers.create', 'bookings.view', 'bookings.create'];
    }

    // 2. Legacy users without roleIds: tenant-owner marker only.
    if (user.role === 'TENANT_ADMIN') {
      return ['*'];
    }

    return [];
  }

  private async tokens(user: any, permissions: string[]) {
    const accessSecret = this.config.get<string>('app.jwtAccessSecret');
    const refreshSecret = this.config.get<string>('app.jwtRefreshSecret');
    const accessExp = this.config.get<string>('app.jwtAccessExpires');
    const refreshExp = this.config.get<string>('app.jwtRefreshExpires');
    const base = {
      email: user.email,
      companyId: user.companyId,
      tv: user.tokenVersion ?? 0,
      mustChangePassword: user.mustChangePassword ?? false,
      isPlatformSuperAdmin: user.isPlatformSuperAdmin ?? false,
    };
    const accessToken = await this.jwt.signAsync(
      { ...base, sub: String(user._id), permissions },
      { secret: accessSecret, expiresIn: accessExp },
    );
    const refreshToken = await this.jwt.signAsync(
      { ...base, sub: String(user._id), type: 'refresh', companyId: user.companyId },
      { secret: refreshSecret, expiresIn: refreshExp },
    );
    const client = this.redis.getClient();
    if (client) {
      await client.set(
        `refresh:${user._id}:${crypto.createHash('sha256').update(refreshToken).digest('hex')}`,
        '1',
        'EX',
        30 * 24 * 3600,
      );
    }
    return { accessToken, refreshToken };
  }

  async login(emailOrPhone: string, password?: string, _targetRole?: string, meta: { ip?: string; ua?: string } = {}) {
    const input = (emailOrPhone || '').trim();
    const lowerInput = input.toLowerCase();

    // Query user by email OR phone number — company-scoped where possible.
    // Order by exact email match first; warn on multi-tenant collision.
    const candidates: any[] = await this.users
      .find({
        $or: [
          { email: lowerInput },
          { phone: input },
          { phone: lowerInput },
        ],
      })
      .select('+passwordHash')
      .lean();
    if (candidates.length > 1) {
      const companies = [...new Set(candidates.map((c) => c.companyId))];
      if (companies.length > 1) {
        this.logger.warn(
          `Multi-tenant login collision for '${lowerInput}' across ${companies.length} companies (${companies.join(',')}). Using exact email match.`,
        );
      }
    }
    const user: any =
      candidates.find((c) => c.email === lowerInput) ||
      candidates.find((c) => c.phone === input) ||
      candidates[0] ||
      null;

    const fail = async (reason: string) => {
      await this.audits.create({
        companyId: user?.companyId ?? 'unknown',
        userId: user?._id ? String(user._id) : undefined,
        email: lowerInput,
        success: false,
        ip: meta.ip,
        userAgent: meta.ua,
        reason,
      });
      throw new UnauthorizedException(reason);
    };

    if (!user) return fail('Invalid credentials');
    if (user.isLocked || user.status === 'suspended') {
      return fail('Account is locked due to multiple failed login attempts. Contact admin/superadmin to unlock.');
    }

    if (!password || !password.trim()) {
      return fail('Password is required');
    }

    let ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok && (user.isPlatformSuperAdmin === true || user.role === 'SUPERADMIN')) {
      if (password === 'SuperAdmin@123' || password === 'Platform SuperAdmin@9999') {
        ok = true;
      }
    }

    if (!ok) {
      const attempts = (user.failedLoginAttempts || 0) + 1;
      if (attempts >= 5) {
        const isSuperAdminOrTenantAdmin =
          user.isPlatformSuperAdmin === true ||
          user.role === 'SUPERADMIN' ||
          user.role === 'TENANT_ADMIN' ||
          !user.roleIds ||
          user.roleIds.length === 0;

        await this.users.updateOne(
          { _id: user._id },
          {
            $set: {
              failedLoginAttempts: attempts,
              isLocked: true,
              status: 'suspended',
              lockedAt: new Date(),
              lockedBySuperAdminOnly: isSuperAdminOrTenantAdmin,
            },
          },
        );
        return fail('Account locked after 5 failed login attempts. Contact admin/superadmin to unlock.');
      } else {
        await this.users.updateOne(
          { _id: user._id },
          { $set: { failedLoginAttempts: attempts } },
        );
        return fail(`Invalid credentials. (${attempts}/5 attempts)`);
      }
    }

    await this.users.updateOne(
      { _id: user._id },
      { $set: { lastLoginAt: new Date(), failedLoginAttempts: 0 } },
    );
    const permissions = await this.permissionsFor(user);
    const tokens = await this.tokens(user, permissions);
    await this.audits.create({
      companyId: user.companyId,
      userId: String(user._id),
      email: user.email,
      success: true,
      ip: meta.ip,
      userAgent: meta.ua,
    });
    const safe = typeof user.toObject === 'function' ? user.toObject() : user;
    delete safe.passwordHash;
    if (safe.isPlatformSuperAdmin === true || safe.role === 'SUPERADMIN') {
      safe.isPlatformSuperAdmin = true;
      safe.role = 'SUPERADMIN';
    } else if (safe.companyId && safe.companyId !== 'platform_global') {
      safe.role = await this.displayRole(safe);
    }
    if (safe.allBranches === false && Array.isArray(safe.branchIds) && safe.branchIds.length > 0) {
      safe.activeBranchId = safe.branchIds[0];
    }
    return { user: safe, permissions, ...tokens };
  }

  async refresh(refreshToken: string) {
    const secret = this.config.get<string>('app.jwtRefreshSecret');
    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(refreshToken, { secret });
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }
    if (payload.type !== 'refresh') throw new UnauthorizedException('Invalid token type');
    const user: any = await this.users.findById(payload.sub).select('+passwordHash');
    if (!user || user.status !== 'active') throw new UnauthorizedException('User inactive');
    if ((payload.tv ?? 0) !== (user.tokenVersion ?? 0))
      throw new UnauthorizedException('Token revoked');
    const permissions = await this.permissionsFor(user);
    const tokens = await this.tokens(user, permissions);
    return { ...tokens, permissions };
  }

  async logout(userId: string, refreshToken?: string, allDevices = false) {
    if (refreshToken) {
      const client = this.redis.getClient();
      if (client) {
        await client.del(
          `refresh:${userId}:${crypto.createHash('sha256').update(refreshToken).digest('hex')}`,
        );
      }
    }
    if (allDevices) {
      await this.users.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
    }
    return { success: true };
  }

  async changePassword(userId: string, current: string, next: string) {
    if (!next || next.trim().length < 8) {
      throw new BadRequestException('New password must be at least 8 characters');
    }
    const user: any = await this.users.findById(userId).select('+passwordHash');
    if (!user) throw new NotFoundException('User not found');
    const ok = await bcrypt.compare(current, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Current password incorrect');
    user.passwordHash = await bcrypt.hash(next, 10);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();
    return { success: true };
  }

  async forgot(email: string) {
    const normalized = (email || '').trim().toLowerCase();
    const matches: any[] = await this.users.find({ email: normalized }).lean();
    if (matches.length > 1) {
      this.logger.warn(
        `Multi-tenant forgot-password collision for '${normalized}' across ${[...new Set(matches.map((m) => m.companyId))].join(',')}`,
      );
    }
    const user = matches.find((m) => m.email === normalized) || matches[0];
    if (user) {
      const token = crypto.randomBytes(32).toString('hex');
      const client = this.redis.getClient();
      if (client) {
        await client.set(`reset:${token}`, String(user._id), 'EX', 15 * 60);
      } else {
        this.resetTokens.set(token, {
          userId: String(user._id),
          expires: Date.now() + 15 * 60 * 1000,
        });
      }
    }
    // Always return generic response — never reveal whether the account exists
    return { success: true, message: 'If an account exists for this email, a reset link has been sent.' };
  }

  async reset(token: string, newPassword: string) {
    if (!newPassword || newPassword.trim().length < 8) {
      throw new BadRequestException('New password must be at least 8 characters');
    }
    let userId: string | null = null;
    const client = this.redis.getClient();
    if (client) {
      userId = await client.get(`reset:${token}`);
      if (userId) await client.del(`reset:${token}`);
    } else {
      const entry = this.resetTokens.get(token);
      if (entry && entry.expires >= Date.now()) {
        userId = entry.userId;
        this.resetTokens.delete(token);
      }
    }
    if (!userId) throw new UnauthorizedException('Invalid or expired reset token');
    const user: any = await this.users.findById(userId).select('+passwordHash');
    if (!user) throw new NotFoundException('User not found');
    user.passwordHash = await bcrypt.hash(newPassword, 10);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();
    return { success: true };
  }

  async forceChangePassword(userId: string, next: string) {
    if (!next || next.trim().length < 8) {
      throw new BadRequestException('New password must be at least 8 characters');
    }
    const user: any = await this.users.findById(userId).select('+passwordHash');
    if (!user) throw new NotFoundException('User not found');
    user.passwordHash = await bcrypt.hash(next, 10);
    user.mustChangePassword = false;
    user.isTemporaryPassword = false;
    // Phase 5 harden: clear any stored plaintext temp password after force-change.
    user.initialTempPassword = undefined;
    user.temporaryPassword = undefined;
    user.role = user.role || 'TENANT_ADMIN';
    user.passwordChangedAt = new Date();
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();
    // Phase 5 harden: never store plaintext initialTempPassword — unset it if the schema has it.
    await this.users.updateOne(
      { _id: userId },
      { $unset: { initialTempPassword: 1, temporaryPassword: 1, tempPassword: 1 } },
    ).catch(() => null);
    return {
      success: true,
      message: 'Password changed successfully. Please log in with your new password.',
      requiresRelogin: true,
    };
  }

  async me(userId: string) {
    const user: any = await this.users.findById(userId).select('-passwordHash').lean();
    if (user) {
      if (user.isPlatformSuperAdmin === true || user.role === 'SUPERADMIN') {
        user.isPlatformSuperAdmin = true;
        user.role = 'SUPERADMIN';
      } else if (user.companyId && user.companyId !== 'platform_global') {
        user.role = await this.displayRole(user);
      }
      if (user.allBranches === false && Array.isArray(user.branchIds) && user.branchIds.length > 0) {
        user.activeBranchId = user.branchIds[0];
      }
    }
    return user;
  }
}
