import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/auth.decorators';

/**
 * Optional hard MFA policy for privileged identities.
 *
 * Enable with MFA_REQUIRED_FOR_ADMINS=true. The MFA setup/verify endpoints and
 * session recovery routes stay reachable so an admin can enrol without being
 * locked out permanently.
 */
@Injectable()
export class MfaPolicyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = ['1', 'true', 'yes', 'on'].includes(
      String(process.env.MFA_REQUIRED_FOR_ADMINS || '').toLowerCase(),
    );
    if (!required) return true;

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const user = req.user;
    if (!user) return true;

    const role = String(user.role || '').toUpperCase();
    const privileged =
      user.isPlatformSuperAdmin === true ||
      user.isTenantAdmin === true ||
      ['SUPERADMIN', 'TENANT_ADMIN', 'ADMIN'].includes(role);
    if (!privileged) return true;
    if (user.mfaEnabled === true) return true;

    const path = String(req.path || req.url || '').split('?')[0].toLowerCase();
    const allowed =
      path.includes('/auth/mfa') ||
      path.includes('/auth/me') ||
      path.includes('/auth/logout') ||
      path.includes('/auth/refresh') ||
      path.includes('/auth/change-password') ||
      path.includes('/auth/force-change-password');
    if (allowed) return true;

    throw new ForbiddenException(
      'MFA is required for administrator access. Enable MFA in Profile → Security before continuing.',
    );
  }
}
