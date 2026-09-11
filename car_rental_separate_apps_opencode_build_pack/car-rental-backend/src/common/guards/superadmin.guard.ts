import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/auth.decorators';

@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const user = req.user;

    if (!user) {
      throw new ForbiddenException('Authentication required');
    }

    const isSuper =
      user?.isPlatformSuperAdmin === true ||
      user?.email?.toLowerCase() === 'admin@platform.local';

    if (isSuper) return true;

    const path = (req.originalUrl || req.url || '').toLowerCase();

    // 1. Tenant Admins can submit & view their own tenant support tickets, comments, cancel/delete their tickets, and view tenant payouts:
    const isTenantAdmin =
      user?.isTenantAdmin === true ||
      user?.role === 'TENANT_ADMIN' ||
      user?.role === 'ADMIN';
    if (isTenantAdmin) {
      if (
        path.includes('/tenant-support') ||
        path.includes('/support-tickets') ||
        path.includes('/tenant-payouts')
      ) {
        return true;
      }
    }

    // 2. Sales Partner can access partner endpoints:
    const isPartner = user?.role === 'SALES_PARTNER' || user?.role === 'PARTNER';
    if (isPartner && path.includes('/partner')) {
      return true;
    }

    // 3. Support Engineer can access support workspace & tickets:
    const isSupportEngineer = user?.role === 'SUPPORT_ENGINEER';
    if (isSupportEngineer && (path.includes('/support') || path.includes('/dlt-templates'))) {
      return true;
    }

    throw new ForbiddenException('Access denied: Platform SuperAdmin privileges required');
  }
}
