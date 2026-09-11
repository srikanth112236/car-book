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
import { User, UserDocument } from '../../users/schemas/user.schema';
import { Role, RoleDocument } from '../../roles/schemas/role.schema';
import { Tenant, TenantDocument } from '../../tenants/schemas/tenant.schema';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private jwt: JwtService,
    private config: ConfigService,
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    @InjectModel(Role.name) private roleModel: Model<RoleDocument>,
    @InjectModel(Tenant.name) private tenantModel: Model<TenantDocument>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const header = req.headers.authorization as string | undefined;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Missing bearer token');
    const token = header.slice(7);

    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(token, {
        secret: this.config.get<string>('app.jwtAccessSecret'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    const user = await this.userModel.findById(payload.sub).lean();
    if (!user || user.status !== 'active') throw new UnauthorizedException('User inactive');

    // check token version for revocation (password change / logout-all)
    if (
      typeof payload.tv === 'number' &&
      typeof (user as any).tokenVersion === 'number' &&
      payload.tv !== (user as any).tokenVersion
    ) {
      throw new UnauthorizedException('Token revoked');
    }

    const tenant = user.companyId
      ? await this.tenantModel.findOne({ companyId: user.companyId }).lean()
      : null;

    const isPlatformSuperAdmin =
      Boolean(user.isPlatformSuperAdmin) || user.email?.toLowerCase() === 'admin@platform.local';

    // Suspended / expired / wiped tenants are blocked (platform super-admins bypass).
    if (tenant && !isPlatformSuperAdmin) {
      const blocked = ['suspended', 'expired_wiped', 'trial_expired'];
      if (blocked.includes(String((tenant as any).status))) {
        throw new ForbiddenException('Tenant account is not active');
      }
    }

    // Roles are tenant-scoped: only roles from this user's company (or global platform roles) apply.
    const roleFilter: any = { _id: { $in: user.roleIds ?? [] } };
    if (!isPlatformSuperAdmin) {
      roleFilter.$or = [{ companyId: user.companyId }, { companyId: { $exists: false } }, { companyId: null }, { isGlobal: true }];
    }
    const roles = await this.roleModel.find(roleFilter).lean();
    let permissions = [...new Set(roles.flatMap((r: any) => r.permissions ?? []))];
    const holdsAdminRole = roles.some(
      (r: any) => (r.permissions ?? []).includes('*') || r.name === 'Admin',
    );

    // Tenant-owner = email/adminUserId match, or the Admin system role.
    // A legacy role='TENANT_ADMIN' marker alone must NOT grant wildcard when the
    // user only holds custom roles (e.g. sales) — otherwise every staffer is admin.
    const isTenantAdmin =
      Boolean(tenant) &&
      (tenant?.adminEmail?.toLowerCase() === user.email?.toLowerCase() ||
        String(tenant?.adminUserId) === String(user._id) ||
        holdsAdminRole ||
        (user.role === 'TENANT_ADMIN' && (!user.roleIds || user.roleIds.length === 0)));

    if (isPlatformSuperAdmin || isTenantAdmin) {
      permissions = ['*'];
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

    req.user = {
      sub: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
      isTenantAdmin,
      companyId: user.companyId,
      branchIds: user.branchIds ?? [],
      allBranches: user.allBranches ?? false,
      roleIds: (user.roleIds ?? []).map(String),
      permissions,
      isPlatformSuperAdmin: Boolean(user.isPlatformSuperAdmin) || user.email?.toLowerCase() === 'admin@platform.local',
    };

    req.companyId = user.companyId;
    return true;
  }
}
