import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { User, UserDocument } from '../users/schemas/user.schema';
import { Role, RoleDocument } from '../roles/schemas/role.schema';
import { LoginAudit, LoginAuditDocument } from './schemas/login-audit.schema';
import { WorkspaceMembership, WorkspaceMembershipDocument } from './schemas/workspace-membership.schema';
import { RedisService } from '../redis/redis.service';
import { generateRecoveryCodes, generateTotpSecret, otpauthUrl, verifyTotp } from './mfa.util';
import { normalizeRole, isPlatformAccount, PLATFORM_ROLES } from '../common/auth/roles';
import {
  invalidatePrincipalCache,
  registerPrincipalCacheRedisClient,
} from '../common/security/principal-status-check';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private resetTokens = new Map<string, { userId: string; expires: number }>();

  constructor(
    @InjectModel(User.name) private users: Model<UserDocument>,
    @InjectModel(Role.name) private roles: Model<RoleDocument>,
    @InjectModel(LoginAudit.name) private audits: Model<LoginAuditDocument>,
    @InjectModel(WorkspaceMembership.name) private memberships: Model<WorkspaceMembershipDocument>,
    private jwt: JwtService,
    private config: ConfigService,
    private redis: RedisService,
  ) {}

  private async rolesFor(user: any, roleIdsOverride?: string[]): Promise<any[]> {
    const roleIds = roleIdsOverride ?? user.roleIds ?? [];
    if (!roleIds || roleIds.length === 0) return [];
    return this.roles.find({ _id: { $in: roleIds } }).lean();
  }

  private hasAdminRole(roles: any[]): boolean {
    return roles.some((r: any) => (r.permissions ?? []).includes('*') || r.name === 'Admin');
  }

  /** Legacy owner check: only the tenant's registered admin gets the wildcard. */
  private async isTenantOwner(user: any): Promise<boolean> {
    if (!user?.companyId) return false;
    const tenant: any = await this.users.db.collection('tenants').findOne(
      { companyId: user.companyId },
      { projection: { adminUserId: 1, adminEmail: 1 } },
    );
    if (!tenant) return false;
    return (
      String(tenant.adminUserId || '') === String(user._id) ||
      (tenant.adminEmail &&
        String(tenant.adminEmail).toLowerCase() === String(user.email || '').toLowerCase())
    );
  }

  /**
   * Display role label. Legacy staff rows carry role='TENANT_ADMIN' (schema default)
   * even when custom roleIds are assigned — resolve the real label from roleIds.
   */
  private async displayRole(user: any, roleIdsOverride?: string[]): Promise<string> {
    const platformAccount = isPlatformAccount(user.companyId, user.isPlatformSuperAdmin === true);
    if (user.isPlatformSuperAdmin === true || (platformAccount && user.role === 'SUPERADMIN')) return 'SUPERADMIN';
    if (user.role === 'SALES_EXECUTIVE') return 'SALES_EXECUTIVE';
    if (user.role === 'CUSTOMER') return 'CUSTOMER';
    const roleIds = roleIdsOverride ?? user.roleIds;
    if (roleIds && roleIds.length > 0) {
      const roles = await this.rolesFor(user, roleIds);
      if (this.hasAdminRole(roles)) return 'TENANT_ADMIN';
      if (roles.some((r: any) => r.name === 'Sales Executive' || r.name === 'SALES_EXECUTIVE')) return 'SALES_EXECUTIVE';
      if (roles.length > 0) {
        const name = String(roles[0].name || 'STAFF');
        if (!platformAccount && (PLATFORM_ROLES as readonly string[]).includes(String(normalizeRole(name)))) {
          return 'STAFF';
        }
        return name;
      }
      return 'STAFF';
    }
    const fallback = user.role || 'STAFF';
    if (!platformAccount && (PLATFORM_ROLES as readonly string[]).includes(String(normalizeRole(fallback)))) {
      return 'STAFF';
    }
    return fallback;
  }

  private async permissionsFor(user: any, roleIdsOverride?: string[]): Promise<string[]> {
    const platformAccount = isPlatformAccount(user.companyId, user.isPlatformSuperAdmin === true);
    // 0. Platform SuperAdmin -> Full '*' access (explicit flag or platform workspace only)
    if (user.isPlatformSuperAdmin === true || (platformAccount && user.role === 'SUPERADMIN')) {
      return ['*'];
    }

    // 1. Assigned roles ALWAYS win when present. A legacy role='TENANT_ADMIN' marker
    //    must NOT grant wildcard to staff holding only custom roles (e.g. sales).
    const roleIds = roleIdsOverride ?? user.roleIds;
    const roles = await this.rolesFor(user, roleIds);
    if (roleIds && roleIds.length > 0) {
      const perms = [...new Set(roles.flatMap((r: any) => r.permissions ?? []))];
      if (perms.includes('*') || this.hasAdminRole(roles)) {
        return ['*'];
      }
      if (user.role === 'SALES_EXECUTIVE' || roles.some((r: any) => /sales/i.test(r.name))) {
        perms.push(
          'leads.view', 'leads.create', 'leads.edit', 'leads.assign',
          'customers.view', 'customers.create', 'customers.edit',
          'bookings.view', 'bookings.create',
          'quotes.view', 'quotes.create',
          'notifications.view', 'branches.view',
        );
      }
      return [...new Set(perms)];
    }

    if (user.role === 'SALES_EXECUTIVE') {
      return [
        'leads.view', 'leads.create', 'leads.edit', 'leads.assign',
        'customers.view', 'customers.create', 'customers.edit',
        'bookings.view', 'bookings.create',
        'quotes.view', 'quotes.create',
        'notifications.view', 'branches.view',
      ];
    }

    // 2. Legacy owner rows without roleIds: wildcard only for the registered
    // tenant admin. A role-less driver/customer must never inherit admin.
    if (user.role === 'TENANT_ADMIN' && (await this.isTenantOwner(user))) {
      return ['*'];
    }

    return [];
  }

  /** Resolve and persist the Driver/Customer profile linked to this login. */
  private async resolvePrincipalLinks(user: any) {
    const companyId = user?.companyId;
    if (!companyId) return;
    const role = String(user.role || '').toUpperCase();
    const db = this.users.db;

    if (role === 'DRIVER' && !user.driverId) {
      const contactOr: any[] = [];
      if (user.email) contactOr.push({ email: String(user.email).toLowerCase() });
      if (user.phone) contactOr.push({ phone: user.phone });
      const driver: any = await db.collection('drivers').findOne(
        {
          companyId,
          status: { $ne: 'deleted' },
          $or: [
            { userId: String(user._id) },
            ...(contactOr.length
              ? [{ userId: { $exists: false }, $or: contactOr }]
              : []),
          ],
        },
        { projection: { _id: 1 } },
      );
      if (driver?._id) {
        user.driverId = String(driver._id);
        await Promise.all([
          this.users.updateOne({ _id: user._id }, { $set: { driverId: String(driver._id) } }),
          db.collection('drivers').updateOne({ _id: driver._id }, { $set: { userId: String(user._id) } }),
        ]).catch(() => null);
      }
    }

    if ((role === 'VENDOR_ADMIN' || role === 'VENDOR_STAFF') && !user.sellerId) {
      const seller: any = await db.collection('marketplace_sellers').findOne(
        { vendorUserIds: String(user._id) },
        { projection: { sellerId: 1 } },
      );
      if (seller?.sellerId) user.sellerId = String(seller.sellerId);
    }

    if (role === 'CUSTOMER' && !user.customerId) {      const email = user.email ? String(user.email).toLowerCase() : '';
      const phone = user.phone ? String(user.phone) : '';
      let customer: any = await db.collection('customers').findOne(
        { companyId, userId: String(user._id) },
        { projection: { _id: 1 } },
      );
      if (!customer && email) {
        customer = await db.collection('customers').findOne(
          { companyId, email, userId: { $exists: false } },
          { projection: { _id: 1 } },
        );
      }
      if (!customer && phone) {
        customer = await db.collection('customers').findOne(
          { companyId, phone, userId: { $exists: false } },
          { projection: { _id: 1 } },
        );
      }
      if (customer?._id) {
        user.customerId = String(customer._id);
        await Promise.all([
          this.users.updateOne({ _id: user._id }, { $set: { customerId: String(customer._id) } }),
          db.collection('customers').updateOne(
            { _id: customer._id },
            { $set: { userId: String(user._id) } },
          ),
        ]).catch(() => null);
      }
    }
  }

  private async tokens(
    user: any,
    permissions: string[],
    ctx?: { companyId?: string; roleIds?: string[]; branchIds?: string[]; allBranches?: boolean },
  ) {
    const accessSecret = this.config.get<string>('app.jwtAccessSecret');
    const refreshSecret = this.config.get<string>('app.jwtRefreshSecret');
    const accessExp = this.config.get<string>('app.jwtAccessExpires');
    const refreshExp = this.config.get<string>('app.jwtRefreshExpires');
    const companyId = ctx?.companyId ?? user.companyId;
    const branchIds = (ctx?.branchIds ?? (Array.isArray(user.branchIds) ? user.branchIds.map(String) : []));
    const allBranches = ctx?.allBranches ?? (user.allBranches ?? false);
    const platformAccount = isPlatformAccount(companyId, user.isPlatformSuperAdmin === true);
    const normalizedRole = normalizeRole(user.role, user.isPlatformSuperAdmin === true);
    const tokenRole =
      !platformAccount && (PLATFORM_ROLES as readonly string[]).includes(normalizedRole)
        ? 'STAFF'
        : normalizedRole;
    const base = {
      email: user.email,
      phone: user.phone,
      companyId,
      tv: user.tokenVersion ?? 0,
      mustChangePassword: user.mustChangePassword ?? false,
      isPlatformSuperAdmin: user.isPlatformSuperAdmin ?? false,
      role: tokenRole,
      roleIds: (ctx?.roleIds ?? user.roleIds ?? []).map(String),
      branchIds,
      allBranches,
      activeBranchId: user.activeBranchId ?? 'all',
      driverId: user.driverId,
      customerId: user.customerId,
      sellerId: user.sellerId,
      isVendor: tokenRole === 'VENDOR_ADMIN' || tokenRole === 'VENDOR_STAFF',
      isDriver: tokenRole === 'DRIVER' || Boolean(user.driverId),
      isCustomer: tokenRole === 'CUSTOMER' || Boolean(user.customerId),
    };
    const accessToken = await this.jwt.signAsync(
      { ...base, sub: String(user._id), permissions },
      { secret: accessSecret, expiresIn: accessExp as JwtSignOptions['expiresIn'] },
    );
    const refreshToken = await this.jwt.signAsync(
      { ...base, sub: String(user._id), type: 'refresh', companyId },
      { secret: refreshSecret, expiresIn: refreshExp as JwtSignOptions['expiresIn'] },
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

  /** Every workspace this identity can access, with per-workspace roles. */
  async workspacesFor(user: any): Promise<any[]> {
    if (isPlatformAccount(user.companyId, user.isPlatformSuperAdmin === true)) {
      return [{
        companyId: 'platform_global',
        name: 'Platform Console',
        status: 'active',
        roleIds: (user.roleIds ?? []).map(String),
        branchIds: [],
        allBranches: true,
        isOwner: true,
        isPlatform: true,
      }];
    }

    const memberships: any[] = await this.memberships
      .find({ userId: String(user._id), status: 'active' })
      .sort({ createdAt: 1 })
      .lean();

    if (memberships.length > 0) {
      const companyIds = memberships.map((m) => m.companyId);
      const tenants: any[] = await this.users.db
        .collection('tenants')
        .find({ companyId: { $in: companyIds } })
        .project({ name: 1, companyId: 1, status: 1, slug: 1 })
        .toArray();
      const byCompany = new Map(tenants.map((t) => [String(t.companyId), t]));
      return memberships.map((m) => {
        const t: any = byCompany.get(String(m.companyId));
        return {
          companyId: m.companyId,
          name: t?.name || m.companyId,
          slug: t?.slug,
          status: t?.status || 'unknown',
          roleIds: (m.roleIds ?? []).map(String),
          branchIds: (m.branchIds ?? []).map(String),
          allBranches: Boolean(m.allBranches),
          isOwner: Boolean(m.isOwner),
          isLegacy: false,
        };
      });
    }

    // Legacy (pre-membership) single-workspace identity.
    if (user.companyId) {
      const t: any = await this.users.db
        .collection('tenants')
        .findOne({ companyId: user.companyId }, { projection: { name: 1, status: 1, slug: 1 } });
      return [{
        companyId: user.companyId,
        name: t?.name || user.companyId,
        slug: t?.slug,
        status: t?.status || 'unknown',
        roleIds: (user.roleIds ?? []).map(String),
        branchIds: (user.branchIds ?? []).map(String),
        allBranches: Boolean(user.allBranches),
        isOwner: true,
        isLegacy: true,
      }];
    }
    return [];
  }

  async login(emailOrPhone: string, password?: string, _targetRole?: string, meta: { ip?: string; ua?: string } = {}, companyId?: string, mfaToken?: string, companySlug?: string) {
    const input = (emailOrPhone || '').trim();
    const lowerInput = input.toLowerCase();

    // Workspace links (e.g. /customer/login?company=<slug>) pin the login to one
    // tenant without exposing the opaque companyId in the URL.
    if (!companyId && companySlug && String(companySlug).trim()) {
      const slug = String(companySlug).trim().toLowerCase();
      const tenant: any = await this.users.db
        .collection('tenants')
        .findOne({ slug }, { projection: { companyId: 1 } });
      if (!tenant?.companyId) {
        throw new BadRequestException('No workspace matches that company link. Check the link or sign in with your email.');
      }
      companyId = String(tenant.companyId);
    }

    // Query user by email OR phone number — company-scoped where possible.
    // Order by exact email match first; warn on multi-tenant collision.
    const candidates: any[] = await this.users
      .find({
        ...(companyId ? { companyId } : {}),
        $or: [
          { email: lowerInput },
          { phone: input },
          { phone: lowerInput },
        ],
      })
      .select('+passwordHash +mfaSecret +mfaRecoveryCodeHashes')
      .lean();
    let user: any = null;
    {
      const companies = [...new Set(candidates.map((c) => String(c.companyId)))];
      if (!companyId && companies.length > 1 && password?.trim()) {
        // Same email/phone registered as separate users in multiple tenants.
        // Only reveal the workspace picker after the password proves a match
        // for at least one tenant's account (same posture for staff and
        // customer portal logins); one match simply signs in to that tenant.
        const exactEmail = candidates.filter((c) => c.email === lowerInput);
        const pool = (exactEmail.length ? exactEmail : candidates).filter(
          (c, i, arr) => arr.findIndex((x) => String(x.companyId) === String(c.companyId)) === i,
        );
        const matches: any[] = [];
        for (const cand of pool) {
          if (cand.passwordHash && (await bcrypt.compare(password, cand.passwordHash))) matches.push(cand);
        }
        if (matches.length > 0) {
          if (!mfaToken && matches.some((c) => c.mfaEnabled)) return { requiresMfa: true };
          const usable = mfaToken
            ? matches.filter(
                (c) =>
                  !c.mfaEnabled ||
                  verifyTotp(c.mfaSecret || '', mfaToken) ||
                  (Array.isArray(c.mfaRecoveryCodeHashes) &&
                    c.mfaRecoveryCodeHashes.includes(
                      crypto.createHash('sha256').update(String(mfaToken).trim().toUpperCase()).digest('hex'),
                    )),
              )
            : matches;
          if (usable.length > 1) {
            const seen = new Set<string>();
            const workspaces: any[] = [];
            for (const m of usable) {
              for (const w of await this.workspacesFor(m)) {
                if (!seen.has(String(w.companyId))) {
                  seen.add(String(w.companyId));
                  workspaces.push(w);
                }
              }
            }
            if (workspaces.length > 1) {
              return {
                requiresWorkspaceSelection: true,
                code: 'AMBIGUOUS_WORKSPACE',
                message: 'This email is linked to more than one workspace. Choose a workspace to continue.',
                workspaces,
                user: { id: String(usable[0]._id), name: usable[0].name, email: usable[0].email },
              };
            }
          }
          if (usable.length === 1) user = usable[0];
        }
      }
    }
    if (!user) {
      user =
        candidates.find((c) => c.email === lowerInput) ||
        candidates.find((c) => c.phone === input) ||
        candidates[0] ||
        null;
    }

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

    if (!user) return fail('Invalid email or password');
    if (user.status !== 'active') {
      return fail('Account is not active. Contact your administrator.');
    }
    if (user.isLocked) {
      const lockMs = 15 * 60 * 1000;
      const lockedAt = user.lockedAt ? new Date(user.lockedAt).getTime() : 0;
      if (!lockedAt || Date.now() - lockedAt >= lockMs) {
        // Temporary lockout expired: allow the attempt and reset the counter.
        await this.users.updateOne(
          { _id: user._id },
          { $set: { isLocked: false, failedLoginAttempts: 0 }, $unset: { lockedAt: 1 } },
        );
        user.isLocked = false;
        user.failedLoginAttempts = 0;
      } else {
        const mins = Math.max(1, Math.ceil((lockMs - (Date.now() - lockedAt)) / 60000));
        return fail(`Too many failed attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`);
      }
    }

    if (!password || !password.trim()) {
      return fail('Password is required');
    }

    const ok = await bcrypt.compare(password, user.passwordHash);

    if (!ok) {
      const attempts = (user.failedLoginAttempts || 0) + 1;
      if (attempts >= 5) {
        await this.users.updateOne(
          { _id: user._id },
          {
            $set: {
              failedLoginAttempts: attempts,
              isLocked: true,
              lockedAt: new Date(),
              lockedBySuperAdminOnly: false,
            },
          },
        );
        return fail('Too many failed attempts. Account locked for 15 minutes.');
      } else {
        await this.users.updateOne(
          { _id: user._id },
          { $set: { failedLoginAttempts: attempts } },
        );
        return fail(`Invalid credentials. (${attempts}/5 attempts)`);
      }
    }

    // Customer portal self-signup accounts must verify their email before
    // login, independent of the staff/workspace AUTH_REQUIRE_EMAIL_VERIFICATION flag.
    if (
      String(user.role || '').toUpperCase() === 'CUSTOMER' &&
      user.emailVerified === false
    ) {
      return fail('Email verification is required before signing in. Check your inbox for the verification link.');
    }

    // Multi-factor verification (after the password is proven correct).
    if (user.mfaEnabled) {
      if (!mfaToken) {
        return { requiresMfa: true };
      }
      const validTotp = verifyTotp(user.mfaSecret || '', mfaToken);
      let validRecovery = false;
      if (!validTotp && Array.isArray(user.mfaRecoveryCodeHashes)) {
        const hash = crypto.createHash('sha256').update(String(mfaToken).trim().toUpperCase()).digest('hex');
        validRecovery = user.mfaRecoveryCodeHashes.includes(hash);
        if (validRecovery) {
          user.mfaRecoveryCodeHashes = user.mfaRecoveryCodeHashes.filter((h: string) => h !== hash);
          await this.users.updateOne(
            { _id: user._id },
            { $set: { mfaRecoveryCodeHashes: user.mfaRecoveryCodeHashes } },
          );
        }
      }
      if (!validTotp && !validRecovery) {
        return fail('Invalid authenticator code');
      }
    }

    if (
      process.env.AUTH_REQUIRE_EMAIL_VERIFICATION === 'true' &&
      user.emailVerified === false &&
      user.role !== 'SUPERADMIN'
    ) {
      return fail('Email verification is required before signing in. Check your inbox for the verification link.');
    }

    const workspaces = await this.workspacesFor(user);
    if (workspaces.length === 0) {
      return fail('No workspace is linked to this account');
    }
    let active: any = workspaces[0];
    if (companyId) {
      active = workspaces.find((w) => String(w.companyId) === String(companyId));
      if (!active) return fail('Workspace access denied');
    } else if (workspaces.length > 1) {
      // Never silently pick one business when the identity owns several —
      // staff and customer portal logins both get a workspace picker.
      return {
        requiresWorkspaceSelection: true,
        code: 'AMBIGUOUS_WORKSPACE',
        message: 'This account belongs to more than one workspace. Choose a workspace to continue.',
        workspaces,
        user: { id: String(user._id), name: user.name, email: user.email },
      };
    }

    if (
      process.env.AUTH_REQUIRE_PLAN_PAYMENT === 'true' &&
      active.companyId &&
      active.companyId !== 'platform_global' &&
      user.role !== 'SUPERADMIN'
    ) {
      const tenant: any = await this.users.db.collection('tenants').findOne(
        { companyId: active.companyId },
        { projection: { status: 1 } },
      );
      if (tenant?.status === 'trial_pending_payment') {
        return fail('Your workspace is awaiting plan payment. Complete billing setup before signing in.');
      }
    }

    await this.users.updateOne(
      { _id: user._id },
      {
        $set: {
          lastLoginAt: new Date(),
          failedLoginAttempts: 0,
          isLocked: false,
        },
        $unset: { lockedAt: 1 },
      },
    );
    const permissions = await this.permissionsFor(user, active.roleIds);
    await this.resolvePrincipalLinks(user);
    const tokens = await this.tokens(user, permissions, active);
    await this.audits.create({
      companyId: active.companyId,
      userId: String(user._id),
      email: user.email,
      success: true,
      ip: meta.ip,
      userAgent: meta.ua,
    });
    const safe = typeof user.toObject === 'function' ? user.toObject() : { ...user };
    delete safe.passwordHash;
    safe.companyId = active.companyId;
    safe.companyName = active.name;
    safe.activeCompanyId = active.companyId;
    safe.tenantStatus = active.status;
    safe.roleIds = active.roleIds;
    safe.branchIds = active.branchIds;
    safe.allBranches = active.allBranches;
    safe.workspaceOwner = active.isOwner;
    if (safe.isPlatformSuperAdmin === true || safe.role === 'SUPERADMIN') {
      safe.isPlatformSuperAdmin = true;
      safe.role = 'SUPERADMIN';
    } else {
      safe.role = await this.displayRole(safe, active.roleIds);
    }
    if (safe.allBranches === false && Array.isArray(safe.branchIds) && safe.branchIds.length > 0) {
      safe.activeBranchId = safe.branchIds[0];
    }
    safe.isDriver = safe.role === 'DRIVER' || safe.isDriver === true || Boolean(safe.driverId);
    safe.isCustomer = safe.role === 'CUSTOMER' || safe.isCustomer === true || Boolean(safe.customerId);
    return { user: safe, permissions, workspaces, activeCompanyId: active.companyId, ...tokens };
  }

  async issueSessionForCustomerUser(user: any) {
    const workspaces = await this.workspacesFor(user);
    if (workspaces.length === 0) {
      throw new UnauthorizedException('No workspace is linked to this account');
    }
    const active = workspaces[0];
    const permissions = await this.permissionsFor(user, active.roleIds);
    await this.resolvePrincipalLinks(user);
    const tokens = await this.tokens(user, permissions, active);
    const safe = typeof user.toObject === 'function' ? user.toObject() : { ...user };
    delete safe.passwordHash;
    safe.companyId = active.companyId;
    safe.companyName = active.name;
    safe.activeCompanyId = active.companyId;
    safe.isCustomer = true;
    return { user: safe, permissions, workspaces, activeCompanyId: active.companyId, ...tokens };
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
    // Rotation: atomically verify and consume the presented refresh token
    // BEFORE issuing new tokens so replayed or revoked tokens fail closed.
    const client = this.redis.getClient();
    const refreshKey = `refresh:${user._id}:${crypto.createHash('sha256').update(String(refreshToken)).digest('hex')}`;
    if (client) {
      let consumed: string | null = null;
      if (typeof (client as any).getdel === 'function') {
        consumed = await (client as any).getdel(refreshKey);
      } else {
        consumed = await client.get(refreshKey);
        if (consumed) {
          const deleted = await client.del(refreshKey);
          if (!deleted) consumed = null;
        }
      }
      if (!consumed) {
        await this.evictUserPrincipalCache(String(user._id));
        throw new UnauthorizedException('Refresh token revoked or already used');
      }
    }
    const workspaces = await this.workspacesFor(user);
    const active = workspaces.find((w) => String(w.companyId) === String(payload.companyId)) || workspaces[0];
    if (!active) throw new UnauthorizedException('No active workspace');
    const permissions = await this.permissionsFor(user, active.roleIds);
    await this.resolvePrincipalLinks(user);
    const tokens = await this.tokens(user, permissions, active);
    return { ...tokens, permissions, workspaces, activeCompanyId: active.companyId };
  }

  /** Switch the active business workspace; membership + tenant are re-checked. */
  async switchWorkspace(userId: string, companyId: string) {
    const user: any = await this.users.findById(userId).select('+passwordHash');
    if (!user || user.status !== 'active') throw new UnauthorizedException('User inactive');
    const workspaces = await this.workspacesFor(user);
    const active = workspaces.find((w) => String(w.companyId) === String(companyId));
    if (!active) throw new ForbiddenException('Workspace access denied');
    if (['suspended', 'expired_wiped', 'trial_expired'].includes(String(active.status))) {
      throw new ForbiddenException('Workspace is not active');
    }
    const permissions = await this.permissionsFor(user, active.roleIds);
    await this.resolvePrincipalLinks(user);
    const tokens = await this.tokens(user, permissions, active);
    await this.audits.create({
      companyId: active.companyId,
      userId: String(user._id),
      email: user.email,
      success: true,
      ip: 'workspace-switch',
      userAgent: 'Workspace switcher',
      reason: `Switched to workspace ${active.name}`,
    });
    const safe: any = user.toObject();
    delete safe.passwordHash;
    safe.companyId = active.companyId;
    safe.companyName = active.name;
    safe.activeCompanyId = active.companyId;
    safe.tenantStatus = active.status;
    safe.roleIds = active.roleIds;
    safe.branchIds = active.branchIds;
    safe.allBranches = active.allBranches;
    safe.role = await this.displayRole(safe, active.roleIds);
    return { user: safe, permissions, workspaces, activeCompanyId: active.companyId, ...tokens };
  }

  private async evictUserPrincipalCache(userId: string) {
    const client = this.redis?.getClient?.();
    if (client) registerPrincipalCacheRedisClient(client);
    await invalidatePrincipalCache('user', userId);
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
      await this.evictUserPrincipalCache(String(userId));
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
    await this.evictUserPrincipalCache(String(user._id));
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
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const isProd = (process.env.NODE_ENV || '').toLowerCase() === 'production';
      const client = this.redis.getClient();
      if (client) {
        await client.set(`reset:${tokenHash}`, String(user._id), 'EX', 15 * 60);
      } else if (!isProd) {
        this.resetTokens.set(tokenHash, {
          userId: String(user._id),
          expires: Date.now() + 15 * 60 * 1000,
        });
      } else {
        this.logger.error('Redis unavailable in production; cannot persist password reset token');
      }
      if (!isProd) {
        await this.users.db.collection('dev_email_outbox').updateOne(
          { email: normalized, purpose: 'password_reset' },
          {
            $set: {
              email: normalized,
              purpose: 'password_reset',
              token,
              expiresAt: new Date(Date.now() + 15 * 60 * 1000),
              updatedAt: new Date(),
            },
          },
          { upsert: true },
        );
      }
    }
    // Always return generic response — never reveal whether the account exists
    return { success: true, message: 'If an account exists for this email, a reset link has been sent.' };
  }

  async getDevResetToken(rawEmail?: string) {
    if ((process.env.NODE_ENV || '').toLowerCase() === 'production') {
      throw new NotFoundException('Not found');
    }
    const email = String(rawEmail ?? '').trim().toLowerCase();
    if (!email || !email.includes('@')) {
      throw new BadRequestException('email is required');
    }
    const row: any = await this.users.db
      .collection('dev_email_outbox')
      .findOne({ email, purpose: 'password_reset' });
    if (!row?.token) {
      throw new NotFoundException('No dev password reset token found for this address');
    }
    const expiresAt = row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt);
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      throw new NotFoundException('Dev password reset token has expired');
    }
    return { email, token: String(row.token), expiresAt: expiresAt.toISOString() };
  }

  async verifyEmail(token: string) {
    const clean = String(token || '').trim();
    if (!/^[a-f0-9]{64}$/i.test(clean)) {
      throw new BadRequestException('Invalid verification token');
    }
    const tokenHash = crypto.createHash('sha256').update(clean).digest('hex');
    const user: any = await this.users.findOne({
      emailVerificationTokenHash: tokenHash,
      emailVerificationExpiresAt: { $gt: new Date() },
    });
    if (!user) throw new BadRequestException('Verification token is invalid or expired');
    user.emailVerified = true;
    user.emailVerificationTokenHash = undefined;
    user.emailVerificationExpiresAt = undefined;
    await user.save();
    return { success: true, message: 'Email verified. You can sign in now.' };
  }

  async acceptInvite(token: string, newPassword: string) {
    if (!newPassword || newPassword.trim().length < 8) {
      throw new BadRequestException('New password must be at least 8 characters');
    }
    const clean = String(token || '').trim();
    if (!/^[a-f0-9]{64}$/i.test(clean)) throw new BadRequestException('Invalid invite token');
    const hash = crypto.createHash('sha256').update(clean).digest('hex');
    const user: any = await this.users.findOne({
      inviteTokenHash: hash,
      inviteExpiresAt: { $gt: new Date() },
    }).select('+passwordHash');
    if (!user) throw new BadRequestException('Invite is invalid or expired');
    user.passwordHash = await bcrypt.hash(newPassword.trim(), 10);
    user.mustChangePassword = false;
    user.isTemporaryPassword = false;
    user.emailVerified = true;
    user.inviteTokenHash = undefined;
    user.inviteExpiresAt = undefined;
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();
    await this.users.updateOne(
      { _id: user._id },
      { $unset: { inviteTokenHash: 1, inviteExpiresAt: 1, emailVerificationTokenHash: 1 } },
    );
    return { success: true, message: 'Account activated. You can sign in now.' };
  }

  async reset(token: string, newPassword: string) {
    if (!newPassword || newPassword.trim().length < 8) {
      throw new BadRequestException('New password must be at least 8 characters');
    }
    let userId: string | null = null;
    const tokenHash = crypto.createHash('sha256').update(String(token || '')).digest('hex');
    const isProd = (process.env.NODE_ENV || '').toLowerCase() === 'production';
    const client = this.redis.getClient();
    if (client) {
      const resetKey = `reset:${tokenHash}`;
      if (typeof (client as any).getdel === 'function') {
        userId = await (client as any).getdel(resetKey);
      } else {
        userId = await client.get(resetKey);
        if (userId) {
          const deleted = await client.del(resetKey);
          if (!deleted) userId = null;
        }
      }
    } else if (!isProd) {
      const entry = this.resetTokens.get(tokenHash);
      if (entry && entry.expires >= Date.now()) {
        userId = entry.userId;
        this.resetTokens.delete(tokenHash);
      }
    }
    if (!userId) throw new UnauthorizedException('Invalid or expired reset token');
    const user: any = await this.users.findById(userId).select('+passwordHash');
    if (!user) throw new NotFoundException('User not found');
    user.passwordHash = await bcrypt.hash(newPassword, 10);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();
    await this.evictUserPrincipalCache(String(user._id));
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
    await this.evictUserPrincipalCache(String(user._id));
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

  async mfaStatus(userId: string) {
    const user: any = await this.users.findById(userId).select('mfaEnabled mfaEnabledAt').lean();
    return { enabled: Boolean(user?.mfaEnabled), enabledAt: user?.mfaEnabledAt ?? null };
  }

  async mfaSetup(userId: string) {
    const user: any = await this.users.findById(userId).lean();
    if (!user) throw new NotFoundException('User not found');
    if (user.mfaEnabled) throw new BadRequestException('MFA is already enabled');
    const secret = generateTotpSecret();
    await this.users.updateOne({ _id: userId }, { $set: { mfaPendingSecret: secret } });
    return {
      secret,
      otpauthUrl: otpauthUrl('Kwiqdo', user.email, secret),
      digits: 6,
      period: 30,
    };
  }

  async mfaEnable(userId: string, token: string) {
    const user: any = await this.users
      .findById(userId)
      .select('+mfaPendingSecret +mfaSecret +mfaRecoveryCodeHashes');
    if (!user) throw new NotFoundException('User not found');
    if (user.mfaEnabled) throw new BadRequestException('MFA is already enabled');
    if (!user.mfaPendingSecret) throw new BadRequestException('Start MFA setup first');
    if (!verifyTotp(user.mfaPendingSecret, token)) {
      throw new BadRequestException('Invalid authenticator code');
    }
    const recoveryCodes = generateRecoveryCodes();
    const hashes = recoveryCodes.map((c) =>
      crypto.createHash('sha256').update(c).digest('hex'),
    );
    await this.users.updateOne(
      { _id: userId },
      {
        $set: {
          mfaEnabled: true,
          mfaSecret: user.mfaPendingSecret,
          mfaRecoveryCodeHashes: hashes,
          mfaEnabledAt: new Date(),
        },
        $unset: { mfaPendingSecret: 1 },
      },
    );
    return { success: true, recoveryCodes };
  }

  async mfaDisable(userId: string, password: string) {
    const user: any = await this.users.findById(userId).select('+passwordHash');
    if (!user) throw new NotFoundException('User not found');
    const ok = password ? await bcrypt.compare(password, user.passwordHash) : false;
    if (!ok) throw new UnauthorizedException('Password incorrect');
    await this.users.updateOne(
      { _id: userId },
      {
        $set: { mfaEnabled: false },
        $unset: { mfaSecret: 1, mfaPendingSecret: 1, mfaRecoveryCodeHashes: 1, mfaEnabledAt: 1 },
      },
    );
    return { success: true };
  }

  async me(userId: string, companyId?: string) {
    const user: any = await this.users.findById(userId).select('-passwordHash').lean();
    if (user) {
      await this.resolvePrincipalLinks(user);
      const workspaces = await this.workspacesFor(user);
      const active = workspaces.find((w) => String(w.companyId) === String(companyId)) || workspaces[0];
      if (active) {
        user.companyId = active.companyId;
        user.companyName = active.name;
        user.activeCompanyId = active.companyId;
        user.tenantStatus = active.status;
        user.roleIds = active.roleIds;
        user.branchIds = active.branchIds;
        user.allBranches = active.allBranches;
      }
      if (user.isPlatformSuperAdmin === true || user.role === 'SUPERADMIN') {
        user.isPlatformSuperAdmin = true;
        user.role = 'SUPERADMIN';
      } else if (user.companyId && user.companyId !== 'platform_global') {
        user.role = await this.displayRole(user, active?.roleIds);
      }
      if (user.allBranches === false && Array.isArray(user.branchIds) && user.branchIds.length > 0) {
        user.activeBranchId = user.branchIds[0];
      }
      user.isDriver = user.role === 'DRIVER' || Boolean(user.driverId);
      user.isCustomer = user.role === 'CUSTOMER' || Boolean(user.customerId);
      user.workspaces = workspaces;
    }
    return user;
  }
}
