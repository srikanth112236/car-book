import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/auth.decorators';
import {
  TenantLifecycleService,
  normalizeLifecyclePath,
} from '../lifecycle/tenant-lifecycle.service';
import { isPlatformAccount } from '../auth/roles';

/**
 * Global HTTP lifecycle gate. All policy lives in TenantLifecycleService so
 * HTTP, portal and socket checks cannot drift.
 */
@Injectable()
export class TenantLifecycleGuard implements CanActivate {
  private readonly logger = new Logger(TenantLifecycleGuard.name);

  constructor(
    private reflector: Reflector,
    private lifecycle: TenantLifecycleService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const req = context.switchToHttp().getRequest();
    const path = normalizeLifecyclePath(String(req.path || req.url || ''));

    if (path === '/saas' || path.startsWith('/saas/') || path === '/auth' || path.startsWith('/auth/')) {
      return true;
    }
    if (isPublic) return true;

    const user = req.user;
    if (!user?.companyId) return true;
    if (user.isPlatformSuperAdmin) return true;
    if (String(user.companyId) === 'platform_global') return true;
    // Only real platform identities bypass tenant lifecycle. A tenant role
    // named "Support" does not.
    if (isPlatformAccount(user.companyId, user.isPlatformSuperAdmin === true)) {
      return true;
    }

    try {
      const decision = await this.lifecycle.evaluate(user.companyId, {
        path,
        method: req.method,
      });
      if (!decision.allowed) {
        throw new ForbiddenException(decision.reason || 'Tenant lifecycle gate denied access');
      }
      return true;
    } catch (err: any) {
      if (err instanceof ForbiddenException) throw err;
      // Fail open only for infrastructure errors, never for a policy denial.
      this.logger.warn(`tenant lifecycle check failed, failing open: ${err.message}`);
      return true;
    }
  }
}
