import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY } from '../decorators/auth.decorators';
import { tenantCache } from '../security/tenant-cache';
import { roleCache } from '../security/role-cache';
import { accessTokenFromCookie, csrfFromCookie, csrfHeader } from '../../auth/auth-cookies';
import { isPlatformAccount, isSalesRole, normalizeRole, PLATFORM_ROLES } from '../auth/roles';
import { User, UserDocument } from '../../users/schemas/user.schema';
import { Role, RoleDocument } from '../../roles/schemas/role.schema';
import { Tenant, TenantDocument } from '../../tenants/schemas/tenant.schema';
import { WorkspaceMembership, WorkspaceMembershipDocument } from '../../auth/schemas/workspace-membership.schema';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private jwt: JwtService,
    private config: ConfigService,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Role.name) private roleModel: Model<RoleDocument>,
    @InjectModel(Tenant.name) private tenantModel: Model<TenantDocument>,
    @InjectModel(WorkspaceMembership.name) private membershipModel: Model<WorkspaceMembershipDocument>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    // ApiKeyGuard runs globally before this guard for @AllowApiKey routes and
    // has already attached the synthetic API-client identity.
    if (req.user?.isApiKey) return true;
    const header = req.headers.authorization as string | undefined;
    const cookieToken = accessTokenFromCookie(req);
    const usingCookie = !header?.startsWith('Bearer ') && Boolean(cookieToken);
    if (!header?.startsWith('Bearer ') && !cookieToken) {
      throw new UnauthorizedException('Missing bearer token');
    }
    if (usingCookie) {
      const method = String(req.method || 'GET').toUpperCase();
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        const cookieCsrf = csrfFromCookie(req);
        const headerCsrf = csrfHeader(req);
        if (!cookieCsrf || !headerCsrf || cookieCsrf !== headerCsrf) {
          throw new ForbiddenException('CSRF token missing or invalid');
        }
      }
    }
    const token = header?.startsWith('Bearer ') ? header.slice(7) : String(cookieToken);

    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(token, {
        secret: this.config.get<string>('app.jwtAccessSecret'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // Rider-namespace tokens are never accepted on staff/customer routes even
    // though they are signed by the same JWT service. The rider namespace is a
    // separate identity path (Chunk 5.1).
    const tokenKind = String(payload?.kind || payload?.tokenType || '').trim().toLowerCase();
    const tokenRole = String(payload?.role || payload?.userType || '').trim().toLowerCase();
    if (
      tokenKind === 'rider' ||
      tokenKind === 'delivery_rider' ||
      tokenRole === 'rider' ||
      tokenRole === 'delivery_rider'
    ) {
      throw new ForbiddenException('Rider tokens cannot access staff or customer routes');
    }

    const user = await this.userModel.findById(payload.sub).lean();
    if (!user || user.status !== 'active') throw new UnauthorizedException('User inactive');

    // check token version for revocation (password change / logout-all); treat missing tv as 0
    if (
      typeof (user as any).tokenVersion === 'number' &&
      (typeof payload.tv === 'number' ? payload.tv : 0) !== (user as any).tokenVersion
    ) {
      throw new UnauthorizedException('Token revoked');
    }

    // Resolve the active workspace. A token may target any workspace the user
    // is an active member of; otherwise fall back to the legacy home company.
    const requestedCompany = typeof payload.companyId === 'string' ? payload.companyId : '';
    let membership: any = null;
    if (requestedCompany) {
      membership = await this.membershipModel
        .findOne({ userId: String(user._id), companyId: requestedCompany, status: 'active' })
        .lean();
      if (!membership && requestedCompany !== user.companyId) {
        throw new ForbiddenException('Workspace access denied');
      }
    }
    if (!membership && user.companyId) {
      membership = await this.membershipModel
        .findOne({ userId: String(user._id), companyId: user.companyId, status: 'active' })
        .lean();
    }
    const activeCompanyId = membership?.companyId || requestedCompany || user.companyId;
    if (!activeCompanyId) throw new UnauthorizedException('No active workspace');

    const effectiveBranchIds = membership
      ? (membership.branchIds ?? []).map(String)
      : (user.branchIds ?? []).map(String);
    const effectiveAllBranches = membership
      ? Boolean(membership.allBranches)
      : Boolean(user.allBranches);

    const headerBranchId = String(req.headers['x-branch-id'] || '').trim();
    const requestedBranchId = headerBranchId || String(user.activeBranchId || '');
    const branchAllowed =
      effectiveAllBranches ||
      !requestedBranchId ||
      requestedBranchId === 'all' ||
      effectiveBranchIds.includes(requestedBranchId);
    const branchRoleIds =
      branchAllowed && requestedBranchId && requestedBranchId !== 'all'
        ? (membership?.branchRoleIds?.[requestedBranchId] ?? []).map(String)
        : [];
    const effectiveRoleIds = [...new Set([
      ...((membership?.roleIds?.length ? membership.roleIds : (user.roleIds ?? [])).map(String)),
      ...branchRoleIds,
    ])];
    const fallbackBranchId = effectiveAllBranches
      ? (user.activeBranchId ?? 'all')
      : (effectiveBranchIds[0] ?? '');
    const activeBranchId = branchAllowed && requestedBranchId ? requestedBranchId : fallbackBranchId;
    const isWorkspaceOwner = Boolean(membership?.isOwner);

    const tenant = tenantCache.get(activeCompanyId) ??
      (await this.tenantModel.findOne({ companyId: activeCompanyId }).lean());
    if (tenant) {
      tenantCache.set(activeCompanyId, tenant);
    }

    const isPlatformSuperAdmin = Boolean((user as any).isPlatformSuperAdmin);
    // Platform roles are only valid inside the platform workspace. A tenant
    // account whose role label happens to be "Support"/"Billing Manager" is
    // still a tenant role and must not receive platform scope.
    const platformAccount = isPlatformAccount(activeCompanyId, isPlatformSuperAdmin);
    const normalizedRole = normalizeRole(user.role, isPlatformSuperAdmin);
    const effectiveRole = !platformAccount && (PLATFORM_ROLES as readonly string[]).includes(normalizedRole)
      ? 'STAFF'
      : normalizedRole;
    const isPlatformScoped = platformAccount;

    // Suspended / expired / wiped tenants are blocked (platform-scoped identities bypass).
    if (tenant && !isPlatformSuperAdmin && !isPlatformScoped) {
      const blocked = ['suspended', 'expired_wiped', 'trial_expired'];
      if (blocked.includes(String((tenant as any).status))) {
        throw new ForbiddenException('Tenant account is not active');
      }
    }

    // Roles are workspace-scoped: only roles from the active company (or global
    // platform roles) apply. Switching workspace therefore cannot retain access.
    const membershipVersion = membership?.updatedAt ? new Date(membership.updatedAt).getTime() : 0;
    const roleKey = `${isPlatformSuperAdmin ? 'platform' : activeCompanyId}:${membershipVersion}:${[...effectiveRoleIds].sort().join(',')}`;
    let roles = roleCache.get(roleKey);
    if (!roles) {
      const roleFilter: any = { _id: { $in: effectiveRoleIds } };
      if (!isPlatformSuperAdmin) {
        roleFilter.$or = [{ companyId: activeCompanyId }, { companyId: { $exists: false } }, { companyId: null }, { isGlobal: true }];
      }
      roles = await this.roleModel.find(roleFilter).lean();
      roleCache.set(roleKey, roles);
    }
    let permissions = [...new Set(roles.flatMap((r: any) => r.permissions ?? []))];
    const holdsAdminRole = roles.some(
      (r: any) => (r.permissions ?? []).includes('*') || r.name === 'Admin',
    );

    // Tenant-owner = adminUserId match, membership owner flag, or Admin role.
    // A legacy role='TENANT_ADMIN' marker alone must NOT grant wildcard when the
    // user only holds custom roles (e.g. sales) — otherwise every staffer is admin.
    const isTenantAdmin =
      platformAccount ||
      (Boolean(tenant) &&
        (isWorkspaceOwner ||
          tenant?.adminEmail?.toLowerCase() === user.email?.toLowerCase() ||
          String(tenant?.adminUserId) === String(user._id) ||
          holdsAdminRole));

    if (isPlatformSuperAdmin || isTenantAdmin) {
      permissions = ['*'];
    } else if (isSalesRole(effectiveRole) || roles.some((r: any) => /sales/i.test(r.name))) {
      // Keep runtime scope identical to the permissions embedded in the JWT.
      permissions = [...new Set([
        ...permissions,
        'leads.view', 'leads.create', 'leads.edit', 'leads.assign',
        'customers.view', 'customers.create', 'customers.edit',
        'bookings.view', 'bookings.create',
        'quotes.view', 'quotes.create',
        'notifications.view', 'branches.view',
      ])];
    }

    const required = this.reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (required?.length) {
      const hasWildcard = permissions.includes('*');
      const ok = hasWildcard || required.every((p) => permissions.includes(p));
      if (!ok) throw new ForbiddenException('Missing permission');
    }

    // Resolve the marketplace seller binding for vendor workspaces so every
    // downstream service can scope by the JWT claim instead of re-querying.
    let sellerId: string | undefined = (payload as any).sellerId || (user as any).sellerId;
    if (!sellerId && (effectiveRole === 'VENDOR_ADMIN' || effectiveRole === 'VENDOR_STAFF')) {
      const sellerDoc: any = await this.userModel.db.collection('marketplace_sellers').findOne(
        { vendorUserIds: String((user as any)._id) },
        { projection: { sellerId: 1 } },
      ).catch(() => null);
      sellerId = sellerDoc?.sellerId ? String(sellerDoc.sellerId) : undefined;
    }

    req.user = {
      sub: String(user._id),
      name: user.name,
      email: user.email,
      phone: (user as any).phone,
      role: effectiveRole,
      isTenantAdmin,
      companyId: activeCompanyId,
      branchIds: effectiveBranchIds,
      allBranches: effectiveAllBranches,
      activeBranchId,
      roleIds: effectiveRoleIds,
      branchRoleIds: membership?.branchRoleIds ?? {},
      permissions,
      isPlatformSuperAdmin,
      mfaEnabled: Boolean((user as any).mfaEnabled),
      workspaceOwner: isWorkspaceOwner,
      driverId: (user as any).driverId,
      customerId: (user as any).customerId,
      sellerId,
      isVendor: effectiveRole === 'VENDOR_ADMIN' || effectiveRole === 'VENDOR_STAFF',
      isDriver: effectiveRole === 'DRIVER' || Boolean((user as any).driverId),
      isCustomer: effectiveRole === 'CUSTOMER' || Boolean((user as any).customerId),
    };

    req.companyId = activeCompanyId;
    return true;
  }
}
